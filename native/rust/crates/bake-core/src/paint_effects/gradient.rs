//! CSS gradient stop interpolation, CSS Backgrounds 3 tile placement (`background-size`,
//! `background-position`, `background-repeat`), and pixel-space rasterization (`linear`,
//! `radial`, `conic`).

use bake_css::{
    BackgroundStyle, ConicGradient, CssBackgroundSize, Length, LinearGradient, RadialGradient, Rgba,
};
use bake_svg::{BoxCanvas, RoundedRect, SvgRgba, Transform};

/// Concrete CSS Backgrounds 3 tile placement for a CSS gradient image (which has no intrinsic
/// dimensions or aspect ratio) within a background positioning area `(area_x, area_y, area_w, area_h)`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct GradientTileLayout {
    pub origin_x: f64,
    pub origin_y: f64,
    pub tile_w: f64,
    pub tile_h: f64,
    pub repeat_x: bool,
    pub repeat_y: bool,
}

/// Resolves a CSS gradient's concrete tile size, position, and repeat flags inside `pos_area`
/// `(area_x, area_y, area_w, area_h)` in logical CSS px (CSS Images 3 §5.3.1 & CSS Backgrounds 3
/// §§3.6, 3.9). Returns `None` when either concrete tile dimension is `<= 0` or non-finite.
pub fn compute_gradient_tile_layout(
    bg: &BackgroundStyle,
    pos_area: (f64, f64, f64, f64),
) -> Option<GradientTileLayout> {
    let (area_x, area_y, raw_w, raw_h) = pos_area;
    if !(area_x.is_finite() && area_y.is_finite() && raw_w.is_finite() && raw_h.is_finite()) {
        return None;
    }
    let area_w = raw_w.max(0.0);
    let area_h = raw_h.max(0.0);

    // CSS gradients have no intrinsic dimensions and no intrinsic aspect ratio, so `cover`,
    // `contain`, and any `auto` axis fall back to the positioning area's dimension.
    let resolve_size_dim = |len: Length, area_dim: f64| -> Option<f64> {
        match len {
            Length::Auto | Length::None => Some(area_dim),
            other => other.resolve(Some(area_dim)),
        }
    };
    let (tile_w, tile_h) = match bg.background_size {
        CssBackgroundSize::Cover | CssBackgroundSize::Contain => (area_w, area_h),
        CssBackgroundSize::Explicit(w, h) => {
            (resolve_size_dim(w, area_w)?, resolve_size_dim(h, area_h)?)
        }
    };
    if !(tile_w > 0.0 && tile_h > 0.0 && tile_w.is_finite() && tile_h.is_finite()) {
        return None;
    }

    // CSS Backgrounds 3 §3.6: percentages in `background-position` resolve against (area - tile).
    let resolve_pos = |len: Length, free_space: f64| -> f64 {
        match len {
            Length::Auto | Length::None => 0.0,
            other => other.resolve(Some(free_space)).unwrap_or(0.0),
        }
    };
    let pos_x = resolve_pos(bg.background_position.x, area_w - tile_w);
    let pos_y = resolve_pos(bg.background_position.y, area_h - tile_h);
    if !(pos_x.is_finite() && pos_y.is_finite()) {
        return None;
    }
    Some(GradientTileLayout {
        origin_x: area_x + pos_x,
        origin_y: area_y + pos_y,
        tile_w,
        tile_h,
        repeat_x: bg.background_repeat.x,
        repeat_y: bg.background_repeat.y,
    })
}

/// Interpolate a gradient stop list in premultiplied sRGB, returning straight RGBA8 `[r, g, b, a]`.
fn sample_gradient_straight_rgba(stops: &[(Rgba, f64)], t: f64) -> [u8; 4] {
    if stops.is_empty() {
        return [0; 4];
    }
    let i = stops.partition_point(|(_, p)| *p <= t);
    let (a, start) = stops[i.saturating_sub(1)];
    let (b, end) = stops[i.min(stops.len() - 1)];
    let u = if end > start {
        (t - start) / (end - start)
    } else {
        0.0
    };
    let (x, y) = (a.a * (1.0 - u), b.a * u);
    let alpha = x + y;
    if alpha == 0.0 {
        return [0; 4];
    }
    let channel = |l, r| ((l * x + r * y) * 255.0 / alpha + 0.5) as u8;
    [
        channel(a.r, b.r),
        channel(a.g, b.g),
        channel(a.b, b.b),
        (alpha * 255.0 + 0.5) as u8,
    ]
}

