//! Path convexity and axis-aligned rectangle detection (`SkPathPriv::ComputeConvexity`,
//! `SkPathPriv::IsRectContour`).

use super::{Dir, Pt, SkPath, Verb};

impl SkPath {
    /// `SkPathPriv::ComputeConvexity` (true for convex, including degenerate).
    pub fn compute_convex(&self) -> bool {
        let mut nverbs = self.verbs.len();
        let mut npts = self.pts.len();
        while nverbs > 0 && self.verbs[nverbs - 1] == Verb::Move {
            nverbs -= 1;
            npts -= 1;
        }
        if nverbs == 0 {
            return true;
        }
        let pts = &self.pts[..npts];
        if concave_by_sign(pts) {
            return false;
        }
        let mut contour_count = 0;
        let mut needs_close = false;
        let mut state = Convexicator::default();
        let mut pi = 0usize;
        for &verb in &self.verbs[..nverbs] {
            let n = verb.points();
            if contour_count == 0 {
                if verb == Verb::Move {
                    state.set_move_pt(pts[pi]);
                } else {
                    contour_count += 1;
                    needs_close = true;
                }
            }
            if contour_count == 1 {
                if verb == Verb::Close || verb == Verb::Move {
                    if !state.close() {
                        return false;
                    }
                    needs_close = false;
                    contour_count += 1;
                } else {
                    for i in 0..n {
                        if !state.add_pt(pts[pi + i]) {
                            return false;
                        }
                    }
                }
            } else if verb != Verb::Move {
                return false;
            }
            pi += n;
        }
        if needs_close && !state.close() {
            return false;
        }
        if state.first_dir.is_none() && state.reversals >= 3 {
            return false;
        }
        true
    }

    /// `SkPath::isRect`: Some((rect, closed, dir)).
    pub fn is_rect(&self) -> Option<((f32, f32, f32, f32), bool, Dir)> {
        is_rect_contour(&self.pts, &self.verbs, &self.weights)
    }
}

