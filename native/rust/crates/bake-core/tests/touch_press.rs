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
        assert!(doc.content_height() > 200.);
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
        let mut doc = page();
        let root = doc.root;
        let scroll = add(&mut doc, root, Tag::View, "scroll");
        let node = add(&mut doc, scroll, Tag::View, "tall");
        doc.commit(320., 640.);
        doc.touch_down(10., 10., 1, 1000, AT_REST);
        doc.remove_node(scroll, node);
        assert_eq!(doc.touch_deadline(), None);
        let late = doc.touch_tick(5000);
        assert!(late.enter.is_null() && late.leave.is_null());
        assert!(doc.input.active.is_null());
    }
}

/// The nodes around it heard the start at lift, so they are owed one end, at the usual time.
#[test]
fn a_node_removed_after_a_quick_tap_leaves_the_end_to_the_node_around_it() {
    unsafe {
        let mut doc = page();
        let root = doc.root;
        let scroll = add(&mut doc, root, Tag::View, "scroll");
        doc.set_handlers(scroll, HANDLER_PRESS_STATE);
        let node = add(&mut doc, scroll, Tag::View, "tall");
        doc.commit(320., 640.);
        assert!(doc.touch_down(10., 10., 1, 1000, AT_REST).enter.is_null());
        let lift = doc.touch_lift(10., 10., 1040);
        assert_eq!((lift.enter, lift.leave), (node, null_mut()));
        doc.remove_node(scroll, node);
        assert!(doc.input.active.is_null());
        assert_eq!(doc.touch_deadline(), Some(1190));
        let early = doc.touch_tick(1189);
        assert!(early.enter.is_null() && early.leave.is_null());
        let end = doc.touch_tick(1190);
        assert_eq!((end.enter, end.leave), (null_mut(), scroll));
        assert_eq!(doc.touch_deadline(), None);
        let late = doc.touch_tick(5000);
        assert!(late.enter.is_null() && late.leave.is_null());
    }
}

/// A phone answers `hover: none`, so nothing would take away a `:hover` that a finger left behind.
#[test]
fn a_finger_never_hovers() {
    unsafe {
        for (content, steps) in [("tall", [1040, 1100, 1700]), ("short", [1001, 1100, 1700])] {
            for (ends, lifts) in [("lifts", true), ("scrolls or is canceled", false)] {
                // It ends before its press shows, when it just shows, and as a long press.
                for end in steps {
                    let mut doc = page();
                    let root = doc.root;
                    let scroll = add(&mut doc, root, Tag::View, "scroll");
                    let node = add(&mut doc, scroll, Tag::View, content);
                    doc.load_stylesheet(".tall:hover, .short:hover, .scroll:hover { opacity: 0.25 }");
                    doc.commit(320., 640.);
                    let looks = |doc: &mut MockDoc, when: &str| {
                        doc.commit(320., 640.);
                        assert!(doc.input.hovered.is_null(), "{content}, {when}, {ends} at {end}");
                        for node in [root, scroll, node] {
                            assert!(!(*node).element_state.contains(ElementState::HOVER), "{content}, {when}");
                            assert_ne!((*node).computed.opacity, 0.25, "{content}, {when}");
                        }
                    };
                    doc.touch_down(10., 10., 1, 1000, AT_REST);
                    looks(&mut doc, "down");
                    doc.touch_tick(end);
                    looks(&mut doc, "held");
                    if lifts {
                        doc.touch_lift(10., 10., end);
                    } else {
                        doc.touch_cancel();
                    }
                    looks(&mut doc, "ended");
                    doc.touch_tick(end + 1000);
                    looks(&mut doc, "later");
                }
            }
        }
    }
}

#[test]
fn a_quick_tap_whose_whole_chain_is_removed_owes_no_one_an_end() {
    unsafe {
        let mut doc = page();
        let root = doc.root;
        let scroll = add(&mut doc, root, Tag::View, "scroll");
        let row = add(&mut doc, scroll, Tag::View, "tall");
        let node = add(&mut doc, row, Tag::View, "short");
        doc.commit(320., 640.);
        doc.touch_down(10., 10., 1, 1000, AT_REST);
        assert_eq!(doc.touch_lift(10., 10., 1040).enter, node);
        doc.remove_node(root, scroll);
        assert_eq!(doc.touch_deadline(), None);
        let late = doc.touch_tick(5000);
        assert!(late.enter.is_null() && late.leave.is_null());
        assert!(doc.input.active.is_null());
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
            assert_eq!(doc.takes_click(list), presses);
        }
    }
}

/// New data puts another row in a slot that keeps its number. The renderer says so on the slot.
#[test]
fn a_row_that_new_data_replaced_takes_the_rest_of_the_touch_with_it() {
    unsafe {
        for held_ms in [40, 99, 100, 700] {
            let mut doc = page();
            let root = doc.root;
            let list = add(&mut doc, root, Tag::List, "scroll");
            let slot = add(&mut doc, list, Tag::View, "");
            let row = add(&mut doc, slot, Tag::View, "short");
            // After the list: in it, this would lie on the row.
            let beside = add(&mut doc, root, Tag::View, "short");
            doc.commit(320., 640.);
            doc.set_list_content_size(list, 200., 4000.);
            doc.set_list_slot_layout(slot, Some(0), 0., 0.);
            assert_eq!(doc.hit_test(10., 10.), row);
            doc.touch_down(10., 10., 1, 1000, AT_REST);
            doc.touch_tick(1000 + held_ms);
            assert_eq!(active(row), held_ms >= 100);
            assert!(doc.takes_click(row));

            doc.set_attr(slot, "data-bake-row-change", Some("1"));
            assert!(!active(row) && !active(slot) && !active(list));
            let up = doc.touch_lift(10., 10., 2000);
            assert_eq!((up.enter, up.leave), (null_mut(), if held_ms >= 100 { row } else { null_mut() }));
            assert!(!doc.takes_click(row) && !doc.takes_click(list), "no click for the new row or around it");
            assert!(doc.takes_click(beside));
            assert_eq!(doc.touch_deadline(), Some(2150));
            doc.touch_tick(2150);
            assert!(doc.takes_click(row), "a later click, also one from accessibility, is a new one");
            assert_eq!(doc.touch_deadline(), None);

            doc.touch_down(10., 10., 1, 3000, AT_REST);
            assert_eq!(doc.touch_lift(10., 10., 3040).enter, row);
            assert!(doc.takes_click(row));
        }
    }
}
