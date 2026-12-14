//! Analytic AA coverage target (`Target`) and mask/run blitters (`MaskAdditiveBlitter`,
//! `RunBasedAdditiveBlitter`).

use super::fixed::{Fixed, floor_to_int};

/// Coverage of the drawn path over the canvas (union of every blit, like successive
/// source-over blends of one color).
pub(crate) struct Target<'a> {
    pub data: &'a mut [u8],
    pub width: i32,
    /// The device position of `data`'s first pixel.
    pub origin: (i32, i32),
    /// The device clip (l, t, r, b) blits are limited to (within `data`).
    pub clip: (i32, i32, i32, i32),
    /// Per row of `data`, the x range (in `data`'s columns, lo..hi, empty when lo >= hi) this
    /// fill wrote, when the caller wants it (to touch only those pixels afterwards).
    pub touched: Option<&'a mut [(u32, u32)]>,
}

impl Target<'_> {
    pub(super) fn blend(&mut self, x: i32, y: i32, a: u8) {
        if a == 0 || x < self.clip.0 || x >= self.clip.2 || y < self.clip.1 || y >= self.clip.3 {
            return;
        }
        let (col, row) = (x - self.origin.0, y - self.origin.1);
        let i = (row * self.width + col) as usize;
        let d = self.data[i] as u32;
        let a = a as u32;
        self.data[i] = (a + d - (a * d + 127) / 255) as u8;
        if let Some(t) = self.touched.as_deref_mut() {
            let r = &mut t[row as usize];
            r.0 = r.0.min(col as u32);
            r.1 = r.1.max(col as u32 + 1);
        }
    }
    /// The part of row `y` from `x`, `len` pixels long, that the clip keeps: its first index in
    /// `data`, the column of that pixel, and the range of the `len` pixels it is.
    #[inline]
    fn span(&self, x: i32, y: i32, len: usize) -> Option<(usize, u32, core::ops::Range<usize>)> {
        if y < self.clip.1 || y >= self.clip.3 {
            return None;
        }
        let len = len.min(i32::MAX as usize) as i64;
        let from = (self.clip.0 as i64 - x as i64).clamp(0, len);
        let to = (self.clip.2 as i64 - x as i64).clamp(from, len);
        if from >= to {
            return None;
        }
        let col = x as i64 + from - self.origin.0 as i64;
        let first = (y - self.origin.1) as i64 * self.width as i64 + col;
        Some((first as usize, col as u32, from as usize..to as usize))
    }

    /// Row `y` was written in columns `lo..hi` of `data`.
    #[inline]
    fn touch(&mut self, y: i32, lo: u32, hi: u32) {
        if let Some(t) = self.touched.as_deref_mut() {
            let r = &mut t[(y - self.origin.1) as usize];
            r.0 = r.0.min(lo);
            r.1 = r.1.max(hi);
        }
    }

    /// [`Target::blend`] of every alpha of `alphas`, the first at `x`.
    fn blend_h(&mut self, x: i32, y: i32, alphas: &[u8]) {
        let Some((first, col, part)) = self.span(x, y, alphas.len()) else { return };
        let alphas = &alphas[part];
        // The columns that take an alpha other than 0, which writes nothing.
        let (mut lo, mut hi) = (usize::MAX, 0);
        for (i, (d, a)) in self.data[first..first + alphas.len()].iter_mut().zip(alphas).enumerate() {
            if *a != 0 {
                let (a, v) = (*a as u32, *d as u32);
                *d = (a + v - (a * v + 127) / 255) as u8;
                lo = lo.min(i);
                hi = i + 1;
            }
        }
        if lo < hi {
            self.touch(y, col + lo as u32, col + hi as u32);
        }
    }

    /// The run blitter's row: [`Target::blend`] of every alpha of `alphas`, the first at `x`,
    /// each within 8 of nothing or of everything taken as that. `alphas` is zero afterwards.
    fn blend_run(&mut self, x: i32, y: i32, alphas: &mut [u8]) {
        if let Some((first, col, part)) = self.span(x, y, alphas.len()) {
            let run = &alphas[part];
            let data = &mut self.data[first..first + run.len()];
            let (mut lo, mut hi) = (usize::MAX, 0);
            let (runs, run_rest) = run.as_chunks::<8>();
            let (datas, data_rest) = data.as_chunks_mut::<8>();
            // Eight pixels at a time: empty stretches (a stroke's two sides) are skipped, and
            // where the destination is still clear (nearly always: the first coverage of the
            // pixel, which the union keeps) the alphas are stored as they are.
            for (k, (r, d)) in runs.iter().zip(datas.iter_mut()).enumerate() {
                let a = u64::from_le_bytes(*r);
                if a == 0 {
                    continue;
                }
                let kept = alphas_at_least_8(a);
                if kept == 0 {
                    continue;
                }
                lo = lo.min(8 * k + kept.trailing_zeros() as usize / 8);
                hi = 8 * k + 8 - kept.leading_zeros() as usize / 8;
                if u64::from_le_bytes(*d) == 0 {
                    *d = ((a & kept) | alphas_above_247(a)).to_le_bytes();
                } else {
                    for (d, a) in d.iter_mut().zip(r) {
                        blend_run_pixel(d, *a);
                    }
                }
            }
            let base = runs.len() * 8;
            for (i, (d, a)) in data_rest.iter_mut().zip(run_rest).enumerate() {
                if *a >= 8 {
                    blend_run_pixel(d, *a);
                    lo = lo.min(base + i);
                    hi = base + i + 1;
                }
            }
            if lo < hi {
                self.touch(y, col + lo as u32, col + hi as u32);
            }
        }
        alphas.fill(0);
    }

    fn blit_h(&mut self, x: i32, y: i32, w: i32) {
        // Full coverage over anything is full coverage.
        let Some((first, col, part)) = self.span(x, y, w.max(0) as usize) else { return };
        self.data[first..first + part.len()].fill(255);
        self.touch(y, col, col + part.len() as u32);
    }
    fn blit_v(&mut self, x: i32, y: i32, h: i32, a: u8) {
        for j in 0..h.max(0) {
            self.blend(x, y + j, a);
        }
    }
    fn blit_rect(&mut self, x: i32, y: i32, w: i32, h: i32) {
        for j in 0..h.max(0) {
            self.blit_h(x, y + j, w);
        }
    }
    /// `SkBlitter::blitAntiRect`.
    pub(super) fn blit_anti_rect(&mut self, x: i32, y: i32, w: i32, h: i32, la: u8, ra: u8) {
        let mut x = x;
        if la > 0 {
            self.blit_v(x, y, h, la);
        }
        x += 1;
        if w > 0 {
            self.blit_rect(x, y, w, h);
            x += w;
        }
        if ra > 0 {
            self.blit_v(x, y, h, ra);
        }
    }
}