enum PreparedGradient {
    Linear {
        stops: Vec<(Rgba, f64)>,
        half_w: f64,
        half_h: f64,
        sin: f64,
        cos: f64,
        inv_len: f64,
    },
    Radial {
        stops: Vec<(Rgba, f64)>,
        cx: f64,
        cy: f64,
        rx: f64,
        ry: f64,
    },
    Conic {
        stops: Vec<(Rgba, f64)>,
        cx: f64,
        cy: f64,
        from: f64,
    },
}

impl PreparedGradient {
    fn prepare(
        linear: Option<&LinearGradient>,
        radial: Option<&RadialGradient>,
        conic: Option<&ConicGradient>,
        w: f64,
        h: f64,
    ) -> Option<Self> {
        if let Some(g) = radial {
            let (cx, cy, rx, ry) = g.geometry(w, h);
            let stops = g.resolved_stops(rx);
            return (!stops.is_empty()).then_some(Self::Radial {
                stops,
                cx,
                cy,
                rx,
                ry,
            });
        }
        if let Some(g) = conic {
            let (cx, cy) = g.center_px(w, h);
            let stops = g.resolved_stops();
            return (!stops.is_empty()).then_some(Self::Conic {
                stops,
                cx,
                cy,
                from: g.from,
            });
        }
        if let Some(g) = linear {
            let angle = g.angle(w, h);
            let length = LinearGradient::line_length(w, h, angle);
            if !(length > 0.0 && length.is_finite()) {
                return None;
            }
            let (sin, cos) = angle.to_radians().sin_cos();
            let stops = g.resolved_stops(length);
            return (!stops.is_empty()).then_some(Self::Linear {
                stops,
                half_w: w * 0.5,
                half_h: h * 0.5,
                sin,
                cos,
                inv_len: 1.0 / length,
            });
        }
        None
    }

    #[inline]
    fn sample(&self, x: f64, y: f64) -> [u8; 4] {
        match self {
            Self::Linear {
                stops,
                half_w,
                half_h,
                sin,
                cos,
                inv_len,
            } => {
                let t = 0.5 + ((x - half_w) * sin - (y - half_h) * cos) * inv_len;
                sample_gradient_straight_rgba(stops, t)
            }
            Self::Radial {
                stops,
                cx,
                cy,
                rx,
                ry,
            } => {
                let t = if *rx <= 0.0 || *ry <= 0.0 {
                    f64::INFINITY
                } else {
                    let (dx, dy) = ((x - cx) / rx, (y - cy) / ry);
                    (dx * dx + dy * dy).sqrt()
                };
                sample_gradient_straight_rgba(stops, t)
            }
            Self::Conic {
                stops,
                cx,
                cy,
                from,
            } => {
                let t = ((x - cx).atan2(cy - y).to_degrees() - from).rem_euclid(360.0) / 360.0;
                sample_gradient_straight_rgba(stops, t)
            }
        }
    }
}

/// Maps a device pixel's logical span `[p_lo, p_hi]` along one axis onto a tile starting at
/// `origin` with extent `tile_dim`. Returns `Some((tile_coord, coverage))` with `coverage` in
/// `(0, 1]`, or `None` when the pixel lies outside a `no-repeat` tile.
#[inline]
fn map_tile_axis(
    p_lo: f64,
    p_hi: f64,
    origin: f64,
    tile_dim: f64,
    repeat: bool,
) -> Option<(f64, f64)> {
    if repeat {
        let mid = 0.5 * (p_lo + p_hi);
        Some(((mid - origin).rem_euclid(tile_dim), 1.0))
    } else {
        let ov_lo = p_lo.max(origin);
        let ov_hi = p_hi.min(origin + tile_dim);
        let overlap = ov_hi - ov_lo;
        let px_w = p_hi - p_lo;
        if !(overlap > 1e-6 && px_w > 0.0) {
            return None;
        }
        let cov = (overlap / px_w).clamp(0.0, 1.0);
        let sample_pos = (0.5 * (ov_lo + ov_hi) - origin).clamp(0.0, tile_dim);
        Some((sample_pos, cov))
    }
}

