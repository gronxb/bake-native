//! What an `@container` condition measures: the content box of a container after a layout.
use super::offsets::{box_around, is_out_of_flow, is_piece_of_a_line};
use super::*;
use crate::doc::restyle::has_items;
use crate::sticky::dim_px;

impl DocCore {
    /// `None` when the size of `n` is unknown to a query, which then does not apply: an inline box and an element without
    /// a box cannot contain their size (CSS Conditional 5 §3.1). They stay the container that the query asks.
    pub(super) unsafe fn query_size(&self, n: *const Node) -> Option<(f32, f32)> {
        if matches!((*n).computed.display, DISPLAY_CONTENTS | DISPLAY_NONE) || is_piece_of_a_line(&*n) {
            return None;
        }
        let (parent, s) = ((*n).parent, &(*n).computed);
        // The layout knows no size of a box inside a paragraph, and gives an inline-block the whole width of a block.
        // A rule inside `n` can end the paragraph. That must not change the answer, or the rule takes turns with itself.
        let in_paragraph = parent.as_ref().is_some_and(|p| p.paragraph.as_ref().is_some_and(|p| !p.plain));
        let out_of_flow = is_out_of_flow(&*n);
        let around = box_around(&*n);
        let is_item = around.is_some_and(|around| has_items(around.computed.display));
        let in_line = || !is_item && around.is_some_and(|around| around.kind.is_text_host() || is_inline_block(s));
        if in_paragraph || !out_of_flow && in_line() {
            // An item is no inline box, also in a `display: contents` between it and its column or grid.
            let row = around.is_some_and(|around| around.computed.display != DISPLAY_GRID && around.computed.flex_direction % 2 == 0);
            let fills = !out_of_flow && if is_item { !row } else { !is_inline_block(s) };
            return Some(part_size(s, self.line_room(parent), fills));
        }
        let (mut w, mut h) = self.layout.content_size((*n).layout_id);
        // The layout gives a text out of the flow the size of its content, which counts as empty here.
        if out_of_flow && (*n).kind.is_text_host() {
            let empty = part_size(s, 0., false);
            let fits = |own: Dim, from: Dim, to: Dim| own == Dim::Auto && (from == Dim::Auto || to == Dim::Auto);
            w = if fits(s.width, s.left, s.right) { empty.0 } else { w };
            h = if fits(s.height, s.top, s.bottom) { empty.1 } else { h };
        }
        Some((w, h))
    }

    /// The width that a block in the line of `n` can fill.
    unsafe fn line_room(&self, mut n: *const Node) -> f32 {
        while let Some(node) = n.as_ref() {
            if let Some((w, _)) = self.query_size(node) {
                return w;
            }
            n = node.parent;
        }
        0.
    }
}

/// The content box of a block or an inline-block inside a paragraph that is a size container. Its own content does not
/// count, so without a size of its own it is empty, or it `fills` the `room`, as a block in the flow does.
fn part_size(s: &StyleComputed, room: f32, fills: bool) -> (f32, f32) {
    let border = |w: f32| if s.border_is_ring { 0. } else { w };
    let px = |d| dim_px(d, room);
    let across = px(s.padding_left) + px(s.padding_right) + border(s.border_width_left) + border(s.border_width_right);
    let down = px(s.padding_top) + px(s.padding_bottom) + border(s.border_width_top) + border(s.border_width_bottom);
    let used = |own: Dim, min: Dim, max: Dim, edges: f32, auto: f32, basis: f32| {
        let content = |d| dim_px(d, basis) - if s.box_sizing == 0 { 0. } else { edges };
        let size = if own == Dim::Auto { auto } else { content(own) };
        let size = if max == Dim::Auto { size } else { size.min(content(max)) };
        if min == Dim::Auto { size.max(0.) } else { size.max(content(min)).max(0.) }
    };
    let auto = if fills { room - px(s.margin_left) - px(s.margin_right) - across } else { 0. };
    (
        used(s.width, s.min_width, s.max_width, across, auto, room),
        used(s.height, s.min_height, s.max_height, down, 0., 0.),
    )
}

fn is_inline_block(s: &StyleComputed) -> bool {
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
            part_size(&style, 300., style.display == DISPLAY_BLOCK)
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
