//! Vendored Taffy layout engine integration for BakeNative.
//! Uses `tree.disable_rounding()` for exact coordinates, in device pixels, plus all local Blink parity patches.

mod device_grid;
mod fixed_box;
mod flex_text;
mod grid;
mod grid_widths;
mod measure;
mod page_root;
mod style_map;

use bake_css::ComputedStyle as CssComputed;
use taffy::TraversePartialTree as _;
use taffy::prelude::{
    AvailableSpace, Dimension, Display, LengthPercentageAuto, Position, Size, Style,
    TaffyTree,
};

pub(crate) use device_grid::DeviceGrid;
pub(crate) use fixed_box::{Room, Shrunk};
pub(crate) use flex_text::flex_text_offset;
use measure::{apply_leaf_baselines, measure_leaf_node};
pub(crate) use style_map::is_min_content_wide;
use style_map::{justify_self_to_taffy, set_math_grid, to_taffy_style};

use crate::node::Node;
use crate::style::{Frame, StyleComputed};
use crate::tags::{
    DISPLAY_BLOCK, DISPLAY_CONTENTS, DISPLAY_FLEX, DISPLAY_GRID, DISPLAY_INLINE,
    DISPLAY_INLINE_BLOCK, DISPLAY_INLINE_FLEX,
};

pub(crate) use measure::LayoutEnv;
pub(crate) use page_root::{PageStyles, PlacedFrom, holder as page_holder};
pub use measure::{MeasureWidth, HEADER_HEIGHT, LARGE_HEADER_HEIGHT};

pub type LayoutNodeId = taffy::NodeId;

// The only two conversions between a layout ID and `NodeId`. Both keep all 64 bits.
pub fn host_node_id(id: LayoutNodeId) -> bake_host::NodeId {
    bake_host::NodeId::from_bits(u64::from(id))
}

pub fn layout_node_id(id: bake_host::NodeId) -> LayoutNodeId {
    LayoutNodeId::from(id.bits())
}

pub trait LayoutEngine {
    fn create(&mut self, node_ptr: *mut Node) -> LayoutNodeId;
    fn remove(&mut self, id: LayoutNodeId);
    fn set_style(
        &mut self,
        id: LayoutNodeId,
        style: &StyleComputed,
        css: Option<&CssComputed>,
        is_root: bool,
        is_top_layer: bool,
        w: f32,
        h: f32,
    );
    fn set_children(&mut self, id: LayoutNodeId, children: &[LayoutNodeId]);
    fn mark_dirty(&mut self, id: LayoutNodeId);
    fn compute<F>(&mut self, root: LayoutNodeId, w: f32, h: f32, measure: F)
    where
        F: FnMut(*mut Node, MeasureWidth) -> (f32, f32);
    fn frame(&self, id: LayoutNodeId) -> Frame;
}

/// Taffy's tree. It holds device pixels ([`device_grid`]); everything this type takes and gives is in CSS
/// pixels.
pub struct TaffyLayout {
    pub(crate) runs: u64,
    #[cfg(test)]
    pub(crate) child_writes: u32,
    tree: TaffyTree<*mut Node>,
    pub(crate) rooms: fixed_box::Rooms,
    widths: grid_widths::KnownWidths,
    env: LayoutEnv,
    grid: DeviceGrid,
    page: Option<page_root::PageBoxes>,
}

impl Default for TaffyLayout {
    fn default() -> Self {
        Self::new()
    }
}

impl TaffyLayout {
    /// The box may be laid out in another way, and what is in it is as wide as before.
    pub(crate) fn lay_out_again(&mut self, id: LayoutNodeId) {
        self.rooms.forget();
        let _ = self.tree.mark_dirty(id);
    }

    pub fn new() -> Self {
        let mut tree = TaffyTree::new();
        // Keep exact coordinates so platform hosts snap to physical pixels
        // (prevents 0.5dp hairlines from rounding out of bounds).
        tree.disable_rounding();
        Self {
            tree,
            rooms: Default::default(),
            widths: Default::default(),
            env: LayoutEnv::default(),
            grid: DeviceGrid::ONE,
            page: None,
            runs: 0,
            #[cfg(test)]
            child_writes: 0,
        }
    }

