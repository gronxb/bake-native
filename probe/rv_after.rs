//! A `<Text>` whose only child is a string has its text on the element itself. What does the host get when it has `::after`?
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::baked::{encode_baked_from_doc, load_baked};
use bake_core::{node::Node, tags::Tag};
use bake_host::MockViewId;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};
unsafe fn has(d: &MockDoc) -> String {
    let mut out = vec![]; let mut stack = vec![d.root];
    while let Some(n) = stack.pop() {
        let n = &*n;
        if !n.view.is_null() && let Some(v) = d.host.views.get(&MockViewId(n.view as usize)) && let Some(t) = &v.text_runs {
            out.push(format!("{:?} {:?}", t.runs.iter().map(|r| r.text.as_str()).collect::<Vec<_>>(), v.frame.map(|f| (f.x, f.y, f.w, f.h))));
        }
        stack.extend(n.children.iter().rev());
    }
    out.join(" | ")
}
unsafe fn page(tag: Tag, own: bool, text: &str) -> (Box<MockDoc>, *mut Node) {
    let mut d = mock_doc();
    let (row, n) = (d.create_node(Tag::View), d.create_node(tag));
    d.set_class_list(row, "row"); d.set_class_list(n, "t");
    let mut at = n;
    if !own { at = d.create_node(Tag::Text); d.set_attr(at, "data-bake-text", Some("1")); d.insert_node(n, at, null_mut()); }
    d.set_text(at, text);
    d.insert_node(row, n, null_mut()); let root = d.root; d.insert_node(root, row, null_mut());
    (d, at)
}
#[test]
fn rv_after() { unsafe {
    for (what, rule) in [("a sign after it", ".t::after { content: \"!\" }"), ("a sign before it", ".t::before { content: \"-\" }"), ("an empty line under it", ".t::after { content: \"\"; position: absolute; left: 0; bottom: 0; width: 100%; height: 2px }"), ("no pseudo-element", "")] {
        let css = format!(".row {{ flex-direction: row }} {rule}");
        for (form, tag, own) in [("Text, its own text", Tag::Text, true), ("Text, a text in it", Tag::Text, false), ("View, a text in it", Tag::View, false)] {
            let (mut d, at) = page(tag, own, "word");
            d.set_stylesheet("app.css", &css); d.commit(320., 480.);
            let first = has(&d); d.set_text(at, "other"); d.commit(320., 480.);
            let later = has(&d);
            let (source, _) = page(tag, own, "word");
            let bytes = encode_baked_from_doc(&source, &css, 0, 0, 320., 480.);
            let mut b = mock_doc(); load_baked(&mut b, &bytes, None).unwrap(); b.commit(320., 480.);
            println!("AFTER {what} | {form} | first {first} | changed {later} | restored {}", has(&b));
        }
    }
} }
#[test]
fn rv_names() { unsafe {
    for role in ["", "heading", "button", "paragraph"] { for (form, tag, own) in [("Text own", Tag::Text, true), ("Text child", Tag::Text, false), ("View own", Tag::View, true), ("View child", Tag::View, false)] { for rule in ["", ".t::after { content: \"!\" }", ".t::before { content: \"-\" }"] {
        let (mut d, at) = page(tag, own, "word");
        let n = (&(*(&(*d.root).children)[0]).children)[0];
        if !role.is_empty() { d.set_attr(n, "role", Some(role)); }
        d.set_stylesheet("app.css", &format!(".t {{ width: 200px; height: 30px }} {rule}")); d.commit(320., 480.);
        let first = d.a11y_json(); let drawn = has(&d); d.set_text(at, "other"); d.commit(320., 480.);
        println!("NAME role={role:?} | {rule} | {form} | {drawn} then {} | {first}", has(&d));
    } } }
} }
