//! `getComputedStyle(element).direction` is the direction that the element has, its own or the one from around it
//! (CSS Writing Modes 4 §2.1: `direction` is inherited). The values are those of Chromium 159.0.8154.6 for the same steps.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::{node::Node, tags::Tag};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

/// The page > a > b > c with a class > d.
unsafe fn page(rtl: bool) -> (Box<MockDoc>, [*mut Node; 4]) {
    let mut doc = mock_doc();
    doc.set_environment(false, 1., rtl, "ar");
    doc.load_stylesheet(".l { direction: ltr }");
    let mut parent = doc.root;
    let nodes = [Tag::View, Tag::View, Tag::View, Tag::Text].map(|tag| {
        let node = doc.create_node(tag);
        doc.insert_node(parent, node, null_mut());
        parent = node;
        node
    });
    doc.set_class_list(nodes[2], "l");
    doc.commit(400., 300.);
    (doc, nodes)
}

unsafe fn directions(doc: &MockDoc, nodes: [*mut Node; 4]) -> [String; 4] {
    nodes.map(|node| doc.computed_style_prop(node, "direction"))
}

#[test]
fn the_direction_from_around_and_one_that_changes_later_are_told() {
    unsafe {
        let (mut doc, nodes) = page(true);
        let [a, _, c, _] = nodes;
        assert_eq!(directions(&doc, nodes), ["rtl", "rtl", "ltr", "ltr"], "the page is right-to-left");
        assert_eq!(doc.computed_style_prop(doc.root, "direction"), "rtl", "the page itself");
        doc.set_attr(a, "style", Some("direction: ltr"));
        doc.commit(400., 300.);
        assert_eq!(directions(&doc, nodes), ["ltr"; 4], "a is left-to-right now");
        doc.set_attr(a, "style", Some("direction: rtl"));
        doc.set_class_list(c, "");
        doc.commit(400., 300.);
        assert_eq!(directions(&doc, nodes), ["rtl"; 4], "a is right-to-left, and c has no class");
        doc.set_attr(a, "style", None);
        doc.set_environment(false, 1., false, "en");
        doc.commit(400., 300.);
        assert_eq!(directions(&doc, nodes), ["ltr"; 4], "the page is left-to-right now");
    }
}
