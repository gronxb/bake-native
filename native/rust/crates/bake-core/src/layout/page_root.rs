//! The boxes of `html`, `body` and `#root`, between the box of the window and the children of the root node.
//!
//! They exist in the layout tree only, like the wrapper of an overlay: made from the cascaded styles, without a
//! `Doc` node, an id or a view. What places a child of the root asks [`TaffyLayout::page_offset`] once.
use super::*;
use crate::sticky::POSITION_FIXED;
use crate::style::Dim;
use crate::tags::DISPLAY_NONE;
use bake_css::CssOverflow;
use taffy::style::CoreStyle;

/// html, body, `#root`: outermost first.
pub(crate) type PageStyles = [StyleComputed; 3];

/// What a child of the page is placed from.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum PlacedFrom {
    /// The box that holds the children of the root.
    Flow,
    /// The nearest positioned box, else the window.
    Absolute,
    /// The nearest box with a transform or a filter, else the window.
    Fixed,
}

/// How far something reaches in the window, to the left, to the right and down.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub(crate) struct Sides {
    pub left: f32,
    pub right: f32,
    pub down: f32,
}

impl Sides {
    /// Cuts nothing off.
    pub(crate) const ALL: Self = Self { left: f32::NEG_INFINITY, right: f32::INFINITY, down: f32::INFINITY };

    pub(crate) fn cut(self, by: Self) -> Self {
        Self { left: self.left.max(by.left), right: self.right.min(by.right), down: self.down.min(by.down) }
    }

    pub(crate) fn join(self, other: Self) -> Self {
        Self { left: self.left.min(other.left), right: self.right.max(other.right), down: self.down.max(other.down) }
    }
}

pub(super) struct PageBoxes {
    window: LayoutNodeId,
    ids: [LayoutNodeId; 3],
    /// Which box holds the children of the root: `#root`, or the box around a `#root` with `display: contents`.
    holder: usize,
    /// Whether `body` has a box (not `display: contents`).
    body: bool,
    hidden: bool,
    /// Whether the height of `html` comes from its content.
    grows: bool,
    /// Whether `body` cuts off what runs out of it, sideways and below (`overflow` that the window did not take). One that
    /// would scroll sideways by itself, as no host does, and cuts below, cuts sideways too.
    cuts: (bool, bool),
    /// Whether `body` scrolls by itself, sideways and down. What is in it moves the page instead, except what is fixed in it
    /// and the box of `#root`.
    scrolls: (bool, bool),
    /// Whether `body` cuts or scrolls, or one of the three is `position: fixed`. On nearly every page nothing asks further.
    limits: bool,
}

impl PageBoxes {
    /// The boxes from `before` outwards.
    fn around(&self, before: usize) -> impl Iterator<Item = usize> + '_ {
        (0..before).rev().filter(|&i| i != 1 || self.body)
    }
}

/// Whether a `filter` holds the placed boxes in this box. On `html` it does not (Filter Effects §5). One that would draw
/// is no computed value, because no host draws it, but the page must not scroll to what it holds.
fn has_filter(css: &CssComputed) -> bool {
    let is_valid = |value: &String| value.contains('(') && bake_css::is_valid_property_value("filter", value);
    !css.fx.filter.is_empty() || css.declared.get("filter").is_some_and(is_valid)
}

/// The box that holds the children of the page.
pub(crate) fn holder(styles: &PageStyles) -> usize {
    (1..3).rev().find(|&i| styles[i].display != DISPLAY_CONTENTS).unwrap_or(0)
}

impl TaffyLayout {
    /// The box of the window with the three boxes in it. The id is the one of the root node.
    pub fn create_page(&mut self) -> LayoutNodeId {
        let window = self.create(std::ptr::null_mut());
        let ids = [(); 3].map(|()| self.create(std::ptr::null_mut()));
        for (outer, inner) in [(window, ids[0]), (ids[0], ids[1]), (ids[1], ids[2])] {
            let _ = self.tree.set_children(outer, &[inner]);
        }
        let (cuts, scrolls, limits) = ((false, false), (false, false), false);
        self.page = Some(PageBoxes { window, ids, holder: 2, body: true, hidden: false, grows: false, cuts, scrolls, limits });
        window
    }

    /// The box that `id` keeps its children in: for the root node the inmost box of the page.
    pub(super) fn child_box(&self, id: LayoutNodeId) -> LayoutNodeId {
        match &self.page {
            Some(page) if page.window == id => page.ids[page.holder],
            _ => id,
        }
    }

