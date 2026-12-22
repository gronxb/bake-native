//! Taffy uses device pixels. Document styles, host measurements and frames use CSS pixels.
use crate::style::{Dim, Frame};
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

    // Blink's AdjustRectMaybeExcludingCSSZoom scales a RectF by the f32
    // reciprocal. Direct division can move a component by one ULP. Keep
    // scroll offsets and measurement constraints on their own conversion.
    pub(super) fn logical_frame(self, layout: &taffy::Layout) -> Frame {
        let inverse = self.0.recip();
        Frame {
            x: layout.location.x * inverse,
            y: layout.location.y * inverse,
            w: layout.size.width * inverse,
            h: layout.size.height * inverse,
        }
    }

    pub(super) fn dim(self, value: Dim) -> Dim {
        match value {
            Dim::Point(px) => Dim::Point(self.device(px)),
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
