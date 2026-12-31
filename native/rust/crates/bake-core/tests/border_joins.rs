//! Where two sides of a rounded border meet, as the core sends it to the hosts that draw side by side.
//! The expected numbers are worked out by hand: the join is the line from the corner of the border box
//! through the corner of the padding box, up to the inner curve.
#![allow(unsafe_op_in_unsafe_fn)]

#[path = "support/mono.rs"]
mod mono;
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

/// The box items of a text at `place`: "ab ", then the box.
unsafe fn inline_items(scale: f32, place: (f32, f32), width: f32, style: &str, text: &str) -> Vec<PaintItem> {
    let mut doc = mock_doc();
    mono::install(&mut doc);
    doc.dpr = scale;
    let (left, top) = place;
    doc.load_stylesheet(&format!(
        "body {{ margin: 0 }}
         .line {{ display: block; position: absolute; left: {left}px; top: {top}px; width: {width}px; font: 16px/30px FixtureMono }}
         .box {{ {FOUR} {style} }}",
    ));
    let add = |doc: &mut MockDoc, parent: *mut Node, class: &str| {
        let node = doc.create_node(Tag::Text);
        doc.set_class_list(node, class);
        doc.insert_node(parent, node, null_mut());
        node
    };
    let root = doc.root;
    let line = add(&mut doc, root, "line");
    let lead = add(&mut doc, line, "");
    doc.set_text(lead, "ab ");
    let boxed = add(&mut doc, line, "box");
    doc.set_text(boxed, text);
    doc.commit(400., 400.);
    let id = bake_host::MockViewId((*line).view.addr());
    let (items, _) = (*line).paint_span.split_ref(&doc.host.paint[&id]).unwrap();
    items.iter().filter(|item| matches!(item.tag, INLINE_BOX | JOINS)).copied().collect()
}

/// The core rounds a box in a text to whole device pixels. The host draws the rounded one, so its sides have to
/// meet at the curves of that one. The expected ends come only from the size and the radii that the host gets.
#[test]
fn the_sides_of_a_box_in_a_text_meet_where_the_rounded_box_has_its_curves() {
    // Top, right, bottom, left.
    let widths = [1f32, 4., 3., 2.];
    let (mut seen, mut wrong) = (0, Vec::new());
    for scale in [1f32, 1.5, 2., 2.625, 3.] {
        // Whole device pixels, as the core rounds a border.
        let [t, r, b, l] = widths.map(|w| (w * scale).floor() / scale);
        for step in 0..8 {
            let place = (7.1 + step as f32 * 0.13, 20.2 + step as f32 * 0.17);
            for (radius, width, text) in [("999px", 300., "cdefgh"), ("6px", 300., "cdefgh"), ("6px", 70., "cd efg")] {
                let style = format!("border-width: 1px 4px 3px 2px; border-radius: {radius}; padding: 1.3px 5.7px");
                let items = unsafe { inline_items(scale, place, width, &style, text) };
                let parts = if width < 100. { 2 } else { 1 };
                assert_eq!(items.len(), parts * 2, "each part of the box sends its joins");
                for (part, pair) in items.chunks(2).enumerate() {
                    assert_eq!((pair[0].tag, pair[1].tag), (INLINE_BOX, JOINS));
                    let [_, _, w, h] = pair[0].xywh;
                    let whole = |v: f32| (v * scale - (v * scale).round()).abs() < 0.01;
                    assert!(whole(w) && whole(h), "setup failed: {w} x {h} at {scale}");
                    let radii: [f32; 4] = std::array::from_fn(|i| f32::from_bits(pair[0].payload[2 + i]));
                    let got = pair[1].payload.map(f32::from_bits);
                    // A line break takes the right side of the first part and the left side of the last one.
                    let (left, right) = (if part == 0 { l } else { 0. }, if part + 1 == parts { r } else { 0. });
                    for (corner, [x, y]) in [[left, t], [right, t], [right, b], [left, b]].into_iter().enumerate() {
                        let end = [got[corner * 2], got[corner * 2 + 1]];
                        let off = if x == 0. {
                            // The top and the bottom share the open edge between them.
                            let shared = (h - t - b) / 2.;
                            end[0].abs().max((end[1] - shared).abs())
                        } else {
                            // On the line through both corners, and on the inner ellipse.
                            let (rx, ry) = (radii[corner] - x, radii[corner] - y);
                            let on_line = (end[0] * y - end[1] * x).abs();
                            let [u, v] = [1. - end[0] / rx, 1. - end[1] / ry];
                            assert!(rx > 0. && ry > 0. && u > 0. && v > 0., "setup failed: {radii:?}");
                            on_line.max(((u * u + v * v).sqrt() - 1.).abs())
                        };
                        seen += 1;
                        if off > 0.005 {
                            wrong.push(format!("{radius}, part {part} at {place:?}, {scale}: corner {corner}, {end:?}, off {off}"));
                        }
                    }
                }
            }
        }
    }
    assert_eq!(seen, 5 * 8 * (4 + 4 + 8));
    assert!(wrong.is_empty(), "{} of {seen}:\n{}", wrong.len(), wrong.join("\n"));
}
