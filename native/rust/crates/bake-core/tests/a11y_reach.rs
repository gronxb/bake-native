//! What assistive technology reaches while layers are open. The rule is the one for the focus
//! (`overlay_focus.rs`): the top layer that traps it, and every layer above that one. The page and
//! the layers below are not in the tree.
mod support;
use bake_core::{a11y::AxNodeSnapshot, node::Node, tags::Tag};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const MODAL: bool = false;
const OVERLAY: bool = true;

unsafe fn button(doc: &mut MockDoc, parent: *mut Node, name: &str) -> *mut Node {
    unsafe {
        let node = doc.create_node(Tag::View);
        doc.set_attr(node, "role", Some("button"));
        doc.set_attr(node, "tabindex", Some("0"));
        doc.set_attr(node, "aria-label", Some(name));
        doc.insert_node(parent, node, null_mut());
        node
    }
}

/// A page with the button "page".
unsafe fn page() -> Box<MockDoc> {
    unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        button(&mut doc, root, "page");
        doc.commit(320., 400.);
        doc
    }
}

/// Opens a layer in `parent` with one button `name`.
unsafe fn open(doc: &mut MockDoc, parent: *mut Node, name: &str, pass: bool, level: &str) -> *mut Node {
    unsafe {
        let layer = doc.create_node(Tag::Modal);
        doc.set_attr(layer, "data-bake-level", Some(level));
        if pass {
            doc.set_attr(layer, "data-bake-pass", Some("true"));
        } else {
            doc.set_attr(layer, "aria-modal", Some("true"));
        }
        doc.insert_node(parent, layer, null_mut());
        button(doc, layer, name);
        doc.show_modal(layer);
        doc.commit(320., 400.);
        layer
    }
}

/// The buttons in the tree.
unsafe fn tree(doc: &MockDoc) -> Vec<String> {
    fn walk(n: &AxNodeSnapshot, out: &mut Vec<String>) {
        if !n.label.is_empty() {
            out.push(n.label.clone());
        }
        n.children.iter().for_each(|c| walk(c, out));
    }
    let mut out = Vec::new();
    walk(&unsafe { doc.a11y_snapshot() }.expect("a tree"), &mut out);
    out
}

/// The buttons that Tab goes through. They are the same as in the tree, in some order.
unsafe fn tabbed(doc: &mut MockDoc) -> Vec<String> {
    let mut out = Vec::new();
    for _ in 0..8 {
        let node = unsafe { doc.focus_next(false) };
        let name = unsafe { (*node).a11y.label.as_deref().unwrap_or("").to_owned() };
        if out.contains(&name) {
            break;
        }
        out.push(name);
    }
    out
}

/// Checks the tree, and that Tab reaches the same controls.
unsafe fn check(doc: &mut MockDoc, expected: &[&str]) {
    unsafe {
        assert_eq!(tree(doc), expected);
        let mut tabbed = tabbed(doc);
        let mut expected = expected.to_vec();
        tabbed.sort();
        expected.sort();
        assert_eq!(tabbed, expected, "Tab and the tree differ");
    }
}

#[test]
fn a_modal_hides_the_page_until_it_closes() {
    unsafe {
        let mut doc = page();
        check(&mut doc, &["page"]);
        let root = doc.root;
        let modal = open(&mut doc, root, "modal", MODAL, "1");
        check(&mut doc, &["modal"]);
        doc.hide_overlay(modal);
        doc.remove_node(root, modal);
        doc.commit(320., 400.);
        check(&mut doc, &["page"]);
    }
}

#[test]
fn an_overlay_alone_hides_nothing() {
    unsafe {
        let mut doc = page();
        let root = doc.root;
        open(&mut doc, root, "overlay", OVERLAY, "1");
        check(&mut doc, &["page", "overlay"]);
    }
}

#[test]
fn an_overlay_below_the_modal_is_hidden_and_one_above_stays() {
    unsafe {
        let mut doc = page();
        let root = doc.root;
        open(&mut doc, root, "below", OVERLAY, "1");
        let modal = open(&mut doc, root, "modal", MODAL, "2");
        open(&mut doc, root, "above", OVERLAY, "3");
        check(&mut doc, &["modal", "above"]);
        doc.hide_overlay(modal);
        doc.remove_node(root, modal);
        doc.commit(320., 400.);
        check(&mut doc, &["page", "below", "above"]);
    }
}

#[test]
fn of_two_modals_only_the_top_one_is_in_the_tree() {
    unsafe {
        for nested in [false, true] {
            let mut doc = page();
            let root = doc.root;
            let first = open(&mut doc, root, "first", MODAL, "1");
            let parent = if nested { first } else { root };
            let second = open(&mut doc, parent, "second", MODAL, "2");
            check(&mut doc, &["second"]);
            doc.hide_overlay(second);
            doc.remove_node(parent, second);
            doc.commit(320., 400.);
            check(&mut doc, &["first"]);
        }
    }
}

#[test]
fn an_overlay_inside_a_modal_counts_for_its_own_level() {
    unsafe {
        for (level, expected) in [("1", &["modal"][..]), ("3", &["modal", "overlay"][..])] {
            let mut doc = page();
            let root = doc.root;
            let modal = open(&mut doc, root, "modal", MODAL, "2");
            open(&mut doc, modal, "overlay", OVERLAY, level);
            check(&mut doc, expected);
        }
    }
}

#[test]
fn a_layer_in_a_hidden_part_of_the_page_stays_hidden() {
    unsafe {
        let mut doc = page();
        let root = doc.root;
        let part = doc.create_node(Tag::View);
        doc.set_attr(part, "aria-hidden", Some("true"));
        doc.insert_node(root, part, null_mut());
        open(&mut doc, part, "modal", MODAL, "1");
        assert!(tree(&doc).is_empty(), "the page is behind the modal, and the modal is hidden");
    }
}
