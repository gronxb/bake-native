//! A node can leave the document while its transition runs, in the commit of the frame that ends it, or
//! in the end handler of another node. None of these may leave a pointer to the freed node in use.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{doc::Doc, node::Node, tags::Tag};
use std::ffi::c_void;
use support::{MockDoc, mock_doc};

const CSS: &str = "
    .row{width:60px;height:20px;opacity:0;transition:opacity 800ms linear}
    .row.on{opacity:1}
    .marked::before{content:'';width:10px;height:10px;opacity:0;transition:opacity 800ms linear}
    .marked.on::before{opacity:1}";

/// Two nodes with the given classes, 400 ms into an 800 ms transition each.
unsafe fn moving_pair(classes: [&str; 2]) -> (Box<MockDoc>, [*mut Node; 2]) {
    let mut doc = mock_doc();
    doc.load_stylesheet(CSS);
    let root = doc.root;
    let nodes = [doc.create_node(Tag::View), doc.create_node(Tag::View)];
    for (node, class) in nodes.into_iter().zip(classes) {
        doc.insert_node(root, node, std::ptr::null_mut());
        doc.set_class_list(node, class);
    }
    doc.commit(100., 100.);
    for (node, class) in nodes.into_iter().zip(classes) {
        doc.set_class_list(node, &format!("{class} on"));
    }
    doc.commit(100., 100.);
    doc.tick_motion_and_flush(0.);
    doc.tick_motion_and_flush(400.);
    assert_eq!(doc.motion.active_count(), 2);
    (doc, nodes)
}

struct EndHandler {
    doc: *mut MockDoc,
    /// The node to free in the first event, or null when the frame's own commit frees `freed`.
    remove: *mut Node,
    freed: *mut Node,
    /// The new node in the memory of `freed`.
    replacement: *mut Node,
    calls: Vec<*mut Node>,
}

unsafe extern "C" fn reuse_freed_memory(
    ctx: *mut c_void,
    node: *mut Node,
    _is_animation: u8,
    _name: *const u8,
    _len: usize,
    _elapsed_ms: f64,
) {
    let state = &mut *ctx.cast::<EndHandler>();
    state.calls.push(node);
    if state.calls.len() > 1 {
        return;
    }
    let doc = &mut *state.doc;
    let root = doc.root;
    if !state.remove.is_null() {
        doc.remove_node(root, state.remove);
        Doc::release_node_async(state.remove);
        doc.commit(100., 100.);
    }
    if doc.owns_node(state.freed) {
        return;
    }
    // The allocator gives the memory back at once or after a few nodes.
    if let Some(next) = (0..10_000)
        .map(|_| doc.create_baked_node(Tag::View))
        .find(|&next| next == state.freed)
    {
        doc.insert_node(root, next, std::ptr::null_mut());
        doc.commit(100., 100.);
        state.replacement = next;
    }
}

/// Ends both transitions and checks that only `first` gets an event.
unsafe fn finish(doc: &mut MockDoc, first: *mut Node, remove: *mut Node, freed: *mut Node) {
    let mut state = EndHandler {
        doc,
        remove,
        freed,
        replacement: std::ptr::null_mut(),
        calls: Vec::new(),
    };
    let hooks = doc.hooks_mut();
    hooks.ctx = std::ptr::from_mut(&mut state).cast();
    hooks.on_motion_end = Some(reuse_freed_memory);
    doc.tick_motion_and_flush(800.);
    // Without a new node at the freed address the test proves nothing.
    assert_eq!(
        state.replacement, freed,
        "no new node in the memory of the freed one"
    );
    assert_eq!(
        state.calls,
        [first],
        "the new node got the event of the freed one"
    );
    assert_eq!((*freed).dirty, 0);
    assert_eq!((*freed).computed.opacity, 1.);
    assert!(doc.motion.is_empty());
}

#[test]
fn a_row_removed_during_its_transition_is_not_visited_again() {
    unsafe {
        let (mut doc, [first, second]) = moving_pair(["row", "row"]);
        let root = doc.root;
        doc.remove_node(root, first);
        Doc::release_node_async(first);
        assert_eq!(doc.drain_release_queue(), 1);
        assert_eq!(doc.motion.active_count(), 1);
        doc.tick_motion_and_flush(600.);
        assert_eq!((*second).computed.opacity, 0.75);
        doc.tick_motion_and_flush(800.);
        assert_eq!((*second).computed.opacity, 1.);
        assert!(doc.motion.is_empty());
        assert!(!doc.tick_motion_and_flush(810.));
    }
}

#[test]
fn a_row_removed_by_an_earlier_end_handler_gets_no_event() {
    unsafe {
        let (mut doc, [first, second]) = moving_pair(["row", "row"]);
        finish(&mut doc, first, second, second);
    }
}

#[test]
fn a_generated_box_freed_by_the_commit_of_its_last_frame_gets_no_event() {
    unsafe {
        let (mut doc, [first, second]) = moving_pair(["row", "marked"]);
        let before = (&(*second).children)[0];
        assert!((*before).is_generated());
        // The style change waits for the commit inside the next frame, which frees the ::before box.
        doc.set_class_list(second, "");
        finish(&mut doc, first, std::ptr::null_mut(), before);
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
        let (mut doc, rows) = moving_pair(["row", "row"]);
        let mut calls: Vec<*mut Node> = Vec::new();
        let hooks = doc.hooks_mut();
        hooks.ctx = std::ptr::from_mut(&mut calls).cast();
        hooks.on_motion_end = Some(record);
        doc.tick_motion_and_flush(800.);
        assert_eq!(calls, rows);
    }
}
