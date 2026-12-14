//! `SkPathStroker`: adaptive outer/inner contour construction for lines, quads, conics, and cubics.

use super::super::geometry::{self, Conic};
use super::super::{Dir, Pt, SkPath, NEARLY_ZERO};
use super::caps_joins::{cap, join};
use super::curve::{
    QuadConstruct, Reduction, ResultType, check_conic_linear, check_cubic_linear, check_quad_linear, cubic_end_normal,
    intersect_quad_ray, points_within_dist, pt_to_line, pt_to_tangent_line, set_normal_unit_normal, sharp_angle,
    zero_length_since,
};
use super::{Cap, Join};

const RECURSIVE_LIMITS: [i32; 4] = [5 * 3, 24, 16, 16];
const TANGENT_LIMIT: usize = 0;
const CONIC_LIMIT: usize = 2;
const QUAD_LIMIT: usize = 3;

#[derive(Clone, Copy, PartialEq, Eq)]
enum StrokeType {
    Outer,
    Inner,
}

pub(super) struct Stroker {
    radius: f32,
    inv_miter_limit: f32,
    res_scale: f32,
    inv_res_scale: f32,
    inv_res_scale_squared: f32,
    first_normal: Pt,
    prev_normal: Pt,
    first_unit_normal: Pt,
    prev_unit_normal: Pt,
    pub(super) first_pt: Pt,
    prev_pt: Pt,
    first_outer_pt: Pt,
    first_outer_pt_index: usize,
    segment_count: i32,
    prev_is_line: bool,
    cap: Cap,
    join: Join,
    pub(super) inner: SkPath,
    pub(super) outer: SkPath,
    cusper: SkPath,
    stroke_type: StrokeType,
    recursion_depth: i32,
    found_tangents: bool,
    join_completed: bool,
}

impl Stroker {
    pub(super) fn new(radius: f32, miter_limit: f32, cap: Cap, mut join: Join, res_scale: f32) -> Self {
        let mut inv_miter_limit = 0.0;
        if join == Join::Miter {
            if miter_limit <= 1.0 {
                join = Join::Bevel;
            } else {
                inv_miter_limit = 1.0 / miter_limit;
            }
        }
        let inv_res_scale = 1.0 / (res_scale * 4.0);
        Self {
            radius,
            inv_miter_limit,
            res_scale,
            inv_res_scale,
            inv_res_scale_squared: inv_res_scale * inv_res_scale,
            first_normal: Pt::default(),
            prev_normal: Pt::default(),
            first_unit_normal: Pt::default(),
            prev_unit_normal: Pt::default(),
            first_pt: Pt::default(),
            prev_pt: Pt::default(),
            first_outer_pt: Pt::default(),
            first_outer_pt_index: 0,
            segment_count: -1,
            prev_is_line: false,
            cap,
            join,
            inner: SkPath::new(),
            outer: SkPath::new(),
            cusper: SkPath::new(),
            stroke_type: StrokeType::Outer,
            recursion_depth: 0,
            found_tangents: false,
            join_completed: false,
        }
    }

    fn pre_join_to(&mut self, curr: Pt, curr_is_line: bool) -> Option<(Pt, Pt)> {
        let (normal, unit) = match set_normal_unit_normal(self.prev_pt, curr, self.res_scale, self.radius) {
            Some(n) => n,
            None => {
                if self.cap == Cap::Butt {
                    return None;
                }
                (Pt::new(self.radius, 0.0), Pt::new(1.0, 0.0))
            }
        };
        if self.segment_count == 0 {
            self.first_normal = normal;
            self.first_unit_normal = unit;
            self.first_outer_pt = self.prev_pt + normal;
            self.outer.move_to(self.first_outer_pt);
            self.inner.move_to(self.prev_pt - normal);
        } else {
            join(self.join, &mut self.outer, &mut self.inner, self.prev_unit_normal, self.prev_pt, unit, self.radius, self.inv_miter_limit, self.prev_is_line, curr_is_line);
        }
        self.prev_is_line = curr_is_line;
        Some((normal, unit))
    }

    fn post_join_to(&mut self, curr: Pt, normal: Pt, unit: Pt) {
        self.join_completed = true;
        self.prev_pt = curr;
        self.prev_unit_normal = unit;
        self.prev_normal = normal;
        self.segment_count += 1;
    }

