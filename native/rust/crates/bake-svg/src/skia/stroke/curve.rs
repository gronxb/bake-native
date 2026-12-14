//! Pure curve-offsetting geometry helpers used by [`super::stroker::Stroker`]: normals,
//! collinearity/degeneracy reduction, quad ray intersection, and `QuadConstruct` state.

use super::super::geometry::{self, Conic};
use super::super::Pt;

#[derive(Clone, Copy, Default)]
pub(super) struct QuadConstruct {
    pub quad: [Pt; 3],
    pub tangent_start: Pt,
    pub tangent_end: Pt,
    pub start_t: f32,
    pub mid_t: f32,
    pub end_t: f32,
    pub start_set: bool,
    pub end_set: bool,
    pub opposite_tangents: bool,
}

impl QuadConstruct {
    pub(super) fn init(&mut self, start: f32, end: f32) -> bool {
        self.start_t = start;
        self.mid_t = (start + end) * 0.5;
        self.end_t = end;
        self.start_set = false;
        self.end_set = false;
        self.start_t < self.mid_t && self.mid_t < self.end_t
    }
    pub(super) fn init_with_start(&mut self, parent: &QuadConstruct) -> bool {
        if !self.init(parent.start_t, parent.mid_t) {
            return false;
        }
        self.quad[0] = parent.quad[0];
        self.tangent_start = parent.tangent_start;
        self.start_set = true;
        true
    }
    pub(super) fn init_with_end(&mut self, parent: &QuadConstruct) -> bool {
        if !self.init(parent.mid_t, parent.end_t) {
            return false;
        }
        self.quad[2] = parent.quad[2];
        self.tangent_end = parent.tangent_end;
        self.end_set = true;
        true
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum ResultType {
    Split,
    Degenerate,
    Quad,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub(super) enum Reduction {
    Point,
    Line,
    Quad,
    Degenerate,
    Degenerate2,
    Degenerate3,
}

pub(super) fn set_normal_unit_normal(before: Pt, after: Pt, scale: f32, radius: f32) -> Option<(Pt, Pt)> {
    let unit = Pt::with_length((after.x - before.x) * scale, (after.y - before.y) * scale, 1.0)?;
    let unit = unit.rotate_ccw();
    Some((unit.scale(radius), unit))
}

pub(super) fn set_normal_unit_normal_vec(v: Pt, radius: f32) -> Option<(Pt, Pt)> {
    let unit = Pt::with_length(v.x, v.y, 1.0)?.rotate_ccw();
    Some((unit.scale(radius), unit))
}

pub(super) fn degenerate_vector(v: Pt) -> bool {
    !Pt::can_normalize(v.x, v.y)
}

pub(super) fn pt_to_line(pt: Pt, start: Pt, end: Pt) -> f32 {
    let dxy = end - start;
    let ab0 = pt - start;
    let numer = dxy.dot(ab0);
    let denom = dxy.dot(dxy);
    let t = numer / denom;
    if (0.0..=1.0).contains(&t) {
        let hit = Pt::new(start.x * (1.0 - t) + end.x * t, start.y * (1.0 - t) + end.y * t);
        hit.distance_sqd(pt)
    } else {
        pt.distance_sqd(start)
    }
}

pub(super) fn pt_to_tangent_line(pt: Pt, start: Pt, tangent: Pt) -> f32 {
    let ab0 = pt - start;
    let numer = tangent.dot(ab0);
    let denom = tangent.dot(tangent);
    let t = numer / denom;
    if (0.0..=1.0).contains(&t) {
        let hit = start + tangent * t;
        hit.distance_sqd(pt)
    } else {
        pt.distance_sqd(start)
    }
}

pub(super) fn cubic_in_line(cubic: &[Pt; 4]) -> bool {
    let mut pt_max = -1.0f32;
    let (mut outer1, mut outer2) = (0usize, 0usize);
    for index in 0..3 {
        for inner in index + 1..4 {
            let d = cubic[inner] - cubic[index];
            let m = d.x.abs().max(d.y.abs());
            if pt_max < m {
                outer1 = index;
                outer2 = inner;
                pt_max = m;
            }
        }
    }
    let mid1 = (1 + (2 >> outer2)) >> outer1;
    let mid2 = outer1 ^ outer2 ^ mid1;
    let slop = pt_max * pt_max * 0.00001;
    pt_to_line(cubic[mid1], cubic[outer1], cubic[outer2]) <= slop && pt_to_line(cubic[mid2], cubic[outer1], cubic[outer2]) <= slop
}

pub(super) fn quad_in_line(quad: &[Pt; 3]) -> bool {
    let mut pt_max = -1.0f32;
    let (mut outer1, mut outer2) = (0usize, 0usize);
    for index in 0..2 {
        for inner in index + 1..3 {
            let d = quad[inner] - quad[index];
            let m = d.x.abs().max(d.y.abs());
            if pt_max < m {
                outer1 = index;
                outer2 = inner;
                pt_max = m;
            }
        }
    }
    let mid = outer1 ^ outer2 ^ 3;
    let slop = pt_max * pt_max * 0.000005;
    pt_to_line(quad[mid], quad[outer1], quad[outer2]) <= slop
}

/// The roots and how many there are.
pub(super) fn intersect_quad_ray(line: [Pt; 2], quad: &[Pt; 3]) -> ([f32; 2], usize) {
    let vec = line[1] - line[0];
    let r = [vec.cross(quad[0] - line[0]), vec.cross(quad[1] - line[0]), vec.cross(quad[2] - line[0])];
    let mut a = r[2];
    let mut b = r[1];
    let c = r[0];
    a += c - 2.0 * b;
    b -= c;
    geometry::unit_quad_roots(a, 2.0 * b, c)
}

pub(super) fn points_within_dist(near: Pt, far: Pt, limit: f32) -> bool {
    near.distance_sqd(far) <= limit * limit
}

pub(super) fn sharp_angle(quad: &[Pt; 3]) -> bool {
    let mut smaller = quad[1] - quad[0];
    let mut larger = quad[1] - quad[2];
    let smaller_len = smaller.length_sqd();
    let mut larger_len = larger.length_sqd();
    if smaller_len > larger_len {
        core::mem::swap(&mut smaller, &mut larger);
        larger_len = smaller_len;
    }
    if !smaller.set_length(larger_len) {
        return false;
    }
    smaller.dot(larger) > 0.0
}

pub(super) fn zero_length_since(pts: &[Pt], start: usize) -> bool {
    if pts.len() < start + 2 {
        return true;
    }
    let first = pts[start];
    pts[start + 1..].iter().all(|p| *p == first)
}

pub(super) fn cubic_end_normal(cubic: &[Pt; 4], normal_ab: Pt, unit_ab: Pt, radius: f32) -> (Pt, Pt) {
    let mut ab = cubic[1] - cubic[0];
    let mut cd = cubic[3] - cubic[2];
    let mut deg_ab = degenerate_vector(ab);
    let mut deg_cd = degenerate_vector(cd);
    if deg_ab && deg_cd {
        return (normal_ab, unit_ab);
    }
    if deg_ab {
        ab = cubic[2] - cubic[0];
        deg_ab = degenerate_vector(ab);
    }
    if deg_cd {
        cd = cubic[3] - cubic[1];
        deg_cd = degenerate_vector(cd);
    }
    if deg_ab || deg_cd {
        return (normal_ab, unit_ab);
    }
    set_normal_unit_normal_vec(cd, radius).unwrap_or((normal_ab, unit_ab))
}

pub(super) fn check_quad_linear(quad: &[Pt; 3]) -> (Reduction, Pt) {
    let deg_ab = degenerate_vector(quad[1] - quad[0]);
    let deg_bc = degenerate_vector(quad[2] - quad[1]);
    if deg_ab & deg_bc {
        return (Reduction::Point, Pt::default());
    }
    if deg_ab | deg_bc {
        return (Reduction::Line, Pt::default());
    }
    if !quad_in_line(quad) {
        return (Reduction::Quad, Pt::default());
    }
    let t = geometry::find_quad_max_curvature(quad);
    if t == 0.0 || t == 1.0 {
        return (Reduction::Line, Pt::default());
    }
    (Reduction::Degenerate, geometry::eval_quad(quad, t))
}

pub(super) fn check_conic_linear(c: &Conic) -> (Reduction, Pt) {
    let deg_ab = degenerate_vector(c.pts[1] - c.pts[0]);
    let deg_bc = degenerate_vector(c.pts[2] - c.pts[1]);
    if deg_ab & deg_bc {
        return (Reduction::Point, Pt::default());
    }
    if deg_ab | deg_bc {
        return (Reduction::Line, Pt::default());
    }
    if !quad_in_line(&c.pts) {
        return (Reduction::Quad, Pt::default());
    }
    let t = geometry::find_quad_max_curvature(&c.pts);
    if t == 0.0 || t.is_nan() {
        return (Reduction::Line, Pt::default());
    }
    (Reduction::Degenerate, c.eval(t))
}

pub(super) fn check_cubic_linear(cubic: &[Pt; 4]) -> (Reduction, [Pt; 3], Pt) {
    let deg_ab = degenerate_vector(cubic[1] - cubic[0]);
    let deg_bc = degenerate_vector(cubic[2] - cubic[1]);
    let deg_cd = degenerate_vector(cubic[3] - cubic[2]);
    let mut red = [Pt::default(); 3];
    if deg_ab & deg_bc & deg_cd {
        return (Reduction::Point, red, Pt::default());
    }
    if deg_ab as i32 + deg_bc as i32 + deg_cd as i32 == 2 {
        return (Reduction::Line, red, Pt::default());
    }
    if !cubic_in_line(cubic) {
        let tangent = if deg_ab { cubic[2] } else { cubic[1] };
        return (Reduction::Quad, red, tangent);
    }
    let mut count = 0;
    for t in geometry::find_cubic_max_curvature(cubic) {
        if 0.0 >= t || t >= 1.0 {
            continue;
        }
        let p = geometry::eval_cubic(cubic, t);
        if p != cubic[0] && p != cubic[3] {
            red[count] = p;
            count += 1;
        }
    }
    let r = match count {
        0 => Reduction::Line,
        1 => Reduction::Degenerate,
        2 => Reduction::Degenerate2,
        _ => Reduction::Degenerate3,
    };
    (r, red, Pt::default())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quad_and_cubic_reduction_classifies_points_lines_and_curves() {
        let p = Pt::new(4.0, 5.0);
        assert_eq!(check_quad_linear(&[p, p, p]).0, Reduction::Point);
        assert_eq!(check_quad_linear(&[Pt::new(0.0, 0.0), Pt::new(5.0, 0.0), Pt::new(10.0, 0.0)]).0, Reduction::Line);
        assert_eq!(check_quad_linear(&[Pt::new(0.0, 0.0), Pt::new(5.0, 5.0), Pt::new(10.0, 0.0)]).0, Reduction::Quad);
        // Folded back collinear quadratic has an interior reversal (Degenerate).
        let (r, pt) = check_quad_linear(&[Pt::new(0.0, 0.0), Pt::new(10.0, 0.0), Pt::new(0.0, 0.0)]);
        assert_eq!(r, Reduction::Degenerate);
        assert_eq!(pt, Pt::new(5.0, 0.0));

        assert_eq!(check_cubic_linear(&[p, p, p, p]).0, Reduction::Point);
        assert_eq!(
            check_cubic_linear(&[Pt::new(0.0, 0.0), Pt::new(3.0, 0.0), Pt::new(6.0, 0.0), Pt::new(9.0, 0.0)]).0,
            Reduction::Line
        );
        let (r, _, tan) = check_cubic_linear(&[Pt::new(0.0, 0.0), Pt::new(0.0, 0.0), Pt::new(5.0, 5.0), Pt::new(10.0, 0.0)]);
        assert_eq!(r, Reduction::Quad);
        assert_eq!(tan, Pt::new(5.0, 5.0));
    }

    #[test]
    fn normal_and_sharp_angle_helpers() {
        let (n, u) = set_normal_unit_normal(Pt::new(0.0, 0.0), Pt::new(10.0, 0.0), 1.0, 3.0).unwrap();
        assert_eq!(u, Pt::new(0.0, -1.0));
        assert_eq!(n, Pt::new(0.0, -3.0));
        assert!(sharp_angle(&[Pt::new(0.0, 0.0), Pt::new(10.0, 0.0), Pt::new(2.0, 1.0)]));
        assert!(!sharp_angle(&[Pt::new(0.0, 0.0), Pt::new(5.0, 0.0), Pt::new(10.0, 0.0)]));
    }
}
