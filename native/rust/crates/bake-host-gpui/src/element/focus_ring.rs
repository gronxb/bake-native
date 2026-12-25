//! The focus ring as quads.

use gpui::{Bounds, Corners, Pixels, px};

use super::geometry::ring_quad_bounds_and_corners;

/// One line of the ring: a quad that has only a border.
pub(super) struct RingQuad {
    pub bounds: Bounds<Pixels>,
    pub corners: Corners<Pixels>,
    pub width: Pixels,
    pub argb: u32,
}

/// Chromium UA `:focus-visible` auto-outline stroke layers `(spread, width, argb)` ordered
/// back-to-front: outer 1px halo `[+1..+2]` plus 2px primary ring straddling `[-1..+1]`.
fn ua_focus_ring_strokes(is_windows: bool, dark_mode: bool) -> [(f32, f32, u32); 2] {
    if is_windows {
        if dark_mode {
            [(2.0, 1.0, 0xFF10_1010), (1.0, 2.0, 0xFFFF_FFFF)]
        } else {
            [(2.0, 1.0, 0xFFFF_FFFF), (1.0, 2.0, 0xFF10_1010)]
        }
    } else {
        [(2.0, 1.0, 0xFFFF_FFFF), (1.0, 2.0, 0xFF00_5FCC)]
    }
}

/// The ring around `snapped`, a box on whole device px, back to front.
pub(super) fn focus_ring_quads(
    snapped: Bounds<Pixels>,
    radii: [f32; 4],
    _border_widths: [f32; 4],
    _scale: f32,
    is_windows: bool,
    dark_mode: bool,
) -> [RingQuad; 2] {
    ua_focus_ring_strokes(is_windows, dark_mode).map(|(spread, width, argb)| {
        let radii = crate::radii::spread_radii(radii, [spread; 4]);
        let (bounds, corners) = ring_quad_bounds_and_corners(snapped, radii, [spread; 4]);
        RingQuad { bounds, corners, width: px(width), argb }
    })
}

#[cfg(test)]
#[path = "../../../bake-core/src/paint_effects/focus_ring_chromium.rs"]
mod chromium;

#[cfg(test)]
mod tests {
    use super::chromium::{BOX, cases};
    use super::*;
    use gpui::{point, size};

    /// What GPUI's quad shader covers of the pixel at (`x`, `y`) device px from the box, for a border on all sides.
    fn covered(quad: &RingQuad, scale: f32, x: i32, y: i32) -> f32 {
        let half = f32::from(quad.bounds.size.width) * scale / 2.0;
        let middle = f32::from(quad.bounds.origin.x) * scale + half;
        let width = f32::from(quad.width) * scale;
        let radius = (f32::from(quad.corners.top_left) * scale).min(half);
        let from_middle = |at: i32| (at as f32 + 0.5 - middle).abs();
        let (x, y) = (from_middle(x) - half, from_middle(y) - half);
        // The quad has no fragment for a pixel whose center is outside its bounds.
        if x >= 0.0 || y >= 0.0 {
            return 0.0;
        }
        let (corner_x, corner_y) = (x + radius, y + radius);
        let round = corner_x > 0.0 && corner_y > 0.0;
        let outer = if round { corner_x.hypot(corner_y) - radius } else { x.max(y) };
        let inner = if !round {
            -(x + width).max(y + width)
        } else if x + width > 0.0 || y + width > 0.0 {
            -1.0
        } else {
            -(outer + width)
        };
        (0.5 - inner.max(outer)).clamp(0.0, 1.0)
    }

    fn channels(argb: u32) -> [f32; 4] {
        let [a, r, g, b] = argb.to_be_bytes().map(f32::from);
        [r, g, b, a]
    }

    #[test]
    fn the_quads_of_the_focus_ring_have_chromiums_pixels() {
        let wrong: Vec<String> = cases()
            .iter()
            .filter_map(|case| {
                let bounds = Bounds { origin: point(px(0.0), px(0.0)), size: size(px(BOX), px(BOX)) };
                let quads =
                    focus_ring_quads(bounds, [case.radius; 4], [case.border; 4], case.scale, false, false);
                let off = case.difference(|x, y| {
                    quads.iter().fold([0.0; 4], |below, quad| {
                        let (part, color) = (covered(quad, case.scale, x, y), channels(quad.argb));
                        std::array::from_fn(|i| below[i] * (1.0 - part) + color[i] * part)
                    })
                });
                // The shader smooths a corner in its own way: up to 39. Where the ring ends in a part of a device
                // pixel, the quad leaves that pixel out, of which Chromium covers a quarter: 64.
                let allowed = if matches!(case.scale, 1.5 | 2.625) { 65.0 } else { 40.0 };
                (off > allowed).then(|| format!("{}: {off:.0}", case.name))
            })
            .collect();
        assert!(wrong.is_empty(), "largest difference in a channel:\n{}", wrong.join("\n"));
    }

    #[test]
    fn the_focus_ring_has_the_colors_of_the_system_and_the_color_scheme() {
        let bounds = Bounds { origin: point(px(0.0), px(0.0)), size: size(px(BOX), px(BOX)) };
        let colors = |windows, dark| {
            focus_ring_quads(bounds, [0.0; 4], [0.0; 4], 1.0, windows, dark).map(|quad| quad.argb)
        };
        assert_eq!(colors(false, false), [0xFFFF_FFFF, 0xFF00_5FCC]);
        assert_eq!(colors(false, true), [0xFFFF_FFFF, 0xFF00_5FCC]);
        // Chromium 159 on Windows 11, a focused element with `color-scheme: light dark`.
        assert_eq!(colors(true, false), [0xFFFF_FFFF, 0xFF10_1010]);
        assert_eq!(colors(true, true), [0xFF10_1010, 0xFFEE_EEEE]);
    }
}
