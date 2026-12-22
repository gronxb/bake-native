//! `letter-spacing` follows every character, the last one of a line too, and decides where lines
//! break (CSS Text 3, Chromium). A character is what a reader sees as one: an emoji of several code
//! points or a letter with its combining mark gets one spacing. A ligature is not used then.
//!
//! The hosts here measure without spacing, as the real ones do: each character is 10px wide, "fi" is
//! one ligature, and each line is 20px high. A host that is told the spacing must use it here too.
#![allow(unsafe_op_in_unsafe_fn)]

use std::ffi::c_void;

mod support;
use bake_core::tags::Tag;
use support::mock_doc;

const ADVANCE: f32 = 10.0;
const LINE: f32 = 20.0;
const TEXT: &str = "aaaa bbbb cccc dddd";

/// The characters of `text` as a reader sees them, each by its first code point.
fn characters(text: &str) -> Vec<char> {
    let mut out = Vec::new();
    let mut joined = false;
    for c in text.chars() {
        let extends = matches!(c, '\u{300}'..='\u{36f}' | '\u{fe0f}' | '\u{200d}');
        if !extends && !joined {
            out.push(c);
        }
        joined = c == '\u{200d}';
    }
    out
}

/// The widest line and the number of lines, each character 10px and `spacing` wide. A line breaks
/// after a space, which then takes no room, and between Hangul syllables.
fn wrap(text: &str, limit: f32, spacing: f32, ligatures: bool) -> (f32, u32) {
    let hangul = |c: char| ('\u{ac00}'..='\u{d7a3}').contains(&c);
    let (mut widest, mut lines) = (0.0f32, 0);
    for paragraph in text.split('\n') {
        let chars = characters(paragraph);
        let width = |from: usize, mut to: usize| -> f32 {
            while to > from && chars[to - 1] == ' ' {
                to -= 1;
            }
            let joined = |i: usize| ligatures && i > 0 && chars[i] == 'i' && chars[i - 1] == 'f';
            (from..to).filter(|&i| !joined(i)).count() as f32 * (ADVANCE + spacing)
        };
        let (mut start, mut at, mut chance) = (0, 0, None);
        lines += 1;
        while at < chars.len() {
            if width(start, at + 1) > limit
                && let Some(end) = chance.take()
            {
                widest = widest.max(width(start, end));
                lines += 1;
                (start, at) = (end, end);
                continue;
            }
            let next = chars.get(at + 1).copied();
            if chars[at] == ' ' || hangul(chars[at]) && next.is_some_and(hangul) {
                chance = Some(at + 1);
            }
            at += 1;
        }
        widest = widest.max(width(start, chars.len()));
    }
    (widest, lines)
}

/// What a host answers: no spacing, ligatures, and never more than `max_lines` (0: all).
fn host_size(text: &str, limit: f32, max_lines: u8) -> (f32, f32) {
    let (w, lines) = wrap(text, limit, 0.0, true);
    let shown = if max_lines > 0 {
        lines.min(max_lines.into())
    } else {
        lines
    };
    (w, shown as f32 * LINE)
}

unsafe extern "C" fn measure(
    _: *mut c_void,
    utf8: *const u8,
    len: usize,
    _: f32,
    _: u16,
    max_lines: u8,
    limit: f32,
    out_w: *mut f32,
    out_h: *mut f32,
) {
    let text = std::str::from_utf8(std::slice::from_raw_parts(utf8, len)).unwrap();
    (*out_w, *out_h) = host_size(text, limit, max_lines);
}

#[allow(clippy::too_many_arguments)]
unsafe fn measure_styled(
    _: *mut c_void,
    _: &[String],
    text: &str,
    _: f32,
    _: u16,
    _: bool,
    max_lines: u8,
    limit: f32,
    _: u8,
    _: u8,
) -> Option<(f32, f32)> {
    Some(host_size(text, limit, max_lines))
}

