//! Seams: the places where two texts of a paragraph meet and the font goes on, as at a change of color. Browsers shape
//! over them, so the letters on both sides are kerned (CSS Text 3 §7.3). A backend that shapes each text apart
//! ([`TextBackend::kerns_over_seams`]) knows nothing of that kerning. The caller measures it for each seam and gives it
//! to [`InlineParagraph::with_kerning`].
//!
//! Measured in Chromium 159.0.8154.6 ("AV" in Arial at 44px, 26 December 2026): a change of color, `opacity`,
//! `position` or `line-height` and an empty box keep the kerning. Another font, a margin, a border or a padding on the
//! line (also when they add up to nothing) and any `vertical-align` but `baseline` end it.
use super::{InlineBox, InlineItem, InlineParagraph, VerticalAlign, bidi::joins};
use crate::backend::TextBackend;
use crate::cache::TextStyleKey;
use crate::letters::extends;
use crate::style::TextStyle;

/// Two letters of one font that stand beside each other in two texts.
#[derive(Clone, Copy, Debug)]
pub struct Seam<'a> {
    /// The [`InlineItem::Text`] that ends here.
    pub item: usize,
    /// The UTF-16 offset in the paragraph where the next text starts.
    pub at: usize,
    /// The last letter of the one text and the first letter of the other, with their marks.
    pub letters: [&'a str; 2],
    pub style: &'a TextStyle,
    /// The letters go from right to left.
    pub rtl: bool,
}

impl InlineBox {
    /// Whether the start (0) or the end (1) of the box ends the shaping.
    fn ends_shaping(&self, side: usize) -> bool {
        self.shaped_apart
            || self.vertical_align != VerticalAlign::Baseline
            || [self.margin[side], self.border[side], self.padding[side]].iter().any(|&edge| edge != 0.0)
    }
}

impl InlineParagraph {
    /// The seams whose kerning `backend` leaves out, in the order of the text. `levels`: what
    /// [`InlineParagraph::levels`] gives for `items`. Allocates nothing.
    pub fn seams<'a>(
        backend: &dyn TextBackend, items: &'a [InlineItem], boxes: &'a [InlineBox], levels: Option<&'a [u8]>,
    ) -> impl Iterator<Item = Seam<'a>> {
        let items = if backend.kerns_over_seams() { &[][..] } else { items };
        let mut offset = 0;
        let mut before: Option<(usize, &str, &TextStyle)> = None;
        items.iter().enumerate().filter_map(move |(i, item)| match item {
            // An empty text is no edge.
            InlineItem::Text { text, .. } if text.is_empty() => None,
            InlineItem::Text { text, style, .. } => {
                let at = offset;
                offset += text.encode_utf16().count();
                let (item, first, font) = before.replace((i, text.as_str(), style))?;
                let level = |unit: usize| levels.map_or(0, |levels| levels[unit]);
                if level(at - 1) != level(at) || TextStyleKey::from(font) != TextStyleKey::from(style) {
                    return None;
                }
                let letters = [last_letter(first)?, first_letter(text)?];
                Some(Seam { item, at, letters, style, rtl: level(at) % 2 == 1 })
            }
            InlineItem::Atomic { .. } | InlineItem::Block { .. } | InlineItem::Break { .. } => {
                offset += 1;
                before = None;
                None
            }
            InlineItem::Open(b) | InlineItem::Close(b) => {
                if boxes[*b].ends_shaping(usize::from(matches!(item, InlineItem::Close(_)))) {
                    before = None;
                }
                None
            }
        })
    }

    /// Adds the kerning of the [`InlineParagraph::seams`]: the offset of each one and how much further apart its two
    /// letters are, in ascending order. A line that ends at a seam has no part of it.
    pub fn with_kerning(mut self, kerning: Vec<(usize, f64)>) -> InlineParagraph {
        debug_assert!(kerning.is_sorted_by(|a, b| a.0 < b.0));
        self.kerning = kerning;
        self
    }
}

fn last_letter(text: &str) -> Option<&str> {
    if text.ends_with('\u{200D}') {
        return None;
    }
    let (at, letter) = text.char_indices().rfind(|&(_, c)| !extends(c as u32))?;
    keeps_its_form(letter).then(|| &text[at..])
}

/// None for a mark: it stands on the letter before it, in the other text.
fn first_letter(text: &str) -> Option<&str> {
    let first = text.chars().next()?;
    if extends(first as u32) || !keeps_its_form(first) {
        return None;
    }
    let mut rest = text.char_indices().skip(1);
    Some(&text[..rest.find(|&(_, c)| !extends(c as u32)).map_or(text.len(), |(at, _)| at)])
}

