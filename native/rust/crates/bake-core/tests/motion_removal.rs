//! A row can leave the document while its transition runs, or in the end handler of another row.
//! Neither may leave a pointer to the removed row in the engine.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, tags::Tag};
use std::ffi::c_void;
use support::{MockDoc, mock_doc};

/// Two rows, 400 ms into an 800 ms filter transition.
unsafe fn moving_pair() -> (Box<MockDoc>, [*mut Node; 2]) {
    let mut doc = mock_doc();
    doc.load_stylesheet(".row{width:60px;height:20px;transition:filter 800ms linear}.on{filter:blur(8px)}");
    // Only the tree owns these nodes, so removing one frees it at once.
    let rows = [doc.create_baked_node(Tag::View), doc.create_baked_node(Tag::View)];
    for row in rows {
        doc.insert_node(doc.root, row, std::ptr::null_mut());
        doc.set_class_list(row, "row");
    }
    doc.commit(100., 100.);
    for row in rows {
        doc.set_class_list(row, "row on");
    }
    doc.commit(100., 100.);
    doc.tick_motion_and_flush(0.);
    doc.tick_motion_and_flush(400.);
    assert_eq!(doc.motion.active_count(), 2);
    (doc, rows)
}

#[test]
fn a_row_removed_during_its_transition_is_not_visited_again() {
    unsafe {
        let (mut doc, [first, second]) = moving_pair();
        let before = doc.live_nodes;
        let root = doc.root;
        doc.remove_node(root, first);
        assert_eq!(doc.live_nodes, before - 1);
        assert_eq!(doc.motion.active_count(), 1);
        doc.tick_motion_and_flush(600.);
        assert_eq!((*second).computed.filter_blur, 6.);
        doc.tick_motion_and_flush(800.);
        assert_eq!((*second).computed.filter_blur, 8.);
        assert!(doc.motion.is_empty());
        assert!(!doc.tick_motion_and_flush(810.));
    }
}

struct EndHandler {
    doc: *mut MockDoc,
    first: *mut Node,
    second: *mut Node,
    calls: Vec<*mut Node>,
}

unsafe extern "C" fn remove_second_row(
    ctx: *mut c_void,
    node: *mut Node,
    _is_animation: u8,
    _name: *const u8,
    _len: usize,
    _elapsed_ms: f64,
) {
    let state = &mut *ctx.cast::<EndHandler>();
    state.calls.push(node);
    if node == state.first {
        let doc = &mut *state.doc;
        doc.remove_node(doc.root, state.second);
        // The allocator usually hands out the freed address again. The new row must not get the
        // event of the old one.
        let replacement = doc.create_baked_node(Tag::View);
        doc.insert_node(doc.root, replacement, std::ptr::null_mut());
    }
}

#[test]
fn a_row_removed_by_an_earlier_end_handler_gets_no_event() {
    unsafe {
        let (mut doc, [first, second]) = moving_pair();
        let count = doc.live_nodes;
        let mut handler = EndHandler {
            doc: &mut *doc,
            first,
            second,
            calls: Vec::new(),
        };
        let hooks = doc.hooks_mut();
        hooks.ctx = std::ptr::from_mut(&mut handler).cast();
        hooks.on_motion_end = Some(remove_second_row);
        doc.tick_motion_and_flush(800.);
        assert_eq!(handler.calls, [first]);
        assert_eq!(doc.live_nodes, count);
        assert!(doc.motion.is_empty());
        assert!(!doc.tick_motion_and_flush(810.));
    }
}

#[test]
fn both_rows_get_their_event_when_nothing_is_removed() {
    unsafe extern "C" fn record(
        ctx: *mut c_void,
        node: *mut Node,
        _is_animation: u8,
        _name: *const u8,
        _len: usize,
        _elapsed_ms: f64,
    ) {
        (*ctx.cast::<Vec<*mut Node>>()).push(node);
    }
    unsafe {
        let (mut doc, rows) = moving_pair();
        let mut calls: Vec<*mut Node> = Vec::new();
        let hooks = doc.hooks_mut();
        hooks.ctx = std::ptr::from_mut(&mut calls).cast();
        hooks.on_motion_end = Some(record);
        doc.tick_motion_and_flush(800.);
        assert_eq!(calls, rows);
    }
}
