//! Pure color, geometry, radius clamping, object-fit, baseline alignment, and focus-ring math
//! for `BakeGpuiRootElement`. Testable directly without a GPUI window.

use bake_core::style::Transform2D;
use gpui::{Bounds, Corners, FontWeight, GlyphId, Hsla, PathBuilder, Pixels, Point, point, px, rgba, size};

#[inline]
pub fn preblend_argb_over_backdrop(fg_argb: u32, backdrop_argb: u32, group_opacity: f32) -> u32 {
    let p = group_opacity.clamp(0.0, 1.0);
    let q = 1.0 - p;
    let a = (fg_argb >> 24) & 0xFF;
    let fr = ((fg_argb >> 16) & 0xFF) as f32;
    let fg = ((fg_argb >> 8) & 0xFF) as f32;
    let fb = (fg_argb & 0xFF) as f32;
    let br = ((backdrop_argb >> 16) & 0xFF) as f32;
    let bg = ((backdrop_argb >> 8) & 0xFF) as f32;
    let bb = (backdrop_argb & 0xFF) as f32;
    let r = (p * fr + q * br).round().clamp(0.0, 255.0) as u32;
    let g = (p * fg + q * bg).round().clamp(0.0, 255.0) as u32;
    let b = (p * fb + q * bb).round().clamp(0.0, 255.0) as u32;
    (a << 24) | (r << 16) | (g << 8) | b
}

#[inline]
pub(crate) fn argb_to_hsla(argb: u32, opacity: f32) -> Hsla {
    let a = ((argb >> 24) & 0xFF) as f32 / 255.0 * opacity;
    let r = (argb >> 16) & 0xFF;
    let g = (argb >> 8) & 0xFF;
    let b = argb & 0xFF;
    let rgba_u32 = (r << 24) | (g << 16) | (b << 8) | ((a.clamp(0.0, 1.0) * 255.0).round() as u32);
    rgba(rgba_u32).into()
}

#[inline]
pub(super) fn argb_to_u32_with_opacity(argb: u32, opacity: f32) -> u32 {
    let a = ((((argb >> 24) & 0xFF) as f32) * opacity).round().clamp(0.0, 255.0) as u32;
    (argb & 0x00FF_FFFF) | (a << 24)
}

#[inline]
pub(crate) fn font_weight_from_u16(w: u16) -> FontWeight {
    match w {
        0..=150 => FontWeight::THIN,
        151..=250 => FontWeight::EXTRA_LIGHT,
        251..=350 => FontWeight::LIGHT,
        351..=450 => FontWeight::NORMAL,
        451..=550 => FontWeight::MEDIUM,
        551..=650 => FontWeight::SEMIBOLD,
        651..=750 => FontWeight::BOLD,
        751..=850 => FontWeight::EXTRA_BOLD,
        _ => FontWeight::BLACK,
    }
}

/// Maps CSS `font-weight` to GPUI's `FontWeight` for `family`.
///
/// On macOS, `zed-font-kit`'s CoreText weight table maps `NSFontWeightMedium` (`0.23`) to CSS
/// `530.0` (putting `500` at `0.20`), so querying `Weight(500.0)` triggers CSS Fonts's
/// `450..=500 -> prefer 400` rule and silently falls back to SF Pro Regular (`400`). Passing
/// `530.0` for `451..=550` on macOS's `.SystemUIFont` / `.AppleSystemUIFont` selects SF Pro
/// Medium directly.
#[inline]
pub(crate) fn font_weight_for_gpui_family(w: u16, family: &str) -> FontWeight {
    let base = font_weight_from_u16(w);
    #[cfg(target_os = "macos")]
    if base == FontWeight::MEDIUM && matches!(family, ".SystemUIFont" | ".AppleSystemUIFont") {
        return FontWeight(530.0);
    }
    #[cfg(not(target_os = "macos"))]
    let _ = family;
    base
}

pub(super) fn inset_bounds(b: Bounds<Pixels>, insets: [f32; 4]) -> Bounds<Pixels> {
    let bw: f32 = b.size.width.into();
    let bh: f32 = b.size.height.into();
    // The text line can extend above and below the inline box. Its vertical
    // insets include signed half-leading from the core's line_box_frame.
    let t = insets[0];
    let r = insets[1].max(0.0);
    let bot = insets[2];
    let l = insets[3].max(0.0);
    Bounds {
        origin: point(b.origin.x + px(l), b.origin.y + px(t)),
        size: size(px((bw - l - r).max(0.0)), px((bh - t - bot).max(0.0))),
    }
}