    pub(crate) fn set_env(&mut self, env: LayoutEnv) {
        self.env = env;
    }

    /// The device pixels per CSS pixel of the styles that follow. Styles set at another scale are stale
    /// after a change: the device pixel of the old scale in CSS pixels, if there can be any.
    pub(crate) fn set_scale(&mut self, scale: f32) -> Option<f32> {
        let grid = DeviceGrid::new(scale);
        let old = std::mem::replace(&mut self.grid, grid);
        (old != grid && self.runs > 0).then(|| old.css(1.0))
    }

    pub(crate) fn grid(&self) -> DeviceGrid {
        self.grid
    }

    /// The frame of a box, and its offset in device pixels, both from its containing block.
    pub(crate) fn placed(&self, id: LayoutNodeId) -> (Frame, (f64, f64)) {
        let Ok(l) = self.tree.layout(id) else { return Default::default() };
        let css = |v| self.grid.css(v);
        let frame = Frame {
            x: css(l.location.x),
            y: css(l.location.y),
            w: css(l.size.width),
            h: css(l.size.height),
        };
        (frame, (l.location.x.into(), l.location.y.into()))
    }

    /// The node of a box, by the layout tree's generational key. Synthetic boxes have none, and neither do the
    /// boxes of the page. A host asks [`DocCore::painted_node`](crate::doc::DocCore::painted_node).
    pub(crate) fn node_context(&self, id: LayoutNodeId) -> Option<*mut Node> {
        self.tree.get_node_context(id).copied().filter(|ptr| !ptr.is_null())
    }

    /// The box's `scrollWidth` / `scrollHeight` (its client size plus the reachable scroll range,
    /// CSSOM View) and the reachable scroll range itself (the largest `scrollLeft` / `scrollTop`).
    pub fn scroll_metrics(&self, id: LayoutNodeId) -> ((f32, f32), (f32, f32)) {
        self.tree
            .layout(id)
            .map(|l| {
                let cw =
                    (l.size.width - l.border.left - l.border.right - l.scrollbar_size.width).max(0.0);
                let ch = (l.size.height
                    - l.border.top
                    - l.border.bottom
                    - l.scrollbar_size.height)
                    .max(0.0);
                let (rx, ry) = (l.scroll_width(), l.scroll_height());
                let css = |v| self.grid.css(v);
                ((css(cw + rx), css(ch + ry)), (css(rx), css(ry)))
            })
            .unwrap_or(((0.0, 0.0), (0.0, 0.0)))
    }

    /// Whether a box is scrolled from its right end, and from its lower end. Never true for a box with `overflow: visible`.
    pub(crate) fn starts_at_end(&self, id: LayoutNodeId) -> (bool, bool) {
        self.tree.layout(id).map_or((false, false), |l| {
            let reversed = l.scrollable_overflow_rect.is_reversed();
            (reversed.x, reversed.y)
        })
    }

    /// How far the content of a box reaches past its left and its upper edge, in device pixels. That is overflow to scroll
    /// to only in a box that is scrolled from the other end.
    pub(crate) fn overflow_before(&self, id: LayoutNodeId) -> (f64, f64) {
        self.tree.layout(id).map_or((0., 0.), |l| {
            let overflow = &l.scrollable_overflow_rect;
            ((-overflow.left()).max(0.).into(), (-overflow.top()).max(0.).into())
        })
    }

    pub fn scrollable_size(&self, id: LayoutNodeId) -> (f32, f32) {
        self.tree
            .layout(id)
            .map(|l| {
                let overflow = &l.scrollable_overflow_rect;
                let reversed = overflow.is_reversed();
                let left = if reversed.x { (-overflow.left()).max(0.) } else { 0. };
                let above = if reversed.y { (-overflow.top()).max(0.) } else { 0. };
                (
                    self.grid.css(overflow.right().max(l.size.width).max(0.) + left),
                    self.grid.css(overflow.bottom().max(l.size.height).max(0.) + above),
                )
            })
            .unwrap_or((0.0, 0.0))
    }

