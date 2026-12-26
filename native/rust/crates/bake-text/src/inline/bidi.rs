//! Bidirectional text of an inline paragraph (UAX #9): embedding levels, runs of one level, and
//! their order on the line.
use std::ops::{Range, RangeInclusive};
use std::sync::Arc;

use super::{InlineBox, InlineItem, InlineParagraph, Item, Kind, NEWLINE, Piece, TextFragment};
use crate::backend::TextBackend;
use crate::cache::TextStyleKey;
use crate::{layout::hangs, line_fit::snapped_width};
use crate::style::BlockStyle;

/// The border box of an inline box on one line.
#[derive(Clone, Copy, Default)]
pub(super) struct BoxSpan {
    pub left: f64,
    pub right: f64,
    /// Whether the box starts / ends on this line.
    pub first: bool,
    pub last: bool,
}

impl InlineParagraph {
    pub fn new(backend: Arc<dyn TextBackend>, items: Vec<InlineItem>, boxes: Vec<InlineBox>, block: BlockStyle) -> InlineParagraph {
        let levels = Self::levels(&items, block.rtl);
        Self::with_levels(backend, items, boxes, block, levels)
    }

    /// The UAX #9 embedding level of each UTF-16 unit of the paragraph. The base direction is
    /// `rtl`, the CSS `direction` of the block, whatever the first letter is. None when all of it
    /// is left to right: one look at the text, without a copy of it. A caller that measures the
    /// text itself takes the direction of each part from here, so that it is measured as it is drawn.
    pub fn levels(items: &[InlineItem], rtl: bool) -> Option<Vec<u8>> {
        let texts = || {
            items.iter().map(|item| match item {
                InlineItem::Text { text, .. } => text.as_str(),
                InlineItem::Atomic { .. } => "\u{FFFC}",
                InlineItem::Break { .. } => "\n",
                InlineItem::Open(_) | InlineItem::Close(_) => "",
            })
        };
        if !rtl && !texts().any(may_have_rtl) {
            return None;
        }
        levels(&texts().collect::<String>(), rtl)
    }

    /// The first and the last item of the texts that meet inside a word whose letters join, as in Arabic, and have one
    /// font, as the text cache compares fonts. Each text shaped on its own would give the letters at the edge the forms
    /// of a word's end. Without such a word it allocates nothing. A paragraph without `levels` has none. A caller that
    /// measures the text itself has to measure each of them as one text: the joined letters have other widths than the
    /// letters of the parts.
    pub fn joined_texts(items: &[InlineItem]) -> Vec<RangeInclusive<usize>> {
        let mut out: Vec<RangeInclusive<usize>> = Vec::new();
        for (first, last) in joined_edges(items) {
            let mut fonts = items[first..=last].iter().filter_map(|item| match item {
                InlineItem::Text { text, style, .. } if !text.is_empty() => Some(TextStyleKey::from(style)),
                _ => None,
            });
            let font = fonts.next();
            if !fonts.all(|other| Some(other) == font) {
                continue;
            }
            match out.last_mut() {
                Some(texts) if *texts.end() == first => *texts = *texts.start()..=last,
                _ => out.push(first..=last),
            }
        }
        out
    }

    /// Whether two texts of different fonts meet inside such a word. `joined`: [`InlineParagraph::joined_texts`].
    pub fn joins_two_fonts(items: &[InlineItem], joined: &[RangeInclusive<usize>]) -> bool {
        joined_edges(items).any(|(first, last)| !joined.iter().any(|texts| texts.contains(&first) && texts.contains(&last)))
    }

    /// Whether the last letter of `before` and the first one of `after` can join. A caller that measures `before`
    /// alone puts a zero-width joiner behind it then: the letter has the form of a word's end without one.
    pub fn joins_between(before: &str, after: &str) -> bool {
        after.chars().find(|&c| !is_mark(c)).is_some_and(joins) && before.chars().rfind(|&c| !is_mark(c)).is_some_and(joins)
    }

