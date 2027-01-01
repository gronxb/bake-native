//! What a `body` with an `overflow` of its own scrolls by itself, and which boxes of the page stay in the window while it
//! scrolls.
//!
//! In a browser `html` and such a `body` scroll one by one, and each moves only the boxes that it places. A host has one
//! scroll view for both, which goes as far as both together. So what the one that scrolls does not place is held.
use super::fixed_box::NOISE;
use super::page_root::{PlacedFrom, Sides};
use super::*;
use taffy::MaybeResolve;
use taffy::style::Direction;

/// Sideways and down.
pub(crate) type Axes = (bool, bool);

/// The boxes that stay in the window, in each axis.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub(crate) struct PageHolds {
    /// The children of the page, by what each is placed from: [`PlacedFrom`] in its order.
    placed: [Axes; 3],
    /// What paints `html`, `body` and `#root`.
    boxes: [Axes; 3],
}

impl PageHolds {
    pub(crate) fn placed(&self, from: PlacedFrom) -> Axes {
        self.placed[from as usize]
    }

    pub(crate) fn page_box(&self, i: usize) -> Axes {
        self.boxes[i]
    }
}

/// Where the content of a `body` that scrolls by itself can be seen.
#[derive(Clone, Copy, Debug)]
pub(crate) struct BodyPort {
    /// Its edges inside the border, in the window.
    pub edges: Sides,
    pub top: f32,
    pub scrolls: Axes,
    /// Whether it scrolls from its right end.
    pub from_right: bool,
}

impl BodyPort {
    /// How far it scrolls to content that goes to `content`, sideways and down. Not at all if both together have no area.
    pub(crate) fn range(&self, content: Sides) -> (f32, f32) {
        let all = self.edges.join(content);
        // What lies before its start cannot be seen.
        let (left, right) = if self.from_right { (all.left, self.edges.right) } else { (self.edges.left, all.right) };
        if right <= left || all.down <= self.top {
            return (0., 0.);
        }
        let sideways = if self.from_right { self.edges.left - content.left } else { content.right - self.edges.right };
        let way = |scrolls: bool, way: f32| if scrolls { way.max(0.) } else { 0. };
        (way(self.scrolls.0, sideways), way(self.scrolls.1, content.down - self.edges.down))
    }
}

/// Whether a box stays in the window in one axis. `in_body`: body places it. `on_window`: in the end the window itself
/// places it. `html` and `body`: whether each has something to scroll to. Where both do, nobody knows which one is meant,
/// and all moves.
fn is_held((in_body, on_window): (bool, bool), html: bool, body: bool) -> bool {
    match (html, body) {
        (true, true) => false,
        (false, true) => !in_body,
        (_, false) => on_window,
    }
}

impl TaffyLayout {
    /// Whether a box of the page can stay in the window while another moves. Never on an ordinary page.
    pub(crate) fn page_has_limits(&self) -> bool {
        self.page.as_ref().is_some_and(|page| page.limits)
    }

    /// Which boxes stay in the window while `html` scrolls in the axes `html`, and `body` in `body`.
    pub(crate) fn page_holds(&self, html: Axes, body: Axes) -> PageHolds {
        let Some(page) = self.page.as_ref().filter(|page| page.limits) else { return PageHolds::default() };
        let held = |chain| (is_held(chain, html.0, body.0), is_held(chain, html.1, body.1));
        let kinds = [PlacedFrom::Flow, PlacedFrom::Absolute, PlacedFrom::Fixed];
        PageHolds {
            placed: kinds.map(|from| held(self.page_chain(page, from, page.holder + 1))),
            boxes: [0, 1, 2].map(|i| held(self.page_chain(page, self.placed_from(page, i), i))),
        }
    }

    /// Whether the boxes that the page places from `from` are content of a `body` that scrolls by itself.
    pub(crate) fn scrolls_in_body(&self, from: PlacedFrom) -> bool {
        self.page.as_ref().is_some_and(|page| page.scrolls_body() && self.page_chain(page, from, page.holder + 1).0)
    }

