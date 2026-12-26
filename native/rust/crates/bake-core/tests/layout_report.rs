//! Core notes when a commit changes a box that JS observes (#579).
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::node::Node;
use bake_core::style_keys::{HANDLER_LAYOUT, HANDLER_PARENT_LAYOUT};
use bake_core::tags::Tag;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

/// `layout` hears of the place in the page, `parentlayout` of the place inside the parent, and both of the size.
const PAGE: u32 = HANDLER_LAYOUT;
const PARENT: u32 = HANDLER_PARENT_LAYOUT;
const ALL: [u32; 3] = [PAGE, PARENT, PAGE | PARENT];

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
unsafe fn page(handlers: u32) -> (Box<MockDoc>, [*mut Node; 3]) {
    let mut doc = mock_doc();
    doc.load_stylesheet("body { margin: 0 }");
    let root = doc.root;
    let above = view(&mut doc, root, "height: 10px");
    let wrapper = view(&mut doc, root, "height: 50px");
    let watched = view(&mut doc, wrapper, "height: 20px");
    doc.set_handlers(watched, handlers);
    (doc, [above, wrapper, watched])
}

#[test]
fn a_first_layout_and_a_new_size_are_each_noted_once() {
    for handlers in ALL {
        unsafe {
            let (mut doc, [_, _, watched]) = page(handlers);
            assert!(commit(&mut doc), "{handlers}");
            assert!(!commit(&mut doc), "{handlers}");
            doc.set_attr(watched, "style", Some("height: 30px"));
            assert!(commit(&mut doc), "{handlers}");
            assert!(!commit(&mut doc), "{handlers}");
        }
    }
}

/// Something above a container grows and pushes it down. The boxes in the container keep their place inside it.
#[test]
fn a_box_that_moves_with_its_parent_is_noted_only_for_its_place_in_the_page() {
    for (handlers, noted) in [(PAGE, true), (PARENT, false), (PAGE | PARENT, true)] {
        unsafe {
            let (mut doc, [above, _, watched]) = page(handlers);
            commit(&mut doc);
            let (place, count) = (doc.node_layout_frame(watched).y, doc.layout_changes());
            doc.set_attr(above, "style", Some("height: 40px"));
            assert_eq!(commit(&mut doc), noted, "{handlers}");
            assert_eq!(doc.node_rect(watched).y, 40.);
            assert_eq!(doc.node_layout_frame(watched).y, place);
            assert_eq!(doc.layout_changes() - count, u32::from(noted), "{handlers}: one box is noted once");
        }
    }
}

#[test]
fn a_change_that_leaves_every_observed_box_alone_is_not_noted() {
    for handlers in ALL {
        unsafe {
            let (mut doc, [_, wrapper, watched]) = page(handlers);
            commit(&mut doc);
            doc.set_attr(wrapper, "style", Some("height: 90px"));
            assert!(!commit(&mut doc), "{handlers}: a parent that grows below it");
            doc.set_attr(
                watched,
                "style",
                Some("height: 20px; background-color: red; transform: translateX(9px)"),
            );
            assert!(!commit(&mut doc), "{handlers}: color and transform");
            doc.set_handlers(watched, 0);
            doc.set_attr(watched, "style", Some("height: 60px"));
            assert!(!commit(&mut doc), "{handlers}: nobody observes it");
        }
    }
}

/// The box moves inside its parent, and so in the page too.
#[test]
fn a_box_that_moves_in_its_parent_is_noted_once() {
    for handlers in ALL {
        unsafe {
            let (mut doc, [.., watched]) = page(handlers);
            commit(&mut doc);
            let count = doc.layout_changes();
            doc.set_attr(watched, "style", Some("height: 20px; margin-top: 5px"));
            assert!(commit(&mut doc), "{handlers}");
            assert_eq!(doc.layout_changes() - count, 1, "{handlers}: one box is noted once");
        }
    }
}