fn concave_by_sign(points: &[Pt]) -> bool {
    if points.len() <= 3 {
        return false;
    }
    let sign = |x: f32| (x < 0.0) as i32;
    let mut curr = points[0];
    let first = curr;
    let mut dxes = 0;
    let mut dyes = 0;
    let mut last_sx = 2;
    let mut last_sy = 2;
    let mut idx = 1usize;
    for outer in 0..2 {
        loop {
            let p = if outer == 0 {
                if idx >= points.len() {
                    break;
                }
                points[idx]
            } else {
                first
            };
            let vec = p - curr;
            if !vec.is_zero() {
                if !vec.is_finite() {
                    return true;
                }
                let sx = sign(vec.x);
                let sy = sign(vec.y);
                dxes += (sx != last_sx) as i32;
                dyes += (sy != last_sy) as i32;
                if dxes > 3 || dyes > 3 {
                    return true;
                }
                last_sx = sx;
                last_sy = sy;
            }
            curr = p;
            idx += 1;
            if outer == 1 {
                break;
            }
        }
    }
    false
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum DirChange {
    Unknown,
    Left,
    Right,
    Straight,
    Backwards,
    Invalid,
}

#[derive(Clone, Copy)]
struct Convexicator {
    first_pt: Pt,
    first_vec: Pt,
    last_pt: Pt,
    last_vec: Pt,
    expected: DirChange,
    first_dir: Option<bool>,
    reversals: i32,
}

impl Default for Convexicator {
    fn default() -> Self {
        Self { first_pt: Pt::default(), first_vec: Pt::default(), last_pt: Pt::default(), last_vec: Pt::default(), expected: DirChange::Invalid, first_dir: None, reversals: 0 }
    }
}

impl Convexicator {
    fn set_move_pt(&mut self, p: Pt) {
        self.first_pt = p;
        self.last_pt = p;
        self.expected = DirChange::Invalid;
    }
    fn add_pt(&mut self, p: Pt) -> bool {
        if self.last_pt == p {
            return true;
        }
        if self.first_pt == self.last_pt && self.expected == DirChange::Invalid && self.last_vec.is_zero() {
            self.last_vec = p - self.last_pt;
            self.first_vec = self.last_vec;
        } else if !self.add_vec(p - self.last_pt) {
            return false;
        }
        self.last_pt = p;
        true
    }
    fn close(&mut self) -> bool {
        let first = self.first_pt;
        let fv = self.first_vec;
        self.add_pt(first) && self.add_vec(fv)
    }
    fn direction_change(&self, cur: Pt) -> DirChange {
        let cross = self.last_vec.cross(cur);
        if !cross.is_finite() {
            return DirChange::Unknown;
        }
        if cross == 0.0 {
            return if self.last_vec.dot(cur) < 0.0 { DirChange::Backwards } else { DirChange::Straight };
        }
        if cross > 0.0 { DirChange::Right } else { DirChange::Left }
    }
    fn add_vec(&mut self, cur: Pt) -> bool {
        match self.direction_change(cur) {
            d @ (DirChange::Left | DirChange::Right) => {
                if self.expected == DirChange::Invalid {
                    self.expected = d;
                    self.first_dir = Some(d == DirChange::Right);
                } else if d != self.expected {
                    self.first_dir = None;
                    return false;
                }
                self.last_vec = cur;
                true
            }
            DirChange::Straight => true,
            DirChange::Backwards => {
                self.last_vec = cur;
                self.reversals += 1;
                self.reversals < 3
            }
            DirChange::Unknown | DirChange::Invalid => false,
        }
    }
}

/// `SkPathPriv::IsRectContour(pts, verbs, mask, allowPartial = false)`.
fn is_rect_contour(pts: &[Pt], verbs: &[Verb], _weights: &[f32]) -> Option<((f32, f32, f32, f32), bool, Dir)> {
    if verbs.iter().any(|v| matches!(v, Verb::Quad | Verb::Conic | Verb::Cubic)) || !verbs.contains(&Verb::Line) {
        return None;
    }
    if pts.len() < 4 || verbs.len() < 4 {
        return None;
    }
    let sorted = |a: Pt, b: Pt| (a.x.min(b.x), a.y.min(b.y), a.x.max(b.x), a.y.max(b.y));
    // trivial_rect
    if pts.len() == 4 && verbs == [Verb::Move, Verb::Line, Verb::Line, Verb::Line, Verb::Close] {
        let v0 = pts[1] - pts[0];
        let v1 = pts[2] - pts[1];
        let v2 = pts[3] - pts[2];
        let ao = |a: Pt, b: Pt| ((a.x == 0.0) ^ (b.x == 0.0)) & ((a.y == 0.0) ^ (b.y == 0.0));
        if ((v0.x == 0.0) ^ (v0.y == 0.0)) & ao(v0, v1) & ao(v1, v2) & ao(v2, pts[0] - pts[3]) {
            let dir = if v0.cross(v1) > 0.0 { Dir::Cw } else { Dir::Ccw };
            return Some((sorted(pts[0], pts[2]), true, dir));
        }
        return None;
    }
    let make_dir = |dx: f32, dy: f32| -> i32 { ((dx != 0.0) as i32) | (((dx > 0.0 || dy > 0.0) as i32) << 1) };
    let mut corners = 0usize;
    let mut line_start = Pt::new(0.0, 0.0);
    let mut first_pt: Option<usize> = None;
    let mut last_pt: Option<usize> = None;
    let mut first_corner = Pt::default();
    let mut third_corner = Pt::default();
    let mut directions = [-1i32; 5];
    let mut closed_or_moved = false;
    let mut auto_close = false;
    let mut pi = 0usize;
    for &verb in verbs {
        match verb {
            Verb::Close | Verb::Line => {
                if verb == Verb::Close {
                    auto_close = true;
                }
                if verb != Verb::Close {
                    last_pt = Some(pi);
                }
                let line_end = if verb == Verb::Close {
                    pts[first_pt?]
                } else {
                    let p = pts[pi];
                    pi += 1;
                    p
                };
                let d = line_end - line_start;
                if d.x != 0.0 && d.y != 0.0 {
                    return None;
                }
                if !d.is_finite() {
                    return None;
                }
                if line_start == line_end {
                    continue;
                }
                let next = make_dir(d.x, d.y);
                if corners == 0 {
                    directions[0] = next;
                    corners = 1;
                    closed_or_moved = false;
                    line_start = line_end;
                    continue;
                }
                if closed_or_moved {
                    return None;
                }
                if auto_close && next == directions[0] {
                    continue;
                }
                closed_or_moved = auto_close;
                if directions[corners - 1] == next {
                    if corners == 3 && verb == Verb::Line {
                        third_corner = line_end;
                    }
                    line_start = line_end;
                    continue;
                }
                directions[corners] = next;
                corners += 1;
                match corners {
                    2 => first_corner = line_start,
                    3 => {
                        if (directions[0] ^ directions[2]) != 2 {
                            return None;
                        }
                        third_corner = line_end;
                    }
                    4 => {
                        if (directions[1] ^ directions[3]) != 2 {
                            return None;
                        }
                    }
                    _ => return None,
                }
                line_start = line_end;
            }
            Verb::Move => {
                if corners == 0 {
                    first_pt = Some(pi);
                } else {
                    let c = pts[first_pt?] - pts[last_pt?];
                    if c.x != 0.0 && c.y != 0.0 {
                        return None;
                    }
                }
                line_start = pts[pi];
                pi += 1;
                closed_or_moved = true;
            }
            _ => return None,
        }
    }
    if !(3..=4).contains(&corners) {
        return None;
    }
    let c = pts[first_pt?] - pts[last_pt?];
    if c.x != 0.0 && c.y != 0.0 {
        return None;
    }
    let dir = if directions[0] == ((directions[1] + 1) & 3) { Dir::Cw } else { Dir::Ccw };
    Some((sorted(first_corner, third_corner), auto_close, dir))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn convex_and_concave_polygons() {
        let mut rect = SkPath::new();
        rect.add_rect((0.0, 0.0, 10.0, 20.0), Dir::Cw, 0);
        assert!(rect.compute_convex());
        assert_eq!(rect.is_rect(), Some(((0.0, 0.0, 10.0, 20.0), true, Dir::Cw)));

        let mut ccw = SkPath::new();
        ccw.add_rect((0.0, 0.0, 10.0, 20.0), Dir::Ccw, 0);
        assert_eq!(ccw.is_rect(), Some(((0.0, 0.0, 10.0, 20.0), true, Dir::Ccw)));

        // Non-convex L-shape.
        let mut l_shape = SkPath::new();
        l_shape.move_to(Pt::new(0.0, 0.0));
        l_shape.line_to(Pt::new(10.0, 0.0));
        l_shape.line_to(Pt::new(10.0, 5.0));
        l_shape.line_to(Pt::new(5.0, 5.0));
        l_shape.line_to(Pt::new(5.0, 10.0));
        l_shape.line_to(Pt::new(0.0, 10.0));
        l_shape.close();
        assert!(!l_shape.compute_convex());
        assert_eq!(l_shape.is_rect(), None);
    }

    #[test]
    fn two_contours_are_not_convex() {
        let mut p = SkPath::new();
        p.add_rect((0.0, 0.0, 5.0, 5.0), Dir::Cw, 0);
        p.add_rect((10.0, 0.0, 15.0, 5.0), Dir::Cw, 0);
        assert!(!p.compute_convex());
    }
}