    fn compute_in<F>(&mut self, root: LayoutNodeId, avail: Size<AvailableSpace>, mut measure: F)
    where
        F: FnMut(*mut Node, MeasureWidth) -> (f32, f32),
    {
        self.runs = self.runs.saturating_add(1);
        self.rooms.forget();
        compute_tree(&mut self.tree, &self.env, self.grid, root, avail, Leaves::Page(&mut measure));
    }

    /// The width of the box's min-content or max-content contribution, of its border box or of its
    /// content box: its content laid out without its own width, min-width and max-width
    /// (`max-width: max-content`). It lays the subtree out under that constraint; the next `compute`
    /// lays it out again.
    pub fn intrinsic_width<F>(&mut self, id: LayoutNodeId, min: bool, content_box: bool, measure: F) -> f32
    where
        F: FnMut(*mut Node, MeasureWidth) -> (f32, f32),
    {
        let Ok(own) = self.tree.style(id).cloned() else { return 0.0 };
        let mut probe = own.clone();
        probe.size.width = Dimension::auto();
        probe.min_size.width = LengthPercentageAuto::auto();
        probe.max_size.width = LengthPercentageAuto::auto();
        let _ = self.tree.set_style(id, probe);
        let space = if min { AvailableSpace::MinContent } else { AvailableSpace::MaxContent };
        self.compute_in(id, Size { width: space, height: AvailableSpace::MaxContent }, measure);
        let w = if content_box {
            self.content_size(id).0
        } else {
            self.tree.layout(id).map_or(0.0, |l| self.grid.css(l.size.width))
        };
        let _ = self.tree.set_style(id, own);
        w
    }

    pub fn detach_from_parent(&mut self, id: LayoutNodeId) {
        self.rooms.forget();
        if let Some(parent) = self.tree.parent(id) {
            self.forget_widths_around(parent, false);
            let _ = self.tree.remove_child(parent, id);
        }
    }

    /// Compute layout for a detached top-layer overlay subtree against a custom viewport `(w, h)`
    /// (e.g. full window bounds for a modal dialog) without reflowing the page tree.
    pub fn compute_overlay<F>(&mut self, overlay_id: LayoutNodeId, w: f32, h: f32, measure: F)
    where
        F: FnMut(*mut Node, MeasureWidth) -> (f32, f32),
    {
        let wrapper_style = Style {
            display: Display::Block,
            position: Position::Relative,
            size: Size {
                width: Dimension::length(self.grid.cut(w)),
                height: Dimension::length(self.grid.cut(h)),
            },
            ..Style::default()
        };
        let wrapper = self
            .tree
            .new_leaf_with_context(wrapper_style, std::ptr::null_mut())
            .expect("taffy new_leaf_with_context for modal overlay wrapper failed");
        let _ = self.tree.set_children(wrapper, &[overlay_id]);
        let _ = self.tree.mark_dirty(overlay_id);
        self.compute(wrapper, w, h, measure);
        let _ = self.tree.set_children(wrapper, &[]);
        let _ = self.tree.remove(wrapper);
    }

    pub fn content_insets(&self, id: LayoutNodeId) -> [f32; 4] {
        self.device_insets(id).map(|v| self.grid.css(v))
    }

    fn device_insets(&self, id: LayoutNodeId) -> [f32; 4] {
        match self.tree.layout(id) {
            Ok(l) => [
                l.padding.top + l.border.top,
                l.padding.right + l.border.right,
                l.padding.bottom + l.border.bottom,
                l.padding.left + l.border.left,
            ],
            Err(_) => [0.0; 4],
        }
    }

