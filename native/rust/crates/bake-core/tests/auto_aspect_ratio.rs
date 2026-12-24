//! Chromium keeps every length as a whole number of 1/64 device pixels, and so does the core's layout.
//! Numbers named "Chromium" were read in Chromium 159.0.8154.6, started with
//! `--force-device-scale-factor=<scale>`.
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

/// With `auto`, the ratio beside it counts only until the picture is known: then the natural one does. An `<svg>` with
/// a `viewBox` knows its ratio from the start. Before: `<img>` whose file has not come. In 1/64 device px.
#[test]
fn an_auto_aspect_ratio_gives_way_to_the_natural_one_as_in_chromium() {
    const WIDE: &str = "width: 200px; aspect-ratio: auto 3/1";
    let after = [[6464., 4288.], [12928., 8576.], [17451., 11577.]];
    let after_in_a_row = [[6464., 4288.], [12928., 8576.], [17451., 11576.]];
    let written = [[12800., 4266.], [25600., 8533.], [34560., 11520.]];
    let natural = [[12800., 8491.], [25600., 16982.], [34560., 22925.]];
    let rows: [(&str, Tag, &str, Option<[[f64; 2]; 3]>, [[f64; 2]; 3]); 7] = [
        ("column", Tag::Image, "aspect-ratio: auto 3/1", Some([[0.; 2]; 3]), after),
        ("row", Tag::Image, "aspect-ratio: auto 3/1", Some([[0.; 2]; 3]), after_in_a_row),
        ("column", Tag::Image, WIDE, Some(written), natural),
        ("row", Tag::Image, WIDE, Some(written), natural),
        ("column", Tag::Image, "width: 200px; aspect-ratio: 3/1", Some(written), written),
        ("column", Tag::Svg, WIDE, None, natural),
        ("row", Tag::Svg, WIDE, None, natural),
    ];
    let mut wrong = Vec::new();
    for (direction, tag, style, before, after) in rows {
        for (i, scale) in [1., 2., 2.7].into_iter().enumerate() {
            unsafe {
                let mut doc = mock(scale);
                let root = doc.root;
                let outer = format!("display: flex; align-items: flex-start; width: 300px; flex-direction: {direction}");
                let outer = add(&mut doc, root, Tag::View, &outer);
                let picture = add(&mut doc, outer, tag, &format!("display: block; {style}"));
                let mut check = |doc: &mut MockDoc, state: &str, expected: [f64; 2]| {
                    commit(doc);
                    let rect = doc.node_rect(picture);
                    let got = [rect.w, rect.h].map(|v| units(v, scale));
                    if got.iter().zip(expected).any(|(got, expected)| (got - expected).abs() > 2.) {
                        wrong.push(format!("{tag:?} in a {direction}; {style} at {scale}, {state}: {got:?}, Chromium {expected:?}"));
                    }
                };
                if let Some(before) = before {
                    check(&mut doc, "before", before[i]);
                }
                doc.set_intrinsic_size(picture, 101., 67.);
                check(&mut doc, "after", after[i]);
            }
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