/// The run blitter's alpha `a` over the coverage `d`: alphas below 8 are nothing, above 247
/// everything.
#[inline]
fn blend_run_pixel(d: &mut u8, a: u8) {
    if a >= 8 {
        let a = if a > 247 { 255 } else { a };
        let v = *d as u32;
        *d = if v == 0 { a } else { (a as u32 + v - (a as u32 * v + 127) / 255) as u8 };
    }
}

const LOW7: u64 = 0x7f7f_7f7f_7f7f_7f7f;
const HIGH: u64 = 0x8080_8080_8080_8080;
const TOP5: u64 = 0xf8f8_f8f8_f8f8_f8f8;

/// 0xff in each byte of `v` that is not 0, 0 in the others.
#[inline]
fn nonzero_bytes(v: u64) -> u64 {
    (((((v & LOW7) + LOW7) | v) & HIGH) >> 7) * 0xff
}

/// 0xff in each byte of eight alphas that is 8 or more, 0 in the others.
#[inline]
fn alphas_at_least_8(a: u64) -> u64 {
    nonzero_bytes(a & TOP5)
}

/// 0xff in each byte of eight alphas that is above 247, 0 in the others.
#[inline]
fn alphas_above_247(a: u64) -> u64 {
    !nonzero_bytes((a & TOP5) ^ TOP5)
}

