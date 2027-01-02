//! A grid without children is a leaf for the layout, and its tracks cost no allocation once a layout has run.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;

use bake_core::tags::Tag;
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::ptr::null_mut;
use support::mock_doc;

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

/// The allocations of a commit that gives the box around 50 boxes of this style another width, after five others, and how
/// high one of them is then.
unsafe fn cost(style: &str) -> (usize, f32) {
    let mut doc = mock_doc();
    doc.load_stylesheet(&format!("body {{ margin: 0 }} .e {{ flex-shrink: 0; {style} }}"));
    let (root, panel) = (doc.root, doc.create_node(Tag::View));
    doc.insert_node(root, panel, null_mut());
    let mut last = null_mut();
    for _ in 0..50 {
        last = doc.create_node(Tag::View);
        doc.set_class_list(last, "e");
        doc.insert_node(panel, last, null_mut());
    }
    let mut count = 0;
    for step in 0..6 {
        // A width of before would find the last layout in the cache.
        doc.set_attr(panel, "style", Some(&format!("width: {}px", 200 + 8 * step)));
        ALLOCATIONS.set(Some(0));
        doc.commit(280., 160.);
        count = ALLOCATIONS.replace(None).unwrap();
    }
    (count, (*last).applied.frame.unwrap().h)
}

#[test]
fn the_tracks_of_a_grid_without_children_allocate_nothing() {
    unsafe {
        let (plain, _) = cost("min-height: 5px");
        for (style, height) in [
            ("grid-template-columns: 1fr 1fr; grid-template-rows: 2px 3px", 5.),
            ("grid-template-rows: 2px 3px; row-gap: 4px", 9.),
            ("grid-template-columns: repeat(auto-fill, 20px); grid-template-rows: repeat(3, 2px)", 6.),
            ("grid-template-columns: [a] 10px [b] 20px [c]; grid-template-rows: [d] 7px [e]", 7.),
            ("grid-template-areas: 'a b' 'c d'; grid-auto-rows: 3px", 6.),
        ] {
            assert_eq!(cost(&format!("display: grid; {style}")), (plain, height), "{style}");
        }
    }
}
