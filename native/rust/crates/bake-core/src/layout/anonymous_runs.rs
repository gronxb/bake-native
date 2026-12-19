//! CSS 2.2 §9.2.1.1 anonymous block boxes for inline runs inside mixed block containers.
//!
//! When a block container (`Display::Block`) mixes in-flow block-level and inline-level children
//! (or is the document root with consecutive inline-level children), each maximal run of `>= 2`
//! in-flow inline-level children is wrapped in an anonymous Taffy flex-row box (`node_ctx == null`)
//! registered in `TaffyLayout::content_boxes`.
//!
//! Real DOM links and 1:1 native host views are never modified (Zero View Flattening):
//! [`TaffyLayout::frame`] walks `content_boxes` and adds the anonymous box's offset back so every
//! child frame stays in its DOM parent's border-box coordinates.

use bake_css::ComputedStyle as CssComputed;
use taffy::prelude::{
    AlignContent, AlignItems, Display, FlexDirection, FlexWrap, Position, Size, Style,
};
use taffy::Direction;

use super::inline::{
    is_block_container_for_inline, is_inline_level_child, paragraph_justify_content,
};
use super::{LayoutNodeId, TaffyLayout};
use crate::sticky::{POSITION_ABSOLUTE, POSITION_FIXED};
use crate::style::StyleComputed;
use crate::tags::{Tag, DISPLAY_NONE};

/// Flow classification of one child inside a `Display::Block` container.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum ChildFlowKind {
    /// Out-of-flow (`position: absolute | fixed | viewport`), `display: none`, or marker.
    /// Does not split an inline run and stays a direct Taffy child of the block container.
    OutOfFlowOrNone,
    /// In-flow block-level box. Breaks any active inline run.
    Block,
    /// In-flow inline-level box (text run, inline span, `inline-block`, `inline-flex`,
    /// `inline-grid`, inline replaced media, inline button/control).
    Inline,
    /// In-flow `#text` run containing only collapsible ASCII whitespace under a collapsing
    /// `white-space` mode (`normal`, `nowrap`, `pre-line`). Preserved between inline siblings,
    /// trimmed at run boundaries, and never creates a standalone line box between blocks
    /// (CSS 2.2 §9.2.2.1).
    InlineCollapsibleWs,
}

/// Output segment of [`partition_mixed_runs`].
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) enum RunSegment<Id> {
    Direct(Id),
    InlineRun(Vec<Id>),
}

/// Output of [`partition_mixed_runs`]: the replacement child segments plus any collapsible
/// whitespace children omitted from Taffy's layout tree.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct PartitionResult<Id> {
    pub(super) segments: Vec<RunSegment<Id>>,
    pub(super) omitted: Vec<Id>,
}

/// Pure CSS 2.2 §9.2.1.1 run partitioner.
///
/// Returns `Some(PartitionResult)` if at least one consecutive inline run contains `>= 2`
/// non-whitespace inline items (requiring an anonymous inline-run box) or if collapsible
/// whitespace at block boundaries was omitted; returns `None` when the flat child list needs
/// no anonymous wrapper boxes or omissions.
pub(super) fn partition_mixed_runs<Id: Copy>(
    items: &[(Id, ChildFlowKind)],
) -> Option<PartitionResult<Id>> {
    let mut segments: Vec<RunSegment<Id>> = Vec::with_capacity(items.len());
    let mut omitted: Vec<Id> = Vec::new();
    let mut run: Vec<(Id, bool)> = Vec::new(); // (id, is_collapsible_ws)
    let mut deferred_oof: Vec<Id> = Vec::new();
    let mut any_wrapped = false;

    let flush_run = |run: &mut Vec<(Id, bool)>,
                     deferred_oof: &mut Vec<Id>,
                     segments: &mut Vec<RunSegment<Id>>,
                     omitted: &mut Vec<Id>,
                     any_wrapped: &mut bool| {
        if !run.is_empty() {
            // Trim leading and trailing collapsible whitespace at anonymous-block boundaries
            // (CSS Text 3 §4.1.2 / CSS 2.2 §9.2.2.1).
            let start = run.iter().position(|&(_, ws)| !ws);
            let end = run.iter().rposition(|&(_, ws)| !ws);
            if let (Some(s), Some(e)) = (start, end) {
                for &(id, _) in &run[..s] {
                    omitted.push(id);
                }
                for &(id, _) in &run[e + 1..] {
                    omitted.push(id);
                }
                if s > 0 || e + 1 < run.len() {
                    *any_wrapped = true;
                }
                let slice = &run[s..=e];
                let non_ws_count = slice.iter().filter(|&&(_, ws)| !ws).count();
                if non_ws_count >= 2 {
                    *any_wrapped = true;
                    segments.push(RunSegment::InlineRun(
                        slice.iter().map(|&(id, _)| id).collect(),
                    ));
                } else {
                    for &(id, _) in slice {
                        segments.push(RunSegment::Direct(id));
                    }
                }
            } else {
                // Entire run is collapsible whitespace between blocks: omit from layout so it
                // does not create a phantom blank line between block siblings.
                for &(id, _) in run.iter() {
                    omitted.push(id);
                }
                *any_wrapped = true;
            }
            run.clear();
        }
        for oof in deferred_oof.drain(..) {
            segments.push(RunSegment::Direct(oof));
        }
    };

    for &(id, kind) in items {
        match kind {
            ChildFlowKind::Inline => run.push((id, false)),
            ChildFlowKind::InlineCollapsibleWs => run.push((id, true)),
            ChildFlowKind::OutOfFlowOrNone => {
                if run.is_empty() {
                    segments.push(RunSegment::Direct(id));
                } else {
                    deferred_oof.push(id);
                }
            }
            ChildFlowKind::Block => {
                flush_run(
                    &mut run,
                    &mut deferred_oof,
                    &mut segments,
                    &mut omitted,
                    &mut any_wrapped,
                );
                segments.push(RunSegment::Direct(id));
            }
        }
    }
    flush_run(
        &mut run,
        &mut deferred_oof,
        &mut segments,
        &mut omitted,
        &mut any_wrapped,
    );

    any_wrapped.then_some(PartitionResult { segments, omitted })
}

