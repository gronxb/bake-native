//! Does a name by `aria-labelledby` follow the text it points at? No pseudo-element is here.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::tags::Tag;
use std::ptr::null_mut;
use bake_host::MockViewId;
use support::{MockDoc, mock_doc};
#[test]
fn rv_name() { unsafe {
    for in_child in [false, true] {
        let mut d = mock_doc();
        let root = d.root;
        let (label, named) = (d.create_node(Tag::Text), d.create_node(Tag::View));
        d.set_attr(label, "id", Some("label"));
        let text = if in_child { let t = d.create_node(Tag::Text); d.set_attr(t, "data-bake-text", Some("1")); d.insert_node(label, t, null_mut()); t } else { label };
        d.set_text(text, "old");
        d.set_attr(named, "role", Some("group")); d.set_attr(named, "aria-labelledby", Some("label"));
        d.insert_node(root, label, null_mut()); d.insert_node(root, named, null_mut());
        d.commit(320., 480.);
        let name = |d: &MockDoc| -> String { d.host.views[&MockViewId((*named).view as usize)].a11y.as_ref().unwrap().label.clone() };
        let first = name(&d);
        d.set_text(text, "new"); d.commit(320., 480.);
        println!("NAME text in a child {in_child}: first `{first}`, after the change `{}`", name(&d));
    }
} }
