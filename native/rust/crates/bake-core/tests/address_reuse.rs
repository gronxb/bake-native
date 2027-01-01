//! What the document remembers of a node must go with the node: its address can come back at once.
//!
//! When an address comes back is up to the allocator of the system. Here it is certain: the allocator of this program
//! keeps the one block that the test names, and gives it to the next node.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;

use bake_core::{node::Node, tags::Tag};
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

struct GiveBack;
thread_local! {
    /// The node whose address shall come back.
    static WANTED: Cell<*mut u8> = const { Cell::new(null_mut()) };
    /// Its block, from the time it is freed until the next node is made.
    static KEPT: Cell<*mut u8> = const { Cell::new(null_mut()) };
}
#[global_allocator]
static ALLOCATOR: GiveBack = GiveBack;

const NODE: Layout = Layout::new::<Node>();

// SAFETY: every block comes from System with the layout that it is freed with. The kept one is freed, has the layout of
// a node, and only goes to a request with that layout, once.
unsafe impl GlobalAlloc for GiveBack {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        if layout == NODE {
            let kept = KEPT.replace(null_mut());
            if !kept.is_null() {
                return kept;
            }
        }
        System.alloc(layout)
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        if layout == NODE && ptr == WANTED.get() {
            WANTED.set(null_mut());
            KEPT.set(ptr);
        } else {
            System.dealloc(ptr, layout);
        }
    }
}

unsafe fn baked(doc: &mut MockDoc, parent: *mut Node, name: &str, before: *mut Node) -> *mut Node {
    let node = doc.create_baked_node(Tag::View);
    doc.set_attr(node, "class", Some(name));
    doc.insert_node(parent, node, before);
    node
}

#[test]
fn a_new_parent_at_the_address_of_an_old_one_starts_without_a_past() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(".a:first-child { opacity: 0.5 } .a:nth-last-child(2) { opacity: 0.25 }");
        let root = doc.root;
        let mut came_back = 0;
        for _ in 0..200 {
            let old = baked(&mut doc, root, "list", null_mut());
            let first = baked(&mut doc, old, "a", null_mut());
            (0..7).for_each(|_| _ = baked(&mut doc, old, "a", null_mut()));
            doc.commit(400., 800.);
            baked(&mut doc, old, "a", first);
            WANTED.set(old.cast());
            doc.remove_node(root, old);
            let new: Vec<_> = (0..4).map(|_| baked(&mut doc, root, "list", null_mut())).collect();
            came_back += usize::from(new.contains(&old));
            for &list in &new {
                baked(&mut doc, list, "a", null_mut());
                baked(&mut doc, list, "a", null_mut());
            }
            doc.commit(400., 800.);
            for &list in &new {
                let shown: Vec<_> = (*list).children.iter().map(|&c| (*c).computed.opacity).collect();
                assert_eq!(shown, [0.25, 1.]);
                doc.remove_node(root, list);
            }
        }
        assert!(came_back > 0, "no address came back, so this shows nothing");
    }
}