/// Pure Taffy style for an anonymous inline-run box inheriting its parent block container's
/// `direction`, `text-align`, and `white-space`.
pub(super) fn anonymous_run_style(
    parent_style: &StyleComputed,
    parent_css: Option<&CssComputed>,
) -> Style {
    Style {
        display: Display::Flex,
        flex_direction: FlexDirection::Row,
        flex_wrap: if matches!(parent_style.inherited.white_space, 1 | 2) {
            FlexWrap::NoWrap
        } else {
            FlexWrap::Wrap
        },
        direction: if parent_style.inherited.direction == 1 {
            Direction::Rtl
        } else {
            Direction::Ltr
        },
        align_items: AlignItems::BASELINE,
        align_content: AlignContent::FLEX_START,
        justify_content: paragraph_justify_content(parent_style, parent_css),
        gap: Size::zero(),
        position: Position::Static,
        ..Style::default()
    }
}

/// Active anonymous inline-run wrapper state for one `Display::Block` container.
pub(super) struct BlockRuns {
    /// Logical children of this container in document order (prior to wrapping).
    pub(super) children: Vec<LayoutNodeId>,
    /// Anonymous Taffy nodes currently owned by this container (also in `content_boxes`).
    pub(super) anon_boxes: Vec<LayoutNodeId>,
    /// Collapsible whitespace children omitted from Taffy's layout tree (also in `omitted_children`).
    pub(super) omitted: Vec<LayoutNodeId>,
}

impl TaffyLayout {
    /// Queue `target` (a Taffy container id, already resolved past `cells`) for anonymous
    /// inline-run reconciliation in the next `prepare()` pass.
    pub(super) fn mark_runs_stale(&mut self, target: LayoutNodeId) {
        if !self.dirty_run_containers.contains(&target) {
            self.dirty_run_containers.push(target);
        }
    }

    /// Tear down any active anonymous inline-run boxes owned by `target` and return its stored
    /// logical children (if it had active runs).
    pub(super) fn clear_block_runs(&mut self, target: LayoutNodeId) -> Option<Vec<LayoutNodeId>> {
        let br = self.block_runs.remove(&target)?;
        for oid in br.omitted {
            if self.omitted_children.get(&oid) == Some(&target) {
                self.omitted_children.remove(&oid);
            }
        }
        for anon in br.anon_boxes {
            let _ = self.tree.set_children(anon, &[]);
            self.content_boxes.remove(&anon);
            let _ = self.tree.remove(anon);
        }
        Some(br.children)
    }

