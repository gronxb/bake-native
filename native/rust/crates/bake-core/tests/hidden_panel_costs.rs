//! What a change in a panel costs while the panel stays hidden: the way up to the root and back, not the panel.
#![allow(unsafe_op_in_unsafe_fn)]
#[path = "support/marks.rs"]
mod marks;
mod support;

use bake_core::{
    node::{DIRTY_INHERIT, DIRTY_RESTYLE_SUBTREE, DIRTY_STYLE, Node},
    tags::Tag,
};
use std::{
    alloc::{GlobalAlloc, Layout, System},
    cell::Cell,
    ptr::null_mut,
};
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

const BOXES: usize = 1000;

#[derive(Clone, Copy, Debug, PartialEq)]
enum Change { Text, FixedText, Class }

#[derive(Clone, Copy, Debug, PartialEq)]
struct Cost { visited: u32, styles: usize, layouts: u64, allocations: usize, host_calls: u32, lost_marks: usize }

/// Nodes that ask for a new style. A rule for what is below one adds these in the commit.
unsafe fn asks_for_a_style(node: *const Node) -> usize {
    let own = (*node).dirty & (DIRTY_STYLE | DIRTY_INHERIT | DIRTY_RESTYLE_SUBTREE) != 0;
    (*node).children.iter().map(|&child| asks_for_a_style(child)).sum::<usize>() + usize::from(own)
}

/// The eighth of eight equal changes in a panel of `BOXES` boxes: root > panel > row > words, and the others beside the row.
unsafe fn cost(change: Change, hidden: bool) -> Cost {
    let mut doc: Box<MockDoc> = mock_doc();
    doc.set_stylesheet("test", ".gone { display: none } .fixed { width: 90px; height: 20px } .open .word { color: #00aa00 }");
    let [panel, row, words] = [Tag::View, Tag::View, Tag::Text].map(|tag| doc.create_node(tag));
    doc.set_class_list(panel, if hidden { "gone" } else { "" });
    doc.set_class_list(words, if change == Change::FixedText { "word fixed" } else { "word" });
    doc.set_text(words, "0");
    let root = doc.root;
    for (parent, child) in [(root, panel), (panel, row), (row, words)] {
        doc.insert_node(parent, child, null_mut());
    }
    for _ in 0..BOXES {
        let other = doc.create_node(Tag::View);
        doc.insert_node(panel, other, null_mut());
    }
    doc.commit(400., 800.);
    let mut last = None;
    for turn in 1..=8 {
        match change {
            Change::Text | Change::FixedText => doc.set_text(words, ["8", "9"][turn % 2]),
            Change::Class => doc.set_class_list(row, ["", "open"][turn % 2]),
        }
        let (styles, layouts) = (asks_for_a_style(root), doc.layout_runs);
        ALLOCATIONS.set(Some(0));
        let stats = doc.commit(400., 800.);
        let allocations = ALLOCATIONS.replace(None).unwrap();
        last = Some(Cost { visited: stats.nodes_visited, styles, layouts: doc.layout_runs - layouts, allocations, host_calls: stats.host_calls, lost_marks: marks::unreachable_marks(root).len() });
    }
    last.unwrap()
}

#[test]
fn a_change_in_a_hidden_panel_costs_its_way_up_and_no_more_than_on_the_screen() {
    println!("a node has {} bytes", size_of::<Node>());
    let mut wrong = Vec::new();
    for change in [Change::Text, Change::FixedText, Change::Class] {
        let [shown, hidden] = [false, true].map(|hidden| unsafe { cost(change, hidden) });
        println!("{change:?}\n  shown  {shown:?}\n  hidden {hidden:?}");
        // The root, the panel, the row and the words. Only a new class asks for a style.
        let styles = usize::from(change == Change::Class);
        if hidden.visited > 4 || hidden.styles != styles || hidden.host_calls != 0 || hidden.lost_marks != 0
            || hidden.layouts > shown.layouts || hidden.allocations > shown.allocations
        {
            wrong.push(format!("{change:?}: {hidden:?}"));
        }
    }
    assert_eq!(wrong, [""; 0]);
}
