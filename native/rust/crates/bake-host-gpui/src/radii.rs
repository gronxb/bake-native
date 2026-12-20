//! CSS Backgrounds 3 §5.5. Reduce all corners by the same factor to fit every side.
fn scale_to_fit(x: [f32; 4], y: [f32; 4], w: f32, h: f32) -> f32 {
    let fit = |len: f32, sum: f32| if sum > len { len / sum } else { 1.0 };
    fit(w, x[0] + x[1])
        .min(fit(w, x[2] + x[3]))
        .min(fit(h, y[0] + y[3]))
        .min(fit(h, y[1] + y[2]))
}

pub(crate) fn clamp_css_radii(r: [f32; 4], w: f32, h: f32) -> [f32; 4] {
    if w <= 0.0 || h <= 0.0 {
        return [0.0; 4];
    }
    let cap = w.max(h);
    let out = r.map(|v| {
        if v.is_finite() {
            v.clamp(0.0, cap)
        } else {
            cap
        }
    });
    let scale = scale_to_fit(out, out, w, h);
    out.map(|v| v * scale)
}

/// A circular clip must fit inside both adjacent borders.
pub(crate) fn inset_radii(radii: [f32; 4], insets: [f32; 4]) -> [f32; 4] {
    let [t, r, b, l] = insets.map(|v| v.max(0.));
    let widths = [l.max(t), r.max(t), r.max(b), l.max(b)];
    std::array::from_fn(|i| (radii[i] - widths[i]).max(0.))
}

/// Elliptical corner radii (tl, tr, br, bl, each [horizontal, vertical]) scaled down together
/// until adjacent radii fit each side (CSS Backgrounds 3 §5.5).
pub(crate) fn clamp_css_radii_xy(r: [[f32; 2]; 4], w: f32, h: f32) -> [[f32; 2]; 4] {
    if w <= 0.0 || h <= 0.0 {
        return [[0.0; 2]; 4];
    }
    let r = r.map(|c| c.map(|v| if v.is_finite() { v.max(0.0) } else { w.max(h) }));
    let scale = scale_to_fit(r.map(|c| c[0]), r.map(|c| c[1]), w, h);
    r.map(|c| c.map(|v| v * scale))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clamp_css_radii_scales_proportionally_and_handles_zero_box() {
        assert_eq!(clamp_css_radii([10.0; 4], 0.0, 20.0), [0.0; 4]);
        // Sum on width = 120 > 60 -> factor 0.5
        let clamped = clamp_css_radii([80.0, 40.0, 40.0, 80.0], 60.0, 100.0);
        assert_eq!(clamped, [40.0, 20.0, 20.0, 40.0]);
    }

    #[test]
    fn circular_clip_uses_the_larger_adjacent_border() {
        assert_eq!(inset_radii([9., 8., 3., 7.], [1., 4., 2., -1.]), [8., 4., 0., 5.]);
    }

    #[test]
    fn elliptical_corners_share_the_tightest_vertical_scale() {
        let corners = [[120., 30.], [10., 20.], [10., 20.], [20., 50.]];
        assert_eq!(
            clamp_css_radii_xy(corners, 100., 40.),
            corners.map(|c| c.map(|r| r / 2.))
        );
        assert_eq!(clamp_css_radii_xy(corners, 100., 0.), [[0.; 2]; 4]);
        assert_eq!(
            clamp_css_radii([f32::INFINITY, -1., 0., 0.], 20., 40.),
            [20., 0., 0., 0.]
        );
    }
}
