//! Pure CSS Text 3 §4.1.3 hard line-break splitting and trailing-break normalization.
//!
//! Shared across text measurement (`text_measure`), parity layout dumps (`layout_dump`),
//! and host display text (`host_apply`,
//! `properties`, `bake-host-gpui`) so every platform agrees on trailing `\n` / `\r\n` / `\r`
//! while keeping DOM `Node::text` untouched for `textContent` and accessibility.

use std::borrow::Cow;

use super::text::{apply_text_transform, apply_word_break_opportunities, expand_tabs};
use super::{flex_trimmed_text, restyle::has_items, Node};

/// Formats raw text for display on native hosts (`host_apply`, `properties` fast path):
/// applies CSS `text-transform`, tab expansion, flex/grid whitespace trimming, trailing
/// preserved hard-break normalization, and word-break opportunities without mutating DOM `node.text`.
///
/// # Safety
/// `node` and its parent (if any) must be live.
pub(crate) unsafe fn format_host_display_text<'a>(node: &Node, raw: &'a str, text_transform: u8) -> Cow<'a, str> {
    unsafe { display_text(node, raw, text_transform, is_item(node)) }
}

/// Whether the box around `node` makes it an item, so that spaces at its ends can go.
///
/// # Safety
/// The parent of `node` (if any) must be live.
#[inline]
pub(super) unsafe fn is_item(node: &Node) -> bool {
    unsafe { node.parent.as_ref() }.is_some_and(|parent| has_items(parent.computed.display))
}

/// [`format_host_display_text`] for a caller that has asked [`is_item`] before.
///
/// # Safety
/// `node` and its parent (if any) must be live.
#[inline(always)]
pub(super) unsafe fn display_text<'a>(node: &Node, raw: &'a str, text_transform: u8, is_item: bool) -> Cow<'a, str> {
    let ws = node.computed.inherited.white_space;
    // Most texts are drawn as they are. This is on the way of each frame of a color transition.
    if text_transform == 0 && ws <= 1 && node.computed.inherited.word_break != 1 && !is_item {
        return Cow::Borrowed(raw);
    }
    let transformed = apply_text_transform(raw, text_transform);
    let tabbed = expand_tabs(&transformed, ws, node.computed.inherited.tab_size);
    let trimmed = unsafe { flex_trimmed_text(node, &tabbed) };
    let stripped = strip_display_trailing_hard_break(trimmed, ws);
    if let Cow::Owned(broken) = apply_word_break_opportunities(stripped, node.computed.inherited.word_break) {
        return Cow::Owned(broken);
    }
    // Each step that is left only cuts the ends, so a text of the same length is the text before it, without a copy.
    if stripped.len() != tabbed.len() {
        return Cow::Owned(stripped.to_owned());
    }
    match tabbed {
        Cow::Owned(tabbed) => Cow::Owned(tabbed),
        Cow::Borrowed(_) => transformed,
    }
}

/// Splits `s` into hard-break paragraphs on `\r\n`, `\n`, or standalone `\r`,
/// honoring CSS Text 3 §4.1.3 trailing-break semantics (`"Hello\n"` -> 1 line,
/// `"Hello\n\n"` -> 2 lines, `"\n"` -> 1 line).
pub(crate) fn split_hard_breaks(s: &str) -> impl Iterator<Item = &str> {
    let mut rest = Some(s);
    std::iter::from_fn(move || {
        let cur = rest?;
        if let Some(pos) = cur.find(['\n', '\r']) {
            let line = &cur[..pos];
            let next_start =
                if cur.as_bytes()[pos] == b'\r' && cur.as_bytes().get(pos + 1) == Some(&b'\n') {
                    pos + 2
                } else {
                    pos + 1
                };
            rest = if next_start < cur.len() { Some(&cur[next_start..]) } else { None };
            Some(line)
        } else {
            rest = None;
            Some(cur)
        }
    })
}

