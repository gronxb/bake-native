//! A button, a link or a heading is named by the text inside it, at any depth. Each change of that
//! text renames it, and nothing else is told.
//!
//! Found by the random screens of #1164: 61 of 1,000 histories.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;

use bake_core::{node::Node, style_keys::HANDLER_PRESS, tags::Tag};
use bake_host::{HostCall, MockViewId};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

unsafe fn node(doc: &mut MockDoc, parent: *mut Node, tag: Tag, text: &str) -> *mut Node {
    let node = doc.create_node(tag);
    if !text.is_empty() {
        doc.set_text(node, text);
    }
    doc.insert_node(parent, node, null_mut());
    node
}

struct Button {
    doc: Box<MockDoc>,
    outer: *mut Node,
    inner: *mut Node,
    text: *mut Node,
}

impl Button {
    /// `<Pressable><View><Text>a</Text></View></Pressable>`
    unsafe fn new() -> Self {
        let mut doc = mock_doc();
        doc.load_stylesheet(".loud { text-transform: uppercase }");
        let root = doc.root;
        let outer = node(&mut doc, root, Tag::View, "");
        doc.set_handlers(outer, HANDLER_PRESS);
        let inner = node(&mut doc, outer, Tag::View, "");
        let text = node(&mut doc, inner, Tag::Text, "a");
        let mut button = Self { doc, outer, inner, text };
        button.commit();
        button
    }

    /// The number of views that were told something about accessibility.
    unsafe fn commit(&mut self) -> usize {
        self.doc.host.calls.clear();
        self.doc.commit(400., 800.);
        self.doc.host.calls.iter().filter(|call| matches!(call, HostCall::SetA11y { .. })).count()
    }

    unsafe fn name(&self) -> String {
        let view = &self.doc.host.views[&MockViewId((*self.outer).view as usize)];
        view.a11y.as_ref().map(|a| a.label.clone()).unwrap_or_default()
    }
}

type Edit = unsafe fn(&mut Button);

#[test]
fn a_button_is_renamed_by_every_change_of_its_content_and_back() {
    unsafe {
        let edits: [(&str, Edit, &str, Edit); 9] = [
            ("text", |b| b.doc.set_text(b.text, "b"), "b", |b| b.doc.set_text(b.text, "a")),
            ("aria-label", |b| b.doc.set_attr(b.text, "aria-label", Some("Close")), "Close",
                |b| b.doc.set_attr(b.text, "aria-label", None)),
            ("aria-label between", |b| b.doc.set_attr(b.inner, "aria-label", Some("Close")), "Close",
                |b| b.doc.set_attr(b.inner, "aria-label", None)),
            ("aria-hidden", |b| b.doc.set_attr(b.text, "aria-hidden", Some("true")), "",
                |b| b.doc.set_attr(b.text, "aria-hidden", None)),
            ("a new text", |b| { node(&mut b.doc, b.inner, Tag::Text, "more"); }, "a more",
                |b| b.doc.remove_node(b.inner, *(&(*b.inner).children).last().unwrap())),
            ("a new picture", |b| {
                let image = node(&mut b.doc, b.inner, Tag::Image, "");
                b.doc.set_attr(image, "alt", Some("star"));
            }, "a star", |b| b.doc.remove_node(b.inner, *(&(*b.inner).children).last().unwrap())),
            ("display: none", |b| b.doc.set_attr(b.text, "style", Some("display: none")), "",
                |b| b.doc.set_attr(b.text, "style", None)),
            ("visibility above the text", |b| b.doc.set_attr(b.inner, "style", Some("visibility: hidden")), "",
                |b| b.doc.set_attr(b.inner, "style", None)),
            ("text-transform", |b| b.doc.set_attr(b.text, "class", Some("loud")), "A",
                |b| b.doc.set_attr(b.text, "class", None)),
        ];
        let mut wrong = Vec::new();
        for (what, edit, expected, back) in edits {
            let mut button = Button::new();
            assert_eq!(button.name(), "a");
            for (edit, expected) in [(edit, expected), (back, "a")] {
                edit(&mut button);
                button.commit();
                if button.name() != expected {
                    wrong.push((what, expected, button.name()));
                }
            }
        }
        assert_eq!(wrong, []);
    }
}

#[test]
fn a_button_is_renamed_when_its_content_goes_comes_from_elsewhere_or_changes_its_order() {
    unsafe {
        let mut button = Button::new();
        let root = button.doc.root;
        button.doc.insert_node(root, button.text, null_mut());
        button.commit();
        assert_eq!(button.name(), "", "moved out");
        button.doc.insert_node(button.inner, button.text, null_mut());
        let second = node(&mut button.doc, button.inner, Tag::Text, "b");
        button.commit();
        assert_eq!(button.name(), "a b");
        button.doc.insert_node(button.inner, second, button.text);
        button.commit();
        assert_eq!(button.name(), "b a");
        button.doc.clear_children(button.inner);
        button.commit();
        assert_eq!(button.name(), "");
    }
}

/// A name in between hides what is inside it from the button.
#[test]
fn a_commit_that_changes_no_name_tells_nobody() {
    unsafe {
        let mut button = Button::new();
        button.doc.set_attr(button.text, "style", Some("color: red"));
        assert_eq!(button.commit(), 0, "a color");
        let empty = node(&mut button.doc, button.inner, Tag::View, "");
        assert_eq!(button.commit(), 0, "an empty box");
        button.doc.remove_node(button.inner, empty);
        assert_eq!(button.commit(), 0, "and without it");
        button.doc.set_attr(button.inner, "aria-label", Some("Close"));
        button.commit();
        assert_eq!(button.name(), "Close");
        button.doc.set_attr(button.text, "aria-hidden", Some("true"));
        assert_eq!(button.commit(), 1, "only the text itself");
        assert_eq!(button.commit(), 0, "and once");
    }
}

/// `clear_children` did not say so to the labels.
#[test]
fn a_control_loses_the_name_of_a_label_that_is_cleared_away() {
    unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        let control = node(&mut doc, root, Tag::Switch, "");
        doc.set_attr(control, "id", Some("wifi"));
        let row = node(&mut doc, root, Tag::View, "");
        let label = node(&mut doc, row, Tag::Text, "Wi-Fi");
        doc.set_attr(label, "for", Some("wifi"));
        doc.commit(400., 800.);
        let name = |doc: &MockDoc| {
            doc.host.views[&MockViewId((*control).view as usize)].a11y.as_ref().map(|a| a.label.clone())
        };
        assert_eq!(name(&doc).as_deref(), Some("Wi-Fi"));
        doc.clear_children(row);
        doc.commit(400., 800.);
        assert_eq!(name(&doc).as_deref(), Some(""));
    }
}

/// Only the `alt` of a picture that is already there changes (#1162).
#[test]
fn a_button_is_renamed_when_only_the_alt_of_its_picture_changes() {
    unsafe {
        let mut button = Button::new();
        let image = node(&mut button.doc, button.inner, Tag::Image, "");
        for (alt, expected) in [(Some("star"), "a star"), (Some("moon"), "a moon"), (None, "a"), (Some("star"), "a star")] {
            button.doc.set_attr(image, "alt", alt);
            button.commit();
            assert_eq!(button.name(), expected, "alt {alt:?}");
        }
    }
}
