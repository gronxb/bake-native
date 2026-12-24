//! A `List` shrinks in a column or row that is too short, as any flex item does (CSS Flexbox §9.7).
//! The numbers are those of the `List` components in Chromium 159.0.8154.6, started with
//! `--force-device-scale-factor=<scale>`: `tests/style-order/list-height.test.ts` has the pages.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::{
    node::Node,
    style_keys::{StyleKey, UNIT_POINT},
    tags::Tag,
};
use bake_host::*;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const CARD: &str = "height: 108px; border: 1px solid; overflow: hidden";
const HEADER: &str = "height: 40px; flex-shrink: 0";
const ROW: &str = "flex-direction: row; height: 100px";

unsafe fn add(doc: &mut MockDoc, parent: *mut Node, tag: Tag, style: &str) -> *mut Node {
    let node = doc.create_node(tag);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(parent, node, null_mut());
    node
}

/// The size of a `List` of ten rows of 36 px in a box of 300 px, after a view with the style `before`.
fn list_size(scale: f32, around: &str, before: Option<&str>, style: &str) -> [f32; 2] {
    unsafe {
        let mut doc = mock_doc();
        doc.dpr = scale;
        doc.load_stylesheet("body { margin: 0 }");
        let root = doc.root;
        let around = add(&mut doc, root, Tag::View, around);
        if let Some(before) = before {
            add(&mut doc, around, Tag::View, before);
        }
        let list = add(&mut doc, around, Tag::List, style);
        doc.set_style(list, StyleKey::ListItemCount, 10., UNIT_POINT);
        doc.set_style(list, StyleKey::ListItemHeight, 36., UNIT_POINT);
        let slots: Vec<_> = (0..10).map(|_| add(&mut doc, list, Tag::View, "width: 100%; height: 36px")).collect();
        doc.commit(300., 800.);
        for slot in slots {
            assert_eq!(doc.node_rect(slot).h, 36., "a row keeps its height in a List that shrinks");
        }
        let Frame { w, h, .. } = doc.node_rect(list);
        [w, h]
    }
}

/// `expected`: at a scale of 1 and of 2.625.
fn check(around: &str, before: Option<&str>, style: &str, expected: [[f32; 2]; 2]) {
    for (scale, expected) in [1., 2.625].into_iter().zip(expected) {
        let got = list_size(scale, around, before, style);
        let near = got.iter().zip(expected).all(|(got, expected)| (got - expected).abs() < 0.001);
        assert!(near, "{style:?} in {around:?} at {scale}: {got:?}, Chromium {expected:?}");
    }
}

#[test]
fn a_list_as_high_as_its_card_ends_inside_the_border() {
    check(CARD, None, "height: 108px", [[298., 106.], [298.476, 106.476]]);
}

#[test]
fn flex_shrink_zero_keeps_the_height_of_a_list() {
    check(CARD, None, "height: 108px; flex-shrink: 0", [[298., 108.], [298.476, 108.]]);
}

#[test]
fn a_list_below_a_header_takes_what_is_left() {
    check("height: 100px", Some(HEADER), "height: 100px", [[300., 60.]; 2]);
}

#[test]
fn a_list_shrinks_to_its_minimum_height() {
    check("height: 100px", Some(HEADER), "height: 100px; min-height: 80px", [[300., 80.]; 2]);
}

/// It must not go down to nothing: its content is its size before it shrinks.
#[test]
fn a_list_without_a_height_takes_what_is_left() {
    check("height: 100px", Some(HEADER), "", [[300., 60.]; 2]);
}

#[test]
fn a_list_with_a_width_keeps_it_in_a_row_with_room() {
    check(ROW, Some("width: 40px"), "width: 120px", [[120., 100.]; 2]);
}

#[test]
fn a_list_wider_than_its_row_takes_what_is_left() {
    check(ROW, Some("width: 40px; flex-shrink: 0"), "width: 300px", [[260., 100.]; 2]);
}