    /// The content box. Subtracting the insets from the frame in CSS pixels can miss it by one step of
    /// `f32`, which is enough to break a line.
    pub fn content_size(&self, id: LayoutNodeId) -> (f32, f32) {
        let [top, right, bottom, left] = self.device_insets(id);
        self.tree.layout(id).map_or((0.0, 0.0), |l| {
            let css = |v: f32| self.grid.css(v.max(0.0));
            (css(l.size.width - left - right), css(l.size.height - top - bottom))
        })
    }

    /// The border box around measured content, with the bits that the next layout gives it.
    pub fn border_box(&self, id: LayoutNodeId, (w, h): (f32, f32)) -> (f32, f32) {
        let [top, right, bottom, left] = self.device_insets(id);
        let (w, h) = (self.grid.measured(w), self.grid.measured(h));
        (self.grid.css(w + (left + right)), self.grid.css(h + (top + bottom)))
    }
}

/// What the boxes without children hold.
enum Leaves<'a> {
    /// The nodes of the page, measured.
    Page(&'a mut dyn FnMut(*mut Node, MeasureWidth) -> (f32, f32)),
    /// The narrowest and the widest content of each, in device pixels. The context of a box is its place in the list.
    Widths(&'a [(f32, f32)]),
}

/// The only call of Taffy's layout. It is not generic, so the program holds the layout once.
fn compute_tree(tree: &mut TaffyTree<*mut Node>, env: &LayoutEnv, grid: DeviceGrid, root: LayoutNodeId, avail: Size<AvailableSpace>, mut leaves: Leaves<'_>) {
    set_math_grid(grid);
    let _ = tree.compute_layout_with_measure(root, avail, |inputs, _node_id, node_ctx, style| {
        let text_ptr = node_ctx.as_ref().map_or(std::ptr::null_mut(), |p| **p);
        let parent_w = inputs.parent_size.width;
        let mut out = taffy::compute_leaf_layout(inputs, style, taffy::resolve_length_percentage_calc, |known_dims, avail_space| match &mut leaves {
            Leaves::Page(measure) => measure_leaf_node(node_ctx, style, known_dims, avail_space, env, grid, measure),
            Leaves::Widths(widths) => grid_widths::leaf_size(widths.get(text_ptr.addr()), known_dims, avail_space),
        });
        // Export host font baselines to flex and grid alignment.
        if matches!(leaves, Leaves::Page(_)) {
            apply_leaf_baselines(text_ptr, parent_w, style, env, grid, &mut out);
        }
        out
    });
}

impl LayoutEngine for TaffyLayout {
    fn create(&mut self, node_ptr: *mut Node) -> LayoutNodeId {
        self.tree
            .new_leaf_with_context(Style::default(), node_ptr)
            .expect("taffy new_leaf_with_context failed")
    }

    fn remove(&mut self, id: LayoutNodeId) {
        self.rooms.forget();
        self.remove_page(id);
        if let Some(parent) = self.tree.parent(id) {
            self.forget_widths_around(parent, false);
        }
        self.widths.remove(id);
        let _ = self.tree.remove(id);
    }

    fn set_style(
        &mut self,
        id: LayoutNodeId,
        style: &StyleComputed,
        css: Option<&CssComputed>,
        is_root: bool,
        is_top_layer: bool,
        w: f32,
        h: f32,
    ) {
        let mut ts = to_taffy_style(style, css, is_root, is_top_layer, w, h, self.grid);
        // Resolve physical alignment against the effective layout parent.
        if let Some(&node_ptr) = self.tree.get_node_context(id) {
            if !node_ptr.is_null() {
                // SAFETY: node_ptr and its ancestors are live while syncing styles.
                unsafe {
                    let node = &*node_ptr;
                    // A collapsible whitespace run generates no flex/grid item (including
                    // gaps). Keeping its id attached lets text edits restore the same box.
                    if crate::doc::is_text_run(node)
                        && !node.parent.is_null()
                        && matches!((*node.parent).computed.display, DISPLAY_FLEX | DISPLAY_INLINE_FLEX | DISPLAY_GRID)
                        && crate::doc::flex_trimmed_text(node, node.text.as_deref().unwrap_or("")).is_empty()
                    {
                        ts.display = Display::None;
                    }
                    if style.display == DISPLAY_INLINE && node.kind.is_text_host()
                        && style.text_overflow == 1 && style.inherited.white_space == 1
                    {
                        ts.max_size.width = LengthPercentageAuto::percent(1.0);
                        ts.min_size.width = LengthPercentageAuto::length(0.0);
                    }
                    let mut layout_parent = node.parent;
                    while !layout_parent.is_null()
                        && (*layout_parent).computed.display == DISPLAY_CONTENTS
                    {
                        layout_parent = (*layout_parent).parent;
                    }
                    let parent_rtl = !layout_parent.is_null()
                        && (*layout_parent).computed.inherited.direction == 1;
                    let parent_display = if !layout_parent.is_null() {
                        (*layout_parent).computed.display
                    } else {
                        DISPLAY_BLOCK
                    };
                    // Taffy has no `Display::Contents`: mirror the effective layout parent's
                    // formatting model so children inside `display: contents` honor `justify_self`
                    // under block parents and flex row/wrap/gap under flex parents.
                    if style.display == DISPLAY_CONTENTS && !layout_parent.is_null() {
                        match parent_display {
                            DISPLAY_BLOCK | DISPLAY_INLINE_BLOCK => {
                                ts.display = Display::Block;
                            }
                            DISPLAY_FLEX | DISPLAY_INLINE_FLEX => {
                                let parent_ts = to_taffy_style(
                                    &(*layout_parent).computed,
                                    (*layout_parent).css_computed.as_deref(),
                                    false,
                                    false,
                                    w,
                                    h,
                                    self.grid,
                                );
                                ts.display = Display::Flex;
                                ts.flex_direction = parent_ts.flex_direction;
                                ts.flex_wrap = parent_ts.flex_wrap;
                                ts.align_items = parent_ts.align_items;
                                ts.align_content = parent_ts.align_content;
                                ts.justify_content = parent_ts.justify_content;
                                ts.gap = parent_ts.gap;
                            }
                            _ => {}
                        }
                    }
                    if matches!(parent_display, DISPLAY_BLOCK | DISPLAY_INLINE_BLOCK)
                        && matches!(style.display, DISPLAY_INLINE_BLOCK | DISPLAY_INLINE_FLEX)
                        && ts.position != Position::Absolute
                    {
                        // CSS Box Alignment: justify-self does not apply to inline-level boxes.
                        ts.justify_self = None;
                    } else if parent_display == DISPLAY_GRID || matches!(style.justify_self, 10 | 11) {
                        ts.justify_self = justify_self_to_taffy(style.justify_self, parent_rtl);
                    }
                }
            }
        }
        self.rooms.forget();
        if self.knows_widths() && self.tree.style(id).is_ok_and(|old| *old != ts) {
            self.forget_widths_around(id, true);
        }
        let _ = self.tree.set_style(id, ts);
    }

    fn set_children(&mut self, id: LayoutNodeId, children: &[LayoutNodeId]) {
        #[cfg(test)]
        {
            self.child_writes += 1;
        }
        self.rooms.forget();
        let holder = self.child_box(id);
        if self.knows_widths() && !(self.tree.child_count(holder) == children.len() && self.tree.child_ids(holder).eq(children.iter().copied())) {
            self.forget_widths_around(holder, false);
        }
        let _ = self.tree.set_children(holder, children);
    }

    fn mark_dirty(&mut self, id: LayoutNodeId) {
        self.forget_widths_around(id, false);
        self.lay_out_again(id);
    }

    fn compute<F>(&mut self, root: LayoutNodeId, w: f32, h: f32, measure: F)
    where
        F: FnMut(*mut Node, MeasureWidth) -> (f32, f32),
    {
        let avail = Size {
            width: AvailableSpace::Definite(self.grid.cut(w)),
            height: AvailableSpace::Definite(self.grid.cut(h)),
        };
        self.compute_in(root, avail, measure);
    }

    fn frame(&self, id: LayoutNodeId) -> Frame {
        self.placed(id).0
    }
}
