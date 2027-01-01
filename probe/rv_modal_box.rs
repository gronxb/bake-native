//! The boxes in a Modal, with and without an `@container` rule. Prints only.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::tags::Tag;
use std::ptr::null_mut;
use support::mock_doc;
#[test]
fn rv_modal_box() { unsafe {
    for own in ["", "width: 300px;"] { for (name, rule) in [("container", "@container (min-width: 150px) { .a { height: 30px } }"), ("container max", "@container (max-width: 149px) { .a { height: 30px } }"), ("plain", ".a { height: 30px }")] {
        let mut doc = mock_doc();
        doc.set_stylesheet("0", &format!(".v {{ container-type: inline-size; display: grid; grid-template-rows: 50vh 20px; {own} }} .b {{ height: 20px }}"));
        doc.set_stylesheet("1", rule);
        let root = doc.root;
        let modal = doc.create_node(Tag::Modal); doc.insert_node(root, modal, null_mut());
        let v = doc.create_node(Tag::View); doc.set_class_list(v, "v"); doc.insert_node(modal, v, null_mut());
        for class in ["a", "b"] { let p = doc.create_node(Tag::View); doc.set_class_list(p, class); doc.insert_node(v, p, null_mut()); }
        doc.set_modal_viewport(320., 800., 0., 0., 0., 0.); doc.show_modal(modal);
        for k in 0..2 { doc.commit(320., 400. - k as f32); println!("MODAL {name} {own} commit {k}: modal {:?} v {:?} size {:?} parts {:?}", (*modal).applied.frame, (*v).applied.frame, (*v).container_size, (&(*v).children).iter().map(|&p| (*p).applied.frame.map(|f| (f.y, f.h))).collect::<Vec<_>>()); }
    } }
} }
