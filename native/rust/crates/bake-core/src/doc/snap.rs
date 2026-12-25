//! Boxes on whole device pixels, and what the rounding moved.

use crate::style::Frame;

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

/// The corner a host draws a paragraph from. The core places the inline items from the exact corner. The default is
/// for a host that draws from the exact one too: nothing changes.
#[derive(Clone, Copy, Default)]
pub(super) struct SnappedCorner {
    /// From the snapped corner to the exact one, in CSS px.
    pub x: f32,
    pub y: f32,
    scale: f32,
}

impl SnappedCorner {
    pub fn new([top, _, _, left]: [f32; 4], scale: f32) -> Self {
        Self { x: left, y: top, scale }
    }

    /// An inline box from the snapped corner. Chromium rounds each edge at its place in the page. The snapped corner is
    /// a whole number of device pixels from the page's, so rounding from there gives the same edges.
    pub fn inline_box(self, rect: Frame) -> Frame {
        if !is_scale(self.scale) {
            return rect;
        }
        let axis = |corner: f32, start: f32, size: f32| {
            let start = f64::from(corner) + f64::from(start);
            let first = edge_px(start, self.scale);
            let drawn = (edge_px(start + f64::from(size), self.scale) - first).max(0.0);
            // Blink's `SnapSizeToPixel`: a side of more than 4 grid steps does not disappear.
            let drawn = if drawn == 0.0 && grid_px(size.into(), self.scale) > 4.0 / 64.0 { 1.0 } else { drawn };
            [first, drawn].map(|px| (px / f64::from(self.scale)) as f32)
        };
        let ([x, w], [y, h]) = (axis(self.x, rect.x, rect.w), axis(self.y, rect.y, rect.h));
        Frame { x, y, w, h }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_inline_box_has_the_edges_of_its_place_in_the_page() {
        for scale in [1.0, 1.25, 1.5, 2.0, 2.625, 3.0] {
            for i in 0..2000 {
                // Places in the page are in steps of 1/64 device pixel.
                let page = grid_px(f64::from(i) * 0.37, scale) / f64::from(scale);
                let (start, size) = ((i % 89) as f32 * 0.43, 1.0 + (i % 97) as f32 * 0.29);
                let corner = SnappedCorner::new(snapped_insets((page, page), (200.0, 40.0), scale), scale);
                let got = corner.inline_box(Frame { x: start, y: start, w: size, h: size });
                let first = edge_px(page, scale);
                let exact = page + f64::from(start);
                let edges = [exact, exact + f64::from(size)].map(|v| edge_px(v, scale));
                for [from, length] in [[got.x, got.w], [got.y, got.h]].map(|a| a.map(|v| f64::from(v * scale))) {
                    let drawn = [first + from, first + from + length];
                    // A sum that lies half a grid step from an edge may round to the step beside it.
                    let near = |v: f64| ((v * f64::from(scale) * 64.0).fract() - 0.5).abs() < 0.01;
                    let sure = !near(exact) && !near(exact + f64::from(size));
                    let off = drawn.iter().zip(edges).any(|(d, e)| (d - e).abs() > 0.01);
                    assert!(!(sure && off), "{page} + {start}, {size} at {scale}: {drawn:?}, {edges:?}");
                    assert!(drawn.iter().all(|d| (d - d.round()).abs() < 0.01), "whole pixels");
                }
            }
        }
    }

    #[test]
    fn a_small_inline_box_is_one_pixel_and_not_nothing() {
        for scale in [1.0, 2.0, 2.625] {
            for (steps, pixels) in [(0.0, 0.0), (1.0, 0.0), (4.0, 0.0), (5.0, 1.0), (12.0, 1.0)] {
                let size = steps / 64.0 / scale;
                let got = SnappedCorner::new([0.0; 4], scale).inline_box(Frame { x: 0.0, y: 0.0, w: size, h: size });
                assert_eq!([got.w, got.h].map(|v| v * scale), [pixels; 2], "{steps} steps at {scale}");
            }
        }
    }

    #[test]
    fn a_host_that_draws_from_the_exact_corner_gets_the_exact_box() {
        let rect = Frame { x: 1.3, y: 0.1, w: 7.7, h: 3.3 };
        assert_eq!(SnappedCorner::default().inline_box(rect), rect);
    }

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
