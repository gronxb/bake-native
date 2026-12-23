//! What the app wants and what the host reports about the focus (#638).
#![allow(unsafe_op_in_unsafe_fn)]
use bake_core::doc::Doc;
use bake_core::node::{Node, DIRTY_STYLE};
use bake_core::tags::Tag;
use bake_css::ElementState;
use bake_host::{HostCall, MockHostConfig, NativeHostConfig};
use std::ptr::null_mut;

type TestDoc = Box<Doc<MockHostConfig>>;

unsafe fn fields() -> (TestDoc, *mut Node, *mut Node) {
    let mut doc = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
    let [a, b] = [0; 2].map(|_| {
        let field = doc.create_node(Tag::TextInput);
        doc.insert_node(doc.root, field, null_mut());
        field
    });
    doc.commit(320., 480.);
    (doc, a, b)
}

/// The focus commands that the host has got since the last call.
unsafe fn commands(doc: &mut TestDoc, a: *mut Node) -> Vec<(char, bool)> {
    let view_a = MockHostConfig::view_from_raw((*a).view);
    std::mem::take(&mut doc.host.calls)
        .into_iter()
        .filter_map(|call| match call {
            HostCall::SetFocus { view, focused } => Some((if view == view_a { 'a' } else { 'b' }, focused)),
            _ => None,
        })
        .collect()
}

/// Plays the commands as Android does, and reports each focus and blur while the later ones wait.
unsafe fn play(doc: &mut TestDoc, a: *mut Node, b: *mut Node, shown: &mut *mut Node) -> Vec<(char, bool)> {
    let mut log = Vec::new();
    let mut queue = std::collections::VecDeque::from(commands(doc, a));
    while let Some((name, focused)) = queue.pop_front() {
        assert!(log.len() < 20, "endless: {log:?}");
        let node = if name == 'a' { a } else { b };
        if focused == (*shown == node) {
            continue;
        }
        let old = std::mem::replace(shown, if focused { node } else { null_mut() });
        for (moved, gained) in [(old, false), (*shown, true)] {
            if !moved.is_null() {
                log.push((if moved == a { 'a' } else { 'b' }, gained));
                doc.focus_reported(moved, gained);
            }
        }
        queue.extend(commands(doc, a));
    }
    log
}

#[test]
fn focus_and_blur_in_one_turn_end_with_no_focus() {
    unsafe {
        let (mut doc, a, b) = fields();
        doc.focus_node(a, false);
        doc.focus_node(null_mut(), false);
        assert_eq!(play(&mut doc, a, b, &mut null_mut()), [('a', true), ('a', false)]);
        assert!(doc.input.focused.is_null());
    }
}

#[test]
fn the_last_wish_has_the_focus_after_the_late_report_of_an_older_one() {
    unsafe {
        let (mut doc, a, b) = fields();
        doc.focus_node(a, false);
        doc.focus_node(b, false);
        let mut shown = null_mut();
        assert_eq!(play(&mut doc, a, b, &mut shown), [('a', true), ('a', false), ('b', true)]);
        assert_eq!((doc.input.focused, shown), (b, b));
    }
}

#[test]
fn a_report_does_not_undo_a_wish_that_waits_for_its_view() {
    unsafe {
        let (mut doc, a, _) = fields();
        doc.focus_node(a, false);
        let late = doc.create_node(Tag::TextInput);
        doc.insert_node(doc.root, late, null_mut());
        doc.focus_node(late, false);
        doc.focus_reported(a, true);
        assert_eq!(doc.input.focused, late);
        doc.host.calls.clear();
        doc.commit(320., 480.);
        assert_eq!(commands(&mut doc, a), [('a', false), ('b', true)]);
        assert_eq!(doc.input.focused, late);
    }
}

#[test]
fn a_tap_is_known_without_a_command_and_the_next_wish_leaves_the_right_field() {
    unsafe {
        let (mut doc, a, b) = fields();
        doc.focus_reported(a, true);
        doc.focus_reported(a, false);
        doc.focus_reported(b, true);
        doc.focus_reported(a, false); // Late.
        assert_eq!(doc.input.focused, b);
        doc.commit(320., 480.);
        assert_eq!(commands(&mut doc, a), []);
        doc.focus_node(a, false);
        assert_eq!(commands(&mut doc, a), [('b', false), ('a', true)]);
    }
}

#[test]
fn a_repeated_report_makes_no_style_dirty_and_the_focus_ring_stays() {
    unsafe {
        let (mut doc, a, _) = fields();
        doc.focus_reported(a, true);
        assert_ne!((*a).dirty & DIRTY_STYLE, 0, "the first report does change the style");
        doc.commit(320., 480.);
        assert_eq!((*a).dirty & DIRTY_STYLE, 0);
        doc.focus_reported(a, true);
        assert_eq!((*a).dirty & DIRTY_STYLE, 0);
        assert!(doc.input.focus_visible);
        assert!((*a).element_state.contains(ElementState::FOCUS.union(ElementState::FOCUS_VISIBLE)));
    }
}
