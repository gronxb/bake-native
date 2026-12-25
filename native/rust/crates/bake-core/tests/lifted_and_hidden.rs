//! Boxes that the host still shows as they were before they left a layer or were hidden (#1164). A new document
//! with the final styles is the expected result.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;

use bake_core::{node::Node, tags::Tag};
use bake_host::{HostCall, MockViewId, MockViewState};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

unsafe fn node(doc: &mut MockDoc, parent: *mut Node, style: &str) -> *mut Node {
    let node = doc.create_node(Tag::View);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(parent, node, null_mut());
    node
}

unsafe fn view(doc: &MockDoc, node: *mut Node) -> &MockViewState {
    &doc.host.views[&MockViewId((*node).view as usize)]
}

unsafe fn commit(doc: &mut MockDoc) {
    doc.commit(400., 800.);
}

/// Three boxes in each other, with these styles.
unsafe fn nested(styles: [&str; 3]) -> (Box<MockDoc>, [*mut Node; 3]) {
    let mut doc = mock_doc();
    let mut parent = doc.root;
    let nodes = styles.map(|style| {
        parent = node(&mut doc, parent, style);
        parent
    });
    commit(&mut doc);
    (doc, nodes)
}

/// `z-index` lifts the inner box into the view of the scroll box, or of the page. No box moves in the tree.
#[test]
fn a_box_is_in_its_place_when_it_and_the_boxes_around_it_change_at_once() {
    unsafe {
        const SCROLL: &str = "overflow: scroll; height: 100px; margin: 7px";
        const PLAIN: &str = "height: 100px; margin: 7px";
        const CLEAR: &str = "opacity: 0.5; margin: 5px";
        const UP: &str = "position: relative; z-index: 2; top: 3px; height: 5px";
        const DOWN: &str = "position: relative; top: 3px; height: 5px";
        let mut wrong = Vec::new();
        for outer in [[SCROLL, PLAIN], [PLAIN, SCROLL], [SCROLL, SCROLL], [PLAIN, PLAIN]] {
            for middle in [["margin: 5px", "margin: 5px"], ["margin: 5px", CLEAR], [CLEAR, "margin: 5px"]] {
                for inner in [[UP, DOWN], [UP, UP], [DOWN, UP]] {
                    let (mut doc, nodes) = nested([outer[0], middle[0], inner[0]]);
                    let after = [outer[1], middle[1], inner[1]];
                    nodes.iter().zip(after).for_each(|(&node, style)| doc.set_attr(node, "style", Some(style)));
                    commit(&mut doc);
                    let (fresh, expected) = nested(after);
                    if view(&doc, nodes[2]).frame != view(&fresh, expected[2]).frame {
                        wrong.push((outer, middle, inner));
                    }
                }
            }
        }
        assert_eq!(wrong, []);
    }
}

/// A list that takes a row into another column, as plain JavaScript can.
#[test]
fn a_box_is_in_its_place_after_it_moved_out_of_its_layer() {
    unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        let [from, to] = ["margin: 7px", "margin: 7px; opacity: 0.5"].map(|style| node(&mut doc, root, style));
        let moved = node(&mut doc, from, "position: relative; z-index: 1; top: 3px; width: 9px; height: 5px");
        commit(&mut doc);
        doc.insert_node(to, moved, null_mut());
        commit(&mut doc);
        let frame = view(&doc, moved).frame.unwrap();
        assert_eq!((frame.x, frame.y), (0., 3.));
    }
}

/// 1.9047619 px has no exact sum. Each way to the place of a box must give the same last bit.
#[test]
fn a_new_colour_sends_no_frame_at_a_broken_scale() {
    unsafe {
        let mut doc = mock_doc();
        doc.set_environment(false, 2.625, false, "en-US");
        let root = doc.root;
        let outer = node(&mut doc, root, "margin: 5px");
        let fixed = node(&mut doc, outer, "position: fixed; left: 2px; top: 2px; width: 9px; height: 9px");
        commit(&mut doc);
        doc.host.calls.clear();
        doc.set_attr(fixed, "style", Some("position: fixed; left: 2px; top: 2px; width: 9px; height: 9px; opacity: 0.5"));
        commit(&mut doc);
        let frames: Vec<_> = doc.host.calls.iter().filter(|call| matches!(call, HostCall::SetFrame { .. })).collect();
        assert!(frames.is_empty(), "{frames:?}");
    }
}

/// `<View style={{ display: open ? 'flex' : 'none' }}>` around a badge that lost its size while it was hidden.
#[test]
fn a_box_that_was_emptied_while_hidden_is_painted_in_its_new_size() {
    unsafe {
        const BADGE: &str = "box-shadow: 0 0 4px red; width: 50%";
        let build = |width: &str| nested([width, BADGE, "height: 10px"]);
        let (mut doc, [panel, badge, content]) = build("width: 80px");
        doc.set_attr(panel, "style", Some("display: none"));
        commit(&mut doc);
        doc.set_attr(content, "style", Some("height: 0"));
        doc.set_attr(panel, "style", Some("width: 0"));
        commit(&mut doc);
        let words = &doc.host.paint[&MockViewId((*badge).view as usize)];
        let shown: Vec<f32> = words[4..8].iter().map(|&word| f32::from_bits(word)).collect();
        assert_eq!(shown[2..], [0., 0.], "{shown:?}");
    }
}