#[inline]
fn sample_tiled_gradient(
    layout: &GradientTileLayout,
    grad: &PreparedGradient,
    x_lo: f64,
    x_hi: f64,
    y_lo: f64,
    y_hi: f64,
) -> [u8; 4] {
    let Some((ty, cov_y)) = map_tile_axis(y_lo, y_hi, layout.origin_y, layout.tile_h, layout.repeat_y)
    else {
        return [0; 4];
    };
    let Some((tx, cov_x)) = map_tile_axis(x_lo, x_hi, layout.origin_x, layout.tile_w, layout.repeat_x)
    else {
        return [0; 4];
    };
    let mut c = grad.sample(tx, ty);
    let cov = cov_x * cov_y;
    if cov < 0.999_999 {
        let a = ((c[3] as f64) * cov + 0.5).clamp(0.0, 255.0) as u8;
        if a == 0 {
            return [0; 4];
        }
        c[3] = a;
    }
    c
}

/// Rasterize `bg`'s gradient into straight RGBA8 (`width * height * 4`), honoring
/// `background-size`, `background-position`, and `background-repeat` inside `pos_area`
/// `(area_x, area_y, area_w, area_h)` (in logical CSS px relative to the output surface origin).
pub fn raster_gradient_layer_straight_rgba(
    bg: &BackgroundStyle,
    width: u32,
    height: u32,
    scale: f32,
    pos_area: (f32, f32, f32, f32),
) -> Vec<u8> {
    let mut out = vec![0u8; (width as usize) * (height as usize) * 4];
    if width == 0 || height == 0 || !(scale > 0.0 && scale.is_finite()) {
        return out;
    }
    let Some(layout) = compute_gradient_tile_layout(
        bg,
        (
            f64::from(pos_area.0),
            f64::from(pos_area.1),
            f64::from(pos_area.2),
            f64::from(pos_area.3),
        ),
    ) else {
        return out;
    };
    let Some(grad) = PreparedGradient::prepare(
        bg.background_gradient.as_ref(),
        bg.background_radial.as_ref(),
        bg.background_conic.as_ref(),
        layout.tile_w,
        layout.tile_h,
    ) else {
        return out;
    };
    let inv_scale = 1.0 / f64::from(scale);
    for y in 0..height {
        let y_lo = (y as f64) * inv_scale;
        let y_hi = ((y + 1) as f64) * inv_scale;
        let Some((ty, cov_y)) =
            map_tile_axis(y_lo, y_hi, layout.origin_y, layout.tile_h, layout.repeat_y)
        else {
            continue;
        };
        let row = (y as usize) * (width as usize);
        for x in 0..width {
            let x_lo = (x as f64) * inv_scale;
            let x_hi = ((x + 1) as f64) * inv_scale;
            let Some((tx, cov_x)) =
                map_tile_axis(x_lo, x_hi, layout.origin_x, layout.tile_w, layout.repeat_x)
            else {
                continue;
            };
            let mut c = grad.sample(tx, ty);
            let cov = cov_x * cov_y;
            if cov < 0.999_999 {
                let a = ((c[3] as f64) * cov + 0.5).clamp(0.0, 255.0) as u8;
                if a == 0 {
                    continue;
                }
                c[3] = a;
            }
            let off = (row + x as usize) * 4;
            out[off..off + 4].copy_from_slice(&c);
        }
    }
    out
}

/// Rasterize `bg`'s radial, conic, or linear gradient into straight RGBA8 (`width * height * 4`),
/// honoring `background-size`, `background-position`, and `background-repeat` across the full
/// surface `(0, 0, width / scale, height / scale)`.
pub fn raster_gradient_straight_rgba(
    bg: &BackgroundStyle,
    width: u32,
    height: u32,
    scale: f32,
) -> Vec<u8> {
    let w = if scale > 0.0 { width as f32 / scale } else { 0.0 };
    let h = if scale > 0.0 { height as f32 / scale } else { 0.0 };
    raster_gradient_layer_straight_rgba(bg, width, height, scale, (0.0, 0.0, w, h))
}