    /// How many UTF-16 units before and after `piece` are letters of the same joined word, with their marks. They only
    /// shape the letters at its ends. `joined`: whether the text of that item joins the one before it in the same font.
    /// More than 127 on a side change no letter of the piece, so the count ends there.
    pub fn joined_around(&self, piece: &Range<usize>, joined: impl Fn(usize) -> bool) -> [u8; 2] {
        let units = self.utf16();
        let in_word = |at: usize| char::from_u32(units[at].into()).is_some_and(|c| joins(c) || is_mark(c));
        let source = |at: usize| self.items[self.items.partition_point(|item| item.end <= at)].source;
        let one_text = |at: usize| source(at - 1) == source(at) || joined(source(at));
        if piece.is_empty() {
            return [0, 0];
        }
        let before = (1..=piece.start).rev().take_while(|&at| in_word(at - 1) && one_text(at));
        let after = (piece.end..units.len()).take_while(|&at| in_word(at) && one_text(at));
        [
            if in_word(piece.start) { before.take(127).count() as u8 } else { 0 },
            if in_word(piece.end - 1) { after.take(127).count() as u8 } else { 0 },
        ]
    }

    /// Whether `c` stands on the letter before it, or only joins it to the next one: it has no width and no spacing.
    pub fn is_mark_or_joiner(c: char) -> bool {
        c == '\u{200D}' || is_mark(c)
    }

    /// How many UTF-16 units at the start of a fragment have no width: marks, or the rest of a ligature that starts in
    /// the text before.
    pub fn units_without_width(&self, f: &TextFragment) -> usize {
        (f.start..f.end).take_while(|&at| self.text.piece_width(at, at + 1) == 0.0).count()
    }

    /// A right-to-left fragment that ends in white space, as the text before it and the white
    /// space. The space is on the left of the text, but platforms do not agree on where they draw
    /// it when both are one line: Core Text puts it outside the line's origin. None for any other
    /// fragment.
    pub fn split_trailing_space(&self, f: &TextFragment) -> Option<(TextFragment, TextFragment)> {
        if !f.rtl {
            return None;
        }
        let units = &self.utf16()[f.start..f.end];
        let len = units.iter().rposition(|&c| !hangs(c))? + 1;
        if len == units.len() {
            return None;
        }
        let end = f.start + len;
        let width = snapped_width(self.text.piece_width(f.start, end), self.block.text.scale).min(f.width);
        let space = f.width - width;
        Some((
            TextFragment { end, x: f.x + space, width, ..*f },
            TextFragment { start: end, item_offset: f.item_offset + len, width: space, ..*f },
        ))
    }

    /// Puts the pieces of a line in visual order from `x` on, and returns the span of each inline
    /// box on the line. Only content is reordered: the left edge of a box is left of its leftmost
    /// content and the right edge is right of its rightmost content, whatever the levels in it are.
    /// A box whose content is not contiguous is one span (Blink splits it).
    pub(super) fn reorder(&self, pieces: &mut [Piece], mut x: f64) -> Vec<Option<BoxSpan>> {
        let order = visual_order(&self.piece_levels(pieces));
        // The box around each piece of content. A box without content is at its start edge.
        let holder = |k: usize| match self.items[pieces[k].item].kind {
            Kind::Open(b) => pieces.get(k + 1).is_some_and(|p| matches!(self.items[p.item].kind, Kind::Close(c) if c == b)).then_some(Some(b)),
            Kind::Close(_) => None,
            Kind::Text | Kind::Atomic(_) | Kind::Break => Some(self.items[pieces[k].item].parent),
        };
        let content: Vec<(usize, Option<usize>)> = order.into_iter().filter_map(|k| Some((k, holder(k)?))).collect();
        let around = |b: Option<usize>| std::iter::successors(b, |&b| self.boxes[b].parent);
        let mut ends: Vec<Option<(usize, usize)>> = vec![None; self.boxes.len()];
        // A line break and collapsed white space are not at their text (L1): they only place a box
        // that has nothing else on the line.
        let (wide, empty): (Vec<_>, Vec<_>) = content.iter().enumerate().partition(|&(_, &(k, _))| pieces[k].w > 0.0);
        for part in [wide, empty] {
            let placed: Vec<bool> = ends.iter().map(Option::is_some).collect();
            for (at, &(_, b)) in part {
                for b in around(b).filter(|&b| !placed[b]) {
                    ends[b].get_or_insert((at, at)).1 = at;
                }
            }
        }
        let mut spans: Vec<Option<BoxSpan>> = ends.iter().map(|e| e.map(|_| BoxSpan::default())).collect();
        for p in pieces.iter() {
            match self.items[p.item].kind {
                Kind::Open(b) => spans[b].iter_mut().for_each(|s| s.first = true),
                Kind::Close(b) => spans[b].iter_mut().for_each(|s| s.last = true),
                _ => {}
            }
        }
        let mut chain = Vec::new();
        for (at, &(k, b)) in content.iter().enumerate() {
            chain.clear();
            chain.extend(around(b));
            for &b in chain.iter().rev().filter(|&&b| ends[b].is_some_and(|e| e.0 == at)) {
                let (bx, Some(span)) = (&self.boxes[b], &mut spans[b]) else { continue };
                let (side, here) = if bx.rtl { (1, span.last) } else { (0, span.first) };
                span.left = x;
                if here {
                    span.left += bx.margin[side];
                    x += bx.edge(side);
                }
            }
            if !matches!(self.items[pieces[k].item].kind, Kind::Open(_)) {
                pieces[k].x = x;
                x += pieces[k].w + pieces[k].kerning;
            }
            for &b in chain.iter().filter(|&&b| ends[b].is_some_and(|e| e.1 == at)) {
                let (bx, Some(span)) = (&self.boxes[b], &mut spans[b]) else { continue };
                let (side, here) = if bx.rtl { (0, span.first) } else { (1, span.last) };
                span.right = x;
                if here {
                    x += bx.edge(side);
                    span.right = x - bx.margin[side];
                }
            }
        }
        spans
    }

