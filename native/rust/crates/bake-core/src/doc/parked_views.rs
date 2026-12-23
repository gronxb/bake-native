//! Views of moved nodes that wait for their new place.
//!
//! As with the DOM's `moveBefore`, a move must not take a view out of the window: that ends the focus,
//! the keyboard session, a running video or animation, and the page of a `WebView`. So the view stays
//! in its old host parent, the commit puts it into the new one with one insertion, and the host moves
//! it. When the old host parent goes first, the view goes to the nearest shown view above its new place.
use super::*;
use crate::tags::{VIEW_KIND_MODAL, VIEW_KIND_VIEW};
use std::ptr::null_mut;

/// After every child that has a place, so it does not shift their indices.
const END: u32 = i32::MAX as u32;

unsafe fn host_parent(node: *const Node) -> *mut Node {
    (*node).applied.lifted.map_or((*node).parent, |(p, _)| p)
}

unsafe fn is_inside(mut node: *const Node, ancestor: *const Node) -> bool {
    while !node.is_null() && node != ancestor {
        node = (*node).parent;
    }
    !node.is_null()
}

unsafe fn holds_parked(node: *const Node) -> bool {
    (*node).holds_parked || (*node).children.iter().any(|&c| holds_parked(c))
}

impl<H: NativeHostConfig> Doc<H> {
    /// Whether the host moves a child of `parent` without a detach. List slots and custom views do not.
    pub(super) unsafe fn moves_children(&self, parent: *const Node) -> bool {
        self.host.can_move_children()
            && matches!((*parent).effective_view_kind(), VIEW_KIND_VIEW | VIEW_KIND_SCROLL | VIEW_KIND_MODAL)
    }

    /// Leaves the view of a node that gets another host parent where it is until the commit. False
    /// when it must be detached: it is not shown, or in a list slot, a custom view, or a window of its own.
    pub(super) unsafe fn park_view(&mut self, node: *mut Node) -> bool {
        if (*node).parked {
            return true;
        }
        let place = host_parent(node);
        if !(*node).view_attached
            || (*node).view.is_null()
            || place.is_null()
            || (*place).view.is_null()
            || !self.moves_children(place)
            || self.overlays.entries.iter().any(|e| e.node == node)
        {
            return false;
        }
        self.parked.push((node, place));
        (*place).holds_parked = true;
        (*node).parked = true;
        (*node).view_attached = false;
        (*node).reordered = false;
        (*node).applied.lifted = None;
        true
    }

    /// The nearest node at or above `node` whose view is in the window and moves its children.
    unsafe fn shown_ancestor(&self, node: *mut Node) -> *mut Node {
        let (mut at, mut found): (_, *mut Node) = (node, null_mut());
        while !at.is_null() {
            if !(*at).view.is_null() {
                if !(*at).view_attached && !(*at).parked {
                    found = null_mut();
                } else if found.is_null() && self.moves_children(at) {
                    found = at;
                }
            }
            if (*at).is_root {
                return found;
            }
            at = host_parent(at);
        }
        null_mut()
    }

    unsafe fn is_in_window(&self, node: *const Node) -> bool {
        let mut at = node;
        while !(*at).is_root {
            if !(*at).view.is_null() && !(*at).view_attached {
                return false;
            }
            at = host_parent(at);
            if at.is_null() {
                return false;
            }
        }
        true
    }

    unsafe fn remove_parked(&mut self, node: *mut Node, place: *mut Node) {
        self.host.remove_child(H::view_from_raw((*place).view), H::view_from_raw((*node).view));
        (*node).parked = false;
    }

    /// Takes a parked view out of the host after all: its node is hidden or removed.
    pub(super) unsafe fn detach_parked_view(&mut self, node: *mut Node) -> u32 {
        if !(*node).parked {
            return 0;
        }
        let Some(at) = self.parked.iter().position(|&(moved, _)| moved == node) else { return 0 };
        let place = self.parked[at].1;
        self.remove_parked(node, place);
        1
    }

    /// `node` leaves the window. The views that wait in it, and that move elsewhere, must not.
    pub(super) unsafe fn vacate(&mut self, node: *mut Node) -> u32 {
        if self.parked.is_empty() || !holds_parked(node) {
            return 0;
        }
        let (mut at, mut calls) = (0, 0);
        while let Some(&(moved, place)) = self.parked.get(at) {
            if !is_inside(place, node) {
                at += 1;
                continue;
            }
            (*place).holds_parked = false;
            let waits = (*moved).parked;
            let to = if waits && !is_inside(moved, node) { self.shown_ancestor((*moved).parent) } else { null_mut() };
            calls += u32::from(waits);
            if to.is_null() {
                if waits {
                    self.remove_parked(moved, place);
                }
                self.parked.swap_remove(at);
            } else {
                self.host.insert_child(H::view_from_raw((*to).view), H::view_from_raw((*moved).view), END);
                (*to).holds_parked = true;
                self.parked[at].1 = to;
                at += 1;
            }
        }
        calls
    }

    /// Before `node` places `children`, the views in paint order that it will show.
    pub(super) unsafe fn settle_parked(
        &mut self,
        node: *mut Node,
        children: &mut Vec<(*mut Node, i32, usize)>,
        stats: &mut CommitStats,
    ) {
        if children.iter().any(|&(c, _, _)| (*c).parked) {
            if !self.moves_children(node) {
                for &(c, _, _) in children.iter() {
                    stats.host_calls += self.detach_parked_view(c);
                }
            } else if self.shown_ancestor(node) != node {
                // A new parent is attached after its children. The parked ones follow at the end.
                children.retain(|&(c, _, _)| !(*c).parked);
            }
        }
        if !(*node).holds_parked || children.iter().all(|&(c, _, _)| (*c).view_attached && !(*c).reordered) {
            return;
        }
        for at in 0..self.parked.len() {
            let (moved, place) = self.parked[at];
            if place != node || !(*moved).parked {
                continue;
            }
            if host_parent(moved) == node {
                // It moves inside this host parent.
                (*moved).parked = false;
                (*moved).view_attached = true;
                (*moved).reordered = true;
                (*node).children_reordered = true;
            } else {
                self.host.insert_child(H::view_from_raw((*node).view), H::view_from_raw((*moved).view), END);
                stats.host_calls += 1;
            }
        }
    }

    /// The end of the tree walk: new parents are in the window now, so the views that wait for them
    /// follow. A view that still waits then has a hidden parent. It leaves, and loses the focus.
    pub(super) unsafe fn finish_parked(&mut self, stats: &mut CommitStats) {
        if self.parked.is_empty() {
            return;
        }
        for at in 0..self.parked.len() {
            let node = self.parked[at].0;
            let parent = host_parent(node);
            if (*node).parked && !parent.is_null() && self.shown_ancestor(parent) == parent {
                (*parent).paint_order_dirty = true;
                self.attach_host_children(parent, stats);
            }
        }
        for at in 0..self.parked.len() {
            let (node, place) = self.parked[at];
            (*place).holds_parked = false;
            if (*node).parked {
                self.remove_parked(node, place);
                stats.host_calls += 1;
            }
            let focused = self.input.host_focused;
            if !focused.is_null() && is_inside(focused, node) && !self.is_in_window(focused) {
                self.input.set_focus(null_mut(), false);
            }
        }
        self.parked.clear();
    }
}
