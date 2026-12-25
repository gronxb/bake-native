//! How often layout asks the host for the font of a text whose font stays the same. On Android each question is a call
//! into Java that makes two objects.
#![allow(unsafe_op_in_unsafe_fn)]

use std::cell::Cell;
use std::ffi::c_void;

mod support;
use bake_core::doc::HostFontMetrics;
use bake_core::node::Node;
use bake_core::tags::Tag;
use support::{MockDoc as Doc, mock_doc};

thread_local! {
    static ASKED: Cell<u32> = const { Cell::new(0) };
}

unsafe fn metrics(_: *mut c_void, _: &[String], size: f32, _: u16, _: bool) -> Option<HostFontMetrics> {
    ASKED.set(ASKED.get() + 1);
    Some(HostFontMetrics { ascent: size, descent: size * 0.25, normal_line_height: size * 1.25, ..Default::default() })
}

unsafe fn add(doc: &mut Doc, parent: *mut Node, kind: Tag, style: &str) -> *mut Node {
    let node = doc.create_node(kind);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(parent, node, std::ptr::null_mut());
    node
}

/// The page of the Android byte test (`CommitAllocationDeviceTest.kt`, `WORDS`): the questions of each commit that
/// changes the width of the text's box. Both widths were laid out before the first one that counts.
unsafe fn questions(text_style: &str) -> Vec<u32> {
    let mut doc = mock_doc();
    // As Android: it measures a text whose style has a font family. The page has one, from the user agent's `:root`.
    doc.styled_measure = Some(|_, _, text, _, _, _, _, width, _, _| {
        let w = text.chars().count() as f32 * 6.0;
        Some((w.min(width), (w / width).ceil().max(1.0) * 12.0))
    });
    doc.styled_font_metrics = Some(metrics);
    let root = doc.root;
    let page = add(&mut doc, root, Tag::View, "width: 280px; height: 160px");
    add(&mut doc, page, Tag::View, "height: 20px");
    let clip = add(&mut doc, page, Tag::View, "height: 100px; overflow: hidden");
    let moving = add(&mut doc, clip, Tag::View, "width: 100px; height: 20px; flex-shrink: 0");
    let holder = add(&mut doc, page, Tag::View, "width: 90px; height: 28px");
    let line = add(&mut doc, holder, Tag::Text, text_style);
    doc.set_text(line, "abcd efgh");
    doc.commit(280.0, 160.0);
    let mut commit = |odd: bool| {
        ASKED.set(0);
        let (height, width) = if odd { (60, 40) } else { (20, 90) };
        doc.set_attr(moving, "style", Some(&format!("width: 100px; height: {height}px; flex-shrink: 0")));
        doc.set_attr(holder, "style", Some(&format!("width: {width}px; height: 28px")));
        doc.commit(280.0, 160.0);
        ASKED.get()
    };
    for i in 0..4 {
        commit(i % 2 == 0);
    }
    (0..6).map(|i| commit(i % 2 == 0)).collect()
}

#[test]
fn a_text_in_a_box_that_changes_asks_for_its_font_no_more() {
    let asked = |style| unsafe { questions(style) };
    let spaced = asked("font-family: Times; font-size: 10px; line-height: 14px; letter-spacing: 1px");
    let plain = asked("font-family: Times; font-size: 10px; line-height: 14px");
    assert_eq!((spaced, plain), (vec![0; 6], vec![0; 6]), "questions of each commit, with spacing and without");
}
