//! No native host draws a CSS `filter`. The build refuses a value that would draw, so one arrives only at run time, and
//! then the property is not there: no picture, no stacking context, no containing block. A value that changes no pixel
//! (`blur(0)`) is accepted and keeps its stacking context (Filter Effects 1, 5).
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::events::paint_children;
use bake_core::node::Node;
use bake_core::tags::Tag;
use support::{MockDoc, mock_doc};

unsafe fn view(doc: &mut MockDoc) -> *mut Node {
    let node = doc.create_node(Tag::View);
    doc.insert_node(doc.root, node, std::ptr::null_mut());
    node
}

/// A box in a stacking context is painted after the box that follows it in the document.
#[test]
fn only_a_filter_that_changes_no_pixel_makes_a_stacking_context() {
    let mut doc = mock_doc();
    unsafe {
        let first = view(&mut doc);
        let second = view(&mut doc);
        for (css, context) in [
            ("filter: blur(8px)", false),
            ("filter: blur(0.4px)", false),
            ("filter: blur(0)", true),
            ("filter: brightness(1.2)", false),
            ("filter: brightness(1)", true),
            ("filter: hue-rotate(90deg)", false),
            ("filter: none", false),
            ("filter: blur(8px); opacity: 0.5", true),
            ("backdrop-filter: blur(8px)", true),
        ] {
            doc.set_attr(first, "style", Some(css));
            doc.commit(240., 240.);
            let order = if context { [second, first] } else { [first, second] };
            assert_eq!(paint_children(doc.root, &doc.overlays), order, "{css}");
        }
    }
}

#[test]
fn a_filter_that_draws_reaches_no_host_and_holds_no_fixed_box() {
    let mut doc = mock_doc();
    unsafe {
        doc.load_stylesheet(".late { filter: blur(3px) drop-shadow(1px 1px 2px red) } .glass { backdrop-filter: blur(3px) }");
        let node = view(&mut doc);
        for (class, holds) in [("", false), ("late", false), ("glass", true), ("glass late", true)] {
            doc.set_class_list(node, class);
            doc.commit(240., 240.);
            assert_eq!((*node).computed.establishes_fixed_cb(), holds, "{class}");
            assert!((*node).applied.visual.is_none_or(|visual| visual.filter_blur == 0.), "{class}");
            assert!((*node).css_computed.as_ref().is_none_or(|css| css.fx.filter.is_empty()), "{class}");
        }
    }
}
