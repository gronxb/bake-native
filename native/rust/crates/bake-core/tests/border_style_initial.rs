//! `border-style` starts as `none`, per side, and a side whose style is `none` or `hidden` has a used
//! width of 0 (CSS Backgrounds 3 §3.3), so it takes no space either. A width alone is no border, a
//! style alone is a `medium` (3px) one.
//!
//! The box is 100px wide with `box-sizing: border-box` and one child, 10px high. The expected numbers
//! are Chromium's for the same box.
#![allow(unsafe_op_in_unsafe_fn)]

use bake_core::{
    baked::{encode_baked_from_doc, load_baked},
    doc::Doc,
    node::Node,
    style_keys::{StyleKey, UNIT_POINT, UNIT_UNSET},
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

/// `border` and `border-top` reset what they leave out: the style to `none`, the width to `medium`.
#[test]
fn a_shorthand_resets_what_it_leaves_out() {
    check("border-style: solid; border: 4px", 10., [0., 0., 100., 10.]);
    check("border-width: 8px; border: solid", 16., [3., 3., 94., 10.]);
    check("border: 4px solid; border-top: 2px", 14., [4., 0., 92., 10.]);
    check("border: 4px solid; border-top: solid", 17., [4., 3., 92., 10.]);
}

/// The `style` prop writes the same properties through numeric keys.
const NONE: f64 = 3.;
const SOLID: f64 = 0.;

unsafe fn set(doc: &mut Engine, node: *mut Node, key: StyleKey, value: f64) {
    doc.set_style(node, key, value, UNIT_POINT);
}

fn check_prop(css: &str, prop: &[(StyleKey, f64)], height: f32, child: [f32; 4]) {
    let got = unsafe {
        measure(css, |doc, node| {
            for &(key, value) in prop {
                set(doc, node, key, value);
            }
        })
    };
    assert_eq!(got, (height, child), "{css:?} with {} props", prop.len());
}

#[test]
fn a_width_from_the_style_prop_is_no_border_either() {
    let width = [(StyleKey::BorderWidth, 4.)];
    check_prop("", &width, 10., [0., 0., 100., 10.]);
    check_prop("border-style: none", &width, 10., [0., 0., 100., 10.]);
    check_prop("border-style: solid", &width, 18., [4., 4., 92., 10.]);
}

#[test]
fn a_width_from_the_style_prop_shows_on_the_sides_with_a_style() {
    check_prop(
        "border-top-style: solid",
        &[(StyleKey::BorderWidth, 4.)],
        14.,
        [0., 4., 100., 10.],
    );
}

#[test]
fn a_style_from_the_style_prop_shows_the_width_of_the_stylesheet() {
    let solid = [(StyleKey::BorderStyle, SOLID)];
    check_prop("border-width: 4px", &solid, 18., [4., 4., 92., 10.]);
    check_prop("", &solid, 16., [3., 3., 94., 10.]);
    // Tailwind's base styles.
    check_prop("border: 0 solid", &solid, 10., [0., 0., 100., 10.]);
    let one_side = [(StyleKey::BorderStyle, SOLID), (StyleKey::BorderTopWidth, 1.)];
    check_prop("", &one_side, 14., [3., 1., 94., 10.]);
}

#[test]
fn a_style_of_none_from_the_style_prop_takes_the_space_away() {
    check_prop(
        "border: 4px solid",
        &[(StyleKey::BorderStyle, NONE)],
        10.,
        [0., 0., 100., 10.],
    );
}

/// The style alone changes, so it has to lay the box out again.
#[test]
fn the_border_follows_a_style_that_changes() {
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
        doc.load_stylesheet(
            ".box { width: 100px; border-width: 4px } .on { border-style: solid } .child { height: 10px }",
        );
        let root = doc.root;
        let outer = append(&mut doc, root);
        doc.set_class_list(outer, "box");
        let child = append(&mut doc, outer);
        doc.set_class_list(child, "child");
        let mut height = |doc: &mut Engine| {
            doc.commit(320., 480.);
            doc.host.views[&MockViewId((*outer).view as usize)].frame.unwrap().h
        };
        assert_eq!(height(&mut doc), 10.);
        for _ in 0..2 {
            set(&mut doc, outer, StyleKey::BorderStyle, SOLID);
            assert_eq!(height(&mut doc), 18.);
            set(&mut doc, outer, StyleKey::BorderStyle, NONE);
            assert_eq!(height(&mut doc), 10.);
        }
        doc.set_style(outer, StyleKey::BorderStyle, 0., UNIT_UNSET);
        for (class, expected) in [("box on", 18.), ("box", 10.)] {
            doc.set_class_list(outer, class);
            assert_eq!(height(&mut doc), expected, "{class}");
        }
    }
}

/// A `.baked` file holds the text of its stylesheets, not computed widths, so one written before
/// `border-style` started as `none` is resolved by this engine too: 1px stays 1px.
#[test]
fn a_snapshot_resolves_its_stylesheet_again() {
    const CSS: &str = ".box { width: 100px } .one { border: 1px solid } .bare { border-width: 1px }";
    unsafe {
        for (class, border) in [("box one", 1.), ("box bare", 0.)] {
            let mut source = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
            let root = source.root;
            let outer = append(&mut source, root);
            source.set_class_list(outer, class);
            let bytes = encode_baked_from_doc(&source, CSS, 0, 1, 320., 480.);

            let mut doc = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
            load_baked(&mut doc, &bytes, Some(1)).unwrap();
            doc.commit(320., 480.);
            let outer = (&(*doc.root).children)[0];
            let frame = doc.host.views[&MockViewId((*outer).view as usize)].frame.unwrap();
            assert_eq!(frame.h, 2. * border, "{class}");
        }
    }
}
