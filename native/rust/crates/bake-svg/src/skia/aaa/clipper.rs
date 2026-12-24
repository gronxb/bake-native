//! `SkEdgeClipper` / `SkLineClipper`: clips line, quadratic, and cubic segments against a device rect.

use super::super::{Pt, geometry};

pub(super) type Rect = (f32, f32, f32, f32);

pub(super) enum Clipped {
    Line(Pt, Pt),
    Quad([Pt; 3]),
    Cubic([Pt; 4]),
}

fn pin_unsorted(v: f64, mut a: f64, mut b: f64) -> f64 {
    if b < a {
        core::mem::swap(&mut a, &mut b);
    }
    if v < a {
        a
    } else if v > b {
        b
    } else {
        v
    }
}

fn sect_with_horizontal(src: [Pt; 2], y: f32) -> f32 {
    let dy = src[1].y - src[0].y;
    if dy.abs() <= super::super::NEARLY_ZERO {
        return super::super::midpoint(src[0].x, src[1].x);
    }
    let (x0, y0, x1, y1) = (src[0].x as f64, src[0].y as f64, src[1].x as f64, src[1].y as f64);
    let r = x0 + (y as f64 - y0) * (x1 - x0) / (y1 - y0);
    pin_unsorted(r, x0, x1) as f32
}

fn sect_with_vertical(src: [Pt; 2], x: f32) -> f32 {
    let dx = src[1].x - src[0].x;
    if dx.abs() <= super::super::NEARLY_ZERO {
        return super::super::midpoint(src[0].y, src[1].y);
    }
    let (x0, y0, x1, y1) = (src[0].x as f64, src[0].y as f64, src[1].x as f64, src[1].y as f64);
    (y0 + (x as f64 - x0) * (y1 - y0) / (x1 - x0)) as f32
}

fn sect_clamp_with_vertical(src: [Pt; 2], x: f32) -> f32 {
    let y = sect_with_vertical(src, x);
    let (mut a, mut b) = (src[0].y, src[1].y);
    if b < a {
        core::mem::swap(&mut a, &mut b);
    }
    if y < a {
        a
    } else if y > b {
        b
    } else {
        y
    }
}

/// The points [`clip_line`] returns: at most four, held inline (a clipped path calls it for
/// every line, and a stroke's outline is hundreds of lines).
#[derive(Clone, Copy, Default)]
pub(super) struct LinePts {
    pts: [Pt; 4],
    len: usize,
}

impl LinePts {
    fn of(pts: &[Pt]) -> Self {
        let mut out = Self::default();
        out.pts[..pts.len()].copy_from_slice(pts);
        out.len = pts.len();
        out
    }

    fn push(&mut self, p: Pt) {
        self.pts[self.len] = p;
        self.len += 1;
    }

    fn reversed(mut self) -> Self {
        self.pts[..self.len].reverse();
        self
    }

    pub(super) fn as_slice(&self) -> &[Pt] {
        &self.pts[..self.len]
    }
}

/// `p` is inside `clip`, off its edges.
#[inline]
pub(super) fn inside(p: Pt, clip: Rect) -> bool {
    clip.0 < p.x && p.x < clip.2 && clip.1 < p.y && p.y < clip.3
}

/// `p` is inside `clip` or on its edges.
#[inline]
pub(super) fn holds(clip: Rect, p: Pt) -> bool {
    clip.0 <= p.x && p.x <= clip.2 && clip.1 <= p.y && p.y <= clip.3
}

/// `SkLineClipper::ClipLine`: the polyline points (count - 1 lines).
pub(super) fn clip_line(pts: [Pt; 2], clip: Rect, cull_right: bool) -> LinePts {
    let (i0, i1) = if pts[0].y < pts[1].y { (0, 1) } else { (1, 0) };
    if pts[i1].y <= clip.1 || pts[i0].y >= clip.3 {
        return LinePts::default();
    }
    let mut tmp = pts;
    if pts[i0].y < clip.1 {
        tmp[i0] = Pt::new(sect_with_horizontal(pts, clip.1), clip.1);
    }
    if tmp[i1].y > clip.3 {
        tmp[i1] = Pt::new(sect_with_horizontal(pts, clip.3), clip.3);
    }
    let (i0, i1, mut reverse) = if pts[0].x < pts[1].x { (0, 1, false) } else { (1, 0, true) };
    let result: LinePts;
    if tmp[i1].x <= clip.0 {
        tmp[0].x = clip.0;
        tmp[1].x = clip.0;
        result = LinePts::of(&tmp);
        reverse = false;
    } else if tmp[i0].x >= clip.2 {
        if cull_right {
            return LinePts::default();
        }
        tmp[0].x = clip.2;
        tmp[1].x = clip.2;
        result = LinePts::of(&tmp);
        reverse = false;
    } else {
        let mut r = LinePts::default();
        if tmp[i0].x < clip.0 {
            r.push(Pt::new(clip.0, tmp[i0].y));
            r.push(Pt::new(clip.0, sect_clamp_with_vertical(tmp, clip.0)));
        } else {
            r.push(tmp[i0]);
        }
        if tmp[i1].x > clip.2 {
            r.push(Pt::new(clip.2, sect_clamp_with_vertical(tmp, clip.2)));
            r.push(Pt::new(clip.2, tmp[i1].y));
        } else {
            r.push(tmp[i1]);
        }
        result = r;
    }
    if reverse { result.reversed() } else { result }
}

