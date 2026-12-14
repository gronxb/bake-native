//! Glyph runs drawn the way Chromium draws them on Windows (Windows glyph ink follow-up).
//!
//! Chromium rasterizes glyphs through Skia's DirectWrite scaler: the coverage from
//! `IDWriteGlyphRunAnalysis` (natural symmetric rendering, the ClearType 3x1 texture averaged to
//! one channel, the glyph origin at a whole device px vertically and a quarter px horizontally),
//! corrected by Skia's mask gamma table for the text colour's luminance (`SkTMaskGamma<3, 3, 3>`,
//! `SkTMaskGamma_build_correcting_lut`), then blended as plain coverage in the surface's (sRGB)
//! space. Direct2D's `DrawGlyphRun` applies its own gamma and enhanced contrast instead.
//!
//! Measured on this machine (`ink_probe` + `tests/e2e/parity5/ink-probe.ts`, "Bake Parity Sans"
//! at 12 / 14 / 16 / 20 / 28 px, 17 colour pairs): Chromium 159 headless shell, Chromium 159 headed
//! and Google Chrome 132 headed draw the same ink (within 2%). `DrawGlyphRun` with the system's
//! rendering parameters (gamma 1.8, enhanced contrast 0.5, grayscale enhanced contrast 1) drew dark
//! text at 1.05–1.17× Chromium's ink and light text at 0.81–0.87×; no Direct2D parameters close
//! that (gamma is capped at 2.2: light text stays at or below 0.89×). This path: 0.973–1.035× for
//! every size and colour (24 pairs, `opacity` included), per-pixel RMS 3.4 instead of 9.2 at
//! 14 px. The table's gamma 2.2 and contrast 1.0 are the best fit over a grid (gamma 1.0–2.4, contrast 0–1.25; the grayscale
//! texture fits worse: RMS 8.3).
//!
//! Cost: about 55 µs per glyph run (the analysis, an A8 bitmap per run); `examples/app`'s
//! snapshot first frame went from 13.5 to 16.5 ms (median of 10, rasterization 1.3 → 3.0 ms),
//! the no-snapshot launch did not move. One bitmap per device refilled for every run was slower
//! (6.7 ms: each refill makes Direct2D flush the draws still reading it).
//!
//! Runs Direct2D draws differently anyway (colour glyphs) and targets with a rotating or skewing
//! transform keep `DrawGlyphRun`. `BAKE_WIN_TEXT_MASK=0` turns this off (before / after
//! measurements); `BAKE_WIN_TEXT_GAMMA` / `BAKE_WIN_TEXT_CONTRAST` override the table (fitting).

use std::sync::OnceLock;

use windows::Win32::Graphics::Direct2D::Common::{D2D_RECT_F, D2D_SIZE_U, D2D1_ALPHA_MODE_PREMULTIPLIED, D2D1_COLOR_F, D2D1_PIXEL_FORMAT};
use windows::Win32::Graphics::Direct2D::*;
use windows::Win32::Graphics::DirectWrite::*;
use windows::Win32::Graphics::Dxgi::Common::DXGI_FORMAT_A8_UNORM;
use windows_numerics::{Matrix3x2, Vector2};

struct Params {
    on: bool,
    /// Glyph mask gamma tables, by the text colour's luminance (3 bits).
    tables: Box<[[u8; 256]; 8]>,
}

fn env_f32(name: &str) -> Option<f32> {
    std::env::var(name).ok().and_then(|v| v.parse().ok())
}

fn params() -> &'static Params {
    static P: OnceLock<Params> = OnceLock::new();
    P.get_or_init(|| {
        let gamma = env_f32("BAKE_WIN_TEXT_GAMMA").unwrap_or(GAMMA);
        let contrast = env_f32("BAKE_WIN_TEXT_CONTRAST").unwrap_or(CONTRAST);
        let mut tables = Box::new([[0u8; 256]; 8]);
        for (i, t) in tables.iter_mut().enumerate() {
            *t = correcting_lut(scale255_3(i as u8), contrast, gamma);
        }
        Params { on: std::env::var("BAKE_WIN_TEXT_MASK").map_or(true, |v| v != "0"), tables }
    })
}

/// The mask gamma table's gamma (paint and device) and contrast (see the module docs).
const GAMMA: f32 = 2.2;
const CONTRAST: f32 = 1.0;

/// `sk_t_scale255<3>`: a 3-bit value spread over 0..=255 by bit replication.
fn scale255_3(v: u8) -> u8 {
    (v << 5) | (v << 2) | (v >> 1)
}