pub(crate) fn clamp_css_radii(r: [f32; 4], w: f32, h: f32) -> [f32; 4] {
    if w <= 0.0 || h <= 0.0 {
        return [0.0; 4];
    }
    let cap = w.max(h);
    let mut out = [
        if r[0].is_finite() { r[0].clamp(0.0, cap) } else { cap },
        if r[1].is_finite() { r[1].clamp(0.0, cap) } else { cap },
        if r[2].is_finite() { r[2].clamp(0.0, cap) } else { cap },
        if r[3].is_finite() { r[3].clamp(0.0, cap) } else { cap },
    ];
    let mut scale = 1.0f32;
    let top = out[0] + out[1];
    if top > w {
        scale = scale.min(w / top);
    }
    let bot = out[2] + out[3];
    if bot > w {
        scale = scale.min(w / bot);
    }
    let left = out[0] + out[3];
    if left > h {
        scale = scale.min(h / left);
    }
    let right = out[1] + out[2];
    if right > h {
        scale = scale.min(h / right);
    }
    if scale < 1.0 {
        for v in &mut out {
            *v *= scale;
        }
    }
    out
}

pub(super) fn inset_corners(c: Corners<Pixels>, insets: [f32; 4]) -> Corners<Pixels> {
    let [t, r, b, l] = insets.map(|v| v.max(0.0));
    Corners {
        top_left: px((f32::from(c.top_left) - t.max(l)).max(0.0)),
        top_right: px((f32::from(c.top_right) - t.max(r)).max(0.0)),
        bottom_right: px((f32::from(c.bottom_right) - b.max(r)).max(0.0)),
        bottom_left: px((f32::from(c.bottom_left) - b.max(l)).max(0.0)),
    }
}

pub(crate) fn compute_object_fit_box(
    nat_w: f32,
    nat_h: f32,
    cw: f32,
    ch: f32,
    object_fit: u8,
    pos_x_pct: f32,
    pos_x_px: f32,
    pos_y_pct: f32,
    pos_y_px: f32,
) -> (f32, f32, f32, f32) {
    let nw = nat_w.max(1.0);
    let nh = nat_h.max(1.0);
    let (dw, dh) = match object_fit {
        // contain
        1 => {
            let s = (cw / nw).min(ch / nh);
            (nw * s, nh * s)
        }
        // fill
        2 => (cw, ch),
        // none
        3 => (nw, nh),
        // scale-down
        4 => {
            let s = 1.0f32.min((cw / nw).min(ch / nh));
            (nw * s, nh * s)
        }
        // cover (0 / default)
        _ => {
            let s = (cw / nw).max(ch / nh);
            (nw * s, nh * s)
        }
    };
    let dx = (cw - dw) * pos_x_pct + pos_x_px;
    let dy = (ch - dh) * pos_y_pct + pos_y_px;
    (dx, dy, dw, dh)
}

pub(super) fn map_transformed_pt(origin: Point<Pixels>, t: Transform2D, x: f32, y: f32) -> Point<Pixels> {
    let wx = t.a * x + t.c * y + t.tx;
    let wy = t.b * x + t.d * y + t.ty;
    point(origin.x + px(wx), origin.y + px(wy))
}

/// Elliptical corner radii (tl, tr, br, bl, each [horizontal, vertical]) scaled down together
/// until adjacent radii fit each side (CSS Backgrounds 3 §5.5).
pub(super) fn clamp_css_radii_xy(r: [[f32; 2]; 4], w: f32, h: f32) -> [[f32; 2]; 4] {
    if w <= 0.0 || h <= 0.0 {
        return [[0.0; 2]; 4];
    }
    let r = r.map(|c| c.map(|v| if v.is_finite() { v.max(0.0) } else { w.max(h) }));
    let fit = |len: f32, sum: f32| if sum > len { len / sum } else { 1.0 };
    let scale = fit(w, r[0][0] + r[1][0])
        .min(fit(w, r[3][0] + r[2][0]))
        .min(fit(h, r[0][1] + r[3][1]))
        .min(fit(h, r[1][1] + r[2][1]));
    r.map(|c| c.map(|v| v * scale))
}

