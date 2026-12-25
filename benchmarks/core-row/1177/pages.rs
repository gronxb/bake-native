//! The changes of `1176/pages.rs`, only counted: the steps of the sibling search and the allocations. See rules.md.
use crate::{
    Page,
    support::{MockDoc, mock_doc},
};
use bake_core::{doc::Doc, node::Node, tags::Tag};
use std::{
    alloc::{GlobalAlloc, Layout, System},
    cell::Cell,
    ptr::null_mut,
};

/// Counts the allocations of the thread that asks for it.
struct CountAllocations;
thread_local! {
    static ALLOCATIONS: Cell<Option<u64>> = const { Cell::new(None) };
}
#[global_allocator]
static ALLOCATOR: CountAllocations = CountAllocations;

// SAFETY: both forward the pointer and the layout to System. A realloc is an alloc and a dealloc here.
unsafe impl GlobalAlloc for CountAllocations {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        let _ = ALLOCATIONS.try_with(|count| count.set(count.get().map(|n| n + 1)));
        System.alloc(layout)
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        System.dealloc(ptr, layout);
    }
}

/// Nothing is timed here.
pub const PAGES: &[Page] = &[];

const YELLOW: u32 = 0xffffff00;
/// The steps of the sibling search so far. Only a program that counts has a number here: `countPatch` in row.mjs replaces this line.
const STEPS: fn() -> u64 = || 0;

unsafe fn list(rule: &str) -> (Box<MockDoc>, *mut Node) {
    let mut doc = mock_doc();
    doc.load_stylesheet(&format!(".row {{ height: 14px }} {rule} {{ background-color: #ffff00 }}"));
    let list = doc.create_node(Tag::View);
    doc.insert_node(doc.root, list, null_mut());
    (doc, list)
}

unsafe fn rows(doc: &mut MockDoc, count: usize) -> Vec<*mut Node> {
    (0..count)
        .map(|_| {
            let row = doc.create_node(Tag::View);
            doc.set_class_list(row, "row");
            row
        })
        .collect()
}

/// The first row is yellow and no other one is.
unsafe fn check(rows: &[*mut Node]) {
    for (i, &row) in rows.iter().enumerate() {
        assert_eq!((*row).computed.background_color == YELLOW, i == 0, "WRONG STYLES: row {i} of {}", rows.len());
    }
}

/// From the first old row out to the end of the commit with the new ones: for each change the steps and the allocations.
unsafe fn replace(count: usize, warm: usize, times: usize) -> Vec<(u64, u64)> {
    let (mut doc, list) = list(".row:first-child");
    let mut old = rows(&mut doc, count);
    old.iter().for_each(|&row| doc.insert_node(list, row, null_mut()));
    doc.commit(400., 800.);
    check(&old);
    let mut all = Vec::new();
    for n in 0..warm + times {
        let new = rows(&mut doc, count);
        let steps = STEPS();
        ALLOCATIONS.with(|n| n.set(Some(0)));
        old.iter().for_each(|&row| doc.remove_node(list, row));
        new.iter().for_each(|&row| doc.insert_node(list, row, null_mut()));
        doc.commit(400., 800.);
        let allocations = ALLOCATIONS.with(|n| n.take()).unwrap();
        let steps = STEPS() - steps;
        check(&new);
        if n >= warm {
            all.push((steps, allocations));
        }
        // The old rows are freed outside the clock.
        old.into_iter().for_each(|row| Doc::release_node_async(row));
        doc.commit(400., 800.);
        old = new;
    }
    all
}

/// The most and the fewest of 5 changes.
pub unsafe fn count() {
    for rows in [100, 1000] {
        let (steps, allocations): (Vec<u64>, Vec<u64>) = replace(rows, 3, 5).into_iter().unzip();
        for (what, all) in [("rows", steps), ("allocations", allocations)] {
            println!("COUNT {what}-{rows} {} {}", all.iter().max().unwrap(), all.iter().min().unwrap());
        }
    }
}

pub unsafe fn once() {}
