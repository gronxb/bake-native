//! How many bytes a removed page keeps while JavaScript holds its nodes. `--nocapture` prints them.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;

use bake_core::{
    doc::Doc,
    node::Node,
    style::StyleComputed,
    style_keys::{StyleKey, UNIT_POINT},
    tags::Tag,
};
use bake_host::MockHostConfig;
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

/// Counts the bytes that each thread has: what another test frees or takes does not matter.
struct CountBytes;
thread_local! {
    static BYTES: Cell<isize> = const { Cell::new(0) };
}
#[global_allocator]
static ALLOCATOR: CountBytes = CountBytes;

fn count(bytes: isize) {
    // A thread that ends frees memory after its counter is gone.
    let _ = BYTES.try_with(|b| b.set(b.get() + bytes));
}

// SAFETY: both operations forward the original pointer and layout to System.
unsafe impl GlobalAlloc for CountBytes {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        count(layout.size() as isize);
        System.alloc(layout)
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        count(-(layout.size() as isize));
        System.dealloc(ptr, layout);
    }
}

const ROWS: usize = 1000;
const NODES: usize = 2 * ROWS + 1;

/// A list of rows with one line of text each. JavaScript holds each node, as React does.
unsafe fn open(doc: &mut MockDoc, held: &mut Vec<*mut Node>) -> *mut Node {
    let top = doc.create_node(Tag::View);
    held.push(top);
    for i in 0..ROWS {
        let row = doc.create_node(Tag::View);
        doc.set_class_list(row, "row");
        doc.set_style(row, StyleKey::PaddingTop, 8., UNIT_POINT);
        let label = doc.create_node(Tag::Text);
        doc.set_class_list(label, "label");
        doc.set_attr(label, "data-kind", Some("title"));
        doc.set_text(label, &format!("Row {i} of a page that goes away"));
        doc.insert_node(row, label, null_mut());
        doc.insert_node(top, row, null_mut());
        held.extend([row, label]);
    }
    doc.insert_node(doc.root, top, null_mut());
    doc.commit(320., 480.);
    top
}

#[test]
fn a_removed_page_keeps_little_more_than_its_nodes() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(".row { background-color: #eef6ff } .label { font-size: 16px; font-family: One, Two }");
        // Tables and caches that stay with the document grow for the first page.
        let mut held = Vec::with_capacity(8 * NODES);
        for _ in 0..2 {
            let top = open(&mut doc, &mut held);
            doc.remove_node(doc.root, top);
            held.drain(..).for_each(|n| Doc::release_node_async(n));
            doc.commit(320., 480.);
            doc.host = MockHostConfig::new();
        }
        assert_eq!(doc.live_nodes, 1);

        let empty = BYTES.get();
        let bytes = |doc: &mut MockDoc| {
            // What the recording host wrote down is not measured.
            doc.host = MockHostConfig::new();
            BYTES.get() - empty
        };
        let top = open(&mut doc, &mut held);
        let shown = bytes(&mut doc);
        doc.remove_node(doc.root, top);
        doc.commit(320., 480.);
        let removed = bytes(&mut doc);
        held.drain(..).for_each(|n| Doc::release_node_async(n));
        doc.commit(320., 480.);
        let released = bytes(&mut doc);

        let node = size_of::<Node>();
        let row = |bytes: isize| bytes / ROWS as isize;
        println!(
            "a node alone: {node} bytes, {} of them its computed style. A row of two nodes: shown {}, removed and held {}, released {}",
            size_of::<StyleComputed>(), row(shown), row(removed), row(released),
        );
        let nodes = (NODES * node) as isize;
        assert!(shown > nodes + nodes / 8, "SETUP: {shown} bytes for {nodes} of nodes");
        // Two pointers a node, for the tables that find it.
        let tables = (NODES * 2 * size_of::<usize>()) as isize;
        assert!(removed <= nodes + tables, "{removed} bytes for {nodes} of nodes");
        assert!(released <= tables, "{released}");
    }
}