/// Strips trailing hard line breaks (`\r\n`, `\n`, or `\r`) from `s`, returning
/// `(prefix_without_trailing_breaks, trailing_break_count)`.
pub(crate) fn strip_trailing_hard_breaks(s: &str) -> (&str, usize) {
    let bytes = s.as_bytes();
    let mut end = bytes.len();
    let mut count = 0usize;
    while end > 0 {
        if bytes[end - 1] == b'\n' {
            end -= 1;
            if end > 0 && bytes[end - 1] == b'\r' {
                end -= 1;
            }
            count += 1;
        } else if bytes[end - 1] == b'\r' {
            end -= 1;
            count += 1;
        } else {
            break;
        }
    }
    (&s[..end], count)
}

/// Normalizes trailing collapsible ASCII spaces/tabs after a trailing newline under
/// `white-space: pre-line` (`4`) per CSS Text 3 §4.1.2, leaving other modes unchanged.
#[inline]
fn normalize_pre_line_tail(s: &str, white_space: u8) -> &str {
    if white_space == 4 {
        let trimmed = s.trim_end_matches(|c: char| matches!(c, ' ' | '\t'));
        if trimmed.ends_with('\n') || trimmed.ends_with('\r') {
            return trimmed;
        }
    }
    s
}

/// Strips trailing preserved hard breaks for `white_space` (`2 = pre`, `3 = pre-wrap`,
/// `4 = pre-line`), returning `(prefix, trailing_break_count)`.
///
/// For `white-space: normal` (`0`) and `nowrap` (`1`), returns `(s, 0)`.
/// For `white-space: pre-line` (`4`), trailing collapsible spaces/tabs after a trailing newline
/// are dropped first per CSS Text 3 §4.1.2.
pub(crate) fn strip_trailing_hard_breaks_for_ws(s: &str, white_space: u8) -> (&str, usize) {
    if !matches!(white_space, 2 | 3 | 4) {
        return (s, 0);
    }
    strip_trailing_hard_breaks(normalize_pre_line_tail(s, white_space))
}

