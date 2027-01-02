//! How a minimum or maximum size goes through `aspect-ratio`: only into an axis whose own size is `auto`. All numbers are of
//! Chromium 159.0.8154.6 in a window of 390 x 160, where a box has the styles of a `View`.
//!
//! The first two tests prove the repair: they fail without it. The last two passed before it too. They hold what a wrong
//! repair breaks: a limit that never goes through the ratio, and a grid that reads its own size when it got another.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::events::bounding_client_rect;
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

/// The size of the box with `style` in a box with `outer`. It has the boxes `inner`, and a small one lies next to it.
fn size(outer: &str, style: &str, inner: &[&str]) -> [f32; 2] {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet("body { margin: 0 }");
        let root = doc.root;
        let outer = add(&mut doc, root, outer);
        let sized = add(&mut doc, outer, style);
        for style in inner {
            add(&mut doc, sized, style);
        }
        add(&mut doc, outer, "width: 9px; height: 9px");
        doc.commit(390., 160.);
        let rect = bounding_client_rect(sized);
        [rect.w, rect.h]
    }
}

fn check(cases: impl IntoIterator<Item = (String, String, Vec<&'static str>, [f32; 2])>) {
    let wrong: Vec<String> = cases
        .into_iter()
        .filter_map(|(outer, style, inner, want)| {
            let got = size(&outer, &style, &inner);
            (got.iter().zip(want).any(|(got, want)| (got - want).abs() > 0.03)).then(|| format!("{outer} | {style}: {got:?}, not {want:?}"))
        })
        .collect();
    assert!(wrong.is_empty(), "{} wrong: {wrong:#?}", wrong.len());
}

fn rows(cases: &[(&str, &str, &'static [&'static str], [f32; 2])]) {
    check(cases.iter().map(|&(outer, style, inner, want)| (outer.into(), style.into(), inner.to_vec(), want)));
}

/// A chart is as wide as its card (`w-full aspect-video min-h-[300px]`), not as wide as its minimum height times the ratio. The same
/// holds for a maximum, for the other axis and in every kind of box.
#[test]
fn a_limit_does_not_change_the_size_that_the_style_gives() {
    const LIMITS: [&str; 4] = [
        "min-height: 300px; width: 100%",
        "max-height: 100px; width: 300px",
        "min-width: 200px; height: 60px",
        "max-width: 80px; height: 90px",
    ];
    const DISPLAYS: [&str; 4] = ["", "flex-direction: row; ", "display: block; ", "display: grid; "];
    // The width that the minimum height leaves, and whether a box without a width is stretched.
    let parents = [
        ("padding: 16px", 358., false),
        ("padding: 16px; flex-direction: row", 358., false),
        ("padding: 16px; flex-direction: row; align-items: flex-start", 358., false),
        ("padding: 16px; display: block", 358., false),
        ("padding: 16px; display: grid", 533.33, false),
        ("padding: 16px; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr))", 179., false),
        ("position: relative; width: 300px; height: 120px", 300., true),
    ];
    check(parents.into_iter().enumerate().flat_map(|(p, (outer, full, placed))| {
        DISPLAYS.into_iter().flat_map(move |display| {
            LIMITS.into_iter().enumerate().filter_map(move |(l, limit)| {
                // A grid in a row or a column still has the other size (see `BAKE-PATCHES.md`, patch 29).
                if p < 3 && display.contains("grid") {
                    return None;
                }
                // A column stretches the box, as it has no width.
                let wide = if p == 0 { 358. } else { 200. };
                let want = [[full, 300.], [300., 100.], [wide, 60.], [80., 90.]][l];
                let place = if placed { "position: absolute; " } else { "" };
                Some((outer.into(), format!("{display}{place}aspect-ratio: 16 / 9; {limit}"), vec!["width: 90px; height: 40px"], want))
            })
        })
    }));
}

