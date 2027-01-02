//! The styles of the page: the cascaded styles of `html`, `body` and `#root` as three boxes for the layout, and what
//! of them the root node carries itself (the window's background, scrolling, and how its children lie). What the three
//! paint themselves are up to three generated boxes, the first children of the root node.
use super::page_flow::{only_lies_there, sides_at};
use super::*;
use crate::css_bridge::{PageLooks, page_box_style, page_looks};
use crate::events::{TOP_LAYER_STATES, local_transform};
use crate::layout::{PageHolds, PageStyles, PlacedFrom, Sides, page_holder};
use crate::node::GeneratedKind;
use crate::style::StyleSpecified;

/// What the sums of `f32` can lose, far below a device pixel. So near an end a box counts as at it.
const ROUNDING: f32 = 1. / 64.;

/// The last styles of the page, and all that they were made from.
pub(super) struct PageStyle {
    /// The build of the stylesheets (none: no stylesheet), what is inherited, the window, the size of `rem`, the scale,
    /// `wraps_content`.
    from: (Option<u32>, InheritedStyle, (f32, f32), f32, f32, bool),
    pub(super) styles: PageStyles,
    /// Whether the window took an `overflow-x` that does not scroll.
    holds_sideways: bool,
    /// Whether the page starts at its right end.
    from_right: bool,
    looks: PageLooks,
}

/// What a page scrolls over, from the corner of the window.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct PageExtent {
    /// How wide its content is, and how far a command of the app goes. One that reads from right to left starts at the end.
    pub width: f32,
    pub height: f32,
    /// Whether a finger moves it sideways too: not with `overflow-x: hidden` (CSS Overflow 3 §3.1).
    pub scrolls_sideways: bool,
}

/// [`PageExtent`] from the last layout, before the content is moved to the right.
struct PageReach {
    sides: Sides,
    /// Where the boxes of its content end.
    content: f32,
    /// How far `html` and `body` each scroll by themselves, sideways and down. Only for a page where not only `html` does.
    ways: [(f32, f32); 2],
}

/// How far the children of the page reach: first those in its flow, then those that it places.
#[derive(Default)]
struct PageEnds {
    /// How far one can take the page.
    reach: [Sides; 2],
    /// What decides for each of them by itself whether one can scroll to it. None: a box of the page holds them as one.
    scroller: [Option<Frame>; 2],
    /// Whether that starts at its right end.
    from_right: bool,
    /// What the page holds as one, and the others.
    held: Option<Sides>,
    alone_sides: Option<Sides>,
    /// Where the lowest box of the content ends, without what runs out of it.
    content: f32,
}

/// The corner from which something scrolls: what ends to the right of `right` counts, or begins to the left of `left`.
#[derive(Clone, Copy)]
struct Start {
    left: f32,
    right: f32,
    top: f32,
}

impl PageEnds {
    /// Whether what counts reaches `most` in all directions already, so that nothing inside that takes it further.
    fn reaches(&self, most: Sides) -> bool {
        self.held.is_some_and(|held| held.holds(most))
    }

    fn hold(&mut self, sides: Sides) {
        self.held = Some(self.held.map_or(sides, |held| held.join(sides)));
    }

    /// Counts boxes that only lie there and go as far as `plain` together.
    fn add(&mut self, plain: Option<Sides>, kind: usize, is_inside: bool) {
        let Some(sides) = plain.map(|sides| sides.cut(self.reach[kind])) else { return };
        if !is_inside {
            self.content = self.content.max(sides.down);
        }
        self.hold(sides);
    }

    /// All of it, with the boxes of the page itself. Nothing scrolls to what ends above the page or before its start, which
    /// is at `start`. That goes for all that the page holds as one. `wraps`: the root shows it anyway. `none`: nothing counts.
    fn all(&self, boxes: Sides, wraps: bool, start: Start, none: Sides) -> Sides {
        let held = self.held.map_or(boxes, |held| held.join(boxes));
        let is_below = wraps || held.down > start.top;
        let is_beside = wraps || held.right > start.right || held.left < start.left;
        let held = Sides {
            left: if is_below { held.left } else { none.left },
            right: if is_below { held.right } else { none.right },
            down: if is_beside { held.down } else { none.down },
        };
        held.join(self.alone_sides.unwrap_or(none))
    }
}

/// What a child lies in.
#[derive(Clone, Copy)]
struct Around {
    /// From here to the window, with the transforms.
    at: Transform2D,
    /// What the page places it from, or the box around it: the place in [`PageEnds`].
    kind: usize,
    /// Where the boxes in between cut it off.
    cut: Sides,
    /// Whether it lies in a box of the content, which ends where that does.
    is_inside: bool,
    /// How far all in the box around them goes at the most, by the layout. None: nobody knows.
    most: Option<Sides>,
}

