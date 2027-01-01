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
    /// Whether `body` cuts off what runs out of it, sideways and below (`overflow` that the window did not take).
    cuts: (bool, bool),
    /// Whether `body` cuts or one of the three is `position: fixed`. On nearly every page nothing asks further.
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
    !css.fx.filter.is_empty() || css.declared.get("filter").is_some_and(|value| value.contains('('))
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
        let (cuts, limits) = ((false, false), false);
        self.page = Some(PageBoxes { window, ids, holder: 2, body: true, hidden: false, grows: false, cuts, limits });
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
            // No margin leaves `html`.
            if i == 0 && next.display == Display::Block {
                next.display = Display::FlowRoot;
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
        page.cuts = (body && styles[1].overflow_x == 1, body && styles[1].overflow_y == 1);
        page.limits = page.cuts != (false, false) || styles.iter().any(|style| style.position == POSITION_FIXED);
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

    /// Goes from the children that are placed from `from` outwards, from containing block to containing block. Whether
    /// that leads through `body`, and whether it ends at the window itself, which does not scroll.
    fn page_chain(&self, page: &PageBoxes, mut from: PlacedFrom) -> (bool, bool) {
        let (mut before, mut in_body) = (page.holder + 1, false);
        while let Some(i) = self.page_box_of(page, from, before) {
            in_body |= i == 1;
            (from, before) = (self.placed_from(page, i), i);
        }
        (in_body, from == PlacedFrom::Fixed)
    }

    /// How far down the children of the page that are placed from `from` can make it scroll: to the end of a `body`
    /// that cuts them off, not at all in a box that is fixed to the window, else as far as they go. A child whose
    /// containing block lies outside `body` is not cut (CSS Overflow §3).
    pub(crate) fn page_reach(&self, from: PlacedFrom) -> f32 {
        let Some(page) = self.page.as_ref().filter(|page| page.limits) else { return f32::INFINITY };
        match self.page_chain(page, from) {
            (_, true) => 0.,
            (true, _) if page.cuts.1 => self.tree.layout(page.ids[1]).map_or(f32::INFINITY, |body| {
                let top = self.around_page_box(page, 1).1 + f64::from(body.location.y);
                self.grid.exact(top + f64::from(body.size.height)) as f32
            }),
            _ => f32::INFINITY,
        }
    }

    /// Whether the children in the flow of the page cannot make it scroll sideways.
    pub(crate) fn page_ends_sideways(&self) -> bool {
        self.page.as_ref().filter(|page| page.limits).is_some_and(|page| {
            let (in_body, on_window) = self.page_chain(page, PlacedFrom::Flow);
            on_window || in_body && page.cuts.0
        })
    }

    /// Whether `html` is fixed to the window, so that nothing in it scrolls.
    pub(crate) fn page_on_window(&self) -> bool {
        self.page.as_ref().is_some_and(|page| page.limits && self.placed_from(page, 0) == PlacedFrom::Fixed)
    }

    /// The layout box of `html` (0), `body` (1) or `#root` (2).
    pub(crate) fn page_box_id(&self, i: usize) -> Option<LayoutNodeId> {
        self.page.as_ref().map(|page| page.ids[i])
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

    /// The end of the page with all that overflows it, except what the window itself places. A page with a height
    /// of its own has none while the window holds it: `content`, the end of its children, says how high it is then.
    pub(crate) fn page_end(&self, content: f32, window: f32) -> f32 {
        let Some(page) = &self.page else { return content };
        let end = self.tree.layout(page.ids[0]).map_or(0., |l| {
            let inside = l.border.top + l.scrollable_overflow_rect.bottom();
            self.grid.css(l.location.y + (l.size.height + l.margin.bottom).max(inside))
        });
        if page.grows || end > window { end.max(content) } else { content }
    }
}

#[cfg(test)]
#[path = "page_root_tests.rs"]
mod tests;