/// Both axes of a flex container, also where the box may not shrink.
#[test]
fn a_flex_item_keeps_the_size_that_the_style_gives() {
    const INNER: &[&str] = &["width: 10px; height: 10px"];
    for direction in ["row", "column"] {
        let outer = format!("align-items: flex-start; width: 300px; flex-direction: {direction}");
        rows(&[
            (&outer, "aspect-ratio: 1; width: 100px; min-height: 150px", INNER, [100., 150.]),
            (&outer, "aspect-ratio: 1; width: 100px; min-height: 150px; flex-shrink: 0", INNER, [100., 150.]),
            (&outer, "aspect-ratio: 1; height: 100px; min-width: 150px", INNER, [150., 100.]),
            (&outer, "aspect-ratio: 1; height: 100px; max-width: 50px", INNER, [50., 100.]),
            (&outer, "aspect-ratio: 1; width: 100px; max-height: 50px", INNER, [100., 50.]),
        ]);
    }
}

/// The other side: an axis without a size of its own still gets the limit.
#[test]
fn a_limit_gives_an_automatic_axis_its_size() {
    const ROW: &str = "flex-direction: row; align-items: flex-start";
    const INNER: &[&str] = &["width: 20px; height: 10px"];
    rows(&[
        (ROW, "aspect-ratio: 16 / 9; min-height: 200px", INNER, [355.55, 200.]),
        (ROW, "aspect-ratio: 16 / 9; min-height: 200px", &[], [355.55, 200.]),
        ("align-items: flex-start", "aspect-ratio: 1; min-width: 150px", INNER, [150., 150.]),
        ("align-items: flex-start; width: 190px", "aspect-ratio: 0.7; min-width: 50px; flex: 1", INNER, [50., 71.42]),
        ("display: grid; justify-items: start", "aspect-ratio: 1; min-height: 150px", INNER, [150., 150.]),
        // `flex: 1` in a column without a height takes the place of `height`.
        ("align-items: flex-start", "height: 80px; aspect-ratio: 0.5; min-width: 150px; flex: 1", INNER, [150., 300.]),
        ("align-items: flex-start", "display: block; height: 80px; aspect-ratio: 2; min-width: 150px; flex: 1", INNER, [150., 75.]),
        (
            "align-items: flex-start; width: 190px",
            "display: grid; aspect-ratio: 0.7; min-width: 50px; border: 2px solid; flex: 1; grid-template-columns: auto auto; \
             grid-template-rows: 20% 30px",
            &[],
            [50., 71.42],
        ),
    ]);
}

/// A grid that gets its size from the flex container around it keeps the height that the limited width gives.
#[test]
fn a_grid_with_a_given_size_keeps_its_limits() {
    const PLACED: &str = "position: absolute";
    rows(&[
        (
            PLACED,
            "display: grid; height: 51px; max-width: 50%; aspect-ratio: 0.7; padding: 3px 5px; flex: 1; gap: 1px 11px; \
             grid-template-columns: 60px 1fr; grid-template-rows: 40px 30px",
            &[""],
            [40.5, 57.84],
        ),
        (
            "",
            "display: grid; height: 50%; max-width: 50%; aspect-ratio: 0.7; padding: 5px; box-sizing: content-box; gap: 7px; \
             grid-template-columns: 1fr 1fr; grid-template-rows: 40px",
            &["width: 155px; height: 20px", "width: 30px; height: 12px"],
            [205., 288.56],
        ),
        (
            PLACED,
            "display: grid; height: 50%; max-width: 50%; aspect-ratio: 2; padding: 5px; box-sizing: content-box; flex: 1; \
             gap: 1px 11px; grid-template-columns: 1fr 1fr; grid-template-rows: 1fr 2fr",
            &["aspect-ratio: 3; height: 20px"],
            [80.5, 45.25],
        ),
        (
            PLACED,
            "display: grid; height: 51px; max-width: 70px; aspect-ratio: 2; padding: 3px 5px; flex: 1; gap: 7px; \
             grid-template-columns: 25% 1fr; grid-template-rows: auto 25px",
            &["width: 127px; height: 20px"],
            [70., 35.],
        ),
    ]);
}
