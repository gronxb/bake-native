//! A picture of one screen at one pixel per CSS px, drawn from flat boxes: enough to tell whether it shows anything.

/// A box in its own px: `w` x `h`, moved to the page by `matrix` ([a, b, c, d, tx, ty]), cut to `clip` (x, y, w, h).
#[derive(Clone, Copy, Debug)]
pub(crate) struct Place {
    pub w: f32,
    pub h: f32,
    pub matrix: [f32; 6],
    pub clip: [f32; 4],
}

impl Place {
    /// This box `by` px larger on each side, and moved.
    pub fn grown(self, by: f32, dx: f32, dy: f32) -> Self {
        let [a, b, c, d, tx, ty] = self.matrix;
        let (x, y) = (dx - by, dy - by);
        Self {
            w: self.w + 2.0 * by,
            h: self.h + 2.0 * by,
            matrix: [a, b, c, d, tx + a * x + c * y, ty + b * x + d * y],
            clip: self.clip,
        }
    }
}

pub(crate) struct Picture {
    w: usize,
    h: usize,
    /// Opaque RGB.
    pixels: Vec<[u8; 3]>,
    /// Where something shows whose color the build does not know: text, a field, a native view.
    marked: Vec<bool>,
}

/// Two colors this close look the same, and blending can be off by one.
const SAME: u8 = 2;

impl Picture {
    pub fn new(w: f32, h: f32, background: u32) -> Self {
        let (w, h) = (w.max(1.0) as usize, h.max(1.0) as usize);
        let [_, r, g, b] = background.to_be_bytes();
        Self { w, h, pixels: vec![[r, g, b]; w * h], marked: vec![false; w * h] }
    }

    /// Calls `f` with each pixel of `place` and the point of the box at its middle.
    /// A box thinner than a pixel has one.
    fn each(&self, place: &Place, mut f: impl FnMut(usize, f32, f32)) {
        let Place { w, h, matrix: [a, b, c, d, tx, ty], clip } = *place;
        let det = a * d - b * c;
        if !(w > 0.0 && h > 0.0 && clip[2] > 0.0 && clip[3] > 0.0 && det.abs() > 1e-9) {
            return;
        }
        // The corners are (0, 0), (w, 0), (0, h) and (w, h).
        let span = |p: f32, q: f32, offset: f32| {
            (offset + p.min(0.0) + q.min(0.0), offset + p.max(0.0) + q.max(0.0))
        };
        let (left, right) = span(a * w, c * h, tx);
        let (top, bottom) = span(b * w, d * h, ty);
        let range = |lo: f32, hi: f32, clip_lo: f32, clip_size: f32, size: usize| {
            let start = lo.round().max(clip_lo.floor()).clamp(0.0, size as f32);
            let end = hi.round().max(lo.round() + 1.0).min((clip_lo + clip_size).ceil()).clamp(0.0, size as f32);
            (start as usize, end as usize)
        };
        let (x0, x1) = range(left, right, clip[0], clip[2], self.w);
        let (y0, y1) = range(top, bottom, clip[1], clip[3], self.h);
        let straight = b == 0.0 && c == 0.0;
        for y in y0..y1 {
            for x in x0..x1 {
                let (px, py) = (x as f32 + 0.5 - tx, y as f32 + 0.5 - ty);
                let (lx, ly) = ((d * px - c * py) / det, (a * py - b * px) / det);
                if straight {
                    f(y * self.w + x, lx.clamp(0.0, w), ly.clamp(0.0, h));
                } else if (0.0..=w).contains(&lx) && (0.0..=h).contains(&ly) {
                    f(y * self.w + x, lx, ly);
                }
            }
        }
    }

    /// Paints `place` with the color of each point, ARGB and not premultiplied. An opaque one hides what is below.
    pub fn paint(&mut self, place: &Place, opacity: f32, mut color: impl FnMut(f32, f32) -> u32) {
        let mut out = Vec::new();
        self.each(place, |i, x, y| out.push((i, color(x, y))));
        for (i, argb) in out {
            let [alpha, rgb @ ..] = argb.to_be_bytes();
            let alpha = (f32::from(alpha) * opacity).round() as u32;
            for (under, over) in self.pixels[i].iter_mut().zip(rgb) {
                *under = ((u32::from(over) * alpha + u32::from(*under) * (255 - alpha) + 127) / 255) as u8;
            }
            self.marked[i] &= alpha < 255;
        }
    }

    pub fn mark(&mut self, place: &Place) {
        let mut out = Vec::new();
        self.each(place, |i, _, _| out.push(i));
        for i in out {
            self.marked[i] = true;
        }
    }

    /// One color everywhere, and no mark is left.
    pub fn is_plain(&self) -> bool {
        let first = self.pixels[0];
        !self.marked.contains(&true)
            && self.pixels.iter().all(|p| p.iter().zip(first).all(|(a, b)| a.abs_diff(b) <= SAME))
    }
}

