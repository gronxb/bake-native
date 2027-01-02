//! How large a grid is that gets its size from its content. All numbers are of Chromium 159.0.8154.6 in a window of 280 x 160,
//! where a box has the styles of a `View`. There is no `float` here: BakeNative refuses it.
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

/// A page with one grid and its children.
unsafe fn page(css: &str, grid: &str, kids: &[&str]) -> (Box<MockDoc>, *mut Node) {
    let mut doc = mock_doc();
    doc.load_stylesheet(&format!("body {{ margin: 0 }} .grid {{ {grid} }} {css}"));
    let root = doc.root;
    let grid = add(&mut doc, root, "");
    doc.set_class_list(grid, "grid");
    for kid in kids {
        add(&mut doc, grid, kid);
    }
    doc.commit(280., 160.);
    (doc, grid)
}

unsafe fn size(grid: *mut Node) -> [f32; 2] {
    let rect = bounding_client_rect(grid);
    [rect.w, rect.h]
}

fn sizes(before: &str, cases: &[(&str, &[&str], [f32; 2])]) {
    let wrong: Vec<String> = cases
        .iter()
        .filter_map(|&(style, kids, want)| unsafe {
            let (_doc, grid) = page("", &format!("{before}{style}"), kids);
            let got = size(grid);
            (got.iter().zip(want).any(|(got, want)| (got - want).abs() > 0.02)).then(|| format!("{style} {kids:?}: {got:?}, not {want:?}"))
        })
        .collect();
    assert!(wrong.is_empty(), "{wrong:#?}");
}

const PLACED: &str = "display: grid; position: absolute; ";

/// The tracks of a grid have their size also when nothing lies in them. A box that is no grid has none.
#[test]
fn a_grid_without_children_has_its_tracks() {
    sizes(PLACED, &[
        ("grid-template-columns: 60px auto", &[], [60., 0.]),
        ("grid-template-columns: repeat(3, 40px); gap: 4px", &[], [128., 0.]),
        ("grid-template-columns: repeat(3, 1fr); gap: 4px", &[], [8., 0.]),
        ("grid-template-rows: 40px 30px; row-gap: 5px", &[], [0., 75.]),
        ("grid-template-columns: 60px; padding: 3px 5px; border: 1px solid", &[], [72., 8.]),
        ("grid-template-areas: \"a b\" \"c d\"; gap: 5px 9px; grid-auto-rows: 20px; grid-auto-columns: 30px", &[], [69., 45.]),
        ("grid-auto-rows: 33px; grid-auto-columns: 44px", &[], [0., 0.]),
        ("grid-template-rows: 1fr 2fr; min-height: 90px", &[], [0., 90.]),
        ("grid-template-columns: 60px 30px; max-width: 70px", &[], [70., 0.]),
        ("grid-template-columns: 60px; grid-template-rows: 20px", &["position: absolute; width: 99px; height: 99px"], [60., 20.]),
        ("grid-template-columns: 60px; grid-template-rows: 20px", &["display: none; width: 99px; height: 99px"], [60., 20.]),
    ]);
    sizes("", &[
        ("display: grid; grid-template-rows: 40px 30px", &[], [280., 70.]),
        ("display: grid; grid-template-rows: 40px; align-self: flex-start; grid-template-columns: 50px", &[], [280., 40.]),
        ("display: grid; grid-template-rows: 40px; aspect-ratio: 2", &[], [280., 140.]),
        ("display: grid; grid-template-rows: 200px; aspect-ratio: 2", &[], [280., 200.]),
        ("display: grid; grid-template-rows: 200px; aspect-ratio: 2; max-height: 170px", &[], [280., 170.]),
        ("display: grid; grid-template-rows: 200px; aspect-ratio: 2; min-height: 10px", &[], [280., 140.]),
        ("display: grid; grid-template-rows: 200px; aspect-ratio: 2; overflow: hidden", &[], [280., 140.]),
        ("display: grid; grid-template-rows: 200px; aspect-ratio: 2; height: 50%", &[], [280., 140.]),
        ("display: flex; position: absolute; grid-template-columns: 60px; grid-template-rows: 20px", &[], [0., 0.]),
        ("display: block; position: absolute; grid-template-columns: 60px; grid-template-rows: 20px", &[], [0., 0.]),
    ]);
}

