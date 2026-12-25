//! Bidirectional text of an inline paragraph (UAX #9): embedding levels, runs of one level, and
//! their order on the line.
use std::sync::Arc;

use super::{InlineBox, InlineItem, InlineParagraph, Item, Kind, NEWLINE, Piece, TextFragment};
use crate::backend::TextBackend;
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
                x += pieces[k].w;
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
            Kind::Atomic(_) | Kind::Break => out.push(Item { level: at(it.start), ..it }),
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
    fn runs_are_reversed_from_the_highest_level_down() {
        assert_eq!(visual_order(&[0, 0]), [0, 1]);
        assert_eq!(visual_order(&[1, 1]), [1, 0]);
        // Hebrew, digits, Hebrew: the digits keep their place between the swapped words.
        assert_eq!(visual_order(&[1, 2, 1]), [2, 1, 0]);
        assert_eq!(visual_order(&[0, 1, 2, 2, 1, 0]), [0, 4, 2, 3, 1, 5]);
    }
}
