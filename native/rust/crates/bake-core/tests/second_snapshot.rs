//! What a second first screen does to a document that already shows an app: both phones load it through this function.
use bake_core::{
    baked::{encode_baked_from_doc, load_baked},
    node::Node,
    style_keys::{StyleKey, UNIT_POINT},
    tags::Tag,
};
use std::ptr::null_mut;

mod support;
use support::{MockDoc, mock_doc};

unsafe fn add_box(doc: &mut MockDoc, width: f64, height: f64) -> *mut Node {
    unsafe {
        let node = doc.create_node(Tag::View);
        doc.set_style(node, StyleKey::Width, width, UNIT_POINT);
        doc.set_style(node, StyleKey::Height, height, UNIT_POINT);
        let root = doc.root;
        doc.insert_node(root, node, null_mut());
        node
    }
}

#[test]
fn a_second_first_screen_leaves_the_boxes_of_the_app_alone() {
    unsafe {
        let mut other = mock_doc();
        add_box(&mut other, 200., 50.);
        add_box(&mut other, 200., 50.);
        let snapshot = encode_baked_from_doc(&other, "", 0, 42, 300., 260.);

        let mut doc = mock_doc();
        let app = add_box(&mut doc, 300., 240.);
        doc.commit(300., 260.);
        assert_eq!((*doc.root).children.as_slice(), [app], "SETUP");
        let frame = doc.host.views.len();
        load_baked(&mut doc, &snapshot, Some(42)).unwrap();
        doc.commit(300., 260.);
        println!("SECOND SNAPSHOT: {} boxes in the page, views {frame} -> {}", (*doc.root).children.len(), doc.host.views.len());
        assert_eq!((*doc.root).children.len(), 1, "the other app's boxes are in the page of the running one");
    }
}
