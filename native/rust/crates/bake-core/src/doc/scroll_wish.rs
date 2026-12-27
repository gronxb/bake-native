//! A scroll that an app asks for while something waits for a commit. The content it can scroll does not have its new
//! size yet, so the document keeps the wish and settles it at the end of that commit. The last wish of a node counts.
use super::*;
use crate::tags::VIEW_KIND_VIEW;

pub(super) const SCROLL_INDEX: &str = "data-bake-scroll-index";

#[derive(Clone, Copy)]
pub(super) struct ScrollWish {
    node: *mut Node,
    to: Target,
}

#[derive(Clone, Copy)]
enum Target {
    Offset { x: f32, y: f32, animated: bool },
    /// `scrollToIndex` of a list. The host reads the attribute after the commit and knows the heights of the rows.
    Row,
}

impl DocCore {
    /// Keeps `to` for the next commit and returns the wish that it replaces.
    fn wish(&mut self, node: *mut Node, to: Target) -> Option<Target> {
        if let Some(wish) = self.scroll_wishes.iter_mut().find(|wish| wish.node == node) {
            return Some(std::mem::replace(&mut wish.to, to));
        }
        self.scroll_wishes.push(ScrollWish { node, to });
        None
    }

    /// Call after a list got a new `data-bake-scroll-index`.
    pub(super) unsafe fn note_scroll_index(&mut self, node: *mut Node) {
        if (*node).get_attr(SCROLL_INDEX).is_some() {
            self.wish(node, Target::Row);
            visit_list(node);
        }
    }

    pub(super) fn forget_scroll_wish(&mut self, node: *mut Node) {
        self.scroll_wishes.retain(|wish| wish.node != node);
    }

    /// Whether `node` takes a scroll that the app asks for (CSSOM View §6.1): it has a box, and that box scrolls. The
    /// styles have to be settled. A view with `overflow: auto` or `scroll` counts as a scroll view here. One with
    /// `hidden` does not, although a browser scrolls it for a call.
    unsafe fn takes_scroll(&self, node: *mut Node) -> bool {
        (*node).is_root
            || Self::has_box(node) && !(matches!((*node).effective_view_kind(), VIEW_KIND_VIEW | VIEW_KIND_TEXT) || (*node).holds_scroll())
    }

    unsafe fn has_box(node: *const Node) -> bool {
        let mut up = node;
        while !(*up).is_root {
            if (*up).computed.display == DISPLAY_NONE || (*up).parent.is_null() {
                return false;
            }
            up = (*up).parent;
        }
        true
    }

    /// `scrollLeft` and `scrollTop` of a live `node` (CSSOM View §6), zero when it has no box or does not scroll. A scroll
    /// that waits for the commit counts already. It is never before the start, but its far end is not known yet.
    pub unsafe fn scroll_offset(&self, node: *const Node) -> (f32, f32) {
        let waits = self.scroll_wishes.iter().find(|wish| std::ptr::eq(wish.node, node));
        if let Some(ScrollWish { to: Target::Offset { x, y, .. }, .. }) = waits {
            let end = (*node).scroll_limit.0;
            // Without a range, or before the first layout, nobody knows the side of the start.
            let x = if end == 0. || !end.is_finite() { *x } else if end < 0. { x.min(0.) } else { x.max(0.) };
            return (x, y.max(0.));
        }
        if !Self::has_box(node) || !((*node).is_root || (*node).is_scroll_container()) {
            return (0., 0.);
        }
        (self.scroll_left(node, (*node).scroll_x), (*node).scroll_y)
    }

    /// The offset that `node` can show, after a layout. Only a scroll view, a list and the page have a limit.
    unsafe fn within_scroll_range(&self, node: *mut Node, x: f32, y: f32) -> (f32, f32) {
        let max = if (*node).is_root {
            (*node).scroll_limit
        } else if matches!((*node).effective_view_kind(), VIEW_KIND_SCROLL | VIEW_KIND_LIST) {
            self.node_scroll_metrics(node).1
        } else {
            return (x, y);
        };
        (x.max(0.).min(max.0.abs()), y.max(0.).min(max.1))
    }

