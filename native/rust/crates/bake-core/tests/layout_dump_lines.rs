//! The line counts of the layout dump. Expected numbers are Chromium's for the same boxes (the same
//! cases run in `tests/e2e/parity5/text-lines.test.ts`). Every character is 10px wide.

#![allow(unsafe_op_in_unsafe_fn)]

use std::ffi::c_void;

mod support;
use bake_core::node::Node;
use bake_core::tags::Tag;
use serde_json::{Value, json};
use support::{MockDoc as Doc, mock_doc};

/// Breaks at spaces, as a host's text measure does. A word wider than the box keeps its line.
unsafe extern "C" fn measure(
    _ctx: *mut c_void,
    utf8: *const u8,
    len: usize,
    _font_size: f32,
    _weight: u16,
    max_lines: u8,
    max_w: f32,
    out_w: *mut f32,
    out_h: *mut f32,
) {
    let text = std::str::from_utf8(std::slice::from_raw_parts(utf8, len)).unwrap();
    let limit = if max_w.is_finite() && max_w > 0. { max_w } else { f32::INFINITY };
    let (mut lines, mut line, mut widest) = (1u32, 0f32, 0f32);
    for word in text.split(' ') {
        let w = word.chars().count() as f32 * 10.;
        let joined = if line > 0. { line + 10. + w } else { w };
        if joined > limit && line > 0. {
            lines += 1;
            line = w;
        } else {
            line = joined;
        }
        widest = widest.max(line);
    }
    if text.ends_with(' ') && text.trim().is_empty() {
        widest = len as f32 * 10.;
    }
    if max_lines > 0 {
        lines = lines.min(u32::from(max_lines));
    }
    *out_w = widest;
    *out_h = lines as f32 * 20.;
}

/// A host whose font has no height.
unsafe extern "C" fn measure_nothing(
    _: *mut c_void, _: *const u8, _: usize, _: f32, _: u16, _: u8, _: f32, out_w: *mut f32, out_h: *mut f32,
) {
    (*out_w, *out_h) = (0., 0.);
}

unsafe fn doc_with(css: &str) -> Box<Doc> {
    let mut doc = mock_doc();
    doc.hooks_mut().measure_text = Some(measure);
    doc.load_stylesheet(&format!(
        "body {{ margin: 0 }} :where(bake-text) {{ display: inline }} \
         .p {{ display: block; width: 100px; font-size: 16px; line-height: 20px }} {css}"
    ));
    doc
}

unsafe fn el(doc: &mut Doc, parent: *mut Node, tag: Tag, class: &str) -> *mut Node {
    let n = doc.create_node(tag);
    if !class.is_empty() {
        doc.set_class_list(n, class);
    }
    doc.insert_node(parent, n, std::ptr::null_mut());
    n
}

/// A string child: a DOM text node on the web.
unsafe fn run(doc: &mut Doc, parent: *mut Node, s: &str) {
    let n = el(doc, parent, Tag::Text, "");
    doc.set_attr(n, "data-bake-text", Some("1"));
    doc.set_text(n, s);
}

unsafe fn bold(doc: &mut Doc, parent: *mut Node, s: &str) -> *mut Node {
    let n = el(doc, parent, Tag::Text, "");
    run(doc, n, s);
    n
}

unsafe fn nodes(doc: &mut Doc) -> Value {
    doc.commit(400., 400.);
    let dump: Value = serde_json::from_str(&doc.layout_dump_json()).unwrap();
    dump["nodes"].clone()
}

#[track_caller]
fn node<'a>(nodes: &'a Value, path: &str) -> &'a Value {
    nodes.as_array().unwrap().iter().find(|n| n["path"] == path).unwrap_or_else(|| panic!("no {path} in {nodes}"))
}

#[test]
fn a_paragraph_counts_the_lines_its_text_and_inline_children_share() {
    unsafe {
        let mut doc = doc_with("");
        let root = doc.root;
        let p = el(&mut doc, root, Tag::Text, "p");
        run(&mut doc, p, "aaaa ");
        bold(&mut doc, p, "bbbb");
        run(&mut doc, p, " cccc dddd");
        let n = nodes(&mut doc);
        assert_eq!(node(&n, "0")["lines"], 2, "{n}");
        assert_eq!(node(&n, "0/0")["lines"], 1, "{n}");
    }
}

