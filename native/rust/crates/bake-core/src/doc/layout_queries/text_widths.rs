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
    /// It has no limit of its own: `end_pass` drops it when most of it is of no use any more.
    kept: Option<TextMeasureCache>,
    asked: usize,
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

    /// A pass asks for every width that it needs, so what it did not ask for is left from texts that changed or went.
    pub(super) fn end_pass(&mut self) {
        if self.kept.as_ref().is_some_and(|kept| kept.len() > 2 * self.asked) {
            self.kept = None;
        }
        self.asked = 0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tags::Tag;

    #[test]
    fn a_width_is_measured_once_for_each_text_and_font_and_goes_with_its_text() {
        let (mut widths, mut calls) = (TextWidths::default(), 0);
        let mut n = Node::new(std::ptr::null_mut(), Default::default(), Tag::Text, false, taffy::NodeId::new(0), 1, false);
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
        assert_eq!((pass(&n, &["a", "b", "c"], 2.), pass(&n, &["a"], 2.), pass(&n, &["a"], 2.)), (3, 0, 1), "what nobody asks for goes");
    }
}
