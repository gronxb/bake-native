//! What the boxes of the page cost a commit: a few allocations each when a layout runs, the same however long the page
//! is, and nothing when none runs. The first is the list of children that Taffy makes for a block.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;

use bake_core::node::Node;
use bake_core::style::Transform2D;
use bake_core::tags::Tag;
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

/// Counts the allocations of the test thread that asks for it.
struct CountAllocations;
thread_local! {
    static ALLOCATIONS: Cell<Option<usize>> = const { Cell::new(None) };
}
#[global_allocator]
static ALLOCATOR: CountAllocations = CountAllocations;

// SAFETY: both operations forward the original pointer and layout to System.
unsafe impl GlobalAlloc for CountAllocations {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        ALLOCATIONS.with(|count| count.set(count.get().map(|n| n + 1)));
        System.alloc(layout)
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        System.dealloc(ptr, layout);
    }
}

/// The allocations and the layouts of the sixth of six equal changes.
unsafe fn cost(doc: &mut MockDoc, row: *mut Node, change: unsafe fn(&mut MockDoc, *mut Node, bool)) -> (usize, u64) {
    let mut last = (0, 0);
    for step in 0..6 {
        change(doc, row, step % 2 == 0);
        let layouts = doc.layout_runs;
        ALLOCATIONS.set(Some(0));
        doc.commit(200., 100.);
        last = (ALLOCATIONS.replace(None).unwrap(), doc.layout_runs - layouts);
    }
    last
}

unsafe fn height(doc: &mut MockDoc, row: *mut Node, even: bool) {
    doc.set_attr(row, "style", Some(if even { "height: 10px" } else { "height: 20px" }));
}

unsafe fn view_ref(doc: &mut MockDoc, row: *mut Node, even: bool) {
    doc.set_transform_direct(row, Transform2D { tx: if even { 5. } else { 9. }, ..Transform2D::default() });
    doc.set_opacity_direct(row, if even { 0.5 } else { 0.7 });
}

/// A page with `rows` rows, the last of which changes, and `fixed` boxes that hang on the window. A box with
/// `display: contents` is not in the layout.
unsafe fn costs(css: &str, rows: usize, fixed: usize) -> [(usize, u64); 2] {
    let mut doc = mock_doc();
    doc.load_stylesheet(css);
    let mut row = null_mut();
    for _ in 0..rows {
        row = doc.create_node(Tag::View);
        doc.insert_node(doc.root, row, null_mut());
    }
    for _ in 0..fixed {
        let over = doc.create_node(Tag::View);
        doc.set_attr(over, "style", Some("position: fixed; top: 0; left: 0; width: 5px; height: 5px"));
        doc.insert_node(doc.root, over, null_mut());
    }
    [cost(&mut doc, row, height), cost(&mut doc, row, view_ref)]
}

/// Without a box that hangs on the window each box of the page costs one allocation. Taffy hands such boxes up through
/// the page in lists: four more, and one or two again each time a list doubles.
#[test]
fn what_a_box_of_the_page_costs_does_not_grow_with_the_page() {
    unsafe {
        for (fixed, each) in [(0, 1), (1, 5), (100, 10)] {
            for rows in [10, 1000] {
                let at = format!("{rows} rows, {fixed} fixed boxes");
                let [html_only, html_and_body, all] =
                    ["body, #root { display: contents }", "#root { display: contents }", ""]
                        .map(|css| costs(&format!("body {{ margin: 0 }} {css}"), rows, fixed));
                assert_eq!((html_only[0].1, all[0].1), (1, 1), "one layout, {at}");
                assert_eq!(html_and_body[0].0 - html_only[0].0, each, "body, {at}");
                assert_eq!(all[0].0 - html_and_body[0].0, each, "#root, {at}");
                assert_eq!([html_only[1], html_and_body[1], all[1]], [(0, 0); 3], "ViewRef, {at}");
            }
        }
    }
}