    pub(super) fn remove_page(&mut self, id: LayoutNodeId) {
        if let Some(page) = self.page.take_if(|page| page.window == id) {
            for id in page.ids {
                let _ = self.tree.remove(id);
            }
        }
    }

    /// Call when the styles of the page or the window changed. An equal style leaves the last layout valid. True: a
    /// box has another style.
    pub(crate) fn set_page(&mut self, styles: &PageStyles, css: [Option<&CssComputed>; 3], w: f32, h: f32) -> bool {
        let Some(mut page) = self.page.take() else { return false };
        let mut changed = false;
        for (i, (style, css)) in styles.iter().zip(css).enumerate() {
            let mut next = to_taffy_style(style, css, false, false, w, h, self.grid);
            if i == 0 {
                // No margin leaves `html`.
                if next.display == Display::Block {
                    next.display = Display::FlowRoot;
                }
                // Nor does a `backdrop-filter` on it hold the placed boxes (Filter Effects 2 §2), only a transform.
                next.contains_out_of_flow = style.has_transform;
            }
            if let Some(css) = css {
                // Unlike `hidden`, `clip` makes no scroll container: in a flex `html` the box stays as high as its content.
                for (overflow, kept, said) in [
                    (&mut next.overflow.x, style.overflow_x, css.overflow_x),
                    (&mut next.overflow.y, style.overflow_y, css.overflow_y),
                ] {
                    if kept == 1 && said == CssOverflow::Clip {
                        *overflow = taffy::Overflow::Clip;
                    }
                }
                next.contains_out_of_flow |= i > 0 && has_filter(css);
            }
            if self.tree.style(page.ids[i]).is_ok_and(|old| *old != next) {
                let _ = self.tree.set_style(page.ids[i], next);
                changed = true;
            }
        }
        let (holder, body) = (holder(styles), styles[1].display != DISPLAY_CONTENTS);
        if (holder, body) != (page.holder, page.body) {
            let children = self.tree.children(page.ids[page.holder]).unwrap_or_default();
            for id in page.ids {
                let _ = self.tree.set_children(id, &[]);
            }
            (page.holder, page.body) = (holder, body);
            let mut outer = page.ids[0];
            for i in (1..=holder).filter(|&i| i != 1 || body) {
                let _ = self.tree.set_children(outer, &[page.ids[i]]);
                outer = page.ids[i];
            }
            let _ = self.tree.set_children(outer, &children);
        }
        page.hidden = styles.iter().any(|style| style.display == DISPLAY_NONE);
        page.grows = styles[0].height == Dim::Auto;
        let (x, y) = (styles[1].overflow_x, styles[1].overflow_y);
        if body && x == 2 && y == 1 { println!("COND|69 cuts"); }
        page.cuts = (body && (x == 1 || x == 2 && y == 1), body && y == 1);
        page.scrolls = (body && x == 2, body && y == 2);
        page.limits = page.cuts != (false, false) || page.scrolls != (false, false) || styles.iter().any(|style| style.position == POSITION_FIXED);
        self.page = Some(page);
        changed
    }

    /// `display: none` on one of the three.
    pub(crate) fn page_hidden(&self) -> bool {
        self.page.as_ref().is_some_and(|page| page.hidden)
    }

    /// Whether `id` is the window and holds a page with a height of its own.
    pub(super) fn page_fills(&self, id: LayoutNodeId) -> bool {
        self.page.as_ref().is_some_and(|page| page.window == id && !page.grows)
    }

    /// The box of the page that a child with this position is placed from. None: the window.
    fn page_box_of(&self, page: &PageBoxes, from: PlacedFrom, before: usize) -> Option<usize> {
        if from == PlacedFrom::Flow {
            return page.around(before).next();
        }
        page.around(before).find(|&i| {
            let claims = self.tree.style(page.ids[i]).map(CoreStyle::is_containing_block);
            claims.is_ok_and(|claims| if from == PlacedFrom::Fixed { claims.fixed } else { claims.absolute })
        })
    }

    fn page_box_offset(&self, page: &PageBoxes, from: PlacedFrom, before: usize) -> (f64, f64) {
        let Some(i) = self.page_box_of(page, from, before) else { return (0., 0.) };
        let (x, y) = self.around_page_box(page, i);
        self.tree.layout(page.ids[i]).map_or((x, y), |l| (x + f64::from(l.location.x), y + f64::from(l.location.y)))
    }

    /// Where the box that the layout places box `i` of the page from starts.
    fn around_page_box(&self, page: &PageBoxes, i: usize) -> (f64, f64) {
        self.page_box_offset(page, self.placed_from(page, i), i)
    }

