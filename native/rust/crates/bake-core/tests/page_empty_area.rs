//! How far the page scrolls around an absolute box without an area. All numbers are of Chromium 159.0.8154.6 in a window of
//! 280 x 160, where a box has the styles of a `View`.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::node::Node;
use bake_core::tags::Tag;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

unsafe fn add(doc: &mut MockDoc, parent: *mut Node, style: &str) -> *mut Node {
    let node = doc.create_node(Tag::View);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(parent, node, null_mut());
    node
}

/// How far the page and its first box scroll, from one end to the other. Each of `styles` is the parent of the next.
unsafe fn ranges(styles: &[&str]) -> [[f32; 2]; 2] {
    let mut doc = mock_doc();
    doc.load_stylesheet("body { margin: 0 }");
    let root = doc.root;
    let (mut first, mut parent): (*mut Node, _) = (null_mut(), root);
    for style in styles {
        parent = add(&mut doc, parent, style);
        first = if first.is_null() { parent } else { first };
    }
    doc.commit(280., 160.);
    [root, first].map(|node| {
        doc.scroll_to(node, -9999., -9999., false);
        let start = [(*node).scroll_x, (*node).scroll_y];
        doc.scroll_to(node, 9999., 9999., false);
        [(*node).scroll_x - start[0], (*node).scroll_y - start[1]]
    })
}

fn check<'a>(cases: impl IntoIterator<Item = (Vec<&'a str>, usize, [f32; 2])>) {
    let wrong: Vec<String> = cases
        .into_iter()
        .filter_map(|(styles, of, want)| {
            let got = unsafe { ranges(&styles) }[of];
            (got.iter().zip(want).any(|(got, want)| (got - want).abs() > 0.02)).then(|| format!("{styles:?}: {got:?}, not {want:?}"))
        })
        .collect();
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// An absolute box without an area is no part of the page, unless something in it has one.
#[test]
fn an_absolute_box_without_an_area_does_not_make_the_page_scroll() {
    let cases = [
        ("width: 0; position: absolute", "height: 220px", [0., 0.]),
        ("width: 0; position: absolute", "height: 220px; width: 9px", [0., 60.]),
        ("width: 0; position: absolute; overflow: clip", "height: 220px; width: 9px", [0., 0.]),
        ("height: 0; position: absolute", "height: 220px; width: 300px", [0., 0.]),
        ("height: 220px; width: 0; position: absolute", "height: 9px; width: 9px", [0., 60.]),
    ];
    check(cases.iter().map(|&(outer, inner, want)| (vec![outer, inner], 0, want)));
}
