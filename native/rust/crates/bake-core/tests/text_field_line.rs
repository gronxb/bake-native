//! How high an `<input>` without a height of its own is, against Chromium 159 at 1x, 2x and 3x.
//!
//! Its content box is one line. The `line-height` of the style is that line only when it is larger than the font size
//! and the field has no height in percent; otherwise the line is the font's own, as with `line-height: normal`.

#![allow(unsafe_op_in_unsafe_fn)]

use std::ffi::c_void;

mod support;
use bake_core::tags::Tag;
use support::mock_doc;

/// Ascent and descent of Bake Parity Sans, each rounded to whole device px as Blink does.
fn own_line(font_size: f32, scale: f32) -> (f32, f32) {
    let px = |units: f32| (font_size * scale * units / 2048.0).round() / scale;
    (px(2376.0), px(590.0))
}

unsafe extern "C" fn measure(
    scale: *mut c_void,
    _utf8: *const u8,
    len: usize,
    font_size: f32,
    _weight: u16,
    _max_lines: u8,
    _max_w: f32,
    out_w: *mut f32,
    out_h: *mut f32,
) {
    let (ascent, descent) = own_line(font_size, *scale.cast::<f32>());
    *out_w = len as f32 * font_size * 0.5;
    *out_h = ascent + descent;
}

unsafe extern "C" fn font_metrics(
    scale: *mut c_void,
    font_size: f32,
    _weight: u16,
    out_ascent: *mut f32,
    out_descent: *mut f32,
    out_normal: *mut f32,
) -> u8 {
    let (ascent, descent) = own_line(font_size, *scale.cast::<f32>());
    (*out_ascent, *out_descent, *out_normal) = (ascent, descent, ascent + descent);
    1
}

/// The height of a field with `padding: 8px 12px`, a border of 1px and `style`, in a box without a height.
fn height(style: &str, scale: f32) -> f32 {
    let mut scale_of_host = scale;
    unsafe {
        let mut doc = mock_doc();
        doc.dpr = scale;
        doc.hooks_mut().ctx = (&raw mut scale_of_host).cast();
        doc.hooks_mut().measure_text = Some(measure);
        doc.hooks_mut().font_metrics = Some(font_metrics);
        doc.load_stylesheet(&format!(
            ".field {{ box-sizing: border-box; width: 200px; padding: 8px 12px; border: 1px solid #00f; {style} }}"
        ));
        let (root, around, field) = (doc.root, doc.create_node(Tag::View), doc.create_node(Tag::TextInput));
        doc.set_class_list(field, "field");
        doc.set_attr(field, "value", Some("Hgjpq"));
        doc.insert_node(around, field, std::ptr::null_mut());
        doc.insert_node(root, around, std::ptr::null_mut());
        doc.commit(390.0, 844.0);
        (*field).applied.frame.expect("a frame").h
    }
}

/// Compares every style at every scale, and names all that differ.
fn check(cases: &[(&str, [f32; 3])]) {
    let mut wrong = Vec::new();
    for (style, chromium) in cases {
        for (scale, wanted) in [1.0, 2.0, 3.0].into_iter().zip(chromium) {
            let found = height(style, scale);
            if (found - wanted).abs() > 0.02 {
                wrong.push(format!("{style} at {scale}x: {found}, Chromium {wanted}"));
            }
        }
    }
    assert!(wrong.is_empty(), "{} of {} differ:\n{}", wrong.len(), cases.len() * 3, wrong.join("\n"));
}

const NORMAL: [f32; 3] = [42.0, 41.0, 41.333];

#[test]
fn a_field_is_as_high_as_a_line_height_larger_than_its_font_size() {
    check(&[
        ("font-size: 16px; line-height: normal", NORMAL),
        ("font-size: 16px; line-height: 20px", [38.0; 3]),
        ("font-size: 16px; line-height: 32px", [50.0; 3]),
        ("font-size: 13px; line-height: 16px", [34.0; 3]),
        ("font-size: 14.5px; line-height: 16px", [34.0; 3]),
        ("font-size: 16px; line-height: 20px; min-height: 20px", [38.0; 3]),
    ]);
}

#[test]
fn a_line_height_not_larger_than_the_font_size_leaves_a_field_its_own_line() {
    check(&[
        ("font-size: 16px; line-height: 12px", NORMAL),
        ("font-size: 16px; line-height: 16px", NORMAL),
        ("font-size: 13px; line-height: 12px", [37.0, 36.5, 36.667]),
        ("font-size: 14.5px; line-height: 12px", [39.0; 3]),
        ("font-size: 16px; line-height: 12px; min-height: 20px", NORMAL),
    ]);
}

#[test]
fn a_height_in_percent_leaves_a_field_its_own_line() {
    check(&[
        ("font-size: 16px; line-height: 20px; height: 100%", NORMAL),
        ("font-size: 16px; line-height: 32px; height: 100%", NORMAL),
    ]);
}