/// The rounded rect `w` x `h` at local `at` (x, y) of a transformed box, as a path.
pub(super) fn build_transformed_rect_path(
    origin: Point<Pixels>,
    at: (f32, f32),
    w: f32,
    h: f32,
    radii: [f32; 4],
    t: Transform2D,
    stroke_width: Option<f32>,
) -> Option<gpui::Path<Pixels>> {
    build_transformed_ellipse_rect_path(origin, at, w, h, radii.map(|r| [r, r]), t, stroke_width)
}

/// The rect `w` x `h` at local `at` (x, y) of a transformed box with elliptical corners (tl, tr,
/// br, bl, each [horizontal, vertical] radius), as a path.
pub(super) fn build_transformed_ellipse_rect_path(
    origin: Point<Pixels>,
    at: (f32, f32),
    w: f32,
    h: f32,
    radii: [[f32; 2]; 4],
    t: Transform2D,
    stroke_width: Option<f32>,
) -> Option<gpui::Path<Pixels>> {
    if w <= 0.1 || h <= 0.1 {
        return None;
    }
    let [[tlx, tly], [trx, try_], [brx, bry], [blx, bly]] = clamp_css_radii_xy(radii, w, h);
    let mut pb = match stroke_width {
        Some(sw) => PathBuilder::stroke(px(sw)),
        None => PathBuilder::fill(),
    };
    let pt = |x: f32, y: f32| map_transformed_pt(origin, t, at.0 + x, at.1 + y);
    // A quarter ellipse as one cubic: control points at K of each radius from the end points.
    const K: f32 = 0.552_284_8;

    pb.move_to(pt(tlx, 0.0));
    pb.line_to(pt(w - trx, 0.0));
    if trx > 0.0 && try_ > 0.0 {
        pb.cubic_bezier_to(pt(w, try_), pt(w - trx * (1.0 - K), 0.0), pt(w, try_ * (1.0 - K)));
    }
    pb.line_to(pt(w, h - bry));
    if brx > 0.0 && bry > 0.0 {
        pb.cubic_bezier_to(pt(w - brx, h), pt(w, h - bry * (1.0 - K)), pt(w - brx * (1.0 - K), h));
    }
    pb.line_to(pt(blx, h));
    if blx > 0.0 && bly > 0.0 {
        pb.cubic_bezier_to(pt(0.0, h - bly), pt(blx * (1.0 - K), h), pt(0.0, h - bly * (1.0 - K)));
    }
    pb.line_to(pt(0.0, tly));
    if tlx > 0.0 && tly > 0.0 {
        pb.cubic_bezier_to(pt(tlx, 0.0), pt(0.0, tly * (1.0 - K)), pt(tlx * (1.0 - K), 0.0));
    }
    pb.close();
    pb.build().ok()
}

/// Transparent background carrying `bc`'s RGB so GPUI's `quad_fragment` shader
/// (`mix(background_color, over(background_color, border_color), inner_aa)`) does not blend RGB
/// toward black along anti-aliased inner rounded corners.
#[inline]
pub fn border_only_quad_bg(bc: Hsla) -> Hsla {
    Hsla { a: 0.0, ..bc }
}

/// Outer bounds and corner radii for a CSS spread-only `box-shadow` (Tailwind `ring-*`):
/// expands outward by `[top, right, bottom, left]` and adds the adjacent spread width to each
/// non-zero corner radius (CSS Backgrounds & Borders 3 §7.1).
pub fn ring_quad_bounds_and_corners(
    bounds: Bounds<Pixels>,
    clamped_r: [f32; 4],
    widths: [f32; 4],
) -> (Bounds<Pixels>, Corners<Pixels>) {
    let [t, r, b, l] = widths.map(|w| w.max(0.0));
    let ring_bounds = Bounds {
        origin: point(bounds.origin.x - px(l), bounds.origin.y - px(t)),
        size: size(bounds.size.width + px(l + r), bounds.size.height + px(t + b)),
    };
    let spread = |rad: f32, wa: f32, wb: f32| -> Pixels {
        if rad > 0.0 { px(rad + wa.max(wb)) } else { px(0.0) }
    };
    let ring_corners = Corners {
        top_left: spread(clamped_r[0], t, l),
        top_right: spread(clamped_r[1], t, r),
        bottom_right: spread(clamped_r[2], b, r),
        bottom_left: spread(clamped_r[3], b, l),
    };
    (ring_bounds, ring_corners)
}