/// A grid whose children come and go is the one of a new page each time.
#[test]
fn the_tracks_stay_when_the_children_come_and_go() {
    const GRID: &str = "display: grid; position: absolute; grid-template-columns: 60px auto; grid-template-rows: 25px";
    const EMPTY: [f32; 2] = [60., 25.];
    const FULL: [f32; 2] = [190., 25.];
    const KIDS: [&str; 2] = ["width: 10px; height: 10px", "width: 130px; height: 20px"];
    unsafe {
        let (mut doc, grid) = page("", GRID, &[]);
        assert_eq!(size(grid), EMPTY);
        for _ in 0..2 {
            let kids = KIDS.map(|kid| add(&mut doc, grid, kid));
            doc.commit(280., 160.);
            assert_eq!(size(grid), FULL);
            for (kid, style) in kids.into_iter().zip(KIDS) {
                doc.set_attr(kid, "style", Some(&format!("{style}; display: none")));
            }
            doc.commit(280., 160.);
            assert_eq!(size(grid), EMPTY);
            for (kid, style) in kids.into_iter().zip(KIDS) {
                doc.set_attr(kid, "style", Some(style));
            }
            doc.commit(280., 160.);
            assert_eq!(size(grid), FULL);
            for kid in kids {
                doc.remove_node(grid, kid);
            }
            doc.commit(280., 160.);
            assert_eq!(size(grid), EMPTY);
        }
        // With a text of its own it is measured as before, and without one it is the empty grid again.
        doc.set_text(grid, "text");
        doc.commit(280., 160.);
        let (_other, with_text) = {
            let (mut doc, grid) = page("", GRID, &[]);
            doc.set_text(grid, "text");
            doc.commit(280., 160.);
            (doc, grid)
        };
        assert_eq!(size(grid), size(with_text));
        doc.set_text(grid, "");
        doc.commit(280., 160.);
        assert_eq!(size(grid), EMPTY);
    }
}

/// Empty grids of other sizes, one after the other and in a grid that is measured itself: each has its own tracks only, and none
/// of the grid before.
#[test]
fn an_empty_grid_has_no_track_of_the_one_before() {
    const START: &str = "display: grid; justify-self: start; align-self: start; ";
    const EMPTY: [(&str, [f32; 2]); 5] = [
        ("grid-template-rows: repeat(40, 1px); row-gap: 1px; grid-template-columns: 20px", [20., 79.]),
        ("grid-template-rows: 7px; grid-template-columns: 5px 6px", [11., 7.]),
        ("grid-template-columns: repeat(3, 10px)", [30., 0.]),
        ("grid-template-rows: 5px 6px; gap: 2px; grid-template-columns: 3px", [3., 13.]),
        ("grid-template-rows: repeat(100, 1px)", [0., 100.]),
    ];
    for order in [[0, 1, 2, 3, 4, 0, 2], [4, 3, 2, 1, 0, 1, 4], [2, 0, 3, 4, 1, 2, 0]] {
        unsafe {
            let mut doc = mock_doc();
            doc.load_stylesheet("body { margin: 0 }");
            let root = doc.root;
            // Three grids in each other. Each measures the empty ones around the next grid.
            let mut boxes = Vec::new();
            let mut outer = root;
            let mut grids = Vec::new();
            for level in 0..3 {
                outer = add(&mut doc, outer, if level == 0 { PLACED } else { START });
                grids.push(outer);
                boxes.extend(order.iter().take(3).map(|&at| (add(&mut doc, outer, &format!("{START}{}", EMPTY[at].0)), at)));
            }
            for grid in &grids {
                boxes.extend(order.iter().skip(3).map(|&at| (add(&mut doc, *grid, &format!("{START}{}", EMPTY[at].0)), at)));
            }
            // The second layout finds the lists that the first one left.
            for width in [280., 200.] {
                doc.commit(width, 160.);
                for &(node, at) in &boxes {
                    assert_eq!(size(node), EMPTY[at].1, "{order:?} {}", EMPTY[at].0);
                }
                let height: f32 = order.iter().map(|&at| EMPTY[at].1[1]).sum();
                let heights: Vec<f32> = grids.iter().map(|&grid| size(grid)[1]).collect();
                assert_eq!(heights, [3. * height, 2. * height, height], "{order:?}");
            }
        }
    }
}

