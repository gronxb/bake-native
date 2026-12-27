//! Predicates, ink outset math, rounded-rect geometry, and premultiplied pixel blending.

use bake_css::{BackgroundStyle, CssFilterOp, CssOutlineStyle, EffectsStyle, Rgba};
use bake_svg::{clamp_border_radii, RoundedRect, SvgRgba};

use super::BoxEffectSpec;

/// True when `bg` declares any CSS gradient (`radial-gradient`, `conic-gradient`, or
/// `linear-gradient`).
pub fn needs_gradient_image(bg: &BackgroundStyle) -> bool {
    bg.background_radial.is_some()
        || bg.background_conic.is_some()
        || bg.background_gradient.is_some()
}

/// True when `fx` requires the offscreen Skia effects rasterizer (multiple/inset/spread
/// `box-shadow`, CSS `outline`, or CSS `filter`).
pub fn has_box_effects(fx: &EffectsStyle, border_is_ring: bool) -> bool {
    let has_outline = fx.outline_style != CssOutlineStyle::None && fx.outline_width > 0.0;
    let has_filter = fx.filter.iter().any(CssFilterOp::is_supported);
    let has_shadow = if border_is_ring {
        fx.box_shadow.iter().any(|s| s.inset) || fx.box_shadow.len() > 1
    } else {
        !fx.box_shadow.is_empty()
    };
    has_outline || has_filter || has_shadow
}

/// True when `bg` declares a non-default `background-size`, `background-position` (pixel/calc
/// offset), or `background-repeat` (`no-repeat` / `repeat-x` / `repeat-y`) that full-box native
/// linear-gradient fast paths (`CAGradientLayer`, Android `LinearGradient`, GPUI
/// `linear_gradient`) cannot represent.
pub fn has_custom_gradient_layout(bg: &BackgroundStyle) -> bool {
    let non_default_size = match bg.background_size {
        bake_css::CssBackgroundSize::Cover | bake_css::CssBackgroundSize::Contain => false,
        bake_css::CssBackgroundSize::Explicit(w, h) => {
            !matches!(w, bake_css::Length::Auto | bake_css::Length::None)
                || !matches!(h, bake_css::Length::Auto | bake_css::Length::None)
        }
    };
    let is_zero_or_pct = |l: bake_css::Length| {
        matches!(
            l,
            bake_css::Length::Percent(_) | bake_css::Length::Auto | bake_css::Length::None
        ) || matches!(l, bake_css::Length::Px(v) if v == 0.0)
    };
    let non_zero_pos =
        !is_zero_or_pct(bg.background_position.x) || !is_zero_or_pct(bg.background_position.y);
    let non_default_repeat = !bg.background_repeat.x || !bg.background_repeat.y;
    non_default_size || non_zero_pos || non_default_repeat
}

/// True when a native host that already handles simple axis-aligned solid/linear fills should
/// route this box through `raster_box_effects_premul_rgba` (any box effect, radial/conic
/// gradient, sized/positioned/non-repeating gradient, >4-stop linear gradient, diagonal linear
/// gradient, or alpha-interpolated gradient).
pub fn needs_effects_or_complex_gradient(
    bg: &BackgroundStyle,
    fx: &EffectsStyle,
    border_is_ring: bool,
) -> bool {
    has_box_effects(fx, border_is_ring)
        || bg.background_radial.is_some()
        || bg.background_conic.is_some()
        || bg.background_gradient.as_ref().is_some_and(|g| {
            has_custom_gradient_layout(bg)
                || g.stops.len() > 4
                || g.stops.iter().any(|s| s.color.a < 0.999)
                || match g.direction {
                    bake_css::GradientDirection::Corner { .. } => true,
                    bake_css::GradientDirection::Angle(a) => {
                        let rem = a.rem_euclid(90.0);
                        rem > 0.5 && (90.0 - rem) > 0.5
                    }
                }
        })
}

