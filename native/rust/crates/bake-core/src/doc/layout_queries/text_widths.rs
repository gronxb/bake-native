//! The widths of the texts around containers, kept from one pass over the containers to the next.
//!
//! To measure a text is a call to the host. A pass asks for all of these widths, also when only a color or the height of
//! the page changed, and the cache of the layout is too small to hold them for a long page.
use crate::doc::text_measure::node_font_families;
use crate::node::Node;
use crate::text_extras::inherited_font_variant_numeric;
use bake_services::{MeasuredSize, TextMeasureCache, text_cache::TextMeasureKeyRef};

#[derive(Default)]
pub(in crate::doc) struct TextWidths {
    /// It has no limit of its own: `end_pass` begins a new one when most of it is of no use any more.
    kept: Option<TextMeasureCache>,
    /// The one before, for one pass, which takes over the widths that are still of use.
    old: Option<TextMeasureCache>,
    pub(super) asked: usize,
}

impl TextWidths {
    /// The width of `text` on one line in the font of `n`, which `measure` finds when it is not known.
    pub(super) unsafe fn of(&mut self, n: &Node, text: &str, dpr: f32, measure: impl FnOnce() -> f32) -> f32 {
        let i = &n.computed.inherited;
        let numeric = unsafe { inherited_font_variant_numeric(n) };
        let key = TextMeasureKeyRef::new(text, "", i.font_size, i.font_weight, i.font_style != 0, 1, f32::INFINITY, i.letter_spacing, 0., dpr)
            .with_style(0, i.word_break, numeric, node_font_families(n));
        self.asked += 1;
        let Self { kept, old, .. } = self;
        let kept = kept.get_or_insert_with(|| TextMeasureCache::new(usize::MAX));
        let find = || old.as_mut().and_then(|old| old.get_ref(&key)).unwrap_or_else(|| MeasuredSize { width: measure(), height: 0. });
        kept.get_or_measure_ref(key.clone(), find).width
    }

    /// A pass asks for every width that it needs, so what it did not ask for is left from texts that changed or went. Of
    /// those at most as many stay as the page asks for.
    pub(super) fn end_pass(&mut self) {
        self.old = self.kept.take_if(|kept| kept.len() > 2 * self.asked);
        self.asked = 0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{doc::Doc, tags::Tag};
    use bake_host::{HostCall, MockHostConfig};
    use std::ptr::null_mut;

    impl TextWidths {
        fn len(&self) -> usize {
            [&self.kept, &self.old].into_iter().flatten().map(TextMeasureCache::len).sum()
        }
    }

    #[test]
    fn a_width_is_measured_once_for_each_text_and_font() {
        let (mut widths, mut calls) = (TextWidths::default(), 0);
        let mut n = Node::new(null_mut(), Default::default(), Tag::Text, false, taffy::NodeId::new(0), 1, false);
        let mut pass = |n: &Node, texts: &[&str], dpr: f32| {
            let before = calls;
            for text in texts {
                let width = unsafe { widths.of(n, text, dpr, || (calls += 1, text.len() as f32).1) };
                assert_eq!(width, text.len() as f32);
            }
            widths.end_pass();
            calls - before
        };
        assert_eq!((pass(&n, &["one", "three", "one"], 1.), pass(&n, &["one", "three"], 1.)), (2, 0));
        n.computed.inherited.color = 0xffff_0000;
        assert_eq!(pass(&n, &["one", "three"], 1.), 0, "a color");
        assert_eq!(pass(&n, &["one"], 2.), 1, "another pixel ratio");
        let fonts: [fn(&mut Node); 5] = [
            |n| n.computed.inherited.font_size = 30.,
            |n| n.computed.inherited.font_weight = 900,
            |n| n.computed.inherited.font_style = 1,
            |n| n.computed.inherited.letter_spacing = 2.,
            |n| n.computed.inherited.word_break = 1,
        ];
        for change in fonts {
            change(&mut n);
            assert_eq!(pass(&n, &["one"], 2.), 1, "another font");
        }
    }

    const CSS: &str = ".grid { display: grid } .c { container-type: inline-size } @container (min-width: 1px) { .p { color: red } }";

    /// Ten grids, each with a text beside a container, and the texts.
    unsafe fn page() -> (Box<Doc<MockHostConfig>>, Vec<*mut Node>) {
        unsafe {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            doc.set_stylesheet("page", CSS);
            let root = doc.root;
            let texts = (0..10).map(|i| {
                let [grid, text, container, part] = [Tag::View, Tag::Text, Tag::View, Tag::Text].map(|tag| doc.create_node(tag));
                for (node, class, parent) in [(grid, "grid", root), (text, "", grid), (container, "c", grid), (part, "p", container)] {
                    doc.set_class_list(node, class);
                    doc.insert_node(parent, node, null_mut());
                }
                doc.set_text(text, &format!("text {i}"));
                text
            });
            let texts = texts.collect();
            doc.commit(320., 480.);
            (doc, texts)
        }
    }

    #[test]
    fn a_text_that_changes_thousands_of_times_keeps_no_more_widths_than_the_page_needs() {
        unsafe {
            let (mut doc, texts) = page();
            let first = doc.text_widths.len();
            assert!(first >= 10, "SETUP: {first}");
            let (mut most, mut again) = (0, 0);
            for i in 0..5_000 {
                doc.host.calls.clear();
                doc.set_text(texts[3], &format!("time {i}"));
                doc.commit(320., 480.);
                most = most.max(doc.text_widths.len());
                let calls = doc.host.calls.iter().filter(|call| matches!(call, HostCall::MeasureText { .. })).count();
                again = again.max(calls);
            }
            // Ten texts of two words: the pass asks for at most the text, its words and the space of each.
            assert!(most <= 3 * 40, "{most} widths, {first} at first");
            assert!(again <= 6, "one changed text measured {again}: the other texts were measured again");
        }
    }

    #[test]
    fn a_late_font_another_text_size_and_a_page_without_containers_leave_no_width() {
        let changes: [(&str, unsafe fn(&mut Doc<MockHostConfig>)); 5] = [
            ("a font that loads late", |doc| unsafe { doc.invalidate_font_metrics() }),
            ("the text size of the system", |doc| unsafe { doc.set_font_scale(1.5) }),
            ("the pixel ratio", |doc| unsafe { doc.set_environment(false, 2., false, "en") }),
            ("the language", |doc| unsafe { doc.set_environment(false, 1., false, "ja") }),
            ("no @container rule", |doc| unsafe {
                doc.set_stylesheet("page", ".grid { display: grid }");
                doc.commit(320., 480.);
            }),
        ];
        for (name, change) in changes {
            unsafe {
                let (mut doc, _) = page();
                doc.set_stylesheet("more", ".other { color: red }");
                doc.commit(320., 400.);
                assert!(doc.text_widths.len() > 0, "SETUP: another stylesheet keeps them");
                assert!(doc.text_widths.old.is_none(), "a pass copies them only when many are of no use");
                change(&mut doc);
                assert_eq!(doc.text_widths.len(), 0, "{name}");
            }
        }
    }
}