/// The two ways the core asks a host: for the default font, and for a CSS `font-family`.
const FONTS: [(&str, &str); 2] = [("default font", ""), ("font-family", "font-family: Probe;")];

/// The size of a text box, 1px a device pixel.
fn size(text: &str, css: &str) -> (f32, f32) {
    unsafe {
        let mut doc = mock_doc();
        doc.hooks_mut().measure_text = Some(measure);
        doc.styled_measure = Some(measure_styled);
        doc.load_stylesheet(&format!(
            "bake-container {{ display: flex; flex-direction: column; align-items: flex-start }}
             .t {{ white-space: pre-line; {css} }}"
        ));
        let node = doc.create_node(Tag::Text);
        doc.set_class_list(node, "t");
        doc.set_text(node, text);
        doc.insert_node(doc.root, node, std::ptr::null_mut());
        doc.commit(800.0, 600.0);
        let frame = (*node).applied.frame.unwrap();
        (frame.w, frame.h)
    }
}

/// Lines of `TEXT` in a box of `width`, by the core.
fn lines(width: f32, spacing: f32, font: &str) -> u32 {
    let css = format!("width: {width}px; letter-spacing: {spacing}px; {font}");
    (size(TEXT, &css).1 / LINE).round() as u32
}

/// Every width from one word a line to one line. No width is a tie.
fn expect_the_lines_of_the_spaced_text(spacing: f32) {
    let mut wrong = Vec::new();
    for (name, font) in FONTS {
        let (mut high, mut low) = (0, 0);
        for step in 45..=230 {
            let width = step as f32 + 0.5;
            let expected = wrap(TEXT, width, spacing, false).1;
            let actual = lines(width, spacing, font);
            high += u32::from(actual > expected);
            low += u32::from(actual < expected);
        }
        if high + low > 0 {
            wrong.push(format!(
                "{name}: too many lines at {high}, too few at {low} of 186 widths"
            ));
        }
    }
    assert!(
        wrong.is_empty(),
        "letter-spacing {spacing}px: {}",
        wrong.join("; ")
    );
}

/// One line of each script and its number of characters.
const SCRIPTS: [(&str, &str, usize); 6] = [
    ("latin", "aaaa bbbb", 9),
    ("korean", "가나다라마바", 6),
    ("right to left", "שלום עולם", 9),
    ("emoji", "aaaa 👨\u{200d}👩\u{200d}👧", 6),
    ("combining mark", "aaaa e\u{301}e\u{301}", 7),
    ("ligature", "fifi fifi", 9),
];

#[test]
fn the_expected_lines_are_those_of_the_spaced_text() {
    // "aaaa bbbb" is 90px without spacing, 99px with 1px and 81px with -1px.
    assert_eq!(wrap(TEXT, 89.0, 0.0, false).1, 4);
    assert_eq!(wrap(TEXT, 90.0, 0.0, false).1, 2);
    assert_eq!(wrap(TEXT, 98.0, 1.0, false).1, 4);
    assert_eq!(wrap(TEXT, 99.0, 1.0, false).1, 2);
    assert_eq!(wrap(TEXT, 80.0, -1.0, false).1, 4);
    assert_eq!(wrap(TEXT, 81.0, -1.0, false).1, 2);
    // With the ligature "fi" is one character for the host, without it two.
    assert_eq!(wrap("fifi", f32::INFINITY, 0.0, true).0, 20.0);
    assert_eq!(wrap("fifi", f32::INFINITY, 1.0, false).0, 44.0);
    for (name, line, count) in SCRIPTS {
        assert_eq!(characters(line).len(), count, "{name}");
    }
}

#[test]
fn text_without_spacing_has_its_lines() {
    expect_the_lines_of_the_spaced_text(0.0);
}

