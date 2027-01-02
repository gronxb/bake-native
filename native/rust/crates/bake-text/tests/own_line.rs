//! Blocks in a paragraph: each has a line of its own. The places are the ones of Chromium 159.0.8154.6 for a text of 10px
//! in lines of 20px. A letter is 5 wide here.
use std::sync::Arc;

use bake_text::inline::*;
use bake_text::*;

fn style() -> TextStyle {
    TextStyle { font_size: 10.0, ..Default::default() }
}

fn text(text: &str) -> InlineItem {
    InlineItem::Text { text: text.into(), style: style(), parent: None, nowrap: false }
}

const BREAK: InlineItem = InlineItem::Break { parent: None };

fn block([top, bottom]: [f64; 2], through: bool) -> InlineItem {
    InlineItem::Block { parent: None, margins: BlockMargins { top: Margin::new(top), bottom: Margin::new(bottom), through } }
}

fn inline_box(padding: f64) -> InlineBox {
    InlineBox {
        parent: None, style: style(), line_height: LineHeight::Px(20.0), vertical_align: VerticalAlign::Baseline,
        shaped_apart: false, rtl: false, margin: [0.0; 2], border: [0.0; 2], padding: [padding; 2], block_edges: [0.0; 2],
    }
}

fn size(width: f64, height: f64) -> AtomicMetrics {
    AtomicMetrics { width, height, baseline: height }
}

fn paragraph(items: Vec<InlineItem>, boxes: Vec<InlineBox>, rtl: bool) -> InlineParagraph {
    let block = BlockStyle { text: style(), line_height: LineHeight::Px(20.0), rtl, ..Default::default() };
    InlineParagraph::new(Arc::new(FixedBackend), items, boxes, block)
}

fn tops(layout: &InlineLayout) -> Vec<f64> {
    layout.lines.iter().map(|line| line.top).collect()
}

#[test]
fn a_block_is_alone_on_its_line_and_has_no_strut() {
    let items = || vec![text("aa"), BREAK, block([0.0; 2], false), text("cc")];
    for (height, whole) in [(20.0, 60.0), (10.0, 50.0), (50.0, 90.0)] {
        let l = paragraph(items(), vec![], false).layout(Some(320.0), &[size(320.0, height)]);
        assert_eq!((l.height, tops(&l), l.atomics.clone()), (whole, vec![0.0, 20.0, 20.0 + height], vec![(0.0, 20.0)]));
        assert_eq!(l.fragments.iter().map(|f| (f.line, f.x)).collect::<Vec<_>>(), [(0, 0.0), (2, 0.0)]);
    }
    // The line breaks around it do not depend on its width, and a centred text does not move it.
    let l = paragraph(items(), vec![], false).layout(Some(50.0), &[size(320.0, 20.0)]);
    assert_eq!((l.lines.len(), l.width), (3, 320.0));
}

#[test]
fn margins_collapse_between_blocks_and_not_with_lines() {
    let two = |a, b| vec![text("aa"), BREAK, block(a, false), block(b, false), text("dd")];
    let one = |a, through| vec![text("aa"), BREAK, block(a, through), text("cc")];
    let (line, none) = (size(320.0, 20.0), size(320.0, 0.0));
    for (items, sizes, height, at) in [
        (two([0.0, 8.0], [12.0, 0.0]), vec![line; 2], 92.0, vec![20.0, 52.0]),
        (two([0.0, -4.0], [12.0, 0.0]), vec![line; 2], 88.0, vec![20.0, 48.0]),
        (two([0.0, -4.0], [-6.0, 0.0]), vec![line; 2], 74.0, vec![20.0, 34.0]),
        (one([8.0, 0.0], false), vec![line], 68.0, vec![28.0]),
        (one([0.0, 0.0], true), vec![none], 40.0, vec![20.0]),
        (one([8.0, 12.0], true), vec![none], 52.0, vec![28.0]),
        // Three that touch: the one in the middle has nothing between its own.
        (vec![block([0.0, 4.0], false), block([8.0, 12.0], true), block([10.0, 0.0], false)], vec![line, none, line], 52.0, vec![0.0, 28.0, 32.0]),
    ] {
        let l = paragraph(items, vec![], false).layout(Some(320.0), &sizes);
        assert_eq!((l.height, l.atomics.iter().map(|a| a.1).collect::<Vec<_>>()), (height, at));
    }
}

