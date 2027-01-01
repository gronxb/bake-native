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
