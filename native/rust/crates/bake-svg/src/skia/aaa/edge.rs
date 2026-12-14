//! `SkAnalyticEdge`: line, quadratic, and cubic forward-differencing edges for analytic AA.

use super::super::Pt;
use super::fixed::{
    ACCURACY, Fixed, INV_SIZE, MAX_S32, ONE, fdot6_div, fdot6_round, fdot6_to_fixed, fixed_mul,
    fixed_to_fdot6, pin64, quick_div, quick_inverse, round_to_fixed, sat_add, snap_y, to_fdot6_x4,
};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) enum EdgeType {
    Line,
    Quad,
    Cubic,
}

pub(super) const NONE: usize = usize::MAX;

#[derive(Clone, Copy, Debug)]
pub(super) struct Edge {
    pub next: usize,
    pub prev: usize,
    pub x: Fixed,
    pub dx: Fixed,
    pub upper_x: Fixed,
    pub y: Fixed,
    pub upper_y: Fixed,
    pub lower_y: Fixed,
    pub dy: Fixed,
    pub edge_type: EdgeType,
    pub curve_count: i8,
    pub curve_shift: u8,
    pub winding: i8,
    // quadratic
    pub qx: Fixed,
    pub qy: Fixed,
    pub qdx: Fixed,
    pub qdy: Fixed,
    pub qddx: Fixed,
    pub qddy: Fixed,
    pub qlast_x: Fixed,
    pub qlast_y: Fixed,
    pub snapped_x: Fixed,
    pub snapped_y: Fixed,
    // cubic
    pub cx: Fixed,
    pub cy: Fixed,
    pub cdx: Fixed,
    pub cdy: Fixed,
    pub cddx: Fixed,
    pub cddy: Fixed,
    pub cdddx: Fixed,
    pub cdddy: Fixed,
    pub clast_x: Fixed,
    pub clast_y: Fixed,
    pub to_fixed_shift: u8,
}

impl Default for Edge {
    fn default() -> Self {
        Self {
            next: NONE,
            prev: NONE,
            x: 0,
            dx: 0,
            upper_x: 0,
            y: 0,
            upper_y: 0,
            lower_y: 0,
            dy: 0,
            edge_type: EdgeType::Line,
            curve_count: 0,
            curve_shift: 0,
            winding: 1,
            qx: 0,
            qy: 0,
            qdx: 0,
            qdy: 0,
            qddx: 0,
            qddy: 0,
            qlast_x: 0,
            qlast_y: 0,
            snapped_x: 0,
            snapped_y: 0,
            cx: 0,
            cy: 0,
            cdx: 0,
            cdy: 0,
            cddx: 0,
            cddy: 0,
            cdddx: 0,
            cdddy: 0,
            clast_x: 0,
            clast_y: 0,
            to_fixed_shift: 0,
        }
    }
}

fn cheap_distance(dx: i32, dy: i32) -> i32 {
    let dx = dx.wrapping_abs();
    let dy = dy.wrapping_abs();
    if dx > dy { dx + (dy >> 1) } else { dy + (dx >> 1) }
}

fn diff_to_shift(dx: i32, dy: i32, shift_aa: i32) -> i32 {
    let mut dist = cheap_distance(dx, dy);
    dist = (dist + (1 << (2 + shift_aa))) >> (3 + shift_aa);
    (32 - (dist as u32).leading_zeros() as i32) >> 1
}

fn cubic_delta_from_line(a: i32, b: i32, c: i32, d: i32) -> i32 {
    let one_third = (a.wrapping_mul(8).wrapping_sub(b.wrapping_mul(15)).wrapping_add(6i32.wrapping_mul(c)).wrapping_add(d)).wrapping_mul(19) >> 9;
    let two_third = (a.wrapping_add(6i32.wrapping_mul(b)).wrapping_sub(c.wrapping_mul(15)).wrapping_add(d.wrapping_mul(8))).wrapping_mul(19) >> 9;
    one_third.wrapping_abs().max(two_third.wrapping_abs())
}

const MAX_COEFF_SHIFT: i32 = 6;