    /// What box `i` of the page is placed from.
    fn placed_from(&self, page: &PageBoxes, i: usize) -> PlacedFrom {
        match self.tree.style(page.ids[i]).map(|style| style.position) {
            Ok(Position::Absolute) => PlacedFrom::Absolute,
            Ok(Position::Fixed) => PlacedFrom::Fixed,
            _ => PlacedFrom::Flow,
        }
    }

    /// Goes from what is placed from `from` in the boxes before `before` outwards, from containing block to containing
    /// block. Whether that leads through `body`, and whether it ends at the window itself, which does not scroll.
    fn page_chain(&self, page: &PageBoxes, mut from: PlacedFrom, mut before: usize) -> (bool, bool) {
        let mut in_body = false;
        while let Some(i) = self.page_box_of(page, from, before) {
            in_body |= i == 1;
            (from, before) = (self.placed_from(page, i), i);
        }
        (in_body, from == PlacedFrom::Fixed)
    }

    /// How far the children of the page that are placed from `from` can make it scroll: to the end of a `body` that cuts
    /// them off, not at all in a box that is fixed to the window, else as far as they go. A child whose containing block
    /// lies outside `body` is not cut (CSS Overflow §3).
    pub(crate) fn page_reach(&self, from: PlacedFrom) -> Sides {
        let Some(page) = &self.page else { return if from == PlacedFrom::Fixed { Sides::default() } else { Sides::ALL } };
        if !page.limits && from != PlacedFrom::Fixed {
            return Sides::ALL;
        }
        if from == PlacedFrom::Fixed && page.scrolls != (false, false) && self.page_chain(page, from, page.holder + 1) == (true, true) { println!("COND|81 fixed in a fixed body that scrolls"); }
        match self.page_chain(page, from, page.holder + 1) {
            // What a `body` scrolls by itself moves the page also when `body` does not. Without a range of its own it ends at
            // the window: nobody can go to what hangs below.
            (true, true) if from != PlacedFrom::Fixed && page.scrolls != (false, false) => {
                let (cut, window) = (self.body_cut(page), self.frame(page.window));
                let own = self.body_range(page);
                let (sideways, down) = (own.0 > 0., own.1 > 0.);
                cut.cut(Sides {
                    left: if sideways { f32::NEG_INFINITY } else { 0. },
                    right: if sideways { f32::INFINITY } else { window.w },
                    down: if down { f32::INFINITY } else { window.h },
                })
            }
            (_, true) => Sides::default(),
            (true, _) => self.body_cut(page),
            _ => Sides::ALL,
        }
    }

    /// The frame of a box, and its [`Self::spread`] if that is more than the frame. One lookup for a box that nothing runs
    /// out of, as the page asks for each of its boxes after a layout.
    #[inline]
    pub(crate) fn placed_with_spread(&self, id: LayoutNodeId) -> (Frame, Option<Sides>) {
        let Ok(l) = self.tree.layout(id) else { return Default::default() };
        let css = |v| self.grid.css(v);
        let frame = Frame { x: css(l.location.x), y: css(l.location.y), w: css(l.size.width), h: css(l.size.height) };
        let over = &l.scrollable_overflow_rect;
        let is_inside = l.border.left + over.left() >= 0.
            && l.border.left + over.right() <= l.size.width
            && l.border.top + over.bottom() <= l.size.height;
        (frame, if is_inside { None } else { Some(self.spread(id)) })
    }

    /// How far a box goes with what runs out of it, from its left and upper edge (CSS Overflow 3 §2.2).
    pub(crate) fn spread(&self, id: LayoutNodeId) -> Sides {
        let (Ok(l), Ok(style)) = (self.tree.layout(id), self.tree.style(id)) else { return Sides::default() };
        let (over, css) = (&l.scrollable_overflow_rect, |v| self.grid.css(v));
        let mut spread = Sides { left: 0., right: css(l.size.width), down: css(l.size.height) };
        if style.overflow().x == taffy::Overflow::Visible {
            spread.left = css((l.border.left + over.left()).min(0.));
            spread.right = spread.right.max(css(l.border.left + over.right()));
        }
        if style.overflow().y == taffy::Overflow::Visible {
            spread.down = spread.down.max(css(l.border.top + over.bottom()));
        }
        spread
    }

