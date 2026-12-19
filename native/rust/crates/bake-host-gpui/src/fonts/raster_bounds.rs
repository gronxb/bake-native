//! Device-pixel bounds for an ink rectangle, padded for antialiasing.
pub(super) fn padded_bounds(
    min_x: f64,
    min_y: f64,
    max_x: f64,
    max_y: f64,
) -> Option<(f64, f64, f64, usize, usize)> {
    if !(min_x.is_finite() && min_y.is_finite() && max_x > min_x && max_y > min_y) {
        return None;
    }
    let left = (min_x.floor() - 1.0).floor();
    let bottom = (min_y.floor() - 1.0).floor();
    let right = (max_x.ceil() + 1.0).ceil();
    let top = (max_y.ceil() + 1.0).ceil();
    let w = (right - left).max(1.0) as usize;
    let h = (top - bottom).max(1.0) as usize;
    (w <= 8192 && h <= 1024).then_some((left, bottom, top, w, h))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rounds_outwards_and_reserves_one_pixel_on_each_side() {
        assert_eq!(
            padded_bounds(-0.5, -2.5, 4.5, 7.),
            Some((-2., -4., 8., 8, 12))
        );
        assert!(padded_bounds(0., 0., 8190., 1022.).is_some());
        assert!(padded_bounds(0., 0., 8190.1, 1.).is_none());
        assert!(padded_bounds(0., 0., 1., 1022.1).is_none());
        assert!(padded_bounds(0., 1., 1., 1.).is_none());
        assert!(padded_bounds(f64::NAN, 0., 1., 1.).is_none());
    }
}
