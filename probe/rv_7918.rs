//! Seed 7918 made small: what the host has after each commit, on the live page and on a page built new. Prints only.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, tags::Tag};
use bake_host::{HostCall, MockViewId};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};
const CSS: &str = ".c7 { container-type: inline-size } @container (min-width: 150px) { .c5 { font-style: italic; position: absolute; } } .c7 { position: absolute; } .c2 { container-type: inline-size } @container (min-width: 150px) { .c4 { display: flex; } }";
unsafe fn add(d: &mut MockDoc, parent: *mut Node, tag: Tag, class: &str, text: &str) -> *mut Node {
    let n = d.create_node(tag);
    d.set_class_list(n, class);
    if class.is_empty() { d.set_attr(n, "data-bake-text", Some("")); }
    if !text.is_empty() { d.set_text(n, text); }
    d.insert_node(parent, n, null_mut());
    n
}
unsafe fn page(h: f32) -> Box<MockDoc> {
    let mut d = mock_doc();
    d.styled_measure = Some(|_, _, text, size, _, _, _, width, _, _| { let w = text.chars().count() as f32 * size / 2.; Some((w.min(width), (w / width.max(size)).ceil().max(1.) * size * 1.25)) });
    d.set_stylesheet("a", CSS);
    let root = d.root;
    let p = add(&mut d, root, Tag::View, "page", "");
    let a = add(&mut d, p, Tag::Text, "p c7", "");
    let b = add(&mut d, a, Tag::Text, "i c6 c7", "");
    add(&mut d, b, Tag::Text, "", "two\nlines\n");
    let c = add(&mut d, b, Tag::Text, "i c1 c5", "");
    add(&mut d, c, Tag::Text, "", " ends ");
    let e = add(&mut d, a, Tag::Text, "i c5 c2 c4", "");
    add(&mut d, e, Tag::Text, "", "last");
    d.commit(320., h);
    d
}
unsafe fn walk(d: &MockDoc, n: *mut Node, path: String, out: &mut Vec<String>) {
    let x = &*n;
    if !x.is_root && (!x.view_attached || x.view.is_null()) { return; }
    if x.kind == Tag::Text && let Some(v) = d.host.views.get(&MockViewId(x.view as usize)) && let Some(r) = &v.text_runs {
        out.push(format!("{path} {:?} italic {:?} frame {:?}", r.runs.iter().map(|r| r.text.as_str()).collect::<Vec<_>>(), r.runs.iter().map(|r| r.italic).collect::<Vec<_>>(), v.frame.map(|f| (f.x, f.y, f.w, f.h))));
    }
    for (i, &c) in x.children.iter().enumerate() { walk(d, c, format!("{path}/{i}"), out); }
}
unsafe fn show(d: &MockDoc) -> String { let mut o = vec![]; walk(d, d.root, String::new(), &mut o); o.join(" ; ") }
#[test]
fn rv_7918() { unsafe {
    let mut d = page(480.);
    println!("C7918 first | {}", show(&d));
    for i in 1..9 {
        d.host.calls.clear();
        let h = if i % 2 == 0 { 480. } else { 491. };
        d.commit(320., h);
        let sent = d.host.calls.iter().filter(|c| matches!(c, HostCall::SetText { .. })).count();
        println!("C7918 commit {i} height {h} sent {sent} same as new {} | {}", show(&d) == show(&page(h)), show(&d));
    }
    println!("C7918 new at 491 | {}", show(&page(491.)));
} }
