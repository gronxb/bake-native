//! What an `@container` condition measures: the content box of a container after a layout.
use super::container_room::Rooms;
use super::grid_columns::items_of;
use super::offsets::{box_around, is_out_of_flow, is_piece_of_a_line};
use super::*;
use crate::doc::restyle::has_items;
use crate::sticky::dim_px;
use bake_css::CssContainerType;

impl DocCore {
    /// `None` when the size of `n` is unknown to a query, which then does not apply: an inline box and an element without
    /// a box cannot contain their size (CSS Conditional 5 §3.1). They stay the container that the query asks.
    pub(super) unsafe fn query_size(&mut self, n: *const Node, rooms: &mut Rooms<impl NativeHostConfig>) -> Option<(f32, f32)> {
        if matches!((*n).computed.display, DISPLAY_CONTENTS | DISPLAY_NONE) || is_piece_of_a_line(&*n) {
            return None;
        }
        let s = &(*n).computed;
        // The layout knows no size of a box inside a paragraph, and gives an inline-block the whole width of a block.
        // A rule inside `n` can end the paragraph. That must not change the answer, or the rule takes turns with itself.
        let in_paragraph = (*n).parent.as_ref().is_some_and(|p| p.paragraph.as_ref().is_some_and(|p| !p.plain));
        let out_of_flow = is_out_of_flow(&*n);
        let around = box_around(&*n);
        let is_item = around.is_some_and(|around| has_items(around.computed.display));
        let in_line = || !is_item && around.is_some_and(|around| around.kind.is_text_host() || is_inline_block(s));
        // An item is no inline box, also in a `display: contents` between it and its column or grid. In a row it is as wide
        // as its content, which counts as empty, unless it grows.
        let in_row = is_item && around.is_some_and(|around| is_row(around));
        let fills = !out_of_flow && if in_row { grows(s) } else { is_item || !is_inline_block(s) };
        if in_paragraph || !out_of_flow && in_line() {
            let room = if let Some(around) = around { self.room_in(around, rooms) } else { 0. };
            let (w, h) = part_size(s, room, if fills { None } else { Some(0.) }, None);
            return Some((if in_row { w.min(widest_in_row(s, room)) } else { w }, h));
        }
        let (mut w, mut h) = self.layout.content_size((*n).layout_id);
        // The layout gives a text out of the flow the size of its content, which counts as empty here.
        if out_of_flow && (*n).kind.is_text_host() {
            let empty = part_size(s, 0., Some(0.), None);
            let fits = |own: Dim, from: Dim, to: Dim| own == Dim::Auto && (from == Dim::Auto || to == Dim::Auto);
            w = if fits(s.width, s.left, s.right) { empty.0 } else { w };
            h = if fits(s.height, s.top, s.bottom) { empty.1 } else { h };
        }
        // The layout counts the content of a container for its size. A rule that changes the content would change its own
        // answer, so what comes from the content is left out here.
        if is_container(&*n) && !out_of_flow && let Some(around) = around {
            let in_grid = self.width_in_grid(&*n, around, rooms);
            let (room, (laid_out, high)) = self.room_around(around, rooms);
            // An item is as high as a row of one line that says its height.
            let stretched = in_row && (s.align_self == 1 || s.align_self == 0 && around.computed.align_items == 0);
            let stretched = stretched && around.computed.height != Dim::Auto && around.computed.flex_wrap == 0;
            let empty = || part_size(s, room, if fills { None } else { Some(0.) }, stretched.then_some(high));
            let narrower = (room - laid_out).abs() > 0.01 && !has_tracks(around);
            if let Some(width) = in_grid {
                w = width;
            } else if narrower || in_row && s.flex_basis == Dim::Auto && !grows(s) {
                // The layout can have made an item with a width narrower to fit its row.
                let laid_out = if in_row && !narrower && s.width != Dim::Auto { w } else { f32::INFINITY };
                w = empty().0.min(laid_out);
                if in_row {
                    w = w.min(widest_in_row(s, room));
                }
            }
            if (*n).css_computed.as_deref().is_some_and(|css| css.c1.container_type == CssContainerType::Size) && (stretched || is_as_high_as_its_content(&*n)) {
                h = empty().1;
            }
        }
        Some((w, h))
    }
}

pub(super) fn is_container(n: &Node) -> bool {
    n.css_computed.as_deref().is_some_and(|css| css.c1.container_type != CssContainerType::Normal)
}

/// Whether the items of `n` stand side by side. A flex `<Text>` is a row in CSS, unless it says more. The layout of the core
/// makes it a column, but the conditions hold as in a browser.
pub(super) fn is_row(n: &Node) -> bool {
    let says_direction = || {
        n.style.get(StyleKey::FlexDirection).is_some()
            || n.css_computed.as_deref().is_some_and(|css| css.declared.contains_key("flex-direction"))
    };
    n.computed.display != DISPLAY_GRID && (n.computed.flex_direction % 2 == 0 || n.kind.is_text_host() && !says_direction())
}

pub(super) fn grows(s: &StyleComputed) -> bool {
    s.flex.or(s.flex_grow).is_some_and(|grow| grow > 0.)
}

