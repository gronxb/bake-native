//! Taffy uses device pixels. Document styles, host measurements and frames use CSS pixels.
use crate::style::Dim;
use bake_css::Length;

#[derive(Clone, Copy)]
pub(crate) struct LayoutScale(pub(crate) f32);

impl LayoutScale {
    pub(super) fn device(self, px: f32) -> f32 {
        px * self.0
    }

    pub(super) fn logical(self, px: f32) -> f32 {
        px / self.0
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
