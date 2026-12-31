//! A `<Text>` in a `<Text>` is part of its line, or has a view of its own while an icon stands beside it (#1164).
//! After each change between the two the host shows what a new document shows.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;

use bake_core::{node::Node, tags::Tag};
use bake_host::{MockViewId, MockViewState};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

unsafe fn node(doc: &mut MockDoc, parent: *mut Node, tag: Tag, style: &str) -> *mut Node {
    let node = doc.create_node(tag);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(parent, node, null_mut());
    node
}

unsafe fn text(doc: &mut MockDoc, parent: *mut Node, style: &str, text: &str) -> *mut Node {
    let node = node(doc, parent, Tag::Text, style);
    doc.set_text(node, text);
    node
}

unsafe fn view(doc: &MockDoc, node: *mut Node) -> &MockViewState {
    &doc.host.views[&MockViewId((*node).view as usize)]
}

/// The size in the words of the first paint item.
unsafe fn painted(doc: &MockDoc, node: *mut Node) -> (f32, f32) {
    let words = &doc.host.paint[&MockViewId((*node).view as usize)];
    (f32::from_bits(words[6]), f32::from_bits(words[7]))
}

unsafe fn commit(doc: &mut MockDoc) {
    doc.commit(400., 800.);
}

/// `<Text><Text style>a</Text>{icon && <View/>}</Text>`: with the icon the text has a view of its own.
unsafe fn with_icon(style: &str) -> (Box<MockDoc>, [*mut Node; 3]) {
    let mut doc = mock_doc();
    let root = doc.root;
    let outer = node(&mut doc, root, Tag::Text, "");
    let inner = text(&mut doc, outer, style, "a");
    let icon = node(&mut doc, outer, Tag::View, "width: 10px; height: 10px");
    commit(&mut doc);
    (doc, [outer, inner, icon])
}

/// The text the view of `node` draws.
unsafe fn words(doc: &MockDoc, node: *mut Node) -> String {
    view(doc, node).text_runs.as_ref().unwrap().runs.iter().map(|run| run.text.as_str()).collect()
}

#[test]
fn a_text_shows_its_new_words_after_the_icon_beside_it_is_gone() {
    unsafe {
        let (mut doc, [outer, inner, icon]) = with_icon("width: 50px; height: 20px");
        doc.remove_node(outer, icon);
        commit(&mut doc);
        doc.set_text(inner, "new");
        commit(&mut doc);
        assert_eq!(words(&doc, outer), "new");
    }
}

#[test]
fn a_text_gets_its_transform_when_an_icon_appears_beside_it() {
    unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        let outer = node(&mut doc, root, Tag::Text, "");
        let inner = text(&mut doc, outer, "transform: translateX(5px)", "a");
        commit(&mut doc);
        node(&mut doc, outer, Tag::View, "width: 10px; height: 10px");
        commit(&mut doc);
        assert_eq!(view(&doc, inner).transform.map(|t| t.0.tx), Some(5.));
    }
}

#[test]
fn a_text_is_painted_in_its_new_size_after_the_icon_came_back() {
    unsafe {
        let (mut doc, [outer, inner, icon]) = with_icon("background-color: red");
        let old = painted(&doc, inner);
        doc.remove_node(outer, icon);
        commit(&mut doc);
        doc.set_text(inner, "a longer text");
        commit(&mut doc);
        node(&mut doc, outer, Tag::View, "width: 10px; height: 30px");
        doc.set_attr(outer, "style", Some("width: 77px"));
        commit(&mut doc);
        let frame = view(&doc, inner).frame.unwrap();
        assert_ne!((frame.w, frame.h), old, "the size is another one");
        assert_eq!(painted(&doc, inner), (frame.w, frame.h));
    }
}

/// The other direction: it was drawn by its own view, and only that one knew the first change.
#[test]
fn a_text_shows_the_words_it_got_beside_the_icon() {
    unsafe {
        let (mut doc, [outer, inner, icon]) = with_icon("width: 50px; height: 20px");
        doc.set_text(inner, "new");
        commit(&mut doc);
        assert_eq!(words(&doc, inner), "new");
        doc.remove_node(outer, icon);
        commit(&mut doc);
        assert_eq!(words(&doc, outer), "new");
    }
}

/// A size of its own keeps a new text out of the layout. That holds for a view, not for a part of a line.
#[test]
fn a_new_text_in_a_fixed_box_takes_no_commit() {
    unsafe {
        let (mut doc, [_, inner, _]) = with_icon("width: 50px; height: 20px");
        doc.set_text(inner, "new");
        assert_eq!((*inner).dirty, 0);
        assert_eq!(words(&doc, inner), "new");
    }
}