/// `CatchOverflow(a + d)`, the sum less one when it passes 255 (256 is 255), in a byte: the
/// same bits as `(s - (s >> 8)) as u8` of the sum `s`, and a loop of it stays in bytes.
#[inline]
fn add_alpha(a: &mut u8, d: u8) {
    let (sum, over) = a.overflowing_add(d);
    *a = sum.wrapping_sub(over as u8);
}
/// The sum, 255 at most.
#[inline]
fn safely_add_alpha(a: &mut u8, d: u8) {
    *a = a.saturating_add(d);
}

/// Grows a row's touched range `(lo, hi)` (empty when lo >= hi) to cover `a..b`.
#[inline]
fn widen(dirty: &mut (usize, usize), a: usize, b: usize) {
    dirty.0 = dirty.0.min(a);
    dirty.1 = dirty.1.max(b);
}

/// What the walkers add coverage to: the mask over a small path's bounds or the run blitter's
/// row. Each walker is made for one of them, so a blit is a direct call.
pub(super) trait Blitter {
    /// `MaskAdditiveBlitter`; the others are run blitters.
    const MASK: bool;
    /// Adds `d` to the mask at `x, y` (the mask blitter only).
    fn mask_add(&mut self, _x: i32, _y: i32, _d: u8, _safe: bool) {}
    /// Sets the mask at `x, y` (the mask blitter only).
    fn mask_set(&mut self, _x: i32, _y: i32, _v: u8) {}
    /// Blits the row collected so far (the run blitter only).
    fn flush(&mut self) {}
    fn flush_if_y_changed(&mut self, y: Fixed, next_y: Fixed) {
        if !Self::MASK && floor_to_int(y) != floor_to_int(next_y) {
            self.flush();
        }
    }
    /// `blitAntiH(x, y, alpha)` (one pixel, additive).
    fn anti_h1(&mut self, x: i32, y: i32, alpha: u8);
    /// `blitAntiH(x, y, width, alpha)` (additive).
    fn anti_hn(&mut self, x: i32, y: i32, w: i32, alpha: u8);
    /// `blitAntiH(x, y, antialias[], len)` (additive).
    fn anti_h_arr(&mut self, x: i32, y: i32, aa: &[u8]);
    // The "real blitter" (`getRealBlitter()`): the mask itself for the mask blitter (which sets
    // values), the destination otherwise.
    fn real_v(&mut self, x: i32, y: i32, h: i32, a: u8);
    fn real_h(&mut self, x: i32, y: i32, w: i32);
    fn real_anti_rect(&mut self, x: i32, y: i32, w: i32, h: i32, la: u8, ra: u8);
    fn real_anti_h(&mut self, _x: i32, _y: i32, _alphas: &[u8]) {}
    fn real_anti_h2(&mut self, _x: i32, _y: i32, _a1: u8, _a2: u8) {}
}

/// `MaskAdditiveBlitter`: alphas collected in a mask over the path bounds, blitted at the end.
pub(super) struct MaskBlitter<'t, 'a> {
    pub target: &'t mut Target<'a>,
    pub mask: Vec<u8>,
    pub left: i32,
    pub top: i32,
    pub width: i32,
    pub height: i32,
}

impl MaskBlitter<'_, '_> {
    fn index(&self, x: i32, y: i32) -> Option<usize> {
        // Skia's mask is `width` bytes a row with one spare byte before the first and after the
        // last row: a write one pixel left or right of a row lands in the neighbouring row, as
        // in Skia.
        let i = 1 + (y - self.top) * self.width + (x - self.left);
        (i >= 0 && i < self.width * self.height + 2).then_some(i as usize)
    }

    /// Blits the mask, and returns its storage.
    pub(super) fn finish(self) -> Vec<u8> {
        let MaskBlitter { target, mask, left, top, width, height } = self;
        for y in 0..height {
            for x in 0..width {
                let a = mask[(1 + y * width + x) as usize];
                target.blend(left + x, top + y, a);
            }
        }
        mask
    }
}

impl Blitter for MaskBlitter<'_, '_> {
    const MASK: bool = true;

    fn mask_add(&mut self, x: i32, y: i32, d: u8, safe: bool) {
        if let Some(i) = self.index(x, y) {
            if safe { safely_add_alpha(&mut self.mask[i], d) } else { add_alpha(&mut self.mask[i], d) }
        }
    }

