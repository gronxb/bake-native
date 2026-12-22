//! A text field (`<input>`, `<textarea>`) draws its text and caret where Chromium does: inside its
//! content box, after the border and the padding, in its font and color. The host draws the
//! editing itself (UITextField, EditText), so the core hands it the field's text style and
//! content-box insets as it does a text view's (`set_text`'s meta); the value goes with
//! `set_control`, so the text it passes is empty.

#![allow(unsafe_op_in_unsafe_fn)]

use std::ffi::c_void;

mod support;
use support::mock_doc;
use support::MockDoc as Doc;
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

fn take_text(doc: &mut Doc) -> Vec<Sent> {
    doc.host.calls.drain(..).filter_map(|call| {
        let bake_host::HostCall::SetText { view, runs } = call else { return None };
        let run = &runs.runs[0];
        Some(Sent {
            view: view.0,
            text: run.text.clone(),
            font_size: run.font_size,
            weight: run.weight,
            argb: run.argb,
            insets: runs.insets,
        })
    }).collect()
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

#[test]
fn input_box_sizing_tracks_the_html_type_and_author_overrides() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(
            ".field { height: 36px; padding: 2px 10px; border: 1px solid }
             .border { box-sizing: border-box }
             .content { box-sizing: content-box }",
        );
        let input = field(&mut doc, Tag::TextInput, "field");
        let sibling = field(&mut doc, Tag::View, "field");
        // HTML rendering, form controls. All other rendered input states use
        // the CSS initial content-box, including absent and invalid types.
        for (types, height) in [
            (&["search", "SEARCH", "checkbox", "radio", "color", "button", "submit", "reset"][..], 36.),
            (&["text", "password", "tel", "url", "email", "number", "range", "date", "time",
               "datetime-local", "month", "week", "file", "image", "unknown"][..], 42.),
        ] {
            for ty in types {
                doc.set_attr(input, "type", Some(ty));
                doc.commit(390., 844.);
                assert_eq!((*input).applied.frame.unwrap().h, height, "type={ty}");
                assert_eq!((*sibling).applied.frame.unwrap().h, 36.);
            }
        }
        doc.set_attr(input, "type", Some("search"));
        doc.set_class_list(input, "field content");
        doc.commit(390., 844.);
        assert_eq!((*input).applied.frame.unwrap().h, 42.);
        doc.set_attr(input, "type", None);
        doc.set_class_list(input, "field border");
        doc.commit(390., 844.);
        assert_eq!((*input).applied.frame.unwrap().h, 36.);
        doc.set_class_list(input, "field");
        doc.commit(390., 844.);
        assert_eq!((*input).applied.frame.unwrap().h, 42.);
    }
}

