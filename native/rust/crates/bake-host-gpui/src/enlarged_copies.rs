//! Copies of small pictures for drawing them larger than their pixels: which factor, how many bytes
//! a window may use for them, and their pixels.
//!
//! GPUI 0.2.2 packs the pictures of a window side by side in one texture and reads them with a
//! linear filter, so a picture that is enlarged shows a strip of its neighbour at its edges. A copy
//! that is at least as large as the picture is drawn has no such strip: the filter stays between
//! the centres of its outermost pixels. An odd factor puts a pixel of the copy on the centre of
//! each pixel of the picture. So a linear filter over the copy gives the same colours as one over
//! the picture, at every size.
//!
//! GPUI's own repair (zed-industries/gpui#370) is not in a release yet. With it, this file goes.

/// Larger pictures are drawn as they are.
const LONGEST_SIDE: u32 = 256;
/// The pixels of one copy.
const COPY_BYTES: usize = 8 * 1024 * 1024;
/// All copies of a window, those being made too, in main memory and in the GPU's texture.
const WINDOW_BYTES: usize = 32 * 1024 * 1024;
/// The largest texture GPUI makes.
const LONGEST_COPY_SIDE: u32 = 16384;

/// How many times wider and higher a copy is. Each is odd.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Factor {
    x: u32,
    y: u32,
}

impl Factor {
    /// For a picture of `source` pixels drawn at `drawn` device pixels. None when it is not
    /// enlarged, or when it gets no copy.
    pub fn for_drawing(source: [u32; 2], drawn: [f32; 2]) -> Option<Self> {
        let [x, y] = [0, 1].map(|axis| odd_factor(source[axis], drawn[axis]));
        let factor = Self { x, y };
        (factor != Self { x: 1, y: 1 } && factor.fits(source)).then_some(factor)
    }

    /// The factor for all sizes the two are for.
    pub fn max(self, other: Self) -> Self {
        Self {
            x: self.x.max(other.x),
            y: self.y.max(other.y),
        }
    }

    pub fn fits(self, source: [u32; 2]) -> bool {
        let [w, h] = self.size(source);
        source.iter().all(|side| (1..=LONGEST_SIDE).contains(side))
            && w.max(h) <= LONGEST_COPY_SIDE
            && self.bytes(source) <= COPY_BYTES
    }

    fn size(self, [w, h]: [u32; 2]) -> [u32; 2] {
        [w.saturating_mul(self.x), h.saturating_mul(self.y)]
    }

    pub fn bytes(self, source: [u32; 2]) -> usize {
        let [w, h] = self.size(source);
        (w as usize).saturating_mul(h as usize).saturating_mul(4)
    }
}

/// The smallest odd factor that is not below the scale.
fn odd_factor(source: u32, drawn: f32) -> u32 {
    // Whole device pixels in CSS px and back are not always whole.
    let drawn = (drawn - 1.0 / 64.0).ceil().max(0.0) as u32;
    drawn.div_ceil(source.max(1)).max(1) | 1
}

/// What the copies of a window use, counted twice: they are in main memory and in the texture.
#[derive(Debug, Default)]
pub(crate) struct Budget {
    used: usize,
}

impl Budget {
    /// False, with nothing taken, when there is no room.
    pub fn take(&mut self, copy: usize) -> bool {
        let used = self.used.saturating_add(copy.saturating_mul(2));
        let fits = used <= WINDOW_BYTES;
        if fits {
            self.used = used;
        }
        fits
    }

    pub fn give_back(&mut self, copy: usize) {
        self.used -= copy * 2;
    }
}

/// The copy's pixels, for four channels a pixel: a linear filter between the centres of the
/// picture's pixels, and its outermost pixels up to the edges.
pub(crate) fn enlarge(pixels: &[u8], source: [u32; 2], factor: Factor) -> Option<image::RgbaImage> {
    let [w, h] = source.map(|side| side as usize);
    if w == 0 || h == 0 || pixels.len() != w * h * 4 {
        return None;
    }
    let [out_w, out_h] = factor.size(source);
    let (fx, fy) = (factor.x as usize, factor.y as usize);
    let row_len = out_w as usize * 4;
    let mut out = Vec::with_capacity(row_len * out_h as usize);
    let columns: Vec<_> = (0..out_w as usize).map(|x| between(x, fx, w)).collect();
    let widen = |y: usize, row: &mut Vec<u32>| {
        let line = &pixels[y * w * 4..][..w * 4];
        row.clear();
        for &(left, right, part) in &columns {
            for c in 0..4 {
                let [left, right] = [left, right].map(|x| u32::from(line[x * 4 + c]));
                row.push(left * (factor.x - part) + right * part);
            }
        }
    };
    // The two lines of the picture around the copy's line, `factor.x` times too bright.
    let (mut above, mut below) = (Vec::with_capacity(row_len), Vec::with_capacity(row_len));
    let mut lines = None;
    let whole = factor.x * factor.y;
    for y in 0..out_h as usize {
        let (top, bottom, part) = between(y, fy, h);
        if lines != Some((top, bottom)) {
            widen(top, &mut above);
            widen(bottom, &mut below);
            lines = Some((top, bottom));
        }
        out.extend(above.iter().zip(&below).map(|(above, below)| {
            ((above * (factor.y - part) + below * part + whole / 2) / whole) as u8
        }));
    }
    image::RgbaImage::from_raw(out_w, out_h, out)
}