    pub(super) fn finish_contour(&mut self, close: bool, curr_is_line: bool) {
        if self.segment_count > 0 {
            if close {
                join(self.join, &mut self.outer, &mut self.inner, self.prev_unit_normal, self.prev_pt, self.first_unit_normal, self.radius, self.inv_miter_limit, self.prev_is_line, curr_is_line);
                self.outer.close();
                // fCanIgnoreCenter is false for stroke-only paints.
                if let Some(pt) = self.inner.last_pt() {
                    self.outer.move_to(pt);
                    let inner = core::mem::take(&mut self.inner);
                    self.outer.reverse_path_to(&inner);
                    self.outer.close();
                }
            } else if let Some(pt) = self.inner.last_pt() {
                cap(self.cap, &mut self.outer, self.prev_pt, self.prev_normal, pt, curr_is_line);
                let inner = core::mem::take(&mut self.inner);
                self.outer.reverse_path_to(&inner);
                cap(self.cap, &mut self.outer, self.first_pt, -self.first_normal, self.first_outer_pt, self.prev_is_line);
                self.outer.close();
            }
            if !self.cusper.is_empty() {
                let c = core::mem::take(&mut self.cusper);
                self.outer.add_path(&c);
            }
        }
        self.inner = SkPath::new();
        self.segment_count = -1;
        self.first_outer_pt_index = self.outer.pts.len();
    }

    pub(super) fn move_to(&mut self, p: Pt) {
        if self.segment_count > 0 {
            self.finish_contour(false, false);
        }
        self.segment_count = 0;
        self.first_pt = p;
        self.prev_pt = p;
        self.join_completed = false;
    }

    fn line_to_pts(&mut self, curr: Pt, normal: Pt) {
        self.outer.line_to(curr + normal);
        self.inner.line_to(curr - normal);
    }

    pub(super) fn line_to(&mut self, curr: Pt, has_valid_tangent: Option<&dyn Fn() -> bool>) {
        let teeny = self.prev_pt.equals_within(curr, NEARLY_ZERO * self.inv_res_scale);
        if self.cap == Cap::Butt && teeny {
            return;
        }
        if teeny && (self.join_completed || has_valid_tangent.is_some_and(|f| f())) {
            return;
        }
        let Some((normal, unit)) = self.pre_join_to(curr, true) else { return };
        self.line_to_pts(curr, normal);
        self.post_join_to(curr, normal, unit);
    }

    fn sink(&mut self) -> &mut SkPath {
        if self.stroke_type == StrokeType::Outer { &mut self.outer } else { &mut self.inner }
    }

    fn init_quad(&mut self, t: StrokeType, q: &mut QuadConstruct, start: f32, end: f32) {
        self.stroke_type = t;
        self.found_tangents = false;
        self.recursion_depth = 0;
        q.init(start, end);
    }

    fn set_ray_pts(&self, t_pt: Pt, mut dxy: Pt) -> (Pt, Pt) {
        if !dxy.set_length(self.radius) {
            dxy = Pt::new(self.radius, 0.0);
        }
        let flip = if self.stroke_type == StrokeType::Outer { 1.0 } else { -1.0 };
        let on = Pt::new(t_pt.x + flip * dxy.y, t_pt.y - flip * dxy.x);
        (on, dxy)
    }

    fn conic_perp_ray(&self, c: &Conic, t: f32) -> (Pt, Pt, Pt) {
        let t_pt = c.eval(t);
        let mut dxy = c.eval_tangent(t);
        if dxy.is_zero() {
            dxy = c.pts[2] - c.pts[0];
        }
        let (on, tan) = self.set_ray_pts(t_pt, dxy);
        (t_pt, on, tan)
    }

    fn conic_quad_ends(&self, c: &Conic, q: &mut QuadConstruct) {
        if !q.start_set {
            let (_, on, tan) = self.conic_perp_ray(c, q.start_t);
            q.quad[0] = on;
            q.tangent_start = tan;
            q.start_set = true;
        }
        if !q.end_set {
            let (_, on, tan) = self.conic_perp_ray(c, q.end_t);
            q.quad[2] = on;
            q.tangent_end = tan;
            q.end_set = true;
        }
    }

