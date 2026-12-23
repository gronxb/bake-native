//! Host view lifting, detaching, and tree-order attachment for CSS stacking contexts.
use super::*;
use crate::node::HostLayer;
use crate::tags::{VIEW_KIND_MODAL, VIEW_KIND_VIEW};

impl<H: NativeHostConfig> Doc<H> {
    /// Give `node` its new place among the views of `parent`. It stays in the window where the host
    /// can do that: a view that leaves it loses the running gesture, the focus and its scrolling.
    unsafe fn change_place(&mut self, node: *mut Node, parent: *mut Node, stats: &mut CommitStats) {
        if !(*node).view_attached {
            return;
        }
        // Overlays and fixed boxes may be in a layer of the host, which lets them down when they are
        // removed. Into or out of it is another parent, not another place. Among the open overlays the
        // stack is the order, and the views stay where they are.
        let (was, is) = ((*node).host_layer, self.host_layer(node));
        let in_parent = was == is && is != HostLayer::Fixed;
        // The other kinds take children by slot, not in paint order.
        let ordered = (*parent).is_root
            || matches!((*parent).effective_view_kind(), VIEW_KIND_VIEW | VIEW_KIND_SCROLL | VIEW_KIND_MODAL);
        if in_parent && ordered && self.host.can_move_children() {
            (*node).place_changed = true;
            (*parent).paint_order_dirty = true;
        } else {
            stats.host_calls += self.detach_view(node);
        }
    }

    unsafe fn host_layer(&self, node: *const Node) -> HostLayer {
        if self.overlays.is_open(node) {
            HostLayer::Overlay
        } else if (*node).computed.position == crate::sticky::POSITION_FIXED {
            HostLayer::Fixed
        } else {
            HostLayer::None
        }
    }

    unsafe fn change_place_of_lifted_descendants(&mut self, node: *mut Node, stats: &mut CommitStats) {
        if (*node).applied.has_lift_candidate {
            for &child in &(*node).children {
                if let Some((parent, _)) = (*child).applied.lifted {
                    self.change_place(child, parent, stats);
                }
                self.change_place_of_lifted_descendants(child, stats);
            }
        }
    }

    pub(super) unsafe fn detach_lifted_descendants_quiet(&mut self, node: *mut Node) {
        if (*node).applied.has_lift_candidate {
            for &child in &(*node).children {
                if (*child).applied.lifted.is_some() {
                    self.detach_view(child);
                }
                self.detach_lifted_descendants_quiet(child);
            }
        }
    }

    pub(super) unsafe fn detach_views_lifted_to(&mut self, host: *mut Node, cur: *mut Node, stats: &mut CommitStats) {
        if !(*cur).applied.has_lift_candidate {
            return;
        }
        for &child in &(*cur).children {
            if (*child).applied.lifted.is_some_and(|(p, _)| p == host) {
                stats.host_calls += self.detach_view(child);
            }
            self.detach_views_lifted_to(host, child, stats);
        }
    }

    pub(super) unsafe fn sync_lifted_frame(
        &mut self,
        node: *mut Node,
        my_snapped_origin: (f32, f32),
        emit_frame: Frame,
        exact_frame: Frame,
        stats: &mut CommitStats,
    ) {
        let lifted = crate::paint_order::lift_target(node, &self.overlays)
            .filter(|&target| !(*target).view.is_null())
            .map(|target| {
                let to = (*target).applied.snapped_origin;
                (target, (my_snapped_origin.0 - to.0, my_snapped_origin.1 - to.1))
            });
        let previous = (*node).applied.lifted;
        let parent = lifted.map_or((*node).parent, |(p,_)| p);
        if !parent.is_null() && (!(*node).view_attached || (*node).dirty &
            (DIRTY_VISUAL | DIRTY_STYLE | DIRTY_TRANSFORM | DIRTY_INHERIT) != 0) {
            let key = crate::paint_order::stack_key(node, parent, &self.overlays, (*node).computed.order);
            if (*node).stack_key != Some(key) {
                if (*node).stack_key.is_some_and(|k| k.2 != key.2) {
                    self.change_place_of_lifted_descendants(node, stats);
                }
                self.change_place(node, parent, stats);
                (*node).stack_key = Some(key);
            }
            (*node).host_layer = self.host_layer(node);
        }
        if previous.map(|(p, _)| p) != lifted.map(|(p, _)| p) {
            stats.host_calls += self.detach_view(node);
        }
        (*node).applied.lifted = lifted;
        if !(*node).view_attached && !parent.is_null() {
            (*parent).paint_order_dirty = true;
        }
        self.sync_frame(node, emit_frame, exact_frame, previous != lifted, stats);
    }