/// Rasterize an optional linear, radial, or conic gradient across `(width / scale, height / scale)`
/// into straight RGBA8 (`width * height * 4`) without tiling (used by `mask.rs`).
pub(super) fn raster_any_gradient_straight_rgba(
    linear: Option<&LinearGradient>,
    radial: Option<&RadialGradient>,
    conic: Option<&ConicGradient>,
    width: u32,
    height: u32,
    scale: f32,
) -> Vec<u8> {
    let mut out = vec![0u8; (width as usize) * (height as usize) * 4];
    if width == 0 || height == 0 || !(scale > 0.0 && scale.is_finite()) {
        return out;
    }
    let scale = f64::from(scale);
    let (w, h) = (width as f64 / scale, height as f64 / scale);
    let Some(grad) = PreparedGradient::prepare(linear, radial, conic, w, h) else {
        return out;
    };
    for y in 0..height {
        let py = (y as f64 + 0.5) / scale;
        let row = (y as usize) * (width as usize);
        for x in 0..width {
            let px = (x as f64 + 0.5) / scale;
            let c = grad.sample(px, py);
            let off = (row + x as usize) * 4;
            out[off..off + 4].copy_from_slice(&c);
        }
    }
    out
}

/// Composite `bg_argb` + tiled CSS gradient clipped ONCE by `bg_shape` into a premultiplied-RGBA8
/// canvas (`dst` of dimensions `cw × ch`). `ox_px`/`oy_px` is the element border-box origin in
/// canvas device pixels; `pos_area` is the CSS background positioning area (padding-box) in
/// element-local logical coordinates.
#[allow(clippy::too_many_arguments)]
pub(super) fn composite_gradient_into(
    dst: &mut [u8],
    cw: u32,
    ch: u32,
    bg: &BackgroundStyle,
    bg_argb: u32,
    ox_px: f64,
    oy_px: f64,
    pos_area: (f32, f32, f32, f32),
    bg_shape: &RoundedRect,
    scale: f32,
) {
    if cw == 0 || ch == 0 || !(scale > 0.0 && scale.is_finite()) {
        return;
    }
    let (sx, sy, sr, sb) = bg_shape.rect;
    let s64 = f64::from(scale);
    let cx0 = ((ox_px + f64::from(sx) * s64).floor() as i32).clamp(0, cw as i32) as u32;
    let cy0 = ((oy_px + f64::from(sy) * s64).floor() as i32).clamp(0, ch as i32) as u32;
    let cx1 = ((ox_px + f64::from(sr) * s64).ceil() as i32).clamp(0, cw as i32) as u32;
    let cy1 = ((oy_px + f64::from(sb) * s64).ceil() as i32).clamp(0, ch as i32) as u32;
    if cx0 >= cx1 || cy0 >= cy1 {
        return;
    }
    let mw = cx1 - cx0;
    let mh = cy1 - cy0;
    let mut mask_canvas = match BoxCanvas::new(
        mw,
        mh,
        Transform::new(s64, 0.0, 0.0, s64, ox_px - f64::from(cx0), oy_px - f64::from(cy0)),
        (0, 0),
    ) {
        Some(c) => c,
        None => return,
    };
    mask_canvas.fill_rrect(bg_shape, SvgRgba::new(1.0, 1.0, 1.0, 1.0));
    let mask = mask_canvas.finish().data;

    let tile_and_grad = compute_gradient_tile_layout(
        bg,
        (
            f64::from(pos_area.0),
            f64::from(pos_area.1),
            f64::from(pos_area.2),
            f64::from(pos_area.3),
        ),
    )
    .and_then(|layout| {
        let grad = PreparedGradient::prepare(
            bg.background_gradient.as_ref(),
            bg.background_radial.as_ref(),
            bg.background_conic.as_ref(),
            layout.tile_w,
            layout.tile_h,
        )?;
        Some((layout, grad))
    });

    let bg_a = (bg_argb >> 24) & 0xFF;
    let bg_r = (bg_argb >> 16) & 0xFF;
    let bg_g = (bg_argb >> 8) & 0xFF;
    let bg_b = bg_argb & 0xFF;
    let bg_pr = (bg_r * bg_a + 127) / 255;
    let bg_pg = (bg_g * bg_a + 127) / 255;
    let bg_pb = (bg_b * bg_a + 127) / 255;

    let inv_scale = 1.0 / s64;
    for my in 0..mh {
        let dy = cy0 + my;
        let y_lo = (f64::from(dy) - oy_px) * inv_scale;
        let y_hi = (f64::from(dy + 1) - oy_px) * inv_scale;
        for mx in 0..mw {
            let mi = ((my * mw + mx) * 4) as usize;
            let ma = mask[mi + 3] as u32;
            if ma == 0 {
                continue;
            }
            let dx = cx0 + mx;
            let [gr, gg, gb, ga] = match &tile_and_grad {
                Some((layout, grad)) => {
                    let x_lo = (f64::from(dx) - ox_px) * inv_scale;
                    let x_hi = (f64::from(dx + 1) - ox_px) * inv_scale;
                    sample_tiled_gradient(layout, grad, x_lo, x_hi, y_lo, y_hi)
                }
                None => [0; 4],
            };
            let (gr, gg, gb, ga) = (gr as u32, gg as u32, gb as u32, ga as u32);
            let (cr, cg, cb, ca) = if ga == 255 {
                (gr, gg, gb, 255)
            } else if ga == 0 {
                (bg_pr, bg_pg, bg_pb, bg_a)
            } else {
                let g_pr = (gr * ga + 127) / 255;
                let g_pg = (gg * ga + 127) / 255;
                let g_pb = (gb * ga + 127) / 255;
                let inv_g = 255 - ga;
                (
                    (g_pr + (bg_pr * inv_g + 127) / 255).min(255),
                    (g_pg + (bg_pg * inv_g + 127) / 255).min(255),
                    (g_pb + (bg_pb * inv_g + 127) / 255).min(255),
                    (ga + (bg_a * inv_g + 127) / 255).min(255),
                )
            };
            if ca == 0 {
                continue;
            }
            let (pr, pg, pb, pa) = if ma == 255 {
                (cr, cg, cb, ca)
            } else {
                (
                    (cr * ma + 127) / 255,
                    (cg * ma + 127) / 255,
                    (cb * ma + 127) / 255,
                    (ca * ma + 127) / 255,
                )
            };
            if pa == 0 {
                continue;
            }
            let di = ((dy * cw + dx) * 4) as usize;
            if pa == 255 {
                dst[di] = pr as u8;
                dst[di + 1] = pg as u8;
                dst[di + 2] = pb as u8;
                dst[di + 3] = 255;
            } else {
                let inv = 255 - pa;
                dst[di] = (pr + (dst[di] as u32 * inv + 127) / 255).min(255) as u8;
                dst[di + 1] = (pg + (dst[di + 1] as u32 * inv + 127) / 255).min(255) as u8;
                dst[di + 2] = (pb + (dst[di + 2] as u32 * inv + 127) / 255).min(255) as u8;
                dst[di + 3] = (pa + (dst[di + 3] as u32 * inv + 127) / 255).min(255) as u8;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_css::{GradientDirection, GradientStop, Rare};

    #[test]
    fn sample_gradient_interpolates_in_premultiplied_srgb() {
        let red = Rgba { r: 1.0, g: 0.0, b: 0.0, a: 1.0 };
        let transparent_black = Rgba { r: 0.0, g: 0.0, b: 0.0, a: 0.0 };
        let stops = vec![(red, 0.0), (transparent_black, 1.0)];

        assert_eq!(sample_gradient_straight_rgba(&stops, -0.5), [255, 0, 0, 255]);
        // In premultiplied sRGB, red -> transparent keeps red hue at alpha 0.5 instead of darkening to brown.
        assert_eq!(sample_gradient_straight_rgba(&stops, 0.5), [255, 0, 0, 128]);
        assert_eq!(sample_gradient_straight_rgba(&stops, 1.5), [0, 0, 0, 0]);
    }

    #[test]
    fn raster_linear_gradient_vertical_transitions_from_top_to_bottom() {
        let mut bg = Rare::<BackgroundStyle>::new();
        bg.write().background_gradient = Some(LinearGradient {
            direction: GradientDirection::Angle(180.0),
            stops: vec![
                GradientStop { color: Rgba::BLACK, position: None },
                GradientStop { color: Rgba::WHITE, position: None },
            ],
        });
        let raw = raster_gradient_straight_rgba(&bg, 2, 10, 1.0);
        // Top row near black, bottom row near white.
        assert!(raw[0] < 30 && raw[3] == 255);
        let last_row = (9 * 2) * 4;
        assert!(raw[last_row] > 225 && raw[last_row + 3] == 255);
    }
}
