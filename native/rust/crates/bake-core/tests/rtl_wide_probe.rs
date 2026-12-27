//! Probe, prints only: the two shortest histories of the new class of the wide run (seeds 507 and 568).
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::{node::Node, tags::Tag};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

unsafe fn add(doc: &mut MockDoc, parent: *mut Node, tag: Tag, style: &str) -> *mut Node {
    let node = doc.create_node(tag);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(parent, node, null_mut());
    node
}

unsafe fn say(what: &str, doc: &mut MockDoc, nodes: &[*mut Node]) {
    let root = doc.root;
    println!("{what}: page range {:?}, page offset {:?}", doc.node_scroll_metrics(root), ((*root).scroll_x, (*root).scroll_y));
    for (i, &node) in nodes.iter().enumerate() {
        println!(
            "  node {i}: rect {:?}, metrics {:?}, far end {}, offset {:?}, direction {}",
            doc.node_rect(node), doc.node_scroll_metrics(node), doc.scroll_left_end(node), ((*node).scroll_x, (*node).scroll_y),
            (*node).computed.inherited.direction,
        );
    }
}

#[test]
fn what_the_wide_run_found() {
    unsafe {
        const FIXED: &str = "position:fixed;left:2px;top:2px";
        for (settings, rtl, scale) in [("rtl 1", true, 1.), ("rtl 1.5", true, 1.5), ("ltr 1.5", false, 1.5)] {
            for overscroll in [None, Some(0.), Some(-30.)] {
                // 507: a plain ScrollView as wide as the page, with a wider child.
                let mut doc = mock_doc();
                let root = doc.root;
                if overscroll.is_none() { doc.set_environment(false, scale, rtl, "en-US") }
                let scroll = add(&mut doc, root, Tag::ScrollView, "");
                let wide = add(&mut doc, scroll, Tag::View, "width:500px;height:400px;flex-shrink:0");
                doc.commit(400., 800.);
                if let Some(x) = overscroll {
                    say(&format!("507 before, then {settings}"), &mut doc, &[scroll, wide]);
                    doc.set_scroll_offset(scroll, x, 0.);
                    doc.set_environment(false, scale, rtl, "en-US");
                    doc.commit(400., 800.);
                }
                say(&format!("507 {settings}, scrolled {overscroll:?}"), &mut doc, &[scroll, wide]);
            }
            for late in [false, true] {
                // 568: only a fixed child, held by the transform of the scroll view.
                let mut doc = mock_doc();
                let root = doc.root;
                if !late { doc.set_environment(false, scale, rtl, "en-US") }
                let row = add(&mut doc, root, Tag::View, "flex-direction:row;flex-wrap:wrap");
                let turned = "transform:translateX(5px) rotate(10deg)";
                let scroll = add(&mut doc, row, Tag::ScrollView, if late { "" } else { turned });
                let fixed = add(&mut doc, scroll, Tag::View, FIXED);
                let text = add(&mut doc, fixed, Tag::Text, "");
                doc.set_text(text, "a");
                if late {
                    doc.set_attr(scroll, "style", Some(turned));
                    doc.set_environment(false, scale, rtl, "en-US");
                }
                doc.commit(400., 800.);
                say(&format!("568 {settings}, late {late}"), &mut doc, &[row, scroll, fixed, text]);
            }
        }
    }
}
