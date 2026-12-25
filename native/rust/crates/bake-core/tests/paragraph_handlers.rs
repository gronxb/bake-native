//! A paragraph has one host view for itself and for the texts inside it, so the host gets the handlers
//! of all of them. Without one of them, a tap on the paragraph never reaches JavaScript.
//!
//! Found by the random screens of #1164: 21 of 1,000 histories.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;

use bake_core::{node::Node, style_keys::{HANDLER_LAYOUT, HANDLER_PRESS}, tags::Tag};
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

/// An `inline-block` text lays out its own texts, inside the line of the paragraph.
#[test]
fn a_press_deep_in_an_inline_block_text_reaches_the_host_after_the_first_commit() {
    unsafe {
        let mut doc = mock_doc();
        let [paragraph, block, _] = paragraph(&mut doc);
        doc.set_attr(block, "style", Some("display: inline-block"));
        let innermost = text(&mut doc, block, None);
        text(&mut doc, innermost, Some("three"));
        assert_eq!(sent(&mut doc, paragraph), 0);
        for node in [innermost, block] {
            doc.set_handlers(node, HANDLER_PRESS);
            assert_eq!(sent(&mut doc, paragraph), HANDLER_PRESS);
            doc.set_handlers(node, 0);
            assert_eq!(sent(&mut doc, paragraph), 0);
        }
    }
}

/// JavaScript reads the box of a new listener after its own commit, so the core has nothing to note.
#[test]
fn a_later_layout_listener_is_as_quiet_on_an_inner_text_as_on_a_box() {
    unsafe {
        let mut doc = mock_doc();
        let [_, inner, string] = paragraph(&mut doc);
        let root = doc.root;
        let boxed = doc.create_node(Tag::View);
        doc.set_attr(boxed, "style", Some("height: 20px"));
        doc.insert_node(root, boxed, null_mut());
        doc.commit(400., 800.);
        doc.take_layout_report();
        for node in [inner, boxed] {
            doc.set_handlers(node, HANDLER_LAYOUT);
            doc.commit(400., 800.);
            assert!(!doc.take_layout_report(), "no box changed");
            assert!(doc.node_rect(node).w > 0., "and the box can be read");
        }
        doc.set_handlers(boxed, 0);
        doc.set_text(string, "a longer text");
        doc.commit(400., 800.);
        assert!(doc.take_layout_report(), "a new size of the text is noted");
    }
}