    fn mask_set(&mut self, x: i32, y: i32, v: u8) {
        if let Some(i) = self.index(x, y) {
            self.mask[i] = v;
        }
    }

    fn anti_h1(&mut self, x: i32, y: i32, alpha: u8) {
        self.mask_add(x, y, alpha, false);
    }

    fn anti_hn(&mut self, x: i32, y: i32, w: i32, alpha: u8) {
        for i in 0..w {
            self.mask_add(x + i, y, alpha, false);
        }
    }

    fn anti_h_arr(&mut self, _x: i32, _y: i32, _aa: &[u8]) {}

    fn real_v(&mut self, x: i32, y: i32, h: i32, a: u8) {
        if a == 0 {
            return;
        }
        for j in 0..h {
            self.mask_set(x, y + j, a);
        }
    }

    fn real_h(&mut self, x: i32, y: i32, w: i32) {
        for i in 0..w {
            self.mask_set(x + i, y, 255);
        }
    }

    fn real_anti_rect(&mut self, x: i32, y: i32, w: i32, h: i32, la: u8, ra: u8) {
        // MaskAdditiveBlitter::blitAntiRect: blitV, blitV, blitRect (set).
        self.real_v(x, y, h, la);
        self.real_v(x + 1 + w, y, h, ra);
        for j in 0..h {
            for i in 0..w {
                self.mask_set(x + 1 + i, y + j, 255);
            }
        }
    }
}

/// `RunBasedAdditiveBlitter` (`safe`: `SafeRLEAdditiveBlitter`): one row of alphas, blitted
/// when the walk leaves it.
pub(super) struct RunBlitter<'t, 'a> {
    pub target: &'t mut Target<'a>,
    pub row: Vec<u8>,
    /// The part of `row` an edge touched (lo..hi, empty when lo >= hi).
    pub dirty: (usize, usize),
    pub left: i32,
    pub width: i32,
    pub top: i32,
    pub cur_y: i32,
    pub safe: bool,
}

impl RunBlitter<'_, '_> {
    #[inline]
    fn check_y(&mut self, y: i32) {
        if y != self.cur_y {
            self.flush();
            self.cur_y = y;
        }
    }

    /// Blits what is left, and returns the row's storage.
    pub(super) fn finish(mut self) -> Vec<u8> {
        self.flush();
        self.row
    }
}

impl Blitter for RunBlitter<'_, '_> {
    const MASK: bool = false;

    fn flush(&mut self) {
        if self.cur_y >= self.top {
            // Only the part of the row an edge touched: the rest is 0, which blends nothing.
            let (lo, hi) = self.dirty;
            if lo < hi {
                self.target.blend_run(self.left + lo as i32, self.cur_y, &mut self.row[lo..hi]);
                self.dirty = (usize::MAX, 0);
            }
            self.cur_y = self.top - 1;
        }
    }

    fn anti_h1(&mut self, x: i32, y: i32, alpha: u8) {
        self.check_y(y);
        // The row is the blitter's width long.
        if let Some(v) = self.row.get_mut((x as i64 - self.left as i64) as usize) {
            if self.safe { safely_add_alpha(v, alpha) } else { add_alpha(v, alpha) }
            let x = (x - self.left) as usize;
            widen(&mut self.dirty, x, x + 1);
        }
    }

    fn anti_hn(&mut self, x: i32, y: i32, w: i32, alpha: u8) {
        self.check_y(y);
        let mut x = x - self.left;
        let mut w = w;
        if x < 0 {
            w += x;
            x = 0;
        }
        w = w.min(self.width - x);
        if w <= 0 {
            return;
        }
        let run = &mut self.row[x as usize..(x + w) as usize];
        if self.safe {
            run.iter_mut().for_each(|v| safely_add_alpha(v, alpha));
        } else {
            run.iter_mut().for_each(|v| add_alpha(v, alpha));
        }
        widen(&mut self.dirty, x as usize, (x + w) as usize);
    }

