use super::DocCore;
use crate::style::Frame;

/// The laid-out box of a node: its place in the page and its size, without scrolling and transforms.
/// `None` before its first layout.
pub(super) type PageBox = Option<((f32, f32), (f32, f32))>;

/// The box that `frame` gives inside a parent at `origin`.
pub(super) fn page_box(origin: (f32, f32), frame: Frame) -> ((f32, f32), (f32, f32)) {
    ((origin.0 + frame.x, origin.1 + frame.y), (frame.w, frame.h))
}

impl DocCore {
    pub(super) fn note_layout_box(&mut self, handlers: u32, old: PageBox, new: PageBox) {
        self.layout_report |= handlers & crate::style_keys::HANDLER_LAYOUT != 0 && old != new;
    }

    /// Whether a commit changed a box that JS observes, once. The host asks after its own commit and
    /// then sends one `layout` event with key 0. A JS commit takes the answer itself: JS reads its
    /// boxes after each of its commits.
    pub fn take_layout_report(&mut self) -> bool {
        std::mem::take(&mut self.layout_report)
    }

    /// Whether `take_layout_report` has something to give.
    pub fn has_layout_report(&self) -> bool {
        self.layout_report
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
