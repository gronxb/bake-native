//! `hidden` as in HTML: `[hidden] { display: none }` of the browser's sheet. The element takes no room, no
//! screen reader and no Tab reaches it, it comes and goes with the attribute, and a baked frame keeps it.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::a11y::AxNodeSnapshot;
use bake_core::baked::{encode_baked_from_doc, load_baked};
use bake_core::{node::Node, tags::Tag};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const CSS: &str = ".button { width: 40px; height: 20px } .shown { display: flex }";

unsafe fn button(doc: &mut MockDoc, name: &str) -> *mut Node {
    let node = doc.create_node(Tag::View);
    doc.set_class_list(node, "button");
    doc.set_attr(node, "role", Some("button"));
    doc.set_attr(node, "tabindex", Some("0"));
    doc.set_attr(node, "aria-label", Some(name));
    let root = doc.root;
    doc.insert_node(root, node, null_mut());
    node
}

/// Three buttons in a column: "first", "second" and "third".
unsafe fn page() -> (Box<MockDoc>, [*mut Node; 3]) {
    let mut doc = mock_doc();
    doc.load_stylesheet(CSS);
    let nodes = ["first", "second", "third"].map(|name| button(&mut doc, name));
    (doc, nodes)
}

/// The names in the tree of a screen reader.
unsafe fn names(doc: &MockDoc) -> Vec<String> {
    fn walk(n: &AxNodeSnapshot, out: &mut Vec<String>) {
        if !n.label.is_empty() {
            out.push(n.label.clone());
        }
        n.children.iter().for_each(|c| walk(c, out));
    }
    let mut out = Vec::new();
    walk(&doc.a11y_snapshot().expect("a tree"), &mut out);
    out
}

/// The names that Tab goes through, once around.
unsafe fn tabbed(doc: &mut MockDoc) -> Vec<String> {
    let mut out = Vec::new();
    for _ in 0..8 {
        let node = doc.focus_next(false);
        let name = (*node).a11y.label.as_deref().unwrap_or("").to_owned();
        if out.contains(&name) {
            break;
        }
        out.push(name);
    }
    doc.focus_node(null_mut(), false);
    out
}

unsafe fn y(node: *mut Node) -> f32 {
    (*node).applied.frame.expect("a frame").y
}

#[test]
fn a_hidden_view_takes_no_room_and_is_not_reached_and_it_toggles() {
    unsafe {
        let (mut doc, [first, second, third]) = page();
        for (value, shown) in [(None, true), (Some("true"), false), (None, true), (Some(""), false), (None, true)] {
            doc.set_attr(second, "hidden", value);
            doc.commit(320., 400.);
            assert_eq!(y(third) - y(first), if shown { 40. } else { 20. }, "{value:?}");
            let expected: &[&str] = if shown { &["first", "second", "third"] } else { &["first", "third"] };
            assert_eq!(names(&doc), expected, "the tree, {value:?}");
            assert_eq!(tabbed(&mut doc), expected, "Tab, {value:?}");
        }
    }
}

#[test]
fn hiding_the_focused_view_takes_the_focus_away() {
    unsafe {
        let (mut doc, [_, second, _]) = page();
        doc.commit(320., 400.);
        doc.focus_node(second, false);
        doc.commit(320., 400.);
        assert_eq!(doc.input.focused, second);
        doc.set_attr(second, "hidden", Some("true"));
        doc.commit(320., 400.);
        assert!(doc.input.focused.is_null());
    }
}

#[test]
fn a_display_of_the_app_wins_over_hidden() {
    unsafe {
        let (mut doc, [first, second, third]) = page();
        doc.set_attr(second, "hidden", Some("true"));
        doc.set_class_list(second, "button shown");
        doc.commit(320., 400.);
        assert_eq!(y(third) - y(first), 40.);
    }
}

#[test]
fn a_baked_frame_keeps_hidden_and_the_view_comes_after_it() {
    unsafe {
        let (mut source, [_, second, _]) = page();
        source.set_attr(second, "hidden", Some("true"));
        source.commit(320., 400.);
        let bytes = encode_baked_from_doc(&source, CSS, 0, 0, 320., 400.);
        let mut doc = mock_doc();
        load_baked(&mut doc, &bytes, None).expect("load_baked");
        doc.commit(320., 400.);
        let [first, second, third] = <[*mut Node; 3]>::try_from((*doc.root).children.to_vec()).expect("three buttons");
        assert_eq!(names(&doc), ["first", "third"]);
        assert_eq!(y(third) - y(first), 20.);
        doc.set_attr(second, "hidden", None);
        doc.commit(320., 400.);
        assert_eq!(names(&doc), ["first", "second", "third"]);
        assert_eq!(y(third) - y(first), 40.);
    }
}

#[test]
fn a_hidden_text_in_a_text_is_not_part_of_the_line() {
    unsafe {
        let mut doc = mock_doc();
        let line = doc.create_node(Tag::Text);
        let [one, two] = ["one", " two"].map(|text| {
            let node = doc.create_node(Tag::Text);
            doc.set_text(node, text);
            doc.insert_node(line, node, null_mut());
            node
        });
        let root = doc.root;
        doc.insert_node(root, line, null_mut());
        for (hidden, expected) in [(None, "one two"), (Some("true"), "one"), (None, "one two")] {
            doc.set_attr(two, "hidden", hidden);
            doc.commit(320., 400.);
            assert_eq!(names(&doc).concat(), expected, "{hidden:?}");
        }
        assert!(!(*one).removed);
    }
}