    pub(super) unsafe fn sync_frame(
        &mut self,
        node: *mut Node,
        emit_frame: Frame,
        exact_frame: Frame,
        lift_changed: bool,
        stats: &mut CommitStats,
    ) {
        if (*node).applied.snapped_frame != Some(emit_frame) || lift_changed {
            let lifted = (*node).applied.lifted;
            if !(*node).view.is_null() {
                if self.host.supports(|h| h.set_frame.is_some()) {
                    self.host.set_frame(
                        H::view_from_raw((*node).view),
                        lifted.map_or(emit_frame.x, |(_, origin)| origin.0),
                        lifted.map_or(emit_frame.y, |(_, origin)| origin.1),
                        emit_frame.w,
                        emit_frame.h,
                    );
                    stats.host_calls += 1;
                }
            }
            (*node).applied.snapped_frame = Some(emit_frame);
        }
        if (*node).applied.frame != Some(exact_frame) {
            (*node).applied.frame = Some(exact_frame);
        }
    }

    /// Attach unattached visible children to `node.view` in CSS paint order
    /// (counting only visible host views so `display: none` siblings never shift indices).
    pub(super) unsafe fn attach_host_children(
        &mut self,
        node: *mut Node,
        stats: &mut CommitStats,
    ) {
        if (*node).view.is_null() || !(*node).paint_order_dirty { return; }
        (*node).paint_order_dirty = false;
        let mut scratch = std::mem::take(&mut self.core.paint_scratch);
        crate::paint_order::collect_order(node, &self.overlays, &mut scratch);
        let here = |c: *mut Node| {
            (*c).applied.lifted.is_none_or(|(p, _)| p == node)
                && ((*c).computed.display != DISPLAY_NONE || (*c).is_chrome())
                && !(*c).view.is_null()
        };
        let (mut total, mut attached, mut changed) = (0u32, 0u32, 0u32);
        for &(c, ..) in scratch.iter().filter(|&&(c, ..)| here(c)) {
            total += 1;
            attached += u32::from((*c).view_attached);
            changed += u32::from((*c).place_changed);
        }
        // Children of a custom view are never here as changed, so a move needs no slot.
        // One child alone goes straight to its place. Otherwise the changed ones go to the end first, so
        // that every place is counted among settled children. If most change, all are placed in order.
        let several = changed > 1 || changed == 1 && attached < total;
        let all = several && 2 * changed > attached;
        if several && !all {
            for &(c, ..) in scratch.iter().filter(|&&(c, ..)| here(c)) {
                if (*c).place_changed {
                    self.link_child_view(node, c, attached - 1, 0);
                    stats.host_calls += 1;
                }
            }
        }
        let custom = (*node).kind == Tag::Custom;
        for (index, &(c, _, source_index)) in scratch.iter().filter(|&&(c, ..)| here(c)).enumerate() {
            if !(*c).view_attached || (*c).place_changed || all {
                if self.host.supports(|h| h.insert_child.is_some()) {
                    self.link_child_view(node, c, index as u32, if custom { source_index as u32 } else { 0 });
                    stats.host_calls += 1;
                }
                (*c).view_attached = true;
                (*c).place_changed = false;
            }
        }
        scratch.clear();
        self.core.paint_scratch = scratch;
    }

    #[inline]
    unsafe fn link_child_view(&mut self, parent: *mut Node, child: *mut Node, index: u32, slot: u32) {
        self.host.with_link(
            H::view_from_raw((*parent).view), H::view_from_raw((*child).view), index,
            |item| display_list::link(&*child, slot, item),
        );
    }
}