    fn cubic_perp_ray(&self, cubic: &[Pt; 4], t: f32) -> (Pt, Pt, Pt) {
        let t_pt = geometry::eval_cubic(cubic, t);
        let mut dxy = geometry::eval_cubic_tangent(cubic, t);
        if dxy.is_zero() {
            let mut c_pts = *cubic;
            if t.abs() <= NEARLY_ZERO {
                dxy = cubic[2] - cubic[0];
            } else if (1.0 - t).abs() <= NEARLY_ZERO {
                dxy = cubic[3] - cubic[1];
            } else {
                let chopped = geometry::chop_cubic_at(cubic, t);
                dxy = chopped[3] - chopped[2];
                if dxy.is_zero() {
                    dxy = chopped[3] - chopped[1];
                    c_pts = [chopped[0], chopped[1], chopped[2], chopped[3]];
                }
            }
            if dxy.is_zero() {
                dxy = c_pts[3] - c_pts[0];
            }
        }
        let (on, tan) = self.set_ray_pts(t_pt, dxy);
        (t_pt, on, tan)
    }

    fn cubic_quad_ends(&self, cubic: &[Pt; 4], q: &mut QuadConstruct) {
        if !q.start_set {
            let (_, on, tan) = self.cubic_perp_ray(cubic, q.start_t);
            q.quad[0] = on;
            q.tangent_start = tan;
            q.start_set = true;
        }
        if !q.end_set {
            let (_, on, tan) = self.cubic_perp_ray(cubic, q.end_t);
            q.quad[2] = on;
            q.tangent_end = tan;
            q.end_set = true;
        }
    }

    fn quad_perp_ray(&self, quad: &[Pt; 3], t: f32) -> (Pt, Pt, Pt) {
        let t_pt = geometry::eval_quad(quad, t);
        let mut dxy = geometry::eval_quad_tangent(quad, t);
        if dxy.is_zero() {
            dxy = quad[2] - quad[0];
        }
        let (on, tan) = self.set_ray_pts(t_pt, dxy);
        (t_pt, on, tan)
    }

    fn intersect_ray(&self, q: &mut QuadConstruct, ctrl_pt: bool) -> ResultType {
        let start = q.quad[0];
        let end = q.quad[2];
        let a_len = q.tangent_start;
        let b_len = q.tangent_end;
        let denom = a_len.cross(b_len);
        if denom == 0.0 || !denom.is_finite() {
            q.opposite_tangents = a_len.dot(b_len) < 0.0;
            return ResultType::Degenerate;
        }
        q.opposite_tangents = false;
        let ab0 = start - end;
        let mut numer_a = b_len.cross(ab0);
        let numer_b = a_len.cross(ab0);
        if (numer_a >= 0.0) == (numer_b >= 0.0) {
            let dist1 = pt_to_tangent_line(start, end, q.tangent_end);
            let dist2 = pt_to_tangent_line(end, start, q.tangent_start);
            if dist1.max(dist2) <= self.inv_res_scale_squared {
                return ResultType::Degenerate;
            }
            return ResultType::Split;
        }
        numer_a /= denom;
        let valid = numer_a > numer_a - 1.0;
        if valid {
            if ctrl_pt {
                q.quad[1] = start + q.tangent_start * numer_a;
            }
            return ResultType::Quad;
        }
        q.opposite_tangents = a_len.dot(b_len) < 0.0;
        ResultType::Degenerate
    }

    fn tangents_meet(&self, cubic: &[Pt; 4], q: &mut QuadConstruct) -> ResultType {
        self.cubic_quad_ends(cubic, q);
        self.intersect_ray(q, false)
    }

    fn pt_in_quad_bounds(&self, quad: &[Pt; 3], pt: Pt) -> bool {
        let x_min = quad[0].x.min(quad[1].x).min(quad[2].x);
        if pt.x + self.inv_res_scale < x_min {
            return false;
        }
        let x_max = quad[0].x.max(quad[1].x).max(quad[2].x);
        if pt.x - self.inv_res_scale > x_max {
            return false;
        }
        let y_min = quad[0].y.min(quad[1].y).min(quad[2].y);
        if pt.y + self.inv_res_scale < y_min {
            return false;
        }
        let y_max = quad[0].y.max(quad[1].y).max(quad[2].y);
        if pt.y - self.inv_res_scale > y_max {
            return false;
        }
        true
    }

