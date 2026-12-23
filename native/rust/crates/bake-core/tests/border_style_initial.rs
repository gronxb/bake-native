//! `border-style` starts as `none`, per side, and a side whose style is `none` or `hidden` has a used
//! width of 0 (CSS Backgrounds 3 §3.3), so it takes no space either. A width alone is no border, a
//! style alone is a `medium` (3px) one.
//!
//! The box is 100px wide with `box-sizing: border-box` and one child, 10px high. The expected numbers
//! are Chromium's for the same box.
#![allow(unsafe_op_in_unsafe_fn)]

use bake_core::{
    doc::Doc,
    node::Node,
    style_keys::{StyleKey, UNIT_POINT},
    tags::Tag,
};
use bake_host::{MockHostConfig, MockViewId};
use std::ptr::null_mut;

type Engine = Doc<MockHostConfig>;

unsafe fn append(doc: &mut Engine, parent: *mut Node) -> *mut Node {
    let node = doc.create_baked_node(Tag::View);
    doc.insert_node(parent, node, null_mut());
    node
}

/// The box's height and the child's x, y, width and height in it.
unsafe fn measure(css: &str, set: impl FnOnce(&mut Engine, *mut Node)) -> (f32, [f32; 4]) {
    let mut doc = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
    doc.load_stylesheet(&format!(
        ".box {{ width: 100px; {css} }} .child {{ height: 10px }}"
    ));
    let root = doc.root;
    let outer = append(&mut doc, root);
    doc.set_class_list(outer, "box");
    set(&mut doc, outer);
    let child = append(&mut doc, outer);
    doc.set_class_list(child, "child");
    doc.commit(320., 480.);
    let frame = |node: *mut Node| {
        doc.host.views[&MockViewId((*node).view as usize)]
            .frame
            .unwrap()
    };
    let c = frame(child);
    (frame(outer).h, [c.x, c.y, c.w, c.h])
}

fn check(css: &str, height: f32, child: [f32; 4]) {
    assert_eq!(unsafe { measure(css, |_, _| {}) }, (height, child), "{css}");
}

#[test]
fn a_width_without_a_style_is_no_border() {
    for css in [
        "border-width: 4px",
        "border-width: 4px; border-style: none",
        "border-width: 4px; border-style: hidden",
        "border-bottom-width: 4px",
        "border: 4px",
    ] {
        check(css, 10., [0., 0., 100., 10.]);
    }
}

#[test]
fn a_width_with_a_style_takes_its_space() {
    check(
        "border-width: 4px; border-style: solid",
        18.,
        [4., 4., 92., 10.],
    );
    check("border: 4px solid", 18., [4., 4., 92., 10.]);
}

#[test]
fn each_side_has_its_own_style() {
    check(
        "border-width: 4px; border-top-style: solid",
        14.,
        [0., 4., 100., 10.],
    );
    check(
        "border-bottom-width: 4px; border-bottom-style: solid",
        14.,
        [0., 0., 100., 10.],
    );
    check(
        "border-width: 4px; border-style: solid; border-left-style: none",
        18.,
        [0., 4., 96., 10.],
    );
    check(
        "border-width: 1px 2px 3px 4px; border-style: solid none dashed hidden",
        14.,
        [0., 1., 100., 10.],
    );
}

#[test]
fn a_style_without_a_width_is_a_medium_border() {
    check("border-style: solid", 16., [3., 3., 94., 10.]);
    check("border-left-style: dashed", 10., [3., 0., 97., 10.]);
}

/// The `style` prop writes the same properties through numeric keys.
#[test]
fn a_width_from_the_style_prop_is_no_border_either() {
    let width = |doc: &mut Engine, node: *mut Node| unsafe {
        doc.set_style(node, StyleKey::BorderWidth, 4., UNIT_POINT);
    };
    unsafe {
        assert_eq!(measure("", width), (10., [0., 0., 100., 10.]));
        assert_eq!(
            measure("border-style: solid", width),
            (18., [4., 4., 92., 10.])
        );
    }
}
