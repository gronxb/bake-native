//! When a `backdrop-filter` has to be drawn again after a frame of a movement.
//!
//! A glass shows what lies behind it, so a movement inside it changes nothing in its picture. Any other movement can.
//! The core answers for all glasses at once: a host draws all of them again or none.

use super::*;

/// In the answer of a host's motion tick: a glass has to be drawn again.
pub const MOTION_GLASS_REFRESH: u32 = 1 << 30;

/// Up to this opacity a box and all in it count as not there.
pub(super) const UNSEEN_OPACITY: f32 = 0.01;

#[derive(Default)]
pub(super) struct Glasses {
    /// The boxes with a `backdrop-filter`. A node leaves with `clear_node_references`, before it is freed.
    boxes: Vec<*mut Node>,
    /// The tick came with changes that only its commit works out.
    pending: bool,
    refresh: bool,
}

impl Glasses {
    pub(super) fn note_style(&mut self, node: *mut Node, old: &StyleComputed, new: &StyleComputed) {
        match (old.backdrop_blur > 0., new.backdrop_blur > 0.) {
            (false, true) => self.boxes.push(node),
            (true, false) => self.forget(node),
            _ => {}
        }
    }

    pub(super) fn forget(&mut self, node: *mut Node) {
        self.boxes.retain(|&glass| glass != node);
    }

    /// Whether `node` is a glass or holds one.
    pub(super) unsafe fn any_in(&self, node: *const Node) -> bool {
        self.boxes.iter().any(|&glass| glass.cast_const() == node || unsafe { is_in(glass, node) })
    }

    /// Whether a glass can show the change of `node`.
    unsafe fn any_shows(&self, node: *const Node, overlays: &OverlayStack) -> bool {
        // A new size can move and resize other boxes, also the glass around it.
        let resized = (*node).dirty & DIRTY_LAYOUT != 0;
        (resized || !in_unseen_box(node, overlays))
            && self.boxes.iter().any(|&glass| unsafe { (resized || !is_in(node, glass)) && has_picture(glass, overlays) })
    }
}

unsafe fn ancestors(node: *const Node) -> impl Iterator<Item = *const Node> {
    let parent = |n: *const Node| unsafe { (*n).parent.cast_const() };
    std::iter::successors(Some(node), move |&n| Some(parent(n)).filter(|p| !p.is_null())).skip(1)
}

unsafe fn is_in(node: *const Node, outer: *const Node) -> bool {
    ancestors(node).any(|p| p == outer)
}

unsafe fn has_picture(glass: *const Node, overlays: &OverlayStack) -> bool {
    let style = &(*glass).computed;
    !style.is_hidden()
        && style.opacity > UNSEEN_OPACITY
        && !in_unseen_box(glass, overlays)
        && !ancestors(glass).any(|p| unsafe { (*p).computed.display == DISPLAY_NONE && !(*p).is_root })
}

/// An open layer lies over the page: the opacity of the boxes around it is not its own.
unsafe fn in_unseen_box(node: *const Node, overlays: &OverlayStack) -> bool {
    let is_layer = |n: *const Node| unsafe { (*n).kind == Tag::Modal } || overlays.is_open(n);
    !is_layer(node)
        && ancestors(node)
            .find(|&p| unsafe { (*p).computed.opacity <= UNSEEN_OPACITY } || is_layer(p))
            .is_some_and(|p| unsafe { (*p).computed.opacity <= UNSEEN_OPACITY })
}

impl DocCore {
    /// Whether the next commit carries more than what a tick of the motion adds to it.
    pub(super) unsafe fn has_pending_changes(&self) -> bool {
        self.layout_state.is_dirty()
            || self.layout_state.viewport_changed(self.viewport_w, self.viewport_h)
            || (!self.root.is_null() && (*self.root).dirty != 0)
    }

    /// Whether `node` lies in a box that is transparent: a closed menu that stays mounted. A glass there needs no picture.
    /// # Safety
    /// `node` must be a live node of this document.
    pub unsafe fn in_unseen_box(&self, node: *const Node) -> bool {
        in_unseen_box(node, &self.overlays)
    }

    /// After a tick and before its changes are applied. `pending`: [`DocCore::has_pending_changes`] before the tick.
    pub(super) unsafe fn note_motion(&mut self, mut moved: impl Iterator<Item = *mut Node>, pending: bool) {
        let (glasses, overlays) = (&mut self.glasses, &self.overlays);
        glasses.pending |= pending;
        if pending || glasses.refresh || glasses.boxes.is_empty() {
            return;
        }
        glasses.refresh = moved.any(|node| unsafe {
            !node.is_null() && !(*node).removed && (*node).dirty != 0 && glasses.any_shows(node, overlays)
        });
    }

    /// Whether a tick since the last question changed something that a glass can show. Asked after its commit.
    pub fn take_glass_refresh(&mut self) -> bool {
        let pending = std::mem::take(&mut self.glasses.pending) && !self.glasses.boxes.is_empty();
        std::mem::take(&mut self.glasses.refresh) || pending
    }
}