    fn anti_h_arr(&mut self, x: i32, y: i32, aa: &[u8]) {
        self.check_y(y);
        let mut x = x - self.left;
        let mut aa = aa;
        if x < 0 {
            let skip = (-x) as usize;
            if skip >= aa.len() {
                return;
            }
            aa = &aa[skip..];
            x = 0;
        }
        let len = (aa.len() as i32).min(self.width - x);
        if len <= 0 {
            return;
        }
        let run = self.row[x as usize..(x + len) as usize].iter_mut().zip(aa);
        if self.safe {
            run.for_each(|(v, a)| safely_add_alpha(v, *a));
        } else {
            run.for_each(|(v, a)| add_alpha(v, *a));
        }
        widen(&mut self.dirty, x as usize, (x + len) as usize);
    }

    fn real_v(&mut self, x: i32, y: i32, h: i32, a: u8) {
        self.target.blit_v(x, y, h, a);
    }

    fn real_h(&mut self, x: i32, y: i32, w: i32) {
        self.target.blit_h(x, y, w);
    }

    fn real_anti_rect(&mut self, x: i32, y: i32, w: i32, h: i32, la: u8, ra: u8) {
        self.target.blit_anti_rect(x, y, w, h, la, ra);
    }

    fn real_anti_h(&mut self, x: i32, y: i32, alphas: &[u8]) {
        self.target.blend_h(x, y, alphas);
    }

    fn real_anti_h2(&mut self, x: i32, y: i32, a1: u8, a2: u8) {
        self.target.blend(x, y, a1);
        self.target.blend(x + 1, y, a2);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The byte forms of the two sums are Skia's, for every pair of alphas.
    #[test]
    fn alpha_sums_in_bytes_are_skias() {
        for a in 0..=255u8 {
            for d in 0..=255u8 {
                let sum = a as i32 + d as i32;
                let (mut caught, mut safe) = (a, a);
                add_alpha(&mut caught, d);
                safely_add_alpha(&mut safe, d);
                // CatchOverflow, SkTMin(0xFF, a + d)
                assert_eq!(caught, (sum - (sum >> 8)) as u8, "{a} + {d}");
                assert_eq!(safe, sum.min(255) as u8, "{a} + {d}");
            }
        }
    }

    /// A canvas 23 x 7 at (-5, 3) with a clip inside it, some of it covered already.
    struct Canvas {
        data: Vec<u8>,
        touched: Vec<(u32, u32)>,
    }

    const WIDTH: i32 = 23;
    const HEIGHT: i32 = 7;
    const ORIGIN: (i32, i32) = (-5, 3);
    const CLIP: (i32, i32, i32, i32) = (-3, 4, 15, 9);

    impl Canvas {
        fn new(seed: &mut u32) -> Self {
            let data = (0..WIDTH * HEIGHT).map(|_| if next(seed) % 3 == 0 { next(seed) as u8 } else { 0 }).collect();
            Canvas { data, touched: vec![(u32::MAX, 0); HEIGHT as usize] }
        }

        fn target(&mut self) -> Target<'_> {
            Target { data: &mut self.data, width: WIDTH, origin: ORIGIN, clip: CLIP, touched: Some(&mut self.touched) }
        }
    }

    fn next(seed: &mut u32) -> u32 {
        *seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
        *seed >> 8
    }

