//! Where two sides of a rounded border meet, as the core sends it to the hosts that draw side by side.
//! The expected numbers are worked out by hand: the join is the line from the corner of the border box
//! through the corner of the padding box, up to the inner curve.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::node::Node;
use bake_core::tags::Tag;
use bake_host::paint::*;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

/// The tag of the item: for each corner, clockwise from the top left, how far the join goes beyond
/// the corner of the padding box, x and y, both towards the middle.
const JOINS: u32 = 14;

unsafe fn paint(css: &str) -> (Vec<PaintItem>, Box<MockDoc>) {
    let mut doc = mock_doc();
    doc.load_stylesheet(css);
    let node: *mut Node = doc.create_node(Tag::View);
    doc.set_class_list(node, "box");
    let root = doc.root;
    doc.insert_node(root, node, null_mut());
    doc.commit(400., 400.);
    let id = bake_host::MockViewId((*node).view.addr());
    let (items, _) = (*node).paint_span.split_ref(&doc.host.paint[&id]).unwrap();
    (items.to_vec(), doc)
}

fn joins(css: &str) -> Vec<[f32; 8]> {
    let (items, _doc) = unsafe { paint(css) };
    assert!(
        items.iter().any(|item| item.tag == BORDER),
        "setup failed: no border in {css}"
    );
    items
        .iter()
        .filter(|item| item.tag == JOINS)
        .map(|item| item.payload.map(f32::from_bits))
        .collect()
}

fn assert_joins(css: &str, want: [f32; 8]) {
    let got = joins(css);
    assert_eq!(got.len(), 1, "{css}");
    assert!(
        got[0].iter().zip(want).all(|(a, b)| (a - b).abs() < 0.01),
        "{css}: got {:?}, want {want:?}",
        got[0]
    );
}

const FOUR: &str = "border-style:solid;border-color:red green blue magenta;";

#[test]
fn a_rounded_border_of_several_colors_says_where_its_sides_meet() {
    // 45 degrees into a circle of radius 20: 20 - 20 / sqrt(2).
    assert_joins(
        &format!(
            ".box {{width:80px;height:40px;{FOUR}border-width:10px;border-radius:30px;box-sizing:content-box}}"
        ),
        [5.858; 8],
    );
    // The inner curve of each corner is an ellipse of its own, 40 - width on each axis.
    assert_joins(
        &format!(
            ".box {{width:140px;height:108px;{FOUR}border-width:4px 16px 8px 24px;border-radius:40px;box-sizing:content-box}}"
        ),
        [10.967, 1.828, 13.761, 3.440, 10.709, 5.355, 9.174, 3.058],
    );
    // 3 - 4 - 5: beyond the corner (3, 2) the ellipse 3 x 4 is met at (1.2, 0.8).
    assert_joins(
        &format!(
            ".box {{width:34px;height:26px;{FOUR}border-width:2px 3px;border-radius:6px;box-sizing:content-box}}"
        ),
        [1.2, 0.8, 1.2, 0.8, 1.2, 0.8, 1.2, 0.8],
    );
}

#[test]
fn a_side_without_a_border_leaves_its_corners_to_the_neighbors() {
    // No right side: the top and the bottom share that edge at half its height, 30 of 60, which is 20
    // beyond their own width of 10.
    assert_joins(
        &format!(
            ".box {{width:90px;height:40px;{FOUR}border-width:10px 0 10px 10px;border-radius:30px 0 0 30px;box-sizing:content-box}}"
        ),
        [5.858, 5.858, 0., 20., 0., 20., 5.858, 5.858],
    );
}

#[test]
fn a_border_drawn_in_one_piece_or_with_square_corners_sends_no_joins() {
    for css in [
        ".box {width:80px;height:40px;border:10px solid red;border-radius:30px}".to_string(),
        format!(".box {{width:80px;height:40px;{FOUR}border-width:10px}}"),
        // Hosts draw these with a stroke that must stay in the straight strip of its side.
        ".box {width:80px;height:40px;border:10px dashed;border-color:red green;border-radius:30px}".to_string(),
        ".box {width:80px;height:40px;border:10px dotted;border-color:red green;border-radius:30px}".to_string(),
    ] {
        assert!(joins(&css).is_empty(), "{css}");
    }
}
