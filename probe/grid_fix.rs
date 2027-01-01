//! Temporary: the page beside Chromium for each line of GRID.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::tags::Tag;
use std::ptr::null_mut;
#[test]
fn grid() {
    for line in std::fs::read_to_string(std::env::var("GRID").unwrap()).unwrap().lines() {
        let f: Vec<&str> = line.split('|').collect();
        unsafe {
            let mut doc = support::mock_doc();
            doc.load_stylesheet(f[1]);
            let (node, root) = (doc.create_node(Tag::View), doc.root);
            doc.set_attr(node, "style", Some(f[2]));
            doc.insert_node(root, node, null_mut());
            doc.commit(280., 160.);
            let h = doc.content_height();
            let moves = !doc.root_scroll_locked() && h - doc.viewport_h > 0.5;
            println!("G|{}|{}|{}|{}|{}|{SIDE}", f[0], f[3], f[4], u8::from(moves), h.max(160.), SIDE = side(&doc));
        }
    }
}
fn side(doc: &support::MockDoc) -> u8 { u8::from(!unsafe { doc.root_scroll_locked() } && !doc.page_ends_sideways()) }