/// Device-pixel-snapped ink outsets `[top, right, bottom, left]` in CSS px beyond the border box.
pub fn effects_outsets(fx: &EffectsStyle, scale: f32) -> [f32; 4] {
    let outline_extent = if fx.outline_style != CssOutlineStyle::None && fx.outline_width > 0.0 {
        (fx.outline_offset + fx.outline_width).max(0.0)
    } else {
        0.0
    };
    let mut raw = bake_css::ink_outsets(&fx.box_shadow, outline_extent, &fx.filter);
    // W3C Filter Effects 1 `drop-shadow` takes Gaussian sigma directly (3*sigma reach), whereas
    // `ink_outsets` uses the box-shadow `1.5*blur` convention; expand outsets so drop-shadows
    // never clip at the offscreen bitmap edge.
    for &op in &fx.filter {
        if let CssFilterOp::DropShadow(s) = op {
            let reach = (s.blur * 3.0).ceil();
            raw[0] = raw[0].max((reach - s.y).max(0.0));
            raw[1] = raw[1].max((reach + s.x).max(0.0));
            raw[2] = raw[2].max((reach + s.y).max(0.0));
            raw[3] = raw[3].max((reach - s.x).max(0.0));
        }
    }
    let s = scale.max(1.0);
    raw.map(|v| {
        if v <= 0.0 {
            0.0
        } else {
            ((v as f32 * s).ceil() + 1.0) / s
        }
    })
}

/// Device-pixel-snapped ink outsets `[top, right, bottom, left]` for `spec`, expanding to include
/// the 2 CSS px Chromium UA `:focus-visible` halo, moved by `outline-offset`, when `spec.ua_focus_ring` is set.
pub fn effects_outsets_for_spec(spec: &BoxEffectSpec, scale: f32) -> [f32; 4] {
    let mut out = effects_outsets(&spec.css_effects, scale);
    if spec.ua_focus_ring {
        let s = scale.max(1.0);
        // Rounded up by itself: an offset below 1 device px moves the ring by a whole one.
        let offset = (spec.css_effects.outline_offset.max(0.0) as f32 * s).ceil();
        let min_pad = ((2.0 * s).ceil() + offset + 1.0) / s;
        for v in &mut out {
            *v = v.max(min_pad);
        }
    }
    out
}

#[inline]
pub(super) fn svg_rgba(c: Rgba) -> SvgRgba {
    SvgRgba::new(c.r, c.g, c.b, c.a)
}

#[inline]
pub(super) fn argb_to_svg_rgba(argb: u32) -> SvgRgba {
    let a = ((argb >> 24) & 0xFF) as f64 / 255.0;
    let r = ((argb >> 16) & 0xFF) as f64 / 255.0;
    let g = ((argb >> 8) & 0xFF) as f64 / 255.0;
    let b = (argb & 0xFF) as f64 / 255.0;
    SvgRgba::new(r, g, b, a)
}

pub(super) fn adjust_shadow_radius(r: f32, spread: f32) -> f32 {
    if spread >= 0.0 {
        if r > 0.0 {
            r + spread
        } else {
            0.0
        }
    } else if r <= 0.0 {
        0.0
    } else {
        // CSS Backgrounds 3 §7.1.1 inner-radius shrink curve when spread < 0.
        let ratio = (r / -spread).min(1.0);
        let factor = 1.0 + (ratio - 1.0).powi(3);
        (r + spread * factor).max(0.0)
    }
}

pub(super) fn make_rrect(x: f32, y: f32, w: f32, h: f32, radii: [f32; 4]) -> RoundedRect {
    let r = clamp_border_radii(w.max(0.0) as f64, h.max(0.0) as f64, radii.map(f64::from))
        .map(|v| v as f32);
    RoundedRect::new(x, y, w.max(0.0), h.max(0.0), r.map(|v| (v, v)))
}

pub(super) fn padding_rrect(
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    clamped_r: [f32; 4],
    bw: [f32; 4],
) -> RoundedRect {
    let [bt, br, bb, bl] = bw.map(|v| v.max(0.0));
    RoundedRect::new(
        x + bl,
        y + bt,
        (w - bl - br).max(0.0),
        (h - bt - bb).max(0.0),
        [
            ((clamped_r[0] - bl).max(0.0), (clamped_r[0] - bt).max(0.0)),
            ((clamped_r[1] - br).max(0.0), (clamped_r[1] - bt).max(0.0)),
            ((clamped_r[2] - br).max(0.0), (clamped_r[2] - bb).max(0.0)),
            ((clamped_r[3] - bl).max(0.0), (clamped_r[3] - bb).max(0.0)),
        ],
    )
}

