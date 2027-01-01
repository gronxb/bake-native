//! What the page scrolls over, beside Chromium 159.0.8154.6 in a window of 280 x 160. Only iOS scrolls a page sideways.
#![allow(unsafe_op_in_unsafe_fn, unused_imports)]

mod support;
use bake_core::events::bounding_client_rect;
use bake_core::node::Node;
use bake_core::style_keys::{StyleKey, UNIT_POINT};
use bake_core::tags::Tag;
use bake_host::{HostCall, MockHostConfig, NativeHostConfig};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const WINDOW: (f32, f32) = (280., 160.);

unsafe fn page(css: &str, kids: &[&str]) -> Box<MockDoc> {
    let mut doc = mock_doc();
    doc.load_stylesheet(css);
    for kid in kids {
        let mut parent = doc.root;
        for style in kid.split(" > ") {
            let node = doc.create_node(Tag::View);
            doc.set_attr(node, "style", Some(style));
            doc.insert_node(parent, node, null_mut());
            parent = node;
        }
    }
    doc
}

/// Where a box is and what its offsets say, when one box of the page has a filter or a transform. On `html` neither a `filter`
/// nor a `backdrop-filter` holds a placed box. The numbers are of Chromium.
#[test]
fn what_holds_a_placed_box_on_each_box_of_the_page() {
    type At = (f32, f32);
    let free: [(At, At); 2] = [((29., 24.), (29., 24.)), ((5., 5.), (5., 5.))];
    let html = [((23., 20.), (29., 24.)), ((5., 5.), (11., 9.))];
    let body = [((3., 0.), (29., 24.)), ((5., 5.), (31., 29.))];
    let root = [((0., 0.), (29., 24.)), ((5., 5.), (34., 29.))];
    let mut wrong = Vec::new();
    for (css, held) in [
        ("", free),
        ("html { backdrop-filter: blur(2px) }", free),
        ("html { backdrop-filter: blur(2px) } body { margin: 0 } #root { margin: 0 }", [((6., 4.), (6., 4.)), ((5., 5.), (5., 5.))]),
        ("html { backdrop-filter: blur(2px) } body { margin: 22px 0 0 20px } #root { margin: 0 }", [((26., 26.), (26., 26.)), ((5., 5.), (5., 5.))]),
        ("html { filter: blur(2px) }", free),
        ("html { transform: translateX(0) }", html),
        ("html { transform: translateX(0); backdrop-filter: blur(2px) }", html),
        ("body { backdrop-filter: blur(2px) }", body),
        ("body { filter: blur(2px) }", body),
        ("body { transform: translateX(0) }", body),
        ("#root { backdrop-filter: blur(2px) }", root),
        ("#root { filter: blur(2px) }", root),
        ("#root { transform: translateX(0) }", root),
    ] {
        for (position, (inset, (offset, place))) in ["absolute", "fixed"].into_iter().flat_map(|p| ["", "left: 5px; top: 5px"].into_iter().zip(held).map(move |at| (p, at))) {
            unsafe {
                let kid = format!("width: 30px; height: 20px; position: {position}; {inset}");
                let mut doc = page(&format!("html {{ margin: 4px 0 0 6px }} body {{ margin: 20px }} #root {{ margin: 3px }} {css}"), &[&kid]);
                doc.commit(WINDOW.0, WINDOW.1);
                let node = *(&(*doc.root).children).last().unwrap();
                let (said, at) = (doc.offset_box(node).offset, bounding_client_rect(node));
                // In Chromium `html` is then the `offsetParent` of a fixed box. Here it has none, and counts from the window.
                let from_window = held == html && position == "fixed";
                let (is, wanted) = (((said.x, said.y), (at.x, at.y)), (if from_window { place } else { offset }, place));
                if is != wanted {
                    wrong.push(format!("{css} {position} {inset}: offset and place {is:?}, not {wanted:?}"));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

