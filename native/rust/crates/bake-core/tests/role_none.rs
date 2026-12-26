//! A box with the role `none` that hears a press (`<Pressable accessible={false}>`). It is no element of its own,
//! so what is in it stays reachable, and a finger still presses it. Chromium 159.0.8154.6 for
//! `<bakenative-button role="none">Name<input aria-label="Display name"></bakenative-button>`: the text and the
//! field are in the tree, the box is not, and Tab goes to the field first. With an `aria-label` the box is a
//! `generic` with that name, and both are still in it.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;

use bake_core::a11y::{AppliedA11y, AxNodeSnapshot, AxRole, BAKE_A11Y_CLICKABLE, BAKE_A11Y_HIDDEN, compute_applied_a11y};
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

unsafe fn row(role: impl Into<Option<&'static str>>) -> Row {
    let mut doc = mock_doc();
    doc.load_stylesheet(".box { width: 200px; height: 100px } .field { width: 100px; height: 20px }");
    let root = doc.root;
    let pressable = doc.create_node(Tag::View);
    doc.set_class_list(pressable, "box");
    doc.set_handlers(pressable, HANDLER_PRESS);
    doc.set_attr(pressable, "role", role.into());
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
        // The control: a button is one element, named by what is in it. Chromium: `button "Name Display name"`.
        let r = row("button");
        assert!(is_clickable(r.pressable));
        assert_eq!(compute_applied_a11y(r.pressable).label, "Name Display name");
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

/// `<View onClick>` without a role: what it was before a role could take the stop away.
#[test]
fn a_box_with_a_press_and_no_role_is_a_named_stop() {
    unsafe {
        let mut r = row(None::<&str>);
        let a11y = compute_applied_a11y(r.pressable);
        assert_eq!(a11y.role, AxRole::Button as u8);
        assert_eq!(a11y.label, "Name Display name");
        assert!(is_clickable(r.pressable));
        assert!(is_focusable(r.pressable));
        assert_eq!(r.doc.focus_next(false), r.pressable);
        assert_eq!(press_focus_target(r.text, &r.doc.overlays), null_mut());
    }
}

/// `accessible` that changes at run time: a Pressable goes between the roles `button` and `none`, a View between
/// none written and `none`.
#[test]
fn a_role_that_changes_gives_what_a_new_box_with_it_gives() {
    /// The key of a node is its address.
    fn without_keys(node: &mut AxNodeSnapshot) {
        node.node_key = 0;
        node.children.iter_mut().for_each(without_keys);
    }
    /// What the host was told last, whether Tab stops there, and the tree.
    unsafe fn seen(r: &Row) -> (Option<AppliedA11y>, bool, AxNodeSnapshot) {
        let mut tree = r.doc.a11y_snapshot().expect("a tree");
        without_keys(&mut tree);
        ((*r.pressable).applied.a11y.clone(), is_focusable(r.pressable), tree)
    }
    unsafe {
        for (from, to) in [(Some("button"), "none"), (None, "none")] {
            let mut r = row(from);
            for role in [Some(to), from, Some(to)] {
                r.doc.set_attr(r.pressable, "role", role);
                r.doc.commit(320., 400.);
                assert_eq!(seen(&r), seen(&row(role)), "{from:?} to {role:?}");
            }
        }
    }
}

/// `<Text onPress>Wifi<Switch /></Text>`: the label hands its press to the switch. Chromium 159.0.8154.6 for
/// `<label>Wifi <input type=checkbox></label>`: `checkbox "Wifi"`.
#[test]
fn a_label_that_presses_its_control_keeps_its_words_and_has_no_action() {
    unsafe {
        let mut doc = mock_doc();
        let label = doc.create_node(Tag::Text);
        doc.set_handlers(label, HANDLER_PRESS);
        let words = doc.create_node(Tag::Text);
        doc.set_text(words, "Wifi");
        let switch = doc.create_node(Tag::Switch);
        doc.insert_node(label, words, null_mut());
        doc.insert_node(label, switch, null_mut());
        doc.insert_node(doc.root, label, null_mut());
        doc.commit(320., 400.);
        assert!(!is_clickable(label));
        assert_eq!(compute_applied_a11y(label).flags & BAKE_A11Y_HIDDEN, 0);
        assert_eq!(compute_applied_a11y(switch).label, "Wifi");
        let tree = format!("{:?}", doc.a11y_snapshot().expect("a tree"));
        assert!(tree.contains("role: Text, label: \"Wifi\""), "{tree}");
    }
}
