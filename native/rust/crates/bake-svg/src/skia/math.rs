//! Skia `f32` point and affine matrix primitives (`SkPoint`, `SkMatrix`).

use core::ops::{Add, Mul, Neg, Sub};

pub(crate) const NEARLY_ZERO: f32 = 1.0 / 4096.0;
pub(crate) const ROOT2_OVER2: f32 = 0.707_106_781;

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub(crate) struct Pt {
    pub x: f32,
    pub y: f32,
}

impl Pt {
    pub const fn new(x: f32, y: f32) -> Self {
        Self { x, y }
    }
    pub fn dot(self, o: Pt) -> f32 {
        self.x * o.x + self.y * o.y
    }
    pub fn cross(self, o: Pt) -> f32 {
        self.x * o.y - self.y * o.x
    }
    pub fn is_zero(self) -> bool {
        self.x == 0.0 && self.y == 0.0
    }
    pub fn is_finite(self) -> bool {
        (self.x * 0.0 * self.y).is_finite()
    }
    pub fn length_sqd(self) -> f32 {
        self.dot(self)
    }
    /// `SkPointPriv::DistanceToSqd`.
    pub fn distance_sqd(self, o: Pt) -> f32 {
        let dx = self.x - o.x;
        let dy = self.y - o.y;
        dx * dx + dy * dy
    }
    /// `SkPoint::setLength(x, y, length)`: double math, then `float *= double`.
    pub fn with_length(x: f32, y: f32, length: f32) -> Option<Pt> {
        let (xx, yy) = (x as f64, y as f64);
        let dmag = (xx * xx + yy * yy).sqrt();
        let dscale = length as f64 / dmag;
        let nx = (x as f64 * dscale) as f32;
        let ny = (y as f64 * dscale) as f32;
        if !(nx * 0.0 * ny).is_finite() || (nx == 0.0 && ny == 0.0) {
            return None;
        }
        Some(Pt::new(nx, ny))
    }
    /// `SkPoint::setLength`: false (and zero) when it cannot.
    pub fn set_length(&mut self, length: f32) -> bool {
        match Pt::with_length(self.x, self.y, length) {
            Some(p) => {
                *self = p;
                true
            }
            None => {
                *self = Pt::default();
                false
            }
        }
    }
    pub fn scale(self, s: f32) -> Pt {
        Pt::new(self.x * s, self.y * s)
    }
    /// `SkPointPriv::RotateCCW`.
    pub fn rotate_ccw(self) -> Pt {
        Pt::new(self.y, -self.x)
    }
    /// `SkPointPriv::RotateCW`.
    pub fn rotate_cw(self) -> Pt {
        Pt::new(-self.y, self.x)
    }
    /// `SkPointPriv::CanNormalize`.
    pub fn can_normalize(dx: f32, dy: f32) -> bool {
        dx.is_finite() && dy.is_finite() && (dx != 0.0 || dy != 0.0)
    }
    /// `SkPointPriv::EqualsWithinTolerance`.
    pub fn equals_within(self, o: Pt, tol: f32) -> bool {
        (self.x - o.x).abs() <= tol && (self.y - o.y).abs() <= tol
    }
    pub fn equals_within_default(self, o: Pt) -> bool {
        !Pt::can_normalize(self.x - o.x, self.y - o.y)
    }
}

impl Add for Pt {
    type Output = Pt;
    fn add(self, o: Pt) -> Pt {
        Pt::new(self.x + o.x, self.y + o.y)
    }
}
impl Sub for Pt {
    type Output = Pt;
    fn sub(self, o: Pt) -> Pt {
        Pt::new(self.x - o.x, self.y - o.y)
    }
}
impl Neg for Pt {
    type Output = Pt;
    fn neg(self) -> Pt {
        Pt::new(-self.x, -self.y)
    }
}
impl Mul<f32> for Pt {
    type Output = Pt;
    fn mul(self, s: f32) -> Pt {
        Pt::new(self.x * s, self.y * s)
    }
}

/// An affine `SkMatrix` (no perspective).
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Matrix {
    pub sx: f32,
    pub kx: f32,
    pub tx: f32,
    pub ky: f32,
    pub sy: f32,
    pub ty: f32,
}

impl Matrix {
    pub const IDENTITY: Matrix = Matrix { sx: 1.0, kx: 0.0, tx: 0.0, ky: 0.0, sy: 1.0, ty: 0.0 };