    fn stroke_close_enough(&self, stroke: &[Pt; 3], ray: [Pt; 2], q: &QuadConstruct) -> ResultType {
        let stroke_mid = geometry::eval_quad(stroke, 0.5);
        if points_within_dist(ray[0], stroke_mid, self.inv_res_scale) {
            if sharp_angle(&q.quad) {
                return ResultType::Split;
            }
            return ResultType::Quad;
        }
        if !self.pt_in_quad_bounds(stroke, ray[0]) {
            return ResultType::Split;
        }
        let (roots, count) = intersect_quad_ray(ray, stroke);
        if count != 1 {
            return ResultType::Split;
        }
        let quad_pt = geometry::eval_quad(stroke, roots[0]);
        let error = self.inv_res_scale * (1.0 - (roots[0] - 0.5).abs() * 2.0);
        if points_within_dist(ray[0], quad_pt, error) {
            if sharp_angle(&q.quad) {
                return ResultType::Split;
            }
            return ResultType::Quad;
        }
        ResultType::Split
    }

    fn compare_quad_cubic(&self, cubic: &[Pt; 4], q: &mut QuadConstruct) -> ResultType {
        self.cubic_quad_ends(cubic, q);
        let r = self.intersect_ray(q, true);
        if r != ResultType::Quad {
            return r;
        }
        let (on_curve, ray0, _) = self.cubic_perp_ray(cubic, q.mid_t);
        self.stroke_close_enough(&q.quad.clone(), [ray0, on_curve], q)
    }

    fn compare_quad_conic(&self, c: &Conic, q: &mut QuadConstruct) -> ResultType {
        self.conic_quad_ends(c, q);
        let r = self.intersect_ray(q, true);
        if r != ResultType::Quad {
            return r;
        }
        let (on_curve, ray0, _) = self.conic_perp_ray(c, q.mid_t);
        self.stroke_close_enough(&q.quad.clone(), [ray0, on_curve], q)
    }

    fn compare_quad_quad(&self, quad: &[Pt; 3], q: &mut QuadConstruct) -> ResultType {
        if !q.start_set {
            let (_, on, tan) = self.quad_perp_ray(quad, q.start_t);
            q.quad[0] = on;
            q.tangent_start = tan;
            q.start_set = true;
        }
        if !q.end_set {
            let (_, on, tan) = self.quad_perp_ray(quad, q.end_t);
            q.quad[2] = on;
            q.tangent_end = tan;
            q.end_set = true;
        }
        let r = self.intersect_ray(q, true);
        if r != ResultType::Quad {
            return r;
        }
        let (on_curve, ray0, _) = self.quad_perp_ray(quad, q.mid_t);
        self.stroke_close_enough(&q.quad.clone(), [ray0, on_curve], q)
    }

    fn add_degenerate_line(&mut self, q: &QuadConstruct) {
        let p = q.quad[2];
        self.sink().line_to(p);
    }

    fn cubic_mid_on_line(&self, cubic: &[Pt; 4], q: &QuadConstruct) -> bool {
        let (_, mid, _) = self.cubic_perp_ray(cubic, q.mid_t);
        pt_to_line(mid, q.quad[0], q.quad[2]) < self.inv_res_scale_squared
    }

