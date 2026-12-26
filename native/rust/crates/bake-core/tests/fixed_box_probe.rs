//! Probe, not for main: does a longer word widen a fixed text that a row shrank? It prints, and asserts nothing.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::{node::Node, tags::Tag};
use std::ptr::null_mut;
use support::{mock_doc, MockDoc as Doc};

unsafe fn page(words: &str) -> (Box<Doc>, *mut Node) {
    let mut doc = mock_doc();
    let root = doc.root;
    let mut add = |parent, tag, style: &str| {
        let n = doc.create_node(tag);
        doc.insert_node(parent, n, null_mut());
        doc.set_attr(n, "style", Some(style));
        n
    };
    let scroll = add(root, Tag::ScrollView, "overflow: scroll; width: 300px; height: 800px; flex-shrink: 0");
    let row = add(scroll, Tag::View, "flex-direction: row; width: 50px; height: 20px; flex-shrink: 0");
    let text = add(row, Tag::Text, "font-size: 16px; line-height: 20px; width: 100px; height: 20px");
    doc.set_text(text, words);
    doc.commit(300., 900.);
    (doc, text)
}

#[test]
fn a_longer_word_in_a_shrunk_box() {
    unsafe {
        let long = "abcdefghijklmnopqrstuvwxyz";
        let (mut doc, text) = page("a");
        println!("\"a\": width {}", doc.node_rect(text).w);
        doc.set_text(text, long);
        doc.commit(300., 900.);
        println!("changed to the long word: width {}", doc.node_rect(text).w);
        let (new, new_text) = page(long);
        println!("new document with the long word: width {}", new.node_rect(new_text).w);
        println!("size of a node: {} bytes", std::mem::size_of::<Node>());
    }
}