/// Whether the point is inside a `w` x `h` box with these corner radii (tl, tr, br, bl).
pub(crate) fn in_rounded(x: f32, y: f32, w: f32, h: f32, radii: [f32; 4]) -> bool {
    if x < 0.0 || y < 0.0 || x > w || y > h {
        return false;
    }
    let [tl, tr, br, bl] = radii;
    let fit = |side: f32, sum: f32| if sum > side { side / sum } else { 1.0 };
    let k = fit(w, tl + tr).min(fit(w, bl + br)).min(fit(h, tl + bl)).min(fit(h, tr + br));
    [(tl, x, y), (tr, w - x, y), (br, w - x, h - y), (bl, x, h - y)].iter().all(|&(r, dx, dy)| {
        let r = r * k;
        dx >= r || dy >= r || (r - dx).powi(2) + (r - dy).powi(2) <= r * r
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const WHITE: u32 = 0xffff_ffff;
    const RED: u32 = 0xffff_0000;

    fn at(x: f32, y: f32, w: f32, h: f32) -> Place {
        Place { w, h, matrix: [1.0, 0.0, 0.0, 1.0, x, y], clip: [0.0, 0.0, 40.0, 30.0] }
    }

    fn picture(draw: impl FnOnce(&mut Picture)) -> bool {
        let mut p = Picture::new(40.0, 30.0, WHITE);
        draw(&mut p);
        p.is_plain()
    }

    #[test]
    fn only_a_color_that_differs_shows() {
        assert!(picture(|_| {}));
        assert!(picture(|p| p.paint(&at(2.0, 2.0, 9.0, 9.0), 1.0, |_, _| WHITE)));
        assert!(picture(|p| p.paint(&at(2.0, 2.0, 9.0, 9.0), 1.0, |_, _| 0x00ff_0000)));
        assert!(picture(|p| p.paint(&at(2.0, 2.0, 9.0, 9.0), 0.0, |_, _| RED)));
        assert!(picture(|p| p.paint(&at(0.0, 0.0, 40.0, 30.0), 1.0, |_, _| RED)), "one color everywhere");
        assert!(!picture(|p| p.paint(&at(2.0, 2.0, 9.0, 9.0), 0.1, |_, _| RED)));
        assert!(!picture(|p| p.paint(&at(0.0, 0.0, 40.0, 29.0), 1.0, |_, _| RED)));
    }

    #[test]
    fn a_box_outside_the_screen_or_its_clip_does_not_show() {
        let red = |place: Place| picture(move |p| p.paint(&place, 1.0, |_, _| RED));
        assert!(red(at(40.0, 0.0, 9.0, 9.0)));
        assert!(red(at(-9.0, 0.0, 9.0, 9.0)));
        assert!(red(at(0.0, 0.0, 9.0, 0.0)));
        assert!(red(Place { clip: [20.0, 0.0, 9.0, 9.0], ..at(0.0, 0.0, 9.0, 9.0) }));
        assert!(red(Place { matrix: [0.0; 6], ..at(0.0, 0.0, 9.0, 9.0) }));
        assert!(!red(at(3.0, 3.4, 9.0, 0.33)), "a hairline");
        // Turned by 45 degrees around its corner: the box around it reaches the screen, the box does not.
        let turned = |tx, ty| Place { matrix: [0.7, 0.7, -0.7, 0.7, tx, ty], ..at(0.0, 0.0, 10.0, 10.0) };
        assert!(red(turned(-6.0, -12.0)));
        assert!(!red(turned(20.0, 5.0)));
    }

    #[test]
    fn a_mark_shows_until_something_opaque_covers_it() {
        let covered = |cover: Place, opacity| {
            picture(move |p| {
                p.mark(&at(5.0, 5.0, 10.0, 5.0));
                p.paint(&cover, opacity, |_, _| WHITE);
            })
        };
        assert!(covered(at(5.0, 5.0, 10.0, 5.0), 1.0));
        assert!(!covered(at(5.0, 5.0, 9.0, 5.0), 1.0));
        assert!(!covered(at(5.0, 5.0, 10.0, 5.0), 0.9));
    }

    #[test]
    fn rounded_corners_leave_the_background() {
        assert!(!in_rounded(0.5, 0.5, 20.0, 20.0, [10.0, 0.0, 0.0, 0.0]));
        assert!(in_rounded(19.5, 0.5, 20.0, 20.0, [10.0, 0.0, 0.0, 0.0]));
        assert!(!in_rounded(0.5, 0.5, 20.0, 10.0, [99.0; 4]));
        assert!(in_rounded(10.0, 5.0, 20.0, 10.0, [99.0; 4]));
        assert!(!in_rounded(21.0, 5.0, 20.0, 10.0, [0.0; 4]));
    }

    #[test]
    fn grown_moves_and_grows_in_the_space_of_the_box() {
        let g = Place { matrix: [2.0, 0.0, 0.0, 2.0, 10.0, 10.0], ..at(0.0, 0.0, 4.0, 4.0) }.grown(1.0, 3.0, 0.0);
        assert_eq!((g.w, g.h, g.matrix[4], g.matrix[5]), (6.0, 6.0, 14.0, 8.0));
    }
}