/// Compute the `origin.y` passed to `ShapedLine::paint(_, lh, ...)` so GPUI places the baseline
/// at Blink's exact device-pixel baseline (`round_device(y_line_top + half_leading_above + asc_r)`).
pub fn blink_aligned_paint_y(
    y_line_top: f32,
    lh: f32,
    font_asc: f32,
    font_desc: f32,
    shaped_asc: f32,
    shaped_desc: f32,
    scale: f32,
) -> f32 {
    let s = if scale > 0.0 && scale.is_finite() { scale as f64 } else { 1.0 };
    let asc_r = bake_text::round_device(f64::from(font_asc.abs()), s) as f32;
    let desc_r = bake_text::round_device(f64::from(font_desc.abs()), s) as f32;
    let content_area = asc_r + desc_r;
    let above = bake_core::doc::half_leading_above(lh - content_area, s as f32);
    let target_baseline = bake_text::round_device(f64::from(y_line_top + above + asc_r), s) as f32;
    let gpui_baseline = (lh + shaped_asc - shaped_desc) * 0.5;
    target_baseline - gpui_baseline + (1.0 / (1024.0 * s as f32))
}

/// Construct a `gpui::GlyphId` (`#[repr(C)] pub struct GlyphId(pub(crate) u32)`) from a raw
/// OpenType `cmap` glyph index so macOS inserted ellipses can bypass CoreText's mandatory `en`
/// `locl` substitution and match Blink's Common-script ellipsis glyph.
#[inline]
pub(crate) fn raw_glyph_id(gid: u32) -> GlyphId {
    const _: () = assert!(
        std::mem::size_of::<GlyphId>() == std::mem::size_of::<u32>()
            && std::mem::align_of::<GlyphId>() == std::mem::align_of::<u32>()
    );
    // SAFETY: `gpui::GlyphId` is `#[repr(C)] struct GlyphId(u32)` (verified by const assert above).
    unsafe { std::mem::transmute::<u32, GlyphId>(gid) }
}

/// Compute a glyph's horizontal position when CSS `letter-spacing` is non-zero while preserving
/// full CoreText/DirectWrite shaping (including `GPOS` kerning pairs like `Ac` in `"Accordion"`).
pub(crate) fn letter_spaced_glyph_x(
    text: &str,
    glyph_byte_index: usize,
    shaped_x: f32,
    letter_spacing: f32,
) -> f32 {
    let clamped = glyph_byte_index.min(text.len());
    let char_idx = text[..clamped].chars().count();
    shaped_x + letter_spacing * (char_idx as f32)
}

/// Compensate for GPUI 0.2.2's linear sRGB (`BGRA8Unorm`) blending of `kCGImageAlphaOnly`
/// monochrome glyph masks on macOS when painting light text over a darker background.
pub(crate) fn light_on_dark_gamma_boost(fg_argb: u32, bg_argb: u32) -> f32 {
    let srgb_lum = |argb: u32| -> f32 {
        let r = ((argb >> 16) & 0xFF) as f32 / 255.0;
        let g = ((argb >> 8) & 0xFF) as f32 / 255.0;
        let b = (argb & 0xFF) as f32 / 255.0;
        0.2126 * r + 0.7152 * g + 0.0722 * b
    };
    let l_fg = srgb_lum(fg_argb);
    let l_bg = srgb_lum(bg_argb);
    let diff = l_fg - l_bg;
    if diff <= 0.15 {
        return 0.0;
    }
    let out_gamma = (0.5 * l_fg * l_fg + 0.5 * l_bg * l_bg).sqrt();
    let out_lin = 0.5 * (l_fg + l_bg);
    let delta_c = ((out_gamma - out_lin) / diff).max(0.0);
    (delta_c * 2.8).clamp(0.0, 0.55)
}

pub(crate) fn snapped_box(bounds: Bounds<Pixels>, scale: f32) -> Bounds<Pixels> {
    let snap = |v: Pixels| px(bake_core::doc::snap_edge(f32::from(v), scale));
    let start = bounds.origin.map(snap);
    let end = bounds.bottom_right().map(snap);
    Bounds { origin: start, size: size(end.x - start.x, end.y - start.y) }
}

