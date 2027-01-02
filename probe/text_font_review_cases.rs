//! A text without an element of its own (`data-bake-text`) is drawn with the font of the box around it. The host must get that
//! font when the box changes, also in a commit that restyles the whole page. Copy to `native/rust/crates/bake-core/tests/`.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;

use bake_core::{node::Node, tags::Tag};
use bake_host::{HostCall, MockViewId};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const SIZE: (f32, f32) = (320., 480.);

/// What the host was told last of a text: the words, the font family, the `font-synthesis` bits.
type Told = (String, String, u8);

unsafe fn add(doc: &mut MockDoc, parent: *mut Node, class: &str) -> *mut Node {
    let node = doc.create_node(Tag::View);
    doc.set_class_list(node, class);
    doc.insert_node(parent, node, null_mut());
    node
}

unsafe fn add_text(doc: &mut MockDoc, parent: *mut Node, text: &str) -> *mut Node {
    let node = doc.create_node(Tag::Text);
    doc.set_attr(node, "data-bake-text", Some(""));
    doc.set_text(node, text);
    doc.insert_node(parent, node, null_mut());
    node
}

unsafe fn told(doc: &MockDoc, text: *mut Node) -> Told {
    let view = &doc.host.views[&MockViewId((*text).view as usize)];
    let run = &view.text_runs.as_ref().expect("the host has the text").runs[0];
    (run.text.clone(), run.font_family.clone(), run.synthesis)
}

fn sent(doc: &MockDoc) -> usize {
    doc.host.calls.iter().filter(|call| matches!(call, HostCall::SetText { .. })).count()
}

/// Two boxes, `from` and `to`. The text is in the first one, or in the second one from the start.
unsafe fn two_boxes(css: &str, from: &str, to: &str, moved: bool) -> (Box<MockDoc>, *mut Node, *mut Node) {
    let mut doc = mock_doc();
    doc.set_stylesheet("app.css", css);
    let root = doc.root;
    let page = add(&mut doc, root, "page");
    let first = add(&mut doc, page, from);
    let second = add(&mut doc, page, to);
    let text = add_text(&mut doc, if moved { second } else { first }, "12 34.5 ");
    doc.commit(SIZE.0, SIZE.1);
    (doc, second, text)
}

/// The text moves to another box in the commit that restyles the page for the same CSS under a new key.
unsafe fn moves_with_the_same_css(css: &str) {
    let mut wrong = Vec::new();
    for (from, to) in [("t", "plain"), ("plain", "t")] {
        for move_first in [false, true] {
            let (mut doc, second, text) = two_boxes(css, from, to, false);
            doc.host.calls.clear();
            if move_first {
                doc.insert_node(second, text, null_mut());
            }
            doc.set_stylesheet("again", css);
            if !move_first {
                doc.insert_node(second, text, null_mut());
            }
            doc.commit(SIZE.0, SIZE.1);
            let (new_page, _, new_text) = two_boxes(css, from, to, true);
            let (now, new) = (told(&doc, text), told(&new_page, new_text));
            if now != new {
                wrong.push(format!(".{from} to .{to}, move first {move_first}: {now:?}, not {new:?}; {} sent", sent(&doc)));
            }
        }
    }
    assert!(wrong.is_empty(), "{} wrong:\n{}", wrong.len(), wrong.join("\n"));
}

#[test]
fn a_moved_text_gets_the_font_family_of_its_new_box() {
    unsafe { moves_with_the_same_css(".t { font-family: Mono }") };
}

#[test]
fn a_moved_text_gets_the_font_synthesis_of_its_new_box() {
    unsafe { moves_with_the_same_css(".t { font-synthesis: weight }") };
}

/// A box with `display: contents` keeps the space at the end of its text. The plain box drops it.
#[test]
fn a_moved_text_gets_the_end_spaces_of_its_new_box() {
    unsafe { moves_with_the_same_css(".t { display: contents }") };
}

/// A page without any stylesheet: a box with a text, with or without a `style` on the box.
unsafe fn without_css(style: Option<&str>, size: (f32, f32)) -> (Box<MockDoc>, *mut Node, *mut Node) {
    let mut doc = mock_doc();
    let root = doc.root;
    let page = add(&mut doc, root, "");
    let holder = add(&mut doc, page, "");
    if style.is_some() {
        doc.set_attr(holder, "style", style);
    }
    let text = add_text(&mut doc, holder, "words");
    doc.commit(size.0, size.1);
    (doc, holder, text)
}

/// `between`: a commit between the new `style` and the new size of the window.
unsafe fn style_changes(before: Option<&str>, after: Option<&str>, size: (f32, f32), between: bool) {
    let (mut doc, holder, text) = without_css(before, SIZE);
    doc.set_attr(holder, "style", after);
    if between {
        doc.commit(SIZE.0, SIZE.1);
    }
    doc.host.calls.clear();
    doc.commit(size.0, size.1);
    let (new_page, _, new_text) = without_css(after, size);
    assert_eq!(told(&doc, text), told(&new_page, new_text), "{before:?} to {after:?}; {} sent", sent(&doc));
}

#[test]
fn without_css_a_style_comes_and_then_the_window_changes() {
    unsafe { style_changes(None, Some("padding: 4px"), (SIZE.0, 491.), true) };
}

#[test]
fn without_css_a_style_goes_and_then_the_window_changes() {
    unsafe { style_changes(Some("padding: 4px"), None, (SIZE.0, 491.), true) };
}

#[test]
fn without_css_a_style_comes_with_another_width() {
    unsafe { style_changes(None, Some("display: inline-block"), (240., SIZE.1), false) };
}

#[test]
fn without_css_a_style_goes_with_another_width() {
    unsafe { style_changes(Some("display: inline-block"), None, (240., SIZE.1), false) };
}