/// The left, upper, right and lower end of the box `of` after the transform `at`.
fn bounds_of(at: Transform2D, of: Sides) -> (f32, f32, f32, f32) {
    let x = [(of.left, 0.), (of.right, 0.), (of.left, of.down), (of.right, of.down)].map(|(x, y)| at.a * x + at.c * y + at.tx);
    let y = [(of.left, 0.), (of.right, 0.), (of.left, of.down), (of.right, of.down)].map(|(x, y)| at.b * x + at.d * y + at.ty);
    let (least, most) = (|ends: [f32; 4]| ends.into_iter().fold(f32::INFINITY, f32::min), |ends: [f32; 4]| ends.into_iter().fold(f32::NEG_INFINITY, f32::max));
    (least(x), least(y), most(x), most(y))
}

/// Whether `at` draws what lies above a box beside or below it.
fn is_turned(at: Transform2D) -> bool {
    at.b != 0. || at.c != 0. || at.d < 0.
}

/// Where the box `of` ends after the transform `at`. Upwards it goes to 0.
fn sides_of(at: Transform2D, of: Sides) -> Sides {
    let ends = |from: f32, to: f32| (from.min(to), from.max(to));
    let (x, skewed_x) = (ends(at.a * of.left, at.a * of.right), ends(0., at.c * of.down));
    let (y, skewed_y) = (at.d * of.down, (at.b * of.left).max(at.b * of.right));
    Sides { left: at.tx + x.0 + skewed_x.0, right: at.tx + x.1 + skewed_x.1, down: at.ty + y.max(0.) + skewed_y.max(0.) }
}

/// The three boxes. Without a stylesheet each fills the one around it, or is as high as its content in a root that
/// wraps it, and `#root` is a column. And whether the window took an `overflow-x` that does not scroll, and whether the
/// page starts at its right end.
fn page_styles(
    css: Option<[&CssComputed; 3]>,
    inherited: InheritedStyle,
    (w, h): (f32, f32),
    root_font_size: f32,
    dpr: f32,
    wraps_content: bool,
) -> (PageStyles, bool, bool) {
    let Some(css) = css else {
        let column = StyleComputed {
            height: if wraps_content { Dim::Auto } else { Dim::Percent(100.) },
            ..StyleComputed::resolve_with_dpr(Tag::View, &StyleSpecified::default(), inherited, w, h, root_font_size, dpr, None)
        };
        let block = StyleComputed { display: DISPLAY_BLOCK, ..column };
        return ([block, block, column], false, inherited.direction == 1);
    };
    let mut styles = css.map(|css| {
        let mut style = page_box_style(css, inherited, w, h, root_font_size, dpr);
        for width in [
            &mut style.border_width_top,
            &mut style.border_width_right,
            &mut style.border_width_bottom,
            &mut style.border_width_left,
        ] {
            *width = snap_border_width(*width, dpr);
        }
        // An environment that reads from right to left holds for a page that says nothing else.
        style.inherited.direction |= inherited.direction;
        // The window of such a root follows the page, so a height that follows the window has nothing to follow.
        if wraps_content {
            (style.height, style.min_height, style.max_height) = (Dim::Auto, Dim::Auto, Dim::Auto);
        }
        style
    });
    let [html, body, _] = &mut styles;
    if html.display == DISPLAY_CONTENTS {
        html.display = DISPLAY_BLOCK;
    }
    // The page reads as `body` does if that has a box, and `html` is laid out the same way (CSS Writing Modes 4 §8).
    if !matches!(body.display, DISPLAY_CONTENTS | DISPLAY_NONE) {
        html.inherited.direction = body.inherited.direction;
    }
    let from_right = html.inherited.direction == 1;
    // The window takes the `overflow` of html, or of body when html has none (CSS Overflow §3.3).
    let to_window = if (html.overflow_x, html.overflow_y) == (0, 0) { body } else { html };
    let holds_sideways = to_window.overflow_x == 1 && !matches!(to_window.display, DISPLAY_CONTENTS | DISPLAY_NONE);
    (to_window.overflow_x, to_window.overflow_y) = (0, 0);
    (styles, holds_sideways, from_right)
}

impl DocCore {
    /// Whether the host makes the root as high as [`Self::content_height`]. The host only says what it does. In such
    /// a root the `height`, `min-height` and `max-height` of `html`, `body` and `#root` do not count.
    pub unsafe fn set_wraps_content(&mut self, wraps: bool) {
        if std::mem::replace(&mut self.wraps_content, wraps) != wraps {
            mark_dirty(self.root, DIRTY_STYLE);
        }
    }

