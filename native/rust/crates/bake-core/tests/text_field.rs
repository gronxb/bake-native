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

/// The host draws a field in its own font, so the height has to come from that font as well, and `nowrap` has no
/// wrapped lines to make room for.
#[test]
fn a_textarea_as_high_as_its_text_is_measured_as_it_is_drawn() {
    unsafe {
        let mut doc = mock_doc();
        doc.hooks_mut().measure_text = Some(measure);
        // Letters 10 wide, lines 20 high. The plain measure above gives one line whatever the width.
        doc.styled_measure = Some(|_, _, s, _, _, _, _, width, _, _| {
            let lines = s.split('\n').map(|l| (l.len() as f32 * 10.0 / width).ceil().max(1.0)).sum::<f32>();
            Some((s.len() as f32 * 10.0, lines * 20.0))
        });
        doc.load_stylesheet(
            "input[multiline] { box-sizing:border-box; width:100px; line-height:20px; padding:0; border:0;
                                field-sizing:content }
             .nowrap { white-space:nowrap }",
        );
        let node = field(&mut doc, Tag::TextInput, "");
        doc.set_attr(node, "multiline", Some("true"));
        doc.set_attr(node, "value", Some("0123456789abcdefghijklmno"));
        doc.commit(390., 844.);
        assert_eq!((*node).applied.frame.unwrap().h, 60.);
        doc.set_class_list(node, "nowrap");
        doc.commit(390., 844.);
        assert_eq!((*node).applied.frame.unwrap().h, 20.);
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

#[test]
fn raw_text_input_honors_html_size_attribute_and_scales_with_font_size() {
    unsafe {
        let mut doc = mock_doc();
        doc.hooks_mut().measure_text = Some(measure);
        doc.load_stylesheet(
            "bake-container { display: flex; flex-direction: column; align-items: flex-start }
             .f { font-size: 10px; padding: 1px 2px; border: 2px solid; box-sizing: border-box }
             .big { font-size: 20px }",
        );
        let form = field(&mut doc, Tag::View, "");
        let input = doc.create_node(Tag::TextInput);
        doc.set_class_list(input, "f");
        doc.insert_node(form, input, std::ptr::null_mut());

        // `measure` gives 1 char ("x"/"0") = font_size * 0.6 = 6px (no font_metrics -> max = 0);
        // + 8px edges (padding 4 + border 4).
        for (size_attr, want_w) in [
            (None, 20.0 * 6.0 + 8.0),
            (Some("10"), 10.0 * 6.0 + 8.0),
            (Some("30"), 30.0 * 6.0 + 8.0),
            (Some("0"), 20.0 * 6.0 + 8.0),
            (Some("bad"), 20.0 * 6.0 + 8.0),
        ] {
            doc.set_attr(input, "size", size_attr);
            doc.commit(390.0, 844.0);
            assert_eq!((*input).applied.frame.unwrap().w, want_w, "size={size_attr:?}");
        }

        doc.set_attr(input, "size", Some("10"));
        doc.set_class_list(input, "f big");
        doc.commit(390.0, 844.0);
        // At font-size 20px: 10 * (20 * 0.6) + 8 = 128px.
        assert_eq!((*input).applied.frame.unwrap().w, 128.0);
    }
}

#[test]
fn text_input_intrinsic_width_matches_blink_avg_and_max_char_width_formula() {
    use bake_core::doc::HostFontMetrics;

    unsafe extern "C" fn measure_parity_sans(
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
        let s = if len == 0 {
            ""
        } else {
            std::str::from_utf8(std::slice::from_raw_parts(utf8, len)).unwrap_or("")
        };
        // Exact BakeParitySans-Regular.ttf design advances (upem = 2048): 'x' = 1020, '0' = 1137.
        let w = match s {
            "x" => font_size * (1020.0 / 2048.0),
            "0" => font_size * (1137.0 / 2048.0),
            _ => s.chars().count() as f32 * font_size * 0.55,
        };
        *out_w = w;
        *out_h = (font_size * 1.4).round();
    }

    // Apple / macOS Blink path: host supplies rounded ascent only (`max_char_width = 0.0`),
    // so core uses Blink `#elif BUILDFLAG(IS_APPLE)` (`max_char_width = ascent`).
    unsafe extern "C" fn apple_metrics(
        _ctx: *mut c_void,
        font_size: f32,
        _weight: u16,
        out_a: *mut f32,
        out_d: *mut f32,
        out_n: *mut f32,
    ) -> u8 {
        let a = (font_size * (2376.0 / 2048.0)).round();
        let d = (font_size * (590.0 / 2048.0)).round();
        *out_a = a;
        *out_d = d;
        *out_n = a + d;
        1
    }

    // Windows DirectWrite Blink path: host supplies exact `avg_char_width` ('x') and
    // `max_char_width` (`round((glyphBoxRight - glyphBoxLeft) * fs / upem)` where bbox = 6086).
    unsafe fn windows_styled_metrics(
        _ctx: *mut c_void,
        families: &[String],
        font_size: f32,
        _weight: u16,
        _italic: bool,
    ) -> Option<HostFontMetrics> {
        let fam = families.first().map(String::as_str).unwrap_or("");
        if fam.eq_ignore_ascii_case("WideCjk") {
            return Some(HostFontMetrics {
                ascent: 15.0,
                descent: 4.0,
                normal_line_height: 19.0,
                // > 1.7 * zero_width -> HasValidAvgCharWidth must reject and fall back to '0'.
                avg_char_width: font_size * 1.2,
                max_char_width: font_size * 2.0,
            });
        }
        let dpr = if (font_size - 13.333333).abs() < 0.01 && fam.eq_ignore_ascii_case("WinDpr2") {
            2.0
        } else {
            1.0
        };
        let avg = font_size * (1020.0 / 2048.0);
        let max = ((font_size * (6086.0 / 2048.0)) * dpr).round() / dpr;
        Some(HostFontMetrics {
            ascent: (font_size * (2376.0 / 2048.0)).round(),
            descent: (font_size * (590.0 / 2048.0)).round(),
            normal_line_height: 19.0,
            avg_char_width: avg,
            max_char_width: max,
        })
    }

    unsafe {
        // 1. Apple/macOS Chromium parity: Bake Parity Sans @ 13.333333px -> 148px content + 8px edges = 156px.
        let mut apple = mock_doc();
        apple.hooks_mut().measure_text = Some(measure_parity_sans);
        apple.hooks_mut().font_metrics = Some(apple_metrics);
        apple.load_stylesheet(
            "body { margin: 0; }
             .col { display: flex; flex-direction: column; align-items: flex-start; width: 390px; }
             .bps { font-family: 'Bake Parity Sans'; font-size: 13.333333px; }
             .denylist { font-family: 'Helvetica'; font-size: 13.333333px; }
             .spaced { letter-spacing: 5px; }",
        );
        let col = field(&mut apple, Tag::View, "col");
        let inp_mac = apple.create_node(Tag::TextInput);
        apple.set_class_list(inp_mac, "bps");
        apple.insert_node(col, inp_mac, std::ptr::null_mut());
        let inp_deny = apple.create_node(Tag::TextInput);
        apple.set_class_list(inp_deny, "denylist");
        apple.insert_node(col, inp_deny, std::ptr::null_mut());
        let spaced = |doc: &mut Doc, class: &str| {
            let input = doc.create_node(Tag::TextInput);
            doc.set_class_list(input, class);
            doc.insert_node(col, input, std::ptr::null_mut());
            input
        };
        let inp_spaced = spaced(&mut apple, "bps spaced");
        let inp_deny_spaced = spaced(&mut apple, "denylist spaced");
        apple.commit(390.0, 844.0);
        // Letter-spacing counts only in the '0' fallback: ceil(20 * (7.402 + 5)) + 8 = 257px.
        assert_eq!((*inp_spaced).applied.frame.unwrap().w, 156.0);
        assert_eq!((*inp_deny_spaced).applied.frame.unwrap().w, 257.0);
        // char_width = max(6.640625, 7) = 7; max = ascent = 15; ceil(20*7 + (15-7)) = 148; +8 = 156px.
        assert_eq!((*inp_mac).applied.frame.unwrap().w, 156.0);
        // Denylisted family ("Helvetica") skips avg/max and uses ceil(20 * zero_width) + 8 = ceil(148.047) + 8 = 157px.
        assert_eq!((*inp_deny).applied.frame.unwrap().w, 157.0);

        // 2. Windows Chromium parity at 1x (13.333333px and 15px) + CJK > 1.7*zero rejection.
        let mut win = mock_doc();
        win.hooks_mut().measure_text = Some(measure_parity_sans);
        win.styled_font_metrics = Some(windows_styled_metrics);
        win.load_stylesheet(
            "body { margin: 0; }
             .col { display: flex; flex-direction: column; align-items: flex-start; width: 390px; }
             .w13 { font-family: 'Bake Parity Sans'; font-size: 13.333333px; }
             .w15 { font-family: 'Bake Parity Sans'; font-size: 15px; border: 0; padding: 0; }
             .cjk { font-family: 'WideCjk'; font-size: 13.333333px; border: 0; padding: 0; }",
        );
        let wcol = field(&mut win, Tag::View, "col");
        let w13 = win.create_node(Tag::TextInput);
        win.set_class_list(w13, "w13");
        win.insert_node(wcol, w13, std::ptr::null_mut());
        let w15 = win.create_node(Tag::TextInput);
        win.set_class_list(w15, "w15");
        win.insert_node(wcol, w15, std::ptr::null_mut());
        let wcjk = win.create_node(Tag::TextInput);
        win.set_class_list(wcjk, "cjk");
        win.insert_node(wcol, wcjk, std::ptr::null_mut());
        win.commit(390.0, 844.0);
        // Windows 13.333333px: char_width = 7, max = 40 -> 173 + 8 = 181px.
        assert_eq!((*w13).applied.frame.unwrap().w, 181.0);
        // Windows 15px: avg = 7.470703 (< 7.5, so max(avg, round(avg)) keeps 7.470703!), max = 45 -> ceil(186.943) = 187px.
        assert_eq!((*w15).applied.frame.unwrap().w, 187.0);
        // WideCjk avg > 1.7 * zero falls back to ceil(20 * 7.402344) = 149px (no max addition).
        assert_eq!((*wcjk).applied.frame.unwrap().w, 149.0);

        // 3. Windows zoom-for-DSF at 2x DPR (13.333333px -> 166px content, matching Chromium --force-device-scale-factor=2).
        let mut win2x = mock_doc();
        win2x.dpr = 2.0;
        win2x.hooks_mut().measure_text = Some(measure_parity_sans);
        win2x.styled_font_metrics = Some(windows_styled_metrics);
        win2x.load_stylesheet(
            "body { margin: 0; }
             .col { display: flex; flex-direction: column; align-items: flex-start; width: 390px; }
             .w13 { font-family: 'WinDpr2'; font-size: 13.333333px; border: 0; padding: 0; }",
        );
        let w2col = field(&mut win2x, Tag::View, "col");
        let w2_13 = win2x.create_node(Tag::TextInput);
        win2x.set_class_list(w2_13, "w13");
        win2x.insert_node(w2col, w2_13, std::ptr::null_mut());
        win2x.commit(390.0, 844.0);
        assert_eq!((*w2_13).applied.frame.unwrap().w, 166.0);
    }
}

const UNSIZED_FIELDS: &str = "body { margin: 0; }
    .col { display: flex; flex-direction: column; align-items: flex-start; width: 390px; }
    .f { font-size: 10px; border: 0; padding: 0; }
    .cancelled { font-family: Helvetica; letter-spacing: -10px; }";

/// Lays out one `<input>` of 10px text per `(class, size)` and returns the widths.
unsafe fn unsized_widths<H: bake_host::NativeHostConfig>(
    doc: &mut bake_core::doc::Doc<H>,
    fields: &[(&str, Option<&str>)],
) -> Vec<f32> {
    doc.load_stylesheet(UNSIZED_FIELDS);
    let col = doc.create_node(Tag::View);
    doc.set_class_list(col, "col");
    let root = doc.root;
    doc.insert_node(root, col, std::ptr::null_mut());
    let nodes: Vec<_> = fields
        .iter()
        .map(|(class, size)| {
            let input = doc.create_node(Tag::TextInput);
            doc.set_class_list(input, class);
            doc.set_attr(input, "size", *size);
            doc.insert_node(col, input, std::ptr::null_mut());
            input
        })
        .collect();
    doc.commit(390.0, 844.0);
    nodes.iter().map(|&n| (*n).applied.frame.unwrap().w).collect()
}

unsafe extern "C" fn create_view(_ctx: *mut c_void, _kind: u32) -> *mut c_void {
    std::ptr::dangling_mut()
}

/// A host without a text measurer (bake_headless, Studio outside the browser) gets the estimate:
/// average 0.6em and maximum 0.8em, so `6 * size + (8 - 6)` at 10px.
#[test]
fn text_input_width_is_estimated_when_the_host_measures_no_text() {
    use bake_host::NativeHostConfig;
    unsafe {
        let host = bake_core::doc::HostCallbacks { create_view: Some(create_view), ..Default::default() };
        assert!(!host.supports_measure_text());
        let mut doc = bake_core::doc::Doc::new(host, std::ptr::dangling_mut());
        assert_eq!(unsized_widths(&mut doc, &[("f", Some("10")), ("f", None)]), [62.0, 122.0]);
    }
}

/// A host that measures text but reports no font metrics gets its own measured average and no
/// maximum: the mock advances 0.6em per character, so `6 * size` at 10px.
#[test]
fn text_input_width_adds_no_maximum_when_the_host_reports_no_font_metrics() {
    use bake_host::NativeHostConfig;
    unsafe {
        let mut doc = mock_doc();
        assert!(doc.host.supports_measure_text());
        assert_eq!(unsized_widths(&mut doc, &[("f", Some("10")), ("f", None)]), [60.0, 120.0]);
    }
}

/// Blink distrusts Helvetica's average and uses the width of '0' plus `letter-spacing`. When they
/// cancel out, the measured width is 0 and no estimate replaces it.
#[test]
fn text_input_keeps_a_measured_width_of_zero() {
    unsafe {
        assert_eq!(unsized_widths(&mut mock_doc(), &[("f cancelled", None)]), [0.0]);
    }
}

#[test]
fn controls_css_aligns_range_slider_and_keeps_text_input_width_auto_for_flex_layout() {
    unsafe {
        const CONTROLS_CSS: &str = include_str!("../../../../../packages/core/src/controls.css");
        let mut doc = mock_doc();
        doc.hooks_mut().measure_text = Some(measure);
        doc.load_stylesheet(CONTROLS_CSS);
        doc.load_stylesheet(
            "body { margin: 0; }
             .col-stretch { display: flex; flex-direction: column; width: 308px; }
             .col-start { display: flex; flex-direction: column; align-items: flex-start; width: 308px; }
             .row { display: flex; flex-direction: row; width: 308px; }
             .slider { width: 100%; }
             .slider .bake-ui-range { width: 100%; }
             .bake-textinput { font-size: 10px; padding: 1px 2px; border: 2px solid; box-sizing: border-box; }",
        );

        // Range slider tests inside an align-items: flex-start column.
        let col_start = field(&mut doc, Tag::View, "col-start");

        let bare_range = doc.create_node(Tag::Slider);
        doc.set_class_list(bare_range, "bake-ui-range");
        doc.insert_node(col_start, bare_range, std::ptr::null_mut());

        let slider_wrap = doc.create_node(Tag::View);
        doc.set_class_list(slider_wrap, "slider");
        doc.insert_node(col_start, slider_wrap, std::ptr::null_mut());
        let stretched_range = doc.create_node(Tag::Slider);
        doc.set_class_list(stretched_range, "bake-ui-range");
        doc.insert_node(slider_wrap, stretched_range, std::ptr::null_mut());

        let raw_range = doc.create_node(Tag::Slider);
        doc.insert_node(col_start, raw_range, std::ptr::null_mut());

        // TextInput flex-layout matrix (width: auto must NOT be broken by a definite default width):
        // (a) Column flex parent (default align-items: stretch) -> stretches to fill 308px.
        let col_stretch = field(&mut doc, Tag::View, "col-stretch");
        let input_stretch = doc.create_node(Tag::TextInput);
        doc.set_class_list(input_stretch, "bake-textinput");
        doc.insert_node(col_stretch, input_stretch, std::ptr::null_mut());

        // (b) Row flex parent -> uses intrinsic width (20 * 6 + 8 = 128px).
        let row = field(&mut doc, Tag::View, "row");
        let input_row = doc.create_node(Tag::TextInput);
        doc.set_class_list(input_row, "bake-textinput");
        doc.insert_node(row, input_row, std::ptr::null_mut());

        // (c) Column flex parent with align-items: flex-start -> uses intrinsic width (128px).
        let input_start = doc.create_node(Tag::TextInput);
        doc.set_class_list(input_start, "bake-textinput");
        doc.insert_node(col_start, input_start, std::ptr::null_mut());

        doc.commit(390.0, 844.0);

        let br = (*bare_range).applied.frame.unwrap();
        assert_eq!((br.x, br.w, br.h), (0.0, 160.0, 28.0));

        let sr = (*stretched_range).applied.frame.unwrap();
        assert_eq!((sr.x, sr.w, sr.h), (0.0, 308.0, 28.0));
        assert_eq!((*slider_wrap).applied.frame.unwrap().h, 28.0);

        // Raw `<input type="range">` without `.bake-ui-range` keeps Chromium's 129x16 + 2px margin.
        let rr = (*raw_range).applied.frame.unwrap();
        assert_eq!((rr.x, rr.w, rr.h), (2.0, 129.0, 16.0));

        // TextInput keeps `width: auto`: stretches in column flex, uses intrinsic width in row & flex-start.
        assert_eq!((*input_stretch).applied.frame.unwrap().w, 308.0);
        assert_eq!((*input_row).applied.frame.unwrap().w, 128.0);
        assert_eq!((*input_start).applied.frame.unwrap().w, 128.0);
    }
}