/// `SkTMaskGamma_build_correcting_lut` with Skia's gamma colour space (`pow`, gamma != 1) or a
/// linear one (gamma == 1), the same space for paint and device.
fn correcting_lut(src_i: u8, contrast: f32, gamma: f32) -> [u8; 256] {
    let to_luma = |v: f32| if gamma == 1.0 { v } else { v.powf(gamma) };
    let from_luma = |l: f32| if gamma == 1.0 { l } else { l.powf(1.0 / gamma) };
    let apply_contrast = |a: f32, c: f32| a + (1.0 - a) * c * a;
    let src = src_i as f32 / 255.0;
    let lin_src = to_luma(src);
    let dst = 1.0 - src;
    let lin_dst = to_luma(dst);
    let adjusted = contrast * lin_dst;
    let mut table = [0u8; 256];
    for (i, t) in table.iter_mut().enumerate() {
        let a = apply_contrast(i as f32 / 255.0, adjusted);
        let v = if (src - dst).abs() < 1.0 / 256.0 {
            a
        } else {
            let out = from_luma(lin_src * a + (1.0 - a) * lin_dst);
            (out - dst) / (src - dst)
        };
        *t = (255.0 * v).round().clamp(0.0, 255.0) as u8;
    }
    table
}

/// The table for a text colour: the nearest 3-bit canonical level of its green channel
/// (`scale255_3(0..=7)` = `0, 36, 73, 109, 146, 182, 219, 255`). Skia keeps the luminance colour
/// per channel (`SkMaskGamma::CanonicalColor`) and an A8 mask takes the green channel's table
/// (`SkTMaskPreBlend::fG`). Measured on Chromium 159 (`ink_probe`): `#f59e0b` (G=158, ink 632.63)
/// and `#16a34a` (G=163, ink 632.66) both land in bucket 4 (nearest to 146), whereas `G >> 5` split
/// them at 160 and pushed `#16a34a` to bucket 5 (+6.94% excess ink).
fn luminance_bucket(c: &D2D1_COLOR_F) -> usize {
    let g = (c.g.clamp(0.0, 1.0) * 255.0).round() as u32;
    ((g * 7 + 127) / 255) as usize
}

/// Skia's `SkComputeLuminance` (`SkColorPriv.h`) used by `SkScalerContext_DW` `RGBToA8` to
/// collapse a DirectWrite 3x1 ClearType subpixel triplet `[R, G, B]` to a single A8 coverage byte
/// (`6966 + 23436 + 2366 == 32768`, exact Rec. 709 weights `0.2126 R + 0.7152 G + 0.0722 B`).
#[inline]
fn cleartype_to_a8(r: u8, g: u8, b: u8) -> usize {
    ((u32::from(r) * 6966 + u32::from(g) * 23436 + u32::from(b) * 2366) >> 15) as usize
}

/// The whole device px a glyph run's baseline `y` (device px) goes to, as Skia rounds it
/// (floor(y + 0.5)), from a device-px LayoutUnit (1/64) first: a baseline exactly on a half
/// device px (a top at 57.5 device px plus a whole-px ascent) arrives as 101.4999 through f32
/// DIPs and the 1.5x transform, and must round up as Chrome's 101.5 does.
fn whole_px_baseline(y: f32) -> f32 {
    let unit = (y as f64 * 64.0).round() / 64.0;
    (unit + 0.5).floor() as f32
}