/// The place inside the parent changes when only the parent moves.
#[test]
fn a_box_that_stays_in_the_page_while_its_parent_moves_is_noted_only_for_its_place_in_the_parent() {
    for (handlers, noted) in [(PAGE, false), (PARENT, true), (PAGE | PARENT, true)] {
        unsafe {
            let (mut doc, [_, wrapper, watched]) = page(handlers);
            commit(&mut doc);
            doc.set_attr(wrapper, "style", Some("height: 50px; margin-top: 15px"));
            doc.set_attr(watched, "style", Some("height: 20px; margin-top: -15px"));
            doc.commit(400., 300.);
            assert_eq!(doc.node_rect(watched).y, 10., "the same place in the page");
            assert_eq!(doc.node_layout_frame(watched).y, -15.);
            assert_eq!(doc.take_layout_report(), noted, "{handlers}");
            assert!(!commit(&mut doc), "{handlers}");
        }
    }
}

/// The page behind a fixed box moves its parent. The box stays, but not its place in the parent.
#[test]
fn a_fixed_box_in_a_parent_that_moves_is_noted_only_for_its_place_in_the_parent() {
    for (handlers, noted) in [(PAGE, false), (PARENT, true), (PAGE | PARENT, true)] {
        unsafe {
            let (mut doc, [above, _, watched]) = page(handlers);
            doc.set_attr(
                watched,
                "style",
                Some("position: fixed; top: 0; left: 0; width: 20px; height: 20px"),
            );
            commit(&mut doc);
            doc.set_attr(above, "style", Some("height: 40px"));
            assert_eq!(commit(&mut doc), noted, "{handlers}");
            let root = doc.root;
            let below = view(&mut doc, root, "height: 10px");
            assert!(!commit(&mut doc), "{handlers}: a sibling");
            doc.set_attr(below, "style", Some("height: 40px"));
            assert!(!commit(&mut doc), "{handlers}: a sibling");
        }
    }
}

/// JS compares the number before and after its listeners. Whoever takes the note leaves the number alone.
#[test]
fn the_number_of_changes_grows_only_with_an_observed_box() {
    unsafe {
        let (mut doc, [above, wrapper, _]) = page(PAGE);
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
        let (mut doc, _) = page(PARENT);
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
    for handlers in ALL {
        unsafe {
            let (mut doc, [.., watched]) = page(handlers);
            doc.set_stylesheet("side", "@media (max-height: 250px) { .side { display: none } }");
            doc.set_attr(watched, "class", Some("side"));
            assert!(commit(&mut doc), "{handlers}");
            doc.commit(400., 200.);
            assert_eq!(doc.node_layout_frame(watched).h, 0.);
            assert!(!doc.take_layout_report(), "{handlers}: hidden");
            assert!(commit(&mut doc), "{handlers}: shown again");
            assert_eq!(doc.node_layout_frame(watched).h, 20.);
        }
    }
}

/// JS hears of a transition from its frames. The commit that starts it still has the old box.
#[test]
fn every_frame_of_a_height_transition_is_noted() {
    unsafe {
        let (mut doc, [.., watched]) = page(PARENT);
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

#[test]
fn a_box_that_leaves_or_enters_a_line_of_text_is_noted_for_its_new_place() {
    for handlers in ALL {
        unsafe {
            let mut doc = mock_doc();
            doc.load_stylesheet("body { margin: 0 }");
            let root = doc.root;
            let (text, chip) = (doc.create_node(Tag::Text), doc.create_node(Tag::Text));
            let line = "display: block; width: 200px; text-align: center";
            doc.set_attr(text, "style", Some(line));
            doc.insert_node(root, text, null_mut());
            doc.set_attr(chip, "style", Some("display: inline-block; width: 20px; height: 20px"));
            doc.set_text(chip, "a");
            doc.insert_node(text, chip, null_mut());
            doc.set_handlers(chip, handlers);
            commit(&mut doc);
            let mut last = doc.node_layout_frame(chip);
            for (step, style) in ["display: flex; flex-direction: row; width: 200px", line].into_iter().enumerate() {
                doc.set_attr(text, "style", Some(style));
                let noted = commit(&mut doc);
                let now = doc.node_layout_frame(chip);
                assert_eq!((now.w, now.h), (last.w, last.h), "step {step}: only the place changes");
                assert_ne!((now.x, now.y), (last.x, last.y), "step {step}: the place changes");
                assert!(noted, "step {step}, handlers {handlers}");
                last = now;
            }
        }
    }
}
