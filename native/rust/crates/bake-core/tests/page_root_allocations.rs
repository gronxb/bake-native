//! What the boxes of the page cost a commit: nothing, unless a box hangs on the window. Then it is a few allocations each
//! when a layout runs, the same however long the page is. What the boxes paint costs a commit nothing.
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

/// Each box of the page is a block, and Taffy uses the item lists of its blocks again. It hands the
/// boxes that hang on the window up through the page in lists: four, and one or two again each time a list doubles.
#[test]
fn what_a_box_of_the_page_costs_does_not_grow_with_the_page() {
    unsafe {
        for (fixed, each) in [(0, 0), (1, 4), (100, 9)] {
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

unsafe fn words(doc: &mut MockDoc, text: *mut Node, even: bool) {
    doc.set_text(text, if even { "one" } else { "two" });
}

/// A text, a `ViewRef` and a layout in a page whose three boxes all paint, beside the same page without paint.
#[test]
fn what_the_page_paints_adds_nothing_to_a_later_commit() {
    unsafe {
        let paint = "html { background: linear-gradient(#f00, #0f0) } body { background: #fd0 }
            #root { background: #0ff; border-radius: 9px; box-shadow: 0 2px 4px #888; outline: 2px solid #00f }";
        let [plain, painted] = ["", paint].map(|paint| {
            let mut doc = mock_doc();
            doc.load_stylesheet(&format!("body {{ margin: 0 }} {paint}"));
            let [row, text] = [Tag::View, Tag::Text].map(|tag| {
                let node = doc.create_node(tag);
                doc.insert_node(doc.root, node, null_mut());
                node
            });
            doc.set_attr(text, "style", Some("width: 80px; height: 20px"));
            let costs = [cost(&mut doc, text, words), cost(&mut doc, row, view_ref), cost(&mut doc, row, height)];
            (costs, (*doc.root).children.len())
        });
        assert_eq!((plain.1, painted.1), (2, 5), "SETUP: three boxes more");
        assert_eq!(painted.0, plain.0);
        assert_eq!(painted.0.map(|cost| cost.1), [0, 0, 1], "only the height runs a layout");
        assert_eq!(painted.0[1].0, 0, "ViewRef");
    }
}

/// The allocations of the second layout of `depth` nested blocks. Each holds `rows` leaves and the next block, and the
/// innermost leaf changes in between.
fn second_layout(depth: usize, rows: usize) -> usize {
    use taffy::prelude::*;
    let mut tree: TaffyTree<()> = TaffyTree::new();
    let block = Style { display: Display::Block, ..Style::default() };
    let leaf = Style { size: Size { width: auto(), height: length(10.0) }, ..Style::default() };
    let changed = tree.new_leaf(leaf.clone()).unwrap();
    let mut node = changed;
    for _ in 0..depth {
        let mut children: Vec<_> = (0..rows).map(|_| tree.new_leaf(leaf.clone()).unwrap()).collect();
        children.push(node);
        node = tree.new_with_children(block.clone(), &children).unwrap();
    }
    let space = Size { width: AvailableSpace::Definite(400.0), height: AvailableSpace::MaxContent };
    tree.compute_layout(node, space).unwrap();
    tree.set_style(changed, Style { size: Size { width: auto(), height: length(20.0) }, ..leaf }).unwrap();
    ALLOCATIONS.set(Some(0));
    tree.compute_layout(node, space).unwrap();
    let count = ALLOCATIONS.replace(None).unwrap();
    assert_eq!(tree.layout(node).unwrap().size.height, 20.0 + 10.0 * (depth * rows) as f32, "SETUP: laid out again");
    count
}

/// Taffy keeps up to 16 lists with room for 16 items each. What is above that ends with its layout, so that one long
/// page or one deep one holds no memory.
#[test]
fn a_second_layout_of_nested_blocks_allocates_no_lists() {
    for (depth, rows) in [(1, 0), (3, 0), (3, 2), (3, 15), (16, 3)] {
        assert_eq!(second_layout(depth, rows), 0, "{depth} blocks, {rows} rows in each");
    }
    assert!(second_layout(1, 16) > 0, "a list of 17 items is not kept");
    assert!(second_layout(17, 0) > 0, "a seventeenth list is not kept");
}
