//! The rows of a `List` start inside its padding, as in-flow rows do in a scroller (CSS Box Model 3 §4):
//! `padding` moves them and makes them narrower. The row width comes from the layout, the place from the slot.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::{
    style_keys::{StyleKey, UNIT_POINT},
    tags::Tag,
};
use std::ptr::null_mut;
use support::mock_doc;

/// `[x, y, w, h]` of the first two rows of 40 px in a `List` of 300 x 200 at the origin.
fn rows(style: &str, horizontal: bool) -> [[f32; 4]; 2] {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet("body { margin: 0 }");
        let root = doc.root;
        let list = doc.create_node(Tag::List);
        doc.set_attr(list, "style", Some(&format!("width: 300px; height: 200px; {style}")));
        doc.insert_node(root, list, null_mut());
        doc.set_style(list, StyleKey::ListItemCount, 2., UNIT_POINT);
        doc.set_style(list, StyleKey::ListItemHeight, 40., UNIT_POINT);
        doc.set_style(list, StyleKey::ListHorizontal, horizontal.into(), UNIT_POINT);
        let size = if horizontal { "width: 40px; height: 100%" } else { "width: 100%; height: 40px" };
        let slots = [(); 2].map(|_| {
            let slot = doc.create_node(Tag::View);
            doc.set_attr(slot, "style", Some(size));
            doc.insert_node(list, slot, null_mut());
            slot
        });
        doc.commit(300., 800.);
        slots.map(|slot| {
            let r = doc.node_rect(slot);
            [r.x, r.y, r.w, r.h]
        })
    }
}

#[test]
fn a_list_without_padding_starts_at_its_edge() {
    assert_eq!(rows("", false), [[0., 0., 300., 40.], [0., 40., 300., 40.]]);
}

#[test]
fn padding_at_the_sides_moves_the_rows() {
    assert_eq!(rows("padding-left: 16px; padding-right: 32px", false), [[16., 0., 252., 40.], [16., 40., 252., 40.]]);
}

#[test]
fn padding_at_the_top_moves_the_rows_down() {
    assert_eq!(rows("padding-top: 20px; padding-bottom: 40px", false), [[0., 20., 300., 40.], [0., 60., 300., 40.]]);
}

/// The physical sides stay where they are. The logical ones change sides.
#[test]
fn padding_in_a_right_to_left_list() {
    let expected = [[16., 0., 252., 40.], [16., 40., 252., 40.]];
    assert_eq!(rows("direction: rtl; padding-left: 16px; padding-right: 32px", false), expected);
    assert_eq!(rows("direction: rtl; padding-inline-start: 32px; padding-inline-end: 16px", false), expected);
}

#[test]
fn a_border_moves_the_rows_as_padding_does() {
    assert_eq!(rows("border: 2px solid; padding: 10px", false), [[12., 12., 276., 40.], [12., 52., 276., 40.]]);
}

#[test]
fn padding_in_a_horizontal_list() {
    let style = "padding: 20px 32px 40px 16px";
    assert_eq!(rows(style, true), [[16., 20., 40., 140.], [56., 20., 40., 140.]]);
}
