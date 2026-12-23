//! Desktop text editing, cursor/selection state, and IME composition helpers
//! for `bake-host-gpui` (compatible with GPUI's UTF-16 `EntityInputHandler` API).

use std::ops::Range;

use crate::text_field::FieldView;
pub use crate::text_field::shown::{
    clamp_char_boundary, utf8_range_to_utf16, utf8_to_utf16_offset, utf16_range_to_utf8,
    utf16_to_utf8_offset,
};

/// The text an input method still has open, and the whole value it belongs to.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Composition {
    range: Range<usize>,
    value: String,
}

/// Per-control cursor, selection, IME composition (marked text), and undo state.
/// All offsets are stored in UTF-8 byte indices into the control's `value` string.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct TextEditState {
    pub anchor: usize,
    pub cursor: usize,
    composition: Option<Composition>,
    pub undo_stack: Vec<(String, usize, usize)>,
    pub view: FieldView,
}

pub fn prev_char_boundary(s: &str, idx: usize) -> usize {
    let i = clamp_char_boundary(s, idx);
    s[..i].char_indices().next_back().map_or(0, |(b, _)| b)
}

pub fn next_char_boundary(s: &str, idx: usize) -> usize {
    let i = clamp_char_boundary(s, idx);
    if i >= s.len() {
        return s.len();
    }
    s[i..]
        .chars()
        .next()
        .map_or(s.len(), |c| (i + c.len_utf8()).min(s.len()))
}