    pub unsafe fn content_height(&self) -> f32 {
        self.page_extent().height
    }

    pub unsafe fn page_extent(&self) -> PageExtent {
        if self.root.is_null() {
            return PageExtent::default();
        }
        let Some(PageReach { sides, content, ways }) = self.page_reach() else { return PageExtent::default() };
        PageExtent {
            // To the left it scrolls as far as the layout has moved its content to the right.
            width: if self.reads_from_right() {
                self.viewport_w + self.layout.grid().exact(self.page_start()) as f32
            } else {
                sides.right
            },
            height: if self.is_on_window() { sides.down } else { self.layout.page_end(sides.down, content, self.viewport_h, self.wraps_content) },
            // What the window holds does not hold a `body` that scrolls by itself.
            scrolls_sideways: ways[1].0 > 0. || !self.page_style.as_ref().is_some_and(|page| page.holds_sideways),
        }
    }

    /// How far what one can scroll to lies left of the window in a page that reads from right to left. The last layout
    /// decides. In whole device pixels, where each host can stand, so what it shows, the range and `scrollLeft` agree. A part
    /// of a pixel is no way to scroll, as in Chromium.
    pub(super) unsafe fn page_start(&self) -> f64 {
        let (run, last) = self.page_start.get();
        if run == self.layout.runs {
            return last;
        }
        let left = self.page_reach().map_or(0., |page| page.sides.left.min(0.));
        // The sum of the places can miss a whole pixel by less than the smallest step of the layout.
        let start = (f64::from(-self.layout.grid().device(left)) + 1. / 128.).floor();
        self.page_start.set((self.layout.runs, start));
        start
    }

    /// Call when `node` has another transform than `old` and no layout runs.
    pub(super) unsafe fn note_transform(&mut self, node: *mut Node, old: Transform2D) {
        if self.motion.is_transform_animated(node) {
            self.note_animated_transform(node, old);
        } else {
            self.note_resting_transform(node, old);
        }
    }

    /// Call for each frame of an animation. The page asks for its end at the end of it, if the box was there before the
    /// first frame, where the page knows it, or is there after the last.
    #[inline]
    pub(super) unsafe fn note_animated_transform(&mut self, node: *mut Node, old: Transform2D) {
        if !self.is_drawn_elsewhere(node) {
            (*node).animated_in = self.transform_run;
            let from_end = self.moves_with_others(node) || self.reaches_page_end(node, old, None);
            (*node).animated_from_end = from_end;
            note_in_ancestors(node);
            self.layout.forget_rooms();
        }
    }

    /// Whether an animation has moved `node` since the page last asked for its end.
    #[inline]
    pub(super) unsafe fn is_drawn_elsewhere(&self, node: *const Node) -> bool {
        (*node).animated_in == self.transform_run
    }

    /// Asks for the end of the page again at the end of the commit, if the box was or is at that end or past it. Most are
    /// not, so this looks only at the boxes around it.
    pub(super) unsafe fn note_resting_transform(&mut self, node: *mut Node, old: Transform2D) {
        let was_elsewhere = self.is_drawn_elsewhere(node);
        if was_elsewhere {
            (*node).animated_in = 0;
            self.layout.forget_rooms();
        }
        note_in_ancestors(node);
        let new = (*node).computed.transform;
        if (Transform2D { tx: old.tx, ..new }) != old {
            self.layout.forget_rooms();
        }
        // The page never asked with the box where the last frame had it.
        let from = if was_elsewhere { new } else { old };
        self.transform_changed = self.transform_changed
            || was_elsewhere && (*node).animated_from_end
            || (was_elsewhere || new != old) && self.reaches_page_end(node, new, (from != new).then_some(from))
            || !was_elsewhere && new != old && self.moves_with_others(node);
    }

    /// Whether the page could end where the host has `node` now, or where it was when the page last asked.
    pub(super) unsafe fn was_at_page_end(&self, node: *const Node) -> bool {
        if self.is_drawn_elsewhere(node) {
            return (*node).animated_from_end;
        }
        self.moves_with_others(node) || self.reaches_page_end(node, (*node).applied.transform.unwrap_or_default(), None)
    }

    /// Whether a box around `node` or in it has moved too since the page last asked for its end, or moves in this commit.
    /// Then nobody knows where `node` was.
    unsafe fn moves_with_others(&self, node: *const Node) -> bool {
        let mut around = (*node).parent.cast_const();
        while !around.is_null() {
            if self.has_moved(around) {
                return true;
            }
            around = (*around).parent;
        }
        self.holds_moved(node)
    }