/// Whether a letter looks the same beside another one, so that the width of the two says how they are kerned. The
/// letters of the joined scripts, of the Indic ones, conjoining jamo and the halves of a flag do not. A letter for private
/// use (an icon) makes some hosts take its font for the letter beside it too. Latin ligatures are not looked for: a font
/// decides about them.
fn keeps_its_form(c: char) -> bool {
    !c.is_control()
        && !joins(c)
        && !matches!(c as u32,
            0x07C0..=0x07FF | 0x0840..=0x085F | 0x0900..=0x0DFF | 0x1000..=0x109F | 0x1100..=0x11FF | 0x1780..=0x18AF
            | 0xE000..=0xF8FF | 0x1E900..=0x1E95F | 0x1F1E6..=0x1F1FF | 0xF0000..)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::backend::{FontMetrics, LineBox, PaintTarget, Paragraph, ShapeRun, Shaped};
    use crate::fixed::FixedBackend;
    use crate::style::BlockStyle;
    use std::sync::Arc;

    /// Half the font size for each letter, and no kerning over a seam.
    struct Apart;

    impl TextBackend for Apart {
        fn font_metrics(&self, style: &TextStyle) -> FontMetrics {
            FixedBackend.font_metrics(style)
        }
        fn kerns_over_seams(&self) -> bool {
            false
        }
        fn shape(&self, text: &[u16], runs: &[ShapeRun<'_>]) -> Shaped {
            FixedBackend.shape(text, runs)
        }
        fn line_breaks(&self, text: &[u16]) -> Vec<usize> {
            FixedBackend.line_breaks(text)
        }
        fn draw(&self, _: &Paragraph, _: &[LineBox], _: (f64, f64), _: PaintTarget) {}
    }

    fn text(text: &str) -> InlineItem {
        InlineItem::Text { text: text.to_owned(), style: TextStyle::default(), parent: None, nowrap: false }
    }

    fn found(items: &[InlineItem]) -> Vec<(usize, String)> {
        let levels = InlineParagraph::levels(items, false);
        InlineParagraph::seams(&Apart, items, &[], levels.as_deref()).map(|seam| (seam.at, seam.letters.join("|"))).collect()
    }

    #[test]
    fn a_seam_is_two_letters_with_their_marks() {
        assert!(found(&[text("AVA")]).is_empty());
        assert_eq!(found(&[text("xA"), text("V"), text(""), text("Ay")]), [(2, "A|V".into()), (3, "V|A".into())]);
        // The emoji is two units.
        assert_eq!(found(&[text("😀A\u{301}"), text("V\u{302}\u{303}y")]), [(4, "A\u{301}|V\u{302}\u{303}".into())]);
        assert_eq!(found(&[text("a "), text("T")]), [(2, " |T".into())]);
        assert_eq!(found(&[text("a"), InlineItem::Break { parent: None }, text("T"), text("o")]), [(3, "T|o".into())]);
    }

    #[test]
    fn letters_that_change_beside_another_one_are_no_seam() {
        for [first, second] in [
            ["A", "\u{301}"], ["\u{301}", "V"], ["a\n", "b"], ["a", "\tb"], ["\u{62F}", "\u{645}"], ["\u{645}", " "],
            ["\u{915}\u{94D}", "\u{937}"], ["\u{1F1F0}", "\u{1F1F7}"], ["👩\u{200D}", "🚀"], ["\u{1100}", "\u{1161}"],
            ["A", "\u{5D5}"], ["A", "\u{E001}"], ["\u{F0001}", "V"],
        ] {
            assert!(found(&[text(first), text(second)]).is_empty(), "{first:?} {second:?}");
        }
    }

    /// Such a backend has the kerning in its advances already. Added again, it would count twice.
    #[test]
    fn a_backend_that_kerns_over_a_seam_has_none_to_measure() {
        let items = [text("A"), text("V")];
        assert_eq!(InlineParagraph::seams(&Apart, &items, &[], None).count(), 1);
        assert!(FixedBackend.kerns_over_seams());
        assert_eq!(InlineParagraph::seams(&FixedBackend, &items, &[], None).count(), 0);
    }

    /// "AV" is 16px wide and 13px with its kerning.
    #[test]
    fn a_line_has_the_kerning_between_two_letters_on_it() {
        let block = BlockStyle { text: TextStyle { font_size: 16., ..Default::default() }, ..Default::default() };
        let item = |text: &str| InlineItem::Text { text: text.into(), style: block.text.clone(), parent: None, nowrap: false };
        for (first, second, width, places) in [
            ("A", "V", None, [(0, 0.), (0, 5.)]),
            ("a ", "V", Some(20.), [(0, 0.), (1, 0.)]),
            // 21px with the kerning.
            ("a ", "V", Some(21.), [(0, 0.), (0, 13.)]),
            ("\u{5D0}", "\u{5D1}", None, [(0, 5.), (0, 0.)]),
        ] {
            let items = vec![item(first), item(second)];
            let at = first.encode_utf16().count();
            let paragraph = InlineParagraph::new(Arc::new(Apart), items, vec![], block.clone()).with_kerning(vec![(at, -3.)]);
            let layout = paragraph.layout(width, &[]);
            let mut got = layout.fragments.clone();
            got.sort_by_key(|f| f.start);
            assert_eq!(got.iter().map(|f| (f.line, f.x)).collect::<Vec<_>>(), places, "{first}|{second} in {width:?}");
            assert!(got[1].width == 8., "a piece is as wide as its own letters");
            let whole = 8. * (at + 1) as f64 - 3.;
            assert_eq!(paragraph.intrinsic_width(false, &[]), whole);
        }
    }
}
