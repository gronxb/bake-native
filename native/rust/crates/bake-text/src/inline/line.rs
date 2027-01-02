//! One line of an inline paragraph: which items are on it, and how wide their pieces are. Line breaking, intrinsic
//! widths, alignment and placing all read the widths here.
use super::{AtomicMetrics, InlineParagraph, Item, Kind, NEWLINE};
use crate::style::WhiteSpace;
use crate::{layout::hangs, line_fit::snapped_width};

/// One item, or the part of a text item, on a line that is laid out.
#[derive(Clone, Copy)]
pub(super) struct Piece {
    pub item: usize,
    pub range: (usize, usize),
    pub x: f64,
    pub w: f64,
    /// Between this piece and the one on its right. Negative: they are closer.
    pub kerning: f64,
}

impl InlineParagraph {
    /// Index of the first item that may be on a line starting at `s`.
    fn first_item(&self, s: usize) -> usize {
        self.items.partition_point(|it| it.end < s || (it.end == s && it.start < s))
    }

    /// Whether marker / unit item `it` belongs to the line `[s, e)` (`last`: the paragraph's last line).
    fn on_line(&self, it: &Item, s: usize, e: usize, last: bool) -> bool {
        match it.kind {
            Kind::Text => it.start < e && it.end > s,
            Kind::Atomic(_) | Kind::Block(_) | Kind::Break => it.start >= s && it.start < e,
            Kind::Open(_) => (it.start >= s && it.start < e) || (last && it.start == e),
            Kind::Close(b) => {
                let open = self.box_range[b].0;
                if open == it.start {
                    (open >= s && open < e) || (last && open == e)
                } else {
                    // The end of a box after a block in it goes to the next line.
                    (it.start > s && it.start < e)
                        || (it.start == e && (last || !self.ends_a_block(e)))
                        || (it.start == s && self.ends_a_block(s))
                }
            }
        }
    }

    /// Walks the line `[s, e)` in order; text pieces end at `clip` (hanging white space trimmed
    /// for fit widths). A text piece is as wide as its advance rounded up to the layout unit
    /// (Blink's `ShapeResult::SnappedWidth`). Returns the line's width.
    pub(super) fn walk(
        &self,
        s: usize,
        e: usize,
        clip: usize,
        last: bool,
        atomics: &[AtomicMetrics],
        mut f: impl FnMut(Piece),
    ) -> f64 {
        let mut x = 0.0;
        let text = self.text.utf16();
        // White space that hangs at the end has no kerning: the line is as wide as without it.
        let kerned_end = if self.kerning.is_empty() { s } else { self.trim(s, e) };
        for i in self.first_item(s)..self.items.len() {
            let it = &self.items[i];
            if it.start > e {
                break;
            }
            if !self.on_line(it, s, e, last) {
                continue;
            }
            let mut kerning = 0.0;
            let (range, w) = match it.kind {
                Kind::Text => {
                    let a = it.start.max(s);
                    let mut m = it.end.min(clip).max(a);
                    while m > a && text[m - 1] == NEWLINE {
                        m -= 1;
                    }
                    let advance = if m > a { self.text.piece_width(a, m) } else { 0.0 };
                    let w = snapped_width(advance, self.block.text.scale);
                    if m > a && let Some(between) = self.kerning_right_of(it, (a, m), s, kerned_end) {
                        kerning = snapped_width(advance + between, self.block.text.scale) - w;
                    }
                    ((a, it.end.min(clip).max(a)), w)
                }
                Kind::Atomic(k) | Kind::Block(k) => ((it.start, it.end), atomics.get(k).map_or(0.0, |a| a.width)),
                Kind::Break => ((it.start, it.end), 0.0),
                Kind::Open(bx) => ((it.start, it.start), self.boxes[bx].edge(0)),
                Kind::Close(bx) => ((it.start, it.start), self.boxes[bx].edge(1)),
            };
            f(Piece { item: i, range, x, w, kerning });
            x += w + kerning;
        }
        x
    }

    /// The kerning between `it`'s part `[a, m)` and the piece on its right, when both are on the line `[s, end)`:
    /// the next text, or the one before in text that runs from right to left.
    fn kerning_right_of(&self, it: &Item, (a, m): (usize, usize), s: usize, end: usize) -> Option<f64> {
        let at = if it.level % 2 == 0 { m } else { a };
        if at <= s || at >= end {
            return None;
        }
        self.kerning.binary_search_by_key(&at, |&(at, _)| at).ok().map(|i| self.kerning[i].1)
    }

    /// `[s, e)` without hanging white space at its end.
    pub(super) fn trim(&self, s: usize, e: usize) -> usize {
        let text = self.text.utf16();
        let preserve = matches!(self.block.white_space, WhiteSpace::Pre | WhiteSpace::BreakSpaces);
        let mut end = e;
        while end > s && (text[end - 1] == NEWLINE || (!preserve && hangs(text[end - 1]))) {
            end -= 1;
        }
        end
    }

    /// Width of the line `[s, e)` for fitting and alignment (hanging white space excluded).
    pub(super) fn line_width(&self, s: usize, e: usize, atomics: &[AtomicMetrics]) -> f64 {
        let last = e == self.len();
        self.walk(s, e, self.trim(s, e), last, atomics, |_| {})
    }
}