    unsafe fn holds_moved(&self, node: *const Node) -> bool {
        (*node).holds_transform && (&(*node).children).iter().any(|&c| self.has_moved(c) || self.holds_moved(c))
    }

    unsafe fn has_moved(&self, node: *const Node) -> bool {
        self.is_drawn_elsewhere(node) || (*node).applied.transform.unwrap_or_default() != (*node).presented_transform()
    }

    /// How far `node` goes with what runs out of it, after the transforms in it.
    unsafe fn drawn_spread(&self, node: *const Node) -> Sides {
        let n = &*node;
        let mut spread = self.layout.spread(n.layout_id);
        let has_box = |n: &Node| n.computed.display != DISPLAY_CONTENTS;
        let shows = (n.computed.overflow_x == 0 || !has_box(n), n.computed.overflow_y == 0 || !has_box(n));
        if !n.holds_transform || shows == (false, false) {
            return spread;
        }
        for &c in &n.children {
            if !(*c).holds_transform && !(*c).computed.has_transform {
                continue;
            }
            let (Some((x, y)), f) = (crate::place::offset(c), (*c).applied.frame.unwrap_or_default()) else { continue };
            let grid = self.layout.grid();
            let place = Transform2D { tx: grid.exact(x) as f32, ty: grid.exact(y) as f32, ..Transform2D::IDENTITY };
            let at = if has_box(&*c) { Transform2D::multiply(place, local_transform(&*c, (*c).computed.transform, f.w, f.h)) } else { place };
            let inner = sides_of(at, self.drawn_spread(c));
            if shows.0 {
                (spread.left, spread.right) = (spread.left.min(inner.left), spread.right.max(inner.right));
            }
            if shows.1 {
                spread.down = spread.down.max(inner.down);
            }
        }
        spread
    }

    /// Whether `node` with one of these transforms touches an end of the page, or lies beside or above it.
    unsafe fn reaches_page_end(&self, node: *const Node, first: Transform2D, other: Option<Transform2D>) -> bool {
        let root = self.root;
        let (mut around, mut at, mut in_flow) = (Transform2D::IDENTITY, node, true);
        let mut own = None;
        while at != root.cast_const() {
            // A box with `display: contents` has no place, and then nobody knows. Without a layout none has one yet.
            let (n, Some(offset)) = (&*at, crate::place::offset(at)) else { return (*at).computed.display == DISPLAY_CONTENTS };
            // One that has a place neither moves nor cuts what is in it, see `extend_page_by`.
            let has_box = n.computed.display != DISPLAY_CONTENTS;
            // What runs out of a box that cuts it changes nothing outside.
            if own.is_some() && has_box && in_flow && n.computed.overflow_x != 0 && n.computed.overflow_y != 0 {
                return false;
            }
            in_flow &= !matches!(n.computed.position, POSITION_ABSOLUTE | POSITION_FIXED);
            let (grid, f) = (self.layout.grid(), n.applied.frame.unwrap_or_default());
            let (tx, ty) = (grid.exact(offset.0) as f32, grid.exact(offset.1) as f32);
            let place = Transform2D { tx, ty, ..Transform2D::IDENTITY };
            if own.is_none() {
                let placed = |tf| Transform2D::multiply(place, local_transform(n, tf, f.w, f.h));
                own = Some([Some(placed(first)), other.map(placed)]);
            } else {
                let local = if has_box { Transform2D::multiply(place, local_transform(n, n.computed.transform, f.w, f.h)) } else { place };
                around = Transform2D::multiply(local, around);
            }
            at = n.parent;
            if at.is_null() {
                return false;
            }
        }
        let (spread, limit) = (self.drawn_spread(node), (*root).scroll_limit);
        let (w, h) = (self.viewport_w, self.viewport_h);
        // There the page does not end where its content does.
        if self.layout.page_scrolls_inside() {
            return true;
        }
        own.into_iter().flatten().flatten().any(|own| {
            let at = Transform2D::multiply(around, own);
            // The spread says nothing of what lies above the box.
            if is_turned(at) && ((*node).holds_transform || self.layout.runs_out_above((*node).layout_id)) {
                return true;
            }
            let (left, top, right, down) = bounds_of(at, spread);
            let sideways = if self.reads_from_right() {
                (left > ROUNDING || left == 0. && limit.0 == 0.) && right <= w + limit.0.abs()
            } else {
                left >= 0. && (right <= w || right < w + limit.0 - ROUNDING)
            };
            !(sideways && top >= 0. && (down < self.page_height - ROUNDING || !self.wraps_content && down <= h))
        })
    }

