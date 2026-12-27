//! Paints a plain color through a coverage mask, as Skia's `SkARGB32_Blitter` does.
//!
//! `SkBlitter::UseLegacyBlitter` (`src/core/SkBlitter.cpp:658`) takes that blitter for every paint without a shader on
//! an sRGB bitmap, with a mask filter too. So boxes, borders, outlines and all shadows go through it. Gradients, images
//! and layers go through the raster pipeline, which rounds in another way. Lines of Skia 8a40104d (Chromium 159.0.8154.6).

use super::{BoxCanvas, Coverage, premul};
use crate::SvgRgba;

const EVEN: u32 = 0x00FF_00FF;

/// `SkAlphaMulQ` (`SkColorPriv.h:137`): the four channels of `color`, each times `scale` / 256, rounded down.
#[inline]
fn scaled(color: u32, scale: u32) -> u32 {
    ((((color & EVEN) * scale) >> 8) & EVEN) | ((((color >> 8) & EVEN) * scale) & !EVEN)
}

impl BoxCanvas {
    /// Paints `color` through `coverage`.
    ///
    /// The runs of a row (`SkBlitter_ARGB32.cpp:1470`, opaque `:1598`, black `:1693`; `SkBlitRow_opts.h:243`), a column
    /// (`:1647`) and a mask (`SkBlitMask_opts.h`, `blit_mask_d32_a8`) all come to this one rule. Not here: where the
    /// edge of a convex shape covers just two pixels of a row in part, `blitAntiH2` (`:1496`, `:1624`) rounds the sum
    /// once and not its two parts. That is 1 of 255 at most, and a coverage mask does not know those pixels.
    pub(super) fn blend(&mut self, coverage: &Coverage, color: SvgRgba) {
        let color = u32::from_le_bytes(premul(color).map(|channel| channel as u8));
        if color >> 24 == 0 {
            return;
        }
        let (x0, y0) = (coverage.left.max(0), coverage.top.max(0));
        let x1 = (coverage.left + coverage.width).min(self.width as i32);
        let y1 = (coverage.top + coverage.height).min(self.height as i32);
        if x0 >= x1 {
            return;
        }
        let len = (x1 - x0) as usize;
        for y in y0..y1 {
            let from = (y - coverage.top) as usize * coverage.width as usize + (x0 - coverage.left) as usize;
            let to = (y as usize * self.width as usize + x0 as usize) * 4;
            let (pixels, _) = self.pixels[to..to + len * 4].as_chunks_mut::<4>();
            for (pixel, &covered) in pixels.iter_mut().zip(&coverage.data[from..from + len]) {
                if covered != 0 {
                    let source = scaled(color, u32::from(covered) + 1);
                    let below = scaled(u32::from_le_bytes(*pixel), 256 - (source >> 24));
                    *pixel = (source + below).to_le_bytes();
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Transform;

    fn rgb(hex: &str) -> [u8; 3] {
        let [_, r, g, b] = u32::from_str_radix(hex, 16).expect("rrggbb").to_be_bytes();
        [r, g, b]
    }

    /// The soft pixels of a round corner in Chromium (`node tests/e2e/parity5/box-blend-probe.ts`), from Chromium's own
    /// coverage of them: only the mixing is tested here.
    #[test]
    fn a_partly_covered_pixel_has_chromiums_color() {
        let mut lines = include_str!("blend_chromium.txt").lines();
        let hex = |v: &str| u8::from_str_radix(v, 16).expect("a coverage");
        let data: Vec<u8> = lines.next().unwrap().split(' ').skip(1).map(hex).collect();
        let width = data.len();
        let coverage = Coverage { left: 0, top: 0, width: width as i32, height: 1, data };
        let (mut cases, mut different, mut wrong) = (0, 0, Vec::new());
        for line in lines {
            let words: Vec<&str> = line.split(' ').collect();
            let ([page_r, page_g, page_b], color) = (rgb(words[0]), rgb(words[1]));
            let mut canvas = BoxCanvas::new(width as u32, 1, Transform::IDENTITY, (0, 0)).unwrap();
            for pixel in canvas.pixels.chunks_exact_mut(4) {
                pixel.copy_from_slice(&[page_r, page_g, page_b, 255]);
            }
            let [r, g, b] = color.map(|v| f64::from(v) / 255.0);
            canvas.blend(&coverage, SvgRgba { r, g, b, a: words[2].parse::<f64>().unwrap() / 255.0 });
            assert_eq!(words.len() - 3, width);
            for (pixel, want) in canvas.pixels.chunks_exact(4).zip(&words[3..]) {
                let off = (0..3).map(|k| pixel[k].abs_diff(rgb(want)[k])).max().unwrap();
                different += usize::from(off > 0);
                if off > 1 || pixel[3] != 255 {
                    wrong.push(format!("{} on {}: {pixel:?} for {want}", words[1], words[0]));
                }
            }
            cases += 1;
        }
        assert_eq!((cases, width), (16, 40));
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
        // Skia mixes two such pixels side by side in another way (`blitAntiH2`), by 1 at most.
        assert!(different <= 115, "{different} of 640 pixels");
    }

    #[test]
    fn nothing_covered_changes_nothing_and_all_covered_is_the_color() {
        let mut canvas = BoxCanvas::new(3, 1, Transform::IDENTITY, (0, 0)).unwrap();
        canvas.pixels.copy_from_slice(&[9, 8, 7, 200].repeat(3));
        let coverage = Coverage { left: -1, top: 0, width: 3, height: 1, data: vec![255, 0, 255] };
        canvas.blend(&coverage, SvgRgba { r: 1.0, g: 0.0, b: 0.2, a: 1.0 });
        assert_eq!(canvas.pixels, [9, 8, 7, 200, 255, 0, 51, 255, 9, 8, 7, 200]);
    }
}
