//! Vendored Taffy 0.16.0 layout engine integration for BakeNative.
//! Uses `tree.disable_rounding()` for exact logical coordinates plus all 13 local Blink parity patches.

mod anonymous_runs;
mod fieldset;
mod grid;
mod inline;
mod measure;
mod style_map;
pub(crate) mod vertical_align;

use std::collections::HashMap;

use bake_css::ComputedStyle as CssComputed;
use taffy::prelude::{
    AlignSelf, AvailableSpace, Dimension, Display, LengthPercentageAuto, Position, Size, Style,
    TaffyTree,
};

use anonymous_runs::BlockRuns;
use fieldset::Fieldset;
use inline::{
    css_declares_display, inline_block_justify_self, is_atomic_inline, is_inline_container,
    is_inline_grid, text_ends_with_preserved_newline,
};
use measure::{apply_leaf_baselines, apply_node_vertical_align, measure_leaf_node};
use style_map::{cell_content_style, justify_self_to_taffy, to_taffy_style};

use crate::node::Node;
use crate::sticky::{POSITION_ABSOLUTE, POSITION_FIXED};
use crate::style::{Frame, StyleComputed};
use crate::tags::{
    Tag, DISPLAY_BLOCK, DISPLAY_CONTENTS, DISPLAY_FLEX, DISPLAY_GRID, DISPLAY_INLINE,
    DISPLAY_INLINE_BLOCK, DISPLAY_INLINE_FLEX,
};