#[test]
fn a_paragraph_tells_the_margins_at_its_ends() {
    let (line, none) = (size(320.0, 20.0), size(320.0, 0.0));
    let ends = |items, sizes: &[AtomicMetrics]| {
        let l = paragraph(items, vec![], false).layout(Some(320.0), sizes);
        (l.height, l.margins().top.px(), l.margins().bottom.px(), l.margins().through)
    };
    assert_eq!(ends(vec![block([8.0, 6.0], false)], &[line]), (34.0, 8.0, 6.0, false));
    assert_eq!(ends(vec![block([8.0, 6.0], false), text("cc")], &[line]), (54.0, 8.0, 0.0, false));
    assert_eq!(ends(vec![text("aa"), BREAK, block([8.0, 6.0], false)], &[line]), (54.0, 0.0, 6.0, false));
    assert_eq!(ends(vec![block([8.0, 6.0], true), block([2.0, 9.0], true)], &[none; 2]), (9.0, 9.0, 0.0, true));
    assert_eq!(ends(vec![text("aa")], &[]), (20.0, 0.0, 0.0, false));
}

#[test]
fn an_inline_box_around_a_block_has_pieces_before_and_after_it_only() {
    let inside = |t: &str| InlineItem::Text { text: t.into(), style: style(), parent: Some(0), nowrap: false };
    let block = || InlineItem::Block { parent: Some(0), margins: BlockMargins::default() };
    let pieces = |items| {
        let l = paragraph(items, vec![inline_box(5.0)], false).layout(Some(320.0), &[size(320.0, 20.0)]);
        l.boxes.iter().map(|b| (b.line, b.x, b.width, b.first, b.last)).collect::<Vec<_>>()
    };
    let (open, close) = (InlineItem::Open(0), InlineItem::Close(0));
    assert_eq!(
        pieces(vec![text("aa"), open.clone(), inside("bb"), BREAK, block(), inside("dd"), close.clone(), text("ee")]),
        [(0, 10.0, 15.0, true, false), (2, 0.0, 15.0, false, true)]
    );
    // Its end stands on the line after the block.
    assert_eq!(
        pieces(vec![text("aa"), open, BREAK, block(), close, text("ee")]),
        [(0, 10.0, 5.0, true, false), (2, 0.0, 5.0, false, true)]
    );
}

#[test]
fn a_block_counts_for_the_width_of_the_text() {
    let p = paragraph(vec![text("aa"), BREAK, block([0.0; 2], false), text("cc dddd")], vec![], false);
    for (width, most, least) in [(5.0, 35.0, 20.0), (100.0, 100.0, 100.0)] {
        let sizes = [size(width, 20.0)];
        assert_eq!((p.layout(None, &sizes).width, p.layout_min_content(&sizes).width), (most, least));
        assert_eq!((p.intrinsic_width(false, &sizes), p.intrinsic_width(true, &sizes)), (most, least));
    }
}

#[test]
fn a_block_parts_text_that_runs_from_right_to_left() {
    for rtl in [false, true] {
        let l = paragraph(vec![text("אב"), BREAK, block([0.0; 2], false), text("גד")], vec![], rtl).layout(Some(320.0), &[size(320.0, 20.0)]);
        let x = if rtl { 310.0 } else { 0.0 };
        assert_eq!(l.fragments.iter().map(|f| (f.line, f.x, f.rtl)).collect::<Vec<_>>(), [(0, x, true), (2, x, true)]);
        assert_eq!((l.height, l.atomics), (60.0, vec![(0.0, 20.0)]));
    }
}
