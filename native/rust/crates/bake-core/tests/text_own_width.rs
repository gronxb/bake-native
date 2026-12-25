//! A box that is as wide as its text has no room to spare: a host that breaks lines itself keeps a line up to 1/64
//! device px wider than its box, and no more. So the frame and the insets that the host gets have to lead back to the
//! whole width, wherever the box is. `LabelInItsOwnBoxTest` has the way from there to the drawn line on Android.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::{node::Node, tags::Tag};
use bake_host::MockViewId;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const SIZE: f32 = 10.7;

unsafe fn add(doc: &mut MockDoc, parent: *mut Node, tag: Tag, style: &str) -> *mut Node {
    let node = doc.create_node(tag);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(parent, node, null_mut());
    node
}

/// The width that the host has for the lines of `node`, in 1/64 device px.
unsafe fn content_units(doc: &MockDoc, node: *mut Node) -> f64 {
    let view = &doc.host.views[&MockViewId((*node).view as usize)];
    let scale = f64::from(doc.dpr);
    let frame = view.frame.expect("the text has a frame");
    // Android rounds both edges to whole pixels.
    let [left, right] = [frame.x, frame.x + frame.w].map(|x| (x * doc.dpr).round());
    let [_, inset_right, _, inset_left] = view.text_runs.as_ref().expect("the text was sent").insets;
    (f64::from(right - left) - (f64::from(inset_left) + f64::from(inset_right)) * scale) * 64.0
}

#[test]
fn a_box_of_its_own_text_has_the_whole_width_wherever_it_is() {
    let mut wrong = vec![];
    let mut seen = 0;
    for scale in [1.0, 1.25, 2.0, 2.625, 3.0] {
        for place in [0, 1_000, 16_000, 100_000, 1_000_000] {
            for (width, gap) in [("3000px", "0.333333px"), ("33.3333%", "0.7px")] {
                unsafe {
                    let mut doc = mock_doc();
                    doc.dpr = scale;
                    doc.load_stylesheet("body { margin: 0 }");
                    let root = doc.root;
                    let far = add(&mut doc, root, Tag::View, &format!(
                        "position: absolute; left: {place}px; top: {place}px; width: 9000px; padding: 0.333333px"
                    ));
                    let row = add(&mut doc, far, Tag::View, &format!(
                        "flex-direction: row; align-items: flex-start; width: {width}; gap: {gap}"
                    ));
                    let labels: Vec<_> = (0..40).map(|i| {
                        let padding = ["0", "0 0.333333px", "0 0.7px 0 8px", "0 8.1px"][i % 4];
                        let node = add(&mut doc, row, Tag::Text, &format!(
                            "display: block; flex-shrink: 0; font-size: {SIZE}px; padding: {padding}"
                        ));
                        let text = format!("{} ok", "x".repeat(1 + i % 13));
                        doc.set_text(node, &text);
                        (node, text.len())
                    }).collect();
                    doc.commit(400., 900.);
                    for (node, letters) in labels {
                        // The mock host has 0.6 of the size for each letter.
                        let text = letters as f64 * f64::from(SIZE) * 0.6 * f64::from(scale) * 64.0;
                        let room = content_units(&doc, node);
                        seen += 1;
                        if room < text - 0.1 || room > text + 1.1 {
                            wrong.push((scale, place, width, letters, room, text));
                        }
                    }
                }
            }
        }
    }
    assert_eq!(seen, 2000);
    assert!(wrong.is_empty(), "{} of {seen} (scale, place, row, letters, room, text): {:?}", wrong.len(), &wrong[..wrong.len().min(8)]);
}
