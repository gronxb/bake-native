//! Pure 2D affine transform matrix `[a, b, c, d, tx, ty]` in logical pixels.

/// 2D affine transform matrix `[a, b, c, d, tx, ty]` in logical pixels.
#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Transform2D {
    pub a: f32,
    pub b: f32,
    pub c: f32,
    pub d: f32,
    pub tx: f32,
    pub ty: f32,
}

impl Default for Transform2D {
    fn default() -> Self {
        Self::IDENTITY
    }
}

impl Transform2D {
    pub const IDENTITY: Self = Self {
        a: 1.0,
        b: 0.0,
        c: 0.0,
        d: 1.0,
        tx: 0.0,
        ty: 0.0,
    };

    pub fn is_identity(&self) -> bool {
        (self.a - 1.0).abs() <= f32::EPSILON
            && self.b.abs() <= f32::EPSILON
            && self.c.abs() <= f32::EPSILON
            && (self.d - 1.0).abs() <= f32::EPSILON
            && self.tx.abs() <= f32::EPSILON
            && self.ty.abs() <= f32::EPSILON
    }

    pub fn multiply(lhs: Self, rhs: Self) -> Self {
        Self {
            a: lhs.a * rhs.a + lhs.c * rhs.b,
            b: lhs.b * rhs.a + lhs.d * rhs.b,
            c: lhs.a * rhs.c + lhs.c * rhs.d,
            d: lhs.b * rhs.c + lhs.d * rhs.d,
            tx: lhs.a * rhs.tx + lhs.c * rhs.ty + lhs.tx,
            ty: lhs.b * rhs.tx + lhs.d * rhs.ty + lhs.ty,
        }
    }

    pub fn lerp(from: Self, to: Self, t: f32) -> Self {
        Self {
            a: from.a + (to.a - from.a) * t,
            b: from.b + (to.b - from.b) * t,
            c: from.c + (to.c - from.c) * t,
            d: from.d + (to.d - from.d) * t,
            tx: from.tx + (to.tx - from.tx) * t,
            ty: from.ty + (to.ty - from.ty) * t,
        }
    }

    /// Interpolate two 2D affine matrices by decomposing orthogonal scale + rotation + translation
    /// so rotating elements preserve scale magnitude and take the shortest angular path.
    /// Falls back to element-wise [`Self::lerp`] when skew or reflections/degeneracy are present.
    pub fn interpolate_decomposed(from: Self, to: Self, t: f32) -> Self {
        let dot_from = from.a * from.c + from.b * from.d;
        let dot_to = to.a * to.c + to.b * to.d;
        let det_from = from.a * from.d - from.b * from.c;
        let det_to = to.a * to.d - to.b * to.c;
        if dot_from.abs() <= 1e-4
            && dot_to.abs() <= 1e-4
            && det_from > 1e-6
            && det_to > 1e-6
        {
            let tx = from.tx + (to.tx - from.tx) * t;
            let ty = from.ty + (to.ty - from.ty) * t;
            let sx_from = from.a.hypot(from.b);
            let sy_from = from.c.hypot(from.d);
            let sx_to = to.a.hypot(to.b);
            let sy_to = to.c.hypot(to.d);
            let rot_from = from.b.atan2(from.a);
            let rot_to = to.b.atan2(to.a);
            let mut drot = rot_to - rot_from;
            if drot > std::f32::consts::PI {
                drot -= std::f32::consts::TAU;
            } else if drot <= -std::f32::consts::PI {
                drot += std::f32::consts::TAU;
            }
            let sx = sx_from + (sx_to - sx_from) * t;
            let sy = sy_from + (sy_to - sy_from) * t;
            let rot = rot_from + drot * t;
            let (sin, cos) = rot.sin_cos();
            Self {
                a: cos * sx,
                b: sin * sx,
                c: -sin * sy,
                d: cos * sy,
                tx,
                ty,
            }
        } else {
            Self::lerp(from, to, t)
        }
    }

    pub fn compose(
        tx: f32,
        ty: f32,
        sx: f32,
        sy: f32,
        rotate_rad: f32,
        skew_x_rad: f32,
        skew_y_rad: f32,
    ) -> Self {
        let cos = rotate_rad.cos();
        let sin = rotate_rad.sin();
        let tan_x = skew_x_rad.tan();
        let tan_y = skew_y_rad.tan();
        // R * Skew * Scale
        let m00 = (cos - sin * tan_y) * sx;
        let m10 = (sin + cos * tan_y) * sx;
        let m01 = (cos * tan_x - sin) * sy;
        let m11 = (sin * tan_x + cos) * sy;
        Self {
            a: m00,
            b: m10,
            c: m01,
            d: m11,
            tx,
            ty,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn identity_multiply_and_compose_behave_consistently() {
        assert!(Transform2D::IDENTITY.is_identity());
        let tr = Transform2D::compose(10.0, 20.0, 2.0, 3.0, 0.0, 0.0, 0.0);
        assert!(!tr.is_identity());
        assert_eq!(Transform2D::multiply(Transform2D::IDENTITY, tr), tr);
        assert_eq!(Transform2D::multiply(tr, Transform2D::IDENTITY), tr);
        assert_eq!((tr.a, tr.d, tr.tx, tr.ty), (2.0, 3.0, 10.0, 20.0));
    }

    #[test]
    fn decomposed_interpolation_preserves_unit_scale_across_rotation() {
        let from = Transform2D::IDENTITY;
        let to = Transform2D::compose(0.0, 0.0, 1.0, 1.0, std::f32::consts::FRAC_PI_2, 0.0, 0.0);
        let mid = Transform2D::interpolate_decomposed(from, to, 0.5);
        assert!((mid.a.hypot(mid.b) - 1.0).abs() < 1e-4);
        assert!((mid.c.hypot(mid.d) - 1.0).abs() < 1e-4);
    }
}
