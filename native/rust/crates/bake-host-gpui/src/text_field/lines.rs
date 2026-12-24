//! The lines of a text field: where an offset is, which offset a point is, and how far to scroll.
//!
//! All offsets are UTF-8 bytes of the drawn text. All positions count from the top left corner of the
//! first line's box, before scrolling: a point in the field is there plus the field's [`Scroll`].
//! Text runs from left to right.

use std::borrow::Cow;
use std::ops::Range;

/// The width of the caret.
pub const CARET_WIDTH: f32 = 1.5;

/// The bytes of one line, without the line feed that ends it. A line that the width of the field ends goes on
/// where the next one starts, and keeps the spaces before that.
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

/// The lines of a text in a box `width` wide.
pub fn wrap(
    text: &str,
    width: f32,
    word_break: u8,
    measure: impl FnMut(&str) -> f32,
) -> Vec<FieldLine> {
    rewrap(&[], text, 0..0, text.len(), width, word_break, measure)
}

/// The lines of `text` after an edit, from the lines `old` before it: the bytes `edited` of the old text became
/// `now` bytes. Only the paragraphs that the edit touched are measured. A paragraph starts over from its first line,
/// because a break can depend on a word that lines further down cut.
pub fn rewrap(
    old: &[FieldLine],
    text: &str,
    edited: Range<usize>,
    now: usize,
    width: f32,
    word_break: u8,
    mut measure: impl FnMut(&str) -> f32,
) -> Vec<FieldLine> {
    let bytes = text.as_bytes();
    let from = bytes[..edited.start]
        .iter()
        .rposition(|&b| b == b'\n')
        .map_or(0, |at| at + 1);
    let after = edited.start + now;
    let to = bytes[after..]
        .iter()
        .position(|&b| b == b'\n')
        .map_or(text.len(), |at| after + at);
    let mut lines: Vec<FieldLine> = old.iter().take_while(|l| l.start < from).copied().collect();
    for part in break_at_line_feeds(&text[from..to]) {
        let start = from + part.start;
        let para = &text[start..from + part.end];
        if para.is_empty() || !(width > 0.0) || measure(para) <= width {
            lines.push(FieldLine { start, end: start + para.len() });
        } else {
            let wrapped = crate::host::wrap_ranges(para, width, word_break, &mut measure);
            lines.extend(wrapped.into_iter().map(|l| FieldLine { start: start + l.start, end: start + l.end }));
        }
    }
    // The end of the last edited paragraph in the old text. The lines after it only move.
    let old_to = edited.end + (to - after);
    let rest = &old[old.partition_point(|l| l.start <= old_to)..];
    lines.extend(rest.iter().map(|l| FieldLine {
        start: l.start - old_to + to,
        end: l.end - old_to + to,
    }));
    lines
}

/// What changed from `old` to `new`: the bytes of `old` that are gone, and how many stand there in `new`.
pub fn edit_between(old: &str, new: &str) -> (Range<usize>, usize) {
    let most = old.len().min(new.len());
    let same = |(a, b): &(u8, u8)| a == b;
    let mut head = old.bytes().zip(new.bytes()).take_while(same).count();
    while !(old.is_char_boundary(head) && new.is_char_boundary(head)) {
        head -= 1;
    }
    let mut tail = old.bytes().rev().zip(new.bytes().rev()).take(most - head).take_while(same).count();
    while !(old.is_char_boundary(old.len() - tail) && new.is_char_boundary(new.len() - tail)) {
        tail -= 1;
    }
    (head..old.len() - tail, new.len() - tail - head)
}

/// A place for the caret. Where the width of the field ends a line, the same offset is the end of that line and the
/// start of the next, so an offset alone does not say where the caret is.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Place {
    pub at: usize,
    /// At such an offset: on the line that ends there.
    pub ends_line: bool,
}

impl From<usize> for Place {
    fn from(at: usize) -> Self {
        Self { at, ends_line: false }
    }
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
    /// The field breaks a line that is wider than itself, so its text never moves sideways.
    pub wraps: bool,
    /// CSS `word-break`: 0 normal, 1 break-all, 2 keep-all.
    pub word_break: u8,
}

/// Whether a field breaks lines that are too wide. `white-space` 1 is `nowrap` and 2 is `pre`.
pub fn wraps(multiline: bool, white_space: u8) -> bool {
    multiline && !matches!(white_space, 1 | 2)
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
    measure: M,
}

