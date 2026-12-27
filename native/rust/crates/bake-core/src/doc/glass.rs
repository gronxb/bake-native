//! When a `backdrop-filter` has to be drawn again after a frame of a movement.
//!
//! A glass shows what lies behind it, so a movement inside it changes nothing in its picture. Any other movement can.
//! The core only counts: a host draws all its glasses again or none.

use super::*;

/// In the answer of a host's motion tick: a glass has to be drawn again.
pub const MOTION_GLASS_REFRESH: u32 = 1 << 30;

/// Up to this opacity a box and all in it count as not there.
pub(super) const UNSEEN_OPACITY: f32 = 0.01;

#[derive(Default)]
pub(super) struct Glasses {
    /// A box had a glass once. Until then nothing here walks the tree.
    seen: bool,
    /// How many glasses show. `None`: count again.
    shown: Option<u32>,
    refresh: bool,
}

impl Glasses {
    pub(super) fn seen(&self) -> bool {
        self.seen
    }

    /// Boxes came or went.
    pub(super) fn recount(&mut self) {
        self.shown = None;
    }

    pub(super) fn note_style(&mut self, old: &StyleComputed, new: &StyleComputed) {
        let shows = |style: &StyleComputed| (style.backdrop_blur > 0., style.display == DISPLAY_NONE, style.inherited.visibility);
        self.seen |= new.backdrop_blur > 0.;
        if shows(old) != shows(new) {
            self.shown = None;
        }
    }
}

/// Whether `style` is that of a glass with a picture. Both counts below ask this, so that they can be compared.
fn is_glass(style: &StyleComputed) -> bool {
    style.backdrop_blur > 0. && !style.is_hidden()
}

unsafe fn count_shown(node: *const Node) -> u32 {
    let style = &(*node).computed;
    if style.display == DISPLAY_NONE && !(*node).is_root {
        return 0;
    }
    let own = u32::from(is_glass(style));
    own + (*node).children.iter().map(|&child| count_shown(child)).sum::<u32>()
}

unsafe fn ancestors(node: *const Node) -> impl Iterator<Item = *const Node> {
    let parent = |n: *const Node| unsafe { (*n).parent.cast_const() };
    std::iter::successors(Some(node), move |&n| Some(parent(n)).filter(|p| !p.is_null())).skip(1)
}

/// Whether `node` lies in a box that is transparent: a closed menu that stays mounted. A glass there needs no picture.
pub unsafe fn in_unseen_box(node: *const Node) -> bool {
    ancestors(node).any(|p| unsafe { (*p).computed.opacity <= UNSEEN_OPACITY })
}

impl DocCore {
    /// Whether the next commit carries more than what a tick of the motion adds to it.
    pub(super) unsafe fn has_pending_changes(&self) -> bool {
        self.layout_state.is_dirty()
            || self.layout_state.viewport_changed(self.viewport_w, self.viewport_h)
            || (!self.root.is_null() && (*self.root).dirty != 0)
    }

    /// After a tick and before its changes are applied. `pending`: [`DocCore::has_pending_changes`] before the tick.
    pub(super) unsafe fn note_motion(&mut self, moved: impl Iterator<Item = *mut Node>, pending: bool) {
        if !self.glasses.seen || self.glasses.refresh {
            return;
        }
        if pending {
            self.glasses.refresh = true;
            return;
        }
        for node in moved {
            if node.is_null() || (*node).removed || (*node).dirty == 0 {
                continue;
            }
            let shown = *self.glasses.shown.get_or_insert_with(|| unsafe { count_shown(self.root) });
            let around = ancestors(node).filter(|&p| unsafe { is_glass(&(*p).computed) }).count() as u32;
            // A new size inside a glass can change the glass itself.
            if shown > 0 && ((*node).dirty & DIRTY_LAYOUT != 0 || around < shown) {
                self.glasses.refresh = true;
                return;
            }
        }
    }

    /// Whether a tick since the last question changed something that a glass can show.
    pub fn take_glass_refresh(&mut self) -> bool {
        std::mem::take(&mut self.glasses.refresh)
    }
}