    /// Where `body` cuts off what runs out of it. One that scrolls by itself cuts nothing where it scrolls to.
    /// In one without an area nobody sees a thing.
    fn body_cut(&self, page: &PageBoxes) -> Sides {
        let has_area = self.tree.layout(page.ids[1]).is_ok_and(|l| l.size.width > 0. && l.size.height > 0.);
        if !has_area && (page.cuts.0 || page.scrolls.0) && (page.cuts.1 || page.scrolls.1) {
            return Sides::default();
        }
        let mut cut = self.page_box_sides(page, 1);
        if page.scrolls.0 && self.body_from_right(page) || !page.cuts.0 && !page.scrolls.0 {
            cut.left = f32::NEG_INFINITY;
        }
        if page.scrolls.0 && !self.body_from_right(page) || !page.cuts.0 && !page.scrolls.0 {
            cut.right = f32::INFINITY;
        }
        if page.scrolls.1 || !page.cuts.1 {
            cut.down = f32::INFINITY;
        }
        cut
    }

    /// Whether `body` scrolls by itself from its right end.
    fn body_from_right(&self, page: &PageBoxes) -> bool {
        self.starts_at_end(page.ids[1]).0
    }

    /// How far `body` scrolls by itself, sideways and down.
    fn body_range(&self, page: &PageBoxes) -> (f32, f32) {
        let range = self.tree.layout(page.ids[1]).map_or((0., 0.), |l| (self.grid.css(l.scroll_width()), self.grid.css(l.scroll_height())));
        (if page.scrolls.0 { range.0 } else { 0. }, if page.scrolls.1 { range.1 } else { 0. })
    }

    /// Where box `i` of the page lies in the window.
    fn page_box_sides(&self, page: &PageBoxes, i: usize) -> Sides {
        let (x, y) = self.around_page_box(page, i);
        self.tree.layout(page.ids[i]).map_or(Sides::default(), |l| {
            let css = |from: f64, at: f32, size: f32| self.grid.exact(from + f64::from(at) + f64::from(size)) as f32;
            Sides {
                left: css(x, l.location.x, 0.),
                right: css(x, l.location.x, l.size.width),
                down: css(y, l.location.y, l.size.height),
            }
        })
    }

    /// The boxes that lie in the page and that it places from `from`, [`PlacedFrom::Absolute`] or [`PlacedFrom::Fixed`]. In
    /// the same list are those of the other one with the same containing block, and boxes of the page. `root` is the window.
    pub(crate) fn placed_from_page(&self, root: LayoutNodeId, from: PlacedFrom) -> &[LayoutNodeId] {
        let found = self.page.as_ref().and_then(|page| Some(page.ids[self.page_box_of(page, from, page.holder + 1)?]));
        self.placed_from_box(found.unwrap_or(root))
    }

    /// The absolute and fixed boxes that box `id` places, however deep they are.
    pub(crate) fn placed_from_box(&self, id: LayoutNodeId) -> &[LayoutNodeId] {
        self.tree.hoisted_children(id).unwrap_or_default()
    }

    /// The box whose corner decides for each child of the page that is placed from `from` by itself whether one can scroll to
    /// it: the window, or a `body` that scrolls by itself, if that places it. None: a box of the page holds them as one.
    pub(crate) fn page_scroller(&self, from: PlacedFrom) -> Option<Frame> {
        let window = |page: &PageBoxes| self.frame(page.window);
        let Some(page) = &self.page else { return Some(Frame::default()) };
        match self.page_box_of(page, from, page.holder + 1) {
            None => Some(window(page)),
            Some(1) if page.scrolls != (false, false) => {
                let (body, (_, y)) = (self.page_box_sides(page, 1), self.page_box_offset(page, PlacedFrom::Flow, 2));
                let y = self.grid.exact(y) as f32;
                Some(Frame { x: body.left, y, w: body.right - body.left, h: body.down - y })
            }
            Some(_) => None,
        }
    }

    /// Where an `html` in the flow lies with its margins, from the edge of the window where it starts. That counts also
    /// without an area, but then not where `left` moves it.
    pub(crate) fn html_sides(&self) -> Sides {
        let Some(page) = self.page.as_ref().filter(|page| !page.hidden) else { return Sides::default() };
        if self.placed_from(page, 0) != PlacedFrom::Flow {
            return Sides::default();
        }
        let width = self.tree.layout(page.ids[0]).map_or(0., |l| self.grid.css(l.margin.left + l.size.width + l.margin.right));
        Sides { left: self.frame(page.window).w - width, right: width, down: 0. }
    }