/// Draws `run` at `at` (DIPs, the target's transform applies) as Chromium does. Returns false
/// when it is off or the target cannot be drawn this way (the caller uses `DrawGlyphRun`).
pub(crate) fn draw(
    rt: &ID2D1RenderTarget,
    factory: &IDWriteFactory4,
    brush: &ID2D1SolidColorBrush,
    color: D2D1_COLOR_F,
    at: Vector2,
    run: &DWRITE_GLYPH_RUN,
) -> bool {
    let p = params();
    if !p.on || run.glyphCount == 0 {
        return p.on;
    }
    unsafe {
        let mut m = Matrix3x2::default();
        rt.GetTransform(&mut m);
        let (mut dpi_x, mut dpi_y) = (0.0f32, 0.0f32);
        rt.GetDpi(&mut dpi_x, &mut dpi_y);
        // Axis-aligned, uniform scale only (a rotated or skewed view keeps DrawGlyphRun).
        if m.M12 != 0.0 || m.M21 != 0.0 || !(m.M11 > 0.0) || (m.M11 - m.M22).abs() > 1e-4 || (dpi_x - dpi_y).abs() > 1e-3 || !(dpi_x > 0.0) {
            return false;
        }
        let k = dpi_x / 96.0;
        let scale = m.M11 * k;
        // The glyph origin in device px: y at a whole px, x at a quarter (Skia's axis-aligned
        // subpixel positioning).
        let (px, py) = ((at.X * m.M11 + m.M31) * k, (at.Y * m.M22 + m.M32) * k);
        let oy = whole_px_baseline(py);
        let qx = (px * 4.0 + 0.5).floor() / 4.0;
        let ox = qx.floor();
        let t = DWRITE_MATRIX { m11: scale, m12: 0.0, m21: 0.0, m22: scale, dx: qx - ox, dy: 0.0 };
        let Ok(analysis) = factory.CreateGlyphRunAnalysis(
            run,
            Some(&t),
            DWRITE_RENDERING_MODE1_NATURAL_SYMMETRIC,
            DWRITE_MEASURING_MODE_NATURAL,
            DWRITE_GRID_FIT_MODE_DEFAULT,
            DWRITE_TEXT_ANTIALIAS_MODE_CLEARTYPE,
            0.0,
            0.0,
        ) else {
            return false;
        };
        let texture = DWRITE_TEXTURE_CLEARTYPE_3x1;
        let Ok(b) = analysis.GetAlphaTextureBounds(texture) else { return false };
        let (w, h) = ((b.right - b.left).max(0) as u32, (b.bottom - b.top).max(0) as u32);
        if w == 0 || h == 0 {
            return true; // no ink (spaces)
        }
        let mut rgb = vec![0u8; (w * h * 3) as usize];
        if analysis.CreateAlphaTexture(texture, &b, &mut rgb).is_err() {
            return false;
        }
        // Skia's A8 from the ClearType 3x1 texture (`SkScalerContext_DW` `RGBToA8`): collapse RGB
        // subpixel coverages via `SkComputeLuminance`, then apply the text colour's mask-gamma table.
        let table = &p.tables[luminance_bucket(&color)];
        let mask: Vec<u8> = rgb.chunks_exact(3).map(|px| table[cleartype_to_a8(px[0], px[1], px[2])]).collect();
        let props = D2D1_BITMAP_PROPERTIES {
            pixelFormat: D2D1_PIXEL_FORMAT { format: DXGI_FORMAT_A8_UNORM, alphaMode: D2D1_ALPHA_MODE_PREMULTIPLIED },
            dpiX: 96.0,
            dpiY: 96.0,
        };
        let Ok(bitmap) = rt.CreateBitmap(D2D_SIZE_U { width: w, height: h }, Some(mask.as_ptr().cast()), w, &props) else { return false };
        // Device px: undo the DPI scale, no other transform.
        rt.SetTransform(&Matrix3x2 { M11: 1.0 / k, M12: 0.0, M21: 0.0, M22: 1.0 / k, M31: 0.0, M32: 0.0 });
        let aa = rt.GetAntialiasMode();
        rt.SetAntialiasMode(D2D1_ANTIALIAS_MODE_ALIASED);
        let dest = D2D_RECT_F { left: ox + b.left as f32, top: oy + b.top as f32, right: ox + b.right as f32, bottom: oy + b.bottom as f32 };
        rt.FillOpacityMask(&bitmap, brush, D2D1_OPACITY_MASK_CONTENT_GRAPHICS, Some(&dest), None);
        rt.SetAntialiasMode(aa);
        rt.SetTransform(&m);
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn linear_table_is_identity() {
        for src in [0u8, 73, 146, 255] {
            let t = correcting_lut(src, 0.0, 1.0);
            assert!(t.iter().enumerate().all(|(i, &v)| v as usize == i), "src {src}");
        }
    }

    #[test]
    fn tables_keep_the_ends_and_boost_light_text_more() {
        let p = params();
        for t in p.tables.iter() {
            assert_eq!((t[0], t[255]), (0, 255));
            assert!(t.windows(2).all(|w| w[0] <= w[1]), "monotonic");
        }
        // Light text gets more coverage than dark text at the same mask value (Skia's gamma).
        assert!(p.tables[7][64] > p.tables[0][64] + 40, "{} vs {}", p.tables[7][64], p.tables[0][64]);
    }

    #[test]
    fn table_follows_the_green_channel() {
        let c = |r: f32, g: f32, b: f32| D2D1_COLOR_F { r, g, b, a: 1.0 };
        assert_eq!(luminance_bucket(&c(0.0, 0.0, 0.0)), 0);
        assert_eq!(luminance_bucket(&c(1.0, 1.0, 1.0)), 7);
        // #d81f38: green 31 (nearest to canonical 36 -> bucket 1, virtually identical to bucket 0).
        assert_eq!(luminance_bucket(&c(216.0 / 255.0, 31.0 / 255.0, 56.0 / 255.0)), 1);
        assert_eq!(luminance_bucket(&c(37.0 / 255.0, 99.0 / 255.0, 235.0 / 255.0)), 3);
        // #f59e0b (G=158) and #16a34a (G=163) both map to bucket 4 (nearest to canonical 146).
        assert_eq!(luminance_bucket(&c(245.0 / 255.0, 158.0 / 255.0, 11.0 / 255.0)), 4);
        assert_eq!(luminance_bucket(&c(22.0 / 255.0, 163.0 / 255.0, 74.0 / 255.0)), 4);
    }

    #[test]
    fn cleartype_to_a8_matches_skia_luminance_weights() {
        for v in [0u8, 64, 128, 192, 255] {
            assert_eq!(cleartype_to_a8(v, v, v), usize::from(v));
        }
        // Asymmetric ClearType left vs right vertical stem edges: R weighted > B (0.2126 vs 0.0722).
        let left_edge = cleartype_to_a8(0, 128, 255);
        let right_edge = cleartype_to_a8(255, 128, 0);
        assert!(right_edge > left_edge + 25, "left={left_edge} right={right_edge}");
    }

    #[test]
    fn baseline_on_a_half_device_px_rounds_up() {
        // 101.5 device px reached through f32 DIPs and a 1.5x transform, a hair under the half.
        let y = 101.499_99f32;
        assert_eq!((y + 0.5).floor(), 101.0);
        assert_eq!(whole_px_baseline(y), 102.0);
        assert_eq!(whole_px_baseline(101.49), 101.0);
        assert_eq!(whole_px_baseline(101.5), 102.0);
        assert_eq!(whole_px_baseline(-3.5), -3.0);
    }
}

/// Chromium's coverage of `run` with its origin at `(x, y)` device px and `scale` device px
/// per DIP (the same analysis, origin snapping and gamma table as [`draw`]), for drawing into
/// a bitmap (`TextBackend::glyph_mask`). None when the masks are off or the analysis fails.
pub(crate) fn coverage(factory: &IDWriteFactory4, run: &DWRITE_GLYPH_RUN, (x, y): (f32, f32), scale: f32, color: D2D1_COLOR_F) -> Option<bake_text::GlyphMask> {
    let p = params();
    if !p.on {
        return None;
    }
    let oy = whole_px_baseline(y);
    let qx = (x * 4.0 + 0.5).floor() / 4.0;
    let ox = qx.floor();
    let t = DWRITE_MATRIX { m11: scale, m12: 0.0, m21: 0.0, m22: scale, dx: qx - ox, dy: 0.0 };
    unsafe {
        let analysis = factory
            .CreateGlyphRunAnalysis(
                run,
                Some(&t),
                DWRITE_RENDERING_MODE1_NATURAL_SYMMETRIC,
                DWRITE_MEASURING_MODE_NATURAL,
                DWRITE_GRID_FIT_MODE_DEFAULT,
                DWRITE_TEXT_ANTIALIAS_MODE_CLEARTYPE,
                0.0,
                0.0,
            )
            .ok()?;
        let texture = DWRITE_TEXTURE_CLEARTYPE_3x1;
        let b = analysis.GetAlphaTextureBounds(texture).ok()?;
        let (w, h) = ((b.right - b.left).max(0) as u32, (b.bottom - b.top).max(0) as u32);
        let mut coverage = Vec::new();
        if w > 0 && h > 0 {
            let mut rgb = vec![0u8; (w * h * 3) as usize];
            analysis.CreateAlphaTexture(texture, &b, &mut rgb).ok()?;
            let table = &p.tables[luminance_bucket(&color)];
            coverage = rgb.chunks_exact(3).map(|px| table[cleartype_to_a8(px[0], px[1], px[2])]).collect();
        }
        Some(bake_text::GlyphMask { left: ox as i32 + b.left, top: oy as i32 + b.top, width: w, height: h, coverage })
    }
}
