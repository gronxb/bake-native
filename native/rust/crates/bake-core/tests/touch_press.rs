//! `:active` for a touch in and outside something that scrolls. The test drives the clock.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::doc::TouchFacts;
use bake_core::node::Node;
use bake_core::tags::Tag;
use bake_css::ElementState;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const AT_REST: TouchFacts = TouchFacts { stopped_scroll: false, host_can_scroll: false };
const STOPPED: TouchFacts = TouchFacts { stopped_scroll: true, host_can_scroll: false };
const IN_HOST_SCROLLER: TouchFacts = TouchFacts { stopped_scroll: false, host_can_scroll: true };

const CSS: &str = "
    body { margin: 0 }
    .scroll { display: block; width: 200px; height: 100px; overflow-y: auto }
    .tall { width: 200px; height: 400px }
    .short { width: 200px; height: 60px }
    .fixed-finger { touch-action: none }
    .short:active, .tall:active { opacity: 0.5 }
";

unsafe fn add(doc: &mut MockDoc, parent: *mut Node, tag: Tag, class: &str) -> *mut Node {
    let node = doc.create_node(tag);
    doc.set_class_list(node, class);
    doc.insert_node(parent, node, null_mut());
    node
}

/// A page that does not scroll itself.
unsafe fn page() -> Box<MockDoc> {
    let mut doc = mock_doc();
    doc.load_stylesheet(CSS);
    doc
}

unsafe fn active(node: *mut Node) -> bool {
    (*node).element_state.contains(ElementState::ACTIVE)
}

unsafe fn assert_waits(doc: &mut MockDoc, node: *mut Node, facts: TouchFacts) {
    assert!(!doc.touch_down(10., 10., 1, 1000, facts).commit);
    assert!(!active(node));
    assert_eq!(doc.touch_deadline(), Some(1100));
    let shown = doc.touch_tick(1100);
    assert_eq!((shown.commit, shown.press.started), (true, Some(node)));
    assert!(active(node));
    doc.touch_cancel();
    assert!(!active(node));
}

unsafe fn assert_at_once(doc: &mut MockDoc, node: *mut Node, facts: TouchFacts) {
    let shown = doc.touch_down(10., 10., 1, 1000, facts);
    assert_eq!((shown.commit, shown.press.started), (true, Some(node)));
    assert!(active(node));
    assert_eq!(doc.touch_deadline(), None);
    let lifted = doc.touch_lift(10., 10., 1010);
    assert_eq!((lifted.press.lifted, lifted.press.ended), (Some(node), Some(node)));
    assert!(!active(node));
    assert_eq!(doc.touch_deadline(), None);
}

#[test]
fn the_look_waits_only_where_the_content_can_scroll() {
    unsafe {
        for (content, waits) in [("tall", true), ("short", false)] {
            let mut doc = page();
            let root = doc.root;
            let scroll = add(&mut doc, root, Tag::View, "scroll");
            let node = add(&mut doc, scroll, Tag::View, content);
            doc.commit(320., 640.);
            assert_eq!(doc.hit_test(10., 10.), node);
            if waits {
                assert_waits(&mut doc, node, AT_REST);
            } else {
                assert_at_once(&mut doc, node, AT_REST);
            }
        }
    }
}

#[test]
fn a_scrolling_page_waits_too() {
    unsafe {
        let mut doc = page();
        let root = doc.root;
        let node = add(&mut doc, root, Tag::View, "tall");
        doc.commit(320., 200.);
        assert_waits(&mut doc, node, AT_REST);
    }
}

#[test]
fn an_inner_scroller_that_fits_waits_for_the_one_around_it() {
    unsafe {
        let mut doc = page();
        let root = doc.root;
        let outer = add(&mut doc, root, Tag::View, "scroll");
        let inner = add(&mut doc, outer, Tag::View, "scroll");
        let node = add(&mut doc, inner, Tag::View, "short");
        add(&mut doc, outer, Tag::View, "tall");
        doc.commit(320., 640.);
        assert_eq!(doc.hit_test(10., 10.), node);
        assert_waits(&mut doc, node, AT_REST);
    }
}

#[test]
fn a_finger_that_touch_action_keeps_from_scrolling_does_not_wait() {
    unsafe {
        let mut doc = page();
        let root = doc.root;
        let scroll = add(&mut doc, root, Tag::View, "scroll");
        let node = add(&mut doc, scroll, Tag::View, "tall fixed-finger");
        doc.commit(320., 640.);
        assert_at_once(&mut doc, node, AT_REST);
        assert_at_once(&mut doc, node, IN_HOST_SCROLLER);
    }
}