    /// The host of a list reports its content after the commit that changes the rows. Until then the rows count with
    /// the height that the app gave.
    unsafe fn within_new_range(&self, node: *mut Node, x: f32, y: f32) -> (f32, f32) {
        let mut to = self.within_scroll_range(node, x, y);
        if (*node).effective_view_kind() == VIEW_KIND_LIST {
            let list = &(*node).computed;
            let rows = list.list_item_count as f32 * list.list_item_height.max(0.);
            let port = (*node).applied.frame.unwrap_or_default();
            if list.list_horizontal {
                to.0 = to.0.max(x.min(rows - port.w));
            } else {
                to.1 = to.1.max(y.min(rows - port.h));
            }
        }
        to
    }
}

/// The hosts read the commands of a list after a commit that visits something. A command changes no style and no box.
pub(super) unsafe fn visit_list(list: *mut Node) {
    mark_dirty(list, DIRTY_SUBTREE);
}

impl<H: NativeHostConfig> Doc<H> {
    /// A scroll that the app asks for, to a `scrollLeft` and a `scrollTop`. Returns whether it waits for the next
    /// commit, which the caller has to run.
    ///
    /// # Safety
    /// A non-null node must be live and owned by this document.
    pub unsafe fn scroll_to(&mut self, node: *mut Node, x: f32, y: f32, animated: bool) -> bool {
        if node.is_null() || (*node).removed {
            return false;
        }
        if !self.layout_dirty() && (*self.root).dirty == 0 && self.scroll_wishes.is_empty() {
            self.scroll_now(node, (*node).offset_of(x), y, animated);
            return false;
        }
        if let Some(Target::Row) = self.wish(node, Target::Offset { x, y, animated }) {
            // The hosts have not read it yet. This wish came later.
            (*node).set_attr(SCROLL_INDEX, None);
        }
        true
    }

    /// Scrolls to an offset of the host within the content that the last layout made.
    pub(super) unsafe fn scroll_now(&mut self, node: *mut Node, x: f32, y: f32, animated: bool) {
        if node.is_null() || (*node).removed || !self.takes_scroll(node) {
            return;
        }
        // Always clamp scroll containers to their laid-out scrollable bounds (CSSOM View §4.5).
        // Native scroll views (UIScrollView / NestedScrollView) clamp `setContentOffset` without
        // emitting a scroll callback when already at the bound, so storing an unclamped offset
        // would leave `node.scroll_x/scroll_y` permanently out of sync with the painted view.
        let (x, y) = self.within_scroll_range(node, x, y);
        self.forget_scroll_wish(node);
        self.set_scroll_offset(node, x, y);
        self.tell_scroll(node, animated);
    }

    /// Call at the end of a commit, before `tell_scroll_moves`. A wish that changes nothing tells the host nothing.
    pub(super) unsafe fn settle_scroll_wishes(&mut self) {
        for i in 0..self.scroll_wishes.len() {
            let ScrollWish { node, to } = self.scroll_wishes[i];
            let Target::Offset { x, y, animated } = to else { continue };
            if !self.takes_scroll(node) {
                continue;
            }
            // Only now the start of the content is known.
            let (x, y) = self.within_new_range(node, (*node).offset_of(x), y);
            if (x, y) == ((*node).scroll_x, (*node).scroll_y) {
                continue;
            }
            if !animated {
                self.move_scroll(node, x, y);
                continue;
            }
            // The animation starts where the commit has put the content.
            if let Some(i) = self.scroll_moves.iter().position(|&moved| moved == node) {
                self.scroll_moves.swap_remove(i);
                self.tell_scroll(node, false);
            }
            self.set_scroll_offset(node, x, y);
            self.tell_scroll(node, true);
            self.note_unreported_scroll(node);
        }
        self.scroll_wishes.clear();
    }

    pub(super) unsafe fn tell_scroll(&mut self, node: *mut Node, animated: bool) {
        if !(*node).view.is_null() {
            self.host.set_scroll_to(H::view_from_raw((*node).view), (*node).scroll_x, (*node).scroll_y, animated);
        }
    }
}
