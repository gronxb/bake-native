//! Paints a plain color through a coverage mask.

use super::{BoxCanvas, Coverage, div255, premul};
use crate::SvgRgba;

impl BoxCanvas {
    /// Paints `color` through `coverage`: Skia lowp's `scale_u8` + `srcover`.
    pub(super) fn blend(&mut self, coverage: &Coverage, color: SvgRgba) {
        let src = premul(color);
        if src[3] == 0 {
            return;
        }
        let (w, h) = (self.width as i32, self.height as i32);
        let x0 = coverage.left.max(0);
        let y0 = coverage.top.max(0);
        let x1 = (coverage.left + coverage.width).min(w);
        let y1 = (coverage.top + coverage.height).min(h);
        for y in y0..y1 {
            let row = ((y - coverage.top) * coverage.width) as usize;
            for x in x0..x1 {
                let c = coverage.data[row + (x - coverage.left) as usize] as u32;
                if c == 0 {
                    continue;
                }
                let i = (y as usize * self.width as usize + x as usize) * 4;
                let s = src.map(|v| if c == 255 { v as u32 } else { div255(v as u32 * c) });
                let inv = 255 - s[3];
                for k in 0..4 {
                    let d = self.pixels[i + k] as u32;
                    self.pixels[i + k] = (s[k] + div255(d * inv)).min(255) as u8;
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