#[test]
fn a_scroll_view_of_the_app_around_the_root_counts() {
    unsafe {
        let mut doc = page();
        let root = doc.root;
        let node = add(&mut doc, root, Tag::View, "short");
        doc.commit(320., 640.);
        assert_at_once(&mut doc, node, AT_REST);
        assert_waits(&mut doc, node, IN_HOST_SCROLLER);
    }
}

#[test]
fn a_touch_that_stopped_a_fling_is_no_press_for_any_part_of_the_page() {
    unsafe {
        let mut doc = page();
        let root = doc.root;
        let scroll = add(&mut doc, root, Tag::View, "scroll");
        let node = add(&mut doc, scroll, Tag::View, "tall");
        doc.commit(320., 640.);
        let down = doc.touch_down(10., 10., 1, 1000, STOPPED);
        assert!(!down.commit && down.press.started.is_none());
        assert_eq!(doc.touch_deadline(), None);
        assert!(doc.touch_tick(3000).press.started.is_none());
        let up = doc.touch_lift(10., 10., 3000);
        assert!(up.press.lifted.is_none() && up.outside.is_null() && !active(node));
        assert_waits(&mut doc, node, AT_REST);
    }
}

unsafe fn modal(doc: &mut MockDoc) -> *mut Node {
    let root = doc.root;
    let modal = add(doc, root, Tag::Modal, "");
    doc.set_attr(modal, "data-bake-level", Some("1"));
    doc.show_modal(modal);
    modal
}

#[test]
fn a_stopped_fling_does_not_reach_the_outside_of_an_overlay() {
    unsafe {
        for (facts, reaches) in [(AT_REST, true), (STOPPED, false)] {
            let mut doc = page();
            let modal = modal(&mut doc);
            doc.commit(320., 640.);
            assert_eq!(doc.hit_test(10., 10.), modal);
            doc.touch_down(10., 10., 1, 1000, facts);
            assert_eq!(doc.touch_lift(10., 10., 1040).outside, if reaches { modal } else { null_mut() });
        }
    }
}

#[test]
fn a_page_that_scrolls_behind_a_modal_does_not_delay_the_modal() {
    unsafe {
        let mut doc = page();
        let root = doc.root;
        add(&mut doc, root, Tag::View, "tall");
        let modal = modal(&mut doc);
        let node = add(&mut doc, modal, Tag::View, "short");
        doc.commit(320., 200.);
        assert!(doc.node_scroll_metrics(doc.root).1.1 > 0.);
        assert_eq!(doc.hit_test(10., 10.), node);
        assert_at_once(&mut doc, node, AT_REST);
    }
}

#[test]
fn a_node_removed_while_the_look_waits_leaves_no_wake_up() {
    unsafe {
        for quick_tap in [false, true] {
            let mut doc = page();
            let root = doc.root;
            let scroll = add(&mut doc, root, Tag::View, "scroll");
            let node = add(&mut doc, scroll, Tag::View, "tall");
            doc.commit(320., 640.);
            doc.touch_down(10., 10., 1, 1000, AT_REST);
            if quick_tap {
                doc.touch_lift(10., 10., 1040);
            }
            doc.remove_node(scroll, node);
            assert_eq!(doc.touch_deadline(), None);
            let late = doc.touch_tick(5000).press;
            assert!(late.started.is_none() && late.ended.is_none() && late.lifted.is_none());
            assert!(doc.input.active.is_null());
        }
    }
}

#[test]
fn a_list_slot_that_got_another_row_is_not_pressed() {
    unsafe {
        for (row, presses) in [(0, true), (7, false)] {
            let mut doc = page();
            let root = doc.root;
            let list = add(&mut doc, root, Tag::List, "scroll");
            let slot = add(&mut doc, list, Tag::View, "short");
            doc.commit(320., 640.);
            doc.set_list_content_size(list, 200., 4000.);
            doc.set_list_slot_layout(slot, Some(0), 0., 0.);
            assert_eq!(doc.hit_test(10., 10.), slot);
            doc.touch_down(10., 10., 1, 1000, AT_REST);
            assert_eq!(doc.touch_deadline(), Some(1100));
            doc.set_list_slot_layout(slot, None, 0., 0.);
            doc.set_list_slot_layout(slot, Some(row), 0., 0.);
            assert_eq!(doc.touch_deadline(), presses.then_some(1100));
            assert_eq!(doc.touch_tick(1100).press.started, presses.then_some(slot));
            assert_eq!(doc.touch_lift(10., 10., 1400).press.lifted, presses.then_some(slot));
        }
    }
}