    pub fn scale_translate(sx: f32, sy: f32, tx: f32, ty: f32) -> Matrix {
        Matrix { sx, kx: 0.0, tx, ky: 0.0, sy, ty }
    }
    /// `SkMatrix::setSinCos(sin, cos)`.
    pub fn sin_cos(sin: f32, cos: f32) -> Matrix {
        Matrix { sx: cos, kx: -sin, tx: 0.0, ky: sin, sy: cos, ty: 0.0 }
    }
    /// `SkMatrix::setRotate(degrees)`.
    pub fn rotate(degrees: f32) -> Matrix {
        let rad = degrees * (core::f32::consts::PI / 180.0);
        Matrix::sin_cos(sin_snap(rad), cos_snap(rad))
    }
    pub fn is_identity(&self) -> bool {
        *self == Matrix::IDENTITY
    }
    fn is_scale_translate(&self) -> bool {
        self.kx == 0.0 && self.ky == 0.0
    }
    /// `SkMatrix::setConcat(a, b)` (a after b).
    pub fn concat(a: &Matrix, b: &Matrix) -> Matrix {
        if a.is_identity() {
            return *b;
        }
        if b.is_identity() {
            return *a;
        }
        if a.is_scale_translate() && b.is_scale_translate() {
            return Matrix::scale_translate(a.sx * b.sx, a.sy * b.sy, a.sx * b.tx + a.tx, a.sy * b.ty + a.ty);
        }
        let mam = |a: f32, b: f32, c: f32, d: f32| (a as f64 * b as f64 + c as f64 * d as f64) as f32;
        Matrix {
            sx: mam(a.sx, b.sx, a.kx, b.ky),
            kx: mam(a.sx, b.kx, a.kx, b.sy),
            tx: mam(a.sx, b.tx, a.kx, b.ty) + a.tx,
            ky: mam(a.ky, b.sx, a.sy, b.ky),
            sy: mam(a.ky, b.kx, a.sy, b.sy),
            ty: mam(a.ky, b.tx, a.sy, b.ty) + a.ty,
        }
    }
    /// `preScale(sx, sy)` as Skia does it (blind multiplies).
    pub fn pre_scale(&mut self, sx: f32, sy: f32) {
        if sx == 1.0 && sy == 1.0 {
            return;
        }
        self.sx *= sx;
        self.ky *= sx;
        self.kx *= sy;
        self.sy *= sy;
    }
    /// `mapPoints`: `x * sx + y * kx + tx` (the affine form; equal to Skia's scale and translate
    /// forms for those matrices).
    pub fn map(&self, p: Pt) -> Pt {
        if self.is_scale_translate() {
            return Pt::new(p.x * self.sx + self.tx, p.y * self.sy + self.ty);
        }
        Pt::new(p.x * self.sx + p.y * self.kx + self.tx, p.x * self.ky + p.y * self.sy + self.ty)
    }
}

pub(super) fn sin_snap(rad: f32) -> f32 {
    let v = rad.sin();
    if v.abs() <= 1.0 / 65536.0 { 0.0 } else { v }
}

pub(super) fn cos_snap(rad: f32) -> f32 {
    let v = rad.cos();
    if v.abs() <= 1.0 / 65536.0 { 0.0 } else { v }
}

pub(crate) fn midpoint(a: f32, b: f32) -> f32 {
    (0.5 * (a as f64 + b as f64)) as f32
}

pub(super) fn round_f32(v: f32) -> f32 {
    // SkScalarRoundToScalar: floor(x + 0.5)
    (v + 0.5).floor()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pt_with_length_and_rotations() {
        assert_eq!(Pt::with_length(3.0, 4.0, 10.0), Some(Pt::new(6.0, 8.0)));
        assert_eq!(Pt::with_length(0.0, 0.0, 5.0), None);
        assert_eq!(Pt::with_length(f32::NAN, 1.0, 5.0), None);

        let mut p = Pt::new(0.0, 0.0);
        assert!(!p.set_length(1.0));
        assert_eq!(p, Pt::default());

        let v = Pt::new(2.0, 5.0);
        assert_eq!(v.rotate_cw(), Pt::new(-5.0, 2.0));
        assert_eq!(v.rotate_ccw(), Pt::new(5.0, -2.0));
        assert_eq!(v.dot(v.rotate_cw()), 0.0);
    }

    #[test]
    fn matrix_rotate_snaps_quarter_turns_and_concats() {
        let r90 = Matrix::rotate(90.0);
        assert_eq!(r90.sx, 0.0);
        assert_eq!(r90.sy, 0.0);
        assert_eq!(r90.map(Pt::new(1.0, 0.0)), Pt::new(0.0, 1.0));

        let st = Matrix::scale_translate(2.0, 3.0, 10.0, 20.0);
        let t = Matrix::scale_translate(1.0, 1.0, 5.0, -5.0);
        let c = Matrix::concat(&st, &t);
        assert_eq!(c.map(Pt::new(1.0, 2.0)), st.map(t.map(Pt::new(1.0, 2.0))));

        let c_rot = Matrix::concat(&r90, &st);
        let p = Pt::new(3.0, 4.0);
        assert_eq!(c_rot.map(p), r90.map(st.map(p)));
    }

    #[test]
    fn midpoint_avoids_f32_overflow() {
        assert_eq!(midpoint(f32::MAX, f32::MAX), f32::MAX);
        assert_eq!(midpoint(-10.0, 20.0), 5.0);
    }
}
