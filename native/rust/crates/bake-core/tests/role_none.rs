//! A box with the role `none` that hears a press (`<Pressable accessible={false}>`). It is no element of its own,
//! so what is in it stays reachable, and a finger still presses it. Chromium 159.0.8154.6 for
//! `<bakenative-button role="none">Name<input aria-label="Display name"></bakenative-button>`: the text and the
//! field are in the tree, the box is not, and Tab goes to the field first. With an `aria-label` the box is a
//! `generic` with that name, and both are still in it.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;

use bake_core::a11y::{AxNodeSnapshot, AxRole, BAKE_A11Y_CLICKABLE, compute_applied_a11y};
use bake_core::events::is_focusable;
use bake_core::focus_visible::press_focus_target;
use bake_core::{node::Node, style_keys::HANDLER_PRESS, tags::Tag};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

/// `<Pressable role={role}><Text>Name</Text><TextInput aria-label="Display name" /></Pressable>`
struct Row {
    doc: Box<MockDoc>,
    pressable: *mut Node,
    text: *mut Node,
    field: *mut Node,
}

unsafe fn row(role: &str) -> Row {
    let mut doc = mock_doc();
    doc.load_stylesheet(".box { width: 200px; height: 100px } .field { width: 100px; height: 20px }");
    let root = doc.root;
    let pressable = doc.create_node(Tag::View);
    doc.set_class_list(pressable, "box");
    doc.set_handlers(pressable, HANDLER_PRESS);
    doc.set_attr(pressable, "role", Some(role));
    doc.set_attr(pressable, "data-testid", Some("name-row"));
    let text = doc.create_node(Tag::Text);
    doc.set_text(text, "Name");
    let field = doc.create_node(Tag::TextInput);
    doc.set_class_list(field, "field");
    doc.set_attr(field, "aria-label", Some("Display name"));
    doc.insert_node(pressable, text, null_mut());
    doc.insert_node(pressable, field, null_mut());
    doc.insert_node(root, pressable, null_mut());
    doc.commit(320., 400.);
    Row { doc, pressable, text, field }
}

unsafe fn is_clickable(node: *mut Node) -> bool {
    compute_applied_a11y(node).flags & BAKE_A11Y_CLICKABLE != 0
}

#[test]
fn a_box_with_the_role_none_has_no_name_and_no_action_of_its_own() {
    unsafe {
        for role in ["none", "presentation"] {
            let r = row(role);
            let a11y = compute_applied_a11y(r.pressable);
            assert_eq!(a11y.role, AxRole::Generic as u8, "{role}");
            assert_eq!(a11y.label, "", "{role}");
            assert!(!is_clickable(r.pressable), "{role}");
        }
        // The control: a button is one element, named by what is in it.
        let r = row("button");
        assert!(is_clickable(r.pressable));
        assert_eq!(compute_applied_a11y(r.pressable).label, "Name");
    }
}

#[test]
fn a_box_with_the_role_none_keeps_the_label_the_app_wrote() {
    unsafe {
        let mut r = row("none");
        r.doc.set_attr(r.pressable, "aria-label", Some("Box"));
        r.doc.commit(320., 400.);
        assert_eq!(compute_applied_a11y(r.pressable).label, "Box");
        assert!(!is_clickable(r.pressable));
    }
}

#[test]
fn the_field_in_a_box_with_the_role_none_is_in_the_tree() {
    fn walk(node: &AxNodeSnapshot, out: &mut Vec<(AxRole, String)>) {
        if !node.label.is_empty() {
            out.push((node.role, node.label.clone()));
        }
        node.children.iter().for_each(|child| walk(child, out));
    }
    unsafe {
        let r = row("none");
        let mut named = Vec::new();
        walk(&r.doc.a11y_snapshot().expect("a tree"), &mut named);
        let names: Vec<&str> = named.iter().map(|(_, name)| name.as_str()).collect();
        assert_eq!(names, ["Name", "Display name"]);
        assert_eq!(named[1].0, AxRole::TextField);
    }
}

#[test]
fn tab_goes_past_a_box_with_the_role_none() {
    unsafe {
        let mut r = row("none");
        assert!(!is_focusable(r.pressable));
        assert_eq!(r.doc.focus_next(false), r.field);
        // The app can ask for the stop, as with `tabindex` on a `<div>`.
        r.doc.set_attr(r.pressable, "tabindex", Some("0"));
        assert!(is_focusable(r.pressable));
        // The control.
        assert!(is_focusable(row("button").pressable));
    }
}

#[test]
fn a_finger_still_presses_a_box_with_the_role_none_and_moves_no_focus() {
    unsafe {
        for role in ["none", "button"] {
            let r = row(role);
            let frame = r.doc.node_rect(r.pressable);
            assert_eq!(r.doc.hit_test(frame.x + 150., frame.y + 90.), r.pressable, "{role}");
            assert_ne!((*r.pressable).handlers & HANDLER_PRESS, 0, "{role}");
            assert_eq!(press_focus_target(r.text, &r.doc.overlays), null_mut(), "{role}");
        }
    }
}
