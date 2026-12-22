//! `letter-spacing` is part of every character's advance (CSS Text 3), so it decides where lines
//! break. The hosts here measure without it, as the real ones do: each character is 10px wide and
//! each line 20px high. The box must still have the lines that the spaced text needs.
#![allow(unsafe_op_in_unsafe_fn)]

use std::ffi::c_void;

mod support;
use bake_core::tags::Tag;
use support::mock_doc;

const ADVANCE: f32 = 10.0;
const LINE: f32 = 20.0;
const TEXT: &str = "aaaa bbbb cccc dddd";

/// The widest line and the number of lines with every character `advance` wide. A line breaks at
/// spaces only, and the space it breaks at takes no room.
fn wrap(text: &str, limit: f32, advance: f32) -> (f32, u32) {
    let (mut widest, mut lines) = (0.0f32, 0);
    for paragraph in text.split('\n') {
        let mut line = 0;
        lines += 1;
        for word in paragraph.split(' ').map(|w| w.chars().count()) {
            let longer = if line == 0 { word } else { line + 1 + word };
            if line > 0 && longer as f32 * advance > limit {
                lines += 1;
                widest = widest.max(line as f32 * advance);
                line = word;
            } else {
                line = longer;
            }
        }
        widest = widest.max(line as f32 * advance);
    }
    (widest, lines)
}

unsafe extern "C" fn measure(
    _: *mut c_void,
    utf8: *const u8,
    len: usize,
    _: f32,
    _: u16,
    _: u8,
    limit: f32,
    out_w: *mut f32,
    out_h: *mut f32,
) {
    let text = std::str::from_utf8(std::slice::from_raw_parts(utf8, len)).unwrap();
    let (w, lines) = wrap(text, limit, ADVANCE);
    *out_w = w;
    *out_h = lines as f32 * LINE;
}

#[allow(clippy::too_many_arguments)]
unsafe fn measure_styled(
    _: *mut c_void,
    _: &[String],
    text: &str,
    _: f32,
    _: u16,
    _: bool,
    _: u8,
    limit: f32,
    _: u8,
    _: u8,
) -> Option<(f32, f32)> {
    let (w, lines) = wrap(text, limit, ADVANCE);
    Some((w, lines as f32 * LINE))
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
            let expected = wrap(TEXT, width, ADVANCE + spacing).1;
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

#[test]
fn the_expected_lines_are_those_of_the_spaced_text() {
    // "aaaa bbbb" is 90px without spacing, 99px with 1px and 81px with -1px.
    assert_eq!(wrap(TEXT, 89.0, 10.0).1, 4);
    assert_eq!(wrap(TEXT, 90.0, 10.0).1, 2);
    assert_eq!(wrap(TEXT, 98.0, 11.0).1, 4);
    assert_eq!(wrap(TEXT, 99.0, 11.0).1, 2);
    assert_eq!(wrap(TEXT, 80.0, 9.0).1, 4);
    assert_eq!(wrap(TEXT, 81.0, 9.0).1, 2);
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