    /// How far the boxes of the page itself make it scroll. One without an area counts only together with what runs out of
    /// it.
    pub(crate) fn page_boxes_sides(&self) -> Sides {
        let Some(page) = self.page.as_ref().filter(|page| !page.hidden) else { return Sides::default() };
        (0..=page.holder).filter(|&i| i != 1 || page.body).fold(Sides::default(), |sides, i| {
            let from = self.placed_from(page, i);
            let (in_body, on_window) = self.page_chain(page, from, i);
            let Ok(l) = self.tree.layout(page.ids[i]) else { return sides };
            let over = &l.scrollable_overflow_rect;
            let cuts = i == 1 && (page.cuts != (false, false) || page.scrolls != (false, false));
            let spill = if cuts { (0., 0.) } else { (over.right() - over.left(), over.bottom() - over.top()) };
            if on_window || l.size.width.max(spill.0) <= 0. || l.size.height.max(spill.1) <= 0. {
                return sides;
            }
            let mut this = self.page_box_sides(page, i);
            if !in_body {
                return sides.join(this);
            }
            // A `body` that scrolls by itself goes to the end of `#root` with the margin, and then shows its padding.
            if from == PlacedFrom::Flow && let Ok(body) = self.tree.layout(page.ids[1]) {
                if page.scrolls.0 && self.body_from_right(page) {
                    this.left -= self.grid.css(l.margin.left + body.padding.left);
                } else if page.scrolls.0 {
                    this.right += self.grid.css(l.margin.right + body.padding.right);
                }
                if page.scrolls.1 {
                    this.down += self.grid.css(l.margin.bottom + body.padding.bottom);
                }
            }
            sides.join(this.cut(self.body_cut(page)))
        })
    }

    /// Whether `body` scrolls by itself.
    pub(crate) fn body_scrolls(&self) -> bool {
        self.page.as_ref().is_some_and(|page| page.scrolls != (false, false))
    }

    /// Whether `html` is fixed to the window, so that it does not scroll.
    pub(crate) fn page_on_window(&self) -> bool {
        self.page.as_ref().is_some_and(|page| page.limits && self.placed_from(page, 0) == PlacedFrom::Fixed)
    }

    /// The layout box of `html` (0), `body` (1) or `#root` (2).
    pub(crate) fn page_box_id(&self, i: usize) -> Option<LayoutNodeId> {
        self.page.as_ref().map(|page| page.ids[i])
    }

    /// Whether box `i` of the page holds the fixed boxes in it, and with them the absolute ones. A `filter` that no host draws
    /// does too, and only the layout knows of it.
    pub(crate) fn page_box_holds_fixed(&self, i: usize) -> bool {
        let style = self.page.as_ref().and_then(|page| self.tree.style(page.ids[i]).ok());
        style.is_some_and(|style| style.is_containing_block().fixed)
    }

    /// As [`Self::page_offset`], for a box of the page itself.
    pub(crate) fn page_box_origin(&self, i: usize) -> (f64, f64) {
        self.page.as_ref().map_or((0., 0.), |page| self.around_page_box(page, i))
    }

    /// Where the boxes that the layout places from a box of the page start in the window, in device pixels. This
    /// is the only place that knows the offset of `#root`.
    pub(crate) fn page_offset(&self, from: PlacedFrom) -> (f64, f64) {
        self.page.as_ref().map_or((0., 0.), |page| self.page_box_offset(page, from, page.holder + 1))
    }

    /// The box that children with this position are placed from, in the window. `window`: its size.
    pub(crate) fn page_frame(&self, from: PlacedFrom, window: (f32, f32)) -> Frame {
        let (x, y) = self.page_offset(from);
        let found = self.page.as_ref().and_then(|page| Some(page.ids[self.page_box_of(page, from, page.holder + 1)?]));
        let (w, h) = found.map_or(window, |id| {
            let frame = self.frame(id);
            (frame.w, frame.h)
        });
        Frame { x: self.grid.exact(x) as f32, y: self.grid.exact(y) as f32, w, h }
    }

    /// The end of the page that reaches down to `reach`. A page that the window holds has no end to scroll to: then the boxes
    /// of its content alone say how high it is, which end at `content`, and a transform in it changes nothing. A root that
    /// `wraps` its content shows all that the page reaches.
    pub(crate) fn page_end(&self, reach: f32, content: f32, window: f32, wraps: bool) -> f32 {
        let Some(page) = &self.page else { return if reach > window { reach } else { content } };
        let Ok(l) = self.tree.layout(page.ids[0]) else { return reach };
        let end = self.grid.css(l.location.y + l.size.height + l.margin.bottom);
        if end.max(reach) > window || page.grows && wraps {
            return end.max(reach);
        }
        // What runs out of a box makes the page higher too, and the layout knows that without the transforms.
        let inside = self.grid.css(l.location.y + l.border.top + l.scrollable_overflow_rect.bottom());
        (if page.grows { end.max(inside).max(content) } else { content }).min(window)
    }
}

#[cfg(test)]
#[path = "page_root_tests.rs"]
mod tests;
