//! The styles of the page: the cascaded styles of `html`, `body` and `#root` as three boxes for the layout, and what
//! of them the root node carries itself (the window's background, scrolling, and how its children lie). What the three
//! paint themselves are up to three generated boxes, the first children of the root node.
use super::*;
use crate::css_bridge::{PageLooks, page_box_style, page_looks};
use crate::events::node_local_transform;
use crate::layout::{PageStyles, PlacedFrom, page_holder};
use crate::node::GeneratedKind;
use crate::style::StyleSpecified;

/// The last styles of the page, and all that they were made from.
pub(super) struct PageStyle {
    /// The build of the stylesheets (none: no stylesheet), what is inherited, the window, the size of `rem`, the scale,
    /// `wraps_content`.
    from: (Option<u32>, InheritedStyle, (f32, f32), f32, f32, bool),
    styles: PageStyles,
    /// Whether the window took an `overflow-x` that does not scroll.
    holds_sideways: bool,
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

/// How far the children of the page reach to the right and down, by what each is placed from: [`PlacedFrom`] in its order.
#[derive(Default)]
struct PageEnds {
    /// How far one can take the page.
    reach: [(f32, f32); 3],
    /// Whether the window places it, and no box of the page holds it.
    alone: [bool; 3],
    /// Whether what runs out of it counts too, to the right. Down, [`TaffyLayout::page_end`] has it.
    spreads: [bool; 3],
    /// The end of what the page holds, and of what the window places.
    held: (f32, f32),
    alone_end: (f32, f32),
    /// Where the page starts when it reads from right to left.
    right_edge: Option<f32>,
}

/// What a child lies in.
#[derive(Clone, Copy)]
struct Around {
    /// From here to the window, with the transforms. `top`: the same down, without them.
    at: Transform2D,
    top: f32,
    /// What the page places it from, or the box around it: the place in [`PageEnds`].
    kind: usize,
    /// Whether a box in between holds the absolute and the fixed children. The page places the others from its own boxes.
    holds: (bool, bool),
    /// Whether the children count down too. What runs out of a box with an area [`TaffyLayout::page_end`] has.
    down: bool,
}

/// The three boxes. Without a stylesheet each fills the one around it, or is as high as its content in a root that
/// wraps it, and `#root` is a column. And whether the window took an `overflow-x` that does not scroll.
fn page_styles(
    css: Option<[&CssComputed; 3]>,
    inherited: InheritedStyle,
    (w, h): (f32, f32),
    root_font_size: f32,
    dpr: f32,
    wraps_content: bool,
) -> (PageStyles, bool) {
    let Some(css) = css else {
        let column = StyleComputed {
            height: if wraps_content { Dim::Auto } else { Dim::Percent(100.) },
            ..StyleComputed::resolve_with_dpr(Tag::View, &StyleSpecified::default(), inherited, w, h, root_font_size, dpr, None)
        };
        let block = StyleComputed { display: DISPLAY_BLOCK, ..column };
        return ([block, block, column], false);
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
    // The window takes the `overflow` of html, or of body when html has none (CSS Overflow §3.3).
    let to_window = if (html.overflow_x, html.overflow_y) == (0, 0) { body } else { html };
    let holds_sideways = to_window.overflow_x == 1 && !matches!(to_window.display, DISPLAY_CONTENTS | DISPLAY_NONE);
    (to_window.overflow_x, to_window.overflow_y) = (0, 0);
    (styles, holds_sideways)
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
        // A root that wraps its content shows all of it, also what hangs on a window that is as high as it.
        let wraps = self.wraps_content;
        let on_window = !wraps && self.layout.page_on_window();
        if self.root.is_null() || on_window && !self.layout.body_scrolls() {
            return PageExtent::default();
        }
        let kinds = [PlacedFrom::Flow, PlacedFrom::Absolute, PlacedFrom::Fixed];
        let mut ends = PageEnds { reach: kinds.map(|from| self.layout.page_reach(from)), ..PageEnds::default() };
        if self.reads_from_right() {
            ends.right_edge = Some(self.viewport_w + self.layout.grid().exact(self.content_shift(self.root).0) as f32);
        }
        if wraps {
            ends.reach = [(f32::INFINITY, f32::INFINITY), (f32::INFINITY, f32::INFINITY), (0., 0.)];
        } else {
            ends.alone = kinds.map(|from| self.layout.page_holds_none(from));
            ends.spreads = kinds.map(|from| self.layout.page_spreads(from));
        }
        let around = Around { at: Transform2D::IDENTITY, top: 0., kind: 0, holds: (false, false), down: true };
        self.extend_page(&(&(*self.root).children)[page_boxes(&*self.root)..], around, &mut ends);
        for (kind, from) in kinds.into_iter().enumerate().skip(1) {
            for node in self.placed_by_page(from) {
                let (x, y) = self.page_offset_of(node, false);
                let (right, _) = self.shift_of(node);
                let (grid, f) = (self.layout.grid(), self.layout.frame((*node).layout_id));
                let f = Frame { x: f.x + grid.exact(x + right) as f32, y: f.y + grid.exact(y) as f32, ..f };
                self.extend_page_by(node, f, Around { kind, ..around }, &mut ends);
            }
        }
        let (boxes, PageEnds { held, alone_end, right_edge, .. }) = (self.layout.page_boxes_end(), ends);
        // Nothing scrolls to what ends above the page or before its start. That goes for all that the page holds as one.
        let is_below = wraps || held.1.max(boxes.1) > 0.;
        let is_beside = wraps || right_edge.is_some() || held.0.max(boxes.0) > 0.;
        let right = if is_below { held.0.max(boxes.0) } else { 0. };
        let down = if is_beside { held.1 } else { 0. };
        PageExtent {
            // To the left it scrolls as far as the layout has moved its content to the right.
            width: right_edge.unwrap_or_else(|| right.max(alone_end.0).max(self.layout.html_right())),
            height: if on_window { down } else { self.layout.page_end(down.max(alone_end.1), self.viewport_h) },
            scrolls_sideways: !self.page_style.as_ref().is_some_and(|page| page.holds_sideways),
        }
    }

    /// How far what the window places reaches past its left edge, in device pixels, and an `html` without an area. The
    /// layout counts neither.
    pub(super) unsafe fn placed_before_window(&self) -> f64 {
        let (run, last) = self.placed_before.get();
        if run == self.layout.runs {
            return last;
        }
        let mut before = self.layout.page_boxes_start();
        if self.layout.page_holds_none(PlacedFrom::Absolute) {
            let starts = self.placed_by_page(PlacedFrom::Absolute).filter_map(|c| self.layout.start_in_window((*c).layout_id));
            before = starts.fold(before, f32::min);
        }
        let before = f64::from((-before).max(0.));
        self.placed_before.set((self.layout.runs, before));
        before
    }

    /// The boxes that the page itself places from `from`, absolute or fixed, however deep they are. The boxes around one
    /// neither move nor cut it.
    unsafe fn placed_by_page(&self, from: PlacedFrom) -> impl Iterator<Item = *mut Node> + '_ {
        let position = if from == PlacedFrom::Fixed { POSITION_FIXED } else { POSITION_ABSOLUTE };
        let ids = self.layout.placed_from_page((*self.root).layout_id, from);
        ids.iter().filter_map(|&id| self.layout.node_context(id)).filter(move |&c| {
            !(*c).removed && !(*c).computed.is_hidden() && (*c).computed.position == position && (*c).page_box().is_none()
        })
    }

