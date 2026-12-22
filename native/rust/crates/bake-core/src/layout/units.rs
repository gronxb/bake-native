//! Taffy uses device pixels. Document styles, host measurements and frames use CSS pixels.
use super::TaffyLayout;
use crate::node::Node;
use crate::style::{Dim, Frame, Transform2D};
use bake_css::Length;

#[derive(Clone, Copy)]
pub(crate) struct LayoutScale(pub(crate) f32);

impl LayoutScale {
    pub(super) fn device(self, px: f32) -> f32 {
        px * self.0
    }

    // Chromium 159.0.8154.6, core/layout/adjust_for_absolute_zoom.h:116-127.
    // Scroll offsets divide, as do our host frames and measurement constraints.
    // JS reads scale the completed device rectangle by a single f32 reciprocal.
    pub(super) fn logical(self, px: f32) -> f32 {
        px / self.0
    }

    fn client_rect(self, rect: Frame) -> Frame {
        let inverse = self.0.recip();
        Frame {
            x: rect.x * inverse,
            y: rect.y * inverse,
            w: rect.w * inverse,
            h: rect.h * inverse,
        }
    }

    // Blink zooms CSS px in f32, then truncates a fixed length to device LayoutUnits.
    // Non-zero percentages are still unresolved until the containing size is known.
    pub(super) fn fixed(self, px: f32) -> f32 {
        let units = (self.device(px) * 64.0).trunc();
        if units == 0.0 { 0.0 } else { units / 64.0 }
    }

    pub(super) fn size(self, value: Dim) -> Dim {
        match value {
            Dim::Point(px) | Dim::Calc(px, 0.0) => Dim::Point(self.fixed(px.max(0.0))),
            other => self.dim(other),
        }
    }

    pub(super) fn dim(self, value: Dim) -> Dim {
        match value {
            Dim::Point(px) | Dim::Calc(px, 0.0) => Dim::Point(self.fixed(px)),
            Dim::Calc(px, pct) => Dim::Calc(self.device(px), pct),
            Dim::Math(id) => Dim::Math(id.for_layout_scale(self.0)),
            other => other,
        }
    }

    pub(super) fn track(self, value: Length) -> Length {
        match value {
            Length::Px(px) => Length::Px(px * f64::from(self.0)),
            Length::Calc { px, percent } => Length::Calc { px: px * f64::from(self.0), percent },
            Length::Math(id) => Length::Math(id.for_layout_scale(self.0)),
            other => other,
        }
    }
}

// Host geometry is already in CSS pixels. Compose JS rectangles in device
// pixels to avoid losing precision both within a box and across its ancestors.
#[derive(Clone, Copy)]
pub(crate) struct RectSpace<'a>(Option<&'a TaffyLayout>);

impl<'a> RectSpace<'a> {
    pub(crate) const HOST: Self = Self(None);

    pub(crate) fn client(layout: &'a TaffyLayout) -> Self {
        match layout.frame_scale.0 {
            1.0 | 2.0 => Self::HOST,
            _ => Self(Some(layout)),
        }
    }

    pub(crate) fn length(self, css: f32) -> f32 {
        self.0.map_or(css, |layout| layout.frame_scale.device(css))
    }

    pub(crate) fn transform(self, mut tf: Transform2D) -> Transform2D {
        tf.tx = self.length(tf.tx);
        tf.ty = self.length(tf.ty);
        tf
    }

    pub(crate) fn frame(self, node: &Node) -> Frame {
        let Some(css) = node.applied.frame else { return Frame::default() };
        let Some(layout) = self.0 else { return css };
        let scale = layout.frame_scale;
        // A divided float need not round-trip (61 / 2.625 * 2.625 < 61).
        // Use the raw component only if it still describes the applied box.
        // Reparented offsets, overrides and the root viewport can differ.
        let raw = layout.tree.layout(node.layout_id).ok();
        let device = |value: f32, original: Option<f32>| {
            original.filter(|&px| scale.logical(px) == value).unwrap_or_else(|| scale.device(value))
        };
        Frame {
            x: device(css.x, raw.map(|l| l.location.x)),
            y: device(css.y, raw.map(|l| l.location.y)),
            w: device(css.w, raw.map(|l| l.size.width)),
            h: device(css.h, raw.map(|l| l.size.height)),
        }
    }

    pub(crate) fn finish(self, rect: Frame) -> Frame {
        self.0.map_or(rect, |layout| layout.frame_scale.client_rect(rect))
    }
}
