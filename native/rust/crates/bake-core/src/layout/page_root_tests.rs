//! The three boxes alone, without a document. What Chromium does with whole pages is in `tests/page_root.rs`.
use super::*;
use crate::style::StyleSpecified;
use crate::sticky::POSITION_RELATIVE;
use crate::tags::Tag;

const WINDOW: (f32, f32) = (200., 100.);

fn block() -> StyleComputed {
    let own = StyleSpecified::default();
    let style = StyleComputed::resolve_with_dpr(Tag::View, &own, Default::default(), WINDOW.0, WINDOW.1, 16., 1., None);
    StyleComputed { display: DISPLAY_BLOCK, ..style }
}

/// A page with one child of this height, laid out in the window.
fn page(styles: &PageStyles, child_height: f32) -> (TaffyLayout, LayoutNodeId, LayoutNodeId) {
    let mut layout = TaffyLayout::new();
    let (window, child) = (layout.create_page(), layout.create(std::ptr::null_mut()));
    let sized = |w, h| Style { display: Display::Block, size: Size { width: w, height: h }, ..Style::default() };
    layout.tree.set_style(window, sized(Dimension::length(WINDOW.0), Dimension::length(WINDOW.1))).unwrap();
    layout.tree.set_style(child, sized(Dimension::auto(), Dimension::length(child_height))).unwrap();
    layout.set_children(window, &[child]);
    set(&mut layout, window, styles);
    (layout, window, child)
}

fn set(layout: &mut TaffyLayout, window: LayoutNodeId, styles: &PageStyles) {
    layout.set_page(styles, [None; 3], WINDOW.0, WINDOW.1);
    layout.compute(window, WINDOW.0, WINDOW.1, |_, _| (0., 0.));
}

fn sides(frame: Frame) -> [f32; 4] {
    [frame.x, frame.y, frame.w, frame.h]
}

#[test]
fn a_child_is_placed_from_the_box_that_its_position_names() {
    let html = StyleComputed { padding_top: Dim::Point(5.), ..block() };
    let body = StyleComputed { position: POSITION_RELATIVE, margin_left: Dim::Point(10.), ..block() };
    let root = StyleComputed { padding_top: Dim::Point(7.), padding_left: Dim::Point(3.), ..block() };
    let (layout, _, child) = page(&[html, body, root], 20.);
    assert_eq!(sides(layout.frame(child)), [3., 7., 187., 20.]);
    assert_eq!(layout.page_offset(PlacedFrom::Flow), (10., 5.));
    assert_eq!(layout.page_offset(PlacedFrom::Absolute), (10., 5.));
    assert_eq!(layout.page_offset(PlacedFrom::Fixed), (0., 0.));
    assert_eq!(sides(layout.page_frame(PlacedFrom::Flow, WINDOW)), [10., 5., 190., 27.]);
    assert_eq!(sides(layout.page_frame(PlacedFrom::Fixed, WINDOW)), [0., 0., 200., 100.]);
}

#[test]
fn the_page_ends_where_its_content_or_its_own_height_ends() {
    let high = StyleComputed { height: Dim::Percent(100.), ..block() };
    let end = |styles: &PageStyles, height| page(styles, height).0.page_end(height, height, WINDOW.1, false);
    assert_eq!(end(&[block(), block(), block()], 30.), 30.);
    assert_eq!(end(&[block(), block(), block()], 300.), 300.);
    // The height is that of the window: the content says how much of it is used.
    assert_eq!(end(&[high, high, high], 30.), 30.);
    assert_eq!(end(&[high, high, high], 300.), 300.);
    let below = StyleComputed { padding_top: Dim::Point(20.), ..block() };
    assert_eq!(end(&[below, block(), block()], 90.), 110.);
}

/// The children stay in the page when `#root` or `body` has no box, and go back when it has one again.
#[test]
fn a_box_with_display_contents_hands_its_children_to_the_one_around_it() {
    let body = StyleComputed { padding_top: Dim::Point(4.), ..block() };
    let root = StyleComputed { padding_top: Dim::Point(6.), ..block() };
    let gone = StyleComputed { display: DISPLAY_CONTENTS, ..block() };
    let (mut layout, window, child) = page(&[block(), body, root], 20.);
    for (styles, top, holder) in [
        ([block(), body, gone], 4., 1),
        ([block(), gone, root], 6., 2),
        ([block(), gone, gone], 0., 0),
        ([block(), body, root], 10., 2),
    ] {
        set(&mut layout, window, &styles);
        assert_eq!(layout.page_offset(PlacedFrom::Flow).1 as f32 + layout.frame(child).y, top);
        let page = layout.page.as_ref().unwrap();
        assert_eq!(layout.child_box(window), page.ids[holder]);
        assert_eq!(layout.tree.children(page.ids[holder]).unwrap(), [child]);
    }
}

#[test]
fn the_boxes_go_with_the_root() {
    let (mut layout, window, child) = page(&[block(), block(), block()], 20.);
    layout.remove(child);
    layout.remove(window);
    assert_eq!(layout.tree.total_node_count(), 0);
}