impl Edge {
    pub(super) fn go_y(&mut self, y: Fixed) {
        if y == self.y.wrapping_add(ONE) {
            self.x = sat_add(self.x, self.dx);
            self.y = y;
        } else if y != self.y {
            self.x = pin64(self.upper_x as i64 + ((self.dx as i64 * (y as i64 - self.upper_y as i64)) >> 16));
            self.y = y;
        }
    }

    pub(super) fn go_y_shift(&mut self, y: Fixed, y_shift: i32) {
        self.y = y;
        self.x = sat_add(self.x, self.dx >> y_shift);
    }

    pub(super) fn set_line(&mut self, p0: Pt, p1: Pt) -> bool {
        let mut x0 = fdot6_to_fixed(to_fdot6_x4(p0.x)) >> ACCURACY;
        let mut y0 = snap_y(fdot6_to_fixed(to_fdot6_x4(p0.y)) >> ACCURACY);
        let mut x1 = fdot6_to_fixed(to_fdot6_x4(p1.x)) >> ACCURACY;
        let mut y1 = snap_y(fdot6_to_fixed(to_fdot6_x4(p1.y)) >> ACCURACY);
        let mut winding = 1;
        if y0 > y1 {
            core::mem::swap(&mut x0, &mut x1);
            core::mem::swap(&mut y0, &mut y1);
            winding = -1;
        }
        let dy = fixed_to_fdot6(y1.wrapping_sub(y0));
        if dy == 0 {
            return false;
        }
        let dx = fixed_to_fdot6(x1.wrapping_sub(x0));
        let slope = quick_div(dx, dy);
        let abs_slope = slope.wrapping_abs();
        self.x = x0;
        self.dx = slope;
        self.upper_x = x0;
        self.y = y0;
        self.upper_y = y0;
        self.lower_y = y1;
        self.dy = if dx == 0 || slope == 0 {
            MAX_S32
        } else if abs_slope < INV_SIZE {
            quick_inverse(abs_slope)
        } else {
            quick_div(dy, dx).wrapping_abs()
        };
        self.edge_type = EdgeType::Line;
        self.curve_count = 0;
        self.winding = winding;
        self.curve_shift = 0;
        true
    }

    fn update_line(&mut self, mut x0: Fixed, mut y0: Fixed, mut x1: Fixed, mut y1: Fixed, slope: Fixed) -> bool {
        if y0 > y1 {
            core::mem::swap(&mut x0, &mut x1);
            core::mem::swap(&mut y0, &mut y1);
            self.winding = -self.winding;
        }
        let dx = fixed_to_fdot6(x1.wrapping_sub(x0));
        let dy = fixed_to_fdot6(y1.wrapping_sub(y0));
        if dy == 0 {
            return false;
        }
        let abs_slope = fixed_to_fdot6(slope).wrapping_abs();
        self.x = x0;
        self.dx = slope;
        self.upper_x = x0;
        self.y = y0;
        self.upper_y = y0;
        self.lower_y = y1;
        self.dy = if dx == 0 || slope == 0 {
            MAX_S32
        } else if abs_slope < INV_SIZE {
            quick_inverse(abs_slope)
        } else {
            quick_div(dy, dx).wrapping_abs()
        };
        true
    }

    pub(super) fn update(&mut self) -> bool {
        if self.curve_count < 0 {
            self.update_cubic()
        } else if self.curve_count > 0 {
            self.update_quadratic()
        } else {
            false
        }
    }

