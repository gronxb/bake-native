//! The lines of a text field: where an offset is, which offset a point is, and how far to scroll.
//!
//! All offsets are UTF-8 bytes of the drawn text. All positions count from the top left corner of the
//! first line's box, before scrolling: a point in the field is there plus the field's [`Scroll`].
//! Text runs from left to right.

use std::borrow::Cow;
use std::ops::Range;
use std::rc::Rc;
use std::sync::Arc;

use super::kept::{LinePieces, TextPieces};

/// The width of the caret.
pub const CARET_WIDTH: f32 = 1.5;

/// The bytes of one line, without the line feed that ends it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct FieldLine {
    pub start: usize,
    pub end: usize,
}

/// One line for each line feed, and one more.
pub fn break_at_line_feeds(text: &str) -> Vec<FieldLine> {
    let mut start = 0;
    text.split('\n')
        .map(|part| {
            let line = FieldLine {
                start,
                end: start + part.len(),
            };
            start = line.end + 1;
            line
        })
        .collect()
}

/// The lines of a field's value, kept from one change of the value to the next. Only a field with several lines
/// has them: the one line of any other field needs no search through the text.
pub fn kept_lines(value: &str, multiline: bool, secure: bool) -> Option<Arc<[FieldLine]>> {
    (multiline && !secure).then(|| break_at_line_feeds(value).into())
}

/// The box the text is in, and how lines are placed in it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct FieldStyle {
    pub width: f32,
    pub height: f32,
    pub line_height: f32,
    /// 0 left, 1 center, 2 right.
    pub align: u8,
    /// A field with one line has it in the middle of the box, and shows no line feed as a break.
    pub multiline: bool,
    /// What is drawn and measured in one piece, from [`super::longest_piece`]. `None` with an engine that draws a line
    /// of any length.
    pub longest_piece: Option<super::Longest>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Rect {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

/// How far the text of a field has moved to the left and up.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Scroll {
    pub x: f32,
    pub y: f32,
}

pub struct FieldLines<'a, M> {
    text: &'a str,
    lines: Cow<'a, [FieldLine]>,
    style: FieldStyle,
    pieces: Option<Rc<TextPieces>>,
    measure: M,
}

impl<'a, M: Fn(&str) -> f32> FieldLines<'a, M> {
    /// `lines` holds at least one line, in the order of the text. `measure` gives the width of a part of one piece.
    pub fn new(
        text: &'a str,
        lines: impl Into<Cow<'a, [FieldLine]>>,
        style: FieldStyle,
        measure: M,
    ) -> Self {
        let lines = lines.into();
        debug_assert!(!lines.is_empty());
        Self {
            text,
            lines,
            style,
            pieces: None,
            measure,
        }
    }

    /// With the kept pieces of this text. Without them, a line is cut each time it is asked for.
    pub fn with_pieces(mut self, pieces: Option<Rc<TextPieces>>) -> Self {
        self.pieces = pieces;
        self
    }

    /// A line in pieces. `None` when it is drawn and measured as a whole.
    fn cut(&self, index: usize) -> Option<Rc<LinePieces>> {
        let (longest, line) = (self.style.longest_piece?, self.line_text(index));
        Some(match &self.pieces {
            Some(kept) => kept.line(index, line, longest, &self.measure),
            None => Rc::new(LinePieces::of(line, longest, &self.measure)),
        })
    }

    /// The field with a new line at each line feed, or with one line when it takes no more.
    pub fn of(text: &'a str, style: FieldStyle, measure: M) -> Self {
        let lines = if style.multiline {
            break_at_line_feeds(text)
        } else {
            vec![FieldLine {
                start: 0,
                end: text.len(),
            }]
        };
        Self::new(text, lines, style, measure)
    }

    /// The field with the lines from [`kept_lines`], so the work does not grow with the text. Without them, or when
    /// they are of a text of another length, it is [`FieldLines::of`].
    pub fn kept(
        text: &'a str,
        kept: Option<&'a [FieldLine]>,
        style: FieldStyle,
        measure: M,
    ) -> Self {
        match kept {
            Some(lines) if style.multiline && lines.last().is_some_and(|l| l.end == text.len()) => {
                Self::new(text, lines, style, measure)
            }
            _ => Self::of(text, style, measure),
        }
    }

