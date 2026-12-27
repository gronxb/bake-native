//! `getComputedStyle(el).overflow`: the values of the two axes, once if they are equal (CSSOM §6.7.2, CSS Overflow 3 §3.1).
//! Chromium answers a box without the property with `visible`, and one that sets one axis with `hidden auto`.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;

use bake_core::tags::Tag;
use std::ptr::null_mut;
use support::mock_doc;

#[test]
fn the_short_form_of_overflow_has_the_values_of_both_axes() {
    let mut doc = mock_doc();
    for (style, x, y, both) in [
        ("", "visible", "visible", "visible"),
        ("overflow: hidden", "hidden", "hidden", "hidden"),
        ("overflow: auto", "auto", "auto", "auto"),
        ("overflow-x: hidden", "hidden", "auto", "hidden auto"),
        ("overflow-y: hidden", "auto", "hidden", "auto hidden"),
        ("overflow: hidden auto", "hidden", "auto", "hidden auto"),
    ] {
        unsafe {
            let node = doc.create_node(Tag::View);
            doc.set_attr(node, "style", Some(style));
            doc.insert_node(doc.root, node, null_mut());
            doc.commit(390.0, 844.0);
            let read = ["overflowX", "overflowY", "overflow"].map(|prop| doc.computed_style_prop(node, prop));
            assert_eq!(read, [x, y, both], "{style}");
        }
    }
}
