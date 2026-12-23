//! `:active` for a touch in and outside something that scrolls. The test drives the clock.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::doc::TouchFacts;
use bake_core::node::Node;
use bake_core::style_keys::HANDLER_PRESS_STATE;
use bake_core::tags::Tag;
use bake_css::ElementState;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const AT_REST: TouchFacts = TouchFacts { mouse: false, stopped_scroll: false, host_can_scroll: false };
const STOPPED: TouchFacts = TouchFacts { stopped_scroll: true, ..AT_REST };
const IN_HOST_SCROLLER: TouchFacts = TouchFacts { host_can_scroll: true, ..AT_REST };
const MOUSE: TouchFacts = TouchFacts { mouse: true, ..AT_REST };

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
    if class.starts_with("tall") || class.starts_with("short") {
        doc.set_handlers(node, HANDLER_PRESS_STATE);
    }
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
    let down = doc.touch_down(10., 10., 1, 1000, facts);
    assert!(!down.commit && down.enter.is_null() && down.wanted);
    assert!(!active(node));
    assert_eq!(doc.touch_deadline(), Some(1100));
    let shown = doc.touch_tick(1100);
    assert_eq!((shown.commit, shown.enter), (true, node));
    assert!(active(node));
    let ended = doc.touch_cancel();
    assert_eq!((ended.commit, ended.leave), (true, node));
    assert!(!active(node));
}

unsafe fn assert_at_once(doc: &mut MockDoc, node: *mut Node, facts: TouchFacts) {
    let shown = doc.touch_down(10., 10., 1, 1000, facts);
    assert_eq!((shown.commit, shown.enter), (true, node));
    assert!(active(node));
    assert_eq!(doc.touch_deadline(), None);
    let lifted = doc.touch_lift(10., 10., 1010);
    assert_eq!((lifted.commit, lifted.leave), (true, node));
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
                assert_at_once(&mut doc, node, MOUSE);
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
        assert!(!down.commit && down.enter.is_null() && !down.wanted);
        assert_eq!(doc.touch_deadline(), None);
        assert!(doc.touch_tick(3000).enter.is_null());
        let up = doc.touch_lift(10., 10., 3000);
        assert!(up.enter.is_null() && up.leave.is_null() && up.outside.is_null() && !active(node));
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
fn a_quick_tap_tells_the_start_at_lift_and_the_end_with_the_look() {
    unsafe {
        let mut doc = page();
        let root = doc.root;
        let scroll = add(&mut doc, root, Tag::View, "scroll");
        let node = add(&mut doc, scroll, Tag::View, "tall");
        doc.commit(320., 640.);
        doc.touch_down(10., 10., 1, 1000, AT_REST);
        let lift = doc.touch_lift(10., 10., 1040);
        assert_eq!((lift.commit, lift.enter, lift.leave), (true, node, null_mut()));
        assert!(active(node));
        let next = doc.touch_down(10., 10., 1, 1100, MOUSE);
        assert_eq!((next.leave, next.enter), (node, node), "a second tap ends the first look first");
        assert!(active(node));
        assert_eq!(doc.touch_lift(10., 10., 1130).leave, node);
        assert!(!active(node));
    }
}

/// A pressable that shows other content while it is pressed keeps its press.
#[test]
fn a_pressable_whose_pressed_content_is_replaced_still_hears_the_end() {
    unsafe {
        let mut doc = page();
        let root = doc.root;
        let button = add(&mut doc, root, Tag::View, "short");
        let label = add(&mut doc, button, Tag::View, "");
        doc.load_stylesheet(".label { width: 200px; height: 60px }");
        doc.set_class_list(label, "label");
        doc.commit(320., 640.);
        assert_eq!(doc.hit_test(10., 10.), label);
        assert_eq!(doc.touch_down(10., 10., 1, 1000, AT_REST).enter, button);
        doc.remove_node(button, label);
        assert_eq!(doc.touch_lift(10., 10., 1400).leave, button);
    }
}

#[test]
fn a_press_no_one_asked_about_tells_no_one() {
    unsafe {
        let mut doc = page();
        let root = doc.root;
        let node = add(&mut doc, root, Tag::View, "");
        doc.load_stylesheet(".plain { width: 200px; height: 60px }");
        doc.set_class_list(node, "plain");
        doc.commit(320., 640.);
        let down = doc.touch_down(10., 10., 1, 1000, AT_REST);
        assert!(!down.commit && !down.wanted && down.enter.is_null());
        assert!(doc.touch_lift(10., 10., 1010).leave.is_null());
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
            let late = doc.touch_tick(5000);
            assert!(late.enter.is_null() && late.leave.is_null());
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
            let slot = if presses { slot } else { null_mut() };
            assert_eq!(doc.touch_tick(1100).enter, slot);
            assert_eq!(doc.touch_lift(10., 10., 1400).leave, slot);
        }
    }
}
