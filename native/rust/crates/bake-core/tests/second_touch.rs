//! A touch that lands while the look of the tap before it still shows. The test drives the clock.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::doc::{TouchChange, TouchFacts};
use bake_core::node::Node;
use bake_core::style_keys::HANDLER_PRESS_STATE;
use bake_core::tags::Tag;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const TOUCH: TouchFacts = TouchFacts { mouse: false, stopped_scroll: false, host_can_scroll: false };
const GAPS: [u64; 5] = [0, 1, 75, 149, 150];
const FIRST_LIFT: u64 = 1040;

/// A page that scrolls, with two listening boxes and one that keeps the finger from scrolling.
unsafe fn page() -> (Box<MockDoc>, [*mut Node; 3]) {
    let mut doc = mock_doc();
    doc.load_stylesheet(
        "body { margin: 0 } .box { width: 200px; height: 60px; flex-shrink: 0 } .own { touch-action: none }
         .tall { height: 2000px; flex-shrink: 0 } .box:active { opacity: 0.5 }",
    );
    let root = doc.root;
    let nodes = ["box", "box", "box own", "tall"].map(|class| {
        let node = doc.create_node(Tag::View);
        doc.set_class_list(node, class);
        if class != "tall" {
            doc.set_handlers(node, HANDLER_PRESS_STATE);
        }
        doc.insert_node(root, node, null_mut());
        node
    });
    doc.commit(320., 640.);
    (doc, [nodes[0], nodes[1], nodes[2]])
}

/// In the order a host sends them.
fn note(seen: &mut Vec<(&'static str, *mut Node)>, change: TouchChange) {
    if !change.leave.is_null() {
        seen.push(("out", change.leave));
    }
    if !change.enter.is_null() {
        seen.push(("in", change.enter));
    }
}

/// The host's wake-up, if one was due by `now`.
unsafe fn wake(doc: &mut MockDoc, seen: &mut Vec<(&'static str, *mut Node)>, now: u64) {
    if let Some(due) = doc.touch_deadline().filter(|&due| due <= now) {
        note(seen, doc.touch_tick(due));
    }
}

unsafe fn first_tap(doc: &mut MockDoc, y: f32) -> Vec<(&'static str, *mut Node)> {
    let mut seen = vec![];
    note(&mut seen, doc.touch_down(10., y, 1, 1000, TOUCH));
    note(&mut seen, doc.touch_lift(10., y, FIRST_LIFT));
    seen
}

#[test]
fn a_tap_during_the_look_of_the_tap_before_sends_all_of_its_events() {
    unsafe {
        for gap in GAPS {
            for (from, to) in [(0, 0), (0, 1), (2, 2), (0, 2), (2, 0)] {
                let (mut doc, nodes) = page();
                let (y1, y2) = (10. + 60. * from as f32, 10. + 60. * to as f32);
                let mut seen = first_tap(&mut doc, y1);
                let down = FIRST_LIFT + gap;
                wake(&mut doc, &mut seen, down);
                note(&mut seen, doc.touch_down(10., y2, 1, down, TOUCH));
                assert_eq!(doc.touch_target(), nodes[to], "{gap} ms, {from} to {to}");
                assert!(doc.takes_click(nodes[to]));
                note(&mut seen, doc.touch_lift(10., y2, down + 40));
                wake(&mut doc, &mut seen, down + 400);
                let (first, second) = (nodes[from], nodes[to]);
                assert_eq!(
                    seen,
                    [("in", first), ("out", first), ("in", second), ("out", second)],
                    "{gap} ms, {from} to {to}"
                );
                assert_eq!(doc.touch_deadline(), None);
            }
        }
    }
}

#[test]
fn a_drag_during_the_look_of_the_tap_before_ends_both_presses_once() {
    unsafe {
        for gap in GAPS {
            for from in [0, 2] {
                let (mut doc, nodes) = page();
                let mut seen = first_tap(&mut doc, 10. + 60. * from as f32);
                let down = FIRST_LIFT + gap;
                wake(&mut doc, &mut seen, down);
                // The box keeps the finger from scrolling, so its press shows at once.
                note(&mut seen, doc.touch_down(10., 130., 1, down, TOUCH));
                note(&mut seen, doc.touch_cancel());
                let (first, own) = (nodes[from], nodes[2]);
                assert_eq!(seen, [("in", first), ("out", first), ("in", own), ("out", own)], "{gap} ms, from {from}");
                assert_eq!(doc.touch_deadline(), None);
            }
        }
    }
}

#[test]
fn a_scroll_that_takes_over_the_second_touch_ends_the_first_press_once() {
    unsafe {
        for gap in GAPS {
            for to in [0, 1] {
                // The finger scrolls before its look shows, or after.
                for shown in [false, true] {
                    let (mut doc, nodes) = page();
                    let mut seen = first_tap(&mut doc, 10.);
                    let down = FIRST_LIFT + gap;
                    wake(&mut doc, &mut seen, down);
                    note(&mut seen, doc.touch_down(10., 10. + 60. * to as f32, 1, down, TOUCH));
                    if shown {
                        wake(&mut doc, &mut seen, down + 100);
                    }
                    note(&mut seen, doc.touch_cancel());
                    let mut events = vec![("in", nodes[0]), ("out", nodes[0])];
                    if shown {
                        events.extend([("in", nodes[to]), ("out", nodes[to])]);
                    }
                    assert_eq!(seen, events, "{gap} ms, to {to}, shown {shown}");
                    assert_eq!(doc.touch_deadline(), None);
                }
            }
        }
    }
}

#[test]
fn ten_quick_taps_on_one_node_are_ten_presses() {
    unsafe {
        for gap in GAPS {
            let (mut doc, nodes) = page();
            let (mut seen, mut now) = (vec![], 1000);
            for _ in 0..10 {
                wake(&mut doc, &mut seen, now);
                note(&mut seen, doc.touch_down(10., 10., 1, now, TOUCH));
                assert_eq!(doc.touch_target(), nodes[0]);
                note(&mut seen, doc.touch_lift(10., 10., now + 30));
                now += 30 + gap;
            }
            wake(&mut doc, &mut seen, now + 400);
            assert_eq!(seen, [("in", nodes[0]), ("out", nodes[0])].repeat(10), "{gap} ms");
            assert_eq!(doc.touch_deadline(), None);
        }
    }
}

#[test]
fn a_node_that_its_own_click_removes_gets_nothing_more_and_the_next_tap_works() {
    unsafe {
        for gap in GAPS {
            let (mut doc, nodes) = page();
            let root = doc.root;
            let mut seen = first_tap(&mut doc, 10.);
            doc.remove_node(root, nodes[0]);
            doc.commit(320., 640.);
            assert_eq!(doc.touch_deadline(), None);
            let down = FIRST_LIFT + gap;
            wake(&mut doc, &mut seen, down);
            // The box after it stands in its place.
            note(&mut seen, doc.touch_down(10., 10., 1, down, TOUCH));
            note(&mut seen, doc.touch_lift(10., 10., down + 40));
            wake(&mut doc, &mut seen, down + 400);
            assert_eq!(seen, [("in", nodes[0]), ("in", nodes[1]), ("out", nodes[1])], "{gap} ms");
        }
    }
}