    /// Keep `BlockRuns` synchronized whenever a child is detached or removed:
    /// (a) child inside an anonymous inline-run box,
    /// (b) direct child of a `block_runs` owner (block sibling, solo inline, out-of-flow modal),
    /// (c) omitted collapsible whitespace child (`omitted_children`),
    /// (d) deferred-reattach child (e.g. an open modal whose `tree.parent(child)` is `None`
    ///     while still recorded in its DOM parent's `BlockRuns::children`, mirroring `fieldset_of`).
    pub(super) fn on_child_detached_from_runs(&mut self, child: LayoutNodeId) {
        if let Some(owner) = self.omitted_children.remove(&child) {
            if let Some(br) = self.block_runs.get_mut(&owner) {
                br.children.retain(|&c| c != child);
                br.omitted.retain(|&c| c != child);
                self.mark_runs_stale(owner);
            }
            return;
        }
        if let Some(parent) = self.tree.parent(child) {
            let owner = if self.block_runs.contains_key(&parent) {
                Some(parent)
            } else {
                self.content_boxes.get(&parent).copied()
            };
            if let Some(owner) = owner {
                if let Some(br) = self.block_runs.get_mut(&owner) {
                    br.children.retain(|&c| c != child);
                    self.mark_runs_stale(owner);
                    return;
                }
            }
        }
        // Fallback for deferred-reattach children (e.g. modal detached after `set_children`
        // recorded it in `br.children` without re-attaching it to `self.tree` yet).
        if let Some(&cptr) = self.tree.get_node_context(child) {
            if !cptr.is_null() {
                // SAFETY: a live node's parent is live or null.
                let dom_parent = unsafe { (*cptr).parent };
                if !dom_parent.is_null() {
                    let parent_lid = unsafe { (*dom_parent).layout_id };
                    let candidates = [
                        Some(parent_lid),
                        self.cells.get(&parent_lid).copied(),
                        self.fieldsets.get(&parent_lid).map(|f| f.content),
                    ];
                    for cand in candidates.into_iter().flatten() {
                        if let Some(br) = self.block_runs.get_mut(&cand) {
                            if br.children.contains(&child) {
                                br.children.retain(|&c| c != child);
                                self.mark_runs_stale(cand);
                                return;
                            }
                        }
                    }
                }
            }
        }
    }

    /// Reconcile anonymous inline-run wrappers for every dirty block container.
    /// Called by [`TaffyLayout::prepare`] after `<fieldset>` splitting.
    pub(super) fn reconcile_block_runs(&mut self) {
        if self.dirty_run_containers.is_empty() {
            return;
        }
        let dirty = std::mem::take(&mut self.dirty_run_containers);
        for target in dirty {
            self.reconcile_one_block_run(target);
        }
    }

    fn reconcile_one_block_run(&mut self, target: LayoutNodeId) {
        // Resolve the real DOM Node owning `target` (`target` may be a real node or a
        // fieldset/table-cell anonymous content box).
        let owner_id = self.content_boxes.get(&target).copied().unwrap_or(target);
        let Ok(target_style) = self.tree.style(target).cloned() else {
            self.clear_block_runs(target);
            return;
        };
        let Some(&owner_ptr) = self.tree.get_node_context(owner_id) else {
            self.clear_block_runs(target);
            return;
        };

        let logical_children = if let Some(mut prev) = self.clear_block_runs(target) {
            // Defensively drop any removed LayoutNodeIds before restoring the flat child list.
            prev.retain(|&cid| self.tree.style(cid).is_ok());
            let _ = self.tree.set_children(target, &prev);
            prev
        } else {
            self.tree.children(target).unwrap_or_default()
        };

        if owner_ptr.is_null() || logical_children.is_empty() || target_style.display != Display::Block {
            return;
        }

        // SAFETY: owner_ptr and its live children are valid during layout preparation.
        let (anon_style, classified) = unsafe {
            let owner = &*owner_ptr;
            if owner.removed
                || matches!(owner.kind, Tag::Table | Tag::Thead | Tag::Tbody | Tag::Tfoot | Tag::Tr)
                || !is_block_container_for_inline(owner)
            {
                return;
            }
            let anon_style = anonymous_run_style(&owner.computed, owner.css_computed.as_deref());
            let mut classified: Vec<(LayoutNodeId, ChildFlowKind)> =
                Vec::with_capacity(logical_children.len());
            for &cid in &logical_children {
                let kind = self.classify_child_for_runs(cid);
                classified.push((cid, kind));
            }
            (anon_style, classified)
        };

        let Some(PartitionResult { segments, omitted }) = partition_mixed_runs(&classified) else {
            return;
        };

        let mut new_children: Vec<LayoutNodeId> = Vec::with_capacity(segments.len());
        let mut anon_boxes: Vec<LayoutNodeId> = Vec::new();
        for seg in segments {
            match seg {
                RunSegment::Direct(cid) => new_children.push(cid),
                RunSegment::InlineRun(run_ids) => {
                    let anon = self
                        .tree
                        .new_leaf_with_context(anon_style.clone(), std::ptr::null_mut())
                        .expect("taffy new_leaf for anonymous inline run failed");
                    self.content_boxes.insert(anon, target);
                    let _ = self.tree.set_children(anon, &run_ids);
                    new_children.push(anon);
                    anon_boxes.push(anon);
                }
            }
        }
        let _ = self.tree.set_children(target, &new_children);
        for &oid in &omitted {
            self.omitted_children.insert(oid, target);
        }
        self.block_runs.insert(
            target,
            BlockRuns {
                children: logical_children,
                anon_boxes,
                omitted,
            },
        );
    }