    /// Asks for the start again after a transform without a layout. Whether it is another one.
    pub(super) unsafe fn page_start_moved(&self) -> bool {
        if !self.reads_from_right() {
            return false;
        }
        let before = self.page_start();
        self.page_start.set((u64::MAX, before));
        self.page_start() != before
    }

    /// Whether the window holds the page, so that it does not scroll. A root that wraps its content shows all of it, also
    /// what hangs on a window that is as high as it.
    fn is_on_window(&self) -> bool {
        !self.wraps_content && self.layout.page_on_window()
    }

    /// How far the page reaches by the last layout. None: it cannot scroll. A `body` that scrolls by itself scrolls after
    /// `html`, as far as its own content goes from its own edges, and the page goes as far as both together.
    unsafe fn page_reach(&self) -> Option<PageReach> {
        let wraps = self.wraps_content;
        // Such a root shows all that is in it.
        let port = if wraps { None } else { self.layout.page_port() };
        if self.is_on_window() && port.is_none() {
            return None;
        }
        let from_right = self.reads_from_right();
        // What `html` scrolls to, and `body`.
        let mut ends: [PageEnds; 2] = Default::default();
        let part = |from| usize::from(port.is_some() && self.layout.page_port_holds(from));
        ends[0].from_right = from_right;
        ends[1].from_right = port.is_some_and(|port| port.from_right);
        // Asked only for what the page has.
        let limit = |ends: &mut PageEnds, kind: usize, from| {
            (ends.reach[kind], ends.scroller[kind]) =
                if wraps { (Sides::ALL, None) } else { (self.layout.page_reach(from), self.layout.page_scroller(from)) };
        };
        let around = Around { at: Transform2D::IDENTITY, kind: 0, cut: Sides::ALL, is_inside: false, most: None };
        let in_flow = &mut ends[part(PlacedFrom::Flow)];
        limit(in_flow, 0, PlacedFrom::Flow);
        // Whether something counts in the flow, and of what the page places. What the window places moves no page.
        let mut counts = [false; 2];
        counts[0] = if self.page_flow.is_known() && in_flow.scroller[0].is_none() {
            let plain = self.page_flow.plain();
            in_flow.add(plain, 0, false);
            self.extend_page(self.page_flow.others(), around, in_flow) || plain.is_some()
        } else {
            self.extend_page(&(&(*self.root).children)[page_boxes(&*self.root)..], around, in_flow)
        };
        let flow = in_flow.held.take();
        let mut nodes = self.placed_by_page().peekable();
        if nodes.peek().is_some() && !self.placed_change_nothing(flow) {
            let placed = &mut ends[part(PlacedFrom::Absolute)];
            limit(placed, 1, PlacedFrom::Absolute);
            for node in nodes {
                counts[1] |= self.extend_page_by_placed(node, Around { kind: 1, ..around }, placed);
            }
        }
        let (boxes, is_holder_gone) = self.layout.page_boxes_sides(counts);
        let in_flow = &mut ends[part(PlacedFrom::Flow)];
        // A transform can still bring them into the page.
        let is_beside = |held: &Sides| if in_flow.from_right { held.left < self.viewport_w } else { held.right > 0. };
        if let Some(flow) = flow.filter(|held| !is_holder_gone || wraps || is_beside(held) && held.down > 0.) {
            in_flow.held = Some(in_flow.held.map_or(flow, |held| held.join(flow)));
        }
        let window = if from_right { (f32::INFINITY, f32::INFINITY) } else { (f32::NEG_INFINITY, 0.) };
        let window = Start { left: window.0, right: window.1, top: 0. };
        let content = ends.iter().fold(0., |most: f32, ends| most.max(ends.content));
        let mut own = self.layout.html_sides();
        if wraps {
            own.down = 0.;
        }
        let mut sides = ends[0].all(boxes[0], wraps, window, Sides::default()).join(own);
        let Some(port) = port else { return Some(PageReach { sides, content, ways: Default::default() }) };
        let start = if port.from_right { (port.edges.right, f32::INFINITY) } else { (f32::NEG_INFINITY, port.edges.left) };
        let inside = ends[1].all(boxes[1], false, Start { left: start.0, right: start.1, top: port.top }, Sides::NONE);
        let mut range = port.range(inside.join(self.layout.flow_in_port()));
        // The page has one start.
        if port.from_right != from_right {
            range.0 = 0.;
        }
        if !self.is_on_window() {
            sides.down = sides.down.max(self.layout.html_end());
        }
        let (w, h) = (self.viewport_w, self.viewport_h);
        let html = (if from_right { -sides.left } else { sides.right - w }.max(0.), (sides.down - h).max(0.));
        if range.0 > 0. {
            sides.left = if from_right { -html.0 - range.0 } else { sides.left };
            sides.right = if from_right { sides.right } else { w + html.0 + range.0 };
        }
        if range.1 > 0. {
            sides.down = h + html.1 + range.1;
        }
        Some(PageReach { sides, content, ways: [html, range] })
    }

