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
    /// `scrollToIndex` or `scrollToEnd` of a list. The host reads the attribute after the commit and knows the heights
    /// of the rows.
    Row,
}

impl DocCore {
    /// Keeps `to` for the next commit, in place of the wish before it.
    fn wish(&mut self, node: *mut Node, to: Target) {
        match self.scroll_wishes.iter_mut().find(|wish| wish.node == node) {
            Some(wish) => wish.to = to,
            None => self.scroll_wishes.push(ScrollWish { node, to }),
        }
    }

    /// Call after a list got a new `data-bake-scroll-index`.
    pub(super) unsafe fn note_scroll_index(&mut self, node: *mut Node) {
        if (*node).get_attr(SCROLL_INDEX).is_some() {
            self.wish(node, Target::Row);
            visit_list(node);
        }
    }

    /// The command in the attribute of a list is over: an offset came later, or the list takes no scroll. The host may
    /// not have read it yet, and reads it after the commit.
    unsafe fn end_scroll_index(&mut self, node: *mut Node) {
        if (*node).kind == Tag::List && (*node).get_attr(SCROLL_INDEX).is_some() {
            (*node).set_attr(SCROLL_INDEX, None);
        }
    }

    pub(super) fn forget_scroll_wish(&mut self, node: *mut Node) {
        self.scroll_wishes.retain(|wish| wish.node != node);
    }

