//! Core writes one local span and one incoming link per retained slot. The
//! renderer borrows the words for a visit. Only subtree properties change
//! during a direct frame.
use super::{GpuiRetainedView, GpuiViewId};
pub use bake_core::paint_effects::display::{BoxPaint, PaintList};
use bake_host::{ResolvedVisual, paint::*};

#[derive(Debug, Default)]
pub(super) struct SlotPaint {
    pub link: PaintItem,
    pub span: PaintSpan,
    pub words: Vec<u32>,
}

#[derive(Debug)]
pub struct LayerProperties {
    pub opacity: f32,
    pub filter_blur: f32,
    pub overflow_clip: bool,
    pub background_clip: u8,
    pub border_is_ring: bool,
}

impl From<&ResolvedVisual> for LayerProperties {
    fn from(v: &ResolvedVisual) -> Self {
        Self {
            opacity: v.opacity,
            filter_blur: v.filter_blur,
            overflow_clip: v.overflow_clip,
            background_clip: v.background_clip,
            border_is_ring: v.border_curve & 2 != 0,
        }
    }
}

impl GpuiRetainedView {
    pub fn is_flat(&self) -> bool {
        self.paint.span.flat
    }

    pub fn paint_list(&self) -> Option<PaintList<'_>> {
        PaintList::borrow(self.paint.span, &self.paint.words)
    }

    pub fn paint_link(&self) -> &PaintItem {
        &self.paint.link
    }
}

impl GpuiViewId {
    pub fn from_link(link: &PaintItem) -> Option<Self> {
        if !matches!(link.tag, TEXT | IMAGE | DRAW_VIEW) {
            return None;
        }
        let slot = join(link.payload[0], link.payload[1]);
        usize::try_from(slot).ok().map(Self)
    }
}

pub(crate) fn join(low: u32, high: u32) -> u64 {
    u64::from(low) | (u64::from(high) << 32)
}