pub(super) fn subpixel_rounded(b: Bounds<Pixels>, s: f32) -> (Bounds<Pixels>, u8, u8) {
    let s = s.max(1.0);
    let qx = (f32::from(b.origin.x) * s * 4.0).round() as i32;
    let qy = (f32::from(b.origin.y) * s * 4.0).round() as i32;
    let sub_x = qx.rem_euclid(4) as u8;
    let sub_y = qy.rem_euclid(4) as u8;
    if sub_x == 0 && sub_y == 0 {
        return (b, 0, 0);
    }
    let ox = (qx - sub_x as i32) as f32 / (4.0 * s);
    let oy = (qy - sub_y as i32) as f32 / (4.0 * s);
    let pw = if sub_x > 0 { 1.0 / s } else { 0.0 };
    let ph = if sub_y > 0 { 1.0 / s } else { 0.0 };
    (
        Bounds {
            origin: point(px(ox), px(oy)),
            size: size(b.size.width + px(pw), b.size.height + px(ph)),
        },
        sub_x,
        sub_y,
    )
}

// Blink snaps the SVG viewport origin while retaining the path's fractional dimensions.
pub(super) fn svg_bitmap(bounds: Bounds<Pixels>, scale: f32) -> (Bounds<Pixels>, u32, u32, Transform2D) {
    let axis = |start: Pixels, length: Pixels| {
        let w = f32::from(length) * scale;
        let pixels = w.ceil().max(1.0);
        (px(bake_core::doc::snap_edge(f32::from(start), scale)), pixels as u32, (w - pixels) * 0.5)
    };
    let (x, w, tx) = axis(bounds.origin.x, bounds.size.width);
    let (y, h, ty) = axis(bounds.origin.y, bounds.size.height);
    let bitmap = Bounds { origin: point(x, y), size: size(px(w as f32 / scale), px(h as f32 / scale)) };
    (bitmap, w, h, Transform2D { a: scale, d: scale, tx, ty, ..Transform2D::IDENTITY })
}

