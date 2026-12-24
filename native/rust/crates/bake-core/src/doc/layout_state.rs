use super::DocCore;
use crate::style::Frame;

/// The place in the page and the size that `frame` gives inside a parent at `origin`, without scrolling and transforms.
pub(super) fn page_box(origin: (f64, f64), frame: Frame) -> ((f64, f64), (f32, f32)) {
    ((origin.0 + f64::from(frame.x), origin.1 + f64::from(frame.y)), (frame.w, frame.h))
}

impl DocCore {
    /// `in_page`: the place in the page or the size changed. `in_parent`: the place inside the parent or the size.
    pub(super) fn note_layout_box(&mut self, handlers: u32, in_page: bool, in_parent: bool) {
        use crate::style_keys::{HANDLER_LAYOUT, HANDLER_PARENT_LAYOUT};
        if in_page && handlers & HANDLER_LAYOUT != 0 || in_parent && handlers & HANDLER_PARENT_LAYOUT != 0 {
            self.layout_changes = self.layout_changes.wrapping_add(1);
        }
    }

    /// Grows with each change of a box that JS observes. Nobody resets it, so JS sees by two looks whether the calls in
    /// between changed a box, whoever committed.
    pub fn layout_changes(&self) -> u32 {
        self.layout_changes
    }

    /// Whether a commit changed a box that JS observes, once. The host asks after its own commit and
    /// then sends one `layout` event with key 0. A JS commit takes the answer itself: JS reads its
    /// boxes after each of its commits.
    pub fn take_layout_report(&mut self) -> bool {
        std::mem::replace(&mut self.layout_reported, self.layout_changes) != self.layout_changes
    }

    /// Whether `take_layout_report` has something to give.
    pub fn has_layout_report(&self) -> bool {
        self.layout_reported != self.layout_changes
    }
}

/// The host may resize the viewport before the next commit. Only a completed layout
/// updates the size used by motion, layout dumps and the clean-commit fast path.
pub(super) struct LayoutState {
    last_size: (f32, f32),
    dirty: bool,
    has_anchored: bool,
}

impl LayoutState {
    pub(super) fn new() -> Self {
        Self { last_size: (-1.0, -1.0), dirty: true, has_anchored: false }
    }

    pub(super) fn invalidate(&mut self) {
        self.dirty = true;
    }

    pub(super) fn is_dirty(&self) -> bool {
        self.dirty
    }

    pub(super) fn viewport_changed(&self, w: f32, h: f32) -> bool {
        (self.last_size.0 - w).abs() > f32::EPSILON || (self.last_size.1 - h).abs() > f32::EPSILON
    }

    pub(super) fn measured_size(&self, w: f32, h: f32) -> (f32, f32) {
        let (lw, lh) = self.last_size;
        (if lw > 0.0 { lw } else { w }, if lh > 0.0 { lh } else { h })
    }

    pub(super) fn finish(&mut self, w: f32, h: f32) {
        self.last_size = (w, h);
        self.dirty = false;
    }

    pub(super) fn set_has_anchored(&mut self, anchored: bool) {
        self.has_anchored = anchored;
    }

    pub(super) fn on_scroll(&mut self) {
        // An anchored box follows its anchor as it scrolls.
        self.dirty |= self.has_anchored;
    }
}
