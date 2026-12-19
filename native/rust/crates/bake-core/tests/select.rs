#![allow(unsafe_op_in_unsafe_fn)]

use std::ffi::c_void;

use bake_core::controls::SelectOptions;
use bake_core::doc::{Doc, HostCallbacks};
use bake_core::node::Node;
use bake_core::tags::Tag;

/// Bake Parity Sans advances in Chromium (canvas `measureText`, 14px and 16px).
const ADVANCES: &[(&str, f32, f32)] = &[
    ("Select a fruit", 14.0, 81.826171875),
    ("Banana split long", 14.0, 113.4287109375),
    ("Apple", 14.0, 37.611328125),
    ("A", 16.0, 9.3),
];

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
    *out_w = ADVANCES
        .iter()
        .find(|(t, fs, _)| *t == text && *fs == font_size)
        .map_or(text.chars().count() as f32 * font_size * 0.6, |a| a.2);
    *out_h = (font_size * 1.45).round();
}

static NEXT_VIEW: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(16);

unsafe extern "C" fn create_view(_ctx: *mut c_void, _kind: u32) -> *mut c_void {
    NEXT_VIEW.fetch_add(16, std::sync::atomic::Ordering::Relaxed) as *mut c_void
}

/// `<div class="w"><select class="{class}">…</select></div>` with the options the JS driver
/// hands the select as its payload.
unsafe fn select_in_wrapper(
    css: &str,
    class: &str,
    labels: &[&str],
) -> (Box<Doc>, *mut Node, *mut Node) {
    select_in_wrapper_at(1.0, css, class, labels)
}

/// [`select_in_wrapper`] on a display of `dpr` device pixels per CSS px.
unsafe fn select_in_wrapper_at(
    dpr: f32,
    css: &str,
    class: &str,
    labels: &[&str],
) -> (Box<Doc>, *mut Node, *mut Node) {
    let mut doc = Doc::new(
        HostCallbacks {
            measure_text: Some(measure),
            create_view: Some(create_view),
            ..HostCallbacks::default()
        },
        std::ptr::null_mut(),
    );
    doc.set_environment(false, dpr, false, "en");
    doc.load_stylesheet(css);
    let wrap = doc.create_node(Tag::Div);
    doc.set_class_list(wrap, "w");
    let sel = doc.create_node(Tag::Select);
    doc.set_class_list(sel, class);
    let options: Vec<String> = labels
        .iter()
        .map(|l| format!(r#"{{"value":"{l}","label":"{l}"}}"#))
        .collect();
    doc.set_custom_payload(
        sel,
        &format!(
            r#"{{"options":[{}],"value":"{}"}}"#,
            options.join(","),
            labels[0]
        ),
    );
    doc.insert_node(wrap, sel, std::ptr::null_mut());
    let root = doc.root;
    doc.insert_node(root, wrap, std::ptr::null_mut());
    doc.commit(390.0, 844.0);
    (doc, wrap, sel)
}

const CSS: &str = r#"
    body { margin: 0; font-size: 16px; }
    .w { position: relative; width: fit-content; }
    .native { font-size: 14px; }
"#;

fn size(n: *mut Node) -> (f32, f32) {
    let f = unsafe { (*n).applied.frame.unwrap() };
    (f.w, f.h)
}

#[test]
fn a_native_select_keeps_the_control_size() {
    unsafe {
        let (_doc, _, sel) =
            select_in_wrapper(CSS, "native", &["Select a fruit", "Banana split long"]);
        // The 140×34 control inside the user-agent 1px border.
        assert_eq!(size(sel), (142.0, 36.0));
    }
}

#[test]
fn a_select_shows_its_selected_options_label() {
    let opts = SelectOptions::parse(
        r#"{"options":[{"value":"a","label":"Apple \"red\""},{"value":"b","label":"Banana \u00e9\ud83c\udf4c"},{"value":"","label":"None"}],"value":"b"}"#,
    )
    .unwrap();
    assert_eq!(opts.options.len(), 3);
    // The payload's value, unless the control has its own.
    assert_eq!(opts.selected_label(""), "Banana \u{e9}\u{1f34c}");
    assert_eq!(opts.selected_label("a"), "Apple \"red\"");
    // No option has the value: the first option is selected.
    assert_eq!(opts.selected_label("zzz"), "Apple \"red\"");
    // Extra keys (a SwiftUI picker's appearance) are not options.
    let picker = SelectOptions::parse(
        r#"{"options":[{"value":1,"label":"One"}],"value":"1","appearance":"menu"}"#,
    )
    .unwrap();
    assert_eq!(picker.selected_label(""), "One");
    assert_eq!(
        SelectOptions::parse(r#"{"options":[]}"#)
            .unwrap()
            .selected_label(""),
        ""
    );
    // Not a select payload.
    for bad in [
        "",
        "<svg/>",
        r#"{"value":"a"}"#,
        r#"{"options":[{"label":"x"}]"#,
        r#"{"options":[]} x"#,
    ] {
        assert_eq!(SelectOptions::parse(bad), None, "{bad}");
    }
}