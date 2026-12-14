//! W3C Filter Effects 1 pixel operations (`brightness`, `contrast`, `grayscale`, `saturate`,
//! `opacity`, separable Gaussian `blur`, and `drop-shadow`).

use bake_css::{CssFilterOp, CssShadow};
use bake_svg::{BoxCanvas, Transform};

use super::geometry::{composite_premul_over, svg_rgba};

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
pub(super) fn apply_drop_shadow(rgba: &mut Vec<u8>, w: u32, h: u32, s: CssShadow, scale: f32) {
    let alpha: Vec<u8> = rgba.chunks_exact(4).map(|p| p[3]).collect();
    let Some(mut canvas) = BoxCanvas::new(w, h, Transform::IDENTITY, (0, 0)) else {
        return;
    };
    let dx = (s.x as f32 * scale).round() as i32;
    let dy = (s.y as f32 * scale).round() as i32;
    let sigma = (s.blur as f32) * scale;
    canvas.blurred_mask(&alpha, w, dx, dy, sigma, svg_rgba(s.color));
    let mut out = canvas.finish().data;
    composite_premul_over(&mut out, rgba);
    *rgba = out;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn color_filters_match_w3c_grayscale_brightness_contrast_saturate_and_opacity() {
        let mut px = vec![255, 0, 0, 255];
        apply_color_filter(&mut px, CssFilterOp::Grayscale(1.0));
        assert_eq!(px, vec![54, 54, 54, 255]);

        let mut px2 = vec![100, 100, 100, 255];
        apply_color_filter(&mut px2, CssFilterOp::Brightness(1.4));
        assert_eq!(px2, vec![140, 140, 140, 255]);

        let mut px3 = vec![200, 100, 50, 255];
        apply_color_filter(&mut px3, CssFilterOp::Opacity(0.5));
        assert_eq!(px3[3], 128);

        let mut px4 = vec![255, 0, 0, 255];
        apply_color_filter(&mut px4, CssFilterOp::Saturate(0.0));
        assert_eq!(px4, vec![54, 54, 54, 255]);

        let mut px5 = vec![200, 50, 128, 255];
        apply_color_filter(&mut px5, CssFilterOp::Contrast(0.0));
        assert_eq!(px5, vec![128, 128, 128, 255]);

        // Transparent pixels remain untouched.
        let mut zero = vec![0, 0, 0, 0];
        apply_color_filter(&mut zero, CssFilterOp::Contrast(2.0));
        assert_eq!(zero, vec![0, 0, 0, 0]);
    }

    #[test]
    fn mirror_index_reflects_at_both_boundaries() {
        assert_eq!(mirror_index(-1, 1), 0);
        assert_eq!(mirror_index(-1, 4), 0);
        assert_eq!(mirror_index(-2, 4), 1);
        assert_eq!(mirror_index(4, 4), 3);
        assert_eq!(mirror_index(5, 4), 2);
        assert_eq!(mirror_index(8, 4), 0);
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
        assert!(
            mir[0] > zero[0] + 30,
            "mirrored edge {} should stay much brighter than zero-pad {}",
            mir[0],
            zero[0]
        );
        assert_eq!(mir[3], 255);
    }
}
