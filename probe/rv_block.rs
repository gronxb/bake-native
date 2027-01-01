//! Two pages of the random ones with the styles that their `@container` rules give in Chromium, but written without a
//! container. They show what the layout does with these styles at each commit.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, tags::Tag};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};
unsafe fn add(doc: &mut MockDoc, parent: *mut Node, class: &str, text: &str) -> *mut Node {
    let n = doc.create_node(Tag::Text); doc.set_class_list(n, class);
    if class.is_empty() { doc.set_attr(n, "data-bake-text", Some("")); }
    if !text.is_empty() { doc.set_text(n, text); }
    doc.insert_node(parent, n, null_mut()); n
}
#[test]
fn rv_block() { unsafe {
    for (name, css, boxes) in [
        ("803663, a part that is an inline-block", ".a { width: 160px } .b { display: inline-block }", &[("a", ""), ("b", "one two three four")][..]),
        ("803663, a part that is a block", ".a { width: 160px } .b { display: block }", &[("a", ""), ("b", "one two three four")]),
        ("803663, an inline part", ".a { width: 160px }", &[("a", ""), ("b", "one two three four")]),
        ("801880, a block in a part", ".c { display: block }", &[("a", "ends "), ("b", "words "), ("c", "one two three four")]),
        ("801880, the same with letters of 20px", ".a { font-size: 20px } .c { display: block }", &[("a", "ends "), ("b", "words "), ("c", "one two three four")]),
    ] {
        let mut doc = mock_doc(); doc.styled_measure = Some(|_, _, text, size, _, _, _, width, _, _| { let all = text.chars().count() as f32 * 0.6 * size; Some((all.min(width), (all / width.max(size)).ceil().max(1.) * size * 1.25)) });
        doc.set_stylesheet("m", &format!("body {{ margin: 0 }} {css}"));
        let mut at = doc.root; let mut first: *mut Node = null_mut();
        for (class, text) in boxes { at = add(&mut doc, at, class, ""); if first.is_null() { first = at; } if !text.is_empty() { add(&mut doc, at, "", text); } }
        doc.commit(320., 480.); let f = (*first).applied.frame.unwrap();
        println!("BLOCK {name}: {} x {}", f.w, f.h);
    }
} }

/// 803663 as it is in the random page, and one of the cards: the height of the text on the first screen and after commits
/// that change nothing for it.
#[test]
fn rv_again() { unsafe {
    for (name, css, boxes) in [
        ("803663, a part that becomes an inline-block", ".a { width: 160px; container-type: inline-size } @container (min-width: 1px) { .b { display: inline-block } }", &[("a", ""), ("b", "one two three four")][..]),
        ("2001082, a part that no longer wraps", ".a { width: 160px; container-type: inline-size } @container (min-width: 150px) { .b { white-space: nowrap } }", &[("a", "A title "), ("b", "with a part and more words")]),
    ] {
        let mut doc = mock_doc(); doc.styled_measure = Some(|_, _, text, size, _, _, _, width, _, _| { let all = text.chars().count() as f32 * 0.6 * size; Some((all.min(width), (all / width.max(size)).ceil().max(1.) * size * 1.25)) });
        doc.set_stylesheet("m", &format!("body {{ margin: 0 }} {css}"));
        let mut at = doc.root; let mut nodes = vec![];
        for (class, text) in boxes { at = add(&mut doc, at, class, ""); nodes.push(at); if !text.is_empty() { add(&mut doc, at, "", text); } }
        let mut all = vec![];
        for (what, w, h) in [("first", 320., 480.), ("again", 320., 480.), ("another height", 320., 400.), ("another width", 300., 400.)] { doc.commit(w, h); let n = &*nodes[1]; all.push(format!("{what} {} (display {}, white-space {})", (*nodes[0]).applied.frame.unwrap().h, n.computed.display, n.computed.inherited.white_space)); }
        doc.set_class_list(nodes[1], "b c"); doc.commit(300., 400.); all.push(format!("another class on the part {}", (*nodes[0]).applied.frame.unwrap().h));
        println!("AGAIN {name}: {}", all.join(" | "));
    }
} }