    /// Embedding levels of a line's pieces in logical order: an inline box's start / end edge
    /// takes the level of the content after / before it, and white space and forced breaks at the
    /// end of the line take the paragraph's (UAX #9 L1).
    fn piece_levels(&self, pieces: &[Piece]) -> Vec<u8> {
        let text = self.text.utf16();
        let kind = |k: usize| self.items[pieces[k].item].kind;
        let content = |k: usize| !matches!(kind(k), Kind::Open(_) | Kind::Close(_));
        let level = |k: usize| self.items[pieces[k].item].level;
        let mut out: Vec<u8> = (0..pieces.len())
            .map(|k| match kind(k) {
                Kind::Open(_) => (k + 1..pieces.len()).find(|&j| content(j)).map_or(self.base_level, level),
                Kind::Close(_) => (0..k).rev().find(|&j| content(j)).map_or(self.base_level, level),
                _ => level(k),
            })
            .collect();
        for k in (0..pieces.len()).rev() {
            let (a, b) = pieces[k].range;
            let trailing = match kind(k) {
                // Box edges are not characters: they keep their content's level.
                Kind::Open(_) | Kind::Close(_) => continue,
                Kind::Break => true,
                Kind::Text => text[a..b].iter().all(|&c| c == NEWLINE || hangs(c)),
                Kind::Atomic(_) => false,
            };
            if !trailing {
                break;
            }
            out[k] = self.base_level;
        }
        out
    }
}

/// The two items whose texts meet at each edge inside a joined word. Between them are only marks and empty texts.
fn joined_edges(items: &[InlineItem]) -> impl Iterator<Item = (usize, usize)> + '_ {
    let mut before = None;
    items.iter().enumerate().filter_map(move |(i, item)| match item {
        InlineItem::Text { text, .. } => {
            let edge = before.filter(|_| text.chars().find(|&c| !is_mark(c)).is_some_and(joins));
            if let Some(last) = text.chars().rfind(|&c| !is_mark(c)) {
                before = joins(last).then_some(i);
            }
            edge.map(|first| (first, i))
        }
        InlineItem::Atomic { .. } | InlineItem::Break { .. } => {
            before = None;
            None
        }
        InlineItem::Open(_) | InlineItem::Close(_) => None,
    })
}

/// Marks stand on a letter and do not end a join.
fn is_mark(c: char) -> bool {
    unicode_bidi::bidi_class(c) == unicode_bidi::BidiClass::NSM
}