    unsafe fn reads_from_right(&self) -> bool {
        (*self.root).computed.inherited.direction == 1
    }

    /// Takes `ends` as far as each of `children` reaches. True: one of them counts.
    unsafe fn extend_page(&self, children: &[*mut Node], around: Around, ends: &mut PageEnds) -> bool {
        let mut counts = false;
        for &c in children {
            if c.is_null() || (*c).removed || (*c).computed.is_hidden() {
                continue;
            }
            let place = |x: f32, y: f32| Transform2D::multiply(around.at, Transform2D { tx: x, ty: y, ..Transform2D::IDENTITY });
            if (*c).computed.display == DISPLAY_CONTENTS {
                let f = (*c).applied.frame.unwrap_or_default();
                let inner = Around { at: place(f.x, f.y), top: around.top + f.y, ..around };
                counts |= self.extend_page(&(*c).children, inner, ends);
                continue;
            }
            let position = (*c).computed.position;
            if position == POSITION_ABSOLUTE && !around.holds.0 || position == POSITION_FIXED && !around.holds.1 {
                continue;
            }
            let f = (*c).applied.frame.unwrap_or_else(|| {
                let (x, y) = self.page_offset_of(c, false);
                let grid = self.layout.grid();
                let f = self.layout.frame((*c).layout_id);
                Frame { x: f.x + grid.exact(x) as f32, y: f.y + grid.exact(y) as f32, ..f }
            });
            counts |= self.extend_page_by(c, f, around, ends);
        }
        counts
    }

