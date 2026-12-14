//! `SkPathBuilder` / `SkPath` storage, segment iteration, shape helpers, and SVG arc conversion.

use super::math::{cos_snap, midpoint, round_f32, sin_snap};
use super::{Matrix, Pt, NEARLY_ZERO, ROOT2_OVER2};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Verb {
    Move,
    Line,
    Quad,
    Conic,
    Cubic,
    Close,
}

impl Verb {
    /// Points the verb adds (`SkPathPriv::PtsInVerb`).
    pub fn points(self) -> usize {
        match self {
            Verb::Move | Verb::Line => 1,
            Verb::Quad | Verb::Conic => 2,
            Verb::Cubic => 3,
            Verb::Close => 0,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Dir {
    Cw,
    Ccw,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum FillType {
    Winding,
    EvenOdd,
}

/// An `SkPathBuilder` (also the path it builds).
#[derive(Clone, Debug)]
pub(crate) struct SkPath {
    pub pts: Vec<Pt>,
    pub verbs: Vec<Verb>,
    pub weights: Vec<f32>,
    last_move: usize,
    pub fill: FillType,
    /// Known convex (a rect, oval or round rect added to an empty path; a 2-point stroke).
    pub known_convex: bool,
}

impl Default for SkPath {
    fn default() -> Self {
        Self::new()
    }
}

/// One segment of a path, with the points it spans (the previous point first).
#[derive(Clone, Copy, Debug)]
pub(crate) enum Seg {
    Move(Pt),
    Line(Pt, Pt),
    Quad([Pt; 3]),
    Conic([Pt; 3], f32),
    Cubic([Pt; 4]),
    Close,
}

/// A path's segments in order ([`SkPath::segs`]).
pub(crate) struct Segs<'a> {
    path: &'a SkPath,
    /// The next verb, point and weight.
    verb: usize,
    pt: usize,
    weight: usize,
    last: Pt,
}

impl Iterator for Segs<'_> {
    type Item = Seg;

    fn next(&mut self) -> Option<Seg> {
        let v = *self.path.verbs.get(self.verb)?;
        self.verb += 1;
        let pts = &self.path.pts;
        let pi = self.pt;
        Some(match v {
            Verb::Move => {
                self.last = pts[pi];
                self.pt += 1;
                Seg::Move(self.last)
            }
            Verb::Line => {
                let seg = Seg::Line(self.last, pts[pi]);
                self.last = pts[pi];
                self.pt += 1;
                seg
            }
            Verb::Quad => {
                let seg = Seg::Quad([self.last, pts[pi], pts[pi + 1]]);
                self.last = pts[pi + 1];
                self.pt += 2;
                seg
            }
            Verb::Conic => {
                let seg = Seg::Conic([self.last, pts[pi], pts[pi + 1]], self.path.weights[self.weight]);
                self.weight += 1;
                self.last = pts[pi + 1];
                self.pt += 2;
                seg
            }
            Verb::Cubic => {
                let seg = Seg::Cubic([self.last, pts[pi], pts[pi + 1], pts[pi + 2]]);
                self.last = pts[pi + 2];
                self.pt += 3;
                seg
            }
            Verb::Close => Seg::Close,
        })
    }

    fn size_hint(&self) -> (usize, Option<usize>) {
        let left = self.path.verbs.len() - self.verb;
        (left, Some(left))
    }
}

impl SkPath {
    pub fn new() -> Self {
        Self { pts: Vec::new(), verbs: Vec::new(), weights: Vec::new(), last_move: 0, fill: FillType::Winding, known_convex: false }
    }

    pub fn is_empty(&self) -> bool {
        self.verbs.is_empty()
    }

    pub fn last_pt(&self) -> Option<Pt> {
        self.pts.last().copied()
    }

    pub fn set_last_pt(&mut self, p: Pt) {
        if let Some(l) = self.pts.last_mut() {
            *l = p;
        }
    }

    fn ensure_move(&mut self) {
        if self.verbs.is_empty() {
            self.move_to(Pt::new(0.0, 0.0));
        } else if self.verbs.last() == Some(&Verb::Close) {
            self.move_to(self.pts[self.last_move]);
        }
    }

    pub fn move_to(&mut self, p: Pt) {
        if self.verbs.last() == Some(&Verb::Move) {
            *self.pts.last_mut().unwrap() = p;
        } else {
            self.last_move = self.pts.len();
            self.pts.push(p);
            self.verbs.push(Verb::Move);
        }
        self.known_convex = false;
    }

    pub fn line_to(&mut self, p: Pt) {
        self.ensure_move();
        self.pts.push(p);
        self.verbs.push(Verb::Line);
    }

    pub fn quad_to(&mut self, c: Pt, p: Pt) {
        self.ensure_move();
        self.pts.push(c);
        self.pts.push(p);
        self.verbs.push(Verb::Quad);
    }

    pub fn conic_to(&mut self, c: Pt, p: Pt, w: f32) {
        self.ensure_move();
        if w <= 0.0 {
            // `lineTo(pt2)` (ensureMove already done).
            self.pts.push(p);
            self.verbs.push(Verb::Line);
            return;
        }
        self.pts.push(c);
        self.pts.push(p);
        if w == 1.0 {
            self.verbs.push(Verb::Quad);
        } else if w.is_finite() {
            self.verbs.push(Verb::Conic);
            self.weights.push(w);
        } else {
            self.verbs.push(Verb::Line);
            self.verbs.push(Verb::Line);
        }
    }

    pub fn cubic_to(&mut self, c1: Pt, c2: Pt, p: Pt) {
        self.ensure_move();
        self.pts.push(c1);
        self.pts.push(c2);
        self.pts.push(p);
        self.verbs.push(Verb::Cubic);
    }

    pub fn close(&mut self) {
        if !self.verbs.is_empty() && self.verbs.last() != Some(&Verb::Close) {
            self.ensure_move();
            self.verbs.push(Verb::Close);
        }
    }

    fn is_empty_or_moves(&self) -> bool {
        self.verbs.iter().all(|v| *v == Verb::Move)
    }

    /// Segments in order (`SkPath::Iter` with forceClose false: no implicit close lines).
    pub fn segments(&self) -> Vec<Seg> {
        self.segs().collect()
    }

    /// [`SkPath::segments`] one at a time, without a list of them.
    pub fn segs(&self) -> Segs<'_> {
        Segs { path: self, verb: 0, pt: 0, weight: 0, last: Pt::default() }
    }

    /// `SkPath::Iter(path, forceClose = false)`: a close after a contour that does not end at
    /// its start first yields the closing line; a trailing move is dropped.
    pub fn iter_segments(&self) -> Vec<Seg> {
        let n = self.verbs.len();
        let mut out = Vec::with_capacity(n + 4);
        let mut move_to = Pt::default();
        let mut last = Pt::default();
        for (i, s) in self.segs().enumerate() {
            match s {
                Seg::Move(p) => {
                    if i + 1 == n {
                        break;
                    }
                    move_to = p;
                    last = p;
                    out.push(s);
                }
                Seg::Line(_, p) => {
                    last = p;
                    out.push(s);
                }
                Seg::Quad(q) | Seg::Conic(q, _) => {
                    last = q[2];
                    out.push(s);
                }
                Seg::Cubic(c) => {
                    last = c[3];
                    out.push(s);
                }
                Seg::Close => {
                    let nan = last.x.is_nan() || last.y.is_nan() || move_to.x.is_nan() || move_to.y.is_nan();
                    if last != move_to && !nan {
                        out.push(Seg::Line(last, move_to));
                    }
                    last = move_to;
                    out.push(Seg::Close);
                }
            }
        }
        out
    }

    /// `addRect(rect, dir, index)`.
    pub fn add_rect(&mut self, (l, t, r, b): (f32, f32, f32, f32), dir: Dir, index: usize) {
        let was_empty = self.is_empty_or_moves();
        let pts = [Pt::new(l, t), Pt::new(r, t), Pt::new(r, b), Pt::new(l, b)];
        let adv = if dir == Dir::Cw { 1 } else { 3 };
        let mut i = index % 4;
        self.move_to(pts[i]);
        for _ in 0..3 {
            i = (i + adv) % 4;
            self.line_to(pts[i]);
        }
        self.close();
        self.known_convex = was_empty;
    }

    /// `addOval(oval, dir, index)` (`SkPath::Oval` uses index 1).
    pub fn add_oval(&mut self, (l, t, r, b): (f32, f32, f32, f32), dir: Dir, index: usize) {
        let was_empty = self.is_empty_or_moves();
        let cx = midpoint(l, r);
        let cy = midpoint(t, b);
        let oval = [Pt::new(cx, t), Pt::new(r, cy), Pt::new(cx, b), Pt::new(l, cy)];
        let rect = [Pt::new(l, t), Pt::new(r, t), Pt::new(r, b), Pt::new(l, b)];
        let adv = if dir == Dir::Cw { 1 } else { 3 };
        let mut oi = index % 4;
        let mut ri = (index + if dir == Dir::Cw { 0 } else { 1 }) % 4;
        self.move_to(oval[oi]);
        for _ in 0..4 {
            ri = (ri + adv) % 4;
            oi = (oi + adv) % 4;
            self.conic_to(rect[ri], oval[oi], ROOT2_OVER2);
        }
        self.close();
        self.known_convex = was_empty;
    }

    /// `addRRect(rrect, dir, index)` for a simple round rect (one radius pair), after
    /// `SimplifyRRect` (rect / oval).
    pub fn add_rrect(&mut self, (l, t, r, b): (f32, f32, f32, f32), rx: f32, ry: f32, dir: Dir, index: usize) {
        let w = r - l;
        let h = b - t;
        if !(rx > 0.0 && ry > 0.0) {
            return self.add_rect((l, t, r, b), dir, (index + 1) / 2);
        }
        if rx + rx >= w && ry + ry >= h {
            return self.add_oval((l, t, r, b), dir, index / 2);
        }
        self.add_rrect_radii((l, t, r, b), [(rx, ry); 4], dir, index);
    }

    /// `addRRect(rrect, dir, index)`'s general case (`SkRRect` of the complex or nine-patch type:
    /// per-corner radii top-left, top-right, bottom-right, bottom-left as (x, y)). The caller has
    /// already sent rect and oval round rects to [`Self::add_rect`] / [`Self::add_oval`].
    pub fn add_rrect_radii(&mut self, (l, t, r, b): (f32, f32, f32, f32), radii: [(f32, f32); 4], dir: Dir, index: usize) {
        let was_empty = self.is_empty_or_moves();
        let [ul, ur, lr, ll] = radii;
        // SkPath_RRectPointIterator
        let rr = [
            Pt::new(l + ul.0, t),
            Pt::new(r - ur.0, t),
            Pt::new(r, t + ur.1),
            Pt::new(r, b - lr.1),
            Pt::new(r - lr.0, b),
            Pt::new(l + ll.0, b),
            Pt::new(l, b - ll.1),
            Pt::new(l, t + ul.1),
        ];
        let rect = [Pt::new(l, t), Pt::new(r, t), Pt::new(r, b), Pt::new(l, b)];
        let cw = dir == Dir::Cw;
        let starts_with_conic = (index & 1 == 1) == cw;
        let mut ri = index % 8;
        let radv = if cw { 1 } else { 7 };
        let mut ci = (index / 2 + if cw { 0 } else { 1 }) % 4;
        let cadv = if cw { 1 } else { 3 };
        self.move_to(rr[ri]);
        let next_r = |ri: &mut usize| {
            *ri = (*ri + radv) % 8;
            rr[*ri]
        };
        let next_c = |ci: &mut usize| {
            *ci = (*ci + cadv) % 4;
            rect[*ci]
        };
        if starts_with_conic {
            for _ in 0..3 {
                let c = next_c(&mut ci);
                let e = next_r(&mut ri);
                self.conic_to(c, e, ROOT2_OVER2);
                let p = next_r(&mut ri);
                self.line_to(p);
            }
            let c = next_c(&mut ci);
            let e = next_r(&mut ri);
            self.conic_to(c, e, ROOT2_OVER2);
        } else {
            for _ in 0..4 {
                let p = next_r(&mut ri);
                self.line_to(p);
                let c = next_c(&mut ci);
                let e = next_r(&mut ri);
                self.conic_to(c, e, ROOT2_OVER2);
            }
        }
        self.close();
        self.known_convex = was_empty;
    }

    /// The SVG form of `SkPathBuilder::arcTo` (radii, x rotation, large arc, sweep, end).
    pub fn svg_arc_to(&mut self, rad: Pt, angle: f32, large: bool, sweep_cw: bool, end: Pt) {
        self.ensure_move();
        let start = *self.pts.last().unwrap();
        if rad.x == 0.0 || rad.y == 0.0 || start == end {
            return self.line_to(end);
        }
        let mut rx = rad.x.abs();
        let mut ry = rad.y.abs();
        let mid = (start - end) * 0.5;
        let rot = Matrix::rotate(-angle);
        let tm = rot.map(mid);
        let square_rx = rx * rx;
        let square_ry = ry * ry;
        let square_x = tm.x * tm.x;
        let square_y = tm.y * tm.y;
        let mut radii_scale = square_x / square_rx + square_y / square_ry;
        if radii_scale > 1.0 {
            radii_scale = radii_scale.sqrt();
            rx *= radii_scale;
            ry *= radii_scale;
        }
        // setScale(1 / rx, 1 / ry).preRotate(-angle)
        let mut pt = Matrix::concat(&Matrix::scale_translate(1.0 / rx, 1.0 / ry, 0.0, 0.0), &Matrix::rotate(-angle));
        if Matrix::rotate(-angle).is_identity() {
            pt = Matrix::scale_translate(1.0 / rx, 1.0 / ry, 0.0, 0.0);
        }
        let mut u0 = pt.map(start);
        let mut u1 = pt.map(end);
        let mut delta = u1 - u0;
        let d = delta.x * delta.x + delta.y * delta.y;
        let scale_sq = (1.0 / d - 0.25f32).max(0.0);
        let mut scale_factor = scale_sq.sqrt();
        if (!sweep_cw) != large {
            scale_factor = -scale_factor;
        }
        delta = delta.scale(scale_factor);
        let mut center = u0 + u1;
        center = center * 0.5;
        center = Pt::new(center.x - delta.y, center.y + delta.x);
        u0 = u0 - center;
        u1 = u1 - center;
        let theta1 = u0.y.atan2(u0.x);
        let theta2 = u1.y.atan2(u1.x);
        let mut theta_arc = theta2 - theta1;
        let pi = core::f32::consts::PI;
        if theta_arc < 0.0 && sweep_cw {
            theta_arc += pi * 2.0;
        } else if theta_arc > 0.0 && !sweep_cw {
            theta_arc -= pi * 2.0;
        }
        if theta_arc.abs() < pi / (1000.0 * 1000.0) {
            return self.line_to(end);
        }
        // setRotate(angle).preScale(rx, ry)
        let mut back = Matrix::rotate(angle);
        back.pre_scale(rx, ry);
        let segments = (theta_arc / (2.0 * pi / 3.0)).abs().ceil() as i32;
        let theta_width = theta_arc / segments as f32;
        let t = (0.5 * theta_width).tan();
        if !t.is_finite() {
            return;
        }
        let mut start_theta = theta1;
        let w = (0.5 + theta_width.cos() * 0.5).sqrt();
        let is_int = |v: f32| v == v.floor();
        let expect_integers =
            (pi / 2.0 - theta_width.abs()).abs() <= NEARLY_ZERO && is_int(rx) && is_int(ry) && is_int(end.x) && is_int(end.y);
        for _ in 0..segments {
            let end_theta = start_theta + theta_width;
            let sin_end = sin_snap(end_theta);
            let cos_end = cos_snap(end_theta);
            let p1 = Pt::new(cos_end, sin_end) + center;
            let p0 = Pt::new(p1.x + t * sin_end, p1.y + -t * cos_end);
            let mut m0 = back.map(p0);
            let mut m1 = back.map(p1);
            if expect_integers {
                m0 = Pt::new(round_f32(m0.x), round_f32(m0.y));
                m1 = Pt::new(round_f32(m1.x), round_f32(m1.y));
            }
            self.conic_to(m0, m1, w);
            start_theta = end_theta;
        }
        *self.pts.last_mut().unwrap() = end;
    }

    /// `transform(matrix)` (affine).
    pub fn transform(&mut self, m: &Matrix) {
        if m.is_identity() {
            return;
        }
        // `TransformConvexity`: a known convexity survives only a scale/translate of
        // axis-aligned points (otherwise the rasterizer computes it again).
        if self.known_convex {
            let axis_aligned = self.pts.windows(2).all(|w| w[0].x == w[1].x || w[0].y == w[1].y);
            let det = m.sx * m.sy - m.kx * m.ky;
            self.known_convex = m.kx == 0.0 && m.ky == 0.0 && axis_aligned && det != 0.0;
        }
        for p in &mut self.pts {
            *p = m.map(*p);
        }
    }

    /// The bounds of the points (`SkRect::setBounds`), None for an empty or non-finite path.
    pub fn bounds(&self) -> Option<(f32, f32, f32, f32)> {
        let first = *self.pts.first()?;
        let (mut l, mut t, mut r, mut b) = (first.x, first.y, first.x, first.y);
        let mut acc = 0.0f32;
        for p in &self.pts {
            acc *= p.x * p.y;
            l = l.min(p.x);
            t = t.min(p.y);
            r = r.max(p.x);
            b = b.max(p.y);
        }
        acc.is_finite().then_some((l, t, r, b))
    }

    /// `privateReversePathTo(path)`: appends `path`'s last contour reversed (no move).
    pub fn reverse_path_to(&mut self, src: &SkPath) {
        let mut pi = src.pts.len();
        let mut wi = src.weights.len();
        for &v in src.verbs.iter().rev() {
            let n = v.points();
            pi -= n;
            // pts[pi - 1 ..] are this verb's start and points.
            match v {
                Verb::Move => return,
                Verb::Line => self.line_to(src.pts[pi - 1]),
                Verb::Quad => self.quad_to(src.pts[pi], src.pts[pi - 1]),
                Verb::Conic => {
                    wi -= 1;
                    self.conic_to(src.pts[pi], src.pts[pi - 1], src.weights[wi]);
                }
                Verb::Cubic => self.cubic_to(src.pts[pi + 1], src.pts[pi], src.pts[pi - 1]),
                Verb::Close => {}
            }
        }
    }

    /// `addPath(src)` (append mode).
    pub fn add_path(&mut self, src: &SkPath) {
        for s in src.segments() {
            match s {
                Seg::Move(p) => self.move_to(p),
                Seg::Line(_, p) => self.line_to(p),
                Seg::Quad(q) => self.quad_to(q[1], q[2]),
                Seg::Conic(q, w) => self.conic_to(q[1], q[2], w),
                Seg::Cubic(c) => self.cubic_to(c[1], c[2], c[3]),
                Seg::Close => self.close(),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn conic_special_weights_lower_like_skia() {
        let mut p = SkPath::new();
        p.move_to(Pt::new(0.0, 0.0));
        p.conic_to(Pt::new(5.0, 10.0), Pt::new(10.0, 0.0), 0.0);
        p.conic_to(Pt::new(15.0, 10.0), Pt::new(20.0, 0.0), 1.0);
        p.conic_to(Pt::new(25.0, 10.0), Pt::new(30.0, 0.0), ROOT2_OVER2);
        assert_eq!(p.verbs, [Verb::Move, Verb::Line, Verb::Quad, Verb::Conic]);
        assert_eq!(p.weights, [ROOT2_OVER2]);
    }

    #[test]
    fn reverse_path_to_reverses_last_contour() {
        let mut src = SkPath::new();
        src.move_to(Pt::new(0.0, 0.0));
        src.line_to(Pt::new(10.0, 0.0));
        src.quad_to(Pt::new(15.0, 5.0), Pt::new(10.0, 10.0));
        src.conic_to(Pt::new(5.0, 15.0), Pt::new(0.0, 10.0), 0.7);

        let mut dst = SkPath::new();
        dst.move_to(Pt::new(0.0, 10.0));
        dst.reverse_path_to(&src);
        assert_eq!(dst.verbs, [Verb::Move, Verb::Conic, Verb::Quad, Verb::Line]);
        assert_eq!(dst.weights, [0.7]);
        assert_eq!(dst.last_pt(), Some(Pt::new(0.0, 0.0)));
    }

    #[test]
    fn bounds_rejects_empty_and_non_finite() {
        assert_eq!(SkPath::new().bounds(), None);
        let mut p = SkPath::new();
        p.move_to(Pt::new(1.0, 2.0));
        p.line_to(Pt::new(5.0, -3.0));
        assert_eq!(p.bounds(), Some((1.0, -3.0, 5.0, 2.0)));
        p.line_to(Pt::new(f32::INFINITY, 0.0));
        assert_eq!(p.bounds(), None);
    }
}
