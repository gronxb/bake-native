//! Fast premultiplied solid-color alpha blending over coverage masks and row spans.

use tiny_skia::{BlendMode, Mask, PixmapMut, Shader};

/// Blends `paint` through `coverage` (the scratch mask, canvas-sized) over the pixel rectangle
/// (x0, y0, x1, y1). A solid color (nearly every SVG fill and stroke) is blended here with the
/// integer arithmetic of tiny-skia's lowp pipeline (`uniform_color`, `mask_u8`, `source_over`,
/// `div255(v) = (v + 255) >> 8`), so the pixels are the pipeline's, and only where the coverage
/// is not zero: a path's bounding box is mostly empty for strokes and outlines, and a pixel of
/// zero coverage keeps its value through source-over anyway. Other shaders go through the
/// pipeline over the rectangle.
pub(super) fn blend_covered(
    pixels: &mut PixmapMut<'_>,
    coverage: &Mask,
    (x0, y0, x1, y1): (i32, i32, i32, i32),
    paint: &tiny_skia::Paint<'_>,
) {
    blend_rows(pixels, coverage, (y0..y1).map(|y| (y, x0, x1)), (x0, y0, x1, y1), paint);
}

/// [`blend_covered`] over row spans `(y, x0, x1)` that hold all the non-zero coverage within
/// `bounds` (the pipeline, for other shaders, blends the whole of `bounds`).
pub(super) fn blend_rows(
    pixels: &mut PixmapMut<'_>,
    coverage: &Mask,
    rows: impl Iterator<Item = (i32, i32, i32)>,
    (x0, y0, x1, y1): (i32, i32, i32, i32),
    paint: &tiny_skia::Paint<'_>,
) {
    let solid = match (&paint.shader, paint.blend_mode) {
        (Shader::SolidColor(c), BlendMode::SourceOver) if !paint.force_hq_pipeline => Some(c.premultiply()),
        _ => None,
    };
    let Some(c) = solid else {
        if let Some(rect) = tiny_skia::Rect::from_ltrb(x0 as f32, y0 as f32, x1 as f32, y1 as f32) {
            pixels.fill_rect(rect, paint, tiny_skia::Transform::identity(), Some(coverage));
        }
        return;
    };
    // `push_uniform_color`: [0, 255] in a 16-bit lane.
    let lane = |v: f32| (v * 255.0 + 0.5) as u16;
    let src = [lane(c.red()), lane(c.green()), lane(c.blue()), lane(c.alpha())];
    let div255 = |v: u16| (v + 255) >> 8;
    // The source under each coverage, made the first time that coverage comes up (0: not yet,
    // or a source that is zero, which is cheap to make again). Over a transparent pixel it is
    // the result: the pixel's share below is zero.
    let mut scaled = [0u32; 256];
    let mut blend = |m: u8, p: &mut [u8]| {
        if m == 0 {
            return;
        }
        let mut s = scaled[m as usize];
        if s == 0 {
            let m = m as u16;
            s = u32::from_le_bytes([div255(src[0] * m) as u8, div255(src[1] * m) as u8, div255(src[2] * m) as u8, div255(src[3] * m) as u8]);
            scaled[m as usize] = s;
        }
        let s = s.to_le_bytes();
        if p == [0; 4] {
            p.copy_from_slice(&s);
        } else {
            let inv = 255 - s[3] as u16;
            for k in 0..4 {
                p[k] = (s[k] as u16 + div255(p[k] as u16 * inv)) as u8;
            }
        }
    };
    let stride = coverage.width() as usize;
    let cov = coverage.data();
    let dst = pixels.data_mut();
    for (y, a, b) in rows {
        let (from, to) = (y as usize * stride + a as usize, y as usize * stride + b as usize);
        // Eight pixels at a time, skipping those with no coverage.
        let mut cov = cov[from..to].chunks_exact(8);
        let mut out = dst[4 * from..4 * to].chunks_exact_mut(32);
        for (c, d) in (&mut cov).zip(&mut out) {
            if u64::from_ne_bytes(c.try_into().unwrap()) != 0 {
                for (&m, p) in c.iter().zip(d.chunks_exact_mut(4)) {
                    blend(m, p);
                }
            }
        }
        for (&m, p) in cov.remainder().iter().zip(out.into_remainder().chunks_exact_mut(4)) {
            blend(m, p);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tiny_skia::{Color, Pixmap};

    #[test]
    fn blend_rows_skips_zero_coverage_and_matches_tiny_skia_lowp() {
        let mut mask = Mask::new(10, 2).unwrap();
        mask.data_mut()[0] = 255;
        mask.data_mut()[9] = 128;
        mask.data_mut()[10 + 5] = 64;

        let mut fast = Pixmap::new(10, 2).unwrap();
        let mut ref_pm = Pixmap::new(10, 2).unwrap();
        let paint = tiny_skia::Paint {
            shader: Shader::SolidColor(Color::from_rgba(0.8, 0.2, 0.4, 0.75).unwrap()),
            anti_alias: false,
            ..tiny_skia::Paint::default()
        };
        blend_covered(&mut fast.as_mut(), &mask, (0, 0, 10, 2), &paint);
        ref_pm.fill_rect(
            tiny_skia::Rect::from_ltrb(0.0, 0.0, 10.0, 2.0).unwrap(),
            &paint,
            tiny_skia::Transform::identity(),
            Some(&mask),
        );
        assert_eq!(fast.data(), ref_pm.data());
    }
}
