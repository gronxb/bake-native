//! CSS gradient stop interpolation and pixel-space rasterization (`linear`, `radial`, `conic`).

use bake_css::{BackgroundStyle, ConicGradient, LinearGradient, RadialGradient, Rgba};
use bake_svg::{BoxCanvas, RoundedRect, SvgRgba, Transform};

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
    raster_any_gradient_straight_rgba(
        bg.background_gradient.as_ref(),
        bg.background_radial.as_ref(),
        bg.background_conic.as_ref(),
        width,
        height,
        scale,
    )
}

/// Rasterize an optional linear, radial, or conic gradient into straight RGBA8 (`width * height * 4`).
pub(super) fn raster_any_gradient_straight_rgba(
    linear: Option<&LinearGradient>,
    radial: Option<&RadialGradient>,
    conic: Option<&ConicGradient>,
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
    if let Some(g) = radial {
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
    if let Some(g) = conic {
        let (cx, cy) = g.center_px(w, h);
        fill(g.resolved_stops(), &|x, y| {
            ((x - cx).atan2(cy - y).to_degrees() - g.from).rem_euclid(360.0) / 360.0
        });
        return out;
    }
    if let Some(g) = linear {
        let angle = g.angle(w, h);
        let length = LinearGradient::line_length(w, h, angle);
        let (sin, cos) = angle.to_radians().sin_cos();
        fill(g.resolved_stops(length), &|x, y| {
            0.5 + ((x - w / 2.0) * sin - (y - h / 2.0) * cos) / length
        });
    }
    out
}

/// Composite a straight-RGBA gradient image clipped by `clip_shape` into a premultiplied-RGBA8
/// pixel buffer (`dst` of dimensions `cw × ch`).
#[allow(clippy::too_many_arguments)]
pub(super) fn composite_gradient_into(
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