    /// Which boxes stay in the window while the page scrolls. The last layout and the transforms of now decide. None: none.
    pub(super) unsafe fn page_holds_now(&self) -> Option<PageHolds> {
        if !self.layout.page_has_limits() || self.wraps_content {
            return None;
        }
        let ways = self.page_reach().map_or([(0., 0.); 2], |page| page.ways);
        // Less than a device pixel is no way to scroll.
        let scrolls = |way: f32| self.layout.grid().device(way) >= 1. - 1. / 128.;
        let holds = self.layout.page_holds(ways.map(|way| (scrolls(way.0), scrolls(way.1))));
        (holds != PageHolds::default()).then_some(holds)
    }

    /// The absolute boxes that the page itself places, however deep they are. The boxes around one neither move nor cut it.
    unsafe fn placed_by_page(&self) -> impl Iterator<Item = *mut Node> + '_ {
        let boxes = self.layout.placed_from_page((*self.root).layout_id);
        let nodes = boxes.iter().filter_map(|&id| self.layout.node_context(id));
        nodes.filter(|&c| (*c).computed.position == POSITION_ABSOLUTE && (*c).page_box().is_none())
    }

    /// Whether no placed box takes the page further than `flow`, by what the layout knows of all of them together.
    unsafe fn placed_change_nothing(&self, flow: Option<Sides>) -> bool {
        #[cfg(debug_assertions)]
        if self.looks_at_all.get() {
            return false;
        }
        if (*self.root).holds_transform || self.wraps_content {
            return false;
        }
        let Some((boxes, most)) = self.layout.placed_most() else { return false };
        let sides = flow.map_or(boxes, |flow| flow.join(boxes));
        // One that ends in the window can still say how high its content is, see `page_end`.
        sides.holds(most) && sides.down > self.viewport_h
    }

    /// Whether the page starts at its right end. What is in `#root` can read the other way.
    pub(super) fn reads_from_right(&self) -> bool {
        self.page_style.as_ref().is_some_and(|page| page.from_right)
    }

    /// Takes `ends` as far as each of `children` reaches that is in the flow. True: one of them counts.
    unsafe fn extend_page(&self, children: &[*mut Node], around: Around, ends: &mut PageEnds) -> bool {
        let Around { at, kind, cut, is_inside, most } = around;
        let is_moved_only = (at.a, at.b, at.c, at.d) == (1., 0., 0., 1.);
        let is_plain = is_moved_only && cut == Sides::ALL && ends.scroller[kind].is_none();
        // The same for all that are in the flow of one box.
        let mut from = None;
        // Most boxes only lie there. This runs for each box of the page after each layout, so these cost no more than a
        // lookup, and the page cuts them as one.
        let mut plain: Option<Sides> = None;
        let mut counts = false;
        // The last one often ends lowest, and then the others take nothing further.
        for &c in children.iter().rev() {
            #[cfg(test)]
            self.boxes_asked.set(self.boxes_asked.get() + 1);
            if c.is_null() || matches!((*c).computed.position, POSITION_ABSOLUTE | POSITION_FIXED) {
                continue;
            }
            let placed = self.layout.placed_with_spread((*c).layout_id);
            let from = *from.get_or_insert_with(|| self.placed_at(c));
            if is_plain && only_lies_there(&*c, placed) {
                let sides = sides_at(placed.0, from, (at.tx, at.ty));
                if most.is_some() {
                    ends.add(Some(sides), kind, is_inside);
                    counts = true;
                } else {
                    plain = Some(plain.map_or(sides, |plain| plain.join(sides)));
                    continue;
                }
            } else {
                counts |= self.extend_page_by(c, placed, from, around, ends);
            }
            if most.is_some_and(|most| ends.reaches(most)) {
                return true;
            }
        }
        ends.add(plain, kind, is_inside);
        counts || plain.is_some()
    }

    /// Where the layout places `c` from.
    pub(super) unsafe fn placed_at(&self, c: *const Node) -> (f32, f32) {
        let (grid, (x, y)) = (self.layout.grid(), self.page_offset_of(c, false));
        (grid.exact(x) as f32, grid.exact(y) as f32)
    }

    /// The same for a box that does not stand in the flow of its parent.
    unsafe fn extend_page_by_placed(&self, c: *mut Node, around: Around, ends: &mut PageEnds) -> bool {
        self.extend_page_by(c, self.layout.placed_with_spread((*c).layout_id), self.placed_at(c), around, ends)
    }

    /// Takes `ends` as far as `c` reaches, which the layout `placed` from `from`. True: it counts.
    unsafe fn extend_page_by(
        &self,
        c: *mut Node,
        (f, spread): (Frame, Option<Sides>),
        from: (f32, f32),
        around: Around,
        ends: &mut PageEnds,
    ) -> bool {
        if (*c).removed || (*c).computed.display == DISPLAY_NONE || (*c).element_state.intersects(TOP_LAYER_STATES) {
            return false;
        }
        let place = Transform2D { tx: f.x + from.0, ty: f.y + from.1, ..Transform2D::IDENTITY };
        let placed = Transform2D::multiply(around.at, place);
        if (*c).computed.display == DISPLAY_CONTENTS {
            return self.extend_page(&(*c).children, Around { at: placed, ..around }, ends);
        }
        let kind = around.kind;
        let at = Transform2D::multiply(placed, local_transform(&*c, (*c).computed.transform, f.w, f.h));
        let is_text = (*c).kind == Tag::Text;
        let own = Sides { left: 0., right: f.w, down: f.h };
        let spread = spread.unwrap_or(own);
        // The words of a text have one too.
        let (w, h) = if is_text { (spread.right - spread.left, spread.down) } else { (f.w, f.h) };
        let has_area = self.wraps_content || w > 0. && h > 0.;
        let mut inside = false;
        // The scroller decides once, on the box with all that runs out of it.
        let scroller = ends.scroller[kind].take();
        let others = scroller.map(|scroller| (scroller, ends.held.take(), ends.content));
        let count = |ends: &mut PageEnds| {
            let sides = sides_of(at, if is_text { spread } else { own }).cut(around.cut).cut(ends.reach[kind]);
            let content = if around.is_inside { 0. } else { (placed.ty + f.h).min(ends.reach[kind].down) };
            ends.content = ends.content.max(content);
            ends.hold(sides);
        };
        if has_area {
            count(ends);
        }
        if !is_text && (spread != own || (*c).holds_transform || is_turned(at) && self.layout.runs_out_above((*c).layout_id)) || !has_area {
            // No need to look at what is in the box when the page reaches all of it. The layout knows nothing of transforms.
            let most = has_area && !(*c).holds_transform && !is_turned(at) && self.layout.knows_overflow();
            #[cfg(debug_assertions)]
            let most = most && !self.looks_at_all.get();
            let most = most.then(|| sides_of(at, spread).cut(around.cut).cut(ends.reach[kind]));
            let is_known = |ends: &PageEnds| most.is_some_and(|most| ends.reaches(most));
            let (clips, edges) = (((*c).computed.overflow_x != 0, (*c).computed.overflow_y != 0), sides_of(at, own));
            let cut = around.cut.cut(Sides {
                left: if clips.0 { edges.left } else { f32::NEG_INFINITY },
                right: if clips.0 { edges.right } else { f32::INFINITY },
                down: if clips.1 { edges.down } else { f32::INFINITY },
            });
            let around = Around { at, kind, cut, is_inside: around.is_inside || has_area, most };
            if (has_area || clips == (false, false)) && !is_known(ends) {
                inside = self.extend_page(&(*c).children, around, ends);
                for &id in self.layout.placed_from_box((*c).layout_id) {
                    if is_known(ends) {
                        break;
                    }
                    if let Some(node) = self.layout.node_context(id) {
                        inside |= self.extend_page_by_placed(node, around, ends);
                    }
                }
            }
        }
        // A box without an area counts only with what runs out of it.
        if !has_area && inside {
            count(ends);
        }
        let mut counts = has_area || inside;
        if let Some((scroller, held, content)) = others {
            ends.scroller[kind] = Some(scroller);
            let this = std::mem::replace(&mut ends.held, held).filter(|this| {
                let is_beside = if ends.from_right { this.left < scroller.x + scroller.w } else { this.right > scroller.x };
                this.down > scroller.y && is_beside
            });
            counts = this.is_some();
            if let Some(this) = this {
                ends.alone_sides = Some(ends.alone_sides.map_or(this, |alone| alone.join(this)));
            } else {
                ends.content = content;
            }
        }
        counts
    }

    /// Sets the boxes of the page, and on `resolved`, the root node's own style, what comes from them.
    pub(super) unsafe fn style_page(&mut self, resolved: &mut StyleComputed, w: f32, h: f32, root_font_size: f32) {
        let page = if self.css.is_empty() { None } else { self.css.page_css() };
        let from = (page.map(|(_, build)| build), resolved.inherited, (w, h), root_font_size, self.dpr, self.wraps_content);
        let has_page = page.is_some();
        // Every commit that styles a node styles the root as well. Its boxes are made again only from something else.
        if self.page_style.as_ref().is_none_or(|last| last.from != from) {
            let css = page.map(|(css, _)| css);
            let (styles, holds_sideways, from_right) = page_styles(css, resolved.inherited, (w, h), root_font_size, self.dpr, self.wraps_content);
            // The style of the root node can stay as it was.
            if self.layout.set_page(&styles, css.map_or([None; 3], |css| css.map(Some)), w, h) {
                self.layout_state.invalidate();
                (*self.root).dirty |= DIRTY_LAYOUT;
            }
            let looks = css.map_or([None, None, None], page_looks);
            self.sync_page_boxes(&looks);
            self.page_style = Some(PageStyle { from, styles, holds_sideways, from_right, looks });
        } else if page_boxes(&*self.root) == 0
            && let Some(looks) = self.page_style.as_ref().map(|page| &page.looks).filter(|looks| looks.iter().any(Option::is_some))
        {
            // `clear_children` took them away.
            let looks = looks.clone();
            self.sync_page_boxes(&looks);
        }
        if has_page && let Some(PageStyle { styles, .. }) = &self.page_style {
            let own = |key| (*self.root).style.get(key).is_some();
            let holder = &styles[page_holder(styles)];
            resolved.display = holder.display;
            resolved.flex_direction = holder.flex_direction;
            resolved.flex_wrap = holder.flex_wrap;
            resolved.align_items = holder.align_items;
            resolved.align_content = holder.align_content;
            resolved.justify_content = holder.justify_content;
            resolved.justify_items = holder.justify_items;
            (resolved.gap, resolved.row_gap, resolved.column_gap) = (holder.gap, holder.row_gap, holder.column_gap);
            let background = self.css.root_background_argb();
            if !own(StyleKey::BackgroundColor) && (background >> 24) != 0 {
                resolved.background_color = background;
            }
            if !own(StyleKey::Overflow) && !own(StyleKey::OverflowY) && let Some(y) = self.css.root_overflow_y() {
                resolved.overflow_y = y;
            }
            resolved.inherited.direction = styles[2].inherited.direction;
            if !own(StyleKey::FontSize) && let Some(size) = self.css.body_font_size() {
                resolved.inherited.font_size = size;
            }
        }
    }

    /// Makes, changes and removes the boxes that paint `looks`. Each is a leaf with the layout box that the page has
    /// already, so none takes space.
    unsafe fn sync_page_boxes(&mut self, looks: &PageLooks) {
        let root = self.root;
        let (mut at, mut changed) = (0, false);
        for (i, look) in looks.iter().enumerate() {
            let found = (&(*root).children).get(at).copied().filter(|&node| (*node).page_box() == Some(i));
            match (found, look) {
                (Some(node), Some(look)) => {
                    let last = (*node).pending_pseudo_css.as_ref().or((*node).css_computed.as_ref());
                    if last != Some(look) {
                        (*node).pending_pseudo_css = Some(look.clone());
                        (*node).dirty |= DIRTY_STYLE | DIRTY_VISUAL;
                    }
                }
                (None, Some(look)) => {
                    let Some(id) = self.layout.page_box_id(i) else { return };
                    let node = self.create_baked_node(Tag::View);
                    self.layout.remove(std::mem::replace(&mut (*node).layout_id, id));
                    (*node).generated = Some(GeneratedKind::Page(i as u8));
                    (*node).parent = root;
                    (*node).pending_pseudo_css = Some(look.clone());
                    (*node).dirty |= DIRTY_STYLE | DIRTY_LAYOUT | DIRTY_VISUAL;
                    (*root).children.insert(at, node);
                    changed = true;
                }
                (Some(node), None) => {
                    (*root).children.remove(at);
                    self.retired_pseudos.push(node);
                    self.page_background_changed(page_background::Change::Generated);
                    changed = true;
                }
                (None, None) => {}
            }
            at += usize::from(look.is_some());
        }
        if changed {
            (*root).dirty |= DIRTY_CHILDREN | DIRTY_LAYOUT;
            self.layout_state.invalidate();
        }
    }
}
