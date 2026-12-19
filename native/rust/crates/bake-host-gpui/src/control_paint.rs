//! Non-text form controls in the GPUI scene.
use crate::element::argb_to_hsla;
use bake_core::controls::{ControlKind, ControlState};
use gpui::{BorderStyle, Bounds, Corners, Edges, Pixels, Window, point, px, quad, size};

pub(crate) fn argb(c: bake_css::Rgba) -> u32 {
    u32::from_be_bytes([c.a, c.r, c.g, c.b].map(|v| (v * 255.0).round() as u8))
}

pub(crate) fn fraction(control: &ControlState, max_attr: Option<&str>) -> f32 {
    let (min, max) = match control.kind {
        ControlKind::Slider => (control.min, if max_attr.is_some() { control.max } else { 100.0 }),
        ControlKind::Progress => (0.0, if control.max > 0.0 { control.max } else { 1.0 }),
        ControlKind::Meter => (control.min, control.max),
        _ => return 0.0,
    };
    if max <= min || !min.is_finite() || !max.is_finite() {
        return 0.0;
    }
    let value = control.value.parse::<f64>().ok().filter(|v| v.is_finite()).unwrap_or_else(|| {
        if control.kind == ControlKind::Slider { min + (max - min) * 0.5 } else { 0.0 }
    });
    ((value - min) / (max - min)).clamp(0.0, 1.0) as f32
}

fn luminance(color: u32) -> f32 {
    let channel = |v: u8| {
        let c = f32::from(v) / 255.0;
        if c <= 0.04045 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) }
    };
    let [_, red, green, blue] = color.to_be_bytes();
    0.2126 * channel(red) + 0.7152 * channel(green) + 0.0722 * channel(blue)
}

pub(crate) fn contrasting_ink(fill: u32) -> u32 {
    if 1.05 / (luminance(fill) + 0.05) >= 3.0 { 0xffffffff } else { 0xff000000 }
}

pub(crate) fn paint_track(
    window: &mut Window,
    bounds: Bounds<Pixels>,
    kind: ControlKind,
    fraction: f32,
    accent: u32,
    dark: bool,
    opacity: f32,
) {
    let width = f32::from(bounds.size.width);
    let height = f32::from(bounds.size.height);
    let slider = kind == ControlKind::Slider;
    let thumb = if slider { 16.0_f32.min(width).min(height) } else { 0.0 };
    let track_height = height.min(8.0);
    let color = if kind == ControlKind::Meter { 0xff107c10 } else { accent };
    // Switch the unfilled track when the accent lacks 3:1 contrast against its surface.
    let light = 0xffefefef;
    let dark_track = 0xff3b3b3b;
    let lum = luminance(color) + 0.05;
    let track = if (luminance(light) + 0.05) / lum < 3.0 || (dark && lum / (luminance(dark_track) + 0.05) >= 3.0) {
        dark_track
    } else {
        light
    };
    let center = thumb * 0.5 + (width - thumb) * fraction;
    let mut paint = |x, w: f32, h: f32, fill, border| {
        if w <= 0.0 || h <= 0.0 {
            return;
        }
        window.paint_quad(quad(
            Bounds {
                origin: bounds.origin + point(px(x), px((height - h) * 0.5)),
                size: size(px(w), px(h)),
            },
            Corners::all(px(h * 0.5)),
            argb_to_hsla(fill, opacity),
            Edges::all(px(if border { 1.0 } else { 0.0 })),
            argb_to_hsla(0xff767676, opacity),
            BorderStyle::Solid,
        ));
    };
    paint(0.0, width, track_height, track, true);
    paint(0.0, center, track_height, color, false);
    if slider {
        paint(center - thumb * 0.5, thumb, thumb, color, false);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slider_handles_a_zero_upper_bound_and_defaults_to_the_midpoint() {
        let mut slider = ControlState { kind: ControlKind::Slider, ..Default::default() };
        assert_eq!(fraction(&slider, None), 0.5);
        slider.value = "25".into();
        assert_eq!(fraction(&slider, None), 0.25);
        slider.min = -20.0;
        slider.value = "-5".into();
        assert_eq!(fraction(&slider, Some("0")), 0.75);
        slider.value = "NaN".into();
        assert_eq!(fraction(&slider, Some("0")), 0.5);
    }

    #[test]
    fn progress_and_meter_use_different_lower_bounds_and_clamp_values() {
        let mut control = ControlState {
            kind: ControlKind::Progress, value: "60".into(), min: 20.0, max: 100.0, ..Default::default()
        };
        assert_eq!(fraction(&control, Some("100")), 0.6);
        control.kind = ControlKind::Meter;
        assert_eq!(fraction(&control, Some("100")), 0.5);
        control.value = "120".into();
        assert_eq!(fraction(&control, Some("100")), 1.0);
        control.value.clear();
        assert_eq!(fraction(&control, Some("100")), 0.0);
    }
}
