//! Whole pages with grids, ratios and margins: where each box lies and how large it is. All numbers are of Chromium 159.0.8154.6
//! in a window of 280 x 160, where a box has the styles of a `View`.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::events::bounding_client_rect;
use bake_core::node::Node;
use bake_core::tags::Tag;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

/// The parent (-1: the page) and the style of each box.
type Boxes = &'static [(i32, &'static str)];

unsafe fn build(tag: Tag, boxes: &[(i32, &str)]) -> (Box<MockDoc>, Vec<*mut Node>) {
    let mut doc = mock_doc();
    doc.load_stylesheet("body { margin: 0 }");
    let root = doc.root;
    let mut nodes: Vec<*mut Node> = Vec::new();
    for &(parent, style) in boxes {
        let node = doc.create_node(tag);
        doc.set_attr(node, "style", Some(style));
        doc.insert_node(usize::try_from(parent).map_or(root, |parent| nodes[parent]), node, null_mut());
        nodes.push(node);
    }
    (doc, nodes)
}

fn check(pages: &[(Boxes, &[[f32; 4]])]) {
    let mut wrong = Vec::new();
    for (boxes, want) in pages {
        unsafe {
            let (mut doc, nodes) = build(Tag::View, boxes);
            doc.commit(280., 160.);
            for ((node, want), (_, style)) in nodes.iter().zip(*want).zip(*boxes) {
                let rect = bounding_client_rect(*node);
                let got = [rect.x, rect.y, rect.w, rect.h];
                if got.iter().zip(want).any(|(got, want)| (got - want).abs() > 0.02) {
                    wrong.push(format!("{boxes:?}: {style}: {got:?}, not {want:?}"));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// An item as wide as its content is as high as it is at that width, also while the column around it is measured.
#[test]
fn a_column_item_as_wide_as_its_content_has_the_height_of_that_width() {
    check(&[
        (&[(-1, "align-items: flex-start"), (0, "display: grid; grid-template-columns: minmax(120px, 1fr) minmax(90px, 2fr); width: max-content"), (1, "flex-direction: row; flex-wrap: wrap"), (2, "width: 90px; height: 12px"), (2, "width: 55px; height: 12px")],
            &[[0., 0., 280., 12.], [0., 0., 435., 12.], [0., 0., 145., 12.], [0., 0., 90., 12.], [90., 0., 55., 12.]]),
        (&[(-1, ""), (0, "display: grid; grid-template-columns: minmax(120px, 1fr) minmax(90px, 2fr); width: max-content"), (1, "flex-direction: row; flex-wrap: wrap"), (2, "width: 90px; height: 12px"), (2, "width: 55px; height: 12px")],
            &[[0., 0., 280., 12.], [0., 0., 435., 12.], [0., 0., 145., 12.], [0., 0., 90., 12.], [90., 0., 55., 12.]]),
        (&[(-1, ""), (0, "width: min-content"), (1, "flex-direction: row; flex-wrap: wrap"), (2, "width: 90px; height: 12px"), (2, "width: 55px; height: 12px")],
            &[[0., 0., 280., 24.], [0., 0., 90., 24.], [0., 0., 90., 24.], [0., 0., 90., 12.], [0., 12., 55., 12.]]),
        (&[(-1, ""), (0, "width: max-content; max-width: 100px"), (1, "flex-direction: row; flex-wrap: wrap"), (2, "width: 90px; height: 12px"), (2, "width: 55px; height: 12px")],
            &[[0., 0., 280., 24.], [0., 0., 100., 24.], [0., 0., 100., 24.], [0., 0., 90., 12.], [0., 12., 55., 12.]]),
        (&[(-1, "width: 100px"), (0, "width: max-content"), (1, "flex-direction: row; flex-wrap: wrap"), (2, "width: 90px; height: 12px"), (2, "width: 55px; height: 12px")],
            &[[0., 0., 100., 12.], [0., 0., 145., 12.], [0., 0., 145., 12.], [0., 0., 90., 12.], [90., 0., 55., 12.]]),
    ]);
}

/// The height of its content gives a box with a ratio its width, but the column around it is only as wide as that content.
#[test]
fn a_column_is_as_wide_as_the_content_of_its_items_with_a_ratio() {
    check(&[
        (&[(-1, "width: max-content"), (0, "display: grid; grid-template-rows: 40px; aspect-ratio: 3/4")],
            &[[0., 0., 0., 40.], [0., 0., 0., 40.]]),
        (&[(-1, "position: absolute"), (0, "display: grid; grid-template-rows: 40px; aspect-ratio: 3/4")],
            &[[0., 0., 0., 40.], [0., 0., 0., 40.]]),
        (&[(-1, "align-items: flex-start"), (0, "display: grid; grid-template-rows: 40px; aspect-ratio: 3/4")],
            &[[0., 0., 280., 40.], [0., 0., 30., 40.]]),
        (&[(-1, "position: absolute"), (0, "aspect-ratio: 3/4; padding: 20px 0")],
            &[[0., 0., 30., 40.], [0., 0., 30., 40.]]),
        (&[(-1, "position: absolute"), (0, "aspect-ratio: 3/4"), (1, "width: 5px; height: 40px")],
            &[[0., 0., 5., 40.], [0., 0., 5., 40.], [0., 0., 5., 40.]]),
        (&[(-1, "position: absolute"), (0, "aspect-ratio: 3/4; align-self: flex-start"), (1, "width: 5px; height: 40px")],
            &[[0., 0., 5., 40.], [0., 0., 30., 40.], [0., 0., 5., 40.]]),
        (&[(-1, "position: absolute"), (0, "aspect-ratio: 3/4; height: 40px")],
            &[[0., 0., 30., 40.], [0., 0., 30., 40.]]),
    ]);
}

/// The largest height of a grid without children holds in the box around it.
#[test]
fn a_column_counts_an_empty_grid_up_to_its_maximum() {
    check(&[
        (&[(-1, "position: absolute"), (0, "display: grid; grid-template-rows: 40px; max-height: 13px; padding: 8px 11px")],
            &[[0., 0., 22., 16.], [0., 0., 22., 16.]]),
        (&[(-1, "position: absolute"), (0, "flex: 1"), (0, "display: grid; grid-template-rows: 40px; max-height: 13px")],
            &[[0., 0., 0., 13.], [0., 0., 0., 0.], [0., 0., 0., 13.]]),
    ]);
}

/// A margin goes through the upper edge of a block with a height from wherever it comes: the lower one of an empty box, or of a
/// box after one that is hidden, placed or has a height that counts as `auto`.
#[test]
fn each_margin_that_reaches_the_upper_edge_goes_through_it() {
    check(&[
        (&[(-1, "display: block; position: absolute"), (0, "display: block; height: 50px"), (1, "display: block; margin-bottom: 22px")],
            &[[0., 0., 0., 72.], [0., 22., 0., 50.], [0., 22., 0., 0.]]),
        (&[(-1, "display: block; position: absolute"), (0, "display: block; height: 50px"), (1, "display: block"), (2, "margin-bottom: 22px; display: block"), (1, "height: 5px")],
            &[[0., 0., 0., 72.], [0., 22., 0., 50.], [0., 22., 0., 0.], [0., 22., 0., 0.], [0., 22., 0., 5.]]),
        (&[(-1, "display: block; position: absolute"), (0, "display: block; height: 50px"), (1, "display: block"), (2, "display: block; height: 50%"), (2, "display: block; height: 4px; margin-top: 20px")],
            &[[0., 0., 0., 70.], [0., 20., 0., 50.], [0., 20., 0., 4.], [0., 20., 0., 0.], [0., 20., 0., 4.]]),
        (&[(-1, "display: block; position: absolute"), (0, "display: block; height: 50px"), (1, "display: block"), (2, "display: block; min-height: 50%"), (2, "display: block; height: 4px; margin-top: 20px")],
            &[[0., 0., 0., 70.], [0., 20., 0., 50.], [0., 20., 0., 4.], [0., 20., 0., 0.], [0., 20., 0., 4.]]),
        (&[(-1, "display: block; position: absolute"), (0, "display: block; height: 50px"), (1, "position: absolute; height: 9px"), (1, "display: block; height: 4px; margin-top: 20px")],
            &[[0., 0., 0., 70.], [0., 20., 0., 50.], [0., 20., 0., 9.], [0., 20., 0., 4.]]),
        (&[(-1, "display: block; position: absolute"), (0, "display: block; height: 50px"), (1, "display: none; height: 9px"), (1, "display: block; height: 4px; margin-top: 20px")],
            &[[0., 0., 0., 70.], [0., 20., 0., 50.], [0., 0., 0., 0.], [0., 20., 0., 4.]]),
        (&[(-1, ""), (0, "display: block"), (1, "display: block; aspect-ratio: 3"), (2, "margin-bottom: 12px")],
            &[[0., 0., 280., 93.33], [0., 0., 280., 93.33], [0., 0., 280., 93.33], [0., 0., 280., 0.]]),
    ]);
}

/// Percentages of a grid without children and without a size count for nothing, also where it has a smallest size, and its tracks
/// do not know the size that the box around it gives it.
#[test]
fn percent_tracks_of_an_empty_grid_have_no_size_to_take_from() {
    check(&[
        (&[(-1, "display: grid; position: absolute; grid-template-columns: 50%; min-width: 100px")],
            &[[0., 0., 100., 0.]]),
        (&[(-1, "display: grid; position: absolute; grid-template-rows: 30% 15px; min-height: 16px; border: 2px solid")],
            &[[0., 0., 4., 19.]]),
        (&[(-1, "display: grid; position: absolute; grid-template-rows: 30% 15px; min-height: 30px")],
            &[[0., 0., 0., 30.]]),
        (&[(-1, "display: grid; position: absolute; grid-template-columns: 50% 40px; min-width: 60px")],
            &[[0., 0., 60., 0.]]),
        (&[(-1, "display: block; position: absolute"), (0, "display: grid; grid-template-columns: 10% 1fr; grid-template-rows: auto 1fr; gap: 16px; overflow: auto"), (0, "width: 7px; height: 5px")],
            &[[0., 0., 16., 21.], [0., 0., 16., 16.], [0., 16., 7., 5.]]),
        (&[(-1, "display: block; position: absolute"), (0, "display: grid; grid-template-rows: 1fr; grid-template-columns: repeat(auto-fill, 30px); gap: 16px"), (0, "width: 100px; height: 5px")],
            &[[0., 0., 100., 5.], [0., 0., 100., 0.], [0., 0., 100., 5.]]),
        (&[(-1, "display: block; position: absolute"), (0, "display: grid; grid-template-columns: 10% 1fr; grid-template-rows: auto 1fr; gap: 16px"), (0, "width: 7px; height: 5px")],
            &[[0., 0., 16., 21.], [0., 0., 16., 16.], [0., 16., 7., 5.]]),
    ]);
}

/// A grid that got its width is sized for that width, and only `fr` columns make it do so.
#[test]
fn the_columns_of_a_fitted_grid_fill_its_width() {
    check(&[
        (&[(-1, "display: grid; justify-items: start"), (0, "display: grid; grid-template-columns: minmax(10%, 1fr) auto; grid-template-rows: minmax(12px, 1fr)"), (1, "aspect-ratio: 0.5; height: 12px; width: 70px"), (1, "flex-direction: row; flex-wrap: wrap"), (3, "width: 90px; height: 12px; flex-shrink: 0"), (3, "width: 55px; height: 12px; flex-shrink: 0"), (3, "width: 55px; height: 12px; flex-shrink: 0"), (3, "width: 90px; height: 12px; flex-shrink: 0")],
            &[[0., 0., 280., 24.], [0., 0., 280., 24.], [0., 0., 70., 12.], [28., 0., 252., 24.], [28., 0., 90., 12.], [118., 0., 55., 12.], [173., 0., 55., 12.], [28., 12., 90., 12.]]),
        (&[(-1, "display: grid; position: absolute; grid-template-columns: 1fr auto"), (0, "width: 70px; height: 12px"), (0, "flex-direction: row; flex-wrap: wrap"), (2, "width: 90px; height: 12px; flex-shrink: 0"), (2, "width: 55px; height: 12px; flex-shrink: 0"), (2, "width: 55px; height: 12px; flex-shrink: 0"), (2, "width: 90px; height: 12px; flex-shrink: 0")],
            &[[0., 0., 280., 24.], [0., 0., 70., 12.], [70., 0., 210., 24.], [70., 0., 90., 12.], [160., 0., 55., 12.], [215., 0., 55., 12.], [70., 12., 90., 12.]]),
        (&[(-1, "display: grid; position: absolute; grid-template-columns: auto auto"), (0, "width: 200px; height: 12px"), (0, "flex-direction: row; flex-wrap: wrap"), (2, "width: 90px; height: 12px; flex-shrink: 0"), (2, "width: 55px; height: 12px; flex-shrink: 0"), (2, "width: 55px; height: 12px; flex-shrink: 0")],
            &[[0., 0., 290., 36.], [0., 0., 200., 12.], [200., 0., 90., 36.], [200., 0., 90., 12.], [200., 12., 55., 12.], [200., 24., 55., 12.]]),
        (&[(-1, "display: grid; position: absolute; grid-template-columns: 33% 33%"), (0, "flex-direction: row; flex-wrap: wrap"), (1, "width: 200px; height: 12px; flex-shrink: 0"), (1, "width: 90px; height: 12px; flex-shrink: 0"), (1, "width: 90px; height: 12px; flex-shrink: 0")],
            &[[0., 0., 280., 36.], [0., 0., 92.39, 36.], [0., 0., 200., 12.], [0., 12., 90., 12.], [0., 24., 90., 12.]]),
        (&[(-1, "display: grid; grid-template-columns: auto auto"), (0, "display: block; position: absolute"), (1, "display: grid; grid-template-columns: repeat(5, 24px); justify-self: start"), (2, "width: 470px; height: 42px"), (1, "display: grid; grid-template-columns: 33% 33%; position: absolute"), (4, "flex-direction: row; flex-wrap: wrap"), (5, "width: 20px; height: 12px; flex-shrink: 0"), (5, "width: 20px; height: 12px; flex-shrink: 0"), (5, "width: 90px; height: 12px; flex-shrink: 0"), (5, "width: 20px; height: 12px; flex-shrink: 0")],
            &[[0., 0., 280., 0.], [0., 0., 120., 42.], [0., 0., 120., 42.], [0., 0., 470., 42.], [0., 42., 120., 48.], [0., 42., 39.59, 48.], [0., 42., 20., 12.], [0., 54., 20., 12.], [0., 66., 90., 12.], [0., 78., 20., 12.]]),
    ]);
}

/// A grid that shows something of its own is as large as that, not as its tracks.
#[test]
fn a_grid_with_content_of_its_own_has_the_size_of_it() {
    const TRACKS: &str = "; grid-template-columns: 61px; grid-template-rows: 27px";
    const GRID: &str = "display: grid; position: absolute";
    for tag in [Tag::View, Tag::ScrollView, Tag::List, Tag::Image, Tag::TextInput, Tag::Switch, Tag::Slider, Tag::Svg, Tag::Custom] {
        for own in ["nothing", "text", "size"] {
            let size = |style: &str| unsafe {
                let (mut doc, nodes) = build(tag, &[(-1, style)]);
                match own {
                    "text" if tag == Tag::View => doc.set_text(nodes[0], "four words of text"),
                    "size" => doc.set_intrinsic_size(nodes[0], 33., 44.),
                    _ => {}
                }
                doc.commit(280., 160.);
                let rect = bounding_client_rect(nodes[0]);
                [rect.w, rect.h]
            };
            let got = size(&format!("{GRID}{TRACKS}"));
            if own == "nothing" && matches!(tag, Tag::View | Tag::ScrollView) {
                assert_eq!(got, [61., 27.], "{tag:?}");
            } else if !(own == "text" && tag != Tag::View) {
                assert_eq!(got, size(GRID), "{tag:?} with {own}");
            }
        }
    }
}

/// The narrowest width of an item counts its padding and border, also when it may be narrower than its content.
#[test]
fn an_item_is_never_narrower_than_its_padding_and_border() {
    check(&[
        (&[(-1, "width: 210px"), (0, "display: grid; grid-template-columns: 220px 1fr; align-self: flex-start"), (1, ""), (1, "border: 2px solid; overflow: hidden")],
            &[[0., 0., 210., 4.], [0., 0., 224., 4.], [0., 0., 220., 4.], [220., 0., 4., 4.]]),
        (&[(-1, "width: 210px"), (0, "display: grid; grid-template-columns: 220px 1fr; align-self: flex-start"), (1, ""), (1, "min-width: 0; padding: 2px 11px")],
            &[[0., 0., 210., 4.], [0., 0., 242., 4.], [0., 0., 220., 4.], [220., 0., 22., 4.]]),
        (&[(-1, "width: 210px"), (0, "display: grid; grid-template-columns: 220px auto; align-self: flex-start"), (1, ""), (1, "min-width: 0; padding: 2px 11px")],
            &[[0., 0., 210., 4.], [0., 0., 242., 4.], [0., 0., 220., 4.], [220., 0., 22., 4.]]),
        (&[(-1, "width: 210px"), (0, "display: grid; grid-template-columns: 220px 1fr; align-self: flex-start"), (1, ""), (1, "border: 2px solid; overflow: clip")],
            &[[0., 0., 210., 4.], [0., 0., 224., 4.], [0., 0., 220., 4.], [220., 0., 4., 4.]]),
        (&[(-1, "width: 210px"), (0, "display: grid; grid-template-columns: 220px 1fr; align-self: flex-start"), (1, ""), (1, "width: 0; padding: 0 3px")],
            &[[0., 0., 210., 0.], [0., 0., 226., 0.], [0., 0., 220., 0.], [220., 0., 6., 0.]]),
        (&[(-1, "width: 210px"), (0, "display: grid; grid-template-columns: 220px 1fr; align-self: flex-start"), (1, ""), (1, "padding: 0 10%; overflow: hidden")],
            &[[0., 0., 210., 0.], [0., 0., 220., 0.], [0., 0., 220., 0.], [220., 0., 0., 0.]]),
        (&[(-1, "width: 210px"), (0, "display: grid; grid-template-columns: 220px 1fr; align-self: flex-start"), (1, ""), (1, "max-width: 0; padding: 0 3px")],
            &[[0., 0., 210., 0.], [0., 0., 226., 0.], [0., 0., 220., 0.], [220., 0., 6., 0.]]),
    ]);
}

/// Rows in percent take from a smallest height that the ratio makes out of a width, and not from `min-height` itself.
#[test]
fn percent_rows_take_from_a_height_that_the_ratio_gives() {
    check(&[
        (&[(-1, "display: grid; grid-template-rows: 30% 15px; position: absolute; min-width: 30px; aspect-ratio: 2")],
            &[[0., 0., 30., 19.5]]),
        (&[(-1, "display: grid; grid-template-rows: 30% 15px; position: absolute; min-width: 30px; aspect-ratio: 2"), (0, "position: absolute")],
            &[[0., 0., 30., 19.5], [0., 0., 0., 0.]]),
        (&[(-1, "display: grid; grid-template-rows: 30% 15px; position: absolute; min-width: 30px; aspect-ratio: 2"), (0, "")],
            &[[0., 0., 30., 19.5], [0., 0., 30., 5.84]]),
        (&[(-1, "display: grid; grid-template-rows: 30% 15px; position: absolute; min-height: 15px")],
            &[[0., 0., 0., 15.]]),
        (&[(-1, "display: grid; grid-template-rows: 30% 15px; position: absolute; min-height: 15px"), (0, "position: absolute")],
            &[[0., 0., 0., 15.], [0., 0., 0., 0.]]),
        (&[(-1, "display: grid; grid-template-rows: 30% 15px; position: absolute; min-width: 80px; aspect-ratio: 2"), (0, "position: absolute")],
            &[[0., 0., 80., 40.], [0., 0., 0., 0.]]),
        (&[(-1, "display: grid; grid-template-rows: 30% 15px; position: absolute; aspect-ratio: 2; left: 0; right: 180px"), (0, "position: absolute")],
            &[[0., 0., 100., 50.], [0., 0., 0., 0.]]),
    ]);
}

/// The last margin goes out of a block with a largest height only where the content fits into it.
#[test]
fn the_last_margin_stays_with_content_that_is_higher_than_the_maximum() {
    check(&[
        (&[(-1, "display: block; position: absolute"), (0, "display: block"), (1, "display: block; max-height: 15px; margin: 7px 0"), (2, "display: block; height: 20px; width: 20px; margin-bottom: 9px")],
            &[[0., 0., 20., 29.], [0., 7., 20., 15.], [0., 7., 20., 15.], [0., 7., 20., 20.]]),
        (&[(-1, "display: block; position: absolute"), (0, "display: block"), (1, "display: block; max-height: 15px; margin: 7px 0"), (2, "display: block; height: 20px; width: 20px; margin-bottom: -9px")],
            &[[0., 0., 20., 29.], [0., 7., 20., 15.], [0., 7., 20., 15.], [0., 7., 20., 20.]]),
        (&[(-1, "display: block; position: absolute"), (0, "display: block"), (1, "display: block; max-height: 15px; margin: 7px 0"), (2, "display: block; height: 20px; width: 20px; margin-top: 9px")],
            &[[0., 0., 20., 31.], [0., 9., 20., 15.], [0., 9., 20., 15.], [0., 9., 20., 20.]]),
        (&[(-1, "display: block; position: absolute"), (0, "display: block"), (1, "display: block; max-height: 20px; margin: 7px 0"), (2, "display: block; height: 20px; width: 20px; margin-bottom: 9px")],
            &[[0., 0., 20., 36.], [0., 7., 20., 20.], [0., 7., 20., 20.], [0., 7., 20., 20.]]),
        (&[(-1, "display: block; position: absolute"), (0, "display: block"), (1, "display: block; max-height: 20px; margin: 7px 0"), (2, "display: block; height: 20px; width: 20px; margin-bottom: -9px")],
            &[[0., 0., 20., 25.], [0., 7., 20., 20.], [0., 7., 20., 20.], [0., 7., 20., 20.]]),
        (&[(-1, "display: block; position: absolute"), (0, "display: block"), (1, "display: block; max-height: 20px; margin: 7px 0"), (2, "display: block; height: 20px; width: 20px; margin-top: 9px")],
            &[[0., 0., 20., 36.], [0., 9., 20., 20.], [0., 9., 20., 20.], [0., 9., 20., 20.]]),
        (&[(-1, "display: block; position: absolute"), (0, "display: block"), (1, "display: block; max-height: 60px; margin: 7px 0"), (2, "display: block; height: 20px; width: 20px; margin-bottom: 9px")],
            &[[0., 0., 20., 36.], [0., 7., 20., 20.], [0., 7., 20., 20.], [0., 7., 20., 20.]]),
        (&[(-1, "display: block; position: absolute"), (0, "display: block"), (1, "display: block; max-height: 60px; margin: 7px 0"), (2, "display: block; height: 20px; width: 20px; margin-bottom: -9px")],
            &[[0., 0., 20., 25.], [0., 7., 20., 20.], [0., 7., 20., 20.], [0., 7., 20., 20.]]),
        (&[(-1, "display: block; position: absolute"), (0, "display: block"), (1, "display: block; max-height: 60px; margin: 7px 0"), (2, "display: block; height: 20px; width: 20px; margin-top: 9px")],
            &[[0., 0., 20., 36.], [0., 9., 20., 20.], [0., 9., 20., 20.], [0., 9., 20., 20.]]),
        (&[(-1, "display: block; position: absolute"), (0, "display: block"), (1, "display: block; max-height: 0; margin: 7px 0"), (2, "display: block; height: 20px; width: 20px; margin-bottom: 9px")],
            &[[0., 0., 20., 14.], [0., 7., 20., 0.], [0., 7., 20., 0.], [0., 7., 20., 20.]]),
        (&[(-1, "display: block; position: absolute"), (0, "display: block"), (1, "display: block; max-height: 0; margin: 7px 0"), (2, "display: block; height: 20px; width: 20px; margin-bottom: -9px")],
            &[[0., 0., 20., 14.], [0., 7., 20., 0.], [0., 7., 20., 0.], [0., 7., 20., 20.]]),
        (&[(-1, "display: block; position: absolute"), (0, "display: block"), (1, "display: block; max-height: 0; margin: 7px 0"), (2, "display: block; height: 20px; width: 20px; margin-top: 9px")],
            &[[0., 0., 20., 16.], [0., 9., 20., 0.], [0., 9., 20., 0.], [0., 9., 20., 20.]]),
    ]);
}

/// `overflow: clip` makes no scroll container, so margins go through its box as through any other.
#[test]
fn margins_go_through_a_box_with_clip() {
    check(&[
        (&[(-1, "display: block; position: absolute"), (0, "display: block"), (1, "display: block; overflow: clip"), (1, "display: block; height: 5px; width: 5px; margin-top: 4px")],
            &[[0., 0., 5., 9.], [0., 4., 5., 5.], [0., 4., 5., 0.], [0., 4., 5., 5.]]),
        (&[(-1, "display: block; position: absolute"), (0, "display: block"), (1, "display: block; overflow: clip"), (2, "display: block; margin-top: -12px"), (1, "display: block; height: 5px; width: 5px; margin-top: 4px")],
            &[[0., 0., 5., 0.], [0., -8., 5., 5.], [0., -8., 5., 0.], [0., -8., 5., 0.], [0., -8., 5., 5.]]),
        (&[(-1, "display: block; position: absolute"), (0, "display: block"), (1, "display: block; overflow: clip"), (2, "display: block; margin-top: 12px"), (1, "display: block; height: 5px; width: 5px; margin-top: 4px")],
            &[[0., 0., 5., 17.], [0., 12., 5., 5.], [0., 12., 5., 0.], [0., 12., 5., 0.], [0., 12., 5., 5.]]),
        (&[(-1, "display: block; position: absolute"), (0, "display: block"), (1, "display: block; overflow: clip"), (2, "display: block; margin-top: 12px; height: 4px"), (1, "display: block; height: 5px; width: 5px; margin-top: 4px")],
            &[[0., 0., 5., 25.], [0., 12., 5., 13.], [0., 12., 5., 4.], [0., 12., 5., 4.], [0., 20., 5., 5.]]),
        (&[(-1, "display: block; position: absolute"), (0, "display: block"), (1, "display: block; overflow: clip"), (2, "display: block; margin-bottom: 12px; height: 4px"), (1, "display: block; height: 5px; width: 5px; margin-top: 4px")],
            &[[0., 0., 5., 21.], [0., 0., 5., 21.], [0., 0., 5., 4.], [0., 0., 5., 4.], [0., 16., 5., 5.]]),
        (&[(-1, "display: block; position: absolute"), (0, "display: block"), (1, "display: block; overflow: clip; height: 0"), (2, "display: block; margin-top: 12px"), (1, "display: block; height: 5px; width: 5px; margin-top: 4px")],
            &[[0., 0., 5., 17.], [0., 12., 5., 5.], [0., 12., 5., 0.], [0., 12., 5., 0.], [0., 12., 5., 5.]]),
        (&[(-1, "display: block; position: absolute"), (0, "display: block"), (1, "display: block; overflow: clip; height: 10px"), (2, "display: block; margin-top: -12px"), (1, "display: block; height: 5px; width: 5px; margin-top: 4px")],
            &[[0., 0., 5., 7.], [0., -12., 5., 19.], [0., -12., 5., 10.], [0., -12., 5., 0.], [0., 2., 5., 5.]]),
        (&[(-1, "display: block; position: absolute"), (0, "display: block"), (1, "display: block; overflow: clip; margin-top: 30px"), (2, "display: block; margin-top: 12px"), (1, "display: block; height: 5px; width: 5px; margin-top: 4px")],
            &[[0., 0., 5., 35.], [0., 30., 5., 5.], [0., 30., 5., 0.], [0., 30., 5., 0.], [0., 30., 5., 5.]]),
        (&[(-1, "display: block; position: absolute"), (0, "display: block"), (1, "display: block; overflow: clip; margin-bottom: 30px"), (1, "display: block; height: 5px; width: 5px; margin-top: 4px")],
            &[[0., 0., 5., 35.], [0., 30., 5., 5.], [0., 30., 5., 0.], [0., 30., 5., 5.]]),
        (&[(-1, "display: block; position: absolute"), (0, "display: block; height: 50px"), (1, "display: block; overflow: clip"), (2, "display: block; margin-top: 12px"), (1, "display: block; height: 5px; width: 5px; margin-top: 4px")],
            &[[0., 0., 5., 62.], [0., 12., 5., 50.], [0., 12., 5., 0.], [0., 12., 5., 0.], [0., 12., 5., 5.]]),
        (&[(-1, "display: block; position: absolute"), (0, "display: block; height: 50px"), (1, "display: block; overflow: clip; margin-bottom: 30px"), (2, "display: block; margin-top: 12px; height: 4px"), (1, "display: block; height: 5px; width: 5px; margin-top: 4px")],
            &[[0., 0., 5., 62.], [0., 12., 5., 50.], [0., 12., 5., 4.], [0., 12., 5., 4.], [0., 46., 5., 5.]]),
    ]);
}

/// The same box gets another height as soon as `clip` comes or goes.
#[test]
fn clip_that_comes_or_goes_moves_the_margins() {
    unsafe {
        let boxes = [(-1, "display: block; position: absolute"), (0, "display: block; overflow: hidden"), (1, "display: block; height: 4px; margin: 12px 0")];
        let (mut doc, nodes) = build(Tag::View, &boxes);
        for (overflow, height, y) in [("hidden", 28., 0.), ("clip", 4., 12.), ("hidden", 28., 0.), ("visible", 4., 12.), ("clip", 4., 12.)] {
            doc.set_attr(nodes[1], "style", Some(&format!("display: block; overflow: {overflow}")));
            doc.commit(280., 160.);
            let (page, rect) = (bounding_client_rect(nodes[0]), bounding_client_rect(nodes[1]));
            assert_eq!((page.h, rect.y, rect.h), (28., y, height), "{overflow}");
        }
    }
}

/// A margin in percent of a width that comes from the content: the width is found first, and then the heights.
#[test]
fn a_margin_in_percent_takes_from_the_last_width() {
    check(&[
        (&[(-1, "position:absolute"), (0, "display:block;max-height:15px;padding-bottom:4px"), (1, "display:block;height:0"), (2, "height:10px;width:20px;margin-top:5%"), (-1, "height:9px;width:9px")],
            &[[0., 0., 20., 5.], [0., 0., 20., 5.], [0., 1., 20., 0.], [0., 1., 20., 10.], [0., 0., 9., 9.]]),
        (&[(-1, ""), (0, "display:block;overflow:hidden"), (1, "display:grid;min-height:40px;width:60px"), (2, "display:flex;min-height:40px;padding-top:1px"), (0, "display:block;margin-bottom:11px"), (4, "display:block;max-height:15px"), (5, "display:block;margin:7px 0;height:50px;padding-bottom:4px;position:relative"), (6, "height:10px;width:20px;margin-top:5%"), (-1, "height:9px;width:9px")],
            &[[0., 0., 280., 80.], [0., 0., 280., 40.], [0., 0., 60., 40.], [0., 0., 60., 40.], [0., 40., 280., 29.], [0., 54., 280., 15.], [0., 54., 280., 50.], [0., 54., 20., 10.], [0., 80., 9., 9.]]),
        (&[(-1, "display:block;position:fixed;top:3px"), (0, "display:block;max-height:15px;width:60px"), (1, "display:block;margin-bottom:11px"), (2, "display:block;margin-top:5%"), (3, "display:block;margin-top:13px;min-height:40px;padding-bottom:4px;position:relative"), (1, "display:block;height:0"), (5, "margin-top:20px;margin-bottom:-9px;height:50px;padding-bottom:4px;position:absolute"), (6, "margin-top:-8px"), (7, "margin:7px 0"), (8, "height:10px;width:20px;margin:7px 0"), (-1, "height:9px;width:9px")],
            &[[0., 3., 60., 28.], [0., 16., 60., 15.], [0., 16., 60., 40.], [0., 16., 60., 40.], [0., 16., 60., 40.], [0., 67., 60., 0.], [0., 87., 20., 50.], [0., 79., 20., 38.], [0., 86., 20., 24.], [0., 93., 20., 10.], [0., 0., 9., 9.]]),
        (&[(-1, "position:absolute"), (0, "display:block;margin:7px 0;height:50px;border-top:1px solid"), (0, "display:block;padding-bottom:4px"), (0, "display:grid;height:50px"), (2, "display:block;margin-top:-8px;height:50px"), (4, "height:10px;width:20px;margin-top:5%"), (-1, "height:9px;width:9px")],
            &[[0., 0., 20., 161.], [0., 7., 20., 50.], [0., 64., 20., 47.], [0., 57., 20., 50.], [0., 57., 20., 10.], [0., 111., 20., 50.], [0., 0., 9., 9.]]),
        (&[(-1, "position:absolute"), (0, "margin-top:13px;height:60%;border-top:1px solid"), (1, "display:block"), (2, "display:block;height:0"), (3, "height:10px;width:20px;margin-top:5%"), (-1, "height:9px;width:9px")],
            &[[0., 0., 20., 15.], [0., 13., 20., 2.], [0., 14., 20., 1.], [0., 15., 20., 0.], [0., 15., 20., 10.], [0., 0., 9., 9.]]),
        (&[(-1, "position: absolute"), (0, "height: 10px; width: 20px; margin-top: 25%"), (0, "height: 5px; width: 40px")],
            &[[0., 0., 40., 25.], [0., 10., 20., 10.], [0., 20., 40., 5.]]),
        (&[(-1, "position: absolute"), (0, ""), (1, "height: 10px; width: 20px; margin-bottom: 25%"), (0, "height: 5px; width: 40px")],
            &[[0., 0., 40., 25.], [0., 0., 40., 20.], [0., 0., 20., 10.], [0., 20., 40., 5.]]),
        (&[(-1, "position: absolute"), (0, "display: block"), (1, "display: block; height: 10px; width: 20px; margin: 10% 0"), (0, "height: 5px; width: 40px")],
            &[[0., 0., 40., 23.], [0., 0., 40., 18.], [0., 4., 20., 10.], [0., 18., 40., 5.]]),
        (&[(-1, ""), (0, "position: absolute"), (1, ""), (2, "align-self: flex-start"), (3, "height: 10px; width: 20px; margin-top: calc(25% + 2px)"), (1, "height: 5px; width: 40px")],
            &[[0., 0., 280., 0.], [0., 0., 40., 22.], [0., 0., 40., 17.], [0., 0., 20., 17.], [0., 7., 20., 10.], [0., 17., 40., 5.]]),
        (&[(-1, "position: absolute"), (0, "width: 60px"), (1, "height: 10px; width: 20px; margin-top: 25%"), (0, "height: 5px; width: 40px")],
            &[[0., 0., 60., 30.], [0., 0., 60., 25.], [0., 15., 20., 10.], [0., 25., 40., 5.]]),
        (&[(-1, "align-items: flex-start"), (0, ""), (1, "height: 10px; width: 20px; margin-top: 25%"), (0, "height: 5px; width: 40px")],
            &[[0., 0., 280., 20.], [0., 0., 20., 15.], [0., 5., 20., 10.], [0., 15., 40., 5.]]),
        (&[(-1, ""), (0, "width: max-content"), (1, ""), (2, "align-self: flex-start"), (3, "height: 10px; width: 20px; margin-top: 25%"), (1, "height: 5px; width: 40px")],
            &[[0., 0., 280., 20.], [0., 0., 40., 20.], [0., 0., 40., 15.], [0., 0., 20., 15.], [0., 5., 20., 10.], [0., 15., 40., 5.]]),
        (&[(-1, ""), (0, "flex-direction: row"), (1, ""), (2, "align-self: flex-start"), (3, "height: 10px; width: 20px; margin: 10% 0"), (1, "height: 5px; width: 40px")],
            &[[0., 0., 280., 14.], [0., 0., 280., 14.], [0., 0., 20., 14.], [0., 0., 20., 14.], [0., 2., 20., 10.], [20., 0., 40., 5.]]),
        (&[(-1, ""), (0, "display: grid; position: absolute"), (1, ""), (2, "align-self: flex-start"), (3, "height: 10px; width: 20px; margin-top: 25%"), (1, "height: 5px; width: 40px")],
            &[[0., 0., 280., 0.], [0., 0., 40., 20.], [0., 0., 40., 15.], [0., 0., 20., 15.], [0., 5., 20., 10.], [0., 15., 40., 5.]]),
    ]);
}