pub use inline::{inline_role, is_inline_text, line_inline_box, InlineRole};
pub(crate) use inline::{atomic_inline_label, flex_text_offset, is_inline_replaced};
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
        inline: InlineRole,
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
    /// The host draws HTML pickers in its scene instead of mounting a system picker.
    pub html_pickers: bool,
    pub(crate) runs: u64,
    tree: TaffyTree<*mut Node>,
    env: LayoutEnv,
    /// Every `<fieldset>` (by layout id) and how it is split (see [`Fieldset`]).
    fieldsets: HashMap<LayoutNodeId, Fieldset>,
    /// A fieldset's anonymous content box -> the fieldset.
    content_boxes: HashMap<LayoutNodeId, LayoutNodeId>,
    /// Every `<legend>`'s own style: the rendered legend's applied style is derived from it.
    legends: HashMap<LayoutNodeId, Style>,
    /// Every table cell (`<td>`, `<th>`) -> its anonymous content box, which holds the cell's
    /// children (see [`cell_content_style`]); `content_boxes` maps it back.
    cells: HashMap<LayoutNodeId, LayoutNodeId>,
    /// Block containers with active CSS 2.2 §9.2.1.1 anonymous inline-run wrappers (see
    /// [`anonymous_runs::BlockRuns`]).
    block_runs: HashMap<LayoutNodeId, BlockRuns>,
    /// Block containers queued for anonymous inline-run reconciliation in the next `prepare()`.
    dirty_run_containers: Vec<LayoutNodeId>,
    /// Collapsible whitespace children currently omitted from Taffy layout -> owning container id.
    omitted_children: HashMap<LayoutNodeId, LayoutNodeId>,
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
            html_pickers: false,
            runs: 0,
            fieldsets: HashMap::new(),
            content_boxes: HashMap::new(),
            legends: HashMap::new(),
            cells: HashMap::new(),
            block_runs: HashMap::new(),
            dirty_run_containers: Vec::new(),
            omitted_children: HashMap::new(),
        }
    }

    pub(crate) fn set_env(&mut self, env: LayoutEnv) {
        self.env = env;
    }

    fn kind(&self, id: LayoutNodeId) -> Option<Tag> {
        let ptr = *self.tree.get_node_context(id)?;
        // SAFETY: a layout node's context is its live document node (or null).
        (!ptr.is_null()).then(|| unsafe { (*ptr).kind })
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
        let html_pickers = self.html_pickers;
        let baseline_hook = |_node_id: taffy::NodeId,
                             node_ctx: Option<&*mut Node>,
                             style: &Style,
                             inputs: taffy::LayoutInput,
                             out: &mut taffy::LayoutOutput| {
            let node_ptr = node_ctx.copied().unwrap_or(std::ptr::null_mut());
            apply_node_vertical_align(node_ptr, inputs.parent_size.width, style, env, out);
        };
        self.runs = self.runs.saturating_add(1);
        let _ = self.tree.compute_layout_with_hooks(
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
                            html_pickers,
                            &mut measure,
                        )
                    },
                );
                // Text sits on its first line's baseline (with the host's font metrics): a flex or
                // paragraph row aligns its text runs by it, not by their bottom edges.
                apply_leaf_baselines(text_ptr, parent_w, style, env, &mut out);
                out
            },
            Some(&crate::table::hook),
            Some(&baseline_hook),
        );
    }

    /// The border-box width of the box's min-content or max-content contribution: its content
    /// laid out without its own width, min-width and max-width (`max-width: max-content`). It
    /// lays the subtree out under that constraint; the next `compute` lays it out again.
    pub fn intrinsic_width<F>(&mut self, id: LayoutNodeId, min: bool, measure: F) -> f32
    where
        F: FnMut(*mut Node, MeasureWidth) -> (f32, f32),
    {
        self.prepare();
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
        if let Some(parent) = self.fieldset_of(id) {
            let f = self.fieldsets.get_mut(&parent).expect("fieldset_of");
            f.children.retain(|&c| c != id);
            f.stale = true;
        }
        self.on_child_detached_from_runs(id);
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

    pub fn set_height_override(&mut self, id: LayoutNodeId, height: Option<f32>) {
        if let Ok(mut style) = self.tree.style(id).cloned() {
            let next = match height {
                Some(h) => Dimension::length(h),
                None => Dimension::auto(),
            };
            if style.size.height != next {
                style.size.height = next;
                let _ = self.tree.set_style(id, style);
            }
        }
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
        let id = self
            .tree
            .new_leaf_with_context(Style::default(), node_ptr)
            .expect("taffy new_leaf_with_context failed");
        // SAFETY: the document passes its live node.
        if !node_ptr.is_null() && unsafe { (*node_ptr).kind } == Tag::Fieldset {
            let content = self
                .tree
                .new_leaf_with_context(Style::default(), std::ptr::null_mut())
                .expect("taffy new_leaf for a fieldset's content box failed");
            self.content_boxes.insert(content, id);
            let f = Fieldset {
                content,
                style: Style::default(),
                children: Vec::new(),
                legend: None,
                stale: true,
            };
            self.fieldsets.insert(id, f);
        }
        // SAFETY: as above.
        if !node_ptr.is_null() && matches!(unsafe { (*node_ptr).kind }, Tag::Td | Tag::Th) {
            let content = self
                .tree
                .new_leaf_with_context(Style::default(), std::ptr::null_mut())
                .expect("taffy new_leaf for a table cell's content box failed");
            self.content_boxes.insert(content, id);
            self.cells.insert(id, content);
            let _ = self.tree.set_children(id, &[content]);
        }
        id
    }

    fn remove(&mut self, id: LayoutNodeId) {
        if let Some(parent) = self.fieldset_of(id) {
            let f = self.fieldsets.get_mut(&parent).expect("fieldset_of");
            f.children.retain(|&c| c != id);
            f.stale = true;
        }
        self.on_child_detached_from_runs(id);
        self.clear_block_runs(id);
        if let Some(f) = self.fieldsets.remove(&id) {
            self.clear_block_runs(f.content);
            self.content_boxes.remove(&f.content);
            let _ = self.tree.remove(f.content);
        }
        self.legends.remove(&id);
        if let Some(content) = self.cells.remove(&id) {
            self.clear_block_runs(content);
            self.content_boxes.remove(&content);
            let _ = self.tree.remove(content);
        }
        let _ = self.tree.remove(id);
    }

    fn set_style(
        &mut self,
        id: LayoutNodeId,
        style: &StyleComputed,
        css: Option<&CssComputed>,
        is_root: bool,
        is_top_layer: bool,
        inline: InlineRole,
        w: f32,
        h: f32,
    ) {
        let mut ts = to_taffy_style(style, css, is_root, is_top_layer, inline, w, h);
        // Reconcile CSS `justify-self` with synthetic inline shrink-to-fit alignment:
        // - Inside a grid container (walking past `display: contents` wrappers), items are
        //   blockified, so drop synthetic inline alignment and apply real CSS `justify-self`
        //   resolved against the grid container's writing direction.
        // - Outside a grid container, re-resolve physical `left`/`right` against the parent's
        //   writing direction, and keep synthetic inline shrink-to-fit alignment for in-flow
        //   inline-level boxes (including inline replaced `<img>`/`<svg>`), which ignore CSS
        //   `justify-self` per CSS Box Alignment 3 §6.1.1.
        if let Some(&node_ptr) = self.tree.get_node_context(id) {
            if !node_ptr.is_null() {
                // SAFETY: node_ptr and its ancestors are live while syncing styles.
                unsafe {
                    let mut layout_parent = (*node_ptr).parent;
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
                                    InlineRole::None,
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
                    if !layout_parent.is_null() && parent_display == DISPLAY_GRID {
                        ts.justify_self = justify_self_to_taffy(style.justify_self, parent_rtl);
                    } else {
                        if matches!(style.justify_self, 10 | 11) {
                            ts.justify_self =
                                justify_self_to_taffy(style.justify_self, parent_rtl);
                        }
                        if !is_top_layer
                            && !matches!(style.position, POSITION_ABSOLUTE | POSITION_FIXED)
                        {
                            let is_inline_level = inline == InlineRole::Text
                                || is_atomic_inline(&*node_ptr)
                                || (inline == InlineRole::Paragraph
                                    && style.display == DISPLAY_INLINE);
                            if is_inline_level {
                                // CSS 2.2 §16.2: an inline-level box's horizontal alignment inside
                                // its parent block container is governed by the *parent's*
                                // `text-align` and `direction`, never its own (e.g. `<button>`'s
                                // UA `text-align: center`).
                                let (align_style, align_css) = if !layout_parent.is_null() {
                                    (
                                        &(*layout_parent).computed,
                                        (*layout_parent).css_computed.as_deref(),
                                    )
                                } else {
                                    (style, css)
                                };
                                ts.justify_self =
                                    Some(inline_block_justify_self(align_style, align_css));
                            }
                        }
                        // Inside a real block container (not CSS flex/grid), inline-level children
                        // may sit inside synthetic flex rows (`InlineRole::Paragraph` or anonymous
                        // inline runs), so flex-item properties (`flex-grow`, `flex-basis`,
                        // `align-self`, and `flex-shrink` for atomic/nowrap items) must not apply.
                        let in_real_block = !layout_parent.is_null()
                            && (matches!(parent_display, DISPLAY_BLOCK | DISPLAY_INLINE_BLOCK)
                                || ((*layout_parent).kind == Tag::Text
                                    && parent_display == DISPLAY_FLEX
                                    && !css_declares_display(&*layout_parent)));
                        if in_real_block
                            && !is_top_layer
                            && !matches!(style.position, POSITION_ABSOLUTE | POSITION_FIXED)
                        {
                            ts.flex_grow = 0.0;
                            ts.flex_basis = Dimension::auto();
                            ts.align_self = None;
                            let is_atomic_or_nowrap = matches!(
                                style.display,
                                DISPLAY_INLINE_BLOCK | DISPLAY_INLINE_FLEX
                            ) || is_inline_replaced(&*node_ptr)
                                || is_inline_grid(&*node_ptr)
                                || (*node_ptr).control.is_some()
                                || (matches!(style.inherited.white_space, 1 | 2)
                                    && style.text_overflow == 0);
                            if is_atomic_or_nowrap {
                                ts.flex_shrink = 0.0;
                            }
                        }
                    }
                }
            }
        }
        // CSS `vertical-align` on children of an inline paragraph / mixed block container / nested
        // inline container:
        // - `top | bottom` maps to line-box cross-start / cross-end alignment (`align_self`).
        // - Shifted baseline alignments (`middle`, `sub`, `super`, `text-top`, `text-bottom`,
        //   `<length>`/`<percentage>`) and CSS 2.2 §10.8.1 `overflow != visible` `inline-block`
        //   baselines set `bake_unclamped_baseline` so Taffy's flex scroll-container clamp never
        //   truncates the shifted baseline.
        if let Some(&node_ptr) = self.tree.get_node_context(id) {
            if !node_ptr.is_null() {
                // SAFETY: node_ptr and its parent chain are live while syncing styles.
                let in_inline_parent = unsafe {
                    let mut p = (*node_ptr).parent;
                    while !p.is_null() && (*p).computed.display == DISPLAY_CONTENTS {
                        p = (*p).parent;
                    }
                    !p.is_null()
                        && (matches!((*p).computed.display, DISPLAY_BLOCK | DISPLAY_INLINE_BLOCK)
                            || is_inline_container(p)
                            || ((*p).kind == Tag::Text
                                && (*p).computed.display == DISPLAY_FLEX
                                && !css_declares_display(&*p)))
                };
                if in_inline_parent {
                    if inline == InlineRole::Text && unsafe { text_ends_with_preserved_newline(&*node_ptr) } {
                        ts.flex_break_after = true;
                    }
                    let va = css.map_or(bake_css::CssVerticalAlign::Baseline, |c| c.vertical_align);
                    if ts.align_self.is_none() {
                        match va {
                            bake_css::CssVerticalAlign::Top => {
                                ts.align_self = Some(AlignSelf::FLEX_START)
                            }
                            bake_css::CssVerticalAlign::Bottom => {
                                ts.align_self = Some(AlignSelf::FLEX_END)
                            }
                            _ => {}
                        }
                    }
                    let has_shifted_va = !matches!(
                        va,
                        bake_css::CssVerticalAlign::Baseline
                            | bake_css::CssVerticalAlign::Top
                            | bake_css::CssVerticalAlign::Bottom
                    );
                    let clipped_iblk_or_replaced = (style.display == DISPLAY_INLINE_BLOCK
                        || unsafe { is_inline_replaced(&*node_ptr) })
                        && (style.overflow_x != 0 || style.overflow_y != 0);
                    if has_shifted_va || clipped_iblk_or_replaced {
                        ts.bake_unclamped_baseline = true;
                    }
                } else {
                    // Inside a real flex or grid container, `<br>` is blockified into a regular
                    // flex/grid item rather than forcing a line break (matching Chromium).
                    ts.flex_break_after = false;
                }
            }
        }
        if let Some(&content) = self.cells.get(&id) {
            let _ = self.tree.set_style(content, cell_content_style(&ts));
            if ts.display == Display::Block || self.block_runs.contains_key(&content) {
                self.mark_runs_stale(content);
            }
        }
        // A table resolves its own width (a block parent does not stretch it) and is laid out by
        // the table algorithm through the inline hook.
        if self.kind(id) == Some(Tag::Table) {
            ts.item_is_table = true;
            ts.bake_inline = true;
        }
        // The table hook places its row groups, rows and cells without caching them: dirtying
        // passes through them to the table (vendored taffy patch 15).
        if matches!(
            self.kind(id),
            Some(Tag::Thead | Tag::Tbody | Tag::Tfoot | Tag::Tr | Tag::Td | Tag::Th)
        ) {
            ts.bake_hook_part = true;
        }
        if let Some(f) = self.fieldsets.get_mut(&id) {
            f.style = ts;
            f.stale = true;
            return;
        }
        if self.kind(id) == Some(Tag::Legend) {
            self.legends.insert(id, ts.clone());
            if let Some(parent) = self.fieldset_of(id) {
                self.fieldsets.get_mut(&parent).expect("fieldset_of").stale = true;
            }
        }
        let is_block = ts.display == Display::Block;
        let _ = self.tree.set_style(id, ts);
        if is_block || self.block_runs.contains_key(&id) {
            self.mark_runs_stale(id);
        }
    }

    fn set_children(&mut self, id: LayoutNodeId, children: &[LayoutNodeId]) {
        if let Some(f) = self.fieldsets.get_mut(&id) {
            f.children = children.to_vec();
            f.stale = true;
            return;
        }
        let target = self.cells.get(&id).copied().unwrap_or(id);
        if let Some(br) = self.block_runs.get_mut(&target) {
            // Defer anonymous-run teardown until the next `prepare()` (mirroring `Fieldset`) so
            // post-layout `set_children` calls (such as re-attaching a modal overlay before
            // `apply_tree()`) preserve `content_boxes` offsets for `TaffyLayout::frame()`.
            br.children = children.to_vec();
            self.mark_runs_stale(target);
            return;
        }
        let _ = self.tree.set_children(target, children);
        self.mark_runs_stale(target);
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
        self.prepare();
        self.compute_in(root, avail, measure);
    }

    /// The box's frame in its document parent's border box (walking past any anonymous content
    /// boxes such as fieldsets, table cells, or mixed-block inline runs).
    fn frame(&self, id: LayoutNodeId) -> Frame {
        if self.omitted_children.contains_key(&id) {
            return Frame::default();
        }
        match self.tree.layout(id) {
            Ok(l) => {
                let mut dx = 0.0f32;
                let mut dy = 0.0f32;
                let mut cur = self.tree.parent(id);
                while let Some(p) = cur {
                    if !self.content_boxes.contains_key(&p) {
                        break;
                    }
                    if let Ok(c) = self.tree.layout(p) {
                        dx += c.location.x;
                        dy += c.location.y;
                    }
                    cur = self.tree.parent(p);
                }
                Frame {
                    x: l.location.x + dx,
                    y: l.location.y + dy,
                    w: l.size.width,
                    h: l.size.height,
                }
            }
            Err(_) => Frame::default(),
        }
    }
}
