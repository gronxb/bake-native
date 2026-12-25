//! CSS Backgrounds 3 §5.5. Reduce all corners by the same factor to fit every side.
fn scale_to_fit(x: [f32; 4], y: [f32; 4], w: f32, h: f32) -> f32 {
    let fit = |len: f32, sum: f32| if sum > len { len / sum } else { 1.0 };
    fit(w, x[0] + x[1])
        .min(fit(w, x[2] + x[3]))
        .min(fit(h, y[0] + y[3]))
        .min(fit(h, y[1] + y[2]))
}

pub fn clamp_css_radii(r: [f32; 4], w: f32, h: f32) -> [f32; 4] {
    // Most boxes have square corners, and no size changes a zero radius.
    if r.map(f32::to_bits) == [0; 4] {
        return [0.; 4];
    }
    clamp_css_radii_xy(r.map(|v| [v; 2]), w, h).map(|pair| pair[0])
}

/// Spread rings leave sharp corners sharp.
pub fn spread_radii(radii: [f32; 4], [t, r, b, l]: [f32; 4]) -> [f32; 4] {
    let spread = [l.max(t), r.max(t), r.max(b), l.max(b)];
    std::array::from_fn(|i| if radii[i] > 0. { radii[i] + spread[i] } else { 0. })
}

/// A circular clip must fit inside both adjacent borders.
pub fn inset_radii(radii: [f32; 4], insets: [f32; 4]) -> [f32; 4] {
    let [t, r, b, l] = insets.map(|v| v.max(0.));
    let widths = [l.max(t), r.max(t), r.max(b), l.max(b)];
    std::array::from_fn(|i| (radii[i] - widths[i]).max(0.))
}

/// Elliptical corner radii (tl, tr, br, bl, each [horizontal, vertical]) scaled down together
/// until adjacent radii fit each side (CSS Backgrounds 3 §5.5).
pub fn clamp_css_radii_xy(r: [[f32; 2]; 4], w: f32, h: f32) -> [[f32; 2]; 4] {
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
        assert_eq!(clamp_css_radii([150., 50., 0., 0.], 100., 100.), [75., 25., 0., 0.]);
        // Sum on width = 120 > 60 -> factor 0.5
        let clamped = clamp_css_radii([80.0, 40.0, 40.0, 80.0], 60.0, 100.0);
        assert_eq!(clamped, [40.0, 20.0, 20.0, 40.0]);
    }

    #[test]
    fn spread_only_expands_rounded_corners() {
        assert_eq!(spread_radii([9., 8., 0., 7.], [1., 4., 2., 0.]), [10., 12., 0., 9.]);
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

    #[test]
    fn square_corners_skip_the_clamp_without_changing_a_bit() {
        let full = |r: [f32; 4], w, h| clamp_css_radii_xy(r.map(|v| [v; 2]), w, h).map(|pair| pair[0]);
        let radii = [0., -0., 1., -1., 7.5, f32::MIN_POSITIVE, 1e-45, f32::MAX, f32::INFINITY, f32::NEG_INFINITY, f32::NAN, -f32::NAN];
        let sizes = [0., -0., 1., -1., 20., 1e-45, f32::MAX, f32::INFINITY, f32::NEG_INFINITY, f32::NAN];
        for w in sizes {
            for h in sizes {
                for i in 0..radii.len().pow(4) {
                    let r = std::array::from_fn(|k| radii[i / radii.len().pow(k as u32) % radii.len()]);
                    assert_eq!(clamp_css_radii(r, w, h).map(f32::to_bits), full(r, w, h).map(f32::to_bits), "{r:?} in {w}x{h}");
                }
            }
        }
    }
}
