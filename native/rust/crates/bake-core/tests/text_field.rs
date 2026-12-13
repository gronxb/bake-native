//! A text field (`<input>`, `<textarea>`) draws its text and caret where Chromium does: inside its
//! content box, after the border and the padding, in its font and color. The host draws the
//! editing itself (UITextField, EditText), so the core hands it the field's text style and
//! content-box insets as it does a text view's (`set_text`'s meta); the value goes with
//! `set_control`, so the text it passes is empty.

#![allow(unsafe_op_in_unsafe_fn)]

use std::cell::RefCell;
use std::ffi::c_void;

use bake_core::doc::{Doc, HostCallbacks};
use bake_core::node::Node;
use bake_core::tags::Tag;

#[derive(Debug, PartialEq)]
struct Sent {
    view: usize,
    text: String,
    font_size: f32,
    weight: u16,
    argb: u32,
    insets: [f32; 4],
}

thread_local! {
    static SENT: RefCell<Vec<Sent>> = const { RefCell::new(Vec::new()) };
}

unsafe extern "C" fn record_text(
    _ctx: *mut c_void,
    view: *mut c_void,
    utf8: *const u8,
    len: usize,
    meta: *const bake_core::style::AppliedTextMeta,
) {
    let text = if len == 0 { String::new() } else { String::from_utf8_lossy(std::slice::from_raw_parts(utf8, len)).into_owned() };
    let m = &*meta;
    SENT.with(|s| {
        s.borrow_mut().push(Sent {
            view: view as usize,
            text,
            font_size: m.font_size,
            weight: m.weight,
            argb: m.argb,
            insets: [m.inset_top, m.inset_right, m.inset_bottom, m.inset_left],
        })
    });
}

unsafe extern "C" fn measure(
    _ctx: *mut c_void,
    _utf8: *const u8,
    len: usize,
    font_size: f32,
    _weight: u16,
    _max_lines: u8,
    _max_w: f32,
    out_w: *mut f32,
    out_h: *mut f32,
) {
    *out_w = len as f32 * font_size * 0.6;
    *out_h = (font_size * 1.25).round();
}

static NEXT_VIEW: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(16);

unsafe extern "C" fn create_view(_ctx: *mut c_void, _kind: u32) -> *mut c_void {
    NEXT_VIEW.fetch_add(16, std::sync::atomic::Ordering::Relaxed) as *mut c_void
}

