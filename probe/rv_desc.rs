//! Review probe: the description of a field with an error. Not for merging.
#![allow(unsafe_op_in_unsafe_fn, dangerous_implicit_autorefs)]
mod support;
use bake_core::{a11y::AxNodeSnapshot, node::Node, tags::Tag};
use std::ptr::null_mut;
use support::mock_doc;
fn find(t: &AxNodeSnapshot, key: u64) -> Option<&AxNodeSnapshot> { if t.node_key == key { return Some(t); } t.children.iter().find_map(|c| find(c, key)) }
#[test]
fn rv_desc() { for (by, error, invalid, hide) in [("e", "e", true, ""), ("box", "in", true, ""), ("h", "e", true, ""), ("in", "box", true, ""), ("h e", "e", true, ""), ("e", "e h", true, ""), ("", "e", true, ""), ("e", "e", false, ""), ("e", "e", true, "e"), ("box", "in", true, "in"), ("box", "in", true, "box"), ("gone", "e", true, "")] { unsafe {
    let mut d = mock_doc(); d.load_stylesheet(".gn{display:none}"); let root = d.root; let mut made: Vec<(&str, *mut Node)> = vec![];
    for (id, words, parent) in [("h", "help", ""), ("e", "bad", ""), ("box", "", ""), ("", "out ", "box"), ("in", "inner", "box")] { let n = d.create_node(Tag::Text); if !id.is_empty() { d.set_attr(n, "id", Some(id)); } if !words.is_empty() { d.set_text(n, words); } if id == hide && !hide.is_empty() { d.set_class_list(n, "gn"); } let p = made.iter().find(|m| m.0 == parent && !parent.is_empty()).map_or(root, |m| m.1); d.insert_node(p, n, null_mut()); made.push((id, n)); }
    let f = d.create_node(Tag::TextInput); d.set_attr(f, "aria-label", Some("F")); if !by.is_empty() { d.set_attr(f, "aria-describedby", Some(by)); } d.set_attr(f, "aria-errormessage", Some(error)); if invalid { d.set_attr(f, "aria-invalid", Some("true")); } d.insert_node(root, f, null_mut()); d.commit(320., 480.);
    let t = d.a11y_snapshot().unwrap(); let hint = find(&t, f as usize as u64 & 0x0000_FFFF_FFFF_FFFF).or_else(|| find(&t, f as u64)).map(|s| s.hint.clone());
    println!("DESC describedby={by:?} errormessage={error:?} invalid={invalid} hidden={hide:?}: {hint:?}, host error {:?}", (*f).applied.a11y.as_ref().unwrap().error); } } }