/// Whether `c` can join the letter beside it. Unicode's joining types are not here; the bidi class AL
/// stands for them: the letters of Arabic, Syriac and Thaana. It also takes letters that join on one side
/// only or not at all, and it misses the joined scripts of other classes (N'Ko, Adlam, Mandaic, Mongolian).
pub(super) fn joins(c: char) -> bool {
    c == '\u{200D}' || (c.is_alphabetic() && unicode_bidi::bidi_class(c) == unicode_bidi::BidiClass::AL)
}

/// Whether `text` can have right-to-left characters. Without one the bidi algorithm is skipped.
fn may_have_rtl(text: &str) -> bool {
    text.chars().any(|c| {
        matches!(c as u32, 0x0590..=0x08FF | 0xFB1D..=0xFDFF | 0xFE70..=0xFEFF | 0x10800..=0x10FFF | 0x1E800..=0x1EFFF | 0x200F | 0x202B | 0x202E | 0x2067)
    })
}

/// UAX #9 embedding levels per UTF-16 unit of `text` with base direction rtl / ltr, or None when
/// it is all left to right.
fn levels(text: &str, rtl: bool) -> Option<Vec<u8>> {
    let base = if rtl { unicode_bidi::Level::rtl() } else { unicode_bidi::Level::ltr() };
    let info = unicode_bidi::BidiInfo::new(text, Some(base));
    if !rtl && !info.has_rtl() {
        return None;
    }
    let mut out = Vec::with_capacity(text.len());
    for (b, c) in text.char_indices() {
        let l = info.levels[b].number();
        out.extend(std::iter::repeat_n(l, c.len_utf16()));
    }
    Some(out)
}

/// `items` with each text item split where the embedding level changes, and every item's level.
pub(super) fn split_runs(items: Vec<Item>, levels: &[u8]) -> Vec<Item> {
    let mut out = Vec::with_capacity(items.len());
    for it in items {
        let at = |i: usize| levels.get(i).copied().unwrap_or(0);
        match it.kind {
            Kind::Text if it.end > it.start => {
                let mut a = it.start;
                for i in it.start + 1..=it.end {
                    if i == it.end || at(i) != at(a) {
                        out.push(Item { start: a, end: i, level: at(a), ..it });
                        a = i;
                    }
                }
            }
            // An empty text has no level of its own. Another one than its neighbours have would part them.
            Kind::Text if it.start == levels.len() => out.push(Item { level: at(it.start.wrapping_sub(1)), ..it }),
            Kind::Text | Kind::Atomic(_) | Kind::Break => out.push(Item { level: at(it.start), ..it }),
            _ => out.push(it),
        }
    }
    out
}