    /// The row forms write what a pixel at a time writes: the same coverage, the same columns
    /// reported as written, in rows and columns on both sides of the clip.
    #[test]
    fn a_row_blends_as_its_pixels_do() {
        let mut seed = 7u32;
        for round in 0..4000 {
            let mut by_row = Canvas::new(&mut seed);
            let mut by_pixel = Canvas { data: by_row.data.clone(), touched: by_row.touched.clone() };
            let x = ORIGIN.0 - 4 + (next(&mut seed) % 30) as i32;
            let y = ORIGIN.1 - 2 + (next(&mut seed) % 11) as i32;
            let len = (next(&mut seed) % 40) as usize;
            // Zeros, alphas near both ends (which a run takes as nothing or everything), the rest.
            let alphas: Vec<u8> = (0..len)
                .map(|_| match next(&mut seed) % 5 {
                    0 => 0,
                    1 => (next(&mut seed) % 9) as u8,
                    2 => 246 + (next(&mut seed) % 10) as u8,
                    _ => next(&mut seed) as u8,
                })
                .collect();
            match round % 3 {
                0 => {
                    by_row.target().blend_h(x, y, &alphas);
                    for (i, a) in alphas.iter().enumerate() {
                        by_pixel.target().blend(x + i as i32, y, *a);
                    }
                }
                1 => {
                    let mut run = alphas.clone();
                    by_row.target().blend_run(x, y, &mut run);
                    assert!(run.iter().all(|a| *a == 0), "a run is zero once it is blended");
                    for (i, a) in alphas.iter().enumerate() {
                        let a = if *a > 247 { 255 } else if *a < 8 { 0 } else { *a };
                        by_pixel.target().blend(x + i as i32, y, a);
                    }
                }
                _ => {
                    let w = len as i32 - 3;
                    by_row.target().blit_h(x, y, w);
                    for i in 0..w.max(0) {
                        by_pixel.target().blend(x + i, y, 255);
                    }
                }
            }
            assert_eq!(by_row.data, by_pixel.data, "round {round}: x {x} y {y} alphas {alphas:?}");
            assert_eq!(by_row.touched, by_pixel.touched, "round {round}: x {x} y {y} alphas {alphas:?}");
        }
    }

    /// The run blitter's row blends as it did one pixel at a time: alphas below 8 add
    /// nothing, above 247 everything, over clear and over covered pixels, through the clip.
    #[test]
    fn run_rows_blend_as_one_pixel_at_a_time() {
        let mut seed = 7u32;
        for len in [1usize, 7, 8, 9, 15, 16, 17, 40, 63] {
            for x in [-3i32, 0, 5] {
                for density in [1u32, 2, 4] {
                    let alphas: Vec<u8> = (0..len).map(|_| if next(&mut seed) % density == 0 { next(&mut seed) as u8 } else { 0 }).collect();
                    let width = 48;
                    let before: Vec<u8> = (0..width).map(|_| if next(&mut seed) % 3 == 0 { next(&mut seed) as u8 } else { 0 }).collect();
                    let mut data = before.clone();
                    let mut touched = vec![(u32::MAX, 0u32); 1];
                    let mut target = Target { data: &mut data, width: width as i32, origin: (0, 0), clip: (0, 0, 40, 1), touched: Some(&mut touched) };
                    let mut row = alphas.clone();
                    target.blend_run(x, 0, &mut row);
                    assert!(row.iter().all(|a| *a == 0));
                    let mut expected = before.clone();
                    let mut range = (u32::MAX, 0u32);
                    for (i, a) in alphas.iter().enumerate() {
                        let col = x + i as i32;
                        if !(0..40).contains(&col) || *a < 8 {
                            continue;
                        }
                        let a = if *a > 247 { 255 } else { *a } as u32;
                        let v = expected[col as usize] as u32;
                        expected[col as usize] = (a + v - (a * v + 127) / 255) as u8;
                        range = (range.0.min(col as u32), range.1.max(col as u32 + 1));
                    }
                    assert_eq!(data, expected, "len {len} x {x}");
                    assert_eq!(touched[0], range, "len {len} x {x}");
                }
            }
        }
    }

    /// Over clear pixels eight alphas are stored at once: the ones below 8 drop, the ones above
    /// 247 become 255, and the rest stay as they are.
    #[test]
    fn run_rows_store_eight_alphas_over_clear_pixels() {
        let mut seed = 3u32;
        for _ in 0..200 {
            let alphas: Vec<u8> = (0..24)
                .map(|_| match next(&mut seed) % 4 {
                    0 => (next(&mut seed) % 8) as u8,
                    1 => 248 + (next(&mut seed) % 8) as u8,
                    2 => 0,
                    _ => next(&mut seed) as u8,
                })
                .collect();
            let mut data = vec![0u8; 24];
            let mut target = Target { data: &mut data, width: 24, origin: (0, 0), clip: (0, 0, 24, 1), touched: None };
            target.blend_run(0, 0, &mut alphas.clone());
            let expected: Vec<u8> = alphas.iter().map(|&a| if a < 8 { 0 } else if a > 247 { 255 } else { a }).collect();
            assert_eq!(data, expected, "{alphas:?}");
        }
    }
}
