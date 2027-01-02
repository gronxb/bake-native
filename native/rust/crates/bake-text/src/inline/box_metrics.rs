//! The vertical metrics of a box on a line, and rounding to layout units, as Blink does both.
use crate::backend::FontMetrics;
use crate::style::{LineHeight, TextStyle, baseline_offset, round_device};

/// Vertical metrics of a font in a box (Blink's rounding).
#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) struct BoxMetrics {
    /// Font ascent / descent rounded to whole px (text content area).
    pub(super) ascent: f64,
    pub(super) descent: f64,
    /// Layout bounds above / below the baseline (half-leading included).
    pub(super) above: f64,
    pub(super) below: f64,
    pub(super) line_height: f64,
    /// Half the x-height, rounded to the layout unit.
    pub(super) half_x_height: f64,
    pub(super) font_size: f64,
    /// Device px per CSS px ([`TextStyle::scale`]): Blink's vertical-align offsets are device-px
    /// LayoutUnits.
    pub(super) scale: f64,
}

pub(super) fn layout_unit_floor(v: f64) -> f64 {
    (v * 64.0).floor() / 64.0
}

pub(super) fn layout_unit_round(v: f64) -> f64 {
    (v * 64.0).round() / 64.0
}

/// LayoutUnit division by an integer (truncates toward zero in 1/64 units).
pub(super) fn layout_unit_div(v: f64, d: f64) -> f64 {
    ((v * 64.0).round() / d).trunc() / 64.0
}

/// `f` applied in device px at `scale` (Blink's LayoutUnits are device-px units there), in CSS px.
pub(super) fn at_scale(scale: f64, v: f64, f: impl Fn(f64) -> f64) -> f64 {
    if scale == 1.0 || !(scale > 0.0) { f(v) } else { f(v * scale) / scale }
}

impl BoxMetrics {
    pub(super) fn new(m: &FontMetrics, x_height: Option<f64>, style: &TextStyle, line_height: &LineHeight) -> BoxMetrics {
        // `m`: TextBackend::device_font_metrics, rounded at the style's scale as Blink rounds them.
        let scale = style.scale;
        let ascent = round_device(m.ascent, scale);
        let descent = round_device(m.descent, scale);
        let lh = line_height.used_at(style.font_size, scale).unwrap_or(m.normal_line_height);
        // Blink (LayoutNG CalculateLeadingSpace): the half-leading above is floored to whole
        // (device) px.
        let above = baseline_offset(lh, ascent, descent, scale);
        // A backend without x-height (TextBackend::x_height; every platform backend has one):
        // half the font size.
        let x_height = x_height.unwrap_or(style.font_size / 2.0);
        let half_x_height = at_scale(scale, x_height, |v| layout_unit_round(v / 2.0));
        BoxMetrics { ascent, descent, above, below: lh - above, line_height: lh, half_x_height, font_size: style.font_size, scale }
    }
}
