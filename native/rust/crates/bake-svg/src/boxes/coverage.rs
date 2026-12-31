//! How much of each pixel a path covers.

use super::{BoxCanvas, mul_div255_round};
use crate::skia::{SkPath, aaa};

/// A coverage mask over device pixels `left .. left + width`, `top .. top + height` (bitmap
/// pixels, not absolute device pixels).
pub(super) struct Coverage {
    pub(super) left: i32,
    pub(super) top: i32,
    pub(super) width: i32,
    pub(super) height: i32,
    pub(super) data: Vec<u8>,
}

impl Coverage {
    pub(super) fn at(&self, x: i32, y: i32) -> u8 {
        if x < self.left || y < self.top || x >= self.left + self.width || y >= self.top + self.height {
            return 0;
        }
        self.data[((y - self.top) * self.width + (x - self.left)) as usize]
    }

    /// Multiplies each pixel by `factor` / 255.
    pub(super) fn scale_by(&mut self, factor: impl Fn(i32, i32) -> u8) {
        for (i, value) in self.data.iter_mut().enumerate() {
            let (x, y) = (i as i32 % self.width, i as i32 / self.width);
            let factor = u32::from(factor(self.left + x, self.top + y));
            *value = mul_div255_round(u32::from(*value), factor) as u8;
        }
    }
}

impl BoxCanvas {
    /// This bitmap is one part of a larger one of `width` × `height` px, whose top-left pixel is
    /// the device origin: every pixel is painted exactly as there. Without it, a path's edges are
    /// cut at this bitmap, and that changes how the curves in it are smoothed a little: all edges
    /// in a row are walked in the same steps, so those of a cut-off corner are missing. A cut
    /// below a curve was seen to change it too.
    pub fn part_of(mut self, width: u32, height: u32) -> Self {
        self.whole = (0, 0, width as i32, height as i32);
        self
    }

    /// Coverage of a box-space path, in the bitmap, grown by `margin` px on every side.
    pub(super) fn coverage(&self, path: &SkPath, margin: i32) -> Option<Coverage> {
        let mut device = path.clone();
        device.transform(&self.matrix);
        self.device_coverage(&device, margin)
    }

    pub(super) fn device_coverage(&self, device: &SkPath, margin: i32) -> Option<Coverage> {
        let (l, t, r, b) = device.bounds()?;
        let (ox, oy) = self.origin;
        let px = |v: f32| (v as i32).clamp(-(1 << 20), 1 << 20);
        let whole = self.whole;
        // Where the path's edges are cut, and the part of it that this bitmap holds.
        let edges = (
            (px(l.floor()) - 1 - margin).max(whole.0 - margin),
            (px(t.floor()) - 1 - margin).max(whole.1 - margin),
            (px(r.ceil()) + 1 + margin).min(whole.2 + margin),
            (px(b.ceil()) + 1 + margin).min(whole.3 + margin),
        );
        let clip = (
            edges.0.max(ox - margin),
            edges.1.max(oy - margin),
            edges.2.min(ox + self.width as i32 + margin),
            edges.3.min(oy + self.height as i32 + margin),
        );
        if clip.0 >= clip.2 || clip.1 >= clip.3 {
            return None;
        }
        let (width, height) = (clip.2 - clip.0, clip.3 - clip.1);
        let mut data = vec![0u8; width as usize * height as usize];
        let mut target = aaa::Target { data: &mut data, width, origin: (clip.0, clip.1), clip, touched: None };
        aaa::fill_path_part(device, &mut target, edges);
        Some(Coverage { left: clip.0 - ox, top: clip.1 - oy, width, height, data })
    }
}

#[cfg(test)]
mod tests {
    use super::super::{RingHole, RingPart, RoundedRect};
    use super::*;
    use crate::{SvgRgba, Transform};

    const SIZE: [u32; 2] = [300, 200];
    const PART: [u32; 2] = [100, 62];

    /// The premultiplied pixels of one part of a box with four different corners: its background
    /// and a ring whose sides meet on a diagonal. Moved by a quarter of a pixel.
    fn paint([x, y]: [u32; 2], [w, h]: [u32; 2], as_part: bool) -> Vec<u8> {
        let to_part = Transform::translation(0.25 - f64::from(x), -f64::from(y));
        let mut canvas = BoxCanvas::new(w, h, to_part, (x as i32, y as i32)).unwrap();
        if as_part {
            canvas = canvas.part_of(SIZE[0], SIZE[1]);
        }
        let outer = RoundedRect::new(0.0, 0.0, 299.0, 200.0, [(80.0, 60.0), (12.0, 12.0), (0.0, 0.0), (48.0, 48.0)]);
        let inner = RoundedRect::new(24.0, 6.0, 273.0, 194.0, [(56.0, 54.0), (10.0, 6.0), (0.0, 0.0), (24.0, 48.0)]);
        let red = SvgRgba { r: 1.0, g: 0.0, b: 0.0, a: 1.0 };
        let blue = SvgRgba { r: 0.0, g: 0.0, b: 1.0, a: 0.5 };
        canvas.fill_rrect(&outer, blue);
        let upper = [[0.0, 0.0], [299.0, 0.0], [299.0, 200.0]];
        let lower = [[0.0, 0.0], [299.0, 200.0], [0.0, 200.0]];
        let parts = [RingPart { outline: &upper, color: red }, RingPart { outline: &lower, color: blue }];
        canvas.fill_ring_parts(&outer, &RingHole::Rounded(inner), &parts);
        canvas.finish().data
    }

    /// Pixels that differ from the whole bitmap, over all parts of it.
    fn differences(as_part: bool) -> usize {
        let whole = paint([0, 0], SIZE, false);
        let mut count = 0;
        for y in (0..SIZE[1]).step_by(PART[1] as usize) {
            for x in (0..SIZE[0]).step_by(PART[0] as usize) {
                let size = [PART[0].min(SIZE[0] - x), PART[1].min(SIZE[1] - y)];
                for (i, pixel) in paint([x, y], size, as_part).chunks_exact(4).enumerate() {
                    let (px, py) = (x + i as u32 % size[0], y + i as u32 / size[0]);
                    let at = (py * SIZE[0] + px) as usize * 4;
                    count += usize::from(pixel != &whole[at..at + 4]);
                }
            }
        }
        count
    }

    #[test]
    fn the_parts_of_a_bitmap_are_painted_as_the_whole() {
        assert_eq!(differences(true), 0);
        assert!(differences(false) > 0, "setup failed: these parts cut no curve's row");
    }
}