    /// Takes `ends` as far as `c` reaches, whose frame is `f`. True: it counts.
    unsafe fn extend_page_by(&self, c: *mut Node, f: Frame, around: Around, ends: &mut PageEnds) -> bool {
        let Around { kind, holds, .. } = around;
        let placed = Transform2D::multiply(around.at, Transform2D { tx: f.x, ty: f.y, ..Transform2D::IDENTITY });
        let at = Transform2D::multiply(placed, node_local_transform(&*c, f.w, f.h));
        let (reach, top) = (ends.reach[kind], around.top + f.y);
        let has_area = self.wraps_content || f.w > 0. && f.h > 0.;
        let is_text = (*c).kind == Tag::Text;
        let spread = if ends.spreads[kind] { self.layout.spread_right((*c).layout_id) } else { f.w };
        let opens = if has_area {
            spread > f.w && !is_text
        } else {
            ((*c).computed.overflow_x, (*c).computed.overflow_y) == (0, 0)
        };
        let mut inside = false;
        if opens {
            let holds_fixed = (*c).computed.establishes_fixed_cb();
            let holds = (holds.0 || holds_fixed || (*c).computed.position != POSITION_STATIC, holds.1 || holds_fixed);
            inside = self.extend_page(&(*c).children, Around { at, top, kind, holds, down: around.down && !has_area }, ends);
        }
        // A box without an area counts only with what runs out of it.
        if !has_area && !inside {
            return false;
        }
        let w = if is_text { spread.max(f.w) } else { f.w };
        let (right, down) = (reach.0.min(at.tx + (at.a * w).max(0.) + (at.c * f.h).max(0.)), reach.1.min(top + f.h));
        let end = if !ends.alone[kind] {
            &mut ends.held
        } else if down > 0. && ends.right_edge.map_or(right > 0., |edge| placed.tx < edge) {
            &mut ends.alone_end
        } else {
            return inside;
        };
        end.0 = end.0.max(right);
        if around.down {
            end.1 = end.1.max(down);
        }
        true
    }

    /// Sets the boxes of the page, and on `resolved`, the root node's own style, what comes from them.
    pub(super) unsafe fn style_page(&mut self, resolved: &mut StyleComputed, w: f32, h: f32, root_font_size: f32) {
        let page = if self.css.is_empty() { None } else { self.css.page_css() };
        let from = (page.map(|(_, build)| build), resolved.inherited, (w, h), root_font_size, self.dpr, self.wraps_content);
        let has_page = page.is_some();
        // Every commit that styles a node styles the root as well. Its boxes are made again only from something else.
        if self.page_style.as_ref().is_none_or(|last| last.from != from) {
            let css = page.map(|(css, _)| css);
            let (styles, holds_sideways) = page_styles(css, resolved.inherited, (w, h), root_font_size, self.dpr, self.wraps_content);
            // The style of the root node can stay as it was.
            if self.layout.set_page(&styles, css.map_or([None; 3], |css| css.map(Some)), w, h) {
                self.layout_state.invalidate();
                (*self.root).dirty |= DIRTY_LAYOUT;
            }
            let looks = css.map_or([None, None, None], page_looks);
            self.sync_page_boxes(&looks);
            self.page_style = Some(PageStyle { from, styles, holds_sideways, looks });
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
            if self.css.root_direction() == 1 {
                resolved.inherited.direction = 1;
            }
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