    unsafe fn classify_child_for_runs(&self, cid: LayoutNodeId) -> ChildFlowKind {
        let Some(&cptr) = self.tree.get_node_context(cid) else {
            return ChildFlowKind::OutOfFlowOrNone;
        };
        if cptr.is_null() {
            return ChildFlowKind::Block;
        }
        let cn = &*cptr;
        if cn.removed
            || cn.computed.display == DISPLAY_NONE
            || matches!(cn.computed.position, POSITION_ABSOLUTE | POSITION_FIXED)
            || cn.generated == Some(crate::node::GeneratedKind::Marker)
        {
            return ChildFlowKind::OutOfFlowOrNone;
        }
        if self
            .tree
            .style(cid)
            .is_ok_and(|s| s.position == Position::Viewport)
        {
            return ChildFlowKind::OutOfFlowOrNone;
        }
        if crate::doc::is_text_run(cn)
            && matches!(cn.computed.inherited.white_space, 0 | 1 | 4)
            && cn.text.as_deref().unwrap_or("").trim().is_empty()
        {
            return ChildFlowKind::InlineCollapsibleWs;
        }
        if is_inline_level_child(cptr) {
            ChildFlowKind::Inline
        } else {
            ChildFlowKind::Block
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::style::{InheritedStyle, StyleSpecified};
    use taffy::prelude::JustifyContent;

    #[test]
    fn partition_returns_none_when_no_multi_item_inline_run_exists() {
        use ChildFlowKind::*;
        // All blocks
        assert_eq!(partition_mixed_runs(&[(1, Block), (2, Block)]), None);
        // Block followed by single inline child
        assert_eq!(partition_mixed_runs(&[(1, Block), (2, Inline)]), None);
        // Alternating single inline and block
        assert_eq!(
            partition_mixed_runs(&[(1, Inline), (2, Block), (3, Inline)]),
            None
        );
    }

    #[test]
    fn partition_wraps_consecutive_inline_runs_around_blocks() {
        use ChildFlowKind::*;
        use RunSegment::*;
        let items = [
            (1, Block),
            (2, Inline),
            (3, InlineCollapsibleWs),
            (4, Inline),
            (5, Block),
            (6, Inline),
            (7, Inline),
        ];
        assert_eq!(
            partition_mixed_runs(&items),
            Some(PartitionResult {
                segments: vec![
                    Direct(1),
                    InlineRun(vec![2, 3, 4]),
                    Direct(5),
                    InlineRun(vec![6, 7]),
                ],
                omitted: vec![],
            })
        );
    }

    #[test]
    fn partition_keeps_out_of_flow_outside_runs_without_splitting_run() {
        use ChildFlowKind::*;
        use RunSegment::*;
        let items = [
            (1, Block),
            (2, Inline),
            (3, OutOfFlowOrNone),
            (4, Inline),
            (5, Block),
        ];
        assert_eq!(
            partition_mixed_runs(&items),
            Some(PartitionResult {
                segments: vec![
                    Direct(1),
                    InlineRun(vec![2, 4]),
                    Direct(3),
                    Direct(5),
                ],
                omitted: vec![],
            })
        );
    }

    #[test]
    fn partition_trims_boundary_ws_and_drops_standalone_ws_between_blocks() {
        use ChildFlowKind::*;
        use RunSegment::*;
        let items = [
            (1, Block),
            (2, InlineCollapsibleWs),
            (3, Block),
            (4, InlineCollapsibleWs),
            (5, Inline),
            (6, InlineCollapsibleWs),
            (7, Inline),
            (8, InlineCollapsibleWs),
            (9, Block),
        ];
        assert_eq!(
            partition_mixed_runs(&items),
            Some(PartitionResult {
                segments: vec![
                    Direct(1),
                    Direct(3),
                    InlineRun(vec![5, 6, 7]),
                    Direct(9),
                ],
                omitted: vec![2, 4, 8],
            })
        );
    }

    #[test]
    fn anonymous_run_style_inherits_direction_text_align_and_white_space() {
        let mut s = StyleComputed::resolve(
            Tag::Div,
            &StyleSpecified::default(),
            InheritedStyle::default(),
            390.0,
            844.0,
            16.0,
        );
        s.inherited.text_align = 1; // center
        s.inherited.white_space = 1; // nowrap
        s.inherited.direction = 1; // rtl
        let ts = anonymous_run_style(&s, None);
        assert_eq!(ts.display, Display::Flex);
        assert_eq!(ts.flex_direction, FlexDirection::Row);
        assert_eq!(ts.flex_wrap, FlexWrap::NoWrap);
        assert_eq!(ts.direction, Direction::Rtl);
        assert_eq!(ts.justify_content, JustifyContent::CENTER);
        assert_eq!(ts.align_items, AlignItems::BASELINE);
        assert_eq!(ts.position, Position::Static);
    }
}