const CSS: &str = r#"
    body { margin: 0; font-size: 16px; color: #111111; }
    .f { box-sizing: border-box; width: 200px; height: 36px; border: 1px solid #cccccc;
         padding: 4px 12px 4px 10px; font-size: 14px; font-weight: 500; color: #ff0000; }
    .roomy { padding-left: 24px; }
    .bare { border: 0; padding: 0; }
"#;

unsafe fn field(doc: &mut Doc, tag: Tag, class: &str) -> *mut Node {
    let n = doc.create_node(tag);
    doc.set_class_list(n, class);
    let root = doc.root;
    doc.insert_node(root, n, std::ptr::null_mut());
    n
}

fn view(n: *mut Node) -> usize {
    unsafe { (*n).view as usize }
}

/// shadcn's Input shape: a 1px border and `py-1 pl-2.5 pr-3` padding. Chromium starts the text,
/// and the caret of an empty field, 11px in (border 1 + padding 10) and keeps it 13px from the
/// right; the line is centered in the 26px content box (the host centers it there).
#[test]
fn a_text_field_gets_its_text_style_and_content_box_insets() {
    unsafe {
        let mut doc = Doc::new(
            HostCallbacks {
                measure_text: Some(measure),
                create_view: Some(create_view),
                set_text: Some(record_text),
                ..HostCallbacks::default()
            },
            std::ptr::null_mut(),
        );
        doc.load_stylesheet(CSS);
        let input = field(&mut doc, Tag::Input, "f");
        let area = field(&mut doc, Tag::Textarea, "f");
        doc.set_attr(input, "value", Some("hello"));
        doc.commit(390.0, 844.0);
        let red = 0xFFFF_0000;
        assert_eq!(
            SENT.with(|s| s.take()),
            [
                Sent { view: view(input), text: String::new(), font_size: 14.0, weight: 500, argb: red, insets: [5.0, 13.0, 5.0, 11.0] },
                Sent { view: view(area), text: String::new(), font_size: 14.0, weight: 500, argb: red, insets: [5.0, 13.0, 5.0, 11.0] },
            ]
        );

        // Nothing changed: nothing is sent again, typing included.
        doc.set_attr(input, "value", Some("hello world"));
        doc.commit(390.0, 844.0);
        assert_eq!(SENT.with(|s| s.take()), []);

        // The padding changes: the host gets the new insets.
        doc.set_class_list(input, "f roomy");
        doc.commit(390.0, 844.0);
        assert_eq!(
            SENT.with(|s| s.take()),
            [Sent { view: view(input), text: String::new(), font_size: 14.0, weight: 500, argb: red, insets: [5.0, 13.0, 5.0, 25.0] }]
        );

        // No border, no padding: the text starts at the edge.
        doc.set_class_list(area, "f bare");
        doc.commit(390.0, 844.0);
        assert_eq!(
            SENT.with(|s| s.take()),
            [Sent { view: view(area), text: String::new(), font_size: 14.0, weight: 500, argb: red, insets: [0.0, 0.0, 0.0, 0.0] }]
        );
    }
}

unsafe extern "C" fn measure_multiline(
    _ctx: *mut c_void,
    utf8: *const u8,
    len: usize,
    font_size: f32,
    _weight: u16,
    max_lines: u8,
    max_w: f32,
    out_w: *mut f32,
    out_h: *mut f32,
) {
    let s = if len == 0 {
        ""
    } else {
        std::str::from_utf8(std::slice::from_raw_parts(utf8, len)).unwrap_or("")
    };
    let char_w = font_size * 0.5;
    let one_h = (font_size * 1.25).round();
    let mut lines = 0usize;
    let mut widest = 0.0f32;
    for raw_line in s.split('\n') {
        let lw = raw_line.chars().count() as f32 * char_w;
        if max_w.is_finite() && max_w > 0.0 && lw > max_w {
            let wrapped = (lw / max_w).ceil().max(1.0) as usize;
            lines += wrapped;
            widest = widest.max(max_w);
        } else {
            lines += 1;
            widest = widest.max(lw);
        }
    }
    let lines = lines.max(1);
    let clamped = if max_lines > 0 { lines.min(max_lines as usize) } else { lines };
    *out_w = widest;
    *out_h = clamped as f32 * one_h;
}

/// CSS `field-sizing: content` (used by shadcn `<Textarea className="field-sizing-content min-h-16">`):
/// sizes a `<textarea>` to its text content wrapped to the available width (clamped by `min-height`)
/// and sizes an `<input>` horizontally to its value/placeholder, updating live as `value` changes.
#[test]
fn field_sizing_content_sizes_textarea_and_input_to_their_value() {
    unsafe {
        let css = r#"
            body { margin: 0; font-size: 16px; }
            .ta {
                box-sizing: border-box;
                width: 200px;
                min-height: 64px;
                padding: 8px 10px;
                border: 1px solid #ccc;
                font-size: 14px;
                line-height: 20px;
                field-sizing: content;
            }
            .in {
                box-sizing: border-box;
                padding: 4px 10px;
                border: 1px solid #ccc;
                font-size: 14px;
                line-height: 20px;
                field-sizing: content;
            }
        "#;
        let mut doc = Doc::new(
            HostCallbacks {
                measure_text: Some(measure_multiline),
                create_view: Some(create_view),
                ..HostCallbacks::default()
            },
            std::ptr::null_mut(),
        );
        doc.load_stylesheet(css);
        let ta = field(&mut doc, Tag::Textarea, "ta");
        let inp = field(&mut doc, Tag::Input, "in");
        doc.set_attr(ta, "value", Some("short"));
        doc.set_attr(inp, "value", Some("Hello"));
        doc.commit(390.0, 844.0);

        // 1 line = 20px + 18px (padding+border) = 38px -> clamped to min-height 64px (not fixed 88px).
        let ta_f1 = (*ta).applied.frame.expect("ta frame 1");
        assert_eq!(ta_f1.w, 200.0);
        assert_eq!(ta_f1.h, 64.0, "expected min-height 64 for 1-line field-sizing: content textarea");

        // Input fits "Hello" (5 * 7px = 35px) + 22px (padding+border) = 57px (not fixed 180px).
        let in_f1 = (*inp).applied.frame.expect("in frame 1");
        assert_eq!(in_f1.w, 57.0, "expected content width 57 for field-sizing: content input");
        assert_eq!(in_f1.h, 30.0);

        // 4 lines -> 4 * 20px + 18px = 98px.
        doc.set_attr(ta, "value", Some("one\ntwo\nthree\nfour"));
        doc.commit(390.0, 844.0);
        let ta_f2 = (*ta).applied.frame.expect("ta frame 2");
        assert_eq!(ta_f2.h, 98.0, "expected 4-line height 98");

        // Trailing newline adds an empty line (5 lines -> 5 * 20px + 18px = 118px).
        doc.set_attr(ta, "value", Some("one\ntwo\nthree\nfour\n"));
        doc.commit(390.0, 844.0);
        let ta_f3 = (*ta).applied.frame.expect("ta frame 3");
        assert_eq!(ta_f3.h, 118.0, "expected 5-line height 118 with trailing newline");

        // Shrinking back to 1 line returns to min-height 64px.
        doc.set_attr(ta, "value", Some("back"));
        doc.commit(390.0, 844.0);
        let ta_f4 = (*ta).applied.frame.expect("ta frame 4");
        assert_eq!(ta_f4.h, 64.0, "expected height to shrink back to 64");
    }
}

#[test]
fn textarea_rows_size_the_content_box_and_track_attribute_changes() {
    unsafe {
        let mut doc = Doc::new(
            HostCallbacks { measure_text: Some(measure), create_view: Some(create_view), ..HostCallbacks::default() },
            std::ptr::null_mut(),
        );
        doc.load_stylesheet(
            "textarea { box-sizing:border-box; width:200px; line-height:22px; padding:10px; border:1px solid }
             .fixed { height:72px } .fit { field-sizing:content }",
        );
        let node = field(&mut doc, Tag::Textarea, "");
        for (rows, height) in [(Some("3"), 88.), (Some("1"), 44.), (None, 66.), (Some("0"), 66.), (Some("bad"), 66.), (Some(" +4abc"), 110.)] {
            doc.set_attr(node, "rows", rows);
            doc.commit(390., 844.);
            assert_eq!((*node).applied.frame.unwrap().h, height, "rows={rows:?}");
        }
        for (class, height) in [("fixed", 72.), ("fit", 44.)] {
            doc.set_class_list(node, class);
            doc.commit(390., 844.);
            assert_eq!((*node).applied.frame.unwrap().h, height, "{class}");
        }
    }
}

#[test]
fn unmeasured_form_controls_take_their_html_sizes_without_overriding_css_or_host_metrics() {
    unsafe {
        let mut doc = Doc::new(
            HostCallbacks { measure_text: Some(measure), create_view: Some(create_view), ..HostCallbacks::default() },
            std::ptr::null_mut(),
        );
        doc.load_stylesheet(
            "div { display:flex; flex-direction:column; align-items:flex-start }
             input,progress,meter { font-size:14px } .large { font-size:18px }
             .custom { width:96px; height:30px }"
        );
        let form = field(&mut doc, Tag::Div, "");
        let mut control = |tag| {
            let node = doc.create_node(tag);
            doc.insert_node(form, node, std::ptr::null_mut());
            node
        };
        let color = control(Tag::Input);
        let slider = control(Tag::Input);
        let checkbox = control(Tag::Input);
        let radio = control(Tag::Input);
        let progress = control(Tag::Progress);
        let meter = control(Tag::Meter);
        doc.set_attr(color, "type", Some("color"));
        doc.set_attr(slider, "type", Some("range"));
        doc.set_attr(checkbox, "type", Some("checkbox"));
        doc.set_attr(radio, "type", Some("radio"));
        let size = |n: *mut Node| {
            let f = (*n).applied.frame.unwrap();
            (f.w, f.h)
        };
        doc.commit(390.0, 844.0);
        assert_eq!(size(color), (50., 27.));
        assert_eq!(size(slider), (129., 16.));
        assert_eq!(size(checkbox), (13., 13.));
        assert_eq!(size(radio), (13., 13.));
        assert_eq!(size(progress), (140., 14.));
        assert_eq!(size(meter), (70., 14.));
        doc.set_class_list(color, "custom");
        doc.set_intrinsic_size(slider, 182., 32.);
        doc.set_class_list(progress, "large");
        doc.set_class_list(meter, "large");
        doc.commit(390.0, 844.0);
        assert_eq!(size(color), (96., 30.));
        assert_eq!(size(slider), (182., 32.));
        assert_eq!(size(progress), (180., 18.));
        assert_eq!(size(meter), (90., 18.));
    }
}

#[test]
fn date_and_time_editors_reserve_space_for_each_field_and_picker_icon() {
    unsafe {
        let mut doc = Doc::new(
            HostCallbacks { measure_text: Some(measure), create_view: Some(create_view), ..HostCallbacks::default() },
            std::ptr::null_mut(),
        );
        doc.layout.html_pickers = true;
        doc.load_stylesheet("div { display:flex; flex-direction:column; align-items:flex-start } input { font-size:20px }");
        let form = field(&mut doc, Tag::Div, "");
        let input = doc.create_node(Tag::Input);
        doc.insert_node(form, input, std::ptr::null_mut());
        // The mock measures each character at 12px and a line at 25px. Dates can use a six-digit year.
        for (kind, width) in [("date", 179.), ("time", 142.), ("datetime-local", 305.)] {
            doc.set_attr(input, "type", Some(kind));
            doc.commit(390., 844.);
            let frame = (*input).applied.frame.unwrap();
            assert_eq!((frame.w, frame.h), (width, 31.), "{kind}");
            let dump = doc.layout_dump_json();
            assert!(dump.contains("\"role\":\"control\""), "expected control role for input[type={kind}]: {dump}");
        }
        doc.set_attr(input, "type", Some("color"));
        doc.commit(390., 844.);
        assert!(doc.layout_dump_json().contains("\"role\":\"control\""));
        doc.set_attr(input, "type", Some("text"));
        doc.commit(390., 844.);
        assert!(doc.layout_dump_json().contains("\"role\":\"input\""));
    }
}