    /// None: `body` does not scroll by itself.
    pub(crate) fn body_port(&self) -> Option<BodyPort> {
        let page = self.page.as_ref().filter(|page| page.scrolls_body())?;
        let (l, css) = (self.tree.layout(page.ids[1]).ok()?, |v| self.grid.css(v));
        let sides = self.page_box_sides(page, 1);
        Some(BodyPort {
            edges: Sides {
                left: sides.left + css(l.border.left),
                right: sides.right - css(l.border.right),
                down: sides.down - css(l.border.bottom),
            },
            top: sides.down - css(l.size.height) + css(l.border.top),
            scrolls: page.scrolls,
            from_right: self.starts_at_end(page.ids[1]).0,
        })
    }

    /// Where what is in the flow of a `body` that scrolls by itself ends, with its margins and the padding of `body`. That
    /// counts also without an area, and where `top` or a transform moves it, both places count (CSS Overflow 3 §2.2).
    pub(crate) fn body_flow(&self) -> Sides {
        let none = Sides::NONE;
        let Some(page) = self.page.as_ref().filter(|page| page.scrolls_body()) else { return none };
        let (Ok(body), Ok(style)) = (self.tree.layout(page.ids[1]), self.tree.style(page.ids[1])) else { return none };
        let (x, y) = self.page_box_offset(page, PlacedFrom::Flow, 2);
        let mut before = Margins::default();
        self.in_flow(page.ids[1]).fold(none, |sides, (l, own, id)| {
            let moved = relative_way(own, body.content_box_size(), style.direction == Direction::Rtl);
            let css = |from: f64, way: f32| self.grid.exact(from + f64::from(way)) as f32;
            let (left, top) = (l.location.x - moved.0, l.location.y - moved.1);
            sides.join(Sides {
                left: css(x, left - l.margin.left - body.padding.left),
                right: css(x, left + l.size.width + l.margin.right + body.padding.right),
                down: css(y, top + l.size.height + self.margin_below(id, style.display == Display::Block, &mut before) + body.padding.bottom),
            })
        })
    }

    /// The boxes in the flow of box `id`. Not an open dialog, which lies above the page.
    fn in_flow(&self, id: LayoutNodeId) -> impl DoubleEndedIterator<Item = (&taffy::Layout, &Style, LayoutNodeId)> {
        let children = self.tree.children(id).unwrap_or_default().into_iter();
        let is_open = |id| {
            let node = self.node_context(id);
            node.is_some_and(|node| unsafe { (*node).element_state.intersects(crate::events::TOP_LAYER_STATES) })
        };
        children.filter_map(|id| Some((self.tree.layout(id).ok()?, self.tree.style(id).ok()?, id))).filter(move |&(_, style, id)| {
            style.display != Display::None && !matches!(style.position, Position::Absolute | Position::Fixed) && !is_open(id)
        })
    }

    /// What the margin below box `id` adds to where the box ends. In a block (`collapses`) it is one with those of the last
    /// boxes in it, and in an empty box also with what lies above it, which the place of the box has already. `before`: the
    /// margin below the box before this one, and then below this one.
    fn margin_below(&self, id: LayoutNodeId, collapses: bool, before: &mut Margins) -> f32 {
        let Ok(l) = self.tree.layout(id) else { return 0. };
        if !collapses {
            return l.margin.bottom;
        }
        let mut margins = Margins::default();
        if !self.margins_out(id, &mut margins) {
            *before = margins.and(l.margin.bottom);
            return before.sum();
        }
        let above = margins.and(l.margin.top).and(before.most).and(before.least);
        *before = above.and(l.margin.bottom);
        before.sum() - above.sum()
    }

    /// Adds the margins in box `id` that go through its lower edge (CSS 2.2 §8.3.1). True: the box is empty, so they go through
    /// the upper one too.
    fn margins_out(&self, id: LayoutNodeId, margins: &mut Margins) -> bool {
        let (Ok(l), Ok(style)) = (self.tree.layout(id), self.tree.style(id)) else { return false };
        let is_open = l.padding.bottom + l.border.bottom == 0. && style.overflow == Default::default();
        // A part of a height that comes from the content is none. Then the box is lower than the part of what came out of it.
        let around = self.tree.parent(id).filter(|&id| self.tree.style(id).is_ok_and(|style| style.size.height != Dimension::auto()));
        let around = around.and_then(|id| Some(self.tree.layout(id).ok()?.content_box_size().height));
        let least = style.min_size.height.maybe_resolve(around, taffy::resolve_length_percentage_calc);
        let edges = if style.box_sizing == taffy::BoxSizing::ContentBox { l.padding.top + l.border.top } else { 0. };
        let is_content_high =
            style.size.height == Dimension::auto() && least.is_none_or(|least: f32| least == 0. || (least + edges - l.size.height).abs() > NOISE);
        if style.display != Display::Block || !is_open || !is_content_high {
            return false;
        }
        for (inner, _, id) in self.in_flow(id).rev() {
            let is_empty = self.margins_out(id, margins);
            *margins = margins.and(inner.margin.bottom);
            if !is_empty {
                return false;
            }
            *margins = margins.and(inner.margin.top);
        }
        l.size.height == 0.
    }
}

