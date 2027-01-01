//! The boxes of `html`, `body` and `#root`, between the box of the window and the children of the root node.
//!
//! They exist in the layout tree only, like the wrapper of an overlay: made from the cascaded styles, without a
//! `Doc` node, an id or a view. What places a child of the root asks [`TaffyLayout::page_offset`] once.
use super::page_hold::relative_way;
use super::page_hold::Axes;
use super::*;
use crate::sticky::{POSITION_ABSOLUTE, POSITION_FIXED};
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
    /// Goes nowhere.
    pub(crate) const NONE: Self = Self { left: f32::INFINITY, right: f32::NEG_INFINITY, down: f32::NEG_INFINITY };

    pub(crate) fn cut(self, by: Self) -> Self {
        Self { left: self.left.max(by.left), right: self.right.min(by.right), down: self.down.min(by.down) }
    }

    pub(crate) fn join(self, other: Self) -> Self {
        Self { left: self.left.min(other.left), right: self.right.max(other.right), down: self.down.max(other.down) }
    }
}

pub(super) struct PageBoxes {
    pub(super) window: LayoutNodeId,
    pub(super) ids: [LayoutNodeId; 3],
    /// Which box holds the children of the root: `#root`, or the box around a `#root` with `display: contents`.
    pub(super) holder: usize,
    /// Whether `body` has a box (not `display: contents`).
    body: bool,
    hidden: bool,
    /// Whether the height of `html` comes from its content.
    grows: bool,
    /// Whether `body` and `#root` cut off what runs out of them, sideways and below (`overflow` that the window did not take).
    cuts: [Axes; 3],
    /// Whether `body` and `#root` scroll by themselves, sideways and down. What is in them moves the page instead.
    pub(super) scrolls: [Axes; 3],
    /// Whether one of the two scrolls or `body` cuts, or one of the three is `position: fixed`. On nearly every page nothing
    /// asks further.
    pub(super) limits: bool,
    /// Whether each of the three lies in the one before it, and nothing cuts there, as on nearly every page.
    is_plain: bool,
    /// Where the boxes that the children are placed from start in the window, by [`PlacedFrom`] in its order. Every child
    /// asks for one in each frame, and only a layout or other styles of the page change them.
    offsets: [(f64, f64); 3],
}

const NEITHER: Axes = (false, false);

/// The way from a box of the page to the window, from containing block to containing block.
#[derive(Clone, Copy, Debug, Default)]
pub(super) struct PageChain {
    /// Through which of the three it leads.
    pub(super) through: [bool; 3],
    /// Whether it ends at the window itself, which does not scroll.
    pub(super) on_window: bool,
}

impl PageBoxes {
    /// Whether box `i` scrolls by itself. `html` has given that to the window.
    pub(super) fn scrolls_itself(&self, i: usize) -> bool {
        self.scrolls[i] != NEITHER
    }

    /// Whether box `i` shows nothing of what runs out of it, in any axis.
    fn cuts_any(&self, i: usize) -> bool {
        self.cuts[i] != NEITHER || self.scrolls_itself(i)
    }

