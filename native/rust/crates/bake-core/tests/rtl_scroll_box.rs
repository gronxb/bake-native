//! Probe, red on purpose: where the content of a right-to-left scroll box is, and whether an offset of its range shows it.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::{node::Node, tags::Tag};
use bake_host::HostCall;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

unsafe fn add(doc: &mut MockDoc, parent: *mut Node, tag: Tag, style: &str) -> *mut Node {
    let node = doc.create_node(tag);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(parent, node, null_mut());
    node
}

const ROW: &str = "width:600px;height:50px;flex-shrink:0";
const CARD: &str = "width:200px;height:50px;flex-shrink:0";
/// `(what, the tag, its style, its content, the left edge of the last child at the start and at the far end)`. The numbers
/// are Chromium 159.0.8154.6, from the left edge of the box.
type Case = (&'static str, Tag, &'static str, &'static [&'static str], f32, f32);
const CASES: [Case; 8] = [
    ("ScrollView, one wide row", Tag::ScrollView, "overflow:scroll", &[ROW], -400., 0.),
    ("overflow auto", Tag::View, "overflow:auto", &[ROW], -400., 0.),
    ("horizontal ScrollView, 3 cards", Tag::ScrollView, "overflow:scroll;flex-direction:row", &[CARD; 3], -400., 0.),
    ("left-to-right in a right-to-left page", Tag::ScrollView, "overflow:scroll;direction:ltr", &[ROW], 0., -400.),
    ("overflow hidden", Tag::View, "overflow:hidden", &[ROW], -400., 0.),
    ("content that fits", Tag::ScrollView, "overflow:scroll", &["width:100px;height:50px;flex-shrink:0"], 100., 100.),
    ("padding 10", Tag::ScrollView, "overflow:scroll;padding:10px", &[ROW], -410., 10.),
    ("align-items center", Tag::ScrollView, "overflow:scroll;align-items:center", &[ROW], -200., 0.),
];

#[test]
fn the_content_of_a_right_to_left_box_can_be_reached() {
    unsafe {
        let mut wrong = Vec::new();
        for nested in [false, true] {
            for (what, tag, style, children, start, end) in CASES {
                let mut doc = mock_doc();
                doc.set_environment(false, 1., true, "ar");
                let root = doc.root;
                let around = if nested {
                    add(&mut doc, root, Tag::ScrollView, "overflow:scroll;width:300px;height:200px;flex-shrink:0")
                } else {
                    root
                };
                let scroll = add(&mut doc, around, tag, &format!("{style};width:200px;height:100px;flex-shrink:0"));
                let children: Vec<_> = children.iter().map(|style| add(&mut doc, scroll, Tag::View, style)).collect();
                doc.commit(400., 300.);
                let left = (**children.last().unwrap()).applied.frame.unwrap().x;
                let offset = (*scroll).scroll_x;
                let ((width, _), (range, _)) = doc.node_scroll_metrics(scroll);
                let told: Vec<_> = doc.host.calls.iter().filter_map(|call| match call {
                    HostCall::SetScrollTo { x, .. } => Some(*x),
                    _ => None,
                }).collect();
                // The end of the range that the box does not start at.
                let far = if offset == 0. { range } else { 0. };
                let is = (left - offset, left - far);
                if is != (start, end) {
                    wrong.push(format!(
                        "{what}, nested {nested}: left edge {is:?}, Chromium {:?}; frame x {left}, offset {offset}, range 0 to {range}, scrollWidth {width}, told {told:?}",
                        (start, end),
                    ));
                }
            }
        }
        assert!(wrong.is_empty(), "{} of 16:\n{}", wrong.len(), wrong.join("\n"));
    }
}