/// Whether a grid says how large its tracks are.
pub(super) fn has_tracks(n: &Node) -> bool {
    n.computed.grid_columns > 1
        || n.css_computed.as_deref().is_some_and(|css| {
            !css.grid.grid_template_columns.is_empty() || !css.grid.grid_template_rows.is_empty()
        })
}

/// Whether nothing but its content gives `n` its height. An item in a row or a grid can be as high as the others, so there
/// it is the only one.
unsafe fn is_as_high_as_its_content(n: &Node) -> bool {
    let s = &n.computed;
    if s.height != Dim::Auto || s.aspect_ratio != AspectRatio::Auto || is_out_of_flow(n) || n.is_root {
        return false;
    }
    box_around(n).is_some_and(|around| match around.computed.display {
        display if !has_items(display) => true,
        DISPLAY_GRID => !has_tracks(around) && items_of(around).len() == 1 && is_as_high_as_its_content(around),
        _ if is_row(around) => items_of(around).len() == 1 && is_as_high_as_its_content(around),
        _ => !grows(s),
    })
}

/// What the padding and the border of a box in `room` take, across and down.
pub(super) fn edges(s: &StyleComputed, room: f32) -> (f32, f32) {
    let border = |w: f32| if s.border_is_ring { 0. } else { w };
    let px = |d| dim_px(d, room);
    (
        px(s.padding_left) + px(s.padding_right) + border(s.border_width_left) + border(s.border_width_right),
        px(s.padding_top) + px(s.padding_bottom) + border(s.border_width_top) + border(s.border_width_bottom),
    )
}

/// The content box of a box in `room`. Without a size of its own it is as wide as its `content`, which is empty for a
/// container, or `None` when it fills the room, as a block in the flow does. An item of a row fills its height, `high`.
pub(super) fn part_size(s: &StyleComputed, room: f32, content: Option<f32>, high: Option<f32>) -> (f32, f32) {
    let px = |d| dim_px(d, room);
    let (across, down) = edges(s, room);
    let used = |own: Dim, min: Dim, max: Dim, edges: f32, auto: f32, basis: f32| {
        let content = |d| dim_px(d, basis) - if s.box_sizing == 0 { 0. } else { edges };
        let size = if own == Dim::Auto { auto } else { content(own) };
        let size = if max == Dim::Auto { size } else { size.min(content(max)) };
        if min == Dim::Auto { size.max(0.) } else { size.max(content(min)).max(0.) }
    };
    let auto = content.unwrap_or_else(|| room - px(s.margin_left) - px(s.margin_right) - across);
    let high = high.map_or(0., |high| high - px(s.margin_top) - px(s.margin_bottom) - down);
    (
        used(s.width, s.min_width, s.max_width, across, auto, room),
        used(s.height, s.min_height, s.max_height, down, high, 0.),
    )
}

/// How wide the content box of a container can be as an item of a row with this `room`. An item that shrinks is no wider than
/// the row, and what is in a container does not stop it.
fn widest_in_row(s: &StyleComputed, room: f32) -> f32 {
    if s.flex_shrink.unwrap_or(1.) < 1. {
        return f32::INFINITY;
    }
    let edges = edges(s, room).0;
    let least = if s.min_width == Dim::Auto { 0. } else { dim_px(s.min_width, room) - if s.box_sizing == 0 { 0. } else { edges } };
    (room - dim_px(s.margin_left, room) - dim_px(s.margin_right, room) - edges).max(least).max(0.)
}

pub(super) fn is_inline_block(s: &StyleComputed) -> bool {
    matches!(s.display, DISPLAY_INLINE_BLOCK | DISPLAY_INLINE_FLEX)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::style::StyleSpecified;
    use crate::tags::Tag;

    #[test]
    fn a_part_of_a_paragraph_is_as_wide_as_css_says() {
        let of = |change: &dyn Fn(&mut StyleComputed)| {
            let (own, parent) = (StyleSpecified::default(), InheritedStyle::default());
            let mut style = StyleComputed::resolve(Tag::Text, &own, parent, 300., 480., 16.);
            style.display = DISPLAY_INLINE_BLOCK;
            change(&mut style);
            part_size(&style, 300., if style.display == DISPLAY_BLOCK { None } else { Some(0.) }, None)
        };
        let block = |s: &mut StyleComputed| s.display = DISPLAY_BLOCK;
        let edges = |s: &mut StyleComputed| (s.padding_left, s.border_width_right) = (Dim::Point(6.), 4.);
        assert_eq!(of(&|_| ()), (0., 0.), "an inline-block is empty");
        assert_eq!(of(&|s| block(s)), (300., 0.), "a block fills the line");
        assert_eq!(of(&|s| (block(s), edges(s), s.margin_left = Dim::Point(20.)).0), (270., 0.), "but for its edges");
        assert_eq!(of(&|s| (edges(s), s.width = Dim::Percent(50.)).0), (140., 0.), "border-box");
        assert_eq!(of(&|s| (edges(s), s.width = Dim::Percent(50.), s.box_sizing = 0).0), (150., 0.), "content-box");
        assert_eq!(of(&|s| (block(s), s.max_width = Dim::Point(90.)).0), (90., 0.), "max-width");
        assert_eq!(of(&|s| s.min_width = Dim::Point(80.)), (80., 0.), "min-width");
        assert_eq!(of(&|s| s.height = Dim::Point(40.)), (0., 40.), "a height");
    }
}
