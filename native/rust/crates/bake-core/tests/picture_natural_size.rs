//! PROBE on main: the picture test of #1060.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::{node::Node, tags::Tag};
use bake_host::*;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

fn mock(dpr: f32) -> Box<MockDoc> {
    let mut doc = mock_doc();
    doc.dpr = dpr;
    unsafe { doc.load_stylesheet("body { margin: 0 }") };
    doc
}

unsafe fn add(doc: &mut MockDoc, parent: *mut Node, tag: Tag, style: &str) -> *mut Node {
    let node = doc.create_node(tag);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(parent, node, null_mut());
    node
}

unsafe fn commit(doc: &mut MockDoc) {
    doc.commit(402., 2000.);
}

/// 1/64 device pixels.
fn units(css: f32, scale: f32) -> f64 {
    f64::from(css) * f64::from(scale) * 64.
}

/// An `<img>` of 101x67 px in a flex box 300 px wide with `align-items: flex-start`, in Chromium. The natural width
/// is rounded (17452.8 units at 2.7 are 17453, seen with a ratio of 1/2). The height comes from it and then the
/// width from that height, so at 2.55 the picture is one unit narrower. In a row the height follows once more.
#[test]
fn a_picture_has_the_natural_size_of_chromium() {
    const COLUMN: &str = "flex-direction: column";
    const ROW: &str = "flex-direction: row";
    let rows: [(&str, &str, [[f64; 2]; 4]); 6] = [
        (COLUMN, "", [[6464., 4288.], [12928., 8576.], [16482., 10934.], [17451., 11577.]]),
        (ROW, "", [[6464., 4288.], [12928., 8576.], [16482., 10933.], [17451., 11576.]]),
        (COLUMN, "aspect-ratio: 3/1", [[6462., 2154.], [12927., 4309.], [16482., 5494.], [17451., 5817.]]),
        (ROW, "aspect-ratio: 3/1", [[6462., 2154.], [12927., 4309.], [16482., 5494.], [17451., 5817.]]),
        (COLUMN, "aspect-ratio: 1/2", [[6464., 12928.], [12928., 25856.], [16483., 32966.], [17453., 34906.]]),
        (ROW, "aspect-ratio: 1/2", [[6464., 12928.], [12928., 25856.], [16483., 32966.], [17453., 34906.]]),
    ];
    let mut wrong = Vec::new();
    for (direction, style, expected) in rows {
        for (scale, expected) in [1., 2., 2.55, 2.7].into_iter().zip(expected) {
            unsafe {
                let mut doc = mock(scale);
                let root = doc.root;
                let outer = format!("display: flex; align-items: flex-start; width: 300px; {direction}");
                let outer = add(&mut doc, root, Tag::View, &outer);
                let picture = add(&mut doc, outer, Tag::Image, &format!("display: block; {style}"));
                doc.set_intrinsic_size(picture, 101., 67.);
                commit(&mut doc);
                let rect = doc.node_rect(picture);
                let got = [rect.w, rect.h].map(|v| units(v, scale));
                if got.iter().zip(expected).any(|(got, expected)| (got - expected).abs() >= 0.02) {
                    wrong.push(format!("{direction}; {style} at {scale}: {got:?}, Chromium {expected:?}"));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}