/// Margins that are one: as long as the longest of them, less the most negative one.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
struct Margins {
    most: f32,
    least: f32,
}

impl Margins {
    fn and(self, margin: f32) -> Self {
        Self { most: self.most.max(margin), least: self.least.min(margin) }
    }

    fn sum(self) -> f32 {
        self.most + self.least
    }
}

/// How far `left`, `right`, `top` and `bottom` move a box with `position: relative` in a block of this size (CSS 2.2 §9.4.3).
pub(super) fn relative_way(style: &Style, block: Size<f32>, from_right: bool) -> (f32, f32) {
    if style.position != Position::Relative {
        return (0., 0.);
    }
    let way = |at: LengthPercentageAuto, size: f32| at.maybe_resolve(size, taffy::resolve_length_percentage_calc);
    let inset = &style.inset;
    let (left, right) = (way(inset.left, block.width), way(inset.right, block.width).map(|right| -right));
    let (top, bottom) = (way(inset.top, block.height), way(inset.bottom, block.height).map(|bottom| -bottom));
    ((if from_right { right.or(left) } else { left.or(right) }).unwrap_or(0.), top.or(bottom).unwrap_or(0.))
}

#[cfg(test)]
mod tests {
    use super::*;
    use taffy::prelude::Rect;

    #[test]
    fn what_scrolls_says_which_boxes_stay() {
        let (in_body, in_html, in_fixed_body, on_window) = ((true, false), (false, false), (true, true), (false, true));
        let held = |html, body| [in_body, in_html, in_fixed_body, on_window].map(|chain| is_held(chain, html, body));
        assert_eq!(held(true, false), [false, false, true, true]);
        assert_eq!(held(false, true), [false, true, false, true]);
        assert_eq!(held(true, true), [false; 4]);
        assert_eq!(held(false, false), [false, false, true, true]);
    }

    #[test]
    fn a_body_scrolls_from_its_own_edge() {
        let edges = Sides { left: 20., right: 120., down: 100. };
        let port = BodyPort { edges, top: 0., scrolls: (true, true), from_right: false };
        let content = Sides { left: -10., right: 150., down: 90. };
        assert_eq!(port.range(content), (30., 0.));
        assert_eq!(BodyPort { from_right: true, ..port }.range(content), (30., 0.));
        assert_eq!(BodyPort { scrolls: (false, true), ..port }.range(Sides { down: 140., ..content }), (0., 40.));
        // Nothing has an area there, and then nothing scrolls.
        let flat = BodyPort { edges: Sides { down: 0., ..edges }, ..port };
        assert_eq!([0., 10.].map(|down| flat.range(Sides { down, ..content })), [(0., 0.), (30., 10.)]);
        let thin = BodyPort { edges: Sides { right: 20., ..edges }, ..port };
        assert_eq!([20., 21.].map(|right| thin.range(Sides { right, down: 140., ..content })), [(0., 0.), (1., 40.)]);
    }

    #[test]
    fn the_start_edge_moves_a_relative_box_first() {
        let length = LengthPercentageAuto::length;
        let inset = Rect { left: length(5.), right: length(7.), top: LengthPercentageAuto::auto(), bottom: LengthPercentageAuto::percent(0.1) };
        let style = Style { position: Position::Relative, inset, ..Style::default() };
        let block = Size { width: 100., height: 200. };
        assert_eq!(relative_way(&style, block, false), (5., -20.));
        assert_eq!(relative_way(&style, block, true), (-7., -20.));
        assert_eq!(relative_way(&Style { position: Position::Static, ..style }, block, false), (0., 0.));
    }
}