/// The count of an inline box: the number of lines on which it has at least one fragment after line
/// breaking and clamping, read from its paragraph. Two fragments on one line count once.
#[test]
fn an_inline_box_counts_each_line_it_is_on_once() {
    unsafe {
        let mut doc = doc_with("");
        let root = doc.root;
        let p = el(&mut doc, root, Tag::Text, "p");
        run(&mut doc, p, "aaaaaa ");
        let b = bold(&mut doc, p, "bbb ");
        bold(&mut doc, b, "cc");
        run(&mut doc, b, " dddddd eeeeee");
        let n = nodes(&mut doc);
        for (path, lines) in [("0", 3), ("0/0", 3), ("0/0/0", 1)] {
            assert_eq!(node(&n, path)["lines"], lines, "{path} in {n}");
        }
    }
}

#[test]
fn a_box_a_clamp_leaves_on_no_line_has_no_count() {
    unsafe {
        let mut doc = doc_with(".clamp { -webkit-line-clamp: 2; overflow: hidden }");
        let root = doc.root;
        let p = el(&mut doc, root, Tag::Text, "p clamp");
        run(&mut doc, p, "aaaaaaaa bbbbbbbb ");
        bold(&mut doc, p, "cccc");
        let n = nodes(&mut doc);
        assert_eq!(node(&n, "0")["lines"], 2, "{n}");
        assert_eq!(node(&n, "0/0")["lines"], Value::Null, "{n}");
        assert_eq!(node(&n, "0/0")["noLine"], true, "{n}");
    }
}