    pub(super) fn set_quadratic(&mut self, pts: &[Pt; 3]) -> bool {
        let shift = ACCURACY;
        let scale = (1 << (shift + 6)) as f32;
        let mut x0 = (pts[0].x * scale) as i32;
        let mut y0 = (pts[0].y * scale) as i32;
        let x1 = (pts[1].x * scale) as i32;
        let y1 = (pts[1].y * scale) as i32;
        let mut x2 = (pts[2].x * scale) as i32;
        let mut y2 = (pts[2].y * scale) as i32;
        let mut winding = 1;
        if y0 > y2 {
            core::mem::swap(&mut x0, &mut x2);
            core::mem::swap(&mut y0, &mut y2);
            winding = -1;
        }
        let top = fdot6_round(y0);
        let bot = fdot6_round(y2);
        if top == bot {
            return false;
        }
        let mut shift = {
            let dx = (x1.wrapping_shl(1).wrapping_sub(x0).wrapping_sub(x2)) >> 2;
            let dy = (y1.wrapping_shl(1).wrapping_sub(y0).wrapping_sub(y2)) >> 2;
            diff_to_shift(dx, dy, shift)
        };
        if shift == 0 {
            shift = 1;
        } else if shift > MAX_COEFF_SHIFT {
            shift = MAX_COEFF_SHIFT;
        }
        self.winding = winding;
        self.edge_type = EdgeType::Quad;
        self.curve_count = (1i32 << shift) as i8;
        self.curve_shift = (shift - 1) as u8;
        let div2 = |v: i32| (v as u32).wrapping_shl(16 - 6 - 1) as i32;
        let mut a = div2(x0.wrapping_sub(x1).wrapping_sub(x1).wrapping_add(x2));
        let mut b = fdot6_to_fixed(x1.wrapping_sub(x0));
        self.qx = fdot6_to_fixed(x0);
        self.qdx = b.wrapping_add(a >> shift);
        self.qddx = a >> (shift - 1);
        a = div2(y0.wrapping_sub(y1).wrapping_sub(y1).wrapping_add(y2));
        b = fdot6_to_fixed(y1.wrapping_sub(y0));
        self.qy = fdot6_to_fixed(y0);
        self.qdy = b.wrapping_add(a >> shift);
        self.qddy = a >> (shift - 1);
        self.qlast_x = fdot6_to_fixed(x2);
        self.qlast_y = fdot6_to_fixed(y2);
        // setQuadratic
        self.qx >>= ACCURACY;
        self.qy >>= ACCURACY;
        self.qdx >>= ACCURACY;
        self.qdy >>= ACCURACY;
        self.qddx >>= ACCURACY;
        self.qddy >>= ACCURACY;
        self.qlast_x >>= ACCURACY;
        self.qlast_y >>= ACCURACY;
        self.qy = snap_y(self.qy);
        self.qlast_y = snap_y(self.qlast_y);
        self.snapped_x = self.qx;
        self.snapped_y = self.qy;
        self.update_quadratic()
    }

    pub(super) fn update_quadratic(&mut self) -> bool {
        let mut success = false;
        let mut count = self.curve_count as i32;
        let mut oldx = self.qx;
        let mut oldy = self.qy;
        let mut dx = self.qdx;
        let mut dy = self.qdy;
        let (mut newx, mut newy, mut new_sx, mut new_sy);
        let shift = self.curve_shift as i32;
        loop {
            let slope;
            count -= 1;
            if count > 0 {
                newx = oldx.wrapping_add(dx >> shift);
                newy = oldy.wrapping_add(dy >> shift);
                if (dy >> shift).wrapping_abs() >= ONE * 2 && ((dy.wrapping_abs() as i64) << 6) > dx.wrapping_abs() as i64 {
                    let diff_y = fixed_to_fdot6(newy.wrapping_sub(self.snapped_y));
                    slope = if diff_y != 0 { quick_div(fixed_to_fdot6(newx.wrapping_sub(self.snapped_x)), diff_y) } else { MAX_S32 };
                    new_sy = self.qlast_y.min(round_to_fixed(newy));
                    new_sx = newx.wrapping_sub(fixed_mul(slope, newy.wrapping_sub(new_sy)));
                } else {
                    new_sy = self.qlast_y.min(snap_y(newy));
                    new_sx = newx;
                    let diff_y = fixed_to_fdot6(new_sy.wrapping_sub(self.snapped_y));
                    slope = if diff_y != 0 { quick_div(fixed_to_fdot6(newx.wrapping_sub(self.snapped_x)), diff_y) } else { MAX_S32 };
                }
                dx = dx.wrapping_add(self.qddx);
                dy = dy.wrapping_add(self.qddy);
            } else {
                newx = self.qlast_x;
                newy = self.qlast_y;
                new_sy = newy;
                new_sx = newx;
                let diff_y = fixed_to_fdot6(newy.wrapping_sub(self.snapped_y));
                slope = if diff_y != 0 { quick_div(fixed_to_fdot6(newx.wrapping_sub(self.snapped_x)), diff_y) } else { MAX_S32 };
            }
            if slope < MAX_S32 {
                success = self.update_line(self.snapped_x, self.snapped_y, new_sx, new_sy, slope);
            }
            oldx = newx;
            oldy = newy;
            // The C++ loop writes fSnapped* after; keep them per iteration as it does.
            if !(count > 0 && !success) {
                break;
            }
            // Skia only updates fSnappedX/Y after the loop, so the next iteration compares
            // against the same snapped start.
        }
        self.qx = newx;
        self.qy = newy;
        self.qdx = dx;
        self.qdy = dy;
        self.snapped_x = new_sx;
        self.snapped_y = new_sy;
        self.curve_count = count as i8;
        success
    }