    fn cubic_stroke(&mut self, cubic: &[Pt; 4], q: &mut QuadConstruct) -> bool {
        if !self.found_tangents {
            let r = self.tangents_meet(cubic, q);
            if r != ResultType::Quad {
                if (r == ResultType::Degenerate || points_within_dist(q.quad[0], q.quad[2], self.inv_res_scale)) && self.cubic_mid_on_line(cubic, q) {
                    self.add_degenerate_line(q);
                    return true;
                }
            } else {
                self.found_tangents = true;
            }
        }
        if self.found_tangents {
            let r = self.compare_quad_cubic(cubic, q);
            if r == ResultType::Quad {
                let (c, e) = (q.quad[1], q.quad[2]);
                self.sink().quad_to(c, e);
                return true;
            }
            if r == ResultType::Degenerate && !q.opposite_tangents {
                self.add_degenerate_line(q);
                return true;
            }
        }
        if !q.quad[2].is_finite() {
            return false;
        }
        self.recursion_depth += 1;
        if self.recursion_depth > RECURSIVE_LIMITS[self.found_tangents as usize + TANGENT_LIMIT] {
            self.add_degenerate_line(q);
            self.recursion_depth -= 1;
            return true;
        }
        let mut half = QuadConstruct::default();
        if !half.init_with_start(q) {
            self.add_degenerate_line(q);
            self.recursion_depth -= 1;
            return true;
        }
        if !self.cubic_stroke(cubic, &mut half) {
            return false;
        }
        if !half.init_with_end(q) {
            self.add_degenerate_line(q);
            self.recursion_depth -= 1;
            return true;
        }
        if !self.cubic_stroke(cubic, &mut half) {
            return false;
        }
        self.recursion_depth -= 1;
        true
    }

    fn conic_stroke(&mut self, c: &Conic, q: &mut QuadConstruct) -> bool {
        let r = self.compare_quad_conic(c, q);
        if r == ResultType::Quad {
            let (cp, e) = (q.quad[1], q.quad[2]);
            self.sink().quad_to(cp, e);
            return true;
        }
        if r == ResultType::Degenerate {
            self.add_degenerate_line(q);
            return true;
        }
        if !q.quad[2].is_finite() {
            return false;
        }
        self.recursion_depth += 1;
        if self.recursion_depth > RECURSIVE_LIMITS[CONIC_LIMIT] {
            self.add_degenerate_line(q);
            self.recursion_depth -= 1;
            return true;
        }
        let mut half = QuadConstruct::default();
        if !half.init_with_start(q) {
            self.add_degenerate_line(q);
            self.recursion_depth -= 1;
            return true;
        }
        if !self.conic_stroke(c, &mut half) {
            return false;
        }
        if !half.init_with_end(q) {
            self.add_degenerate_line(q);
            self.recursion_depth -= 1;
            return true;
        }
        if !self.conic_stroke(c, &mut half) {
            return false;
        }
        self.recursion_depth -= 1;
        true
    }

    fn quad_stroke(&mut self, quad: &[Pt; 3], q: &mut QuadConstruct) -> bool {
        let r = self.compare_quad_quad(quad, q);
        if r == ResultType::Quad {
            let (c, e) = (q.quad[1], q.quad[2]);
            self.sink().quad_to(c, e);
            return true;
        }
        if r == ResultType::Degenerate {
            self.add_degenerate_line(q);
            return true;
        }
        if !q.quad[2].is_finite() {
            return false;
        }
        self.recursion_depth += 1;
        if self.recursion_depth > RECURSIVE_LIMITS[QUAD_LIMIT] {
            self.add_degenerate_line(q);
            self.recursion_depth -= 1;
            return true;
        }
        let mut half = QuadConstruct::default();
        if !half.init_with_start(q) {
            self.add_degenerate_line(q);
            self.recursion_depth -= 1;
            return true;
        }
        if !self.quad_stroke(quad, &mut half) {
            return false;
        }
        if !half.init_with_end(q) {
            self.add_degenerate_line(q);
            self.recursion_depth -= 1;
            return true;
        }
        if !self.quad_stroke(quad, &mut half) {
            return false;
        }
        self.recursion_depth -= 1;
        true
    }

    fn with_round_join(&mut self, f: impl FnOnce(&mut Self)) {
        let saved = self.join;
        self.join = Join::Round;
        f(self);
        self.join = saved;
    }