fn chop_mono_quad_at(c0: f32, c1: f32, c2: f32, target: f32) -> Option<f32> {
    let a = c0 - c1 - c1 + c2;
    let b = 2.0 * (c1 - c0);
    let c = c0 - target;
    let (roots, n) = geometry::unit_quad_roots(a, b, c);
    (n > 0).then_some(roots[0])
}

pub(super) struct EdgeClipper<'a> {
    pub out: &'a mut Vec<Clipped>,
    pub cull_right: bool,
}

impl EdgeClipper<'_> {
    fn vline(&mut self, x: f32, mut y0: f32, mut y1: f32, reverse: bool) {
        if reverse {
            core::mem::swap(&mut y0, &mut y1);
        }
        self.out.push(Clipped::Line(Pt::new(x, y0), Pt::new(x, y1)));
    }

    fn quad(&mut self, p: [Pt; 3], reverse: bool) {
        self.out.push(Clipped::Quad(if reverse { [p[2], p[1], p[0]] } else { p }));
    }

    fn cubic(&mut self, p: [Pt; 4], reverse: bool) {
        self.out.push(Clipped::Cubic(if reverse { [p[3], p[2], p[1], p[0]] } else { p }));
    }

    fn clip_mono_quad(&mut self, src: [Pt; 3], clip: Rect) {
        let mut reverse = src[0].y > src[2].y;
        let mut pts = if reverse { [src[2], src[1], src[0]] } else { src };
        if pts[2].y <= clip.1 || pts[0].y >= clip.3 {
            return;
        }
        // chop_quad_in_Y
        if pts[0].y < clip.1 {
            if let Some(t) = chop_mono_quad_at(pts[0].y, pts[1].y, pts[2].y, clip.1) {
                let mut tmp = geometry::chop_quad_at(&pts, t);
                tmp[2].y = clip.1;
                if tmp[3].y < clip.1 {
                    tmp[3].y = clip.1;
                }
                pts[0] = tmp[2];
                pts[1] = tmp[3];
            } else {
                for p in &mut pts {
                    if p.y < clip.1 {
                        p.y = clip.1;
                    }
                }
            }
        }
        if pts[2].y > clip.3 {
            if let Some(t) = chop_mono_quad_at(pts[0].y, pts[1].y, pts[2].y, clip.3) {
                let mut tmp = geometry::chop_quad_at(&pts, t);
                if tmp[1].y > clip.3 {
                    tmp[1].y = clip.3;
                }
                tmp[2].y = clip.3;
                pts[1] = tmp[1];
                pts[2] = tmp[2];
            } else {
                for p in &mut pts {
                    if p.y > clip.3 {
                        p.y = clip.3;
                    }
                }
            }
        }
        if pts[0].x > pts[2].x {
            pts.swap(0, 2);
            reverse = !reverse;
        }
        if pts[2].x <= clip.0 {
            return self.vline(clip.0, pts[0].y, pts[2].y, reverse);
        }
        if pts[0].x >= clip.2 {
            if !self.cull_right {
                self.vline(clip.2, pts[0].y, pts[2].y, reverse);
            }
            return;
        }
        if pts[0].x < clip.0 {
            if let Some(t) = chop_mono_quad_at(pts[0].x, pts[1].x, pts[2].x, clip.0) {
                let mut tmp = geometry::chop_quad_at(&pts, t);
                self.vline(clip.0, tmp[0].y, tmp[2].y, reverse);
                tmp[2].x = clip.0;
                if tmp[3].x < clip.0 {
                    tmp[3].x = clip.0;
                }
                pts[0] = tmp[2];
                pts[1] = tmp[3];
            } else {
                return self.vline(clip.0, pts[0].y, pts[2].y, reverse);
            }
        }
        if pts[2].x > clip.2 {
            if let Some(t) = chop_mono_quad_at(pts[0].x, pts[1].x, pts[2].x, clip.2) {
                let mut tmp = geometry::chop_quad_at(&pts, t);
                if tmp[1].x > clip.2 {
                    tmp[1].x = clip.2;
                }
                tmp[2].x = clip.2;
                self.quad([tmp[0], tmp[1], tmp[2]], reverse);
                self.vline(clip.2, tmp[2].y, tmp[4].y, reverse);
            } else {
                pts[1].x = pts[1].x.min(clip.2);
                pts[2].x = pts[2].x.min(clip.2);
                self.quad(pts, reverse);
            }
        } else {
            self.quad(pts, reverse);
        }
    }

    pub(super) fn clip_quad(&mut self, src: [Pt; 3], clip: Rect) {
        let top = src[0].y.min(src[1].y).min(src[2].y);
        let bot = src[0].y.max(src[1].y).max(src[2].y);
        if top >= clip.3 || bot <= clip.1 {
            return;
        }
        let (in_y, ny) = geometry::chop_quad_at_y_extrema(&src);
        for my in &in_y[..ny] {
            let (in_x, nx) = geometry::chop_quad_at_x_extrema(my);
            for mx in &in_x[..nx] {
                self.clip_mono_quad(*mx, clip);
            }
        }
    }

    fn clip_mono_cubic(&mut self, src: [Pt; 4], clip: Rect) {
        let mut reverse = src[0].y > src[3].y;
        let mut pts = if reverse { [src[3], src[2], src[1], src[0]] } else { src };
        if pts[3].y <= clip.1 || pts[0].y >= clip.3 {
            return;
        }
        // chop_cubic_in_Y
        if pts[0].y < clip.1 {
            let mut tmp = chop_mono_cubic_at(&pts, clip.1, true);
            if tmp[3].y < clip.1 && tmp[4].y < clip.1 && tmp[5].y < clip.1 {
                let t2 = [tmp[3], tmp[4], tmp[5], tmp[6]];
                tmp = chop_mono_cubic_at(&t2, clip.1, true);
            }
            tmp[3].y = clip.1;
            if tmp[4].y < clip.1 {
                tmp[4].y = clip.1;
            }
            pts[0] = tmp[3];
            pts[1] = tmp[4];
            pts[2] = tmp[5];
        }
        if pts[3].y > clip.3 {
            let mut tmp = chop_mono_cubic_at(&pts, clip.3, true);
            tmp[3].y = clip.3;
            if tmp[2].y > clip.3 {
                tmp[2].y = clip.3;
            }
            pts[1] = tmp[1];
            pts[2] = tmp[2];
            pts[3] = tmp[3];
        }
        if pts[0].x > pts[3].x {
            pts.swap(0, 3);
            pts.swap(1, 2);
            reverse = !reverse;
        }
        if pts[3].x <= clip.0 {
            return self.vline(clip.0, pts[0].y, pts[3].y, reverse);
        }
        if pts[0].x >= clip.2 {
            if !self.cull_right {
                self.vline(clip.2, pts[0].y, pts[3].y, reverse);
            }
            return;
        }
        if pts[0].x < clip.0 {
            let mut tmp = chop_mono_cubic_at(&pts, clip.0, false);
            self.vline(clip.0, tmp[0].y, tmp[3].y, reverse);
            tmp[3].x = clip.0;
            if tmp[4].x < clip.0 {
                tmp[4].x = clip.0;
            }
            pts[0] = tmp[3];
            pts[1] = tmp[4];
            pts[2] = tmp[5];
        }
        if pts[3].x > clip.2 {
            let mut tmp = chop_mono_cubic_at(&pts, clip.2, false);
            tmp[3].x = clip.2;
            if tmp[2].x > clip.2 {
                tmp[2].x = clip.2;
            }
            self.cubic([tmp[0], tmp[1], tmp[2], tmp[3]], reverse);
            self.vline(clip.2, tmp[3].y, tmp[6].y, reverse);
        } else {
            self.cubic(pts, reverse);
        }
    }

    pub(super) fn clip_cubic(&mut self, src: [Pt; 4], clip: Rect) {
        let top = src.iter().map(|p| p.y).fold(f32::INFINITY, f32::min);
        let bot = src.iter().map(|p| p.y).fold(f32::NEG_INFINITY, f32::max);
        if !(bot > clip.1 && top < clip.3) {
            return;
        }
        for my in geometry::chop_cubic_at_y_extrema(&src) {
            for mx in geometry::chop_cubic_at_x_extrema(&my) {
                self.clip_mono_cubic(mx, clip);
            }
        }
    }
}