/// The two pixels of the picture around pixel `at` of the copy, and how many `factor`ths of the
/// second one it has.
fn between(at: usize, factor: usize, side: usize) -> (usize, usize, u32) {
    let half = factor / 2;
    let Some(from_first) = at.checked_sub(half) else {
        return (0, 0, 0);
    };
    let first = (from_first / factor).min(side - 1);
    (
        first,
        (first + 1).min(side - 1),
        (from_first % factor) as u32,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn factor(source: [u32; 2], drawn: [f32; 2]) -> Option<[u32; 2]> {
        Factor::for_drawing(source, drawn).map(|f| [f.x, f.y])
    }

    #[test]
    fn a_picture_at_its_own_size_or_smaller_gets_no_copy() {
        assert_eq!(factor([16, 16], [16.0, 16.0]), None);
        assert_eq!(factor([16, 16], [16.004, 15.99]), None);
        assert_eq!(factor([16, 16], [8.0, 15.0]), None);
        assert_eq!(factor([16, 16], [0.0, 0.0]), None);
        assert_eq!(factor([0, 0], [64.0, 64.0]), None);
    }

    #[test]
    fn the_factor_is_the_next_odd_number_in_each_direction() {
        assert_eq!(factor([16, 16], [17.0, 17.0]), Some([3, 3]));
        assert_eq!(factor([16, 16], [48.0, 24.0]), Some([3, 3]));
        assert_eq!(factor([16, 16], [48.004, 48.0]), Some([3, 3]));
        assert_eq!(factor([16, 16], [49.0, 64.0]), Some([5, 5]));
        assert_eq!(factor([16, 16], [80.0, 81.0]), Some([5, 7]));
        assert_eq!(factor([16, 16], [64.0, 16.0]), Some([5, 1]));
        assert_eq!(factor([16, 16], [8.0, 64.0]), Some([1, 5]));
    }

    #[test]
    fn a_large_picture_or_a_large_copy_is_not_made() {
        let at = |side: u32, scale: f32| factor([side; 2], [side as f32 * scale; 2]);
        assert_eq!(at(256, 1.3), Some([3, 3]));
        assert_eq!(at(257, 1.3), None);
        assert_eq!(factor([257, 16], [257.0, 64.0]), None);
        assert_eq!(at(256, 5.0), Some([5, 5]));
        assert_eq!(at(256, 5.1), None, "12.3 MiB");
        assert_eq!(at(64, 13.0), Some([13, 13]));
        assert_eq!(
            factor([1, 1], [20_000.0, 1.0]),
            None,
            "wider than a texture"
        );
        assert_eq!(factor([1, 1], [f32::INFINITY; 2]), None);
    }

    #[test]
    fn one_factor_serves_all_sizes() {
        let wide = Factor { x: 7, y: 1 };
        let high = Factor { x: 3, y: 5 };
        assert_eq!(wide.max(high), Factor { x: 7, y: 5 });
        assert!(!Factor { x: 7, y: 7 }.fits([256, 256]));
    }

    #[test]
    fn the_budget_counts_both_sides_and_takes_nothing_when_it_is_full() {
        let copy = Factor { x: 3, y: 3 }.bytes([256, 256]);
        assert_eq!(copy, 768 * 768 * 4);
        let mut budget = Budget::default();
        assert_eq!((0..20).filter(|_| budget.take(copy)).count(), 7);
        let used = budget.used;
        assert!(!budget.take(copy));
        assert_eq!(budget.used, used);
        assert!(budget.take(1024), "a small one still fits");
        budget.give_back(copy);
        assert!(budget.take(copy));
        assert!(!budget.take(usize::MAX));
    }

    /// Colours that are not alike in any channel, direction or pixel.
    fn picture([w, h]: [u32; 2]) -> Vec<u8> {
        (0..w * h * 4)
            .map(|i| (i * 97 + i / 7 * 31) as u8)
            .collect()
    }

    /// Reads as the GPU does, but stops at the picture's edge.
    fn linear(pixels: &[u8], [w, h]: [u32; 2], x: f64, y: f64, c: usize) -> f64 {
        let place = |at: f64, side: u32| {
            let at = (at * f64::from(side) - 0.5).clamp(0.0, f64::from(side - 1));
            let first = at.floor();
            (first as u32, (first as u32 + 1).min(side - 1), at - first)
        };
        let ((x0, x1, fx), (y0, y1, fy)) = (place(x, w), place(y, h));
        let read = |x: u32, y: u32| f64::from(pixels[((y * w + x) * 4) as usize + c]);
        let row = |y| read(x0, y) * (1.0 - fx) + read(x1, y) * fx;
        row(y0) * (1.0 - fy) + row(y1) * fy
    }

    #[test]
    fn a_copy_reads_like_the_picture_at_every_size() {
        for source in [[1, 1], [1, 5], [6, 4], [7, 9]] {
            let pixels = picture(source);
            for factor in [(1, 3), (3, 1), (3, 3), (5, 3), (7, 7), (13, 5)] {
                let factor = Factor {
                    x: factor.0,
                    y: factor.1,
                };
                let copy = enlarge(&pixels, source, factor).expect("a copy");
                let size = [copy.width(), copy.height()];
                assert_eq!(size, factor.size(source));
                for drawn in [1, 5, 11, 16, 23, 40] {
                    for (x, y) in (0..drawn).flat_map(|y| (0..drawn).map(move |x| (x, y))) {
                        let [x, y] = [x, y].map(|at| (f64::from(at) + 0.5) / f64::from(drawn));
                        for c in 0..4 {
                            let seen = linear(copy.as_raw(), size, x, y, c);
                            let expected = linear(&pixels, source, x, y, c);
                            assert!(
                                (seen - expected).abs() <= 0.501,
                                "{source:?} by {factor:?} at {x} {y}: {seen}, expected {expected}"
                            );
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn pixels_that_do_not_match_the_size_give_no_copy() {
        let factor = Factor { x: 3, y: 3 };
        assert!(enlarge(&[0; 15], [2, 2], factor).is_none());
        assert!(enlarge(&[], [0, 0], factor).is_none());
    }
}
