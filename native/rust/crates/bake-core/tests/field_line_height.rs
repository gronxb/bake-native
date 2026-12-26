//! The height of a one-line text field without a `height` of its own (#1159). Chromium gives it the CSS `line-height`
//! only when that is, in whole device px, above the font size: `floor(line-height) > round(font size)`. Otherwise the
//! field is as high as a normal line of its font.
//!
//! Every expected number is measured: Chromium 159.0.8154.6 on Windows, the font Geist, an `<input>` without border
//! and padding.
#![allow(unsafe_op_in_unsafe_fn)]

use std::cell::Cell;

mod support;
use bake_core::doc::HostFontMetrics;
use bake_core::tags::Tag;
use support::mock_doc;

thread_local! {
    /// The height of a normal line of the font, CSS px.
    static NORMAL: Cell<f32> = const { Cell::new(0.0) };
}

/// The height of an `<input>` in `style`, in a font whose normal line is `normal` high.
fn height(scale: f32, normal: f32, style: &str) -> f32 {
    NORMAL.set(normal);
    let mut doc = mock_doc();
    doc.dpr = scale;
    doc.styled_measure = Some(|_, _, text, _, _, _, _, _, _, _| {
        Some((text.chars().count() as f32 * 8.0, NORMAL.get()))
    });
    doc.styled_font_metrics = Some(|_, _, _, _, _| {
        let normal = NORMAL.get();
        Some(HostFontMetrics {
            ascent: normal * 0.75,
            descent: normal * 0.25,
            normal_line_height: normal,
            ..Default::default()
        })
    });
    // SAFETY: the test owns the document and its nodes.
    unsafe {
        let column = doc.create_node(Tag::View);
        doc.set_attr(
            column,
            "style",
            Some("display: flex; flex-direction: column; align-items: flex-start; width: 300px"),
        );
        let root = doc.root;
        doc.insert_node(root, column, std::ptr::null_mut());
        let field = doc.create_node(Tag::TextInput);
        doc.set_attr(
            field,
            "style",
            Some(&format!(
                "font-family: Geist; border: 0; padding: 0; width: 100px; {style}"
            )),
        );
        doc.insert_node(column, field, std::ptr::null_mut());
        doc.commit(300.0, 300.0);
        (*field).applied.frame.expect("a frame").h
    }
}

/// Layout may put the box on whole device px. The two possible answers are several px apart.
fn check(scale: f32, normal: f32, style: &str, chromium: f32) {
    let got = height(scale, normal, style);
    assert!(
        (got - chromium).abs() < 1.0,
        "{style} at {scale}: Chromium {chromium}, here {got}"
    );
}

/// Scale, font size, normal line, then on each side of the limit the `line-height` and Chromium's height.
const LIMITS: [(f32, f32, f32, [(f32, f32); 2]); 8] = [
    (1.0, 13.0, 17.0, [(13.9, 17.0), (14.0, 14.0)]),
    (1.0, 14.5, 19.0, [(15.5, 19.0), (16.0, 16.0)]),
    (1.0, 18.0, 23.0, [(18.0, 23.0), (19.0, 19.0)]),
    (1.25, 13.0, 16.8, [(13.5, 16.8), (13.7, 13.7)]),
    (1.25, 18.0, 24.0, [(19.0, 24.0), (19.5, 19.5)]),
    (1.5, 13.0, 17.33, [(13.9, 17.33), (14.0, 14.0)]),
    (1.5, 14.5, 18.67, [(15.2, 18.67), (15.4, 15.4)]),
    (1.5, 18.0, 23.33, [(18.5, 23.33), (18.7, 18.7)]),
];

#[test]
fn a_line_height_up_to_the_font_size_gives_the_normal_line() {
    for (scale, size, normal, [(line, chromium), _]) in LIMITS {
        check(
            scale,
            normal,
            &format!("font-size: {size}px; line-height: {line}px"),
            chromium,
        );
    }
    for factor in ["0", "1", "100%", "1.02"] {
        check(
            1.0,
            23.0,
            &format!("font-size: 18px; line-height: {factor}"),
            23.0,
        );
    }
}

/// The property `height` is set, but there is nothing to take the percentage of. Chromium: 19px without the border and
/// the padding, where an automatic height gives 20px.
#[test]
fn a_percentage_without_a_height_to_refer_to_gives_the_normal_line() {
    check(
        1.0,
        19.0,
        "font-size: 15px; line-height: 20px; height: 100%",
        19.0,
    );
}

#[test]
fn a_line_height_one_device_px_above_the_font_size_is_used() {
    for (scale, size, normal, [_, (line, chromium)]) in LIMITS {
        check(
            scale,
            normal,
            &format!("font-size: {size}px; line-height: {line}px"),
            chromium,
        );
    }
    check(1.0, 23.0, "font-size: 18px; line-height: 1.1", 19.8);
    check(1.0, 19.0, "font-size: 15px; line-height: 20px", 20.0);
}

/// The normal line is the one of the field's own font. The `measure_text` of a host may answer for the default font of
/// the window, as on the desktop and on Android: here it says 18px for every font of 15px.
#[test]
fn an_automatic_height_has_the_normal_line_of_the_fields_own_font() {
    check(1.0, 19.0, "font-size: 15px; line-height: normal", 19.0);
}

/// Typing asks for nothing: neither the font again nor the size of a text.
#[test]
fn a_hundred_typed_letters_ask_the_host_for_nothing() {
    thread_local!(static ASKED: Cell<u32> = const { Cell::new(0) });
    for style in ["height: 36px; line-height: 20px", "line-height: 20px", "line-height: 1", "line-height: normal"] {
        let mut doc = mock_doc();
        doc.styled_measure = Some(|_, _, text, _, _, _, _, _, _, _| {
            ASKED.set(ASKED.get() + 1);
            Some((text.chars().count() as f32 * 8.0, 19.0))
        });
        doc.styled_font_metrics = Some(|_, _, _, _, _| {
            ASKED.set(ASKED.get() + 1);
            Some(HostFontMetrics { ascent: 15.0, descent: 4.0, normal_line_height: 19.0, ..Default::default() })
        });
        // SAFETY: the test owns the document and its nodes.
        unsafe {
            let field = doc.create_node(Tag::TextInput);
            doc.set_attr(field, "style", Some(&format!("font-family: Geist; font-size: 15px; width: 100px; {style}")));
            let root = doc.root;
            doc.insert_node(root, field, std::ptr::null_mut());
            doc.commit(300.0, 300.0);
            ASKED.set(0);
            for letters in 1..=100 {
                doc.set_attr(field, "value", Some(&"a".repeat(letters)));
                doc.commit(300.0, 300.0);
            }
        }
        assert_eq!(ASKED.get(), 0, "{style}");
    }
}
