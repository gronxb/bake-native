//! An animation ends in the frame whose commit takes its box away: nobody hears of a box that is gone.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;

use bake_core::{node::Node, tags::Tag};
use std::{alloc::{GlobalAlloc, Layout, System}, ffi::c_void, ptr::null_mut};
use support::mock_doc;

/// The memory of a node that is gone is all zero and never used again. Who still reads it finds a node in the tree, which
/// is wrong each time and not only when other data is there by then.
struct ZeroedNodes;

#[global_allocator]
static MEMORY: ZeroedNodes = ZeroedNodes;

unsafe impl GlobalAlloc for ZeroedNodes {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        System.alloc(layout)
    }

    unsafe fn dealloc(&self, at: *mut u8, layout: Layout) {
        if layout == Layout::new::<Node>() {
            at.write_bytes(0, layout.size());
        } else {
            System.dealloc(at, layout);
        }
    }
}

#[derive(Default)]
struct Heard {
    nodes: Vec<usize>,
}

unsafe extern "C" fn on_motion_end(ctx: *mut c_void, node: *mut Node, _: u8, _: *const u8, _: usize, _: f64) {
    (*ctx.cast::<Heard>()).nodes.push(node as usize);
}

/// The color of the text has an end in the frame, and a paragraph with a new color needs a commit. In this commit the
/// container is narrow, which takes `::before` away, and the animation of `::before` ended in the same frame.
#[test]
fn a_generated_box_that_goes_in_the_commit_of_a_frame_has_no_end_of_its_animation() {
    for narrow in [false, true] {
        let mut heard = Heard::default();
        let mut doc = mock_doc();
        unsafe {
            let hooks = doc.hooks_mut();
            hooks.ctx = std::ptr::from_mut(&mut heard).cast();
            hooks.on_motion_end = Some(on_motion_end);
            doc.set_stylesheet(
                "page",
                "@keyframes ink { from { color: red } to { color: blue } }
                 .t { animation: ink 50ms linear } .c { container-type: inline-size; width: 300px } .c.narrow { width: 100px }
                 .s::before { content: 'x'; animation: ink 50ms linear }
                 @container (max-width: 150px) { .s::before { content: none } }",
            );
            let page = doc.root;
            let mut add = |parent: *mut Node, tag: Tag, class: &str, text: &str| {
                let node = doc.create_node(tag);
                doc.set_class_list(node, class);
                if !text.is_empty() {
                    doc.set_text(node, text);
                }
                doc.insert_node(parent, node, null_mut());
                node
            };
            let root = add(page, Tag::View, "", "");
            let text = add(root, Tag::Text, "t", "");
            add(text, Tag::Text, "", "one ");
            add(text, Tag::Text, "", "two");
            let container = add(root, Tag::View, "c", "");
            let part = add(container, Tag::Text, "s", "");
            add(part, Tag::Text, "", "words");
            doc.commit(320., 480.);
            let before = (&(*part).children)[0];
            assert!((*before).generated.is_some(), "SETUP: ::before");
            doc.tick_motion_and_flush(0.);
            doc.tick_motion_and_flush(10.);
            assert!(heard.nodes.is_empty(), "SETUP: nothing ended yet");
            if narrow {
                doc.set_class_list(container, "c narrow");
            }
            doc.tick_motion_and_flush(100.);
            assert_eq!((&(*part).children).iter().any(|&c| (*c).generated.is_some()), !narrow, "SETUP: ::before");
            let all = if narrow { vec![text as usize] } else { vec![text as usize, before as usize] };
            assert_eq!(heard.nodes, all, "narrow {narrow}");
        }
    }
}
