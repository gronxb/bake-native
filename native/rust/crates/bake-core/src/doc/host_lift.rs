//! Host view lifting, detaching, and tree-order attachment for CSS stacking contexts.
use super::*;

impl<H: NativeHostConfig> Doc<H> {
    pub(super) unsafe fn detach_lifted_descendants(&mut self, node: *mut Node, stats: &mut CommitStats) {
        if (*node).applied.has_lift_candidate {
            for &child in &(*node).children {
                if (*child).applied.lifted.is_some() {
                    stats.host_calls += self.detach_view(child);
                }
                self.detach_lifted_descendants(child, stats);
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
        if previous.map(|(p, _)| p) != lifted.map(|(p, _)| p) {
            stats.host_calls += self.detach_view(node);
        }
        (*node).applied.lifted = lifted;
        if (*node).applied.snapped_frame != Some(emit_frame) || previous != lifted {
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

    /// Attach unattached visible children to `node.view` in exact pre-order tree order
    /// (counting only visible host views so `display: none` siblings never shift indices).
    pub(super) unsafe fn attach_host_children(
        &mut self,
        node: *mut Node,
        has_candidate: bool,
        stats: &mut CommitStats,
    ) {
        if (*node).view.is_null() {
            return;
        }
        let ordered = has_candidate.then(|| crate::paint_order::host_children(node, &self.overlays));
        let children = ordered.as_deref().unwrap_or(&(*node).children);
        let mut attach_idx = 0u32;
        for &c in children {
            if (*c).applied.lifted.is_some_and(|(p, _)| p != node) {
                continue;
            }
            if ((*c).computed.display == DISPLAY_NONE
                && !matches!((*c).kind, Tag::NativeHeader | Tag::NativeTabBar))
                || (*c).view.is_null()
            {
                continue;
            }
            if !(*c).view_attached {
                if self.host.supports(|h| h.insert_child.is_some()) {
                    self.host.insert_child(H::view_from_raw((*node).view), H::view_from_raw((*c).view), attach_idx);
                    stats.host_calls += 1;
                }
                (*c).view_attached = true;
            }
            attach_idx += 1;
        }
    }
}