    pub(super) fn quad_to(&mut self, p1: Pt, p2: Pt) {
        let quad = [self.prev_pt, p1, p2];
        let (reduction, red_pt) = check_quad_linear(&quad);
        match reduction {
            Reduction::Point | Reduction::Line => return self.line_to(p2, None),
            Reduction::Degenerate => {
                self.line_to(red_pt, None);
                self.with_round_join(|s| s.line_to(p2, None));
                return;
            }
            _ => {}
        }
        let Some((normal_ab, unit_ab)) = self.pre_join_to(p1, false) else {
            return self.line_to(p2, None);
        };
        let mut q = QuadConstruct::default();
        self.init_quad(StrokeType::Outer, &mut q, 0.0, 1.0);
        self.quad_stroke(&quad, &mut q);
        self.init_quad(StrokeType::Inner, &mut q, 0.0, 1.0);
        self.quad_stroke(&quad, &mut q);
        let (normal_bc, unit_bc) = set_normal_unit_normal(quad[1], quad[2], self.res_scale, self.radius).unwrap_or((normal_ab, unit_ab));
        self.post_join_to(p2, normal_bc, unit_bc);
    }

    pub(super) fn conic_to(&mut self, p1: Pt, p2: Pt, w: f32) {
        let conic = Conic::new([self.prev_pt, p1, p2], w);
        let (reduction, red_pt) = check_conic_linear(&conic);
        match reduction {
            Reduction::Point | Reduction::Line => return self.line_to(p2, None),
            Reduction::Degenerate => {
                self.line_to(red_pt, None);
                self.with_round_join(|s| s.line_to(p2, None));
                return;
            }
            _ => {}
        }
        let Some((normal_ab, unit_ab)) = self.pre_join_to(p1, false) else {
            return self.line_to(p2, None);
        };
        let mut q = QuadConstruct::default();
        self.init_quad(StrokeType::Outer, &mut q, 0.0, 1.0);
        self.conic_stroke(&conic, &mut q);
        self.init_quad(StrokeType::Inner, &mut q, 0.0, 1.0);
        self.conic_stroke(&conic, &mut q);
        let (normal_bc, unit_bc) = set_normal_unit_normal(conic.pts[1], conic.pts[2], self.res_scale, self.radius).unwrap_or((normal_ab, unit_ab));
        self.post_join_to(p2, normal_bc, unit_bc);
    }

    pub(super) fn cubic_to(&mut self, p1: Pt, p2: Pt, p3: Pt) {
        let cubic = [self.prev_pt, p1, p2, p3];
        let (reduction, red, tangent_pt) = check_cubic_linear(&cubic);
        match reduction {
            Reduction::Point | Reduction::Line => return self.line_to(p3, None),
            Reduction::Degenerate | Reduction::Degenerate2 | Reduction::Degenerate3 => {
                self.line_to(red[0], None);
                self.with_round_join(|s| {
                    if reduction >= Reduction::Degenerate2 {
                        s.line_to(red[1], None);
                    }
                    if reduction == Reduction::Degenerate3 {
                        s.line_to(red[2], None);
                    }
                    s.line_to(p3, None);
                });
                return;
            }
            Reduction::Quad => {}
        }
        let Some((normal_ab, unit_ab)) = self.pre_join_to(tangent_pt, false) else {
            return self.line_to(p3, None);
        };
        let ts = geometry::find_cubic_inflections(&cubic);
        let mut last_t = 0.0;
        for index in 0..=ts.len() {
            let next_t = if index < ts.len() { ts[index] } else { 1.0 };
            let mut q = QuadConstruct::default();
            self.init_quad(StrokeType::Outer, &mut q, last_t, next_t);
            self.cubic_stroke(&cubic, &mut q);
            self.init_quad(StrokeType::Inner, &mut q, last_t, next_t);
            self.cubic_stroke(&cubic, &mut q);
            last_t = next_t;
        }
        let cusp = geometry::find_cubic_cusp(&cubic);
        if cusp > 0.0 {
            let loc = geometry::eval_cubic(&cubic, cusp);
            let r = self.radius;
            self.cusper.add_oval((loc.x - r, loc.y - r, loc.x + r, loc.y + r), Dir::Cw, 1);
        }
        let (normal_cd, unit_cd) = cubic_end_normal(&cubic, normal_ab, unit_ab, self.radius);
        self.post_join_to(p3, normal_cd, unit_cd);
    }

    pub(super) fn has_only_move_to(&self) -> bool {
        self.segment_count == 0
    }

    pub(super) fn is_current_contour_empty(&self) -> bool {
        zero_length_since(&self.inner.pts, 0) && zero_length_since(&self.outer.pts, self.first_outer_pt_index)
    }
}
