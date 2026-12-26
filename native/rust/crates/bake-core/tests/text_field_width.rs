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

/// Bold, italic and the family `Wide` are wider than the plain font.
unsafe fn advances(
    _: *mut c_void,
    families: &[String],
    size: f32,
    weight: u16,
    italic: bool,
) -> Option<(f32, f32)> {
    ASKED.set(ASKED.get() + 1);
    let mut scale = STRETCH.get();
    if families.first().is_some_and(|f| f == "Wide") {
        scale *= 1.5;
    }
    if weight >= 700 {
        scale *= 1.2;
    }
    if italic {
        scale *= 1.1;
    }
    Some((advance("x", size) * scale, advance("0", size) * scale))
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
        assert_eq!(doc.default_width_runs(), 3, "one width per field, however often layout asks");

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
        assert_eq!(doc.default_width_runs(), 3, "value, padding and row width change no default width");
        doc.set_attr(fields[0].0, "size", Some("5"));
        doc.commit(390.0, 844.0);
        assert_eq!(doc.default_width_runs(), 4, "only the field whose size changed");
        assert_eq!(ASKED.get(), 1, "value, padding, row width and size change no font");

        doc.set_class_list(fields[0].0, "f big");
        doc.commit(390.0, 844.0);
        assert_eq!(ASKED.get(), 2, "a new font size is a new font");
        doc.set_class_list(fields[0].0, "f");
        doc.commit(390.0, 844.0);
        assert_eq!(ASKED.get(), 2, "the first font is still known");
        assert_eq!(doc.default_width_runs(), 6);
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

/// The field's own text style is the same one, so only the change of the font sends it again.
#[test]
fn a_new_default_font_is_sent_to_a_field_whose_style_did_not_change() {
    unsafe {
        let mut doc = document(".f { font-size: 15px; width: 100px; height: 20px }");
        let root = doc.root;
        let field = add(&mut doc, root, Tag::TextInput, "f");
        doc.commit(390.0, 844.0);
        let styles = |doc: &Doc| {
            doc.host.calls.iter().filter(|c| matches!(c, bake_host::HostCall::SetText { .. })).count()
        };
        assert_eq!(styles(&doc), 1);
        doc.set_attr(field, "size", Some("9"));
        doc.commit(390.0, 844.0);
        assert_eq!(styles(&doc), 1, "SETUP: the same style is not sent again");
        doc.invalidate_font_metrics();
        doc.commit(390.0, 844.0);
        assert_eq!(styles(&doc), 2);
        doc.commit(390.0, 844.0);
        assert_eq!(styles(&doc), 2, "once");
    }
}

#[test]
fn a_field_gets_nothing_when_another_node_changes() {
    unsafe {
        let mut doc = document(".f { font-size: 15px; width: 100px; height: 20px } .big { height: 90px }");
        let root = doc.root;
        let col = add(&mut doc, root, Tag::View, "");
        let field = add(&mut doc, col, Tag::TextInput, "f");
        let after = add(&mut doc, col, Tag::View, "f");
        doc.commit(390.0, 844.0);
        let runs = doc.layout_runs;
        doc.host.calls.clear();
        doc.set_class_list(after, "f big");
        doc.commit(390.0, 844.0);
        assert!(doc.layout_runs > runs, "SETUP: a commit with a layout");
        assert!(!doc.host.calls.is_empty(), "SETUP: the other node changed");
        let view = bake_host::MockViewId((*field).view as usize);
        let to_field: Vec<_> =
            doc.host.calls.iter().filter(|c| format!("{c:?}").contains(&format!("{view:?}"))).collect();
        assert!(to_field.is_empty(), "{to_field:?}");
    }
}

const FONTS: &str = "
    .f { font-size: 15px } .size { font-size: 23px } .wide { font-family: Wide }
    .bold { font-weight: 700 } .italic { font-style: italic } .content { field-sizing: content }
    .heir { font-size: inherit; font-family: inherit; font-weight: inherit; font-style: inherit }
    .zero { font-family: Helvetica } .spaced { letter-spacing: 2px } .rem { font-size: 1rem }
    .compact .f { field-sizing: content }";

#[derive(Clone, Copy)]
struct Field {
    parent: &'static str,
    class: &'static str,
    size: Option<&'static str>,
    dpr: f32,
    font_scale: f32,
}

const PLAIN: Field = Field { parent: "", class: "f", size: None, dpr: DPR, font_scale: 1.0 };

unsafe fn apply(doc: &mut Doc, parent: *mut Node, field: *mut Node, to: Field) {
    doc.set_class_list(parent, to.parent);
    doc.set_class_list(field, to.class);
    doc.set_attr(field, "size", to.size);
    doc.set_environment(false, to.dpr, false, "en");
    doc.set_font_scale(to.font_scale);
    doc.commit(390.0, 844.0);
}

unsafe fn fresh(state: Field) -> (Box<Doc>, *mut Node, *mut Node) {
    let mut doc = document(FONTS);
    let root = doc.root;
    let parent = add(&mut doc, root, Tag::View, "");
    let field = add(&mut doc, parent, Tag::TextInput, "");
    doc.set_attr(field, "value", Some("hi"));
    apply(&mut doc, parent, field, state);
    (doc, parent, field)
}

/// Changes one input of a field on screen and back. Each time its width must be the one a new
/// document gives it.
unsafe fn follows(what: &str, from: Field, to: Field) {
    let want = [to, from].map(|state| width(fresh(state).2));
    assert!((want[0] - want[1]).abs() > 0.3, "{what}: the case must change the width, not keep {}", want[0]);
    let (mut doc, parent, field) = fresh(from);
    for (state, want) in [to, from].into_iter().zip(want) {
        apply(&mut doc, parent, field, state);
        assert!((width(field) - want).abs() < 0.01, "{what}: {}, not {want}", width(field));
    }
}

#[test]
fn the_size_attribute_changes_the_width() {
    unsafe { follows("size", PLAIN, Field { size: Some("5"), ..PLAIN }) }
}

#[test]
fn the_font_family_changes_the_width() {
    unsafe { follows("font-family", PLAIN, Field { class: "f wide", ..PLAIN }) }
}

#[test]
fn the_font_size_changes_the_width() {
    unsafe { follows("font-size", PLAIN, Field { class: "f size", ..PLAIN }) }
}

#[test]
fn the_font_weight_changes_the_width() {
    unsafe { follows("font-weight", PLAIN, Field { class: "f bold", ..PLAIN }) }
}

#[test]
fn the_font_style_changes_the_width() {
    unsafe { follows("font-style", PLAIN, Field { class: "f italic", ..PLAIN }) }
}

#[test]
fn letter_spacing_changes_the_width_of_a_font_without_an_average() {
    unsafe {
        follows("letter-spacing", Field { class: "f zero", ..PLAIN }, Field { class: "f zero spaced", ..PLAIN })
    }
}

#[test]
fn the_device_scale_changes_the_width() {
    unsafe { follows("device scale", PLAIN, Field { dpr: 2.0, ..PLAIN }) }
}

#[test]
fn the_text_zoom_changes_the_width() {
    let rem = Field { class: "rem", ..PLAIN };
    unsafe { follows("font scale", rem, Field { font_scale: 1.5, ..rem }) }
}

#[test]
fn field_sizing_changes_the_width() {
    unsafe {
        follows("field-sizing", PLAIN, Field { class: "f content", ..PLAIN });
        follows("field-sizing from a parent's class", PLAIN, Field { parent: "compact", ..PLAIN });
    }
}

/// The field's own class and box style do not change here, only what it inherits.
#[test]
fn a_font_inherited_from_the_parent_changes_the_width() {
    let heir = Field { parent: "f", class: "heir", ..PLAIN };
    for parent in ["f size", "f wide", "f bold", "f italic"] {
        unsafe { follows(parent, heir, Field { parent, ..heir }) }
    }
}

/// `cols` belongs to `<textarea>`, and the core gives that one width whatever its `cols`.
#[test]
fn cols_changes_no_width() {
    unsafe {
        for multiline in [None, Some("true")] {
            let (mut doc, _, field) = fresh(PLAIN);
            doc.set_attr(field, "multiline", multiline);
            doc.commit(390.0, 844.0);
            let before = (width(field), doc.default_width_runs());
            doc.set_attr(field, "cols", Some("5"));
            doc.commit(390.0, 844.0);
            assert_eq!((width(field), doc.default_width_runs()), before, "multiline={multiline:?}");
        }
    }
}

/// Taffy's last run over a leaf (`RunMode::PerformLayout` in `compute/leaf.rs`) measures it without
/// its known size, for the scrollable overflow. So a field whose own width is settled computes its
/// default width too: once.
#[test]
fn a_field_with_a_settled_width_computes_its_default_width_once() {
    unsafe {
        let mut doc = document(
            ".row { flex-direction: row; width: 300px } .narrow { width: 250px }
             .f { font-size: 15px; padding: 0; border: 0 } .pad { padding: 5px }
             .fixed { width: 200px } .grow { flex: 1 } .min { min-width: 0 }",
        );
        let root = doc.root;
        let col = add(&mut doc, root, Tag::View, "");
        let row = add(&mut doc, col, Tag::View, "row");
        let fields = [(col, "f fixed", 200.0), (row, "f fixed min", 200.0), (row, "f grow min", 100.0)]
            .map(|(parent, class, want)| (add(&mut doc, parent, Tag::TextInput, class), class, want));
        doc.commit(390.0, 844.0);
        for (field, class, want) in fields {
            assert_eq!(width(field), want, "{class}");
        }
        assert_eq!((doc.default_width_runs(), ASKED.get()), (3, 1), "one width per field, one font");

        for (field, _, _) in fields {
            doc.set_attr(field, "value", Some("hello"));
        }
        doc.commit(390.0, 844.0);
        assert_eq!((doc.default_width_runs(), ASKED.get()), (3, 1), "a new value");
        for (field, class, _) in fields {
            doc.set_class_list(field, &format!("{class} pad"));
        }
        doc.commit(390.0, 844.0);
        assert_eq!((doc.default_width_runs(), ASKED.get()), (3, 1), "new padding");
        doc.set_class_list(row, "row narrow");
        doc.commit(390.0, 844.0);
        assert_eq!((doc.default_width_runs(), ASKED.get()), (3, 1), "a new row width");
    }
}
