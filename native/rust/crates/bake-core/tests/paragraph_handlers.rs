//! A paragraph has one host view for itself and for the texts inside it, so the host gets the handlers
//! of all of them. Without one of them, a tap on the paragraph never reaches JavaScript.
//!
//! Found by the random screens of #1164: 21 of 1,000 histories.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;

use bake_core::{node::Node, style_keys::HANDLER_PRESS, tags::Tag};
use bake_host::{HostCall, MockViewId};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

unsafe fn text(doc: &mut MockDoc, parent: *mut Node, text: Option<&str>) -> *mut Node {
    let node = doc.create_node(Tag::Text);
    if let Some(text) = text {
        doc.set_text(node, text);
    }
    doc.insert_node(parent, node, null_mut());
    node
}

/// `<Text>one <Text>two</Text></Text>`: the paragraph, the text in it, and the string in that text.
unsafe fn paragraph(doc: &mut MockDoc) -> [*mut Node; 3] {
    let root = doc.root;
    let paragraph = text(doc, root, None);
    text(doc, paragraph, Some("one "));
    let inner = text(doc, paragraph, None);
    let string = text(doc, inner, Some("two"));
    doc.commit(400., 800.);
    [paragraph, inner, string]
}

/// What the host has for the paragraph after a commit.
unsafe fn sent(doc: &mut MockDoc, paragraph: *mut Node) -> u32 {
    doc.commit(400., 800.);
    doc.host.views[&MockViewId((*paragraph).view as usize)].handlers.map_or(0, |(_, mask)| mask)
}

#[test]
fn a_press_on_a_text_inside_a_paragraph_reaches_the_host_after_the_first_commit() {
    unsafe {
        for at in 0..3 {
            let mut doc = mock_doc();
            let nodes = paragraph(&mut doc);
            assert_eq!(sent(&mut doc, nodes[0]), 0);
            doc.set_handlers(nodes[at], HANDLER_PRESS);
            assert_eq!(sent(&mut doc, nodes[0]), HANDLER_PRESS, "depth {at}: set");
            doc.set_handlers(nodes[at], 0);
            assert_eq!(sent(&mut doc, nodes[0]), 0, "depth {at}: taken off");
        }
    }
}

#[test]
fn a_press_stays_as_long_as_one_text_has_it() {
    unsafe {
        let mut doc = mock_doc();
        let nodes = paragraph(&mut doc);
        nodes.iter().for_each(|&node| doc.set_handlers(node, HANDLER_PRESS));
        assert_eq!(sent(&mut doc, nodes[0]), HANDLER_PRESS);
        doc.set_handlers(nodes[0], 0);
        doc.set_handlers(nodes[2], 0);
        assert_eq!(sent(&mut doc, nodes[0]), HANDLER_PRESS);
        doc.set_attr(nodes[1], "style", Some("display: none"));
        assert_eq!(sent(&mut doc, nodes[0]), 0, "a hidden text takes no press");
        doc.set_attr(nodes[1], "style", None);
        assert_eq!(sent(&mut doc, nodes[0]), HANDLER_PRESS);
    }
}

#[test]
fn a_new_handler_costs_no_text_measure_and_a_new_color_no_handler_call() {
    unsafe {
        let mut doc = mock_doc();
        let nodes = paragraph(&mut doc);
        doc.host.calls.clear();
        doc.set_handlers(nodes[1], HANDLER_PRESS);
        assert_eq!(sent(&mut doc, nodes[0]), HANDLER_PRESS);
        let count = |doc: &MockDoc, call: fn(&HostCall) -> bool| doc.host.calls.iter().filter(|c| call(c)).count();
        assert_eq!(count(&doc, |c| matches!(c, HostCall::MeasureText { .. } | HostCall::SetText { .. })), 0);
        assert_eq!(count(&doc, |c| matches!(c, HostCall::SetHandlers { .. })), 1);
        doc.host.calls.clear();
        doc.set_attr(nodes[1], "style", Some("color: red"));
        doc.commit(400., 800.);
        assert_eq!(count(&doc, |c| matches!(c, HostCall::SetHandlers { .. })), 0);
    }
}