    pub(super) fn keep_continuous_quad(&mut self) {
        self.snapped_x = self.x;
        self.snapped_y = self.y;
    }

    pub(super) fn set_cubic(&mut self, pts: &[Pt; 4]) -> bool {
        let shift_in = ACCURACY;
        let scale = (1 << (shift_in + 6)) as f32;
        let mut x0 = (pts[0].x * scale) as i32;
        let mut y0 = (pts[0].y * scale) as i32;
        let mut x1 = (pts[1].x * scale) as i32;
        let mut y1 = (pts[1].y * scale) as i32;
        let mut x2 = (pts[2].x * scale) as i32;
        let mut y2 = (pts[2].y * scale) as i32;
        let mut x3 = (pts[3].x * scale) as i32;
        let mut y3 = (pts[3].y * scale) as i32;
        let mut winding = 1;
        if y0 > y3 {
            core::mem::swap(&mut x0, &mut x3);
            core::mem::swap(&mut x1, &mut x2);
            core::mem::swap(&mut y0, &mut y3);
            core::mem::swap(&mut y1, &mut y2);
            winding = -1;
        }
        let top = fdot6_round(y0);
        let bot = fdot6_round(y3);
        if top == bot {
            return false;
        }
        let mut shift = {
            let dx = cubic_delta_from_line(x0, x1, x2, x3);
            let dy = cubic_delta_from_line(y0, y1, y2, y3);
            diff_to_shift(dx, dy, 2) + 1
        };
        if shift > MAX_COEFF_SHIFT {
            shift = MAX_COEFF_SHIFT;
        }
        let mut up_shift = 6;
        let mut down_shift = shift + up_shift - 10;
        if down_shift < 0 {
            down_shift = 0;
            up_shift = 10 - shift;
        }
        self.winding = winding;
        self.edge_type = EdgeType::Cubic;
        self.curve_count = ((-1i32) << shift) as i8;
        self.curve_shift = shift as u8;
        self.to_fixed_shift = down_shift as u8;
        let up = |v: i32| (v as u32).wrapping_shl(up_shift as u32) as i32;
        let coeffs = |p0: i32, p1: i32, p2: i32, p3: i32| {
            let b = up(3i32.wrapping_mul(p1.wrapping_sub(p0)));
            let c = up(3i32.wrapping_mul(p0.wrapping_sub(p1).wrapping_sub(p1).wrapping_add(p2)));
            let d = up(p3.wrapping_add(3i32.wrapping_mul(p1.wrapping_sub(p2))).wrapping_sub(p0));
            let cd = b.wrapping_add(c >> shift).wrapping_add(d >> (2 * shift));
            let cdd = (2i64 * c as i64 + ((3i64 * d as i64) >> (shift - 1))) as i32;
            let cddd = ((3i64 * d as i64) >> (shift - 1)) as i32;
            (fdot6_to_fixed(p0), cd, cdd, cddd)
        };
        let (cx, cdx, cddx, cdddx) = coeffs(x0, x1, x2, x3);
        let (cy, cdy, cddy, cdddy) = coeffs(y0, y1, y2, y3);
        self.cx = cx;
        self.cdx = cdx;
        self.cddx = cddx;
        self.cdddx = cdddx;
        self.cy = cy;
        self.cdy = cdy;
        self.cddy = cddy;
        self.cdddy = cdddy;
        self.clast_x = fdot6_to_fixed(x3);
        self.clast_y = fdot6_to_fixed(y3);
        // setCubic
        self.cx >>= ACCURACY;
        self.cy >>= ACCURACY;
        self.cdx >>= ACCURACY;
        self.cdy >>= ACCURACY;
        self.cddx >>= ACCURACY;
        self.cddy >>= ACCURACY;
        self.cdddx >>= ACCURACY;
        self.cdddy >>= ACCURACY;
        self.clast_x >>= ACCURACY;
        self.clast_y >>= ACCURACY;
        self.cy = snap_y(self.cy);
        self.snapped_y = self.cy;
        self.clast_y = snap_y(self.clast_y);
        self.update_cubic()
    }

