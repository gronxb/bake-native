//! A question of Audit, not for `main`: does a later change of `user-select` reach a text two levels below?
//!
//! Chromium 159.0.8154.6: `none`, `text` and `all` on the outer element, by class or inline, are what the text
//! computes to, also after a change, and `auto` again after the removal.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;

use bake_core::node::Node;
use bake_core::style_keys::{StyleKey, UNIT_POINT, UNIT_UNSET};
use bake_core::tags::Tag;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

/// `[outer, text]`, with one element between them, after the first commit without a value.
unsafe fn page(doc: &mut MockDoc) -> [*mut Node; 2] {
    let mut parent = doc.root;
    let [outer, _, text] = [Tag::View, Tag::View, Tag::Text].map(|tag| {
        let node = doc.create_node(tag);
        doc.insert_node(parent, node, null_mut());
        parent = node;
        node
    });
    doc.set_text(text, "Type");
    doc.commit(400., 800.);
    [outer, text]
}

/// The numbers are any three that differ: no host reads the field, so nothing names them.
unsafe fn typed(doc: &mut MockDoc) -> Vec<u8> {
    let [outer, text] = page(doc);
    let mut seen = vec![(*text).computed.inherited.user_select];
    for value in [Some(2.), Some(1.), None, Some(2.), None] {
        match value {
            Some(value) => doc.set_style(outer, StyleKey::UserSelect, value, UNIT_POINT),
            None => doc.set_style(outer, StyleKey::UserSelect, 0., UNIT_UNSET),
        }
        doc.commit(400., 800.);
        seen.push((*text).computed.inherited.user_select);
    }
    seen
}

#[test]
fn a_typed_value_reaches_the_text_on_a_page_without_a_stylesheet() {
    unsafe {
        assert_eq!(typed(&mut mock_doc()), [0, 2, 1, 0, 2, 0]);
    }
}

#[test]
fn a_typed_value_reaches_the_text_on_a_page_with_a_stylesheet() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(".other { width: 24px }");
        assert_eq!(typed(&mut doc), [0, 2, 1, 0, 2, 0]);
    }
}

#[test]
fn a_value_from_a_class_reaches_the_text() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(".none { user-select: none } .all { user-select: all }");
        let [outer, text] = page(&mut doc);
        let mut seen = Vec::new();
        for class in ["none", "all", "", "none", ""] {
            doc.set_class_list(outer, class);
            doc.commit(400., 800.);
            seen.push((*text).css_computed.as_deref().expect("a style").c1.user_select.as_str());
        }
        assert_eq!(seen, ["none", "all", "auto", "none", "auto"]);
    }
}
