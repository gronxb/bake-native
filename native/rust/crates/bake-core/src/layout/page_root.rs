//! The boxes of `html`, `body` and `#root`, between the box of the window and the children of the root node.
//!
//! They exist in the layout tree only, like the wrapper of an overlay: made from the cascaded styles, without a
//! `Doc` node, an id or a view. What places a child of the root asks [`TaffyLayout::page_offset`] once.
use super::*;
use crate::style::Dim;
use crate::tags::DISPLAY_NONE;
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
    /// Whether `body` cuts off what runs out of it below (`overflow: hidden` that the window did not take).
    cuts: bool,
}

impl PageBoxes {
    /// The boxes from `before` outwards.
    fn around(&self, before: usize) -> impl Iterator<Item = usize> + '_ {
        (0..before).rev().filter(|&i| i != 1 || self.body)
    }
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
        self.page = Some(PageBoxes { window, ids, holder: 2, body: true, hidden: false, grows: false, cuts: false });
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
        page.cuts = body && styles[1].overflow_y == 1;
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

    /// The bottom of `body` in the window, where it cuts off the children of the page that are placed from `from`.
    /// None: it cuts nothing of them, as on nearly every page. A child whose containing block lies outside `body` is
    /// not cut (CSS Overflow §3).
    pub(crate) fn page_cut(&self, from: PlacedFrom) -> Option<f32> {
        let page = self.page.as_ref().filter(|page| page.cuts)?;
        let (mut from, mut before) = (from, page.holder + 1);
        loop {
            match self.page_box_of(page, from, before)? {
                1 => break,
                i => (from, before) = (self.placed_from(page, i), i),
            }
        }
        let body = self.tree.layout(page.ids[1]).ok()?;
        let top = self.around_page_box(page, 1).1 + f64::from(body.location.y);
        Some(self.grid.exact(top + f64::from(body.size.height)) as f32)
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
