//! Does a name follow the generated text of the element it comes from?
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, style_keys::HANDLER_PRESS, tags::Tag};
use std::ptr::null_mut;
use support::mock_doc;
#[test]
fn rv_pseudo() { unsafe {
    for how in ["labelledby", "for", "button around it", "heading itself"] {
        let mut d = mock_doc();
        d.set_stylesheet("a", ".more::after { content: '!' } .most::after { content: '?' }");
        let root = d.root;
        let (t, text) = (d.create_node(Tag::Text), d.create_node(Tag::Text));
        d.set_attr(text, "data-bake-text", Some("1")); d.set_text(text, "old"); d.insert_node(t, text, null_mut()); d.set_attr(t, "id", Some("t"));
        let mut x: *mut Node = d.create_node(if how == "for" { Tag::TextInput } else { Tag::View });
        match how {
            "labelledby" => { d.set_attr(x, "role", Some("group")); d.set_attr(x, "aria-labelledby", Some("t")); d.insert_node(root, t, null_mut()); }
            "for" => { d.set_attr(x, "id", Some("x")); d.set_attr(t, "for", Some("x")); d.insert_node(root, t, null_mut()); }
            "button around it" => { d.set_attr(x, "role", Some("button")); d.set_handlers(x, HANDLER_PRESS); d.insert_node(x, t, null_mut()); }
            _ => { d.set_attr(t, "role", Some("heading")); x = t; }
        }
        d.insert_node(root, x, null_mut());
        d.commit(320., 480.);
        let mut line = format!("PSEUDO {how}:");
        for class in ["", "more", "most", ""] {
            d.set_class_list(t, class); d.commit(320., 480.);
            let has = (*x).applied.a11y.as_ref().unwrap().label.clone();
            line += &format!(" class `{class}` sent `{has}` new page `{}` |", bake_core::a11y::compute_applied_a11y(x).label);
        }
        println!("{line}");
    }
} }