    /// Whether any of the text can be seen.
    pub fn has_room(&self) -> bool {
        self.style.width > 0.0 && self.style.height > 0.0
    }

    /// The lines the text takes, wherever it is scrolled to. A field without text has none.
    pub fn count(&self) -> usize {
        if self.text.is_empty() {
            0
        } else {
            self.lines.len()
        }
    }

    pub fn line(&self, index: usize) -> FieldLine {
        self.lines[index]
    }

    pub fn line_text(&self, index: usize) -> &'a str {
        let FieldLine { start, end } = self.lines[index];
        &self.text[start..end]
    }

    /// The line an offset is on. The offset of a line feed is the end of the line before it.
    pub fn line_of(&self, at: usize) -> usize {
        self.lines
            .partition_point(|l| l.start <= at)
            .saturating_sub(1)
    }

    pub fn line_top(&self, index: usize) -> f32 {
        if self.style.multiline {
            index as f32 * self.style.line_height
        } else {
            (self.style.height - self.style.line_height) * 0.5
        }
    }

    /// Where the text of a line starts. A line wider than the field starts at its left edge.
    pub fn line_x(&self, index: usize) -> f32 {
        let room = || (self.style.width - self.line_width(index)).max(0.0);
        match self.style.align {
            1 => room() * 0.5,
            2 => room(),
            _ => 0.0,
        }
    }

    /// The place of a line's text, as wide as the field.
    pub fn line_box(&self, index: usize) -> Rect {
        Rect {
            x: self.line_x(index),
            y: self.line_top(index),
            w: self.style.width,
            h: self.style.line_height,
        }
    }

    /// The pieces of a line that can be seen, each with the place where it starts.
    pub fn visible_pieces(&self, index: usize, scroll: Scroll) -> Vec<(&'a str, Rect)> {
        let (line, whole) = (self.line_text(index), self.line_box(index));
        let Some(cut) = self.cut(index) else {
            return vec![(line, whole)];
        };
        let start = whole.x;
        // A letter can be drawn a little outside its own width.
        let near = self.style.line_height;
        let (from, to) = (scroll.x - near - start, scroll.x + self.style.width + near - start);
        let first = cut.pieces.partition_point(|piece| piece.x + piece.width < from);
        let seen = cut.pieces[first..].iter().take_while(|piece| piece.x <= to);
        seen.map(|piece| (&line[piece.range.clone()], Rect { x: start + piece.x, ..whole })).collect()
    }

    fn line_width(&self, index: usize) -> f32 {
        self.advance(index, self.lines[index].end)
    }

    fn advance(&self, index: usize, at: usize) -> f32 {
        let line = self.line_text(index);
        let at = at.saturating_sub(self.lines[index].start).min(line.len());
        match self.cut(index) {
            Some(cut) => cut.advance(line, at, &self.measure),
            None => (self.measure)(&line[..at]),
        }
    }

    /// The caret before the character at `at`. On a line that fits the field it stays inside the field.
    pub fn caret(&self, at: usize) -> Rect {
        let index = self.line_of(at);
        let x = self.line_x(index) + self.advance(index, at);
        let fits = self.line_width(index) <= self.style.width;
        Rect {
            x: if fits {
                x.min(self.style.width - CARET_WIDTH).max(0.0)
            } else {
                x
            },
            y: self.line_top(index),
            w: CARET_WIDTH,
            h: self.style.line_height,
        }
    }

    /// The part of `range` that is on one line, as a box of the line's height. `None` when it has no character there.
    pub fn span(&self, index: usize, range: &Range<usize>) -> Option<Rect> {
        let line = self.lines[index];
        let (from, to) = (range.start.max(line.start), range.end.min(line.end));
        (from < to).then(|| {
            let x = self.advance(index, from);
            Rect {
                x: self.line_x(index) + x,
                y: self.line_top(index),
                w: (self.advance(index, to) - x).max(2.0),
                h: self.style.line_height,
            }
        })
    }

    /// The lines of which a part can be seen.
    pub fn visible(&self, scroll: Scroll) -> Range<usize> {
        if !self.style.multiline {
            return 0..1;
        }
        let of = |y: f32| (y / self.style.line_height).max(0.0);
        let first = (of(scroll.y).floor() as usize).min(self.lines.len());
        let end = (of(scroll.y + self.style.height).ceil() as usize).min(self.lines.len());
        first..end.max(first)
    }

    /// The offset nearest to a point. Above the first line that is a place on the first line, below the last on the last.
    pub fn hit(&self, x: f32, y: f32) -> usize {
        let index = if self.style.multiline {
            ((y / self.style.line_height).max(0.0) as usize).min(self.lines.len() - 1)
        } else {
            0
        };
        self.nearest(index, x)
    }

    fn nearest(&self, index: usize, x: f32) -> usize {
        let line = self.lines[index];
        let text = self.line_text(index);
        let x = x - self.line_x(index);
        // The character under `x`: widths grow with the offset, so half the rest falls away each time.
        let width_to = |b: usize| self.advance(index, line.start + b);
        // In a line that is cut, only the piece under `x` can have it.
        let within = self.cut(index).and_then(|cut| cut.at(x).map(|piece| piece.range.clone())).unwrap_or(0..text.len());
        let stops: Vec<usize> = text[within.clone()]
            .char_indices()
            .map(|(b, _)| within.start + b)
            .chain([within.end])
            .collect();
        let after = stops.partition_point(|&b| width_to(b) <= x);
        let (Some(&right), Some(&left)) = (
            stops.get(after),
            after.checked_sub(1).and_then(|i| stops.get(i)),
        ) else {
            return line.start + if after == 0 { within.start } else { within.end };
        };
        let middle = (width_to(left) + width_to(right)) * 0.5;
        line.start + if x < middle { left } else { right }
    }

    /// The offset one line up or down, as near as possible to `x`. Up from the first line is the start of the
    /// text and down from the last its end, as in Chromium.
    pub fn vertical(&self, at: usize, x: f32, down: bool) -> usize {
        let index = self.line_of(at);
        match (down, index) {
            (false, 0) => 0,
            (true, _) if index + 1 == self.lines.len() => self.text.len(),
            (false, _) => self.nearest(index - 1, x),
            (true, _) => self.nearest(index + 1, x),
        }
    }

    /// The farthest the text can scroll while the caret is at `at`. In x only the caret's line counts.
    fn farthest(&self, at: usize) -> Scroll {
        let index = self.line_of(at);
        let width = self.line_width(index);
        Scroll {
            x: if width > self.style.width {
                width + CARET_WIDTH - self.style.width
            } else {
                0.0
            },
            y: self.farthest_y(),
        }
    }

    fn farthest_y(&self) -> f32 {
        if self.style.multiline {
            (self.lines.len() as f32 * self.style.line_height - self.style.height).max(0.0)
        } else {
            0.0
        }
    }

    /// `scroll` within what the text has now.
    pub fn clamp(&self, scroll: Scroll, at: usize) -> Scroll {
        let far = self.farthest(at);
        Scroll {
            x: scroll.x.clamp(0.0, far.x),
            y: scroll.y.clamp(0.0, far.y),
        }
    }

    /// The smallest change of `scroll` that shows the caret at `at`.
    pub fn reveal(&self, scroll: Scroll, at: usize) -> Scroll {
        let caret = self.caret(at);
        let toward =
            |from: f32, start: f32, len: f32, view: f32| from.max(start + len - view).min(start);
        let y = if self.style.multiline {
            toward(scroll.y, caret.y, caret.h, self.style.height)
        } else {
            0.0
        };
        self.clamp(
            Scroll {
                x: toward(scroll.x, caret.x, caret.w, self.style.width),
                y,
            },
            at,
        )
    }

    /// `scroll` after a turn of the wheel, with the caret at `at`. `None` when the text cannot move further, so
    /// the page may.
    pub fn wheel(&self, scroll: Scroll, dx: f32, dy: f32, at: usize) -> Option<Scroll> {
        let next = self.clamp(
            Scroll {
                x: scroll.x + dx,
                y: scroll.y + dy,
            },
            at,
        );
        (next != self.clamp(scroll, at)).then_some(next)
    }
}

#[cfg(test)]
#[path = "lines_tests.rs"]
mod tests;
