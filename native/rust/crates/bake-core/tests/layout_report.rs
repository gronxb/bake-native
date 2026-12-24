//! Core notes when a commit changes a box that JS observes (#579).
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::node::Node;
use bake_core::style_keys::HANDLER_LAYOUT;
use bake_core::tags::Tag;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

unsafe fn view(doc: &mut MockDoc, parent: *mut Node, style: &str) -> *mut Node {
    let node = doc.create_node(Tag::View);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(parent, node, null_mut());
    node
}

unsafe fn commit(doc: &mut MockDoc) -> bool {
    doc.commit(400., 300.);
    doc.take_layout_report()
}

/// A page with a box above a wrapper, and an observed box in the wrapper.
unsafe fn page() -> (Box<MockDoc>, [*mut Node; 3]) {
    let mut doc = mock_doc();
    doc.load_stylesheet("body { margin: 0 }");
    let root = doc.root;
    let above = view(&mut doc, root, "height: 10px");
    let wrapper = view(&mut doc, root, "height: 50px");
    let watched = view(&mut doc, wrapper, "height: 20px");
    doc.set_handlers(watched, HANDLER_LAYOUT);
    (doc, [above, wrapper, watched])
}

#[test]
fn a_first_layout_and_a_new_size_are_each_noted_once() {
    unsafe {
        let (mut doc, [_, _, watched]) = page();
        assert!(commit(&mut doc));
        assert!(!commit(&mut doc));
        doc.set_attr(watched, "style", Some("height: 30px"));
        assert!(commit(&mut doc));
        assert!(!commit(&mut doc));
    }
}

/// The frame of the observed box inside its parent stays the same.
#[test]
fn a_box_that_moves_with_its_parent_is_noted() {
    unsafe {
        let (mut doc, [above, ..]) = page();
        commit(&mut doc);
        doc.set_attr(above, "style", Some("height: 40px"));
        assert!(commit(&mut doc));
    }
}

#[test]
fn a_change_that_leaves_every_observed_box_alone_is_not_noted() {
    unsafe {
        let (mut doc, [_, wrapper, watched]) = page();
        commit(&mut doc);
        doc.set_attr(wrapper, "style", Some("height: 90px"));
        assert!(!commit(&mut doc), "a parent that grows below it");
        doc.set_attr(
            watched,
            "style",
            Some("height: 20px; background-color: red; transform: translateX(9px)"),
        );
        assert!(!commit(&mut doc), "color and transform");
        doc.set_handlers(watched, 0);
        doc.set_attr(watched, "style", Some("height: 60px"));
        assert!(!commit(&mut doc), "nobody observes it");
    }
}

/// `onParentLayout` tells the box inside its parent, and that changes when only the parent moves.
#[test]
fn a_box_that_stays_in_the_page_while_its_parent_moves_is_noted() {
    unsafe {
        let (mut doc, [_, wrapper, watched]) = page();
        commit(&mut doc);
        doc.set_attr(wrapper, "style", Some("height: 50px; margin-top: 15px"));
        doc.set_attr(watched, "style", Some("height: 20px; margin-top: -15px"));
        doc.commit(400., 300.);
        assert_eq!(doc.node_rect(watched).y, 10., "the same place in the page");
        assert_eq!(doc.node_layout_frame(watched).y, -15.);
        assert!(doc.take_layout_report());
        assert!(!commit(&mut doc));
    }
}

/// The page behind a fixed box moves its parent. The box stays, but not its place in the parent.
#[test]
fn a_fixed_box_in_a_parent_that_moves_is_noted_and_a_sibling_that_grows_is_not() {
    unsafe {
        let (mut doc, [above, _, watched]) = page();
        doc.set_attr(
            watched,
            "style",
            Some("position: fixed; top: 0; left: 0; width: 20px; height: 20px"),
        );
        commit(&mut doc);
        doc.set_attr(above, "style", Some("height: 40px"));
        assert!(commit(&mut doc));
        let root = doc.root;
        let below = view(&mut doc, root, "height: 10px");
        assert!(!commit(&mut doc));
        doc.set_attr(below, "style", Some("height: 40px"));
        assert!(!commit(&mut doc));
    }
}

/// JS compares the number before and after its listeners. Whoever takes the note leaves the number alone.
#[test]
fn the_number_of_changes_grows_only_with_an_observed_box() {
    unsafe {
        let (mut doc, [above, wrapper, _]) = page();
        let new = doc.layout_changes();
        commit(&mut doc);
        let laid_out = doc.layout_changes();
        assert_ne!(laid_out, new);
        assert!(!doc.take_layout_report(), "taken by the commit above");
        doc.set_attr(wrapper, "style", Some("height: 90px"));
        doc.commit(400., 300.);
        assert_eq!(doc.layout_changes(), laid_out);
        doc.set_attr(above, "style", Some("height: 40px"));
        doc.commit(400., 300.);
        assert_ne!(doc.layout_changes(), laid_out);
    }
}

#[test]
fn the_note_waits_until_somebody_takes_it() {
    unsafe {
        let (mut doc, _) = page();
        doc.commit(400., 300.);
        doc.commit(400., 300.);
        assert!(doc.take_layout_report());
        assert!(!doc.take_layout_report());
    }
}

/// JS tells the app nothing about a box without a size, and nothing about one that comes back unchanged. So hiding
/// is not noted, and showing again is: the box may have another size by then.
#[test]
fn a_box_that_the_screen_size_hides_is_noted_when_it_comes_back() {
    unsafe {
        let (mut doc, [.., watched]) = page();
        doc.set_stylesheet("side", "@media (max-height: 250px) { .side { display: none } }");
        doc.set_attr(watched, "class", Some("side"));
        assert!(commit(&mut doc));
        doc.commit(400., 200.);
        assert_eq!(doc.node_layout_frame(watched).h, 0.);
        assert!(!doc.take_layout_report(), "hidden");
        assert!(commit(&mut doc), "shown again");
        assert_eq!(doc.node_layout_frame(watched).h, 20.);
    }
}

/// JS hears of a transition from its frames. The commit that starts it still has the old box.
#[test]
fn every_frame_of_a_height_transition_is_noted() {
    unsafe {
        let (mut doc, [.., watched]) = page();
        // The parent is 50 px high and would squeeze a taller box.
        doc.set_attr(watched, "style", Some("flex-shrink: 0; height: 20px; transition: height 200ms linear"));
        commit(&mut doc);
        doc.set_attr(watched, "style", Some("flex-shrink: 0; height: 120px; transition: height 200ms linear"));
        assert!(!commit(&mut doc), "the start");
        for (now, height) in [(0., 20.), (50., 45.), (100., 70.), (200., 120.)] {
            doc.tick_motion_and_flush(now);
            assert_eq!(doc.node_layout_frame(watched).h, height);
            assert_eq!(doc.take_layout_report(), now > 0., "{now} ms");
        }
        assert!(doc.motion.is_empty());
    }
}