/// `SkChopMonoCubicAtY` / `AtX`: the cubic split where it crosses `v` (a double precision root
/// and subdivision, as `SkCubics` / `SkBezierCubic::Subdivide`), else at `mono_cubic_closestT`.
/// Only reached when a curve crosses the clip, which the parity sets do not do.
fn chop_mono_cubic_at(src: &[Pt; 4], v: f32, y_dir: bool) -> [Pt; 7] {
    let c = |p: Pt| if y_dir { p.y as f64 } else { p.x as f64 };
    let (p0, p1, p2, p3) = (c(src[0]), c(src[1]), c(src[2]), c(src[3]));
    let eval = |t: f64| {
        let u = 1.0 - t;
        u * u * u * p0 + 3.0 * u * u * t * p1 + 3.0 * u * t * t * p2 + t * t * t * p3
    };
    let target = v as f64;
    let (mut lo, mut hi) = (0.0f64, 1.0f64);
    let increasing = p3 >= p0;
    for _ in 0..100 {
        let mid = 0.5 * (lo + hi);
        if (eval(mid) < target) == increasing {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    let t = 0.5 * (lo + hi);
    if (eval(t) - target).abs() < 0.00001 {
        let d = |a: Pt, b: Pt| (a.x as f64 + (b.x as f64 - a.x as f64) * t, a.y as f64 + (b.y as f64 - a.y as f64) * t);
        let lerp = |a: (f64, f64), b: (f64, f64)| (a.0 + (b.0 - a.0) * t, a.1 + (b.1 - a.1) * t);
        let ab = d(src[0], src[1]);
        let bc = d(src[1], src[2]);
        let cd = d(src[2], src[3]);
        let abc = lerp(ab, bc);
        let bcd = lerp(bc, cd);
        let abcd = lerp(abc, bcd);
        let f = |p: (f64, f64)| Pt::new(p.0 as f32, p.1 as f32);
        return [src[0], f(ab), f(abc), f(abcd), f(bcd), f(cd), src[3]];
    }
    let s = [p0 as f32, p1 as f32, p2 as f32, p3 as f32];
    let mut tt = 0.5f32;
    let mut best = 0.5f32;
    let mut step = 0.25f32;
    let d0 = s[0];
    let a = s[3] + 3.0 * (s[1] - s[2]) - d0;
    let b = 3.0 * (s[2] - s[1] - s[1] + d0);
    let cc = 3.0 * (s[1] - d0);
    let x = v - d0;
    let mut closest = f32::MAX;
    loop {
        let loc = ((a * tt + b) * tt + cc) * tt;
        let dist = (loc - x).abs();
        if closest > dist {
            closest = dist;
            best = tt;
        }
        let last = tt;
        tt += if loc < x { step } else { -step };
        step *= 0.5;
        if !(closest > 0.25 && last != tt) {
            break;
        }
    }
    geometry::chop_cubic_at(src, best)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clip_line_culls_and_projects_onto_left_edge() {
        let clip = (0.0, 0.0, 10.0, 10.0);
        // Above clip -> empty.
        assert!(clip_line([Pt::new(0.0, -5.0), Pt::new(10.0, -1.0)], clip, true).as_slice().is_empty());
        // Right of clip with cull_right -> empty, without cull_right -> projected to right edge.
        assert!(clip_line([Pt::new(15.0, 2.0), Pt::new(20.0, 8.0)], clip, true).as_slice().is_empty());
        assert_eq!(
            clip_line([Pt::new(15.0, 2.0), Pt::new(20.0, 8.0)], clip, false).as_slice(),
            &[Pt::new(10.0, 2.0), Pt::new(10.0, 8.0)]
        );
        // Left of clip -> projected onto left edge (winding must be preserved).
        assert_eq!(
            clip_line([Pt::new(-5.0, 2.0), Pt::new(-2.0, 8.0)], clip, true).as_slice(),
            &[Pt::new(0.0, 2.0), Pt::new(0.0, 8.0)]
        );
        // Diagonal crossing left and right edges produces 4-point polyline.
        let pts = clip_line([Pt::new(-5.0, 0.0), Pt::new(15.0, 10.0)], clip, true);
        assert_eq!(pts.as_slice().len(), 4);
        assert_eq!(pts.as_slice()[0], Pt::new(0.0, 0.0));
        assert_eq!(pts.as_slice()[3], Pt::new(10.0, 10.0));
    }

    #[test]
    fn edge_clipper_clips_quad_and_cubic_inside_rect() {
        let clip = (0.0, 0.0, 10.0, 10.0);
        let mut out = Vec::new();
        let mut ec = EdgeClipper { out: &mut out, cull_right: true };
        ec.clip_quad([Pt::new(-2.0, 0.0), Pt::new(5.0, 12.0), Pt::new(12.0, 0.0)], clip);
        assert!(!out.is_empty());
        out.clear();
        let mut ec = EdgeClipper { out: &mut out, cull_right: true };
        ec.clip_cubic([Pt::new(-2.0, 1.0), Pt::new(4.0, 12.0), Pt::new(6.0, -2.0), Pt::new(12.0, 9.0)], clip);
        assert!(!out.is_empty());
    }
}