#[inline]
fn is_word_char(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

pub fn prev_word_boundary(s: &str, idx: usize) -> usize {
    let mut i = clamp_char_boundary(s, idx);
    // Skip trailing whitespace / punctuation before the word
    while i > 0 {
        let p = prev_char_boundary(s, i);
        let ch = s[p..i].chars().next().unwrap_or(' ');
        if is_word_char(ch) {
            break;
        }
        i = p;
    }
    // Walk to the start of the word
    while i > 0 {
        let p = prev_char_boundary(s, i);
        let ch = s[p..i].chars().next().unwrap_or(' ');
        if !is_word_char(ch) {
            break;
        }
        i = p;
    }
    i
}

pub fn next_word_boundary(s: &str, idx: usize) -> usize {
    let mut i = clamp_char_boundary(s, idx);
    while i < s.len() {
        let n = next_char_boundary(s, i);
        let ch = s[i..n].chars().next().unwrap_or(' ');
        if is_word_char(ch) {
            break;
        }
        i = n;
    }
    while i < s.len() {
        let n = next_char_boundary(s, i);
        let ch = s[i..n].chars().next().unwrap_or(' ');
        if !is_word_char(ch) {
            break;
        }
        i = n;
    }
    i
}

pub fn word_range_at(s: &str, idx: usize) -> Range<usize> {
    if s.is_empty() {
        return 0..0;
    }
    let i = clamp_char_boundary(s, idx);
    let probe = if i < s.len() {
        i
    } else {
        prev_char_boundary(s, i)
    };
    let target_word = s[probe..].chars().next().is_some_and(is_word_char);
    let mut start = probe;
    while start > 0 {
        let p = prev_char_boundary(s, start);
        let ch = s[p..start].chars().next().unwrap_or(' ');
        if is_word_char(ch) != target_word {
            break;
        }
        start = p;
    }
    let mut end = next_char_boundary(s, probe);
    while end < s.len() {
        let n = next_char_boundary(s, end);
        let ch = s[end..n].chars().next().unwrap_or(' ');
        if is_word_char(ch) != target_word {
            break;
        }
        end = n;
    }
    start..end
}

pub fn line_start(s: &str, idx: usize) -> usize {
    let i = clamp_char_boundary(s, idx);
    s[..i].rfind('\n').map_or(0, |pos| pos + 1)
}

pub fn line_end(s: &str, idx: usize) -> usize {
    let i = clamp_char_boundary(s, idx);
    s[i..].find('\n').map_or(s.len(), |off| i + off)
}

fn truncate_to_max_chars(replacement: &str, current_len_chars: usize, removed_chars: usize, max_length: Option<u32>) -> &str {
    let Some(limit) = max_length else {
        return replacement;
    };
    let limit = limit as usize;
    let remaining = current_len_chars.saturating_sub(removed_chars);
    let allowed = limit.saturating_sub(remaining);
    if replacement.chars().count() <= allowed {
        return replacement;
    }
    match replacement.char_indices().nth(allowed) {
        Some((byte_idx, _)) => &replacement[..byte_idx],
        None => replacement,
    }
}

impl TextEditState {
    pub fn at_end(text: &str) -> Self {
        let end = text.len();
        Self {
            anchor: end,
            cursor: end,
            composition: None,
            undo_stack: Vec::new(),
            view: FieldView::default(),
        }
    }

    /// Fits this state to `text`, the control's value now.
    pub fn clamp_to(&mut self, text: &str) {
        self.anchor = clamp_char_boundary(text, self.anchor);
        self.cursor = clamp_char_boundary(text, self.cursor);
        if self.marked_range(text).is_none() {
            self.composition = None;
        }
    }

    /// The open part of `text`, the control's value now. A value the app has set since the last key ends the
    /// composition, also one of the same length (#771).
    pub fn marked_range(&self, text: &str) -> Option<Range<usize>> {
        self.composition
            .as_ref()
            .filter(|open| open.value == text)
            .map(|open| open.range.clone())
    }

    pub fn selection_range(&self, text: &str) -> Range<usize> {
        let a = clamp_char_boundary(text, self.anchor);
        let c = clamp_char_boundary(text, self.cursor);
        a.min(c)..a.max(c)
    }

    /// Where Up or Down without Shift begins. With `mac`, Up begins at the start of the selection and Down at its end,
    /// as in Chromium on macOS. Elsewhere both begin at the caret.
    pub fn line_move_start(&self, text: &str, down: bool, mac: bool) -> usize {
        let selected = self.selection_range(text);
        match (mac, down) {
            (false, _) => self.cursor,
            (true, false) => selected.start,
            (true, true) => selected.end,
        }
    }

    pub fn is_reversed(&self) -> bool {
        self.cursor < self.anchor
    }

    pub fn selected_text<'a>(&self, text: &'a str) -> &'a str {
        let r = self.selection_range(text);
        &text[r]
    }

    fn push_undo(&mut self, value: &str) {
        if self.undo_stack.last().is_some_and(|(v, _, _)| v == value) {
            return;
        }
        if self.undo_stack.len() >= 64 {
            self.undo_stack.remove(0);
        }
        self.undo_stack
            .push((value.to_owned(), self.anchor, self.cursor));
    }

    pub fn set_cursor(&mut self, text: &str, pos: usize, extend: bool) {
        let p = clamp_char_boundary(text, pos);
        self.cursor = p;
        if !extend {
            self.anchor = p;
        }
        self.composition = None;
        self.view.caret_moved();
    }

    pub fn set_selection(&mut self, text: &str, anchor: usize, cursor: usize) {
        self.anchor = clamp_char_boundary(text, anchor);
        self.cursor = clamp_char_boundary(text, cursor);
        self.composition = None;
        self.view.caret_moved();
    }

    /// Selects the whole text without scrolling to its end, as in Chromium.
    pub fn select_all(&mut self, text: &str) {
        self.anchor = 0;
        self.cursor = text.len();
        self.composition = None;
        self.view.forget_goal();
    }

    pub fn unmark_text(&mut self) {
        self.composition = None;
    }

    pub fn move_left(&mut self, text: &str, extend: bool, word: bool) {
        self.clamp_to(text);
        let sel = self.selection_range(text);
        if !extend && !sel.is_empty() {
            self.anchor = sel.start;
            self.cursor = sel.start;
            self.view.caret_moved();
            return;
        }
        let next = if word {
            prev_word_boundary(text, self.cursor)
        } else {
            prev_char_boundary(text, self.cursor)
        };
        self.set_cursor(text, next, extend);
    }

    pub fn move_right(&mut self, text: &str, extend: bool, word: bool) {
        self.clamp_to(text);
        let sel = self.selection_range(text);
        if !extend && !sel.is_empty() {
            self.anchor = sel.end;
            self.cursor = sel.end;
            self.view.caret_moved();
            return;
        }
        let next = if word {
            next_word_boundary(text, self.cursor)
        } else {
            next_char_boundary(text, self.cursor)
        };
        self.set_cursor(text, next, extend);
    }

    pub fn move_home(&mut self, text: &str, extend: bool, multiline: bool) {
        self.clamp_to(text);
        let pos = if multiline {
            line_start(text, self.cursor)
        } else {
            0
        };
        self.set_cursor(text, pos, extend);
    }

    pub fn move_end(&mut self, text: &str, extend: bool, multiline: bool) {
        self.clamp_to(text);
        let pos = if multiline {
            line_end(text, self.cursor)
        } else {
            text.len()
        };
        self.set_cursor(text, pos, extend);
    }

    pub fn replace_range_utf8(
        &mut self,
        value: &mut String,
        range: Range<usize>,
        new_text: &str,
        max_length: Option<u32>,
        record_undo: bool,
    ) -> Range<usize> {
        let start = clamp_char_boundary(value, range.start);
        let end = clamp_char_boundary(value, range.end).max(start);
        let total_chars = value.chars().count();
        let removed_chars = value[start..end].chars().count();
        let clipped = truncate_to_max_chars(new_text, total_chars, removed_chars, max_length);
        if record_undo {
            self.push_undo(value);
        }
        value.replace_range(start..end, clipped);
        let inserted_end = start + clipped.len();
        self.anchor = inserted_end;
        self.cursor = inserted_end;
        self.view.caret_moved();
        start..inserted_end
    }

    /// Insert text at the current cursor / selection (or replace active IME marked range).
    pub fn insert_text(&mut self, value: &mut String, text: &str, max_length: Option<u32>) -> bool {
        self.clamp_to(value);
        let range = self
            .composition
            .take()
            .map(|open| open.range)
            .unwrap_or_else(|| self.selection_range(value));
        let before = value.clone();
        self.replace_range_utf8(value, range, text, max_length, true);
        *value != before || !text.is_empty()
    }

    /// Commit / replace text for GPUI `EntityInputHandler::replace_text_in_range`.
    pub fn replace_text_in_utf16_range(
        &mut self,
        value: &mut String,
        range_utf16: Option<Range<usize>>,
        new_text: &str,
        max_length: Option<u32>,
    ) -> bool {
        self.clamp_to(value);
        let range = range_utf16
            .map(|r| utf16_range_to_utf8(value, r))
            .or_else(|| self.marked_range(value))
            .unwrap_or_else(|| self.selection_range(value));
        self.composition = None;
        self.replace_range_utf8(value, range, new_text, max_length, true);
        true
    }

    /// Update IME composition preedit for GPUI `EntityInputHandler::replace_and_mark_text_in_range`.
    pub fn replace_and_mark_text_in_utf16_range(
        &mut self,
        value: &mut String,
        range_utf16: Option<Range<usize>>,
        new_text: &str,
        new_selected_range_utf16: Option<Range<usize>>,
        max_length: Option<u32>,
    ) -> bool {
        self.clamp_to(value);
        let range = range_utf16
            .map(|r| utf16_range_to_utf8(value, r))
            .or_else(|| self.marked_range(value))
            .unwrap_or_else(|| self.selection_range(value));
        let inserted = self.replace_range_utf8(value, range, new_text, max_length, false);
        self.composition = (!inserted.is_empty()).then(|| Composition {
            range: inserted.clone(),
            value: value.clone(),
        });
        if let Some(rel_sel) = new_selected_range_utf16 {
            let slice = &value[inserted.clone()];
            let rel_u8 = utf16_range_to_utf8(slice, rel_sel);
            self.anchor = inserted.start + rel_u8.start;
            self.cursor = inserted.start + rel_u8.end;
        } else {
            self.anchor = inserted.end;
            self.cursor = inserted.end;
        }
        true
    }

    pub fn backspace(&mut self, value: &mut String, word: bool) -> bool {
        self.clamp_to(value);
        let sel = self.selection_range(value);
        let range = if !sel.is_empty() {
            sel
        } else if self.cursor == 0 {
            return false;
        } else {
            let start = if word {
                prev_word_boundary(value, self.cursor)
            } else {
                prev_char_boundary(value, self.cursor)
            };
            start..self.cursor
        };
        self.composition = None;
        self.replace_range_utf8(value, range, "", None, true);
        true
    }

    pub fn delete_forward(&mut self, value: &mut String, word: bool) -> bool {
        self.clamp_to(value);
        let sel = self.selection_range(value);
        let range = if !sel.is_empty() {
            sel
        } else if self.cursor >= value.len() {
            return false;
        } else {
            let end = if word {
                next_word_boundary(value, self.cursor)
            } else {
                next_char_boundary(value, self.cursor)
            };
            self.cursor..end
        };
        self.composition = None;
        self.replace_range_utf8(value, range, "", None, true);
        true
    }

    pub fn undo(&mut self, value: &mut String) -> bool {
        let Some((prev_val, prev_anchor, prev_cursor)) = self.undo_stack.pop() else {
            return false;
        };
        *value = prev_val;
        self.anchor = clamp_char_boundary(value, prev_anchor);
        self.cursor = clamp_char_boundary(value, prev_cursor);
        self.composition = None;
        self.view.caret_moved();
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn up_and_down_begin_at_the_caret_or_on_macos_at_that_side_of_the_selection() {
        let text = "abcdef\nabcdef";
        for (anchor, cursor) in [(2, 9), (9, 2), (5, 5)] {
            let mut edit = TextEditState::at_end(text);
            edit.set_selection(text, anchor, cursor);
            for down in [false, true] {
                assert_eq!(edit.line_move_start(text, down, false), cursor);
            }
            assert_eq!(edit.line_move_start(text, false, true), anchor.min(cursor));
            assert_eq!(edit.line_move_start(text, true, true), anchor.max(cursor));
        }
    }
}
