//! Desktop text editing, cursor/selection state, and IME composition helpers
//! for `bake-host-gpui` (compatible with GPUI's UTF-16 `EntityInputHandler` API).

use std::ops::Range;

/// The text an input method still has open, and the whole value it belongs to.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Composition {
    range: Range<usize>,
    value: String,
}

/// Per-control cursor, selection, IME composition (marked text), and undo state.
/// All offsets are stored in UTF-8 byte indices into the control's `value` string.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct TextEditState {
    pub anchor: usize,
    pub cursor: usize,
    composition: Option<Composition>,
    pub undo_stack: Vec<(String, usize, usize)>,
}

/// Clamp `byte_idx` to a valid UTF-8 character boundary within `s`.
pub fn clamp_char_boundary(s: &str, byte_idx: usize) -> usize {
    let mut i = byte_idx.min(s.len());
    while i > 0 && !s.is_char_boundary(i) {
        i -= 1;
    }
    i
}

/// Convert a UTF-8 byte offset in `s` to a UTF-16 code-unit offset.
pub fn utf8_to_utf16_offset(s: &str, utf8_idx: usize) -> usize {
    let clamped = clamp_char_boundary(s, utf8_idx);
    s[..clamped].encode_utf16().count()
}

/// Convert a UTF-16 code-unit offset in `s` to a UTF-8 byte offset.
pub fn utf16_to_utf8_offset(s: &str, utf16_idx: usize) -> usize {
    let mut u16_acc = 0usize;
    for (byte_idx, ch) in s.char_indices() {
        if u16_acc >= utf16_idx {
            return byte_idx;
        }
        u16_acc += ch.len_utf16();
    }
    s.len()
}

pub fn utf8_range_to_utf16(s: &str, range: Range<usize>) -> Range<usize> {
    utf8_to_utf16_offset(s, range.start)..utf8_to_utf16_offset(s, range.end)
}

pub fn utf16_range_to_utf8(s: &str, range: Range<usize>) -> Range<usize> {
    let start = utf16_to_utf8_offset(s, range.start);
    let end = utf16_to_utf8_offset(s, range.end);
    start.min(end)..start.max(end)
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

pub fn move_vertical(s: &str, idx: usize, delta_lines: i32) -> usize {
    let i = clamp_char_boundary(s, idx);
    let cur_start = line_start(s, i);
    let col_chars = s[cur_start..i].chars().count();
    if delta_lines < 0 {
        if cur_start == 0 {
            return 0;
        }
        let prev_end = cur_start - 1;
        let prev_start = line_start(s, prev_end);
        let line = &s[prev_start..prev_end];
        prev_start
            + line
                .char_indices()
                .nth(col_chars)
                .map_or(line.len(), |(b, _)| b)
    } else if delta_lines > 0 {
        let cur_end = line_end(s, i);
        if cur_end >= s.len() {
            return s.len();
        }
        let next_start = cur_end + 1;
        let next_end = line_end(s, next_start);
        let line = &s[next_start..next_end];
        next_start
            + line
                .char_indices()
                .nth(col_chars)
                .map_or(line.len(), |(b, _)| b)
    } else {
        i
    }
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
    }

    pub fn set_selection(&mut self, text: &str, anchor: usize, cursor: usize) {
        self.anchor = clamp_char_boundary(text, anchor);
        self.cursor = clamp_char_boundary(text, cursor);
        self.composition = None;
    }

    pub fn select_all(&mut self, text: &str) {
        self.anchor = 0;
        self.cursor = text.len();
        self.composition = None;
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

    pub fn move_up(&mut self, text: &str, extend: bool) {
        self.clamp_to(text);
        let pos = move_vertical(text, self.cursor, -1);
        self.set_cursor(text, pos, extend);
    }

    pub fn move_down(&mut self, text: &str, extend: bool) {
        self.clamp_to(text);
        let pos = move_vertical(text, self.cursor, 1);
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
        true
    }
}
