//! A positioned child can be a sibling of its parent on the host. Its pointer and click still
//! start on the path to that parent (DOM event dispatch, #351 §1.15).
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::{
    a11y::BAKE_A11Y_CLICKABLE,
    baked::{HEADER_SIZE, NODE_ROW_SIZE, encode_baked_from_doc, load_baked},
    doc::TouchFacts,
    events::is_focusable,
    layout::host_node_id,
    node::Node,
    style_keys::{HANDLER_POINTER, HANDLER_PRESS, HANDLER_PRESS_STATE},
    tags::Tag,
};
use bake_css::ElementState;
use bake_host::{HostCall, MockViewId, MockViewState};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const BOTH: u32 = HANDLER_POINTER | HANDLER_PRESS;
const RELAY: u32 = 1 << 25; // Host only. The file and logical tree store the app's own listeners.
const CSS: &str = "
    body { margin:0 }
    .card { position:relative; z-index:0; margin:30px 0 0 24px; width:200px; height:160px }
    .outer { width:80px; height:80px }
    .outer:active { background-color:#ff0000 }
    .child { width:40px; height:40px }
    .relative { position:relative }
    .absolute { position:absolute; left:8px; top:8px }
    .fixed { position:fixed; left:32px; top:38px }
    .raised { position:relative; z-index:2 }
    .outside { position:relative; left:100px }
    .off { pointer-events:none }
    .on { pointer-events:auto }
    .faded { opacity:0.5 }
    .scroll { width:80px; height:60px; overflow:scroll }
";

unsafe fn add(doc: &mut MockDoc, parent: *mut Node, class: &str) -> *mut Node {
    let n = doc.create_node(Tag::View);
    doc.set_class_list(n, class);
    doc.insert_node(parent, n, null_mut());
    n
}

struct Page {
    doc: Box<MockDoc>,
    outer: *mut Node,
    child: *mut Node,
}

impl Page {
    unsafe fn new(middle: &str, position: &str, handlers: u32) -> Self {
        let mut doc = mock_doc();
        doc.load_stylesheet(CSS);
        let root = doc.root;
        let card = add(&mut doc, root, "card");
        let outer = add(&mut doc, card, "outer");
        let parent = if middle.is_empty() { outer } else { add(&mut doc, outer, middle) };
        let child = add(&mut doc, parent, &format!("child {position}"));
        doc.set_handlers(outer, handlers);
        doc.commit(320., 480.);
        Self { doc, outer, child }
    }

    unsafe fn view(&self, node: *mut Node) -> &MockViewState {
        &self.doc.host.views[&MockViewId((*node).view as usize)]
    }

    unsafe fn assert_target(&self) {
        let f = self.doc.node_rect(self.child);
        assert_eq!((f.w, f.h), (40., 40.), "SETUP: visible child");
        assert_eq!(self.doc.hit_test(f.x + 20., f.y + 20.), self.child, "SETUP: child wins the hit");
    }

    // The host delivers one event to the nearest listener in its own view hierarchy.
    // The renderer bubbles from that binding along the logical parents.
    unsafe fn native_target(&self, mask: u32) -> *mut Node {
        let mut view = MockViewId((*self.child).view as usize);
        loop {
            if let Some((id, flags)) = self.doc.host.views[&view].handlers {
                if flags & mask != 0 {
                    return self.doc.node_by_id(id.bits());
                }
            }
            let Some((&next, _)) = self.doc.host.views.iter().find(|(_, v)| v.children.contains(&view)) else {
                return null_mut();
            };
            view = next;
        }
    }

    unsafe fn routes(&self) -> [*mut Node; 2] {
        [self.native_target(HANDLER_POINTER), self.native_target(HANDLER_PRESS)]
    }

    unsafe fn attached_to_outer(&self) -> bool {
        self.view(self.outer).children.contains(&MockViewId((*self.child).view as usize))
    }

    unsafe fn commit(&mut self) {
        self.doc.commit(320., 480.);
    }
}

#[test]
fn pointer_down_move_up_cancel_and_click_reach_the_skipped_parent() {
    unsafe {
        let mut missed = Vec::new();
        for (middle, position) in [
            ("", "relative"), ("", "absolute"), ("", "fixed"), ("", "raised"),
            ("", "outside"), ("scroll", "fixed"), ("scroll", "absolute"),
        ] {
            let p = Page::new(middle, position, BOTH);
            p.assert_target();
            assert!((*p.child).applied.lifted.is_some(), "SETUP: {middle} {position}");
            if position == "outside" {
                let f = p.doc.node_rect(p.outer);
                assert!(p.doc.node_rect(p.child).x > f.x + f.w);
            }
            for (event, mask) in [
                ("pointerdown", HANDLER_POINTER), ("pointermove", HANDLER_POINTER),
                ("pointerup", HANDLER_POINTER), ("pointercancel", HANDLER_POINTER), ("click", HANDLER_PRESS),
            ] {
                if p.native_target(mask) != p.child {
                    missed.push((middle, position, event));
                }
            }
        }
        assert!(missed.is_empty(), "missing native routes: {missed:?}");
    }
}

#[test]
fn an_added_then_removed_listener_changes_the_route_in_the_same_commit() {
    unsafe {
        let mut p = Page::new("", "relative", 0);
        p.assert_target();
        let child = p.child;
        assert_eq!(p.routes(), [null_mut(); 2]);
        p.doc.set_handlers(p.outer, BOTH);
        p.commit();
        let added = p.routes();
        p.doc.host.calls.clear();
        p.commit();
        assert!(p.doc.host.calls.iter().all(|c| matches!(c, HostCall::OnCommitEnd)));
        p.doc.set_handlers(p.outer, 0);
        p.commit();
        assert_eq!(p.routes(), [null_mut(); 2]);
        assert_eq!(added, [child; 2]);
    }
}

#[test]
fn moving_the_badge_replaces_the_old_parents_listener() {
    unsafe {
        let mut p = Page::new("", "relative", HANDLER_PRESS);
        let before = p.routes();
        let other = add(&mut p.doc, (*p.outer).parent, "outer");
        p.doc.set_handlers(other, HANDLER_POINTER);
        p.doc.insert_node(other, p.child, null_mut());
        p.commit();
        p.assert_target();
        assert_eq!(p.routes(), [p.child, null_mut()]);
        assert_eq!(before, [null_mut(), p.child]);
        p.doc.insert_node(p.outer, p.child, null_mut());
        p.commit();
        assert_eq!(p.routes(), before);
    }
}

#[test]
fn pointer_events_none_on_a_skipped_parent_allows_its_child_to_bubble() {
    unsafe {
        let mut p = Page::new("", "relative on", BOTH);
        p.doc.set_class_list(p.outer, "outer off");
        p.commit();
        p.assert_target();
        assert_eq!(p.routes(), [p.child; 2]);
    }
}

#[test]
fn only_the_skipped_listeners_are_borrowed() {
    unsafe {
        let mut p = Page::new("", "relative", HANDLER_POINTER);
        let card = (*p.outer).parent;
        p.doc.set_handlers(card, HANDLER_PRESS);
        p.commit();
        assert_eq!(p.routes(), [p.child, card]);
        let id = host_node_id((*p.child).layout_id);
        assert_eq!(p.view(p.child).handlers, Some((id, HANDLER_POINTER)));
        p.doc.set_handlers(p.child, HANDLER_PRESS);
        p.commit();
        assert_eq!(p.view(p.child).handlers, Some((id, BOTH)));
        assert!(is_focusable(p.child));
    }
}

#[test]
fn a_baked_first_screen_rebuilds_the_route_from_just_the_rows_own_handlers() {
    unsafe {
        let page = Page::new("", "relative", BOTH);
        let bytes = encode_baked_from_doc(&page.doc, CSS, 0, 42, 320., 480.);
        let badge = HEADER_SIZE + 2 * NODE_ROW_SIZE;
        assert_eq!(&bytes[badge + 1..badge + 4], &[0, 0, 0]);
        let mut doc = mock_doc();
        load_baked(&mut doc, &bytes, Some(42)).unwrap();
        doc.commit(320., 480.);
        let child = doc.hit_test(44., 50.);
        assert!(!child.is_null() && (*child).applied.lifted.is_some(), "SETUP: hit the badge");
        let outer = (*child).parent;
        let mut p = Page { doc, outer, child };
        let id = host_node_id((*child).layout_id);
        for phase in ["first screen", "listener attached"] {
            if phase == "listener attached" {
                p.doc.set_handlers(outer, BOTH);
                p.commit();
            }
            assert_eq!((*outer).handlers, BOTH);
            assert_eq!((*child).handlers, 0);
            assert_eq!(p.view(child).handlers, Some((id, BOTH | RELAY)), "{phase}");
        }
    }
}

#[test]
fn positioning_the_parent_returns_the_route_to_it() {
    unsafe {
        let mut p = Page::new("", "relative", BOTH);
        let first = p.routes();
        p.doc.set_class_list(p.outer, "outer relative");
        p.commit();
        assert!(p.attached_to_outer());
        assert_eq!(p.routes(), [p.outer; 2]);
        p.doc.set_class_list(p.outer, "outer");
        p.commit();
        assert!(!p.attached_to_outer());
        assert_eq!([first, p.routes()], [[p.child; 2]; 2]);
    }
}

#[test]
fn a_child_returning_to_the_flow_leaves_no_extra_listener() {
    unsafe {
        let mut p = Page::new("", "absolute", BOTH);
        let first = p.routes();
        p.doc.set_class_list(p.child, "child");
        p.commit();
        p.assert_target();
        assert!(p.attached_to_outer());
        assert_eq!(p.routes(), [p.outer; 2]);
        assert_eq!(first, [p.child; 2]);
    }
}

#[test]
fn a_route_is_neither_an_accessible_action_nor_a_focus_stop() {
    unsafe {
        let p = Page::new("", "relative", BOTH);
        assert_eq!((*p.child).handlers, 0);
        assert!(!is_focusable(p.child));
        assert_eq!(p.view(p.child).a11y.as_ref().map_or(0, |a| a.flags & BAKE_A11Y_CLICKABLE), 0);
        assert_eq!(p.routes(), [p.child; 2]);
        assert_eq!(p.view(p.child).handlers.unwrap().1, BOTH | RELAY);
    }
}

#[test]
fn a_child_listener_and_an_unbroken_host_path_need_no_relay() {
    unsafe {
        for (middle, position) in [("", ""), ("faded", "relative"), ("scroll", "relative")] {
            let p = Page::new(middle, position, BOTH);
            p.assert_target();
            assert_eq!(p.routes(), [p.outer; 2], "{middle} {position}");
        }
        let mut p = Page::new("", "relative", BOTH);
        p.doc.set_handlers(p.child, BOTH);
        p.commit();
        assert_eq!(p.routes(), [p.child; 2]);
        assert_eq!(p.view(p.child).handlers, Some((host_node_id((*p.child).layout_id), BOTH)));
        assert!(is_focusable(p.child));
        p.doc.set_class_list(p.child, "child relative off");
        p.commit();
        let f = p.doc.node_rect(p.child);
        assert_eq!(p.doc.hit_test(f.x + 20., f.y + 20.), p.outer);
    }
}

#[test]
fn press_in_and_active_already_follow_the_logical_parent() {
    unsafe {
        let mut p = Page::new("", "outside", HANDLER_PRESS_STATE);
        p.assert_target();
        let f = p.doc.node_rect(p.child);
        let down = p.doc.touch_down(f.x + 20., f.y + 20., 1, 1000, TouchFacts::default());
        assert_eq!(down.enter, p.outer);
        assert!((*p.outer).element_state.contains(ElementState::ACTIVE));
        assert_eq!((*p.child).handlers, 0);
        assert_eq!(p.routes(), [null_mut(); 2]);
        p.doc.touch_cancel();
        assert!(!(*p.outer).element_state.contains(ElementState::ACTIVE));
    }
}

#[test]
fn a_tap_consumed_by_the_relay_still_carries_the_cards_pointer() {
    unsafe {
        let mut p = Page::new("", "relative", HANDLER_PRESS);
        let card = (*p.outer).parent;
        let mask = |p: &Page| p.view(p.child).handlers.unwrap().1;
        assert_eq!(mask(&p), HANDLER_PRESS | RELAY);
        p.doc.set_handlers(card, HANDLER_POINTER);
        p.commit();
        assert_eq!(mask(&p), BOTH | RELAY);
        p.doc.host.calls.clear();
        assert_eq!(p.doc.commit(320., 480.).host_calls, 0);
        assert!(p.doc.host.calls.iter().all(|c| matches!(c, HostCall::OnCommitEnd)));
        p.doc.set_handlers(card, 0);
        p.commit();
        assert_eq!(mask(&p), HANDLER_PRESS | RELAY);
    }
}

#[test]
fn moving_a_relay_between_cards_changes_the_pointer_route() {
    unsafe {
        let mut p = Page::new("", "relative", HANDLER_PRESS);
        let root = p.doc.root;
        let card = add(&mut p.doc, root, "card");
        let row = add(&mut p.doc, card, "outer");
        p.doc.set_handlers(card, HANDLER_POINTER);
        p.doc.set_handlers(row, HANDLER_PRESS);
        p.commit();
        let mask = |p: &Page| p.view(p.child).handlers.unwrap().1;
        assert_eq!(mask(&p), HANDLER_PRESS | RELAY);
        p.doc.insert_node(row, p.child, null_mut());
        p.commit();
        p.assert_target();
        assert_eq!(mask(&p), BOTH | RELAY);
        p.doc.insert_node(p.outer, p.child, null_mut());
        p.commit();
        assert_eq!(mask(&p), HANDLER_PRESS | RELAY);
    }
}

#[test]
fn a_lift_inside_a_lift_keeps_the_pointer_listener_above_both() {
    unsafe {
        let mut p = Page::new("", "relative", HANDLER_PRESS);
        let card = (*p.outer).parent;
        let root = p.doc.root;
        let wrapper = add(&mut p.doc, root, "off");
        p.doc.set_class_list(card, "card on");
        p.doc.set_handlers(wrapper, HANDLER_POINTER);
        p.doc.insert_node(wrapper, card, null_mut());
        p.commit();
        p.assert_target();
        assert!((*card).applied.lifted.is_some() && (*p.child).applied.lifted.is_some());
        assert_eq!(p.view(card).handlers.unwrap().1, HANDLER_POINTER);
        assert_eq!(p.view(p.child).handlers.unwrap().1, BOTH | RELAY);
    }
}

#[test]
fn crossing_the_badge_edge_by_two_pixels_clicks_the_row() {
    use bake_core::press::Press;
    unsafe {
        let mut p = Page::new("", "relative", HANDLER_PRESS);
        let f = p.doc.node_rect(p.child);
        let x = f.x + f.w;
        let y = f.y + 10.;
        for (up, target) in [(x + 1., p.outer), (x - 1., p.child)] {
            assert_eq!(p.doc.hit_test(x - 1., y), p.child);
            assert_eq!(p.doc.hit_test(up, y), target);
            p.doc.touch_step(x - 1., y, 1, 0, 100);
            p.doc.touch_step(up, y, 4, 0, 120);
            let Press::Up { pressed, released } = p.doc.input.press else {
                panic!("no release recorded for the relay");
            };
            assert_eq!(p.doc.click_target(pressed, released), target);
        }
        p.doc.touch_step(x - 1., y, 1, 0, 200);
        p.doc.touch_step(0., 0., 0, 0, 210);
        assert!(p.doc.input.press.pressed().is_none());
    }
}
