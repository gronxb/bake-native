//! Review probe: page 7010021 with other values. Not for merging.
#![allow(unsafe_op_in_unsafe_fn, dangerous_implicit_autorefs)]
mod support;
use bake_core::{style_keys::HANDLER_PRESS, tags::Tag};
use std::ptr::null_mut;
use support::mock_doc;
#[test]
fn rv_field() { for role in ["group", "button", "heading", ""] { for pseudo in ["after", "before", ""] { for value in [Some("w"), Some("v"), None] { for label in [None, Some("L")] { for own in ["w", "x"] { unsafe {
    let mut d = mock_doc(); d.load_stylesheet(match pseudo { "after" => ".s::after{content:'!'}", "before" => ".s::before{content:'B'}", _ => ".none{}" }); let root = d.root;
    let c = d.create_node(Tag::TextInput); d.set_attr(c, "id", Some("c")); if value.is_some() { d.set_attr(c, "value", value); } if label.is_some() { d.set_attr(c, "aria-label", label); } d.insert_node(root, c, null_mut());
    let t = d.create_node(Tag::Text); d.set_class_list(t, "s"); d.set_text(t, own); if !role.is_empty() { d.set_attr(t, "role", Some(role)); } d.set_attr(t, "aria-labelledby", Some("c")); d.set_handlers(t, HANDLER_PRESS); d.insert_node(root, t, null_mut()); d.commit(320., 480.);
    let j = |o: Option<&str>| o.map_or("null".to_owned(), |s| format!("{s:?}"));
    println!("FIELD {{\"role\":{role:?},\"pseudo\":{pseudo:?},\"value\":{},\"label\":{},\"own\":{own:?}}} {:?}", j(value), j(label), (*t).applied.a11y.as_ref().unwrap().label); } } } } } } }