    /// The box that scrolls what lies in the boxes of `chain`: 0 for `html` with the window.
    pub(super) fn scroller_of(&self, chain: PageChain) -> usize {
        (1..3).rev().find(|&i| chain.through[i] && self.scrolls_itself(i)).unwrap_or(0)
    }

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
        let (cuts, scrolls, limits) = ([NEITHER; 3], [NEITHER; 3], false);
        self.page = Some(PageBoxes { window, ids, holder: 2, body: true, hidden: false, grows: false, cuts, scrolls, limits, is_plain: false, offsets: Default::default() });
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
                for (overflow, least, kept, said) in [
                    (&mut next.overflow.x, &mut next.min_size.width, style.overflow_x, css.overflow_x),
                    (&mut next.overflow.y, &mut next.min_size.height, style.overflow_y, css.overflow_y),
                ] {
                    if kept == 1 && said == CssOverflow::Clip {
                        *overflow = taffy::Overflow::Clip;
                    }
                    // One that gave its overflow to the window still gets as small in a flex `html` as one that scrolls.
                    if kept == 0 && !matches!(said, CssOverflow::Visible | CssOverflow::Clip) && *least == taffy::LengthPercentageAuto::auto() {
                        *least = taffy::LengthPercentageAuto::length(0.);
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
        let has_box = [false, body, holder == 2];
        let with = |overflow| [0, 1, 2].map(|i| (has_box[i] && styles[i].overflow_x == overflow, has_box[i] && styles[i].overflow_y == overflow));
        (page.cuts, page.scrolls) = (with(1), with(2));
        page.limits = page.cuts_any(1) || page.scrolls_itself(2) || styles.iter().any(|style| style.position == POSITION_FIXED);
        let is_placed = |style: &StyleComputed| matches!(style.position, POSITION_ABSOLUTE | POSITION_FIXED);
        page.is_plain = !page.limits && !styles.iter().any(is_placed);
        self.page = Some(page);
        self.find_page_offsets();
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

    /// After each layout, and after other styles of the page.
    pub(super) fn find_page_offsets(&mut self) {
        let Some(page) = &self.page else { return };
        let of = |from| self.page_box_offset(page, from, page.holder + 1);
        let offsets = [of(PlacedFrom::Flow), of(PlacedFrom::Absolute), of(PlacedFrom::Fixed)];
        if let Some(page) = &mut self.page {
            page.offsets = offsets;
        }
    }

    pub(super) fn page_box_offset(&self, page: &PageBoxes, from: PlacedFrom, before: usize) -> (f64, f64) {
        let Some(i) = self.page_box_of(page, from, before) else { return (0., 0.) };
        let (x, y) = self.around_page_box(page, i);
        self.tree.layout(page.ids[i]).map_or((x, y), |l| (x + f64::from(l.location.x), y + f64::from(l.location.y)))
    }

    /// Where the box that the layout places box `i` of the page from starts.
    fn around_page_box(&self, page: &PageBoxes, i: usize) -> (f64, f64) {
        self.page_box_offset(page, self.placed_from(page, i), i)
    }

    /// What box `i` of the page is placed from.
    pub(super) fn placed_from(&self, page: &PageBoxes, i: usize) -> PlacedFrom {
        match self.tree.style(page.ids[i]).map(|style| style.position) {
            Ok(Position::Absolute) => PlacedFrom::Absolute,
            Ok(Position::Fixed) => PlacedFrom::Fixed,
            _ => PlacedFrom::Flow,
        }
    }

    /// Goes from what is placed from `from` in the boxes before `before` outwards, from containing block to containing
    /// block.
    pub(super) fn page_chain(&self, page: &PageBoxes, mut from: PlacedFrom, mut before: usize) -> PageChain {
        let mut through = [false; 3];
        while let Some(i) = self.page_box_of(page, from, before) {
            through[i] = true;
            (from, before) = (self.placed_from(page, i), i);
        }
        PageChain { through, on_window: from == PlacedFrom::Fixed }
    }

    /// How far the children of the page that are placed from `from` can make it scroll, or the box around them: to the
    /// end of a `body` or `#root` that cuts them off, not at all in a box that is fixed to the window, else as far as they go. A child whose containing block
    /// lies outside a box is not cut by it (CSS Overflow §3).
    pub(crate) fn page_reach(&self, from: PlacedFrom) -> Sides {
        let Some(page) = &self.page else { return if from == PlacedFrom::Fixed { Sides::default() } else { Sides::ALL } };
        let cuts = page.cuts[2] != NEITHER && self.page_box_of(page, from, 3) == Some(2);
        if !page.limits && !cuts && from != PlacedFrom::Fixed {
            return Sides::ALL;
        }
        let chain = self.page_chain(page, from, page.holder + 1);
        let reach = match (page.scroller_of(chain), chain.on_window) {
            // Its range is taken from its own edges, also where the window holds the box.
            (1.., _) => Sides::ALL,
            (_, true) => Sides::default(),
            _ if chain.through[1] => self.box_cut(page, 1, page.cuts[1]),
            _ => Sides::ALL,
        };
        if cuts { reach.cut(self.box_cut(page, 2, page.cuts[2])) } else { reach }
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

    /// Where box `i` of the page, which `cuts` sideways and below, cuts off what runs out of it. One without an area that cuts
    /// both ways shows nothing.
    fn box_cut(&self, page: &PageBoxes, i: usize, cuts: (bool, bool)) -> Sides {
        let has_area = self.tree.layout(page.ids[i]).is_ok_and(|l| l.size.width > 0. && l.size.height > 0.);
        if !has_area && cuts == (true, true) {
            return Sides::default();
        }
        let sides = self.page_box_sides(page, i);
        Sides {
            left: if cuts.0 { sides.left } else { f32::NEG_INFINITY },
            right: if cuts.0 { sides.right } else { f32::INFINITY },
            down: if cuts.1 { sides.down } else { f32::INFINITY },
        }
    }

    /// Where box `i` of the page lies in the window.
    pub(super) fn page_box_sides(&self, page: &PageBoxes, i: usize) -> Sides {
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

    /// Call when box `id` does not hold the placed boxes in it any more. Whether the last layout placed some from it, and so
    /// another one has to run. If not, the next one takes care that it gets none.
    pub(crate) fn lets_go(&mut self, id: LayoutNodeId) -> bool {
        if !self.tree.style(id).is_ok_and(|style| style.contains_out_of_flow) {
            return false;
        }
        let has_placed = !self.placed_from_box(id).is_empty();
        if !has_placed {
            self.let_go.insert(id);
        }
        has_placed
    }

    /// Call before a layout. A box can hold them again by now.
    pub(super) fn settle_let_go(&mut self) {
        for id in std::mem::take(&mut self.let_go) {
            let holds = self.node_context(id).is_none_or(|node| unsafe { (*node).computed.establishes_fixed_cb() });
            if !holds && let Ok(style) = self.tree.style(id) {
                let style = Style { contains_out_of_flow: false, ..style.clone() };
                let _ = self.tree.set_style(id, style);
            }
        }
    }

    /// Whether `id` is a `body` or `#root` that scrolls by itself.
    pub(super) fn is_page_scroller(&self, id: LayoutNodeId) -> bool {
        self.page.as_ref().is_some_and(|page| (1..3).any(|i| page.ids[i] == id && page.scrolls_itself(i)))
    }

    /// Whether something runs out of a box at its upper edge.
    pub(crate) fn runs_out_above(&self, id: LayoutNodeId) -> bool {
        self.tree.layout(id).is_ok_and(|l| l.border.top + l.scrollable_overflow_rect.top() < 0.)
    }

    /// The box whose corner decides for each child of the page that is placed from `from` by itself whether one can scroll to
    /// it: the window, or a `body` or `#root` that scrolls by itself, if that places it. None: a box of the page holds them as
    /// one.
    pub(crate) fn page_scroller(&self, from: PlacedFrom) -> Option<Frame> {
        let window = |page: &PageBoxes| self.frame(page.window);
        let Some(page) = &self.page else { return Some(Frame::default()) };
        match self.page_box_of(page, from, page.holder + 1) {
            None => Some(window(page)),
            Some(i) if page.scrolls_itself(i) => {
                let (this, (_, y)) = (self.page_box_sides(page, i), self.page_box_offset(page, PlacedFrom::Flow, i + 1));
                let y = self.grid.exact(y) as f32;
                Some(Frame { x: this.left, y, w: this.right - this.left, h: this.down - y })
            }
            Some(_) => None,
        }
    }

    /// Where an `html` in the flow lies with its margins, from the edge of the window where it starts, before `left` and `top`
    /// move it. That counts also without an area (CSS Overflow 3 §2.2).
    pub(crate) fn html_sides(&self) -> Sides {
        let Some(page) = self.page.as_ref().filter(|page| !page.hidden) else { return Sides::default() };
        if self.placed_from(page, 0) != PlacedFrom::Flow {
            return Sides::default();
        }
        let width = self.tree.layout(page.ids[0]).map_or(0., |l| self.grid.css(l.margin.left + l.size.width + l.margin.right));
        let is_up = self.html_way(page) < 0.;
        Sides { left: self.frame(page.window).w - width, right: width, down: if is_up { self.html_end() } else { 0. } }
    }

    /// How far the boxes of the page itself make it scroll, and how far the one in a `body` that scrolls by itself makes
    /// that scroll. No box of the page lies in `#root`. One without an area counts only together with what runs out of it. And whether the box of the children
    /// lies before the page with all that runs out of it, beside `html`. `counts`: whether something with an area is placed
    /// from each [`PlacedFrom`], in its order.
    pub(crate) fn page_boxes_sides(&self, counts: [bool; 3]) -> ([Sides; 3], bool) {
        let mut sides = [Sides::default(), Sides::NONE, Sides::NONE];
        let (mut is_body_gone, mut is_holder_gone) = (false, false);
        let Some(page) = self.page.as_ref().filter(|page| !page.hidden) else { return (sides, false) };
        if let Some(plain) = self.plain_boxes_sides(page) {
            return ([plain, sides[1], sides[2]], false);
        }
        for i in (0..=page.holder).filter(|&i| i != 1 || page.body) {
            if is_body_gone && self.page_box_of(page, self.placed_from(page, i), i) == Some(1) {
                is_holder_gone |= i == page.holder;
                continue;
            }
            let chain = self.page_chain(page, self.placed_from(page, i), i);
            let scroller = page.scroller_of(chain);
            let Ok(l) = self.tree.layout(page.ids[i]) else { continue };
            let over = &l.scrollable_overflow_rect;
            let cuts = page.cuts_any(i);
            let mut spill = if cuts { (0., 0.) } else { (over.right() - over.left(), over.bottom() - over.top()) };
            let has_area = l.size.width > 0. && l.size.height > 0.;
            let from = self.placed_from(page, i);
            let is_alone = i > 0 && from != PlacedFrom::Flow && self.page_box_of(page, from, i).is_none();
            if is_alone || !has_area && !cuts && i > 0 {
                let all = if cuts { self.page_box_sides(page, i) } else { self.with_all_in_it(page, i) };
                spill.0 = if cuts { 0. } else { spill.0.max(all.right - all.left) };
                let from_right = self.tree.style(page.ids[0]).is_ok_and(|style| style.direction == taffy::Direction::Rtl);
                let is_beside = if from_right { all.left < self.frame(page.window).w } else { all.right > 0. };
                // Beside `html` it counts as one with all that runs out of it, and that can lie above or before the page.
                if is_alone && !(is_beside && all.down > 0.) {
                    // A `body` that scrolls by itself still scrolls what is in it.
                    if !page.scrolls_itself(i) {
                        (is_body_gone, is_holder_gone) = (i == 1, i == page.holder);
                    }
                    continue;
                }
            }
            let is_empty = l.size.width.max(spill.0) <= 0. || l.size.height.max(spill.1) <= 0.;
            if chain.on_window && scroller == 0 || is_empty && !self.holds_area(page, i, counts) {
                continue;
            }
            let this = self.page_box_sides(page, i);
            let is_cut = chain.through[1] && scroller == 0;
            sides[scroller] = sides[scroller].join(if is_cut { this.cut(self.box_cut(page, 1, page.cuts[1])) } else { this });
        }
        (sides, is_holder_gone)
    }

    /// The same for a page whose boxes lie in each other and have an area each. None: another page.
    fn plain_boxes_sides(&self, page: &PageBoxes) -> Option<Sides> {
        if !page.is_plain {
            return None;
        }
        let (mut sides, mut x, mut y) = (Sides::default(), 0., 0.);
        for i in (0..=page.holder).filter(|&i| i != 1 || page.body) {
            let l = self.tree.layout(page.ids[i]).ok()?;
            if l.size.width <= 0. || l.size.height <= 0. {
                return None;
            }
            (x, y) = (x + f64::from(l.location.x), y + f64::from(l.location.y));
            let css = |end: f64| self.grid.exact(end) as f32;
            sides = sides.join(Sides { left: css(x), right: css(x + f64::from(l.size.width)), down: css(y + f64::from(l.size.height)) });
        }
        Some(sides)
    }

    /// Whether box `i` of the page, or one in its flow, places something that shows: a child of the page, by `counts`, or another
    /// box of it. All of them count as one then, also an `i` that has no area. One that cuts shows nothing of them.
    fn holds_area(&self, page: &PageBoxes, i: usize, counts: [bool; 3]) -> bool {
        let places = |from| counts[from as usize] && self.page_box_of(page, from, page.holder + 1) == Some(i);
        if page.cuts_any(i) {
            return false;
        }
        if [PlacedFrom::Flow, PlacedFrom::Absolute, PlacedFrom::Fixed].into_iter().any(places) {
            return true;
        }
        (i + 1..=page.holder).any(|k| {
            let from = self.placed_from(page, k);
            if self.page_box_of(page, from, k) != Some(i) {
                return false;
            }
            if from == PlacedFrom::Flow {
                return self.holds_area(page, k, counts);
            }
            let (own, cuts) = (self.page_box_sides(page, k), page.cuts_any(k));
            let all = if cuts { own } else { self.with_all_in_it(page, k) };
            let height = self.tree.layout(page.ids[k]).map_or(0., |l| self.grid.css(l.size.height));
            all.right > all.left && (all.down > own.down - height || !cuts && self.runs_out_above(page.ids[k]))
        })
    }

    /// Where box `i` of the page lies in the window with all that runs out of it. To the left the layout passes nothing on
    /// from a `#root` without a width.
    fn with_all_in_it(&self, page: &PageBoxes, i: usize) -> Sides {
        let (at, spread) = (self.page_box_sides(page, i), self.spread(page.ids[i]));
        let top = at.down - self.tree.layout(page.ids[i]).map_or(0., |l| self.grid.css(l.size.height));
        let own = Sides { left: at.left + spread.left, right: at.left + spread.right, down: top + spread.down };
        let inner = (i + 1..=page.holder).find(|&k| self.page_box_of(page, self.placed_from(page, k), k) == Some(i));
        inner.map_or(own, |k| own.join(self.with_all_in_it(page, k)))
    }

    /// How far down `top` or `bottom` moves an `html` with `position: relative`.
    fn html_way(&self, page: &PageBoxes) -> f32 {
        let (Ok(window), Ok(style)) = (self.tree.layout(page.window), self.tree.style(page.ids[0])) else { return 0. };
        relative_way(style, window.size, false).1
    }

    /// Where an `html` in the flow ends with its margin, before `top` or `bottom` moves it.
    pub(crate) fn html_end(&self) -> f32 {
        let Some(page) = self.page.as_ref().filter(|page| self.placed_from(page, 0) == PlacedFrom::Flow) else { return 0. };
        let end = |l: &taffy::Layout| self.grid.css(l.location.y - self.html_way(page) + l.size.height + l.margin.bottom);
        self.tree.layout(page.ids[0]).map_or(0., end)
    }

    /// Whether `body` or `#root` scrolls by itself.
    pub(crate) fn page_scrolls_inside(&self) -> bool {
        self.page.as_ref().is_some_and(|page| page.limits && (page.scrolls_itself(1) || page.scrolls_itself(2)))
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

    /// Whether a box of the page holds the fixed children of the page.
    pub(crate) fn page_holds_fixed(&self) -> bool {
        self.page.as_ref().is_some_and(|page| self.page_box_of(page, PlacedFrom::Fixed, page.holder + 1).is_some())
    }

    /// As [`Self::page_offset`], for a box of the page itself.
    pub(crate) fn page_box_origin(&self, i: usize) -> (f64, f64) {
        self.page.as_ref().map_or((0., 0.), |page| self.around_page_box(page, i))
    }

    /// Where the boxes that the layout places from a box of the page start in the window, in device pixels. This
    /// is the only place that knows the offset of `#root`.
    pub(crate) fn page_offset(&self, from: PlacedFrom) -> (f64, f64) {
        self.page.as_ref().map_or((0., 0.), |page| {
            let offset = page.offsets[from as usize];
            debug_assert_eq!(offset, self.page_box_offset(page, from, page.holder + 1), "the page moved without a word");
            offset
        })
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

    /// The box that a sticky child in the flow stays in. In one that scrolls by itself that is all it scrolls over (CSS
    /// Positioned Layout 3 §3.4), as in a scroll view.
    pub(crate) fn page_sticky_frame(&self, window: (f32, f32)) -> Frame {
        let mut frame = self.page_frame(PlacedFrom::Flow, window);
        let holder = self.page.as_ref().and_then(|page| page.scrolls_itself(page.holder).then(|| page.ids[page.holder]));
        if let Some(id) = holder {
            let (w, h) = self.scrollable_size(id);
            if self.starts_at_end(id).0 {
                frame.x -= (w - frame.w).max(0.);
            }
            (frame.w, frame.h) = (w.max(frame.w), h.max(frame.h));
        }
        frame
    }

    /// The end of the page that reaches down to `reach`. A page that the window holds has no end to scroll to: then the boxes
    /// of its content alone say how high it is, which end at `content`, and a transform in it changes nothing. A root that
    /// `wraps` its content shows all that the page reaches.
    pub(crate) fn page_end(&self, reach: f32, content: f32, window: f32, wraps: bool) -> f32 {
        let Some(page) = &self.page else { return if reach > window { reach } else { content } };
        let Ok(l) = self.tree.layout(page.ids[0]) else { return reach };
        let end = self.html_end();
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