/// "aaaa bbbb" needs 99px and has 100px, so the text has two lines. More of them make the box too high.
#[test]
fn positive_spacing_does_not_add_lines_in_the_default_font() {
    assert_eq!(lines(100.0, 1.0, ""), 2);
}

/// "aaaa bbbb" needs 99px and has 95px, so the text has four lines. Fewer of them lose words.
#[test]
fn positive_spacing_adds_the_lines_it_needs_in_a_font_family() {
    assert_eq!(lines(95.0, 1.0, "font-family: Probe;"), 4);
}

/// "aaaa bbbb" needs 81px and has 75px, so the text has four lines. Fewer of them lose words.
#[test]
fn negative_spacing_keeps_the_lines_it_needs() {
    for (name, font) in FONTS {
        assert_eq!(lines(75.0, -1.0, font), 4, "{name}");
    }
}

#[test]
fn positive_spacing_breaks_where_the_spaced_text_breaks() {
    expect_the_lines_of_the_spaced_text(1.0);
}

#[test]
fn negative_spacing_breaks_where_the_spaced_text_breaks() {
    expect_the_lines_of_the_spaced_text(-1.0);
}

/// Only the four characters of the widest line count, not all seven of the text.
#[test]
fn the_natural_width_is_that_of_the_widest_spaced_line() {
    for (name, font) in FONTS {
        for (spacing, expected) in [(1.0, 44.0), (-1.0, 36.0)] {
            let (width, _) = size("aa\nbbbb", &format!("letter-spacing: {spacing}px; {font}"));
            assert_eq!(width, expected, "{name}, {spacing}px");
        }
    }
}

/// The line twice, below each other. In a box that just holds it, there are two lines. In a box 1.5px
/// narrower than the line, each of them breaks once. The spacing after the last character counts.
fn expect_each_script_to_break_by_its_spaced_characters(spacing: f32) {
    let mut wrong = Vec::new();
    for (name, line, count) in SCRIPTS {
        let natural = count as f32 * (ADVANCE + spacing);
        let direction = if name == "right to left" {
            "direction: rtl;"
        } else {
            ""
        };
        for (font_name, font) in FONTS {
            let css = format!("letter-spacing: {spacing}px; {direction} {font}");
            let width = size(line, &css).0;
            if width != natural {
                wrong.push(format!(
                    "{name}, {font_name}: {width}px wide, not {natural}px"
                ));
            }
            for (room, expected) in [(0.5, 2.0), (-1.5, 4.0)] {
                let css = format!("width: {}px; {css}", natural + room);
                let lines = size(&format!("{line}\n{line}"), &css).1 / LINE;
                if lines != expected {
                    wrong.push(format!(
                        "{name}, {font_name}, {room}px room: {lines} lines, not {expected}"
                    ));
                }
            }
        }
    }
    assert!(
        wrong.is_empty(),
        "letter-spacing {spacing}px:\n{}",
        wrong.join("\n")
    );
}

#[test]
fn positive_spacing_follows_each_character_of_every_script() {
    expect_each_script_to_break_by_its_spaced_characters(1.0);
}

#[test]
fn negative_spacing_follows_each_character_of_every_script() {
    expect_each_script_to_break_by_its_spaced_characters(-1.0);
}

/// The box of a cut text. Where "…" goes is decided by the host, which a host test must check.
#[test]
fn a_line_limit_counts_the_lines_of_the_spaced_text() {
    let clamp = "display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden;";
    let mut wrong = Vec::new();
    for (width, spacing, expected) in [(100.0, 1.0, 2.0), (95.0, 1.0, 3.0), (75.0, -1.0, 3.0)] {
        for (name, font) in FONTS {
            let css = format!("width: {width}px; letter-spacing: {spacing}px; {clamp} {font}");
            let lines = size(TEXT, &css).1 / LINE;
            if lines != expected {
                wrong.push(format!(
                    "{name}, {spacing}px in {width}px: {lines} lines, not {expected}"
                ));
            }
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}
