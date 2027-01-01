//! What a `body` or `#root` with an `overflow` of its own scrolls by itself, and which boxes of the page stay in the window
//! while it scrolls.
//!
//! In a browser `html` and such boxes scroll one by one, and each moves only the boxes that it places. A host has one
//! scroll view for all, which goes as far as all together. So what the one that scrolls does not place is held.
use super::fixed_box::NOISE;
use super::page_root::{PageChain, PlacedFrom, Sides};
use super::*;
use taffy::style::Direction;
use taffy::{MaybeResolve, TraversePartialTree};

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

/// Where the content of a `body` or `#root` that scrolls by itself can be seen.
#[derive(Clone, Copy, Debug)]
pub(crate) struct PagePort {
    /// Its edges inside the border, in the window.
    pub edges: Sides,
    pub top: f32,
    pub scrolls: Axes,
    /// Whether it scrolls from its right end.
    pub from_right: bool,
}

impl PagePort {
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

/// Whether a box stays in the window in one axis. `chain`: what places it. `ways`: which of `html`, `body` and `#root` have
/// something to scroll to. Where several do, nobody knows which one is meant, and all moves.
fn is_held(chain: PageChain, ways: [bool; 3]) -> bool {
    match ways {
        [_, false, false] => chain.on_window,
        [false, true, false] => !chain.through[1],
        [false, false, true] => !chain.through[2],
        _ => false,
    }
}

impl TaffyLayout {
    /// Whether a box of the page can stay in the window while another moves. Never on an ordinary page.
    pub(crate) fn page_has_limits(&self) -> bool {
        self.page.as_ref().is_some_and(|page| page.limits)
    }

    /// Which boxes stay in the window while `html`, `body` and `#root` scroll in the axes `ways`.
    pub(crate) fn page_holds(&self, ways: [Axes; 3]) -> PageHolds {
        let Some(page) = self.page.as_ref().filter(|page| page.limits) else { return PageHolds::default() };
        let held = |chain| (is_held(chain, ways.map(|way| way.0)), is_held(chain, ways.map(|way| way.1)));
        let kinds = [PlacedFrom::Flow, PlacedFrom::Absolute, PlacedFrom::Fixed];
        PageHolds {
            placed: kinds.map(|from| held(self.page_chain(page, from, page.holder + 1))),
            boxes: [0, 1, 2].map(|i| held(self.page_chain(page, self.placed_from(page, i), i))),
        }
    }

    /// Which box of the page scrolls what the page places from `from`: 0 for `html` with the window.
    pub(crate) fn page_scroller_of(&self, from: PlacedFrom) -> usize {
        self.page.as_ref().map_or(0, |page| page.scroller_of(self.page_chain(page, from, page.holder + 1)))
    }

    /// None: box `i` of the page does not scroll by itself.
    pub(crate) fn page_port(&self, i: usize) -> Option<PagePort> {
        let page = self.page.as_ref().filter(|page| page.scrolls_itself(i))?;
        let (l, css) = (self.tree.layout(page.ids[i]).ok()?, |v| self.grid.css(v));
        let sides = self.page_box_sides(page, i);
        Some(PagePort {
            edges: Sides {
                left: sides.left + css(l.border.left),
                right: sides.right - css(l.border.right),
                down: sides.down - css(l.border.bottom),
            },
            top: sides.down - css(l.size.height) + css(l.border.top),
            scrolls: page.scrolls[i],
            from_right: self.starts_at_end(page.ids[i]).0,
        })
    }

