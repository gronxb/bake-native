//! Shared Blink/Skia-parity CSS paint effects and gradient rasterizer (`bake-core`):
//! outer, multiple, and inset `box-shadow`, CSS `outline` (`solid` / `dashed` / `dotted` /
//! rounded / `outline-offset`), `radial-gradient`, `conic-gradient`, `linear-gradient`,
//! `text-shadow`, and CSS `filter` (`blur`, `brightness`, `contrast`, `grayscale`, `opacity`,
//! `saturate`, `drop-shadow`).
//!
//! Pure rasterization built on `bake_svg::BoxCanvas` (Skia analytic AA + Skia Gaussian mask
//! blur), outputting premultiplied RGBA8 so every native host (GPUI desktop, Android, etc.)
//! shares one identical implementation.

use bake_css::{
    BackgroundStyle, CssFilterOp, CssOutlineStyle, CssShadow, EffectsStyle, LinearGradient, Rare,
    Rgba,
};
use bake_svg::{BoxCanvas, RoundedRect, ShadowClip, SvgRgba, Transform, clamp_border_radii};

/// Premultiplied RGBA8 bitmap produced by the shared CSS effects rasterizer.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RasterizedBitmap {
    pub width: u32,
    pub height: u32,
    pub premul_rgba: Vec<u8>,
}

/// Simple child box captured into a filtered parent's offscreen layer (e.g. `.p-blur > .p-dot`,
/// `.p-drop > .p-dot`).
#[derive(Clone, Debug, PartialEq)]
pub struct EffectChildBox {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
    pub radii: [f32; 4],
    pub bg_argb: u32,
    pub border_widths: [f32; 4],
    pub border_color: u32,
    pub css_background: Rare<BackgroundStyle>,
    /// Optional pre-rasterized premultiplied RGBA8 bitmap for an `<svg>` child inside a filtered
    /// container (`width_px, height_px, premul_rgba`), blitted before the CSS filter chain runs.
    pub svg_rgba: Option<(u32, u32, Vec<u8>)>,
}

/// Complete specification of a box rendered via the offscreen CSS effects pipeline.
#[derive(Clone, PartialEq)]
pub struct BoxEffectSpec {
    pub w: f32,
    pub h: f32,
    pub radii: [f32; 4],
    pub border_widths: [f32; 4],
    pub border_color: u32,
    pub bg_argb: u32,
    pub text_color_argb: u32,
    pub background_clip: u8,
    pub css_background: Rare<BackgroundStyle>,
    pub css_effects: Rare<EffectsStyle>,
    pub children: Vec<EffectChildBox>,
    pub clip_children: bool,
    /// When true, paints Chromium's two-stroke UA `:focus-visible` ring (`1px` outer white halo at
    /// `[+1..+2]` and `2px` `#005FCC` blue ring straddling `[-1..+1]`).
    pub ua_focus_ring: bool,
}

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

