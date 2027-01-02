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
    /// It has no limit of its own: `end_commit` takes out what is of no use any more.
    kept: Option<TextMeasureCache>,
    pub(super) asked: usize,
    /// Whether some of these were not asked for again, because what comes from them is known.
    reused: bool,
}

impl TextWidths {
    /// The width of `text` on one line in the font of `n`, which `measure` finds when it is not known.
    pub(super) unsafe fn of(&mut self, n: &Node, text: &str, dpr: f32, measure: impl FnOnce() -> f32) -> f32 {
        let i = &n.computed.inherited;
        let numeric = unsafe { inherited_font_variant_numeric(n) };
        let key = TextMeasureKeyRef::new(text, "", i.font_size, i.font_weight, i.font_style != 0, 1, f32::INFINITY, i.letter_spacing, 0., dpr)
            .with_style(0, i.word_break, numeric, node_font_families(n));
        self.asked += 1;
        let kept = self.kept.get_or_insert_with(|| TextMeasureCache::new(usize::MAX));
        kept.get_or_measure_ref(key, || MeasuredSize { width: measure(), height: 0. }).width
    }

    /// Counts `texts` widths as asked for, and gives the sum.
    pub(super) fn reuse(&mut self, texts: usize) -> usize {
        self.reused = true;
        self.asked += texts;
        self.asked
    }

    /// The first pass of a commit asks for every width that it needs, so what nobody asked for is left from texts that
    /// changed or went. Of those at most as many stay as the page asks for. When too many are left and some were reused,
    /// nobody can tell which are of use, and all go: what comes from them stays known.
    pub(in crate::doc) fn end_commit(&mut self) {
        let (asked, reused) = (std::mem::take(&mut self.asked), std::mem::take(&mut self.reused));
        match &mut self.kept {
            Some(kept) if asked == 0 || reused && kept.len() > 2 * asked => self.kept = None,
            Some(kept) if kept.len() > 2 * asked => kept.keep_newest(asked),
            _ => {}
        }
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
            self.kept.as_ref().map_or(0, TextMeasureCache::len)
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
            widths.end_commit();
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
        unsafe { page_of(10) }
    }

    unsafe fn page_of(grids: usize) -> (Box<Doc<MockHostConfig>>, Vec<*mut Node>) {
        unsafe {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            doc.set_stylesheet("page", CSS);
            let root = doc.root;
            let texts = (0..grids).map(|i| {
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
    fn a_page_with_more_texts_than_the_cache_of_the_layout_holds_asks_for_each_once() {
        unsafe {
            let (mut doc, _) = page_of(1_500);
            for dpr in [1., 2.] {
                if dpr == 2. {
                    doc.host.calls.clear();
                    doc.set_environment(false, dpr, false, "en");
                    doc.commit(320., 480.);
                }
                let mut asked = std::collections::HashMap::new();
                for call in &doc.host.calls {
                    if let HostCall::MeasureText { req, .. } = call {
                        *asked.entry(format!("{req:?}")).or_insert(0) += 1;
                    }
                }
                assert!(asked.len() > 2_048, "SETUP: {} texts", asked.len());
                let twice = asked.values().filter(|&&count| count > 1).count();
                assert_eq!(twice, 0, "texts that the host measured again at {dpr}");
                assert!(doc.text_cache.len() <= 2_048, "what is over the limit goes after the commit");
            }
        }
    }

    #[test]
    fn a_commit_that_fails_in_the_middle_leaves_no_cache_that_grows() {
        thread_local!(static FAILS: std::cell::Cell<bool> = const { std::cell::Cell::new(false) });
        unsafe {
            // The page after the failed commit has containers, or none.
            for css in [CSS, ""] {
                let (mut doc, texts) = page_of(1_500);
                doc.styled_measure = Some(|_, _, text, _, _, _, _, _, _, _| {
                    assert!(!(FAILS.get() && text == "the last"), "the host fails");
                    Some((text.len() as f32, 10.))
                });
                for (i, &text) in texts.iter().enumerate() {
                    doc.set_text(text, &format!("another {i}"));
                }
                doc.set_text(texts[1_499], "the last");
                FAILS.set(true);
                let failed = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| doc.commit(320., 480.)));
                FAILS.set(false);
                assert!(failed.is_err(), "SETUP: the commit ended");
                let over = doc.text_cache.len();
                assert!(over > 2_048, "SETUP: {over} texts when the host failed");
                doc.set_stylesheet("page", css);
                doc.commit(320., 400.);
                assert!(doc.text_cache.len() <= 2_048, "after the next commit with {css:?}");
                for (i, &text) in texts.iter().enumerate() {
                    doc.set_text(text, &format!("one more {i}"));
                }
                doc.commit(320., 400.);
                assert_eq!(doc.text_cache.len(), 2_048, "later with {css:?}");
            }
        }
    }

    /// JavaScript cannot commit a page that is in a commit: `commit` holds it. A host can commit another page meanwhile.
    #[test]
    fn a_page_that_commits_while_another_one_measures_keeps_its_own_cache() {
        thread_local!(static INNER: std::cell::RefCell<Option<Box<Doc<MockHostConfig>>>> = const { std::cell::RefCell::new(None) });
        unsafe {
            let (mut outer, _) = page_of(1_500);
            let (inner, texts) = page_of(1_500);
            for (i, &text) in texts.iter().enumerate() {
                (*text).text = Some(format!("inner {i}").into());
            }
            INNER.set(Some(inner));
            outer.styled_measure = Some(|_, _, text, _, _, _, _, _, _, _| {
                if let Some(mut inner) = INNER.take() {
                    inner.set_environment(false, 2., false, "en");
                    inner.commit(320., 480.);
                    assert_eq!(inner.text_cache.len(), 2_048);
                }
                Some((text.len() as f32, 10.))
            });
            outer.host.calls.clear();
            outer.set_environment(false, 2., false, "en");
            outer.commit(320., 480.);
            assert!(INNER.take().is_none(), "SETUP: the other page was committed");
            assert_eq!(outer.text_cache.len(), 2_048);
        }
    }

    #[test]
    fn the_widths_of_grids_that_left_the_page_go_with_them() {
        unsafe {
            let (mut doc, texts) = page_of(300);
            let full = doc.text_widths.len();
            assert!(full >= 300, "SETUP: {full}");
            let grids: Vec<_> = texts.iter().map(|&text| (*text).parent).collect();
            for &grid in &grids[10..] {
                doc.remove_node((*grid).parent, grid);
            }
            doc.commit(320., 480.);
            let few = doc.text_widths.len();
            assert!(few <= 60, "{few} widths for 10 grids, {full} for 300");
            for &grid in &grids[..10] {
                doc.remove_node((*grid).parent, grid);
            }
            doc.commit(320., 480.);
            assert!(doc.text_widths.kept.is_none(), "no grid is left");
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
                assert!(doc.text_widths.len() > 0, "SETUP: the page has widths");
                change(&mut doc);
                assert_eq!(doc.text_widths.len(), 0, "{name}");
            }
        }
    }
}