/// An inline-block is one box on its paragraph's line and lays out lines of its own.
#[test]
fn an_inline_block_counts_its_own_lines() {
    const NONE: Value = Value::Null;
    // Text, an inline-block with a class, or an inline box.
    enum N {
        T(&'static str),
        U(&'static str, &'static [N]),
        B(&'static [N]),
    }
    use N::{B, T, U};
    unsafe fn add(doc: &mut Doc, parent: *mut Node, children: &[N]) {
        for c in children {
            match c {
                T(s) => run(doc, parent, s),
                U(class, inner) => {
                    let n = el(doc, parent, Tag::Text, &format!("u {class}"));
                    add(doc, n, inner);
                }
                B(inner) => {
                    let n = el(doc, parent, Tag::Text, "");
                    add(doc, n, inner);
                }
            }
        }
    }
    let cases: [(&str, &[N], &[(&str, Value)]); 8] = [
        ("p", &[T("aa "), U("", &[T("bb")])], &[("0", json!(1)), ("0/0", json!(1))]),
        ("p", &[T("aa "), U("", &[T("bb\ncc")])], &[("0", json!(1)), ("0/0", json!(2))]),
        (
            "p",
            &[T("aa "), U("", &[T("bb\ncc "), U("", &[T("dd\nee\nff")])])],
            &[("0", json!(1)), ("0/0", json!(2)), ("0/0/0", json!(3))],
        ),
        (
            "p",
            &[T("aa "), U("", &[U("", &[T("dd\nee")])])],
            &[("0", json!(1)), ("0/0", NONE), ("0/0/0", json!(2))],
        ),
        (
            "p",
            &[T("aa "), U("", &[T("bb "), B(&[T("cc\ndd")]), T("\nee")])],
            &[("0", json!(1)), ("0/0", json!(3)), ("0/0/0", json!(2))],
        ),
        (
            "p",
            &[T("aa "), U("", &[T("bb "), U("", &[T("cc "), B(&[T("dd\nee")])])])],
            &[("0", json!(1)), ("0/0", json!(1)), ("0/0/0", json!(2)), ("0/0/0/0", json!(2))],
        ),
        (
            "p",
            &[T("aa "), U("clip", &[T("bb\ncc\n"), B(&[T("dd")])])],
            &[("0", json!(1)), ("0/0", json!(2)), ("0/0/0", NONE)],
        ),
        (
            "p clamp",
            &[T("aa\n"), U("", &[T("bb\ncc "), B(&[T("dd")])])],
            &[("0", json!(1)), ("0/0", NONE), ("0/0/0", NONE)],
        ),
    ];
    for (i, (class, children, want)) in cases.into_iter().enumerate() {
        unsafe {
            let mut doc = doc_with(
                ".p { width: 200px; white-space: pre-line } .u { display: inline-block } \
                 .clip { height: 40px; overflow: hidden } .clamp { -webkit-line-clamp: 1; overflow: hidden }",
            );
            let root = doc.root;
            let p = el(&mut doc, root, Tag::Text, class);
            add(&mut doc, p, children);
            let n = nodes(&mut doc);
            for (path, lines) in want {
                assert_eq!(node(&n, path).get("lines"), Some(lines), "case {i}, {path} in {n}");
            }
        }
    }
}

/// `null` is written for a node without text of its own. A missing key would hide a lost count.
#[test]
fn a_node_without_text_of_its_own_says_null() {
    unsafe {
        let mut doc = doc_with("");
        let root = doc.root;
        el(&mut doc, root, Tag::View, "");
        let p = el(&mut doc, root, Tag::Text, "p");
        bold(&mut doc, p, "aa");
        bold(&mut doc, p, "bb");
        let n = nodes(&mut doc);
        for path in ["0", "1"] {
            let lines = node(&n, path).get("lines");
            assert_eq!(lines, Some(&Value::Null), "{path} in {n}");
        }
        assert!(node(&n, "0").get("noLine").is_none(), "{n}");
        assert_eq!(node(&n, "1/0")["lines"], 1, "{n}");
    }
}

#[test]
fn a_text_that_cannot_be_measured_names_the_reason_and_no_count() {
    unsafe {
        let mut doc = doc_with(".none { display: block }");
        doc.hooks_mut().measure_text = Some(measure_nothing);
        let root = doc.root;
        let t = el(&mut doc, root, Tag::Text, "none");
        doc.set_text(t, "aa");
        let n = nodes(&mut doc);
        assert_eq!(node(&n, "0")["linesError"], "no line height", "{n}");
        assert!(node(&n, "0").get("lines").is_none(), "{n}");
    }
}

/// A width of 0 is a width: a line for each word (#532).
#[test]
fn a_box_without_width_has_a_line_for_each_word() {
    unsafe {
        let mut doc = doc_with(".none { display: block; width: 0 }");
        let root = doc.root;
        let t = el(&mut doc, root, Tag::Text, "none");
        doc.set_text(t, "aa bb");
        let n = nodes(&mut doc);
        assert_eq!(node(&n, "0")["lines"], 2, "{n}");
        assert!(node(&n, "0").get("linesError").is_none(), "{n}");
    }
}

/// As a host's text measure does it: a word that is wider than the box is cut at its end, with at least a character
/// on each line. The core draws the lines of such a text itself and cuts no word.
unsafe extern "C" fn measure_cut(
    _: *mut c_void, utf8: *const u8, len: usize, _: f32, _: u16, _: u8, max_w: f32, out_w: *mut f32, out_h: *mut f32,
) {
    let text = std::str::from_utf8(std::slice::from_raw_parts(utf8, len)).unwrap();
    let room = if max_w.is_finite() { (max_w / 10.).max(1.) as usize } else { usize::MAX };
    let (mut lines, mut line, mut widest) = (1, 0, 0);
    for word in text.split(' ') {
        let mut left = word.chars().count();
        if line > 0 && line + 1 + left > room {
            (lines, line) = (lines + 1, 0);
        }
        line += usize::from(line > 0);
        while line + left > room {
            left -= room - line;
            widest = room;
            (lines, line) = (lines + 1, 0);
        }
        line += left;
        widest = widest.max(line);
    }
    (*out_w, *out_h) = (widest as f32 * 10., lines as f32 * 20.);
}

/// A word that is wider than its box sticks out whole, and the dump counts the lines that the core draws. A text in
/// a box is an item of its own there: its lines are not those of a host at the width of the box.
#[test]
fn a_word_wider_than_its_box_is_on_one_line() {
    let cases = [
        // (style of the box, text, lines)
        ("width: 0", "mina@acme.dev", 1),
        ("width: 60px", "mina@acme.dev", 1),
        ("width: 60px", "Acme Workspace", 2),
        ("width: 60px; padding: 0 10px", "Acme Workspace", 2),
        ("width: 100px", "aaaa bbbb cccc", 2),
        // A line counts when its middle is in a box that clips.
        ("width: 60px; height: 20px; overflow: hidden", "Acme Workspace", 1),
        ("width: 60px; height: 50px; padding-top: 30px; overflow: hidden", "Acme Workspace", 1),
        ("width: 60px; height: 20px", "Acme Workspace", 2),
    ];
    let mut wrong = Vec::new();
    for (style, text, want) in cases {
        for (class, direction) in [("own", ""), ("box", "column"), ("box", "row")] {
            unsafe {
                let mut doc = doc_with(&format!(
                    ".own, .box {{ box-sizing: border-box; font-size: 16px; line-height: 20px; {style} }}
                     .own {{ display: block }} .box {{ display: flex; flex-shrink: 0; flex-direction: {direction} }}"
                ));
                doc.hooks_mut().measure_text = Some(measure_cut);
                let root = doc.root;
                // Of a fixed width and height only the box, not the text itself. In a row the item is as wide as its
                // word, so its host draws it, and such a count does not see a clip that leaves some of its lines.
                if style.contains("height") && class == "own" || style.contains("hidden") && direction == "row" {
                    continue;
                }
                if class == "own" {
                    let own = el(&mut doc, root, Tag::Text, class);
                    doc.set_text(own, text);
                } else {
                    let parent = el(&mut doc, root, Tag::View, class);
                    run(&mut doc, parent, text);
                }
                let n = nodes(&mut doc);
                let got = &node(&n, "0")["lines"];
                if *got != want {
                    wrong.push(format!("{text:?} in {class} {direction} {{ {style} }}: {got}, not {want}"));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

#[test]
fn a_field_reports_what_it_shows_and_a_textarea_its_lines() {
    unsafe {
        let mut doc = doc_with(".f { box-sizing: border-box; width: 122px; height: 90px; padding: 0 10px; border: 1px solid }");
        let root = doc.root;
        let cases = [
            // (multiline, value, placeholder, shows, text, lines)
            (true, "aaaa bbbb cccc dddd", "p", "value", "aaaa bbbb cccc dddd", json!(2)),
            (true, "a\n\nb", "", "value", "a\n\nb", json!(3)),
            (true, "a\n", "", "value", "a\n", json!(2)),
            (true, "", "aaaaaaaa bbbbbbbb", "placeholder", "aaaaaaaa bbbbbbbb", json!(2)),
            (true, "", "", "none", "", Value::Null),
            (false, "aaaa bbbb cccc dddd", "", "value", "aaaa bbbb cccc dddd", json!(1)),
            (false, "", "", "none", "", Value::Null),
        ];
        for (multiline, value, placeholder, ..) in &cases {
            let f = el(&mut doc, root, Tag::TextInput, "f");
            if *multiline {
                doc.set_attr(f, "multiline", Some("true"));
            }
            doc.set_attr(f, "value", Some(value));
            doc.set_attr(f, "placeholder", Some(placeholder));
        }
        let n = nodes(&mut doc);
        for (i, (_, _, _, shows, text, lines)) in cases.iter().enumerate() {
            let got = node(&n, &i.to_string());
            assert_eq!(got["field"], json!({ "shows": shows, "text": text }), "{i}");
            assert_eq!(got.get("lines"), Some(lines), "{i}: {got}");
        }
    }
}

/// parity5 masks a native field, so the picture does not show a wrong color of its placeholder. The dump does.
#[test]
fn a_text_field_reports_the_color_of_its_placeholder() {
    unsafe {
        let mut doc = doc_with(".half::placeholder { color: #336699; opacity: 0.5; }");
        let root = doc.root;
        let plain = el(&mut doc, root, Tag::TextInput, "f");
        doc.set_attr(plain, "placeholder", Some("Name"));
        let half = el(&mut doc, root, Tag::TextInput, "half");
        doc.set_attr(half, "multiline", Some("true"));
        doc.set_attr(half, "value", Some("typed"));
        el(&mut doc, root, Tag::View, "f");
        let n = nodes(&mut doc);
        assert_eq!(node(&n, "0")["placeholderColor"], json!("#757575ff"));
        assert_eq!(node(&n, "1")["placeholderColor"], json!("#33669980"), "also while a value is shown");
        assert_eq!(node(&n, "2").get("placeholderColor"), None);
    }
}
