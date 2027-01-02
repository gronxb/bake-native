//! What counts of a page beside the boxes that show something: boxes without an area, margins, and the room of a sticky box.
//! All numbers are of Chromium 159.0.8154.6 in a window of 280 x 160, where a box has the styles of a `View`.
#![allow(unsafe_op_in_unsafe_fn)]

#[path = "support/all_wrong.rs"]
mod all_wrong;
mod support;
use all_wrong::AllWrong;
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
fn reaches(found: &mut AllWrong, cases: &[(&str, &[&str], [f32; 2])]) {
    for &(css, kids, want) in cases {
        let got = unsafe {
            let (mut doc, _) = page(css, kids);
            let root = doc.root;
            doc.scroll_to(root, 9999., 9999., false);
            [(*root).scroll_x, (*root).scroll_y]
        };
        same!(found, got, want, "{css} {kids:?}");
    }
}

/// A `body` and a `#root` without a width scroll the page as far as they go when a box with an area is placed from them, also
/// when that box lies before the start of the page.
#[test]
fn a_page_box_without_a_width_counts_with_what_is_in_it() {
    let mut found = AllWrong::default();
    const CSS: &str = "html { height: 100% } body { margin: 8px; max-height: 130px; position: absolute; top: 48px; overflow-x: hidden }";
    const TALL: &str = "height: 443px; flex-shrink: 0";
    reaches(&mut found, &[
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
    let mut found = AllWrong::default();
    const TALL: &[&str] = &["height: 342px; flex-shrink: 0"];
    reaches(&mut found, &[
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
    let mut found = AllWrong::default();
    const CSS: &str = "html { height: 210px; position: absolute; top: 27px; overflow: hidden auto } body { margin: 0; position: fixed; top: 29px; left: 13px; width: 400px";
    const KID: &[&str] = &["height: 72px"];
    reaches(&mut found, &[(&format!("{CSS} }}"), KID, [0., 0.]), (&format!("{CSS}; overflow: auto hidden }}"), &["height: 72px; width: 487px"], [87., 0.])]);
}

/// Unlike `hidden`, `clip` lets the margins of an empty box be one (CSS Overflow 3 §3.1).
#[test]
fn the_margins_of_an_empty_box_that_clips_are_one() {
    let mut found = AllWrong::default();
    const CSS: &str = "html { height: 100%; overflow: hidden } body { margin: 0; overflow: auto }";
    for clip in ["visible", "clip"] {
        reaches(&mut found, &[(&format!("{CSS} #root {{ display: block }}"), &[&format!("display: block; margin: 3px 1px 21px; overflow: {clip}")], [0., 0.])]);
    }
}

/// A sticky box of the page stays with its margins in `#root` (CSS Positioned Layout 3 §3.4).
#[test]
fn a_sticky_box_keeps_its_margins_in_root() {
    let mut found = AllWrong::default();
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
                same!(found, bounding_client_rect(nodes[0]).y, y, "{style} at {down}");
            }
        }
    }
}

/// One that is higher than the room in a `body` that scrolls stays at its place.
#[test]
fn a_sticky_box_that_fills_a_body_that_scrolls_does_not_move() {
    let mut found = AllWrong::default();
    const TALL: &str = "height: 397px; flex-shrink: 0; position: sticky; top: 0; margin: -13px -5px 30px";
    for css in [
        "html { overflow: auto } body { margin: 8px; height: 144px; overflow: auto } #root { display: contents }",
        "html, body { height: 100% } html { overflow: clip } body { margin: 8px; overflow: auto } #root { display: contents }",
    ] {
        unsafe {
            let (_doc, nodes) = page(css, &[TALL]);
            same!(found, bounding_client_rect(nodes[0]).y, -5., "{css}");
        }
    }
}

/// The padding of a page that is a grid follows its tracks, and not a box that runs out of them. Such a box counts as it is.
#[test]
fn a_grid_scrolls_to_its_tracks_with_its_padding() {
    let mut found = AllWrong::default();
    const KID: &str = "height: 63px; width: 50px; flex-shrink: 0";
    let body = |body: &str, root: &str| {
        format!("html {{ overflow: auto }} body {{ margin: 0; display: grid; padding: 5px 3px 10px 9px; overflow: auto; {body} }} #root {{ {root} }}")
    };
    // `body` itself holds the children of the page.
    let holder = |holder: &str| body(&format!("height: 100px; {holder}"), "display: contents");
    reaches(&mut found, &[
        (&body("", "height: 100%; margin: 7px 8px 13px 6px"), &[KID], [0., 0.]),
        (&body("", "width: 150%"), &[KID], [131., 0.]),
        (&body("height: 200px", "min-height: 150%"), &[KID], [0., 145.]),
        (&body("height: 100px; grid-template-rows: 40px 50px", ""), &[KID], [0., 0.]),
        (&body("height: 60px; grid-template-rows: 40px 50px", ""), &[KID], [0., 30.]),
        // `scrollLeft` goes from 0 to -72 in Chromium.
        (&body("height: 60px; direction: rtl; grid-template-columns: 300px 40px", ""), &[KID], [72., 3.]),
        (&holder("grid-template-rows: 40px 120px"), &[KID, "height: 150px; width: 20px; position: relative; top: 20px"], [0., 100.]),
        (&holder("grid-template-rows: 40px 30px"), &["height: 20px", "height: 90px"], [0., 20.]),
        (&holder("grid-template-columns: 200px 120px; row-gap: 9px; column-gap: 11px"), &[KID], [63., 0.]),
        (&holder("grid-auto-rows: 70px; gap: 9px"), &["height: 10px", "height: 10px"], [0., 49.]),
        (&holder(""), &["height: 200%"], [0., 90.]),
        (&holder("grid-template-rows: 300px; align-content: center"), &[KID], [0., 100.]),
        (&holder("grid-template-rows: 300px; align-content: end"), &[], [0., 0.]),
    ]);
}

/// A limit, as before. A `body` that is a grid without children has no tracks here, so the page does not scroll to them. In
/// Chromium it scrolls to the numbers in the list.
#[test]
fn limit_a_grid_without_children_does_not_scroll_to_its_tracks() {
    let mut found = AllWrong::default();
    for (tracks, chromium) in [
        ("grid-template-rows: 40px 120px", [0., 60.]),
        ("grid-template-rows: 300px; align-content: center", [0., 100.]),
        ("grid-template-columns: 200px 120px; column-gap: 11px", [63., 0.]),
        ("grid-template-columns: 300px 40px; justify-content: center", [36., 0.]),
    ] {
        let css = format!("html {{ overflow: auto }} body {{ margin: 0; display: grid; padding: 5px 3px 10px 9px; overflow: auto; height: 100px; {tracks} }} #root {{ display: contents }}");
        assert_ne!(chromium, [0., 0.]);
        reaches(&mut found, &[(&css, &[], [0., 0.])]);
    }
}

/// A limit. With a `filter` that draws nothing, a `body` that cuts also holds and cuts the placed boxes in Chromium, and the page
/// does not scroll to them: 0 and 0. Here it scrolls to them, as it does in both without the `filter`.
#[test]
fn a_body_with_a_filter_cuts_no_placed_box() {
    let mut found = AllWrong::default();
    const KID: &[&str] = &["position: absolute; top: 0; left: 0; width: 400px; height: 450px"];
    let css = |rest: &str| format!("html {{ overflow: auto }} body {{ margin: 0; height: 100px; {rest} }}");
    let pages = ["overflow: clip", "overflow: hidden", "overflow: clip; filter: blur(0)", "overflow: hidden; filter: blur(0)"].map(css);
    reaches(&mut found, &pages.each_ref().map(|css| (css.as_str(), KID, [120., 290.])));
}

/// A page that was a grid has no tracks any more.
#[test]
fn a_page_that_is_no_grid_any_more_has_no_tracks() {
    let mut found = AllWrong::default();
    const PORT: &str = "html { overflow: auto } #root { display: contents } body { margin: 0; height: 100px; overflow: auto; ";
    unsafe {
        let (mut doc, _) = page(&format!("{PORT} display: grid; grid-template-rows: 300px }}"), &["height: 10px"]);
        let root = doc.root;
        doc.scroll_to(root, 0., 9999., false);
        same!(found, (*root).scroll_y, 200.);
        doc.replace_stylesheet(&format!("{PORT} }}"));
        doc.commit(280., 160.);
        doc.scroll_to(root, 0., 9999., false);
        same!(found, (*root).scroll_y, 0.);
        // The same after its last child is gone: the tracks are not those of a layout before.
        let (mut doc, nodes) = page(&format!("{PORT} display: grid; grid-template-rows: 300px }}"), &["height: 10px"]);
        let root = doc.root;
        doc.remove_node(root, nodes[0]);
        doc.replace_stylesheet(&format!("{PORT} display: grid; grid-template-rows: 30px }}"));
        doc.commit(280., 160.);
        doc.scroll_to(root, 0., 9999., false);
        same!(found, (*root).scroll_y, 0.);
    }
}

/// An `html` without a width scrolls the page as far as it goes, also when the box that it places lies above `body` alone.
#[test]
fn an_html_without_a_width_counts_with_a_box_above_body() {
    let mut found = AllWrong::default();
    const CSS: &str = "html { height: 210px; position: absolute; top: 36px; direction: rtl } body { margin: 0; position: absolute; left: 47px; width: 100% }";
    reaches(&mut found, &[
        // `scrollLeft` goes from 0 to -91 in Chromium.
        (CSS, &["height: 14px; position: absolute; bottom: 193px; right: 12px; width: 406px"], [91., 86.]),
        (CSS, &[], [0., 0.]),
    ]);
}
