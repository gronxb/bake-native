//! Vendored Taffy 0.16.0 layout engine integration for BakeNative.
//! Uses `tree.disable_rounding()` for exact logical coordinates plus all 13 local Blink parity patches.

mod flex_text;
mod grid;
mod measure;
mod style_map;

use bake_css::ComputedStyle as CssComputed;
use taffy::prelude::{
    AvailableSpace, Dimension, Display, LengthPercentageAuto, Position, Size, Style,
    TaffyTree,
};

pub(crate) use flex_text::flex_text_offset;
use measure::{apply_leaf_baselines, measure_leaf_node};
use style_map::{justify_self_to_taffy, to_taffy_style};

use crate::node::Node;
use crate::style::{Frame, StyleComputed};
use crate::tags::{
    DISPLAY_BLOCK, DISPLAY_CONTENTS, DISPLAY_FLEX, DISPLAY_GRID, DISPLAY_INLINE,
    DISPLAY_INLINE_BLOCK, DISPLAY_INLINE_FLEX,
};

pub(crate) use measure::LayoutEnv;
pub use measure::MeasureWidth;

pub type LayoutNodeId = taffy::NodeId;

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

pub struct TaffyLayout {
    pub(crate) runs: u64,
    tree: TaffyTree<*mut Node>,
    env: LayoutEnv,
}

impl Default for TaffyLayout {
    fn default() -> Self {
        Self::new()
    }
}

impl TaffyLayout {
    pub fn new() -> Self {
        let mut tree = TaffyTree::new();
        // Keep exact logical coordinates so platform hosts snap to physical pixels
        // (prevents 0.5dp hairlines from rounding out of bounds).
        tree.disable_rounding();
        Self {
            tree,
            env: LayoutEnv::default(),
            runs: 0,
        }
    }

    pub(crate) fn set_env(&mut self, env: LayoutEnv) {
        self.env = env;
    }

    pub fn content_height(&self, id: LayoutNodeId) -> f32 {
        self.tree
            .layout(id)
            .map(|l| l.scrollable_overflow_rect.bottom().max(0.0))
            .unwrap_or(0.0)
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
                ((cw + rx, ch + ry), (rx, ry))
            })
            .unwrap_or(((0.0, 0.0), (0.0, 0.0)))
    }

    /// Leftward overflow extent for a right-to-left container or document root (`direction: rtl`),
    /// in CSS px. Taffy always populates `scrollable_overflow_rect.left()` (even on `overflow: visible`
    /// roots where `is_reversed().x` is false), so callers gate this on `direction == 1`.
    pub fn rtl_left_overflow(&self, id: LayoutNodeId) -> f32 {
        self.tree
            .layout(id)
            .map(|l| (-l.scrollable_overflow_rect.left()).max(0.0))
            .unwrap_or(0.0)
    }

    pub fn scrollable_size(&self, id: LayoutNodeId) -> (f32, f32) {
        self.tree
            .layout(id)
            .map(|l| {
                let left_overflow = if l.scrollable_overflow_rect.is_reversed().x {
                    (-l.scrollable_overflow_rect.left()).max(0.0)
                } else {
                    0.0
                };
                (
                    l.scrollable_overflow_rect.right().max(l.size.width).max(0.0) + left_overflow,
                    l.scrollable_overflow_rect.bottom().max(l.size.height).max(0.0),
                )
            })
            .unwrap_or((0.0, 0.0))
    }

    fn compute_in<F>(&mut self, root: LayoutNodeId, avail: Size<AvailableSpace>, mut measure: F)
    where
        F: FnMut(*mut Node, MeasureWidth) -> (f32, f32),
    {
        let env = self.env;
        self.runs = self.runs.saturating_add(1);
        let _ = self.tree.compute_layout_with_measure(
            root,
            avail,
            |inputs, _node_id, node_ctx, style| {
                let text_ptr = node_ctx.as_ref().map_or(std::ptr::null_mut(), |p| **p);
                let parent_w = inputs.parent_size.width;
                let mut out = taffy::compute_leaf_layout(
                    inputs,
                    style,
                    taffy::resolve_length_percentage_calc,
                    |known_dims, avail_space| {
                        measure_leaf_node(
                            node_ctx,
                            style,
                            known_dims,
                            avail_space,
                            env,
                            &mut measure,
                        )
                    },
                );
                // Export host font baselines to flex and grid alignment.
                apply_leaf_baselines(text_ptr, parent_w, style, env, &mut out);
                out
            },
        );
    }

    /// The border-box width of the box's min-content or max-content contribution: its content
    /// laid out without its own width, min-width and max-width (`max-width: max-content`). It
    /// lays the subtree out under that constraint; the next `compute` lays it out again.
    pub fn intrinsic_width<F>(&mut self, id: LayoutNodeId, min: bool, measure: F) -> f32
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
        let w = self.tree.layout(id).map_or(0.0, |l| l.size.width);
        let _ = self.tree.set_style(id, own);
        w
    }

    pub fn detach_from_parent(&mut self, id: LayoutNodeId) {
        if let Some(parent) = self.tree.parent(id) {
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
                width: Dimension::length(w),
                height: Dimension::length(h),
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
}

impl LayoutEngine for TaffyLayout {
    fn create(&mut self, node_ptr: *mut Node) -> LayoutNodeId {
        self.tree
            .new_leaf_with_context(Style::default(), node_ptr)
            .expect("taffy new_leaf_with_context failed")
    }

    fn remove(&mut self, id: LayoutNodeId) {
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
        let mut ts = to_taffy_style(style, css, is_root, is_top_layer, w, h);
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
                    // Nested Text runs share a baseline. Explicit flex and grid containers
                    // keep their author-specified layout, including the View UA defaults.
                    if node.kind == crate::tags::Tag::Text
                        && !node.children.is_empty()
                        && matches!(style.display, DISPLAY_BLOCK | DISPLAY_INLINE | DISPLAY_FLEX)
                        && node.style.get(crate::style_keys::StyleKey::Display).is_none()
                        && (style.display != DISPLAY_FLEX
                            || !css.is_some_and(|c| c.declared.contains_key("display")))
                        && node.children.iter().all(|&child| (*child).kind.is_text_host())
                    {
                        ts.display = Display::Flex;
                        ts.flex_direction = taffy::FlexDirection::Row;
                        ts.align_items = taffy::AlignItems::BASELINE;
                        if !matches!(style.inherited.white_space, 1 | 2) {
                            ts.flex_wrap = taffy::FlexWrap::Wrap;
                        }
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
                                    (*layout_parent).is_root,
                                    false,
                                    w,
                                    h,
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
        let _ = self.tree.set_style(id, ts);
    }

    fn set_children(&mut self, id: LayoutNodeId, children: &[LayoutNodeId]) {
        let _ = self.tree.set_children(id, children);
    }

    fn mark_dirty(&mut self, id: LayoutNodeId) {
        let _ = self.tree.mark_dirty(id);
    }

    fn compute<F>(&mut self, root: LayoutNodeId, w: f32, h: f32, measure: F)
    where
        F: FnMut(*mut Node, MeasureWidth) -> (f32, f32),
    {
        let avail = Size {
            width: AvailableSpace::Definite(w),
            height: AvailableSpace::Definite(h),
        };
        self.compute_in(root, avail, measure);
    }

    fn frame(&self, id: LayoutNodeId) -> Frame {
        match self.tree.layout(id) {
            Ok(l) => Frame {
                x: l.location.x,
                y: l.location.y,
                w: l.size.width,
                h: l.size.height,
            },
            Err(_) => Frame::default(),
        }
    }
}
