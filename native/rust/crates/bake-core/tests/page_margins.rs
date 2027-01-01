//! What counts of a page beside the boxes that show something: boxes without an area, margins, and the room of a sticky box.
//! All numbers are of Chromium 159.0.8154.6 in a window of 280 x 160, where a box has the styles of a `View`.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::events::bounding_client_rect;
use bake_core::node::Node;
use bake_core::tags::Tag;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

/// A page with these boxes. One that starts with `>` lies in the last one without.
unsafe fn page(css: &str, kids: &[&str]) -> (Box<MockDoc>, Vec<*mut Node>) {
    let mut doc = mock_doc();
    doc.load_stylesheet(css);
    let (mut nodes, mut outer) = (Vec::new(), doc.root);
    for style in kids {
        let node = doc.create_node(Tag::View);
        doc.set_attr(node, "style", Some(style.trim_start_matches('>')));
        doc.insert_node(if style.starts_with('>') { outer } else { doc.root }, node, null_mut());
        if !style.starts_with('>') {
            outer = node;
        }
        nodes.push(node);
    }
    doc.commit(280., 160.);
    (doc, nodes)
}

/// How far each page scrolls to the right and down.
fn reaches(cases: &[(&str, &[&str], [f32; 2])]) {
    let wrong: Vec<String> = cases
        .iter()
        .filter_map(|&(css, kids, want)| unsafe {
            let (mut doc, _) = page(css, kids);
            let root = doc.root;
            doc.scroll_to(root, 9999., 9999., false);
            let got = [(*root).scroll_x, (*root).scroll_y];
            (got != want).then(|| format!("{css} {kids:?}: {got:?}, not {want:?}"))
        })
        .collect();
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// A `body` and a `#root` without a width scroll the page as far as they go when a box with an area is placed from them, also
/// when that box lies before the start of the page.
#[test]
fn a_page_box_without_a_width_counts_with_what_is_in_it() {
    const CSS: &str = "html { height: 100% } body { margin: 8px; max-height: 130px; position: absolute; top: 48px; overflow-x: hidden }";
    const TALL: &str = "height: 443px; flex-shrink: 0";
    reaches(&[
        (CSS, &[TALL], [0., 0.]),
        (CSS, &[TALL, "position: absolute; height: 38px; width: 1px; left: -250px; top: 0"], [0., 26.]),
        (CSS, &[TALL, "position: absolute; height: 38px; width: 1px; left: -250px; top: 200px"], [0., 134.]),
        (CSS, &[TALL, "position: absolute; height: 38px; width: 1px; left: 10px; top: 200px"], [0., 134.]),
        (CSS, &["height: 81px; flex-shrink: 0", "height: 362px"], [0., 0.]),
        (CSS, &["height: 81px; flex-shrink: 0; position: relative", ">height: 38px; position: absolute; bottom: 0; right: 77px; width: 181px", "height: 362px"], [0., 339.]),
        (CSS, &["height: 81px; flex-shrink: 0; transform: translateX(0)", ">height: 38px; position: absolute; bottom: 155px; right: 77px; width: 181px", "height: 362px"], [0., 339.]),
    ]);
}

/// The margin below `html` lies where it was before `top` or `bottom` moves the box.
#[test]
fn the_margin_below_html_does_not_move_with_it() {
    const TALL: &[&str] = &["height: 342px; flex-shrink: 0"];
    reaches(&[
        ("html { margin: -3px 3px 3px; position: relative; top: 10px; overflow-x: hidden } body { margin: 0; height: 340px; overflow: scroll }", TALL, [0., 189.]),
        ("html { margin: 0 0 30px; position: relative; top: 10px; overflow-x: hidden } body { margin: 0; height: 340px; overflow: scroll }", TALL, [0., 212.]),
        ("html { margin: 0 0 30px; position: relative; top: -10px; overflow-x: hidden } body { margin: 0; height: 340px; overflow: scroll }", TALL, [0., 212.]),
        ("html { margin: 0 0 30px; position: relative; bottom: 10px; overflow-x: hidden } body { margin: 0; height: 340px }", TALL, [0., 210.]),
        ("html { margin: 0 0 5px; position: relative; top: 10px; overflow-x: hidden } body { margin: 0; height: 340px }", TALL, [0., 192.]),
    ]);
}

/// An absolute `html` without a width makes no page to scroll over, also when it ends below the window.
#[test]
fn an_absolute_html_without_a_width_does_not_count() {
    const CSS: &str = "html { height: 210px; position: absolute; top: 27px; overflow: hidden auto } body { margin: 0; position: fixed; top: 29px; left: 13px; width: 400px";
    const KID: &[&str] = &["height: 72px"];
    reaches(&[(&format!("{CSS} }}"), KID, [0., 0.]), (&format!("{CSS}; overflow: auto hidden }}"), &["height: 72px; width: 487px"], [87., 0.])]);
}

/// Unlike `hidden`, `clip` lets the margins of an empty box be one (CSS Overflow 3 §3.1).
#[test]
fn the_margins_of_an_empty_root_that_clips_are_one() {
    const CSS: &str = "html { height: 100%; overflow: hidden } body { margin: 0; overflow: auto }";
    for clip in ["visible", "clip"] {
        reaches(&[(&format!("{CSS} #root {{ margin: 3px 1px 21px; overflow: {clip} }}"), &[], [0., 0.])]);
    }
}

/// A sticky box of the page stays with its margins in `#root` (CSS Positioned Layout 3 §3.4).
#[test]
fn a_sticky_box_keeps_its_margins_in_root() {
    const ROWS: [(&str, f32, &[(f32, f32)]); 3] = [
        ("top: 0; margin-bottom: 40px", 0., &[(0., 0.), (100., 0.), (190., -60.), (300., -170.)]),
        ("top: 0; margin-top: 30px", 0., &[(0., 30.), (40., 0.), (300., -130.)]),
        ("bottom: 0; margin-top: 40px; order: 1", 100., &[(0., 140.), (10., 130.), (300., -60.)]),
    ];
    for (style, above, places) in ROWS {
        unsafe {
            let (mut doc, nodes) = page(
                &format!("body {{ margin: 0; padding: {above}px 0 600px }} #root {{ display: flex; flex-direction: column; height: 200px }}"),
                &[&format!("position: sticky; height: 30px; flex-shrink: 0; {style}"), "height: 100px; flex-shrink: 0"],
            );
            let root = doc.root;
            for &(down, y) in places {
                doc.scroll_to(root, 0., down, false);
                assert_eq!(bounding_client_rect(nodes[0]).y, y, "{style} at {down}");
            }
        }
    }
}

/// One that is higher than the room in a `#root` that scrolls stays at its place.
#[test]
fn a_sticky_box_that_fills_a_root_that_scrolls_does_not_move() {
    const TALL: &str = "height: 397px; flex-shrink: 0; position: sticky; top: 0; margin: -13px -5px 30px";
    for css in [
        "body { margin: 8px; height: 144px } #root { height: 100%; overflow: auto }",
        "html, body, #root { height: 100% } body { margin: 8px; overflow: clip } #root { overflow: auto }",
    ] {
        unsafe {
            let (_doc, nodes) = page(css, &[TALL]);
            assert_eq!(bounding_client_rect(nodes[0]).y, -5., "{css}");
        }
    }
}
