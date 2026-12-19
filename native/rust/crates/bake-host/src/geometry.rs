//! FFI-safe geometry, 2D affine transforms, and scroll-driven sticky constraints.

/// 2D extent in logical pixels.
#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Size {
    pub width: f32,
    pub height: f32,
}

impl Size {
    pub const ZERO: Self = Self {
        width: 0.0,
        height: 0.0,
    };

    #[inline]
    pub const fn new(width: f32, height: f32) -> Self {
        Self { width, height }
    }
}

/// Axis-aligned rectangle in logical pixels.
#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Frame {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

impl Frame {
    pub const ZERO: Self = Self {
        x: 0.0,
        y: 0.0,
        w: 0.0,
        h: 0.0,
    };

    #[inline]
    pub const fn new(x: f32, y: f32, w: f32, h: f32) -> Self {
        Self { x, y, w, h }
    }
}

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
    #[inline]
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

    #[inline]
    pub fn is_identity(&self) -> bool {
        (self.a - 1.0).abs() <= f32::EPSILON
            && self.b.abs() <= f32::EPSILON
            && self.c.abs() <= f32::EPSILON
            && (self.d - 1.0).abs() <= f32::EPSILON
            && self.tx.abs() <= f32::EPSILON
            && self.ty.abs() <= f32::EPSILON
    }

    #[inline]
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

    #[inline]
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
        if dot_from.abs() <= 1e-4 && dot_to.abs() <= 1e-4 && det_from > 1e-6 && det_to > 1e-6 {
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

/// Sticky and fixed positioning constraint for zero-relayout scroll offsets.
#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct StickyConstraint {
    /// Bitmask of active sticky edges: 1=top, 2=right, 4=bottom, 8=left, 16=fixed.
    pub edge_mask: u32,
    pub inset_top: f32,
    pub inset_right: f32,
    pub inset_bottom: f32,
    pub inset_left: f32,
    /// Normal-flow box in scroll-container coordinates.
    pub flow_x: f32,
    pub flow_y: f32,
    pub flow_w: f32,
    pub flow_h: f32,
    /// Containing block limit box in scroll-container coordinates.
    pub limit_x: f32,
    pub limit_y: f32,
    pub limit_w: f32,
    pub limit_h: f32,
}

impl StickyConstraint {
    /// Compute the scroll-driven visual translation `(dx, dy)` for a scrollport offset
    /// `(scroll_x, scroll_y)` and viewport size `(vp_w, vp_h)`.
    /// Invalid inputs or a translation that overflows disable the offset.
    pub fn offset_for_scroll(
        &self,
        scroll_x: f32,
        scroll_y: f32,
        vp_w: f32,
        vp_h: f32,
    ) -> (f32, f32) {
        if ![
            scroll_x,
            scroll_y,
            vp_w,
            vp_h,
            self.flow_x,
            self.flow_y,
            self.flow_w,
            self.flow_h,
            self.limit_x,
            self.limit_y,
            self.limit_w,
            self.limit_h,
            self.inset_top,
            self.inset_right,
            self.inset_bottom,
            self.inset_left,
        ]
        .into_iter()
        .all(f32::is_finite)
        {
            return (0.0, 0.0);
        }
        if (self.edge_mask & 16) != 0 {
            return (scroll_x, scroll_y);
        }
        let mut dx = 0.0f32;
        let mut dy = 0.0f32;

        if (self.edge_mask & 1) != 0 {
            let desired_y = scroll_y + self.inset_top;
            let max_y = (self.limit_y + self.limit_h - self.flow_h).max(self.flow_y);
            let clamped = desired_y.clamp(self.flow_y, max_y);
            dy = clamped - self.flow_y;
        } else if (self.edge_mask & 4) != 0 {
            let desired_y = scroll_y + vp_h - self.inset_bottom - self.flow_h;
            let min_y = self.limit_y.min(self.flow_y);
            let clamped = desired_y.clamp(min_y, self.flow_y);
            dy = clamped - self.flow_y;
        }

        if (self.edge_mask & 8) != 0 {
            let desired_x = scroll_x + self.inset_left;
            let max_x = (self.limit_x + self.limit_w - self.flow_w).max(self.flow_x);
            let clamped = desired_x.clamp(self.flow_x, max_x);
            dx = clamped - self.flow_x;
        } else if (self.edge_mask & 2) != 0 {
            let desired_x = scroll_x + vp_w - self.inset_right - self.flow_w;
            let min_x = self.limit_x.min(self.flow_x);
            let clamped = desired_x.clamp(min_x, self.flow_x);
            dx = clamped - self.flow_x;
        }

        if dx.is_finite() && dy.is_finite() {
            (dx, dy)
        } else {
            (0.0, 0.0)
        }
    }
}
