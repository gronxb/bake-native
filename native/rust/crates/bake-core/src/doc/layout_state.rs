/// The host may resize the viewport or change display scale (`dpr`) before the next commit.
/// Only a completed layout updates the size/scale used by motion, layout dumps, and the
/// clean-commit fast path.
pub(super) struct LayoutState {
    last_size: (f32, f32),
    last_dpr: f32,
    dirty: bool,
    has_anchored: bool,
}

impl LayoutState {
    pub(super) fn new() -> Self {
        Self { last_size: (-1.0, -1.0), last_dpr: -1.0, dirty: true, has_anchored: false }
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

    #[inline]
    pub(super) fn dpr_changed(&self, dpr: f32) -> bool {
        self.last_dpr > 0.0 && (self.last_dpr - dpr).abs() > f32::EPSILON
    }

    pub(super) fn measured_size(&self, w: f32, h: f32) -> (f32, f32) {
        let (lw, lh) = self.last_size;
        (if lw > 0.0 { lw } else { w }, if lh > 0.0 { lh } else { h })
    }

    pub(super) fn finish(&mut self, w: f32, h: f32, dpr: f32) {
        self.last_size = (w, h);
        self.last_dpr = dpr;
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