/// The visual order of runs with these embedding levels (UAX #9 L2): from the highest level
/// down to the lowest odd one, every maximal sequence at that level or higher is reversed.
pub(super) fn visual_order(levels: &[u8]) -> Vec<usize> {
    let mut order: Vec<usize> = (0..levels.len()).collect();
    let Some(&max) = levels.iter().max() else { return order };
    let lowest_odd = levels.iter().copied().filter(|l| l % 2 == 1).min().unwrap_or(max + 1);
    let mut level = max;
    while level >= lowest_odd && level > 0 {
        let mut k = 0;
        while k < order.len() {
            if levels[order[k]] >= level {
                let start = k;
                while k < order.len() && levels[order[k]] >= level {
                    k += 1;
                }
                order[start..k].reverse();
            } else {
                k += 1;
            }
        }
        level -= 1;
    }
    order
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_paragraph_in_one_direction_has_no_levels() {
        assert_eq!(levels("only latin 12, 日本", false), None);
        assert_eq!(levels("ab", true), Some(vec![2, 2]));
    }

    #[test]
    fn levels_count_utf16_units() {
        // Base left to right: Latin 0, Hebrew 1, digits after Hebrew 2. The emoji is two units.
        assert_eq!(levels("a😀א1", false), Some(vec![0, 0, 0, 1, 2]));
    }

    #[test]
    fn a_join_across_texts_needs_a_letter_on_both_sides() {
        let text = |text: &str| InlineItem::Text {
            text: text.to_owned(), style: Default::default(), parent: None, nowrap: false,
        };
        let joins = |items: &[InlineItem]| joined_edges(items).next().is_some();
        let (meem, hah) = ("\u{645}", "\u{62D}");
        assert!(joins(&[text(meem), InlineItem::Open(0), text(hah), InlineItem::Close(0)]));
        assert!(joins(&[text(meem), text(""), text("\u{64F}"), text(hah)]), "nothing and a mark between");
        assert!(joins(&[text("a"), text(meem), text(hah)]), "the second edge");
        assert!(!joins(&[text("\u{645}\u{62D}")]), "one text has no edge");
        assert!(!joins(&[text(meem), InlineItem::Break { parent: None }, text(hah)]));
        for other in [" ", "a", "1", "\u{61F}", "\u{200C}", "\u{5D0}"] {
            assert!(!joins(&[text(meem), text(other), text(hah)]), "{other:?}");
        }
    }

    #[test]
    fn joined_texts_of_one_font_are_one_measurement() {
        use crate::style::TextStyle;
        let text = |text: &str, style: TextStyle| InlineItem::Text { text: text.to_owned(), style, parent: None, nowrap: false };
        let plain = || TextStyle::default();
        let red = || TextStyle { color: bake_css::Rgba::from_u8(255., 0., 0., 1.), underline: true, ..plain() };
        let joined = InlineParagraph::joined_texts;
        let (meem, hah) = ("\u{645}", "\u{62D}");
        let three = |middle: TextStyle| {
            [text(meem, plain()), InlineItem::Open(0), text(hah, middle), InlineItem::Close(0), text(meem, plain())]
        };
        assert_eq!(joined(&three(red())), [0..=4], "a color changes no width");
        for other in [
            TextStyle { font_size: 20., ..plain() },
            TextStyle { font_weight: 700, ..plain() },
            TextStyle { italic: true, ..plain() },
            TextStyle { letter_spacing: 1., ..plain() },
            TextStyle { font_variant_numeric: 1, ..plain() },
            TextStyle { font_family: Arc::new(vec!["Other".into()]), ..plain() },
        ] {
            assert!(joined(&three(other.clone())).is_empty(), "{other:?}");
        }
        let two_words = [text(meem, plain()), text(hah, red()), text(" ", plain()), text(meem, plain()), text(hah, red())];
        assert_eq!(joined(&two_words), [0..=1, 3..=4]);
        let big_mark = [text(meem, plain()), text("\u{64F}", TextStyle { font_size: 20., ..plain() }), text(hah, plain())];
        assert!(joined(&big_mark).is_empty(), "a mark of another size stands between them");
        let two_fonts = |items: &[InlineItem]| InlineParagraph::joins_two_fonts(items, &joined(items));
        let big = || TextStyle { font_size: 20., ..plain() };
        assert!(!two_fonts(&two_words) && !two_fonts(&[text(meem, plain()), text(" a", big())]));
        assert!(two_fonts(&three(big())) && two_fonts(&big_mark));
        assert!(two_fonts(&[text(meem, plain()), text(hah, red()), text(meem, big())]), "only the second edge");
    }

    #[test]
    fn letters_join_over_marks_and_not_over_a_space() {
        let joins = InlineParagraph::joins_between;
        assert!(joins("a\u{645}", "\u{62D}") && joins("\u{645}\u{64F}", "\u{62D}") && joins("\u{645}", "\u{64F}\u{62D}"));
        let mark = InlineParagraph::is_mark_or_joiner;
        assert!(mark('\u{64F}') && mark('\u{200D}') && !mark('\u{645}'));
        for (before, after) in [("", "\u{645}"), ("\u{645}", ""), ("\u{645} ", "\u{62D}"), ("\u{645}", " \u{62D}"), ("a", "b")] {
            assert!(!joins(before, after), "{before:?} {after:?}");
        }
    }

    #[test]
    fn runs_are_reversed_from_the_highest_level_down() {
        assert_eq!(visual_order(&[0, 0]), [0, 1]);
        assert_eq!(visual_order(&[1, 1]), [1, 0]);
        // Hebrew, digits, Hebrew: the digits keep their place between the swapped words.
        assert_eq!(visual_order(&[1, 2, 1]), [2, 1, 0]);
        assert_eq!(visual_order(&[0, 1, 2, 2, 1, 0]), [0, 4, 2, 3, 1, 5]);
    }
}