    /// Whether `node` takes a scroll that the app asks for (CSSOM View §6.1): it has a box, and that box scrolls. The
    /// styles have to be settled. A view with `overflow: auto` or `scroll` counts as a scroll view here. One with
    /// `hidden` does not, although a browser scrolls it for a call.
    unsafe fn takes_scroll(&self, node: *const Node) -> bool {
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

    /// Whether `node` has a box, for a read before the commit. `None` while its styles or those of what is around it wait
    /// too: they can give or take the box, and turn the direction.
    unsafe fn settled_box(node: *const Node) -> Option<bool> {
        const STYLES: u16 = DIRTY_STYLE | DIRTY_INHERIT | DIRTY_RESTYLE_SUBTREE;
        let (mut up, mut has_box) = (node, Some(true));
        loop {
            let n = &*up;
            if n.dirty & STYLES != 0 {
                // What is hidden further down stays hidden, unless the change reaches it. A hidden box itself keeps the
                // marks from before it was hidden.
                if has_box != Some(false) || n.dirty & DIRTY_RESTYLE_SUBTREE != 0 {
                    has_box = None;
                }
            } else if !n.is_root && n.computed.display == DISPLAY_NONE {
                has_box = Some(false);
            }
            if n.is_root {
                return has_box;
            }
            if n.parent.is_null() {
                return Some(false);
            }
            up = n.parent;
        }
    }

    /// `scrollLeft` and `scrollTop` of a live `node` (CSSOM View §6), zero when it has no box or does not scroll. A scroll
    /// that waits for the commit counts already. It is never before the start, but its far end is not known yet.
    /// While styles wait too, nobody knows the side of the start. The app reads the `scrollLeft` that it asked for then, and
    /// `scrollTop` by the side that the last layout had.
    pub unsafe fn scroll_offset(&self, node: *const Node) -> (f32, f32) {
        let waits = self.scroll_wishes.iter().find(|wish| std::ptr::eq(wish.node, node));
        if let Some(ScrollWish { to: Target::Offset { x, y, .. }, .. }) = waits {
            if Self::settled_box(node).is_none() {
                return (*x, from_start(*y, self.starts_at_end(node).1));
            }
            if self.takes_scroll(node) {
                let (right, low) = self.starts_at_end(node);
                return (from_start(*x, right), from_start(*y, low));
            }
        }
        // The way up last: most elements that are read do not scroll.
        if !((*node).is_root || (*node).is_scroll_container()) || !Self::has_box(node) {
            return (0., 0.);
        }
        self.scroll_from_start(node, ((*node).scroll_x, (*node).scroll_y))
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
        (x.max(0.).min(max.0.abs()), y.max(0.).min(max.1.abs()))
    }

    /// The host of a list reports its content after the commit that changes the rows. Until then the rows count with
    /// the height that the app gave. Only what the app reads before that report comes from here: the host gets the wish.
    unsafe fn within_new_range(&self, node: *mut Node, x: f32, y: f32) -> (f32, f32) {
        let mut to = self.within_scroll_range(node, x, y);
        if (*node).effective_view_kind() == VIEW_KIND_LIST {
            let content = crate::node::list_estimate(&*node);
            let port = (*node).applied.frame.unwrap_or_default();
            if (*node).computed.list_horizontal {
                to.0 = to.0.max(x.min(content - port.w));
            } else {
                to.1 = to.1.max(y.min(content - port.h));
            }
        }
        to
    }
}

/// What the app asked for, never before the start of the content.
fn from_start(asked: f32, starts_at_end: bool) -> f32 {
    if starts_at_end { asked.min(0.) } else { asked.max(0.) }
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
            let (x, y) = (*node).offset_of((x, y));
            self.scroll_now(node, x, y, animated);
            return false;
        }
        self.wish(node, Target::Offset { x, y, animated });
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
        self.end_scroll_index(node);
        self.set_scroll_offset(node, x, y);
        self.tell_scroll(node, animated);
    }

    /// Call at the end of a commit, before `tell_scroll_moves`. A wish that changes nothing tells the host nothing.
    /// Only a list always hears of it: it may be on the way to a row, and that ends.
    pub(super) unsafe fn settle_scroll_wishes(&mut self) {
        for i in 0..self.scroll_wishes.len() {
            let ScrollWish { node, to } = self.scroll_wishes[i];
            let taken = self.takes_scroll(node);
            let Target::Offset { x, y, animated } = to else {
                if !taken {
                    self.end_scroll_index(node);
                }
                continue;
            };
            if !taken {
                continue;
            }
            self.end_scroll_index(node);
            // Only now the start of the content is known.
            let wanted = (*node).offset_of((x, y));
            let (x, y) = self.within_new_range(node, wanted.0, wanted.1);
            let moves = (x, y) != ((*node).scroll_x, (*node).scroll_y);
            if (*node).effective_view_kind() == VIEW_KIND_LIST {
                self.tell_scroll_moves();
                if moves {
                    self.set_scroll_offset(node, x, y);
                }
                self.tell_list_wish(node, wanted, animated);
                continue;
            }
            if !moves {
                continue;
            }
            if !animated {
                self.move_scroll(node, x, y);
                continue;
            }
            // What moved before it is told before it, also this node: the animation starts where the commit has put the
            // content.
            self.tell_scroll_moves();
            self.set_scroll_offset(node, x, y);
            self.tell_scroll(node, true);
        }
        self.scroll_wishes.clear();
    }

    /// Only the host knows how high the rows of a list are. So it hears of the wish as it is, and limits it once, when it
    /// has every part of the commit. The offset of the document is a guess until the host reports the real one, so
    /// also whether there is a way to animate is the host's to say.
    unsafe fn tell_list_wish(&mut self, node: *mut Node, (x, y): (f32, f32), animated: bool) {
        if (*node).view.is_null() {
            return;
        }
        let known = |wanted: f32, now: f32| if wanted.is_finite() { wanted.max(0.) } else { now };
        let (x, y) = (known(x, (*node).scroll_x), known(y, (*node).scroll_y));
        self.host.set_scroll_to(H::view_from_raw((*node).view), x, y, animated);
    }

    pub(super) unsafe fn tell_scroll(&mut self, node: *mut Node, animated: bool) {
        if !(*node).view.is_null() {
            self.host.set_scroll_to(H::view_from_raw((*node).view), (*node).scroll_x, (*node).scroll_y, animated);
        }
    }
}