/// Chromium UA `:focus-visible` auto-outline stroke layers `(spread, width, argb)` ordered
/// back-to-front: outer 1px halo `[+1..+2]` plus 2px primary ring straddling `[-1..+1]`.
#[inline]
pub(super) fn ua_focus_ring_strokes(is_windows: bool, dark_mode: bool) -> [(f32, f32, u32); 2] {
    if is_windows {
        if dark_mode {
            [(2.0, 1.0, 0xFF10_1010), (1.0, 2.0, 0xFFFF_FFFF)]
        } else {
            [(2.0, 1.0, 0xFFFF_FFFF), (1.0, 2.0, 0xFF10_1010)]
        }
    } else {
        [(2.0, 1.0, 0xFFFF_FFFF), (1.0, 2.0, 0xFF00_5FCC)]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inline_text_uses_the_line_box_even_when_leading_extends_outside_the_ink() {
        for (top, bottom, height) in [(0.0, -1.796875, 20.796875), (-2.0, -3.0, 24.0), (1.0, 0.0, 18.0)] {
            let ink = Bounds::new(point(px(24.0), px(199.0 - top)), size(px(80.0), px(19.0)));
            let line = inset_bounds(ink, [top, 0.0, bottom, 0.0]);
            assert_eq!(line.origin.y, px(199.0));
            assert_eq!(line.size.height, px(height));
        }
    }

    #[test]
    fn blink_aligned_paint_y_matches_chromium_baseline_with_zero_subpixel_y() {
        let upm = 2048.0f32;
        let asc_for = |fs: f32| 2376.0 * fs / upm;
        let desc_for = |fs: f32| 590.0 * fs / upm;

        let cases: [(f32, f32, f32, f32, f32); 10] = [
            (1.0, 16.0, 15.0, 20.0, 32.0),
            (1.0, 396.0, 20.0, 24.0, 416.0),
            (1.0, 240.0, 14.0, 20.0, 256.0),
            (1.0, 23.0, 16.0, 24.0, 42.0),
            (1.0, 120.0, 16.0, 22.0, 138.0),
            (1.0, 62.0, 12.0, 17.0, 76.0),
            (1.0, 206.5, 12.0, 17.0, 221.0),
            (1.0, 155.0, 13.0, 18.0, 169.0),
            (2.0, 16.0, 15.0, 20.0, 32.5),
            (2.0, 120.0, 16.0, 22.0, 138.0),
        ];

        for (scale, y_top, fs, lh, want_baseline) in cases {
            let fa = asc_for(fs);
            let fd = desc_for(fs);
            let paint_y = blink_aligned_paint_y(y_top, lh, fa, fd, fa, fd, scale);
            let gpui_baseline = paint_y + (lh + fa - fd) * 0.5;
            let device_y = gpui_baseline * scale;
            let snapped = device_y.floor();
            let subpixel_variant_y = (device_y.fract() * 4.0).floor() as u8;
            assert_eq!(subpixel_variant_y, 0);
            assert!((snapped / scale - want_baseline).abs() < 1e-4);
        }
    }

    #[test]
    fn ring_quad_expands_outward_and_spreads_nonzero_radii() {
        let bounds = Bounds {
            origin: point(px(24.0), px(104.0)),
            size: size(px(342.0), px(134.0)),
        };
        let (rb, rc) = ring_quad_bounds_and_corners(bounds, [12.0, 12.0, 0.0, 8.0], [1.0, 1.0, 1.0, 1.0]);
        assert_eq!(f32::from(rb.origin.x), 23.0);
        assert_eq!(f32::from(rb.origin.y), 103.0);
        assert_eq!(f32::from(rb.size.width), 344.0);
        assert_eq!(f32::from(rb.size.height), 136.0);
        assert_eq!(f32::from(rc.top_left), 13.0);
        assert_eq!(f32::from(rc.top_right), 13.0);
        assert_eq!(f32::from(rc.bottom_right), 0.0);
        assert_eq!(f32::from(rc.bottom_left), 9.0);
    }

    #[test]
    fn border_only_quad_bg_preserves_border_rgb_with_zero_alpha() {
        let bc = argb_to_hsla(0xFFE5_E5E5, 1.0);
        let bg = border_only_quad_bg(bc);
        assert_eq!(bg.a, 0.0);
        assert_eq!(bg.h, bc.h);
        assert_eq!(bg.s, bc.s);
        assert_eq!(bg.l, bc.l);
    }

    #[test]
    fn letter_spaced_glyph_x_preserves_kerning_and_applies_tracking() {
        assert!((letter_spaced_glyph_x("Accordion", 0, 0.0, -0.6) - 0.0).abs() < 1e-5);
        assert!((letter_spaced_glyph_x("Accordion", 1, 14.5, -0.6) - 13.9).abs() < 1e-5);
        assert!((letter_spaced_glyph_x("éa", "é".len(), 10.0, -0.5) - 9.5).abs() < 1e-5);
    }

    #[test]
    fn svg_bitmap_snaps_the_origin_without_stretching_the_paths() {
        let bounds = Bounds {
            origin: point(px(155.0), px(215.25)),
            size: size(px(80.0), px(102.84375)),
        };
        let (image, w, h, transform) = svg_bitmap(bounds, 1.0);
        assert_eq!(image.origin, point(px(155.0), px(215.0)));
        assert_eq!((w, h), (80, 103));
        assert_eq!(transform.a, transform.d);
        assert_eq!((h as f32 - 102.84375 * transform.d) * 0.5 + transform.ty, 0.0);
    }

    #[test]
    fn adjacent_cards_share_a_pixel_edge_even_with_fractional_line_heights() {
        let first = Bounds {
            origin: point(px(24.0), px(668.09375)),
            size: size(px(342.0), px(97.453125)),
        };
        let next = Bounds { origin: first.bottom_left(), ..first };
        let card = snapped_box(first, 1.0);
        assert_eq!(card.origin.y, px(668.0));
        assert_eq!(card.size.height, px(98.0));
        assert_eq!(card.bottom_left(), snapped_box(next, 1.0).origin);
        assert_eq!(snapped_box(first, 2.0).bottom_left().y, px(765.5));
    }

    #[test]
    fn light_on_dark_gamma_boost_only_applies_to_light_on_dark_text() {
        assert_eq!(light_on_dark_gamma_boost(0xFF0A_0A0A, 0xFFFF_FFFF), 0.0);
        assert_eq!(light_on_dark_gamma_boost(0xFF73_7373, 0xFFFF_FFFF), 0.0);
        let modal = light_on_dark_gamma_boost(0xFFFF_FFFF, 0xFF0F_172A);
        let fixed = light_on_dark_gamma_boost(0xFFFF_FFFF, 0xFF1D_4ED8);
        assert!(modal > 0.35 && modal <= 0.55);
        assert!(fixed > 0.25 && fixed <= 0.55);
        assert!(modal > fixed);
    }

    #[test]
    fn ua_focus_ring_strokes_match_platform_and_color_scheme() {
        assert_eq!(ua_focus_ring_strokes(false, false), [(2.0, 1.0, 0xFFFF_FFFF), (1.0, 2.0, 0xFF00_5FCC)]);
        assert_eq!(ua_focus_ring_strokes(false, true), [(2.0, 1.0, 0xFFFF_FFFF), (1.0, 2.0, 0xFF00_5FCC)]);
        assert_eq!(ua_focus_ring_strokes(true, false), [(2.0, 1.0, 0xFFFF_FFFF), (1.0, 2.0, 0xFF10_1010)]);
        assert_eq!(ua_focus_ring_strokes(true, true), [(2.0, 1.0, 0xFF10_1010), (1.0, 2.0, 0xFFFF_FFFF)]);
    }

    #[test]
    fn compute_object_fit_box_covers_all_modes() {
        // contain: 200x100 into 100x100 -> 100x50 centered at (0, 25)
        let (dx, dy, dw, dh) = compute_object_fit_box(200.0, 100.0, 100.0, 100.0, 1, 0.5, 0.0, 0.5, 0.0);
        assert_eq!((dx, dy, dw, dh), (0.0, 25.0, 100.0, 50.0));
        // cover: 200x100 into 100x100 -> 200x100 centered at (-50, 0)
        let (dx, dy, dw, dh) = compute_object_fit_box(200.0, 100.0, 100.0, 100.0, 0, 0.5, 0.0, 0.5, 0.0);
        assert_eq!((dx, dy, dw, dh), (-50.0, 0.0, 200.0, 100.0));
        // fill: stretches to exact box
        let (dx, dy, dw, dh) = compute_object_fit_box(200.0, 100.0, 80.0, 60.0, 2, 0.5, 0.0, 0.5, 0.0);
        assert_eq!((dx, dy, dw, dh), (0.0, 0.0, 80.0, 60.0));
        // none: preserves natural dimensions
        let (_, _, dw, dh) = compute_object_fit_box(50.0, 40.0, 100.0, 100.0, 3, 0.0, 5.0, 0.0, 10.0);
        assert_eq!((dw, dh), (50.0, 40.0));
        // scale-down: does not upscale smaller image
        let (_, _, dw, dh) = compute_object_fit_box(50.0, 40.0, 200.0, 200.0, 4, 0.5, 0.0, 0.5, 0.0);
        assert_eq!((dw, dh), (50.0, 40.0));
    }

    #[test]
    fn subpixel_rounded_quantizes_quarter_pixels_and_expands_size() {
        let exact = Bounds::new(point(px(10.0), px(20.0)), size(px(50.0), px(30.0)));
        let (b, sx, sy) = subpixel_rounded(exact, 1.0);
        assert_eq!((b, sx, sy), (exact, 0, 0));

        let half = Bounds::new(point(px(10.5), px(20.25)), size(px(50.0), px(30.0)));
        let (b2, sx2, sy2) = subpixel_rounded(half, 1.0);
        assert_eq!((sx2, sy2), (2, 1));
        assert_eq!(f32::from(b2.origin.x), 10.0);
        assert_eq!(f32::from(b2.origin.y), 20.0);
        assert_eq!(f32::from(b2.size.width), 51.0);
        assert_eq!(f32::from(b2.size.height), 31.0);
    }

    #[test]
    fn font_weight_from_u16_maps_css_buckets() {
        assert_eq!(font_weight_from_u16(100), FontWeight::THIN);
        assert_eq!(font_weight_from_u16(400), FontWeight::NORMAL);
        assert_eq!(font_weight_from_u16(500), FontWeight::MEDIUM);
        assert_eq!(font_weight_from_u16(600), FontWeight::SEMIBOLD);
        assert_eq!(font_weight_from_u16(700), FontWeight::BOLD);
        assert_eq!(font_weight_from_u16(900), FontWeight::BLACK);
        assert_eq!(font_weight_for_gpui_family(500, "Geist"), FontWeight::MEDIUM);
        #[cfg(target_os = "macos")]
        assert_eq!(font_weight_for_gpui_family(500, ".SystemUIFont"), FontWeight(530.0));
        #[cfg(not(target_os = "macos"))]
        assert_eq!(font_weight_for_gpui_family(500, ".SystemUIFont"), FontWeight::MEDIUM);
    }
}