    /// Where what is in the flow of box `i`, which scrolls by itself, ends, with its margins and the padding of the box. That
    /// counts also without an area, and where `top` or a transform moves it, both places count (CSS Overflow 3 §2.2).
    pub(crate) fn flow_in_port(&self, i: usize) -> Sides {
        let none = Sides::NONE;
        let Some(page) = self.page.as_ref().filter(|page| page.scrolls_itself(i)) else { return none };
        let (Ok(port), Ok(style)) = (self.tree.layout(page.ids[i]), self.tree.style(page.ids[i])) else { return none };
        let (x, y) = self.page_box_offset(page, PlacedFrom::Flow, i + 1);
        let css = |from: f64, way: f32| self.grid.exact(from + f64::from(way)) as f32;
        // The content of a grid is its tracks, and not the boxes that run out of them. Without children the layout sees no
        // grid, and the tracks are those of a layout before.
        let is_grid = style.display == Display::Grid && self.tree.child_count(page.ids[i]) > 0;
        if let (true, taffy::DetailedLayoutInfo::Grid(grid)) = (is_grid, self.tree.detailed_layout_info(page.ids[i])) {
            let ends = |tracks: &[taffy::geometry::Line<f32>]| {
                tracks.iter().fold((f32::MAX, f32::MIN), |(from, to), track| (from.min(track.start), to.max(track.end)))
            };
            let ((left, right), (_, down)) = (ends(&grid.columns.positions), ends(&grid.rows.positions));
            return Sides {
                left: css(x, left - port.padding.left),
                right: css(x, right + port.padding.right),
                down: css(y, down + port.padding.bottom),
            };
        }
        let mut before = Margins::default();
        self.in_flow(page.ids[i]).fold(none, |sides, (l, own, id)| {
            let moved = relative_way(own, port.content_box_size(), style.direction == Direction::Rtl);
            let (left, top) = (l.location.x - moved.0, l.location.y - moved.1);
            sides.join(Sides {
                left: css(x, left - l.margin.left - port.padding.left),
                right: css(x, left + l.size.width + l.margin.right + port.padding.right),
                down: css(y, top + l.size.height + self.margin_below(id, style.display == Display::Block, &mut before) + port.padding.bottom),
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
        // Unlike `hidden`, `clip` keeps no margin in.
        let keeps = taffy::Overflow::is_scroll_container;
        let is_open = l.padding.bottom + l.border.bottom == 0. && !keeps(style.overflow.x) && !keeps(style.overflow.y);
        if style.display != Display::Block || !is_open {
            return false;
        }
        // A part of a height that comes from the content is none.
        let around = self.tree.parent(id).filter(|&id| self.has_own_height(id));
        let around = around.and_then(|id| Some(self.tree.layout(id).ok()?.content_box_size().height));
        let height = style.size.height.maybe_resolve(around, taffy::resolve_length_percentage_calc);
        let least = style.min_size.height.maybe_resolve(around, taffy::resolve_length_percentage_calc);
        let edges = if style.box_sizing == taffy::BoxSizing::ContentBox { l.padding.top + l.border.top } else { 0. };
        let is_content_high =
            height.is_none() && least.is_none_or(|least: f32| least == 0. || (least + edges - l.size.height).abs() > NOISE);
        // What is in a box with a height of its own stays in it, unless the box is empty and has no height.
        if !is_content_high && l.size.height != 0. {
            return false;
        }
        let mut all = *margins;
        for (inner, _, id) in self.in_flow(id).rev() {
            let is_empty = self.margins_out(id, &mut all);
            all = all.and(inner.margin.bottom);
            if !is_empty {
                if is_content_high {
                    *margins = all;
                }
                return false;
            }
            all = all.and(inner.margin.top);
        }
        *margins = all;
        l.size.height == 0.
    }

    /// Whether a part of the height of box `id` is a length (CSS 2.2 §10.5): it does not come from what is in the box.
    fn has_own_height(&self, id: LayoutNodeId) -> bool {
        let (Some(parent), Ok(style)) = (self.tree.parent(id), self.tree.style(id)) else { return true };
        let is_placed = matches!(style.position, Position::Absolute | Position::Fixed);
        if style.size.height == Dimension::auto() {
            let is_between = is_placed && style.inset.top != LengthPercentageAuto::auto() && style.inset.bottom != LengthPercentageAuto::auto();
            return is_between || !is_placed && self.tree.style(parent).is_ok_and(|parent| matches!(parent.display, Display::Flex | Display::Grid));
        }
        let is_length = style.size.height.maybe_resolve(None, taffy::resolve_length_percentage_calc).is_some();
        is_length || is_placed || self.has_own_height(parent)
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
        let chain = |body, root, on_window| PageChain { through: [true, body, root], on_window };
        let boxes = [chain(false, false, false), chain(true, false, false), chain(true, false, true), chain(true, true, false), chain(false, false, true)];
        let held = |html, body, root| boxes.map(|chain| is_held(chain, [html, body, root]));
        assert_eq!(held(true, false, false), [false, false, true, false, true]);
        assert_eq!(held(false, true, false), [true, false, false, false, true]);
        assert_eq!(held(false, false, true), [true, true, true, false, true]);
        assert_eq!(held(false, false, false), [false, false, true, false, true]);
        for ways in [(true, true, false), (true, false, true), (false, true, true), (true, true, true)] {
            assert_eq!(held(ways.0, ways.1, ways.2), [false; 5]);
        }
    }

    #[test]
    fn a_body_scrolls_from_its_own_edge() {
        let edges = Sides { left: 20., right: 120., down: 100. };
        let port = PagePort { edges, top: 0., scrolls: (true, true), from_right: false };
        let content = Sides { left: -10., right: 150., down: 90. };
        assert_eq!(port.range(content), (30., 0.));
        assert_eq!(PagePort { from_right: true, ..port }.range(content), (30., 0.));
        assert_eq!(PagePort { scrolls: (false, true), ..port }.range(Sides { down: 140., ..content }), (0., 40.));
        // Nothing has an area there, and then nothing scrolls.
        let flat = PagePort { edges: Sides { down: 0., ..edges }, ..port };
        assert_eq!([0., 10.].map(|down| flat.range(Sides { down, ..content })), [(0., 0.), (30., 10.)]);
        let thin = PagePort { edges: Sides { right: 20., ..edges }, ..port };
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
