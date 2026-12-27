//! Not for a merge. Prints what `getComputedStyle` gets from the core.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;

use bake_core::tags::Tag;
use std::ptr::null_mut;
use support::mock_doc;

#[test]
fn print_computed_styles() {
    let mut doc = mock_doc();
    unsafe {
        doc.load_stylesheet(
            ".both { overflow: hidden } .x { overflow-x: hidden } .auto { overflow: auto } .refused { container-type: inline-size; perspective: 100px; will-change: transform; contain: paint }",
        );
        for class in ["", "both", "x", "auto", "refused"] {
            let node = doc.create_node(Tag::View);
            doc.set_class_list(node, class);
            doc.insert_node(doc.root, node, null_mut());
            doc.commit(390.0, 844.0);
            for prop in ["overflow", "overflowX", "overflowY", "containerType", "perspective", "willChange", "contain"] {
                println!("PROBE class={class:?} {prop}={:?}", doc.computed_style_prop(node, prop));
            }
        }
    }
}
