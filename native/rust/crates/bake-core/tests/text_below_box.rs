//! Which text the core names as one that may have lines below its box, for a host whose view cuts them (iOS). The host
//! of these tests draws each character 0.55 em wide: at 20px 11px.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::{node::Node, tags::Tag};
use bake_host::{HostCall, MockViewId};
use std::ptr::null_mut;
use support::{mock_doc, MockDoc as Doc};

const LONG: &str = "and more terms and more terms and more terms and more terms";
const BOX: &str = "width: 120px; font-size: 20px; line-height: 20px; flex-shrink: 0";

unsafe fn text(doc: &mut Doc, style: &str, words: &str) -> *mut Node {
    let node = doc.create_node(Tag::Text);
    let root = doc.root;
    doc.insert_node(root, node, null_mut());
    style_of(doc, node, style);
    doc.set_text(node, words);
    doc.commit(390., 844.);
    node
}

unsafe fn style_of(doc: &mut Doc, node: *mut Node, style: &str) {
    doc.set_attr(node, "style", Some(&format!("{BOX}; {style}")));
}

/// What the host has for `node`.
unsafe fn told(doc: &Doc, node: *mut Node) -> bool {
    doc.host.views[&MockViewId((*node).view as usize)].text_runs.as_ref().expect("the text was sent").runs_out_below
}

fn texts(doc: &Doc) -> usize {
    doc.host.calls.iter().filter(|call| matches!(call, HostCall::SetText { .. })).count()
}

#[test]
fn only_a_text_that_shows_lines_below_its_box_is_named() {
    for (style, words, want) in [
        ("height: 20px", LONG, true),
        ("height: 50px", LONG, true),
        ("max-height: 40px", LONG, true),
        // A box that holds its lines, also when only its padding or its minimum makes it so high.
        ("", LONG, false),
        ("height: 400px", LONG, false),
        ("min-height: 30px; padding: 7px 0", LONG, false),
        ("height: 20px", "Terms", false),
        ("height: 20px", "", false),
        // `overflow` cuts the lines or scrolls to them.
        ("height: 20px; overflow: hidden", LONG, false),
        ("height: 20px; overflow: clip", LONG, false),
        // A clamp leaves no more than its own lines.
        ("height: 20px; -webkit-line-clamp: 1", LONG, false),
        ("height: 40px; -webkit-line-clamp: 2", LONG, false),
        ("height: 20px; -webkit-line-clamp: 2", LONG, true),
        ("height: 20px; white-space: nowrap", LONG, false),
        // The core places these lines, so the host has all of them.
        ("height: 20px; width: 0", LONG, false),
    ] {
        unsafe {
            let mut doc = mock_doc();
            let node = text(&mut doc, style, words);
            assert_eq!(told(&doc, node), want, "{style}: {words:?}");
        }
    }
}

/// Such a text runs no layout, so the core says "may" for each text that is not surely inside.
#[test]
fn a_new_text_in_a_fixed_box_is_named_unless_it_surely_fits() {
    for (style, words, want) in [
        ("height: 20px", LONG, true),
        ("height: 20px", "$121.42", true),
        ("height: 160px", "$121.42", true),
        ("height: 180px", "$121.42", false),
        ("height: 20px", "", false),
        ("height: 20px; -webkit-line-clamp: 1", LONG, false),
        ("height: 20px; overflow: hidden", LONG, false),
    ] {
        unsafe {
            let mut doc = mock_doc();
            let node = text(&mut doc, style, "Terms");
            assert!(!told(&doc, node), "SETUP: {style}");
            doc.host.calls.clear();
            doc.set_text(node, words);
            doc.commit(390., 844.);
            assert_eq!((told(&doc, node), texts(&doc)), (want, 1), "{style}: {words:?}");
        }
    }
}

#[test]
fn the_name_costs_a_call_only_when_a_text_starts_to_run_out() {
    unsafe {
        let mut doc = mock_doc();
        let node = text(&mut doc, "height: 400px", LONG);
        let mut resize = |height: u32, calls: usize, named: bool| {
            doc.host.calls.clear();
            style_of(&mut doc, node, &format!("height: {height}px"));
            doc.commit(390., 844.);
            assert_eq!((texts(&doc), told(&doc, node)), (calls, named), "{height}px");
        };
        resize(20, 1, true);
        resize(40, 0, true);
        // The host knows the lines by itself, so nobody takes the name back.
        resize(400, 0, true);
        resize(20, 0, true);
    }
}

/// A price of one line gets one call for each new text, with and without layouts in between.
#[test]
fn a_price_gets_no_call_more_than_its_texts() {
    unsafe {
        let mut doc = mock_doc();
        let node = text(&mut doc, "height: 20px", "$1.00");
        let other = text(&mut doc, "height: 20px", "x");
        doc.host.calls.clear();
        for update in 1..=1000 {
            doc.set_text(node, &format!("${update}.00"));
            if update % 10 == 0 {
                style_of(&mut doc, other, &format!("height: {}px", 20 + update % 7));
            }
            doc.commit(390., 844.);
        }
        let own = |call: &&HostCall| matches!(call, HostCall::SetText { view, .. } if view.0 == (*node).view as usize);
        assert_eq!(doc.host.calls.iter().filter(own).count(), 1000);
    }
}