/// Porter-Duff source-over composite of equal-sized premultiplied RGBA8 buffers (`src` over `dst`).
pub(super) fn composite_premul_over(dst: &mut [u8], src: &[u8]) {
    for (d, s) in dst.chunks_exact_mut(4).zip(src.chunks_exact(4)) {
        let sa = s[3] as u32;
        if sa == 0 {
            continue;
        }
        let inv = 255 - sa;
        for k in 0..4 {
            d[k] = (s[k] as u32 + (d[k] as u32 * inv + 127) / 255).min(255) as u8;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_css::{CssShadow, GradientDirection, GradientStop, LinearGradient, Rare};

    #[test]
    fn shadow_radius_follows_css_backgrounds_3_curve() {
        // Positive spread leaves sharp corners sharp and expands rounded corners.
        assert_eq!(adjust_shadow_radius(0.0, 5.0), 0.0);
        assert_eq!(adjust_shadow_radius(8.0, 4.0), 12.0);
        // Negative spread when r >= -spread reduces linearly by spread.
        assert!((adjust_shadow_radius(10.0, -4.0) - 6.0).abs() < 1e-5);
        // Negative spread >= radius clamps cleanly to 0 without going negative.
        assert_eq!(adjust_shadow_radius(2.0, -4.0), 0.0);
        assert_eq!(adjust_shadow_radius(4.0, -4.0), 0.0);
        assert_eq!(adjust_shadow_radius(0.0, -4.0), 0.0);
    }

    #[test]
    fn padding_rrect_subtracts_border_widths_and_clamps_to_zero() {
        let rr = padding_rrect(
            10.0,
            20.0,
            100.0,
            50.0,
            [8.0, 4.0, 2.0, 10.0],
            [3.0, 6.0, 5.0, 4.0],
        );
        assert_eq!(rr.rect, (14.0, 23.0, 104.0, 65.0));
        assert_eq!(rr.radii[0], (4.0, 5.0));
        // Top-right horizontal radius clamps to 0, so RoundedRect normalizes the corner to sharp (0, 0).
        assert_eq!(rr.radii[1], (0.0, 0.0));
        assert_eq!(rr.radii[2], (0.0, 0.0));
        assert_eq!(rr.radii[3], (6.0, 5.0));
    }

    #[test]
    fn has_box_effects_respects_border_is_ring() {
        let mut fx = Rare::<EffectsStyle>::new();
        fx.write().box_shadow.push(CssShadow {
            x: 0.0,
            y: 2.0,
            blur: 4.0,
            spread: 0.0,
            color: Rgba::BLACK,
            inset: false,
        });
        assert!(has_box_effects(&fx, false));
        assert!(!has_box_effects(&fx, true));

        fx.write().box_shadow.push(CssShadow {
            x: 0.0,
            y: 4.0,
            blur: 8.0,
            spread: 0.0,
            color: Rgba::BLACK,
            inset: false,
        });
        assert!(has_box_effects(&fx, true));
    }

    #[test]
    fn effects_outsets_expands_for_drop_shadow_three_sigma() {
        let mut fx = Rare::<EffectsStyle>::new();
        fx.write().filter = vec![CssFilterOp::DropShadow(CssShadow {
            x: 5.0,
            y: -2.0,
            blur: 4.0,
            spread: 0.0,
            color: Rgba::BLACK,
            inset: false,
        })];
        let out = effects_outsets(&fx, 1.0);
        // reach = ceil(4*3) = 12; top = 12 - (-2) = 14 (+1 pad = 15), right = 12 + 5 = 17 (+1 = 18)
        assert_eq!(out[0], 15.0);
        assert_eq!(out[1], 18.0);
        assert_eq!(out[2], 11.0);
        assert_eq!(out[3], 8.0);
    }

    #[test]
    fn complex_gradient_predicate_detects_alpha_and_stop_count() {
        let fx = Rare::<EffectsStyle>::new();
        let mut bg = Rare::<BackgroundStyle>::new();
        bg.write().background_gradient = Some(LinearGradient {
            direction: GradientDirection::Angle(90.0),
            stops: vec![
                GradientStop {
                    color: Rgba { r: 1.0, g: 0.0, b: 0.0, a: 0.5 },
                    position: None,
                },
                GradientStop {
                    color: Rgba::WHITE,
                    position: None,
                },
            ],
        });
        assert!(needs_gradient_image(&bg));
        assert!(needs_effects_or_complex_gradient(&bg, &fx, false));
    }

    #[test]
    fn composite_premul_over_blends_semitransparent_pixels() {
        let mut dst = [0, 0, 255, 255, 10, 20, 30, 255];
        let src = [128, 0, 0, 128, 0, 0, 0, 0];
        composite_premul_over(&mut dst, &src);
        assert_eq!(&dst[0..4], &[128, 0, 127, 255]);
        assert_eq!(&dst[4..8], &[10, 20, 30, 255]);
    }
}
