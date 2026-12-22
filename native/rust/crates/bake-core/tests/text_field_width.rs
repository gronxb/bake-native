//! The default width of an `<input>` comes from its font's unrounded character widths, asked of
//! the host once per font.
#![allow(unsafe_op_in_unsafe_fn)]

use std::cell::Cell;
use std::ffi::c_void;

mod support;
use bake_core::node::Node;
use bake_core::tags::Tag;
use support::{MockDoc as Doc, mock_doc};

const DPR: f32 = 3.0;

// Bake Parity Sans: 2048 units per em, 'x' 1020, '0' 1137, ascent 2376, descent 590.
fn advance(ch: &str, font_size: f32) -> f32 {
    font_size * if ch == "x" { 1020.0 } else { 1137.0 } / 2048.0
}

/// Measures text as the Apple and Android hosts do: up to the next 1/64 of a device px.
unsafe extern "C" fn measure(
    _ctx: *mut c_void,
    utf8: *const u8,
    len: usize,
    font_size: f32,
    _weight: u16,
    _max_lines: u8,
    _max_w: f32,
    out_w: *mut f32,
    out_h: *mut f32,
) {
    let text = std::str::from_utf8(std::slice::from_raw_parts(utf8, len)).unwrap();
    let w: f32 = text.chars().map(|c| advance(c.encode_utf8(&mut [0; 4]), font_size)).sum();
    *out_w = (w * DPR * 64.0).ceil() / 64.0 / DPR;
    *out_h = font_size;
}

unsafe extern "C" fn metrics(
    _ctx: *mut c_void,
    font_size: f32,
    _weight: u16,
    ascent: *mut f32,
    descent: *mut f32,
    normal: *mut f32,
) -> u8 {
    *ascent = (font_size * (2376.0 / 2048.0) * DPR).round() / DPR;
    *descent = (font_size * (590.0 / 2048.0) * DPR).round() / DPR;
    *normal = *ascent + *descent;
    1
}

thread_local! {
    static ASKED: Cell<u32> = const { Cell::new(0) };
    static STRETCH: Cell<f32> = const { Cell::new(1.0) };
}

unsafe fn advances(_: *mut c_void, _: &[String], size: f32, _: u16, _: bool) -> Option<(f32, f32)> {
    ASKED.set(ASKED.get() + 1);
    Some((advance("x", size) * STRETCH.get(), advance("0", size) * STRETCH.get()))
}

unsafe fn document(css: &str) -> Box<Doc> {
    ASKED.set(0);
    STRETCH.set(1.0);
    let mut doc = mock_doc();
    doc.dpr = DPR;
    doc.hooks_mut().measure_text = Some(measure);
    doc.hooks_mut().font_metrics = Some(metrics);
    doc.char_advances = Some(advances);
    doc.load_stylesheet("bake-container { display: flex; flex-direction: column; align-items: flex-start }");
    doc.load_stylesheet(css);
    doc
}

unsafe fn add(doc: &mut Doc, parent: *mut Node, tag: Tag, class: &str) -> *mut Node {
    let node = doc.create_node(tag);
    doc.set_class_list(node, class);
    doc.insert_node(parent, node, std::ptr::null_mut());
    node
}

unsafe fn width(node: *mut Node) -> f32 {
    (*node).applied.frame.unwrap().w
}

/// Font size to the width Chromium gives an unstyled `<input>` at 3x (with its 8px of padding and border).
const CHROMIUM: [(f32, f32); 8] = [
    (13.7, 153.667),
    (14.0, 157.333),
    (15.0, 167.333),
    (16.0, 178.667),
    (18.0, 200.0),
    (19.07, 210.667),
    (23.0, 252.333),
    (23.75, 260.667),
];

unsafe fn widths(hook: bool) -> Vec<f32> {
    let css: String = CHROMIUM
        .iter()
        .enumerate()
        .map(|(i, (size, _))| format!(".f{i} {{ font-size: {size}px }}"))
        .collect();
    let mut doc = document(&css);
    if !hook {
        doc.char_advances = None;
    }
    let root = doc.root;
    let col = add(&mut doc, root, Tag::View, "");
    let fields: Vec<_> =
        (0..CHROMIUM.len()).map(|i| add(&mut doc, col, Tag::TextInput, &format!("f{i}"))).collect();
    doc.commit(390.0, 844.0);
    fields.into_iter().map(|n| width(n)).collect()
}

#[test]
fn a_default_field_is_as_wide_as_in_chromium_at_every_font_size() {
    for (got, (size, want)) in unsafe { widths(true) }.into_iter().zip(CHROMIUM) {
        assert!((got - want).abs() < 0.01, "{size}px: {got}, not {want}");
    }
}

/// Calibration: the rounded advance of a measured text is up to 3px too wide, as iOS was.
#[test]
fn the_rounded_advance_of_a_measured_text_is_too_wide() {
    let rounded = unsafe { widths(false) };
    for (i, wrong) in [(0, 154.0), (2, 167.667), (5, 213.667), (6, 252.667), (7, 263.667)] {
        assert!((rounded[i] - wrong).abs() < 0.01, "{}px: {}", CHROMIUM[i].0, rounded[i]);
    }
}

#[test]
fn a_commit_that_changes_no_font_asks_for_no_character_width() {
    unsafe {
        let mut doc = document(
            ".row { flex-direction: row; width: 300px } .narrow { width: 200px }
             .f { font-size: 15px } .grow { flex: 1 } .fixed { width: 200px }
             .pad { padding: 5px } .big { font-size: 23px }",
        );
        let root = doc.root;
        let mut rows = Vec::new();
        let mut fields = Vec::new();
        for class in ["f", "f grow", "f fixed"] {
            let row = add(&mut doc, root, Tag::View, "row");
            rows.push(row);
            fields.push((add(&mut doc, row, Tag::TextInput, class), class));
        }
        doc.commit(390.0, 844.0);
        assert_eq!(ASKED.get(), 1, "three fields share one font");

        for (field, _) in &fields {
            doc.set_attr(*field, "value", Some("hello"));
        }
        doc.commit(390.0, 844.0);
        for (field, class) in &fields {
            doc.set_class_list(*field, &format!("{class} pad"));
        }
        doc.commit(390.0, 844.0);
        for row in &rows {
            doc.set_class_list(*row, "row narrow");
        }
        doc.commit(390.0, 844.0);
        doc.set_attr(fields[0].0, "size", Some("5"));
        doc.commit(390.0, 844.0);
        assert_eq!(ASKED.get(), 1, "value, padding, row width and size change no font");

        doc.set_class_list(fields[0].0, "f big");
        doc.commit(390.0, 844.0);
        assert_eq!(ASKED.get(), 2, "a new font size is a new font");
        doc.set_class_list(fields[0].0, "f");
        doc.commit(390.0, 844.0);
        assert_eq!(ASKED.get(), 2, "the first font is still known");
    }
}

#[test]
fn registering_a_font_resizes_a_field_already_on_screen() {
    unsafe {
        let mut doc = document(".f { font-size: 15px }");
        let root = doc.root;
        let col = add(&mut doc, root, Tag::View, "");
        let field = add(&mut doc, col, Tag::TextInput, "f");
        doc.commit(390.0, 844.0);
        assert!((width(field) - 167.333).abs() < 0.01);

        // The new font is twice as wide: 44.82 device px, so 20 * 45 + (52 - 45) = 907.
        STRETCH.set(2.0);
        doc.invalidate_font_metrics();
        doc.commit(390.0, 844.0);
        assert!((width(field) - (907.0 / 3.0 + 8.0)).abs() < 0.01, "{}", width(field));
    }
}
