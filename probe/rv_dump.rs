#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, tags::Tag};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};
unsafe fn add(d: &mut MockDoc, p: *mut Node, t: Tag, c: &str, x: &str) -> *mut Node { let n = d.create_node(t); d.set_class_list(n, c); if c.is_empty() { d.set_attr(n, "data-bake-text", Some("")); } if !x.is_empty() { d.set_text(n, x); } d.insert_node(p, n, null_mut()); n }
#[test]
fn rv_dump() { unsafe { for run in [true, false] { for kind in [Tag::View, Tag::Text] {
    let mut d = mock_doc();
    d.set_stylesheet("b", ".v { display: flex; flex-direction: row } .t { display: flex } .box { container-type: inline-size; flex: 1 } @container (min-width: 100px) { .plain { color: blue } }");
    let root = d.root; let row = add(&mut d, root, kind, if kind == Tag::View { "v" } else { "t" }, "");
    if run { let w = add(&mut d, row, Tag::Text, "w", ""); add(&mut d, w, Tag::Text, "", "some words 7 beside"); } else { add(&mut d, row, Tag::Text, "w", "some words 7 beside"); }
    let b = add(&mut d, row, kind, "box", "");
    if run { let p = add(&mut d, b, Tag::Text, "plain", ""); add(&mut d, p, Tag::Text, "", "other parts"); } else { add(&mut d, b, Tag::Text, "plain", "other parts"); }
    d.commit(320., 480.);
    println!("DUMP run {run} {kind:?}"); for c in &d.host.calls { let c = format!("{c:?}"); if c.starts_with("MeasureText") { println!("  {}", &c[..c.len().min(200)]); } }
} } } }
