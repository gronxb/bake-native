//! A box that continues from the line above starts at the edge of its line, also when that line
//! begins with the edge of a nested box (`box-decoration-break: slice`). The expected values are
//! what Chromium 159.0.8154.6 gives for a font with 5 px letters, except the left edges in
//! right-to-left text.

use std::sync::Arc;

use bake_text::inline::InlineItem::{Close, Open};
use bake_text::inline::*;
use bake_text::*;

fn style() -> TextStyle {
    TextStyle { font_size: 10.0, ..Default::default() }
}

/// `padding: 0 4px` and `margin: 0 <margin>px`.
fn padded(parent: Option<usize>, margin: f64) -> InlineBox {
    InlineBox {
        parent,
        style: style(),
        line_height: LineHeight::Normal,
        vertical_align: VerticalAlign::Baseline,
        shaped_apart: false,
        rtl: false,
        margin: [margin; 2],
        border: [0.0; 2],
        padding: [4.0; 2],
        block_edges: [0.0; 2],
    }
}

fn text(t: &str, parent: usize) -> InlineItem {
    InlineItem::Text { text: t.into(), style: style(), parent: Some(parent), nowrap: false }
}

/// (box, line, left, right, starts here, ends here), by box and line.
type Side = (usize, usize, f64, f64, bool, bool);

fn sides(rtl: bool, width: f64, items: Vec<InlineItem>, mut boxes: Vec<InlineBox>) -> Vec<Side> {
    boxes.iter_mut().for_each(|b| b.rtl = rtl);
    let block = BlockStyle { text: style(), white_space: WhiteSpace::PreLine, rtl, ..Default::default() };
    let p = InlineParagraph::new(Arc::new(FixedBackend), items, boxes, block);
    let l = p.layout(Some(width), &[]);
    let mut v: Vec<_> = l.boxes.iter().map(|f| (f.inline_box, f.line, f.x, f.x + f.width, f.first, f.last)).collect();
    v.sort_by_key(|f| (f.0, f.1));
    v
}

/// `before`, then `after` in a nested box, both in the outer box. The nested box begins line two.
fn nested(before: &str, after: &str, margin: f64) -> (Vec<InlineItem>, Vec<InlineBox>) {
    let items = vec![Open(0), text(before, 0), Open(1), text(after, 1), Close(1), Close(0)];
    (items, vec![padded(None, 0.0), padded(Some(0), margin)])
}

/// The same with two nested boxes that start at one place.
fn nested_twice(before: &str, after: &str) -> (Vec<InlineItem>, Vec<InlineBox>) {
    let items = vec![Open(0), text(before, 0), Open(1), Open(2), text(after, 2), Close(2), Close(1), Close(0)];
    (items, vec![padded(None, 0.0), padded(Some(0), 0.0), padded(Some(1), 0.0)])
}

#[test]
fn the_padding_of_a_nested_box_is_inside_the_continued_box() {
    let (items, boxes) = nested("abcd ", "efgh", 0.0);
    let want = [(0, 0, 0.0, 24.0, true, false), (0, 1, 0.0, 32.0, false, true), (1, 1, 0.0, 28.0, true, true)];
    assert_eq!(sides(false, 35.0, items, boxes), want);
}

#[test]
fn the_margin_of_a_nested_box_is_inside_the_continued_box() {
    let (items, boxes) = nested("abcd ", "efgh", 3.0);
    let want = [(0, 0, 0.0, 24.0, true, false), (0, 1, 0.0, 38.0, false, true), (1, 1, 3.0, 31.0, true, true)];
    assert_eq!(sides(false, 41.0, items, boxes), want);
}

#[test]
fn two_nested_boxes_that_start_together_are_inside_the_continued_box() {
    let (items, boxes) = nested_twice("abcd ", "efgh");
    let want = [
        (0, 0, 0.0, 24.0, true, false),
        (0, 1, 0.0, 40.0, false, true),
        (1, 1, 0.0, 36.0, true, true),
        (2, 1, 4.0, 32.0, true, true),
    ];
    assert_eq!(sides(false, 45.0, items, boxes), want);
}

#[test]
fn an_empty_nested_box_after_a_forced_break_is_inside_the_continued_box() {
    let items = vec![Open(0), text("abcd\n", 0), Open(1), Close(1), text("efgh", 0), Close(0)];
    let want = [(0, 0, 0.0, 24.0, true, false), (0, 1, 0.0, 32.0, false, true), (1, 1, 0.0, 8.0, true, true)];
    assert_eq!(sides(false, 60.0, items, vec![padded(None, 0.0), padded(Some(0), 0.0)]), want);
}

#[test]
fn an_empty_nested_box_and_the_one_after_it_are_inside_the_continued_box() {
    let items = vec![Open(0), text("abcd\n", 0), Open(1), Close(1), Open(2), text("efgh", 2), Close(2), Close(0)];
    let want = [
        (0, 0, 0.0, 24.0, true, false),
        (0, 1, 0.0, 40.0, false, true),
        (1, 1, 0.0, 8.0, true, true),
        (2, 1, 8.0, 36.0, true, true),
    ];
    assert_eq!(sides(false, 60.0, items, vec![padded(None, 0.0), padded(Some(0), 0.0), padded(Some(0), 0.0)]), want);
}

/// The end edge belongs to the line of the content before it, so it never begins a line.
#[test]
fn the_end_edge_of_a_nested_box_stays_on_the_line_above() {
    for (before, width) in [("abcd ", 35.0), ("abcd\n", 60.0)] {
        let items = vec![Open(0), Open(1), text(before, 1), Close(1), text("efgh", 0), Close(0)];
        let want = [(0, 0, 0.0, 32.0, true, false), (0, 1, 0.0, 24.0, false, true), (1, 0, 4.0, 32.0, true, true)];
        assert_eq!(sides(false, width, items, vec![padded(None, 0.0), padded(Some(0), 0.0)]), want, "{before:?}");
    }
}

/// The continued edge is on the right.
/// Only the right edges are measured in Chromium. The left edges are calculated with 5 px letters,
/// because Chromium took the Hebrew letters from another font.
#[test]
fn a_continued_box_in_a_right_to_left_paragraph_starts_at_the_right_edge() {
    let (items, boxes) = nested("שלום ", "אבגד", 0.0);
    let want = [(0, 0, 11.0, 35.0, true, false), (0, 1, 3.0, 35.0, false, true), (1, 1, 7.0, 35.0, true, true)];
    assert_eq!(sides(true, 35.0, items, boxes), want, "padding");

    let (items, boxes) = nested("שלום ", "אבגד", 3.0);
    let want = [(0, 0, 17.0, 41.0, true, false), (0, 1, 3.0, 41.0, false, true), (1, 1, 10.0, 38.0, true, true)];
    assert_eq!(sides(true, 41.0, items, boxes), want, "margin");

    let (items, boxes) = nested_twice("שלום ", "אבגד");
    let want = [
        (0, 0, 21.0, 45.0, true, false),
        (0, 1, 5.0, 45.0, false, true),
        (1, 1, 9.0, 45.0, true, true),
        (2, 1, 13.0, 41.0, true, true),
    ];
    assert_eq!(sides(true, 45.0, items, boxes), want, "two boxes");
}
