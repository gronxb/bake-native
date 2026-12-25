//! Chromium's focus ring (`outline: auto`): the one rule for every host. A painter only draws the lines.
//!
//! Measured with `node tests/e2e/parity5/focus-ring-probe.ts`; the names are Blink's.

use bake_svg::{BoxCanvas, RoundedRect};

use super::geometry::argb_to_svg_rgba;
use crate::doc::snap_border_width;

/// One line of the ring, in device px: a stroke along a round rect around the box.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct FocusRingLine {
    /// From the edge of the box out to the middle of the line. Negative inside the box.
    pub outset: f32,
    /// The corner radii of the middle of the line.
    pub radii: [f32; 4],
    pub width: f32,
    pub argb: u32,
}

/// The colors of the outer and the inner line.
pub fn focus_ring_colors(windows: bool, dark: bool) -> [u32; 2] {
    match (windows, dark) {
        (true, true) => [0xFF10_1010, 0xFFEE_EEEE],
        (true, false) => [0xFFFF_FFFF, 0xFF10_1010],
        (false, _) => [0xFFFF_FFFF, 0xFF00_5FCC],
    }
}

/// The two lines around a box, in the order to paint them: the outer one goes on under the inner one.
///
/// Both are as wide as two thirds of the ring, which is 3 CSS px in whole device px (`FocusRingStrokeWidth`). The inner
/// line lies on the edge of the box, the outer one a third of the ring, in whole device px, further out. Both have the
/// box's own radii, but none below the width of the ring (`DefaultFocusRingCornerRadius`), so a square box has a round
/// ring too. The ring moves in by 1 CSS px when the box has a border of that width on every side (`FocusRingOffset`).
///
/// `radii` and `border_widths` are in CSS px.
pub fn focus_ring(radii: [f32; 4], border_widths: [f32; 4], scale: f32, colors: [u32; 2]) -> [FocusRingLine; 2] {
    let scale = if scale.is_finite() && scale > 0.0 { scale } else { 1.0 };
    let whole = |device: f32| (device + 1e-4).floor().max(1.0);
    let ring = whole(3.0 * scale);
    let one = whole(scale);
    let border = border_widths.into_iter().fold(f32::INFINITY, f32::min);
    let inside = if (snap_border_width(border, scale) * scale).round() >= one { one } else { 0.0 };
    let line = |outset: f32, argb: u32| FocusRingLine {
        outset,
        radii: radii.map(|radius| (radius * scale).max(ring)),
        width: ring * 2.0 / 3.0,
        argb,
    };
    [line((ring / 3.0).ceil() - inside, colors[0]), line(-inside, colors[1])]
}

/// Draws the ring of a box of `w` × `h` device px at the origin of `canvas`.
///
/// In device px, like Blink. From CSS px, the scaling moves the points of a curve by the last bit of a float, and the
/// rasterizer then takes another step for some of them.
pub(super) fn paint_focus_ring(canvas: &mut BoxCanvas, [w, h]: [f32; 2], lines: &[FocusRingLine; 2]) {
    canvas.in_device_px(|canvas| {
        for line in lines {
            let out = line.outset;
            let middle = RoundedRect::new(-out, -out, w + 2.0 * out, h + 2.0 * out, line.radii.map(|r| (r, r)));
            canvas.stroke_rrect(&middle, line.width, argb_to_svg_rgba(line.argb));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ring(radius: f32, border: [f32; 4], scale: f32) -> [FocusRingLine; 2] {
        focus_ring([radius; 4], border, scale, [1, 2])
    }

    #[test]
    fn a_square_box_has_a_ring_with_round_corners() {
        let [outer, inner] = ring(0.0, [0.0; 4], 1.0);
        assert_eq!(outer, FocusRingLine { outset: 1.0, radii: [3.0; 4], width: 2.0, argb: 1 });
        assert_eq!(inner, FocusRingLine { outset: 0.0, radii: [3.0; 4], width: 2.0, argb: 2 });
        assert_eq!(ring(8.0, [0.0; 4], 1.0)[0].radii, [8.0; 4]);
    }

    #[test]
    fn the_ring_is_in_the_box_only_when_every_side_has_a_border_of_1_px() {
        // Chromium, measured: the border's width, the scale, and how far the ring moves in, in device px.
        for (border, scale, inside) in [
            ([0.0; 4], 1.0, 0.0),
            ([0.5; 4], 1.0, 1.0),
            ([1.0; 4], 1.0, 1.0),
            ([3.0; 4], 1.0, 1.0),
            ([1.0, 1.0, 0.0, 1.0], 1.0, 0.0),
            ([1.0; 4], 1.25, 1.0),
            ([0.5; 4], 1.5, 1.0),
            ([0.5; 4], 2.0, 0.0),
            ([1.0; 4], 2.0, 2.0),
            ([1.0; 4], 2.625, 2.0),
            ([0.5; 4], 3.0, 0.0),
            ([1.0; 4], 3.0, 3.0),
        ] {
            let [_, inner] = ring(8.0, border, scale);
            assert_eq!(inner.outset, -inside, "{border:?} at {scale}");
        }
    }
}
