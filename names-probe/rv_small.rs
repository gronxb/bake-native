#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::tags::Tag;
use std::ptr::null_mut;
#[test]
fn rv_small() { unsafe {
    for (from, to) in [("w", ""), ("", "w"), ("w", "x"), ("w", "w w w w w w w w w w w w w w w w w w w w w w w w w w w w w w")] { for inner in ["fb", "fb first"] {
        let page = |words: &str| { let mut d = support::mock_doc(); d.set_stylesheet("a", ".fb { width: 200px; height: 20px }"); let root = d.root;
            let b = d.create_node(Tag::View); d.set_class_list(b, "fb"); d.insert_node(root, b, null_mut());
            let one = d.create_node(Tag::Text); d.set_text(one, "B"); d.insert_node(b, one, null_mut());
            let two = d.create_node(Tag::Text); d.set_class_list(two, inner); d.set_text(two, words); d.insert_node(b, two, null_mut());
            d.commit(320., 480.); (d, two) };
        let (mut d, two) = page(from); let before = (*two).applied.frame.unwrap().h; d.set_text(two, to); d.commit(320., 480.);
        let after = (*two).applied.frame.unwrap().h; d.commit(321., 480.); let (_n, new) = page(to);
        println!("SMALL `{from}` -> `{}`: height before {before}, after {after}, after the next layout {}, new page {}", &to[..to.len().min(6)], (*two).applied.frame.unwrap().h, (*new).applied.frame.unwrap().h);
        if inner == "fb" { break; }
    } }
} }
