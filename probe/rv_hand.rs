//! Cases by hand of the reviewer.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, tags::Tag};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};
unsafe fn add(d: &mut MockDoc, parent: *mut Node, class: &str, text: &str) -> *mut Node {
    let n = d.create_node(Tag::Text); d.set_class_list(n, class); if class.is_empty() { d.set_attr(n, "data-bake-text", Some("")); }
    if !text.is_empty() { d.set_text(n, text); } d.insert_node(parent, n, null_mut()); n
}
/// A part goes out of an inline-block to its text, and the inline-block goes. The app keeps both handles, so nothing is freed.
/// Then someone reads the layout before the commit.
unsafe fn page() -> (Box<MockDoc>, [*mut Node; 4]) {
    let mut d = mock_doc(); d.set_stylesheet("a", ".t { display: block } .b { display: inline-block }");
    let root = d.root; let t = add(&mut d, root, "t", ""); add(&mut d, t, "", "one "); let b = add(&mut d, t, "b", ""); add(&mut d, b, "", "two "); let p = add(&mut d, b, "p", ""); let w = add(&mut d, p, "", "three");
    d.commit(320., 480.); (d, [t, b, p, w])
}
#[test]
fn dump_before_the_commit() { unsafe { let (mut d, [t, b, p, _]) = page(); d.insert_node(t, p, null_mut()); d.remove_node(t, b); println!("DUMP {}", d.layout_dump_json().len()); } }
#[test]
fn lines_before_the_commit() { unsafe { let (mut d, [t, b, p, w]) = page(); d.insert_node(t, p, null_mut()); d.remove_node(t, b); println!("LINES {:?} {:?}", d.text_lines(p), d.text_lines(w)); } }
#[test]
fn offsets_before_the_commit() { unsafe { let (mut d, [t, b, p, w]) = page(); d.insert_node(t, p, null_mut()); d.remove_node(t, b); for n in [p, w, t] { let o = d.offset_box(n).offset; println!("OFFSET {} {} {} {}", o.x, o.y, o.w, o.h); } } }
#[test]
fn a_dump_after_the_commit() { unsafe { let (mut d, [t, b, p, _]) = page(); d.insert_node(t, p, null_mut()); d.remove_node(t, b); d.commit(320., 480.); println!("DUMP {}", d.layout_dump_json().len()); } }