/// shadcn's Input shape: a 1px border and `py-1 pl-2.5 pr-3` padding. Chromium starts the text,
/// and the caret of an empty field, 11px in (border 1 + padding 10) and keeps it 13px from the
/// right; the line is centered in the 26px content box (the host centers it there).
#[test]
fn a_text_field_gets_its_text_style_and_content_box_insets() {
    unsafe {
        let mut doc = mock_doc();
        doc.hooks_mut().measure_text = Some(measure);
        doc.load_stylesheet(CSS);
        let input = field(&mut doc, Tag::TextInput, "f");
        let area = field(&mut doc, Tag::TextInput, "f");
        doc.set_attr(area, "multiline", Some("true"));
        doc.set_attr(input, "value", Some("hello"));
        doc.commit(390.0, 844.0);
        let red = 0xFFFF_0000;
        assert_eq!(
            take_text(&mut doc),
            [
                Sent { view: view(input), text: String::new(), font_size: 14.0, weight: 500, argb: red, insets: [5.0, 13.0, 5.0, 11.0] },
                Sent { view: view(area), text: String::new(), font_size: 14.0, weight: 500, argb: red, insets: [5.0, 13.0, 5.0, 11.0] },
            ]
        );

        // Nothing changed: nothing is sent again, typing included.
        doc.set_attr(input, "value", Some("hello world"));
        doc.commit(390.0, 844.0);
        assert_eq!(take_text(&mut doc), []);

        // The padding changes: the host gets the new insets.
        doc.set_class_list(input, "f roomy");
        doc.commit(390.0, 844.0);
        assert_eq!(
            take_text(&mut doc),
            [Sent { view: view(input), text: String::new(), font_size: 14.0, weight: 500, argb: red, insets: [5.0, 13.0, 5.0, 25.0] }]
        );

        // No border, no padding: the text starts at the edge.
        doc.set_class_list(area, "f bare");
        doc.commit(390.0, 844.0);
        assert_eq!(
            take_text(&mut doc),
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
        let mut doc = mock_doc();
        doc.hooks_mut().measure_text = Some(measure_multiline);
        doc.load_stylesheet(css);
        let ta = field(&mut doc, Tag::TextInput, "ta");
        doc.set_attr(ta, "multiline", Some("true"));
        let inp = field(&mut doc, Tag::TextInput, "in");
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
        let mut doc = mock_doc();
        doc.hooks_mut().measure_text = Some(measure);
        doc.load_stylesheet(
            "input[multiline] { box-sizing:border-box; width:200px; line-height:22px; padding:10px; border:1px solid }
             .fixed { height:72px } .fit { field-sizing:content }",
        );
        let node = field(&mut doc, Tag::TextInput, "");
        doc.set_attr(node, "multiline", Some("true"));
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
        let mut doc = mock_doc();
        doc.hooks_mut().measure_text = Some(measure);
        doc.load_stylesheet(
            "bake-container { display:flex; flex-direction:column; align-items:flex-start }
             input,bake-custom { font-size:14px } .large { font-size:18px }
             .custom { width:96px; height:30px }"
        );
        let form = field(&mut doc, Tag::View, "");
        let mut control = |tag| {
            let node = doc.create_node(tag);
            doc.insert_node(form, node, std::ptr::null_mut());
            node
        };
        let color = control(Tag::TextInput);
        let slider = control(Tag::Slider);
        let checkbox = control(Tag::TextInput);
        let radio = control(Tag::TextInput);
        let progress = control(Tag::Custom);
        let meter = control(Tag::Custom);
        doc.set_custom_type(progress, bake_core::custom_view::CUSTOM_TYPE_PROGRESS);
        doc.set_custom_type(meter, bake_core::custom_view::CUSTOM_TYPE_METER);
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
fn input_type_changes_update_layout_dump_role() {
    unsafe {
        let mut doc = mock_doc();
        doc.hooks_mut().measure_text = Some(measure);
        doc.load_stylesheet("bake-container { display:flex; flex-direction:column; align-items:flex-start } input { font-size:20px }");
        let form = field(&mut doc, Tag::View, "");
        let input = doc.create_node(Tag::TextInput);
        doc.insert_node(form, input, std::ptr::null_mut());
        for kind in ["date", "time", "datetime-local"] {
            doc.set_attr(input, "type", Some(kind));
            doc.commit(390., 844.);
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

#[test]
fn multiline_text_input_is_independent_of_attribute_order() {
    unsafe {
        let mut doc = mock_doc();
        for attrs in [[("type", "text"), ("multiline", "true")], [("multiline", "true"), ("type", "text")]] {
            let node = doc.create_node(Tag::TextInput);
            for (name, value) in attrs {
                doc.set_attr(node, name, Some(value));
            }
            let state = (*node).control.as_ref().unwrap();
            assert!(state.multiline);
            assert_eq!(state.kind, bake_core::controls::ControlKind::TextArea);
            doc.set_attr(node, "multiline", None);
            assert_eq!((*node).control.as_ref().unwrap().kind, bake_core::controls::ControlKind::TextInput);
        }
    }
}
