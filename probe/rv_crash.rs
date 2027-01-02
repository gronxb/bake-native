//! A part moves and its old box goes, and someone reads the page before the next commit.
mod support;
use bake_core::tags::Tag;
use std::ptr::null_mut;
use support::mock_doc;
#[test]
fn rv_crash() { unsafe {
    let mut doc = mock_doc();
    doc.set_stylesheet("page", ".chip { display: inline-block; overflow: hidden }");
    let add = |doc: &mut support::MockDoc, parent, class: &str, text: &str| { let n = doc.create_node(Tag::Text); doc.set_class_list(n, class); if !text.is_empty() { doc.set_text(n, text); } doc.insert_node(parent, n, null_mut()); n };
    let root = doc.root; let text = add(&mut doc, root, "t", ""); add(&mut doc, text, "a", "abc"); let chip = add(&mut doc, text, "chip", ""); let part = add(&mut doc, chip, "p", "def");
    doc.commit(320., 480.);
    doc.insert_node(text, part, null_mut()); doc.remove_node(text, chip);
    println!("DUMP {}", doc.layout_dump_json().len());
} }