impl<'a, M: Fn(&str) -> f32> FieldLines<'a, M> {
    /// `lines` holds at least one line, in the order of the text. `measure` gives the width of a piece of one line.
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
            measure,
        }
    }

    /// The field with its lines found anew.
    pub fn of(text: &'a str, style: FieldStyle, measure: M) -> Self {
        let lines = if style.wraps {
            wrap(text, style.width, style.word_break, &measure)
        } else if style.multiline {
            break_at_line_feeds(text)
        } else {
            vec![FieldLine {
                start: 0,
                end: text.len(),
            }]
        };
        Self::new(text, lines, style, measure)
    }

    /// The field with lines found before, so the work does not grow with the text. Without them, or when they are of a
    /// text of another length, it is [`FieldLines::of`].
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

    /// The line a place is on. The offset of a line feed is the end of the line before it.
    pub fn line_of(&self, place: impl Into<Place>) -> usize {
        let Place { at, ends_line } = place.into();
        let index = self.lines.partition_point(|l| l.start <= at).saturating_sub(1);
        if ends_line && index > 0 && self.lines[index - 1].end == at {
            index - 1
        } else {
            index
        }
    }

    /// The first or the last place on the line of `place`.
    pub fn edge(&self, place: impl Into<Place>, end: bool) -> Place {
        let FieldLine { start, end: last } = self.lines[self.line_of(place)];
        Place { at: if end { last } else { start }, ends_line: end }
    }

    /// The width a line takes in the field. Spaces at the end of a wrapped line hang out of it.
    fn shown_width(&self, index: usize) -> f32 {
        let text = self.line_text(index);
        (self.measure)(if self.style.wraps { text.trim_end_matches(' ') } else { text })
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
        let room = || (self.style.width - self.shown_width(index)).max(0.0);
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

    fn advance(&self, index: usize, at: usize) -> f32 {
        let FieldLine { start, end } = self.lines[index];
        (self.measure)(&self.text[start..at.clamp(start, end)])
    }

    /// The caret before the character at `place`. On a line that fits the field it stays inside the field.
    pub fn caret(&self, place: impl Into<Place>) -> Rect {
        let place = place.into();
        let index = self.line_of(place);
        let x = self.line_x(index) + self.advance(index, place.at);
        let fits = self.style.wraps || (self.measure)(self.line_text(index)) <= self.style.width;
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
            let left = self.line_x(index);
            let (x, end) = (left + self.advance(index, from), left + self.advance(index, to));
            Rect {
                x,
                y: self.line_top(index),
                w: (end - x).max(2.0),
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

    /// The place nearest to a point. Above the first line that is a place on the first line, below the last on the last.
    pub fn hit(&self, x: f32, y: f32) -> Place {
        let index = if self.style.multiline {
            ((y / self.style.line_height).max(0.0) as usize).min(self.lines.len() - 1)
        } else {
            0
        };
        self.nearest(index, x)
    }

    fn nearest(&self, index: usize, x: f32) -> Place {
        let at = self.nearest_offset(index, x);
        Place { at, ends_line: at == self.lines[index].end }
    }

    fn nearest_offset(&self, index: usize, x: f32) -> usize {
        let line = self.lines[index];
        let text = self.line_text(index);
        let x = x - self.line_x(index);
        // The character under `x`: widths grow with the offset, so half the rest falls away each time.
        let stops: Vec<usize> = text
            .char_indices()
            .map(|(b, _)| b)
            .chain([text.len()])
            .collect();
        let after = stops.partition_point(|&b| (self.measure)(&text[..b]) <= x);
        let (Some(&right), Some(&left)) = (
            stops.get(after),
            after.checked_sub(1).and_then(|i| stops.get(i)),
        ) else {
            return if after == 0 { line.start } else { line.end };
        };
        let middle = ((self.measure)(&text[..left]) + (self.measure)(&text[..right])) * 0.5;
        line.start + if x < middle { left } else { right }
    }

    /// The place one line up or down, as near as possible to `x`. Up from the first line is the start of the
    /// text and down from the last its end, as in Chromium.
    pub fn vertical(&self, from: impl Into<Place>, x: f32, down: bool) -> Place {
        let index = self.line_of(from);
        match (down, index) {
            (false, 0) => 0.into(),
            (true, _) if index + 1 == self.lines.len() => self.text.len().into(),
            (false, _) => self.nearest(index - 1, x),
            (true, _) => self.nearest(index + 1, x),
        }
    }

    /// The farthest the text can scroll while the caret is at `at`. In x only the caret's line counts.
    fn farthest(&self, at: Place) -> Scroll {
        let over = if self.style.wraps {
            0.0
        } else {
            (self.measure)(self.line_text(self.line_of(at))) - self.style.width
        };
        Scroll {
            x: if over > 0.0 { over + CARET_WIDTH } else { 0.0 },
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
    pub fn clamp(&self, scroll: Scroll, at: impl Into<Place>) -> Scroll {
        let far = self.farthest(at.into());
        Scroll {
            x: scroll.x.clamp(0.0, far.x),
            y: scroll.y.clamp(0.0, far.y),
        }
    }

    /// The smallest change of `scroll` that shows the caret at `at`.
    pub fn reveal(&self, scroll: Scroll, at: impl Into<Place>) -> Scroll {
        let at = at.into();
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
    pub fn wheel(&self, scroll: Scroll, dx: f32, dy: f32, at: impl Into<Place>) -> Option<Scroll> {
        let at = at.into();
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