    pub(super) fn update_cubic(&mut self) -> bool {
        let mut success;
        let mut count = self.curve_count as i32;
        let mut oldx = self.cx;
        let mut oldy = self.cy;
        let (mut newx, mut newy);
        let ddshift = self.curve_shift as i32;
        let dshift = self.to_fixed_shift as i32;
        loop {
            count += 1;
            if count < 0 {
                newx = oldx.wrapping_add(self.cdx >> dshift);
                self.cdx = self.cdx.wrapping_add(self.cddx >> ddshift);
                self.cddx = self.cddx.wrapping_add(self.cdddx);
                newy = oldy.wrapping_add(self.cdy >> dshift);
                self.cdy = self.cdy.wrapping_add(self.cddy >> ddshift);
                self.cddy = self.cddy.wrapping_add(self.cdddy);
            } else {
                newx = self.clast_x;
                newy = self.clast_y;
            }
            if newy < oldy {
                newy = oldy;
            }
            let mut new_sy = snap_y(newy);
            if self.clast_y < new_sy {
                new_sy = self.clast_y;
                count = 0;
            }
            let slope = if fixed_to_fdot6(new_sy.wrapping_sub(self.snapped_y)) == 0 {
                MAX_S32
            } else {
                fdot6_div(fixed_to_fdot6(newx.wrapping_sub(oldx)), fixed_to_fdot6(new_sy.wrapping_sub(self.snapped_y)))
            };
            success = self.update_line(oldx, self.snapped_y, newx, new_sy, slope);
            oldx = newx;
            oldy = newy;
            self.snapped_y = new_sy;
            if !(count < 0 && !success) {
                break;
            }
        }
        self.cx = newx;
        self.cy = newy;
        self.curve_count = count as i8;
        success
    }

    pub(super) fn keep_continuous_cubic(&mut self) {
        self.cx = self.x;
        self.snapped_y = self.y;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn horizontal_line_is_dropped_and_downward_line_sets_winding() {
        let mut e = Edge::default();
        assert!(!e.set_line(Pt::new(0.0, 5.0), Pt::new(10.0, 5.0)));

        assert!(e.set_line(Pt::new(2.0, 1.0), Pt::new(6.0, 5.0)));
        assert_eq!(e.winding, 1);
        assert_eq!(e.dx, ONE);
        assert_eq!(e.upper_y, ONE);
        assert_eq!(e.lower_y, 5 * ONE);

        let mut up = Edge::default();
        assert!(up.set_line(Pt::new(6.0, 5.0), Pt::new(2.0, 1.0)));
        assert_eq!(up.winding, -1);
        assert_eq!(up.upper_y, ONE);
        assert_eq!(up.lower_y, 5 * ONE);
    }

    #[test]
    fn quad_and_cubic_edges_step_to_endpoint() {
        let mut q = Edge::default();
        assert!(q.set_quadratic(&[Pt::new(0.0, 0.0), Pt::new(8.0, 4.0), Pt::new(4.0, 12.0)]));
        while q.update() {}
        assert_eq!(q.lower_y, 12 * ONE);

        let mut c = Edge::default();
        assert!(c.set_cubic(&[Pt::new(0.0, 0.0), Pt::new(10.0, 3.0), Pt::new(2.0, 9.0), Pt::new(8.0, 14.0)]));
        while c.update() {}
        assert_eq!(c.lower_y, 14 * ONE);
    }
}
