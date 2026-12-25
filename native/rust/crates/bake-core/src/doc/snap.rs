//! Boxes on whole device pixels, and what the rounding moved.

/// `v` in device pixels, on Chromium's `LayoutUnit` grid of 1/64 pixel. Everything that rounds an edge
/// starts here, so a frame and the insets that undo its rounding agree.
fn grid_px(v: f64, scale: f32) -> f64 {
    (v * f64::from(scale) * 64.0).round() / 64.0
}

fn edge_px(v: f64, scale: f32) -> f64 {
    (grid_px(v, scale) + 0.5).floor()
}

fn is_scale(scale: f32) -> bool {
    scale > 0.0 && scale.is_finite()
}

#[inline]
pub fn snap_edge(v: f32, scale: f32) -> f32 {
    snap_sum(v.into(), scale)
}

/// [`snap_edge`] for a sum of offsets. Far down a page the steps of an `f32` sum add up to a whole unit.
#[inline]
pub(super) fn snap_sum(v: f64, scale: f32) -> f32 {
    if !is_scale(scale) {
        return v as f32;
    }
    edge_px(v, scale) as f32 / scale
}

/// The distances `[top, right, bottom, left]` from the snapped edges of a box to its exact ones, inward.
/// Added to the insets of a text, they give a host that draws in the snapped frame the exact content box.
/// A move by whole device pixels gives the same values.
pub(super) fn snapped_insets((x, y): (f64, f64), (w, h): (f32, f32), scale: f32) -> [f32; 4] {
    if !is_scale(scale) {
        return [0.0; 4];
    }
    let axis = |start: f64, size: f32| {
        let size = f64::from(size);
        let first = edge_px(start, scale);
        let snapped_size = edge_px(start + size, scale) - first;
        let before = grid_px(start, scale) - first;
        let after = snapped_size - before - grid_px(size, scale);
        [before, after].map(|px| (px / f64::from(scale)) as f32)
    };
    let ([left, right], [top, bottom]) = (axis(x, w), axis(y, h));
    [top, right, bottom, left]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_exact_box_is_the_snapped_box_without_its_insets() {
        for scale in [1.0, 1.5, 2.0, 2.625, 3.0, 3.5] {
            for i in 0..2000 {
                let (y, h) = (i as f32 * 0.37, 10.0 + (i % 97) as f32 * 0.29);
                let [top, _, bottom, _] = snapped_insets((0.0, y.into()), (0.0, h), scale);
                let (first, last) = (snap_edge(y, scale), snap_edge(y + h, scale));
                assert!((first + top - y).abs() <= 0.01, "top of {y} + {h} at {scale}");
                assert!((last - bottom - (y + h)).abs() <= 0.02, "bottom of {y} + {h} at {scale}");
                // An edge moves by half a pixel at most, and the size takes one grid step from each end.
                assert!(top.abs() * scale <= 0.501 && bottom.abs() * scale <= 0.5 + 2.0 / 64.0);
            }
        }
    }

    #[test]
    fn whole_edges_and_moves_by_whole_pixels() {
        assert_eq!(snapped_insets((8.0, 64.0), (80.0, 36.190_476), 2.625), [0.0; 4]);
        let at = |y: f64| snapped_insets((0.0, y), (80.0, 20.0), 2.625);
        assert_ne!(at(112.0), [0.0; 4]);
        // 8 CSS px are 21 device pixels.
        assert_eq!(at(112.0), at(120.0));
        assert_ne!(at(112.0), at(113.0));
    }

    #[test]
    fn no_scale_no_rounding() {
        for scale in [0.0, -1.0, f32::NAN, f32::INFINITY] {
            assert_eq!(snap_edge(1.3, scale), 1.3);
            assert_eq!(snapped_insets((1.3, 1.3), (2.1, 2.1), scale), [0.0; 4]);
        }
    }
}
