//! Host view lifting, detaching, and tree-order attachment for CSS stacking contexts.
use super::*;
use super::child_order::{place, Slot};

#[cfg(test)]
thread_local! {
    static POINTER_VISITS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

#[inline]
pub(super) fn pointer_bit(node: &Node) -> u32 {
    #[cfg(test)]
    POINTER_VISITS.set(POINTER_VISITS.get() + 1);
    node.handlers & crate::style_keys::HANDLER_POINTER
}

impl<H: NativeHostConfig> Doc<H> {
    /// Android gives the whole touch to the view that takes the tap. A borrowed
    /// press therefore also needs the pointer stream when a higher view listens.
    /// The paint parent can itself be lifted. Follow the logical chain above it.
    pub(super) unsafe fn relay_pointer(node: *mut Node) -> u32 {
        use crate::style_keys::HANDLER_POINTER;
        let Some((mut parent, _)) = (*node).applied.lifted else { return 0 };
        while !parent.is_null() {
            if pointer_bit(&*parent) != 0 { return HANDLER_POINTER; }
            parent = (*parent).parent;
        }
        0
    }

    /// Views lifted out of a node that gets a new place move with it. `keep`: it stays under the same
    /// parent. Returns the removals, for parents that own the slots of their children.
    pub(super) unsafe fn reorder_lifted_descendants(&mut self, moved: *mut Node, keep: bool) -> u32 {
        self.reorder_lifted_in(moved, moved, keep)
    }

    unsafe fn reorder_lifted_in(&mut self, node: *mut Node, moved: *mut Node, keep: bool) -> u32 {
        let mut removed = 0;
        if (*node).applied.has_lift_candidate {
            for &child in &(*node).children {
                // A host parent inside the moved node keeps the order of its children.
                if (*child).applied.lifted.is_some_and(|(host, _)| !(keep && contains_node(moved, host)))
                    && !(keep && self.reorder_view(child))
                    && !self.park_view(child)
                {
                    removed += self.detach_view(child);
                }
                removed += self.reorder_lifted_in(child, moved, keep);
            }
        }
        removed
    }

    /// Gives an attached view a new place among its siblings in the next commit, without a detach:
    /// focus, scroll offset, touches and running native animations stay. False when the host
    /// parent orders its children another way (list slots, custom views) and needs a detach.
    pub(super) unsafe fn reorder_view(&mut self, node: *mut Node) -> bool {
        let parent = (*node).applied.lifted.map_or((*node).parent, |(p, _)| p);
        if parent.is_null() || !(*node).view_attached || !self.moves_children(parent) {
            return false;
        }
        (*node).reordered = true;
        (*parent).children_reordered = true;
        (*parent).paint_order_dirty = true;
        true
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

    /// Nothing holds `node` at the edge of its scroller any more, and its view knows it. Returns the host calls.
    pub(super) unsafe fn clear_sticky(&mut self, node: *mut Node) -> u32 {
        if (*node).applied.sticky.is_none() {
            return 0;
        }
        (*node).applied.sticky = None;
        if (*node).view.is_null() || !self.host.supports(|h| h.set_sticky.is_some()) {
            return 0;
        }
        self.host.set_sticky(H::view_from_raw((*node).view), None);
        1
    }

    /// Return the listeners missing from the native event path. The paint parent itself
    /// still sees the touch. JavaScript bubbles from the lifted box through its DOM parents.
    pub(super) unsafe fn sync_lifted_frame(
        &mut self,
        node: *mut Node,
        my_snapped_origin: (f32, f32),
        emit_frame: Frame,
        exact_frame: Frame,
        stats: &mut CommitStats,
    ) -> u32 {
        let mut skipped = 0;
        let lifted = crate::paint_order::lift_past(node, &self.overlays, |p| skipped |= p.handlers)
            .filter(|&target| !(*target).view.is_null())
            .map(|target| {
                let to = self.snapped_origin(target);
                (target, (my_snapped_origin.0 - to.0, my_snapped_origin.1 - to.1))
            });
        let previous = (*node).applied.lifted;
        // A view that left its host parent, or waits for a new one, no longer knows if its frame was a lifted one.
        let frame_unknown = !(*node).view_attached;
        let parent = lifted.map_or((*node).parent, |(p,_)| p);
        if !parent.is_null() && (!(*node).view_attached || (*node).dirty &
            (DIRTY_VISUAL | DIRTY_STYLE | DIRTY_TRANSFORM | DIRTY_INHERIT) != 0) {
            let key = (crate::paint_order::stack_key(node, parent, &self.overlays), crate::paint_order::paint_order_value(&*node));
            if (*node).stack_key != Some(key) {
                if (*node).stack_key.is_some_and(|k| k.1 != key.1) {
                    stats.host_calls += self.reorder_lifted_descendants(node, true);
                }
                if !(*node).parked && !self.reorder_view(node) {
                    stats.host_calls += self.detach_view(node);
                }
                (*node).stack_key = Some(key);
            }
        }
        if previous.map(|(p, _)| p) != lifted.map(|(p, _)| p) && !self.park_view(node) {
            stats.host_calls += self.detach_view(node);
        }
        (*node).applied.lifted = lifted;
        if !(*node).view_attached && !parent.is_null() {
            (*parent).paint_order_dirty = true;
        }
        self.sync_frame(node, emit_frame, exact_frame, frame_unknown || previous != lifted, stats);
        if lifted.is_some() { skipped & (crate::style_keys::HANDLER_POINTER | HANDLER_PRESS) } else { 0 }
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
            let old = (*node).applied.snapped_frame.replace(emit_frame);
            self.page_frame_changed(node, old);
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
        if !self.parked.is_empty() {
            self.settle_parked(node, &mut scratch, stats);
        }
        let custom = (*node).kind == Tag::Custom;
        let shown = move |c: *mut Node| {
            (*c).applied.lifted.is_none_or(|(p, _)| p == node)
                && ((*c).computed.display != DISPLAY_NONE || (*c).is_chrome())
                && !(*c).view.is_null()
        };
        let (view, inserts) = ((*node).view, self.host.supports(|h| h.insert_child.is_some()));
        let mut put = |(c, source_index): (*mut Node, usize), index: u32| {
            if inserts {
                let slot = if custom { source_index as u32 } else { 0 };
                self.host.with_link(
                    H::view_from_raw(view), H::view_from_raw((*c).view), index,
                    |item| display_list::link(&*c, slot, item),
                );
                stats.host_calls += 1;
            }
        };
        if std::mem::take(&mut (*node).children_reordered) {
            scratch.retain(|&(c, _)| {
                // A child that is hidden or lifted elsewhere takes its new place when it is back.
                (*node).children_reordered |= (*c).reordered && !shown(c);
                shown(c)
            });
            let slot_of = |i: usize| match &*scratch[i].0 {
                c if !c.view_attached => Slot::New,
                c if c.reordered => Slot::Moved,
                _ => Slot::Kept,
            };
            place(scratch.len(), slot_of, |i, index| put(scratch[i], index));
            for &(c, _) in &scratch {
                (*c).view_attached = true;
                (*c).parked = false;
                (*c).reordered = false;
            }
        } else {
            // Only new children: one pass, each at its final index.
            let mut index = 0;
            for &entry in &scratch {
                let c = entry.0;
                if !shown(c) {
                    continue;
                }
                if !(*c).view_attached {
                    put(entry, index);
                    (*c).view_attached = true;
                    (*c).parked = false;
                }
                index += 1;
            }
        }
        scratch.clear();
        self.core.paint_scratch = scratch;
    }
}

#[cfg(test)]
#[test]
fn a_deep_card_checks_for_pointer_listeners_at_most_once_per_node() {
    use bake_host::MockHostConfig;
    use crate::style_keys::{HANDLER_POINTER, HOST_PRESS_RELAY};
    use std::ptr::null_mut;

    const DEPTH: usize = 40;
    const BADGES: usize = 64;
    let mut doc = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
    unsafe {
        let mut parent = doc.root;
        for _ in 0..DEPTH {
            let next = doc.create_node(Tag::View);
            doc.insert_node(parent, next, null_mut());
            parent = next;
        }
        let top = (&(*doc.root).children)[0];
        let card = doc.create_node(Tag::View);
        doc.set_attr(card, "style", Some("position:relative;width:200px;height:200px"));
        doc.insert_node(parent, card, null_mut());
        let row = doc.create_node(Tag::View);
        doc.set_handlers(row, HANDLER_PRESS);
        doc.insert_node(card, row, null_mut());
        for _ in 0..BADGES {
            let badge = doc.create_node(Tag::View);
            doc.set_attr(badge, "style", Some("position:relative;width:8px;height:2px"));
            doc.insert_node(row, badge, null_mut());
        }
        doc.commit(320., 480.);
        let mut counts = Vec::new();
        for pointer in [HANDLER_POINTER, 0] {
            doc.set_handlers(top, pointer);
            POINTER_VISITS.set(0);
            doc.commit(320., 480.);
            counts.push(POINTER_VISITS.get());
            for &badge in &(*row).children {
                assert_eq!((*badge).applied.handlers, Some(HANDLER_PRESS | HOST_PRESS_RELAY | pointer));
            }
            POINTER_VISITS.set(0);
            assert_eq!(doc.commit(320., 480.).host_calls, 0);
            assert_eq!(POINTER_VISITS.get(), 0);
        }
        let nodes = 1 + DEPTH + 2 + BADGES; // Root, chain, card, row and badges.
        assert!(counts.iter().all(|&n| n > 0 && n <= nodes), "{counts:?} inspections for {nodes} nodes");
    }
}