/// Flexible columns grow to what their items would like to have, but no further than the room of the grid, and a column is no
/// narrower than its items can be.
#[test]
fn flexible_columns_stay_in_the_room_of_the_grid() {
    sizes(PLACED, &[
        ("grid-template-columns: repeat(3, 1fr)", &["width: 127px; height: 20px"], [280., 20.]),
        ("grid-template-columns: 1fr 1fr", &["width: 155px; height: 20px"], [280., 20.]),
        ("grid-template-columns: 1fr 1fr; left: 30px; padding: 0 4px", &["width: 155px; height: 20px"], [250., 20.]),
        ("grid-template-columns: 2fr 1fr", &["width: 150px; height: 20px"], [225., 20.]),
        ("grid-template-columns: 0.5fr", &["width: 155px; height: 20px"], [155., 20.]),
        ("grid-template-columns: 0.5fr 60px", &["width: 155px; height: 20px"], [215., 20.]),
        ("grid-template-columns: 0.3fr 0.4fr", &["width: 155px; height: 20px"], [217., 20.]),
        ("grid-template-columns: 60px 1fr 1fr", &["width: 10px; height: 20px", "width: 130px; height: 20px"], [280., 20.]),
        ("grid-template-columns: 300px 1fr", &["width: 10px; height: 20px", "width: 20px; height: 20px"], [320., 20.]),
        ("grid-template-columns: 1fr", &["width: 400px; height: 20px"], [400., 20.]),
        ("grid-template-columns: 1fr 1fr", &["width: 200px; height: 20px", "width: 10px; height: 20px"], [280., 20.]),
        ("grid-template-columns: 1fr 1fr", &["width: 100px; height: 20px", "width: 10px; height: 20px"], [200., 20.]),
        ("grid-template-columns: minmax(0, 1fr) 1fr", &["width: 200px; height: 20px"], [280., 20.]),
        ("grid-template-columns: 1fr 1fr; min-width: 350px", &["width: 155px; height: 20px"], [350., 20.]),
        ("grid-template-columns: 1fr 1fr; max-width: 200px", &["width: 155px; height: 20px"], [200., 20.]),
        ("grid-template-columns: 1fr 1fr; max-width: 120px", &["width: 155px; height: 20px"], [120., 20.]),
        ("grid-template-columns: 20% 1fr", &["width: 155px; height: 20px"], [155., 20.]),
        ("grid-template-columns: 1fr 1fr; gap: 10px", &["width: 155px; height: 20px"], [280., 20.]),
    ]);
    sizes("", &[
        ("display: grid; grid-template-columns: 1fr 1fr; align-self: flex-start", &["width: 155px; height: 20px"], [280., 20.]),
        ("display: grid; grid-template-columns: 1fr 1fr; width: max-content", &["width: 155px; height: 20px"], [310., 20.]),
        ("display: grid; grid-template-columns: 1fr 1fr; width: min-content", &["width: 155px; height: 20px"], [155., 20.]),
    ]);
}

/// A percentage of a size that is not known yet counts as `auto` for the smallest size of a track, so an item can hold it open.
#[test]
fn a_track_with_a_minimum_in_percent_holds_its_item() {
    sizes(PLACED, &[
        ("grid-template-columns: minmax(10%, 1fr) auto", &["width: 333px; height: 20px"], [333., 20.]),
        ("grid-template-columns: minmax(10%, 1fr)", &["width: 333px; height: 20px"], [333., 20.]),
        ("grid-template-columns: minmax(10%, 1fr) minmax(10%, 1fr)", &["width: 155px; height: 20px"], [280., 20.]),
        ("grid-template-columns: minmax(10%, 1fr) minmax(0, 1fr)", &["width: 155px; height: 20px"], [280., 20.]),
        ("grid-template-columns: minmax(10%, 1fr) 60px", &["width: 155px; height: 20px"], [215., 20.]),
        ("grid-template-columns: minmax(10%, 50px)", &["width: 155px; height: 20px"], [155., 20.]),
        ("grid-template-columns: minmax(10%, auto) 1fr", &["width: 155px; height: 20px", "width: 20px; height: 20px"], [175., 20.]),
        ("grid-template-columns: minmax(10%, 1fr) auto; width: 200px", &["width: 333px; height: 20px"], [200., 20.]),
        ("grid-template-columns: minmax(10px, 1fr) auto", &["width: 333px; height: 20px"], [280., 20.]),
        ("grid-template-columns: 10% 1fr", &["width: 155px; height: 20px"], [155., 20.]),
        ("grid-template-columns: minmax(10%, 1fr) minmax(10%, 1fr); max-width: 120px", &["width: 155px; height: 20px"], [120., 20.]),
        ("grid-template-rows: minmax(10%, 1fr) auto", &["width: 90px; height: 44px"], [90., 44.]),
        ("grid-template-rows: minmax(10%, 1fr) minmax(10%, 1fr)", &["width: 90px; height: 44px"], [90., 88.]),
    ]);
}

/// The largest size of a grid without children holds for the box around it too.
#[test]
fn an_empty_grid_is_no_higher_in_its_parent_than_its_maximum() {
    for (style, want) in [("max-height: 30px", 30.), ("max-height: 0; flex-shrink: 0", 0.), ("max-height: 30px; flex: 1", 30.)] {
        unsafe {
            let mut doc = mock_doc();
            doc.load_stylesheet("body { margin: 0 }");
            let root = doc.root;
            let outer = add(&mut doc, root, "position: absolute");
            add(&mut doc, outer, &format!("display: grid; grid-template-rows: 90px; {style}"));
            doc.commit(280., 160.);
            assert_eq!(size(outer)[1], want, "{style}");
        }
    }
}