/// True when a native host that already handles simple axis-aligned solid/linear fills should
/// route this box through `raster_box_effects_premul_rgba` (any box effect, radial/conic
/// gradient, >4-stop linear gradient, diagonal linear gradient, or alpha-interpolated gradient).
pub fn needs_effects_or_complex_gradient(
    bg: &BackgroundStyle,
    fx: &EffectsStyle,
    border_is_ring: bool,
) -> bool {
    has_box_effects(fx, border_is_ring)
        || bg.background_radial.is_some()
        || bg.background_conic.is_some()
        || bg.background_gradient.as_ref().is_some_and(|g| {
            g.stops.len() > 4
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
/// the 2 CSS px Chromium UA `:focus-visible` halo when `spec.ua_focus_ring` is set.
pub fn effects_outsets_for_spec(spec: &BoxEffectSpec, scale: f32) -> [f32; 4] {
    let mut out = effects_outsets(&spec.css_effects, scale);
    if spec.ua_focus_ring {
        let s = scale.max(1.0);
        let min_pad = ((2.0 * s).ceil() + 1.0) / s;
        for v in &mut out {
            *v = v.max(min_pad);
        }
    }
    out
}

/// Interpolate a gradient stop list in premultiplied sRGB, returning straight RGBA8 `[r, g, b, a]`.
fn sample_gradient_straight_rgba(stops: &[(Rgba, f64)], t: f64) -> [u8; 4] {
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

/// Rasterize `bg`'s radial, conic, or linear gradient into straight RGBA8 (`width * height * 4`).
pub fn raster_gradient_straight_rgba(
    bg: &BackgroundStyle,
    width: u32,
    height: u32,
    scale: f32,
) -> Vec<u8> {
    let scale = f64::from(scale);
    let (w, h) = (width as f64 / scale, height as f64 / scale);
    let mut out = vec![0u8; (width as usize) * (height as usize) * 4];
    let mut fill = |stops: Vec<(Rgba, f64)>, sample: &dyn Fn(f64, f64) -> f64| {
        for y in 0..height {
            let py = (y as f64 + 0.5) / scale;
            let row = (y as usize) * (width as usize);
            for x in 0..width {
                let px = (x as f64 + 0.5) / scale;
                let c = sample_gradient_straight_rgba(&stops, sample(px, py));
                let off = (row + x as usize) * 4;
                out[off..off + 4].copy_from_slice(&c);
            }
        }
    };
    if let Some(g) = &bg.background_radial {
        let (cx, cy, rx, ry) = g.geometry(w, h);
        fill(g.resolved_stops(rx), &|x, y| {
            if rx <= 0.0 || ry <= 0.0 {
                return f64::INFINITY;
            }
            let (dx, dy) = ((x - cx) / rx, (y - cy) / ry);
            (dx * dx + dy * dy).sqrt()
        });
        return out;
    }
    if let Some(g) = &bg.background_conic {
        let (cx, cy) = g.center_px(w, h);
        fill(g.resolved_stops(), &|x, y| {
            ((x - cx).atan2(cy - y).to_degrees() - g.from).rem_euclid(360.0) / 360.0
        });
        return out;
    }
    if let Some(g) = &bg.background_gradient {
        let angle = g.angle(w, h);
        let length = LinearGradient::line_length(w, h, angle);
        let (sin, cos) = angle.to_radians().sin_cos();
        fill(g.resolved_stops(length), &|x, y| {
            0.5 + ((x - w / 2.0) * sin - (y - h / 2.0) * cos) / length
        });
    }
    out
}

#[inline]
fn svg_rgba(c: Rgba) -> SvgRgba {
    SvgRgba::new(c.r, c.g, c.b, c.a)
}

#[inline]
fn argb_to_svg_rgba(argb: u32) -> SvgRgba {
    let a = ((argb >> 24) & 0xFF) as f64 / 255.0;
    let r = ((argb >> 16) & 0xFF) as f64 / 255.0;
    let g = ((argb >> 8) & 0xFF) as f64 / 255.0;
    let b = (argb & 0xFF) as f64 / 255.0;
    SvgRgba::new(r, g, b, a)
}

fn adjust_shadow_radius(r: f32, spread: f32) -> f32 {
    if spread >= 0.0 {
        if r > 0.0 { r + spread } else { 0.0 }
    } else if r <= 0.0 {
        0.0
    } else {
        // CSS Backgrounds 3 §7.1.1 inner-radius shrink curve when spread < 0.
        let ratio = (r / -spread).min(1.0);
        let factor = 1.0 + (ratio - 1.0).powi(3);
        (r + spread * factor).max(0.0)
    }
}

fn make_rrect(x: f32, y: f32, w: f32, h: f32, radii: [f32; 4]) -> RoundedRect {
    let r = clamp_border_radii(w.max(0.0) as f64, h.max(0.0) as f64, radii.map(f64::from))
        .map(|v| v as f32);
    RoundedRect::new(x, y, w.max(0.0), h.max(0.0), r.map(|v| (v, v)))
}

fn padding_rrect(x: f32, y: f32, w: f32, h: f32, clamped_r: [f32; 4], bw: [f32; 4]) -> RoundedRect {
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

/// Composite a straight-RGBA gradient image clipped by `clip_shape` into a premultiplied-RGBA8
/// pixel buffer (`dst` of dimensions `cw × ch`).
#[allow(clippy::too_many_arguments)]
fn composite_gradient_into(
    dst: &mut [u8],
    cw: u32,
    ch: u32,
    bg: &BackgroundStyle,
    bx: f32,
    by: f32,
    bw: f32,
    bh: f32,
    clip_shape: &RoundedRect,
    scale: f32,
) {
    let gw = (bw * scale).round().max(1.0) as u32;
    let gh = (bh * scale).round().max(1.0) as u32;
    let graw = raster_gradient_straight_rgba(bg, gw, gh, scale);
    let ox = (bx * scale).round() as i32;
    let oy = (by * scale).round() as i32;
    let mut mask_canvas = match BoxCanvas::new(
        gw,
        gh,
        Transform::new(scale as f64, 0.0, 0.0, scale as f64, 0.0, 0.0),
        (0, 0),
    ) {
        Some(c) => c,
        None => return,
    };
    let (sx, sy, sr, sb) = clip_shape.rect;
    let local_shape = RoundedRect::new(
        sx - bx,
        sy - by,
        (sr - sx).max(0.0),
        (sb - sy).max(0.0),
        clip_shape.radii,
    );
    mask_canvas.fill_rrect(&local_shape, SvgRgba::new(1.0, 1.0, 1.0, 1.0));
    let mask = mask_canvas.finish().data;
    for gy in 0..gh {
        let dy = oy + gy as i32;
        if dy < 0 || dy >= ch as i32 {
            continue;
        }
        for gx in 0..gw {
            let dx = ox + gx as i32;
            if dx < 0 || dx >= cw as i32 {
                continue;
            }
            let si = (gy * gw + gx) as usize * 4;
            let ma = mask[si + 3] as u32;
            if ma == 0 {
                continue;
            }
            let sr = graw[si] as u32;
            let sg = graw[si + 1] as u32;
            let sb = graw[si + 2] as u32;
            let sa = (graw[si + 3] as u32 * ma + 127) / 255;
            if sa == 0 {
                continue;
            }
            let pr = (sr * sa + 127) / 255;
            let pg = (sg * sa + 127) / 255;
            let pb = (sb * sa + 127) / 255;
            let di = (dy as u32 * cw + dx as u32) as usize * 4;
            let inv = 255 - sa;
            dst[di] = (pr + (dst[di] as u32 * inv + 127) / 255).min(255) as u8;
            dst[di + 1] = (pg + (dst[di + 1] as u32 * inv + 127) / 255).min(255) as u8;
            dst[di + 2] = (pb + (dst[di + 2] as u32 * inv + 127) / 255).min(255) as u8;
            dst[di + 3] = (sa + (dst[di + 3] as u32 * inv + 127) / 255).min(255) as u8;
        }
    }
}

/// Draw a CSS `outline` (`solid`, `dashed`, or `dotted`, with optional `outline-offset` and
/// rounded corners) into `canvas` in box-local CSS coordinates.
#[allow(clippy::too_many_arguments)]
fn paint_outline(
    canvas: &mut BoxCanvas,
    w: f32,
    h: f32,
    clamped_r: [f32; 4],
    style: CssOutlineStyle,
    width: f32,
    offset: f32,
    color: SvgRgba,
    scale: f32,
) {
    if style == CssOutlineStyle::None || width <= 0.0 || color.a <= 0.0 {
        return;
    }
    let inner_out = offset;
    let outer_out = offset + width;
    let out_radii = clamped_r.map(|r| {
        if r > 0.0 {
            let v = (r + outer_out).max(0.0);
            (v, v)
        } else {
            (0.0, 0.0)
        }
    });
    let in_radii = clamped_r.map(|r| {
        if r > 0.0 {
            let v = (r + inner_out).max(0.0);
            (v, v)
        } else {
            (0.0, 0.0)
        }
    });
    let outer = RoundedRect::new(
        -outer_out,
        -outer_out,
        (w + 2.0 * outer_out).max(0.0),
        (h + 2.0 * outer_out).max(0.0),
        out_radii,
    );
    let inner = RoundedRect::new(
        -inner_out,
        -inner_out,
        (w + 2.0 * inner_out).max(0.0),
        (h + 2.0 * inner_out).max(0.0),
        in_radii,
    );

    match style {
        CssOutlineStyle::Solid => {
            canvas.fill_ring(&outer, &inner, color);
        }
        CssOutlineStyle::Dashed => {
            let (ox, oy, or_, ob_) = outer.rect;
            let ow = (or_ - ox).max(0.0);
            let oh = (ob_ - oy).max(0.0);
            // Blink (`StrokeData::SetupPaintDashPathEffect`) switches dashed stroke ratios by
            // zoomed device-pixel thickness: >= 3 device px uses 2:1 (dash=2w, gap=1w, step=3w);
            // < 3 device px uses 3:2 (dash=3w, gap=2w, step=5w).
            let device_thickness = width * scale.max(1.0);
            let (dash_mult, step_mult) = if device_thickness >= 3.0 {
                (2.0f32, 3.0f32)
            } else {
                (3.0f32, 5.0f32)
            };
            let draw_h_dashes = |canvas: &mut BoxCanvas, y: f32| {
                let nominal_dash = dash_mult * width;
                let nominal_step = step_mult * width;
                if ow <= nominal_dash * 1.5 {
                    canvas.fill_rect(ox, y, ow, width, color);
                    return;
                }
                let n = ((ow - nominal_dash) / nominal_step).round().max(1.0) as usize;
                let step = (ow - nominal_dash) / (n as f32);
                let dash = nominal_dash.min((step - width).max(width));
                for i in 0..=n {
                    let sx = ox + (i as f32) * step;
                    let ex = if i == n {
                        ox + ow
                    } else {
                        (sx + dash).min(ox + ow)
                    };
                    canvas.fill_rect(sx, y, (ex - sx).max(0.0), width, color);
                }
            };
            let draw_v_dashes = |canvas: &mut BoxCanvas, x: f32| {
                let nominal_dash = dash_mult * width;
                let nominal_step = step_mult * width;
                if oh <= nominal_dash * 1.5 {
                    canvas.fill_rect(x, oy, width, oh, color);
                    return;
                }
                let n = ((oh - nominal_dash) / nominal_step).round().max(1.0) as usize;
                let step = (oh - nominal_dash) / (n as f32);
                let dash = nominal_dash.min((step - width).max(width));
                for i in 0..=n {
                    let sy = oy + (i as f32) * step;
                    let ey = if i == n {
                        oy + oh
                    } else {
                        (sy + dash).min(oy + oh)
                    };
                    canvas.fill_rect(x, sy, width, (ey - sy).max(0.0), color);
                }
            };
            draw_h_dashes(canvas, oy);
            draw_h_dashes(canvas, oy + oh - width);
            draw_v_dashes(canvas, ox);
            draw_v_dashes(canvas, ox + ow - width);
        }
        CssOutlineStyle::Dotted => {
            let r = width * 0.5;
            let (ox, oy, or_, ob_) = outer.rect;
            let x0 = ox + r;
            let x1 = or_ - r;
            let y0 = oy + r;
            let y1 = ob_ - r;
            let draw_dot = |canvas: &mut BoxCanvas, cx: f32, cy: f32| {
                let circle = RoundedRect::new(cx - r, cy - r, width, width, [(r, r); 4]);
                canvas.fill_rrect(&circle, color);
            };
            let h_len = (x1 - x0).max(0.0);
            let h_n = ((h_len / (2.0 * width)).round() as usize).max(1);
            let h_step = h_len / (h_n as f32);
            for i in 0..=h_n {
                let cx = x0 + (i as f32) * h_step;
                draw_dot(canvas, cx, y0);
                draw_dot(canvas, cx, y1);
            }
            let v_len = (y1 - y0).max(0.0);
            let v_n = ((v_len / (2.0 * width)).round() as usize).max(1);
            let v_step = v_len / (v_n as f32);
            for i in 0..=v_n {
                let cy = y0 + (i as f32) * v_step;
                draw_dot(canvas, x0, cy);
                draw_dot(canvas, x1, cy);
            }
        }
        _ => {}
    }
}

/// Apply W3C Filter Effects 1 color-matrix operations in-place to a premultiplied RGBA8 buffer.
pub fn apply_color_filter(rgba: &mut [u8], op: CssFilterOp) {
    for px in rgba.chunks_exact_mut(4) {
        let a_u8 = px[3];
        if a_u8 == 0 {
            continue;
        }
        let mut a = (a_u8 as f32) / 255.0;
        let mut r = ((px[0] as f32) / (a_u8 as f32)).clamp(0.0, 1.0);
        let mut g = ((px[1] as f32) / (a_u8 as f32)).clamp(0.0, 1.0);
        let mut b = ((px[2] as f32) / (a_u8 as f32)).clamp(0.0, 1.0);
        match op {
            CssFilterOp::Brightness(k) => {
                let k = k.max(0.0) as f32;
                r = (r * k).clamp(0.0, 1.0);
                g = (g * k).clamp(0.0, 1.0);
                b = (b * k).clamp(0.0, 1.0);
            }
            CssFilterOp::Contrast(k) => {
                let k = k.max(0.0) as f32;
                let off = -0.5 * k + 0.5;
                r = (r * k + off).clamp(0.0, 1.0);
                g = (g * k + off).clamp(0.0, 1.0);
                b = (b * k + off).clamp(0.0, 1.0);
            }
            CssFilterOp::Grayscale(amt) => {
                let s = 1.0 - amt.clamp(0.0, 1.0) as f32;
                let nr = (0.2126 + 0.7874 * s) * r
                    + (0.7152 - 0.7152 * s) * g
                    + (0.0722 - 0.0722 * s) * b;
                let ng = (0.2126 - 0.2126 * s) * r
                    + (0.7152 + 0.2848 * s) * g
                    + (0.0722 - 0.0722 * s) * b;
                let nb = (0.2126 - 0.2126 * s) * r
                    + (0.7152 - 0.7152 * s) * g
                    + (0.0722 + 0.9278 * s) * b;
                r = nr.clamp(0.0, 1.0);
                g = ng.clamp(0.0, 1.0);
                b = nb.clamp(0.0, 1.0);
            }
            CssFilterOp::Saturate(amt) => {
                let s = amt.max(0.0) as f32;
                let nr = (0.2126 + 0.7874 * s) * r
                    + (0.7152 - 0.7152 * s) * g
                    + (0.0722 - 0.0722 * s) * b;
                let ng = (0.2126 - 0.2126 * s) * r
                    + (0.7152 + 0.2848 * s) * g
                    + (0.0722 - 0.0722 * s) * b;
                let nb = (0.2126 - 0.2126 * s) * r
                    + (0.7152 - 0.7152 * s) * g
                    + (0.0722 + 0.9278 * s) * b;
                r = nr.clamp(0.0, 1.0);
                g = ng.clamp(0.0, 1.0);
                b = nb.clamp(0.0, 1.0);
            }
            CssFilterOp::Opacity(o) => {
                a = (a * o.clamp(0.0, 1.0) as f32).clamp(0.0, 1.0);
            }
            _ => continue,
        }
        let na = (a * 255.0).round().clamp(0.0, 255.0) as u8;
        px[0] = (r * a * 255.0).round().clamp(0.0, na as f32) as u8;
        px[1] = (g * a * 255.0).round().clamp(0.0, na as f32) as u8;
        px[2] = (b * a * 255.0).round().clamp(0.0, na as f32) as u8;
        px[3] = na;
    }
}

#[inline]
fn mirror_index(i: i32, len: i32) -> usize {
    if len <= 1 {
        return 0;
    }
    let period = len * 2;
    let m = i.rem_euclid(period);
    if m < len {
        m as usize
    } else {
        (period - 1 - m) as usize
    }
}

/// Separable Gaussian blur on premultiplied RGBA8 (matches Skia `SkImageFilters::Blur` for CSS
/// `filter: blur(sigma)` where `sigma_px = sigma * scale` with transparent out-of-bounds edges).
pub fn blur_premul_rgba(rgba: &mut [u8], w: u32, h: u32, sigma_px: f32) {
    blur_premul_rgba_with_edge(rgba, w, h, sigma_px, false);
}

/// Separable Gaussian blur on premultiplied RGBA8 with `SkTileMode::kMirror` boundary reflection,
/// matching Chromium `SkiaRenderer` CSS `backdrop-filter: blur(...)` at viewport edges.
pub fn blur_premul_rgba_mirror(rgba: &mut [u8], w: u32, h: u32, sigma_px: f32) {
    blur_premul_rgba_with_edge(rgba, w, h, sigma_px, true);
}

fn blur_premul_rgba_with_edge(rgba: &mut [u8], w: u32, h: u32, sigma_px: f32, mirror: bool) {
    if sigma_px <= 0.05 || w == 0 || h == 0 {
        return;
    }
    let sigma = sigma_px.min(64.0) as f64;
    let radius = (3.0 * sigma).ceil() as i32;
    let mut kernel = Vec::with_capacity((2 * radius + 1) as usize);
    let mut sum = 0.0f64;
    let inv2s2 = 1.0 / (2.0 * sigma * sigma);
    for i in -radius..=radius {
        let v = (-((i * i) as f64) * inv2s2).exp();
        kernel.push(v as f32);
        sum += v;
    }
    let inv_sum = (1.0 / sum) as f32;
    for k in &mut kernel {
        *k *= inv_sum;
    }

    let (wi, hi) = (w as i32, h as i32);
    let mut tmp = vec![0.0f32; (w as usize) * (h as usize) * 4];
    for y in 0..hi {
        let row = (y as usize) * (w as usize);
        for x in 0..wi {
            let mut acc = [0.0f32; 4];
            for (ki, &kw) in kernel.iter().enumerate() {
                let sx = x + (ki as i32) - radius;
                let sample_x = if sx >= 0 && sx < wi {
                    Some(sx as usize)
                } else if mirror {
                    Some(mirror_index(sx, wi))
                } else {
                    None
                };
                if let Some(ux) = sample_x {
                    let off = (row + ux) * 4;
                    acc[0] += rgba[off] as f32 * kw;
                    acc[1] += rgba[off + 1] as f32 * kw;
                    acc[2] += rgba[off + 2] as f32 * kw;
                    acc[3] += rgba[off + 3] as f32 * kw;
                }
            }
            let dst = (row + x as usize) * 4;
            tmp[dst..dst + 4].copy_from_slice(&acc);
        }
    }
    for y in 0..hi {
        let row = (y as usize) * (w as usize);
        for x in 0..wi {
            let mut acc = [0.0f32; 4];
            for (ki, &kw) in kernel.iter().enumerate() {
                let sy = y + (ki as i32) - radius;
                let sample_y = if sy >= 0 && sy < hi {
                    Some(sy as usize)
                } else if mirror {
                    Some(mirror_index(sy, hi))
                } else {
                    None
                };
                if let Some(uy) = sample_y {
                    let off = (uy * (w as usize) + x as usize) * 4;
                    acc[0] += tmp[off] * kw;
                    acc[1] += tmp[off + 1] * kw;
                    acc[2] += tmp[off + 2] * kw;
                    acc[3] += tmp[off + 3] * kw;
                }
            }
            let dst = (row + x as usize) * 4;
            let a = acc[3].round().clamp(0.0, 255.0) as u8;
            rgba[dst] = acc[0].round().clamp(0.0, a as f32) as u8;
            rgba[dst + 1] = acc[1].round().clamp(0.0, a as f32) as u8;
            rgba[dst + 2] = acc[2].round().clamp(0.0, a as f32) as u8;
            rgba[dst + 3] = a;
        }
    }
}

/// Apply `filter: drop-shadow(x y blur color)` to a premultiplied RGBA8 bitmap:
/// per W3C Filter Effects 1 & Blink, `drop-shadow` blur is the Gaussian standard deviation
/// (`sigma = blur * scale`), painted at `(x, y)` with the original source composited on top.
fn apply_drop_shadow(rgba: &mut Vec<u8>, w: u32, h: u32, s: CssShadow, scale: f32) {
    let alpha: Vec<u8> = rgba.chunks_exact(4).map(|p| p[3]).collect();
    let Some(mut canvas) = BoxCanvas::new(w, h, Transform::IDENTITY, (0, 0)) else {
        return;
    };
    let dx = (s.x as f32 * scale).round() as i32;
    let dy = (s.y as f32 * scale).round() as i32;
    let sigma = (s.blur as f32) * scale;
    canvas.blurred_mask(&alpha, w, dx, dy, sigma, svg_rgba(s.color));
    let mut out = canvas.finish().data;
    for (dst, src) in out.chunks_exact_mut(4).zip(rgba.chunks_exact(4)) {
        let sa = src[3] as u32;
        if sa == 0 {
            continue;
        }
        let inv = 255 - sa;
        for k in 0..4 {
            dst[k] = (src[k] as u32 + (dst[k] as u32 * inv + 127) / 255).min(255) as u8;
        }
    }
    *rgba = out;
}

/// Rasterize a box's CSS effects (shadows, background/gradient, inset shadows, border, optional
/// filtered children, outline, and CSS filter chain) into a premultiplied RGBA8 bitmap.
pub fn raster_box_effects_premul_rgba(spec: &BoxEffectSpec, scale: f32) -> Option<RasterizedBitmap> {
    raster_box_effects_premul_rgba_subpixel(spec, scale, 0, 0)
}

/// Like [`raster_box_effects_premul_rgba`], shifted by `(sub_x_q / 4, sub_y_q / 4)` device pixels
/// (with `+1` device pixel canvas padding along any shifted axis) for fractional CSS transforms.
pub fn raster_box_effects_premul_rgba_subpixel(
    spec: &BoxEffectSpec,
    scale: f32,
    sub_x_q: u8,
    sub_y_q: u8,
) -> Option<RasterizedBitmap> {
    if !(spec.w > 0.0 && spec.h > 0.0) {
        return None;
    }
    let fx = &spec.css_effects;
    let [ot, or, ob, ol] = effects_outsets_for_spec(spec, scale);
    let pad_x = u32::from(sub_x_q > 0);
    let pad_y = u32::from(sub_y_q > 0);
    let cw = ((spec.w + ol + or) * scale).round().max(1.0) as u32 + pad_x;
    let ch = ((spec.h + ot + ob) * scale).round().max(1.0) as u32 + pad_y;
    if cw > 4096 || ch > 4096 || (cw as u64) * (ch as u64) > 2_097_152 {
        return None;
    }

    let ox_px = (ol * scale).round() as f64 + f64::from(sub_x_q) * 0.25;
    let oy_px = (ot * scale).round() as f64 + f64::from(sub_y_q) * 0.25;
    let mut canvas = BoxCanvas::new(
        cw,
        ch,
        Transform::new(scale as f64, 0.0, 0.0, scale as f64, ox_px, oy_px),
        (0, 0),
    )?;

    let clamped_r = clamp_border_radii(spec.w as f64, spec.h as f64, spec.radii.map(f64::from))
        .map(|v| v as f32);
    let outer = RoundedRect::new(0.0, 0.0, spec.w, spec.h, clamped_r.map(|v| (v, v)));
    let inner = padding_rrect(0.0, 0.0, spec.w, spec.h, clamped_r, spec.border_widths);

    // 1. Outer box-shadows (back-to-front)
    for s in fx.box_shadow.iter().rev().filter(|s| !s.inset) {
        let sp = s.spread as f32;
        let sr = clamped_r.map(|r| adjust_shadow_radius(r, sp));
        let shape = make_rrect(-sp, -sp, spec.w + 2.0 * sp, spec.h + 2.0 * sp, sr);
        canvas.shadow(
            &shape,
            None,
            (s.blur * 0.5) as f32,
            (s.x as f32, s.y as f32),
            svg_rgba(s.color),
            ShadowClip::Outside(outer),
        );
    }

    // 2. Background (solid or CSS gradient).
    let has_border = spec.border_widths.iter().any(|&b| b > 0.0);
    let opaque_border = has_border && (spec.border_color >> 24) == 0xFF;
    let bg_shape = if spec.background_clip == 1 && has_border {
        inner
    } else if opaque_border {
        padding_rrect(
            0.0,
            0.0,
            spec.w,
            spec.h,
            clamped_r,
            spec.border_widths.map(|b| b * 0.5),
        )
    } else {
        outer
    };
    let has_grad = needs_gradient_image(&spec.css_background);
    if !has_grad && (spec.bg_argb >> 24) > 0 {
        canvas.fill_rrect(&bg_shape, argb_to_svg_rgba(spec.bg_argb));
    }
    let mut rgba = canvas.finish().data;
    if has_grad {
        let (bx, by, br, bb) = bg_shape.rect;
        let bg_w = (br - bx).max(0.0);
        let bg_h = (bb - by).max(0.0);
        composite_gradient_into(
            &mut rgba,
            cw,
            ch,
            &spec.css_background,
            ol + bx,
            ot + by,
            bg_w,
            bg_h,
            &RoundedRect::new(ol + bx, ot + by, bg_w, bg_h, bg_shape.radii),
            scale,
        );
    }

    // Resume on a fresh BoxCanvas for inset shadows, border, children, and outline.
    let mut top_canvas = BoxCanvas::new(
        cw,
        ch,
        Transform::new(scale as f64, 0.0, 0.0, scale as f64, ox_px, oy_px),
        (0, 0),
    )?;

    // 3. Inset box-shadows (back-to-front, clipped inside padding box)
    let (ix, iy, ir, ib) = inner.rect;
    let iw = (ir - ix).max(0.0);
    let ih = (ib - iy).max(0.0);
    for s in fx.box_shadow.iter().rev().filter(|s| s.inset) {
        let sp = s.spread as f32;
        let hole = RoundedRect::new(
            ix + sp,
            iy + sp,
            (iw - 2.0 * sp).max(0.0),
            (ih - 2.0 * sp).max(0.0),
            inner.radii.map(|(rx, ry)| {
                (adjust_shadow_radius(rx, -sp), adjust_shadow_radius(ry, -sp))
            }),
        );
        let pad = (s.blur as f32 * 1.5).ceil()
            + s.x.abs() as f32
            + s.y.abs() as f32
            + sp.abs()
            + 4.0;
        let ring = (ix - pad, iy - pad, ir + pad, ib + pad);
        top_canvas.shadow(
            &hole,
            Some(ring),
            (s.blur * 0.5) as f32,
            (s.x as f32, s.y as f32),
            svg_rgba(s.color),
            ShadowClip::Inside(inner),
        );
    }

    // 4. Border ring
    if spec.border_widths.iter().any(|&w| w > 0.0) && (spec.border_color >> 24) > 0 {
        top_canvas.fill_ring(&outer, &inner, argb_to_svg_rgba(spec.border_color));
    }

    // 5. Filtered subtree child boxes (e.g. `.p-blur > .p-dot`, `.p-drop > .p-dot`)
    if !spec.children.is_empty() {
        if spec.clip_children {
            top_canvas.begin_clip_layer(&inner);
        }
        for child in &spec.children {
            let c_r = clamp_border_radii(
                child.w as f64,
                child.h as f64,
                child.radii.map(f64::from),
            )
            .map(|v| v as f32);
            let c_outer = RoundedRect::new(child.x, child.y, child.w, child.h, c_r.map(|v| (v, v)));
            if (child.bg_argb >> 24) > 0 {
                top_canvas.fill_rrect(&c_outer, argb_to_svg_rgba(child.bg_argb));
            }
            if child.border_widths.iter().any(|&w| w > 0.0) && (child.border_color >> 24) > 0 {
                let c_inner =
                    padding_rrect(child.x, child.y, child.w, child.h, c_r, child.border_widths);
                top_canvas.fill_ring(&c_outer, &c_inner, argb_to_svg_rgba(child.border_color));
            }
        }
        if spec.clip_children {
            top_canvas.end_clip_layer();
        }
    }

    // 6. CSS outline
    let outline_rgba = fx
        .outline_color
        .map(svg_rgba)
        .unwrap_or_else(|| argb_to_svg_rgba(spec.text_color_argb));
    paint_outline(
        &mut top_canvas,
        spec.w,
        spec.h,
        clamped_r,
        fx.outline_style,
        fx.outline_width as f32,
        fx.outline_offset as f32,
        outline_rgba,
        scale,
    );
    if spec.ua_focus_ring {
        // Chromium's auto focus ring straddles the border edge (`[-1..+1]` in `#005FCC`) with a
        // `1px` outer white halo (`[+1..+2]`) so it stays legible over dark surfaces.
        paint_outline(
            &mut top_canvas,
            spec.w,
            spec.h,
            clamped_r,
            CssOutlineStyle::Solid,
            1.0,
            1.0,
            argb_to_svg_rgba(0xFFFFFFFF),
            scale,
        );
        paint_outline(
            &mut top_canvas,
            spec.w,
            spec.h,
            clamped_r,
            CssOutlineStyle::Solid,
            2.0,
            -1.0,
            argb_to_svg_rgba(0xFF005FCC),
            scale,
        );
    }

    let top_data = top_canvas.finish().data;
    for (dst, src) in rgba.chunks_exact_mut(4).zip(top_data.chunks_exact(4)) {
        let sa = src[3] as u32;
        if sa == 0 {
            continue;
        }
        let inv = 255 - sa;
        for k in 0..4 {
            dst[k] = (src[k] as u32 + (dst[k] as u32 * inv + 127) / 255).min(255) as u8;
        }
    }

    // 6b. Pre-rasterized `<svg>` children inside a filtered container (source-over before filter).
    for child in &spec.children {
        let Some((sw, sh, ref pix)) = child.svg_rgba else {
            continue;
        };
        if sw == 0 || sh == 0 || pix.len() < (sw as usize) * (sh as usize) * 4 {
            continue;
        }
        let dst_x0 = (ox_px as f32 + child.x * scale).round() as i32;
        let dst_y0 = (oy_px as f32 + child.y * scale).round() as i32;
        for sy in 0..sh {
            let dy = dst_y0 + sy as i32;
            if dy < 0 || dy >= ch as i32 {
                continue;
            }
            for sx in 0..sw {
                let dx = dst_x0 + sx as i32;
                if dx < 0 || dx >= cw as i32 {
                    continue;
                }
                let si = ((sy * sw + sx) * 4) as usize;
                let sa = pix[si + 3] as u32;
                if sa == 0 {
                    continue;
                }
                let di = ((dy as u32 * cw + dx as u32) * 4) as usize;
                let inv = 255 - sa;
                for k in 0..4 {
                    rgba[di + k] = (pix[si + k] as u32 + (rgba[di + k] as u32 * inv + 127) / 255)
                        .min(255) as u8;
                }
            }
        }
    }

    // 7. CSS filter chain (in declared order)
    for &op in &fx.filter {
        match op {
            CssFilterOp::Blur(sigma) => blur_premul_rgba(&mut rgba, cw, ch, (sigma as f32) * scale),
            CssFilterOp::DropShadow(s) => apply_drop_shadow(&mut rgba, cw, ch, s, scale),
            CssFilterOp::Brightness(_)
            | CssFilterOp::Contrast(_)
            | CssFilterOp::Grayscale(_)
            | CssFilterOp::Opacity(_)
            | CssFilterOp::Saturate(_) => apply_color_filter(&mut rgba, op),
            CssFilterOp::Unsupported => {}
        }
    }

    Some(RasterizedBitmap {
        width: cw,
        height: ch,
        premul_rgba: rgba,
    })
}

/// Rasterize one or more CSS `text-shadow` layers from a line's combined A8 glyph coverage mask
/// (`gw × gh` device pixels). Returns `(premul_rgba_bitmap, offset_left_px, offset_top_px)`
/// relative to the input mask's top-left corner.
pub fn raster_text_shadows_premul_rgba(
    glyph_alpha: &[u8],
    gw: u32,
    gh: u32,
    shadows: &[CssShadow],
    scale: f32,
) -> Option<(RasterizedBitmap, i32, i32)> {
    if gw == 0
        || gh == 0
        || shadows.is_empty()
        || glyph_alpha.len() < (gw as usize) * (gh as usize)
    {
        return None;
    }
    let (mut pad_l, mut pad_t, mut pad_r, mut pad_b) = (0i32, 0i32, 0i32, 0i32);
    for s in shadows {
        let dx = (s.x as f32 * scale).round() as i32;
        let dy = (s.y as f32 * scale).round() as i32;
        let br = ((s.blur as f32 * 1.5) * scale).ceil() as i32 + 2;
        pad_l = pad_l.max(br - dx);
        pad_t = pad_t.max(br - dy);
        pad_r = pad_r.max(br + dx);
        pad_b = pad_b.max(br + dy);
    }
    let cw = gw + (pad_l + pad_r) as u32;
    let ch = gh + (pad_t + pad_b) as u32;
    if cw > 4096 || ch > 4096 {
        return None;
    }
    let mut canvas = BoxCanvas::new(cw, ch, Transform::IDENTITY, (0, 0))?;
    for s in shadows.iter().rev() {
        let dx = pad_l + (s.x as f32 * scale).round() as i32;
        let dy = pad_t + (s.y as f32 * scale).round() as i32;
        let sigma = (s.blur as f32 * 0.5) * scale;
        canvas.blurred_mask(glyph_alpha, gw, dx, dy, sigma, svg_rgba(s.color));
    }
    Some((
        RasterizedBitmap {
            width: cw,
            height: ch,
            premul_rgba: canvas.finish().data,
        },
        -pad_l,
        -pad_t,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_css::{ConicGradient, GradientStop, Length, RadialGradient, RadialShape, RadialSize};

    #[test]
    fn color_filters_match_w3c_grayscale_and_brightness() {
        let mut px = vec![255, 0, 0, 255];
        apply_color_filter(&mut px, CssFilterOp::Grayscale(1.0));
        assert_eq!(px, vec![54, 54, 54, 255]);

        let mut px2 = vec![100, 100, 100, 255];
        apply_color_filter(&mut px2, CssFilterOp::Brightness(1.4));
        assert_eq!(px2, vec![140, 140, 140, 255]);

        let mut px3 = vec![200, 100, 50, 255];
        apply_color_filter(&mut px3, CssFilterOp::Opacity(0.5));
        assert_eq!(px3[3], 128);
    }

    #[test]
    fn outline_solid_paints_outside_border_box_at_offset() {
        let mut fx = Rare::<EffectsStyle>::new();
        {
            let w = fx.write();
            w.outline_style = CssOutlineStyle::Solid;
            w.outline_width = 3.0;
            w.outline_offset = 4.0;
            w.outline_color = Some(Rgba {
                r: 0.0,
                g: 0.0,
                b: 1.0,
                a: 1.0,
            });
        }
        let spec = BoxEffectSpec {
            w: 40.0,
            h: 30.0,
            radii: [0.0; 4],
            border_widths: [0.0; 4],
            border_color: 0,
            bg_argb: 0xFFFF_FFFF,
            text_color_argb: 0xFF00_0000,
            background_clip: 0,
            css_background: Rare::new(),
            css_effects: fx,
            children: Vec::new(),
            clip_children: false,
            ua_focus_ring: false,
        };
        let outsets = effects_outsets(&spec.css_effects, 1.0);
        let bmp = raster_box_effects_premul_rgba(&spec, 1.0).unwrap();
        let ox = outsets[3].round() as u32;
        let oy = outsets[0].round() as u32;
        let px = |x: u32, y: u32| -> [u8; 4] {
            let i = ((y * bmp.width + x) * 4) as usize;
            [
                bmp.premul_rgba[i],
                bmp.premul_rgba[i + 1],
                bmp.premul_rgba[i + 2],
                bmp.premul_rgba[i + 3],
            ]
        };
        assert_eq!(px(ox + 20, oy - 2)[3], 0);
        assert_eq!(px(ox + 20, oy - 5), [0, 0, 255, 255]);
        assert_eq!(px(ox + 20, oy + 15), [255, 255, 255, 255]);
    }

    #[test]
    fn inset_shadow_stays_inside_box() {
        let mut fx = Rare::<EffectsStyle>::new();
        fx.write().box_shadow.push(CssShadow {
            x: 0.0,
            y: 0.0,
            blur: 0.0,
            spread: 4.0,
            color: Rgba {
                r: 1.0,
                g: 0.0,
                b: 0.0,
                a: 1.0,
            },
            inset: true,
        });
        let spec = BoxEffectSpec {
            w: 40.0,
            h: 30.0,
            radii: [0.0; 4],
            border_widths: [0.0; 4],
            border_color: 0,
            bg_argb: 0xFFFF_FFFF,
            text_color_argb: 0xFF00_0000,
            background_clip: 0,
            css_background: Rare::new(),
            css_effects: fx,
            children: Vec::new(),
            clip_children: false,
            ua_focus_ring: false,
        };
        let bmp = raster_box_effects_premul_rgba(&spec, 1.0).unwrap();
        let px = |x: u32, y: u32| -> [u8; 4] {
            let i = ((y * bmp.width + x) * 4) as usize;
            [
                bmp.premul_rgba[i],
                bmp.premul_rgba[i + 1],
                bmp.premul_rgba[i + 2],
                bmp.premul_rgba[i + 3],
            ]
        };
        assert_eq!(px(20, 2), [255, 0, 0, 255]);
        assert_eq!(px(20, 15), [255, 255, 255, 255]);
    }

    #[test]
    fn radial_and_conic_gradients_trigger_effects_raster() {
        let center = (Length::Percent(50.0), Length::Percent(50.0));
        let stops = vec![
            GradientStop {
                color: Rgba::BLACK,
                position: None,
            },
            GradientStop {
                color: Rgba::WHITE,
                position: None,
            },
        ];
        let mut bg = Rare::<BackgroundStyle>::new();
        let fx = Rare::<EffectsStyle>::new();
        assert!(!needs_effects_or_complex_gradient(&bg, &fx, false));
        bg.write().background_radial = Some(RadialGradient {
            shape: RadialShape::Ellipse,
            size: RadialSize::ClosestSide,
            center,
            stops: stops.clone(),
        });
        assert!(needs_effects_or_complex_gradient(&bg, &fx, false));
        let spec = BoxEffectSpec {
            w: 20.0,
            h: 20.0,
            radii: [0.0; 4],
            border_widths: [0.0; 4],
            border_color: 0,
            bg_argb: 0,
            text_color_argb: 0xFF00_0000,
            background_clip: 0,
            css_background: bg.clone(),
            css_effects: fx.clone(),
            children: Vec::new(),
            clip_children: false,
            ua_focus_ring: false,
        };
        let bmp = raster_box_effects_premul_rgba(&spec, 1.0).unwrap();
        assert_eq!(bmp.width, 20);
        assert_eq!(bmp.height, 20);

        bg.write().background_radial = None;
        bg.write().background_conic = Some(ConicGradient {
            center,
            stops: stops.clone(),
            from: 45.0,
        });
        assert!(needs_effects_or_complex_gradient(&bg, &fx, false));

        // Axis-aligned opaque linear gradients stay on the fast native path; diagonal and
        // semi-transparent linear gradients route through the shared CSS pixel-space rasterizer.
        bg.write().background_conic = None;
        bg.write().background_gradient = Some(bake_css::LinearGradient {
            direction: bake_css::GradientDirection::Angle(180.0),
            stops: stops.clone(),
        });
        assert!(!needs_effects_or_complex_gradient(&bg, &fx, false));
        bg.write().background_gradient = Some(bake_css::LinearGradient {
            direction: bake_css::GradientDirection::Angle(135.0),
            stops: stops.clone(),
        });
        assert!(needs_effects_or_complex_gradient(&bg, &fx, false));
        bg.write().background_gradient = Some(bake_css::LinearGradient {
            direction: bake_css::GradientDirection::Corner { x: 1, y: 1 },
            stops,
        });
        assert!(needs_effects_or_complex_gradient(&bg, &fx, false));
    }

    #[test]
    fn dashed_outline_uses_blink_device_thickness_ratio() {
        let mut fx = Rare::<EffectsStyle>::new();
        fx.write().outline_style = CssOutlineStyle::Dashed;
        fx.write().outline_width = 2.0;
        fx.write().outline_offset = 2.0;
        fx.write().outline_color = Some(Rgba {
            r: 0.0,
            g: 0.0,
            b: 0.0,
            a: 1.0,
        });
        let spec = BoxEffectSpec {
            w: 80.0,
            h: 50.0,
            radii: [0.0; 4],
            border_widths: [0.0; 4],
            border_color: 0,
            bg_argb: 0xFFFF_FFFF,
            text_color_argb: 0xFF00_0000,
            background_clip: 0,
            css_background: Rare::new(),
            css_effects: fx,
            children: Vec::new(),
            clip_children: false,
            ua_focus_ring: false,
        };
        let count_top_runs = |scale: f32| -> usize {
            let outsets = effects_outsets(&spec.css_effects, scale);
            let bmp = raster_box_effects_premul_rgba(&spec, scale).unwrap();
            let y = ((outsets[0] - 3.0) * scale).round() as u32;
            let mut runs = 0;
            let mut in_run = false;
            for x in 0..bmp.width {
                let a = bmp.premul_rgba[((y * bmp.width + x) * 4 + 3) as usize];
                if a > 128 {
                    if !in_run {
                        runs += 1;
                        in_run = true;
                    }
                } else {
                    in_run = false;
                }
            }
            runs
        };
        // At 1x (2 device px < 3), Blink uses 3:2 -> 9 dashes across 88px;
        // at 2x/3x (>= 3 device px), Blink uses 2:1 -> 15 dashes across 88px.
        assert_eq!(count_top_runs(1.0), 9);
        assert_eq!(count_top_runs(2.0), 15);
        assert_eq!(count_top_runs(3.0), 15);
    }

    #[test]
    fn drop_shadow_projects_svg_child_bitmap_into_outset() {
        let mut fx: Rare<EffectsStyle> = Rare::new();
        fx.write().filter = vec![CssFilterOp::DropShadow(CssShadow {
            inset: false,
            x: 0.0,
            y: 30.0,
            blur: 0.0,
            spread: 0.0,
            color: Rgba {
                r: 0.0,
                g: 136.0 / 255.0,
                b: 1.0,
                a: 1.0,
            },
        })];
        // Solid opaque 10x4 orange SVG bitmap at (0, 0).
        let mut svg_pix = Vec::with_capacity(10 * 4 * 4);
        for _ in 0..(10 * 4) {
            svg_pix.extend_from_slice(&[255, 68, 0, 255]);
        }
        let spec = BoxEffectSpec {
            w: 10.0,
            h: 4.0,
            radii: [0.0; 4],
            border_widths: [0.0; 4],
            border_color: 0,
            bg_argb: 0,
            text_color_argb: 0xFF00_0000,
            background_clip: 0,
            css_background: Rare::new(),
            css_effects: fx,
            children: vec![EffectChildBox {
                x: 0.0,
                y: 0.0,
                w: 10.0,
                h: 4.0,
                radii: [0.0; 4],
                bg_argb: 0,
                border_widths: [0.0; 4],
                border_color: 0,
                css_background: Rare::new(),
                svg_rgba: Some((10, 4, svg_pix)),
            }],
            clip_children: false,
            ua_focus_ring: false,
        };
        let bmp = raster_box_effects_premul_rgba(&spec, 1.0).unwrap();
        let outsets = effects_outsets(&spec.css_effects, 1.0);
        // Original SVG pixel at (5, 2) stays orange; projected drop-shadow at (5, 32) is #0088ff.
        let ox = outsets[3].round() as u32;
        let oy = outsets[0].round() as u32;
        let i_src = (((oy + 2) * bmp.width + (ox + 5)) * 4) as usize;
        let i_sh = (((oy + 32) * bmp.width + (ox + 5)) * 4) as usize;
        assert_eq!(&bmp.premul_rgba[i_src..i_src + 4], &[255, 68, 0, 255]);
        assert_eq!(&bmp.premul_rgba[i_sh..i_sh + 4], &[0, 136, 255, 255]);
    }

    #[test]
    fn ua_focus_ring_paints_chromium_blue_and_white_halo_with_outsets() {
        let spec = BoxEffectSpec {
            w: 28.0,
            h: 28.0,
            radii: [6.0; 4],
            border_widths: [0.0; 4],
            border_color: 0,
            bg_argb: 0,
            text_color_argb: 0xFF00_0000,
            background_clip: 0,
            css_background: Rare::new(),
            css_effects: Rare::new(),
            children: Vec::new(),
            clip_children: false,
            ua_focus_ring: true,
        };
        let outsets = effects_outsets_for_spec(&spec, 2.0);
        assert!(outsets.iter().all(|&o| o >= 2.0));
        let bmp = raster_box_effects_premul_rgba(&spec, 2.0).unwrap();
        let ox = (outsets[3] * 2.0).round() as usize;
        let oy = (outsets[0] * 2.0).round() as usize;
        // Mid-top edge straddling y = 0..2px: blue #005FCC at y = oy (border edge), white halo
        // outside at y = oy - 3 (1.5 CSS px outside).
        let px = |x: usize, y: usize| -> [u8; 4] {
            let i = (y * bmp.width as usize + x) * 4;
            [
                bmp.premul_rgba[i],
                bmp.premul_rgba[i + 1],
                bmp.premul_rgba[i + 2],
                bmp.premul_rgba[i + 3],
            ]
        };
        assert_eq!(px(ox + 28, oy), [0, 95, 204, 255]);
        assert_eq!(px(ox + 28, oy - 3), [255, 255, 255, 255]);
        assert_eq!(px(ox + 28, oy + 28)[3], 0);
    }

    #[test]
    fn blur_premul_rgba_mirror_preserves_uniform_field_and_reflects_edges() {
        let mut uniform = vec![0u8; 8 * 8 * 4];
        for px in uniform.chunks_exact_mut(4) {
            px.copy_from_slice(&[200, 150, 100, 255]);
        }
        blur_premul_rgba_mirror(&mut uniform, 8, 8, 4.0);
        for px in uniform.chunks_exact(4) {
            assert_eq!(px, &[200, 150, 100, 255]);
        }

        // Single-column bright stripe at x=0 mirrors across x=0 (`-1 -> 0`, `-2 -> 1`, ...),
        // keeping x=0 brighter than zero-padded blur.
        let mut mir = vec![0u8; 8 * 4 * 4];
        let mut zero = vec![0u8; 8 * 4 * 4];
        for y in 0..4 {
            for x in 0..8 {
                let v = if x == 0 { 240 } else { 40 };
                let i = (y * 8 + x) * 4;
                mir[i..i + 4].copy_from_slice(&[v, v, v, 255]);
                zero[i..i + 4].copy_from_slice(&[v, v, v, 255]);
            }
        }
        blur_premul_rgba_mirror(&mut mir, 8, 4, 2.0);
        blur_premul_rgba(&mut zero, 8, 4, 2.0);
        assert!(mir[0] > zero[0] + 30, "mirrored edge {} should stay much brighter than zero-pad {}", mir[0], zero[0]);
        assert_eq!(mir[3], 255);
    }
}