/// Strips at most ONE trailing hard line break (`\r\n`, `\n`, or `\r`) from display text
/// under newline-preserving `white-space` modes (`2 = pre`, `3 = pre-wrap`, `4 = pre-line`),
/// trimming trailing collapsible ASCII spaces/tabs after a trailing newline for `pre-line` (`4`).
///
/// Keeps DOM `Node::text` untouched for `textContent` and a11y while preventing native text
/// shapers (Android `StaticLayout`, iOS `CoreText`, GPUI `wrap_text_lines`) from adding an extra
/// trailing line for `"Hello\n"` (display: `"Hello"`, 1 line) or `"Hello\n\n"` (display: `"Hello\n"`,
/// 2 lines).
pub fn strip_display_trailing_hard_break(s: &str, white_space: u8) -> &str {
    if !matches!(white_space, 2 | 3 | 4) {
        return s;
    }
    let s = normalize_pre_line_tail(s, white_space);
    let bytes = s.as_bytes();
    let len = bytes.len();
    if len == 0 {
        return s;
    }
    if bytes[len - 1] == b'\n' {
        if len >= 2 && bytes[len - 2] == b'\r' {
            &s[..len - 2]
        } else {
            &s[..len - 1]
        }
    } else if bytes[len - 1] == b'\r' {
        &s[..len - 1]
    } else {
        s
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_display_text_has_every_step() {
        let shown = |raw: &'static str, transform, white_space, word_break| {
            let id = taffy::NodeId::from(0u64);
            let mut node = Node::new(std::ptr::null_mut(), Default::default(), crate::tags::Tag::Text, false, id, 1, true);
            node.computed.inherited.white_space = white_space;
            node.computed.inherited.tab_size = 4;
            node.computed.inherited.word_break = word_break;
            unsafe { format_host_display_text(&node, raw, transform) }
        };
        let raw = "some words";
        assert!(matches!(shown(raw, 0, 0, 0), Cow::Borrowed(text) if std::ptr::eq(text, raw)));
        assert_eq!(shown(raw, 1, 0, 0), "SOME WORDS");
        assert_eq!(shown("a\tb", 1, 2, 0), "A   B");
        assert_eq!(shown("a\tb\n", 1, 2, 0), "A   B");
        assert_eq!(shown("ab\n", 0, 2, 0), "ab");
        assert_eq!(shown("ab\n", 1, 2, 1), "A\u{200B}B");
        assert_eq!(shown("ab", 0, 0, 1), "a\u{200B}b");
    }

    #[test]
    fn strip_trailing_hard_breaks_and_split_match_css_text_3() {
        assert_eq!(strip_trailing_hard_breaks(""), ("", 0));
        assert_eq!(strip_trailing_hard_breaks("Hello"), ("Hello", 0));
        assert_eq!(strip_trailing_hard_breaks("a\nb"), ("a\nb", 0));
        assert_eq!(strip_trailing_hard_breaks("Hello\n"), ("Hello", 1));
        assert_eq!(strip_trailing_hard_breaks("Hello\n\n"), ("Hello", 2));
        assert_eq!(strip_trailing_hard_breaks("Hello\r\n\r\n"), ("Hello", 2));
        assert_eq!(strip_trailing_hard_breaks("Hello\r"), ("Hello", 1));
        assert_eq!(strip_trailing_hard_breaks("\n"), ("", 1));
        assert_eq!(strip_trailing_hard_breaks("\n\n"), ("", 2));

        let split = |s| split_hard_breaks(s).collect::<Vec<_>>();
        assert_eq!(split("Hello"), vec!["Hello"]);
        assert_eq!(split("Hello\n"), vec!["Hello"]);
        assert_eq!(split("Hello\n\n"), vec!["Hello", ""]);
        assert_eq!(split("a\nb\nc"), vec!["a", "b", "c"]);
        assert_eq!(split("a\r\nb\rc"), vec!["a", "b", "c"]);
        assert_eq!(split("\n"), vec![""]);
        assert_eq!(split("\n\n"), vec!["", ""]);
    }

    #[test]
    fn strip_display_trailing_hard_break_respects_white_space_modes() {
        // normal (0) and nowrap (1) leave text untouched
        assert_eq!(strip_display_trailing_hard_break("Hello\n", 0), "Hello\n");
        assert_eq!(strip_display_trailing_hard_break("Hello\n", 1), "Hello\n");

        // pre (2) and pre-wrap (3) strip exactly one trailing hard break, preserving spaces
        assert_eq!(strip_display_trailing_hard_break("Hello\n", 2), "Hello");
        assert_eq!(strip_display_trailing_hard_break("Hello\n", 3), "Hello");
        assert_eq!(strip_display_trailing_hard_break("Hello\r\n", 3), "Hello");
        assert_eq!(strip_display_trailing_hard_break("Hello\r", 3), "Hello");
        assert_eq!(strip_display_trailing_hard_break("Hello\n\n", 3), "Hello\n");
        assert_eq!(strip_display_trailing_hard_break("Hello\r\n\r\n", 3), "Hello\r\n");
        assert_eq!(strip_display_trailing_hard_break("\n", 3), "");
        assert_eq!(strip_display_trailing_hard_break("Hello\n   ", 3), "Hello\n   ");

        // pre-line (4) collapses trailing ASCII spaces/tabs after a trailing newline
        assert_eq!(strip_display_trailing_hard_break("Hello\n", 4), "Hello");
        assert_eq!(strip_display_trailing_hard_break("Hello\n\t  ", 4), "Hello");
        assert_eq!(strip_display_trailing_hard_break("Hello\n\n  ", 4), "Hello\n");
        assert_eq!(strip_display_trailing_hard_break("Hello  ", 4), "Hello  ");

        // strip_trailing_hard_breaks_for_ws matches the same pre-line tail rule
        assert_eq!(strip_trailing_hard_breaks_for_ws("Hello\n   ", 4), ("Hello", 1));
        assert_eq!(strip_trailing_hard_breaks_for_ws("Hello\n\n   ", 4), ("Hello", 2));
        assert_eq!(strip_trailing_hard_breaks_for_ws("Hello\n   ", 3), ("Hello\n   ", 0));
        assert_eq!(strip_trailing_hard_breaks_for_ws("Hello\n", 0), ("Hello\n", 0));
    }
}
