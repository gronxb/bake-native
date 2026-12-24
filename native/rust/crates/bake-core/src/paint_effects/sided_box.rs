//! Paints a rounded box whose solid border sides have their own colors, and a background under it.

use bake_svg::{BoxCanvas, RingHole, RingPart, RoundedRect};

use super::border_sides::{BorderSides, InnerCurve};
use super::geometry::argb_to_svg_rgba;
use super::replay::inner_corners;
use crate::style::Frame;

/// Sizes in the units of the canvas. Colors are `0xAARRGGBB`; a side without one is transparent.
/// Sides are in CSS order (top, right, bottom, left), corners clockwise from the top left.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SidedBox {
    pub w: f32,
    pub h: f32,
    pub corners: [[f32; 2]; 4],
    /// 0 for a side that is not drawn.
    pub widths: [f32; 4],
    pub colors: [u32; 4],
    pub background: u32,
    /// `background-clip: padding-box`.
    pub padding_clip: bool,
}

impl SidedBox {
    /// `pixel` is the size of a device pixel. False, with nothing painted, for a box without a
    /// rounded corner or without a border.
    pub fn paint(&self, canvas: &mut BoxCanvas, pixel: f32) -> bool {
        let Some(sides) = BorderSides::resolve(self.w, self.h, self.widths, [0; 4], self.corners)
        else {
            return false;
        };
        let outer = rounded([0., 0., self.w, self.h], sides.outer);
        let hole = hole(&sides);
        let visible = |argb: u32| argb >> 24 != 0;
        let border = (0..4).any(|i| self.widths[i] > 0. && visible(self.colors[i]));
        let fill = visible(self.background).then(|| argb_to_svg_rgba(self.background));
        // Blink's two ways to keep the background from shining through the smoothed edge of the
        // border: an opaque border hides half its width of it, any other one shares a clip.
        let opaque = (0..4).all(|i| self.widths[i] > 0. && self.colors[i] >> 24 == 0xFF);
        let shared_clip = fill.is_some() && border && !opaque && !self.padding_clip;
        let square = RoundedRect::rect(0., 0., self.w, self.h);
        if shared_clip {
            canvas.begin_clip_layer(&outer);
        }
        if let Some(fill) = fill {
            if self.padding_clip {
                canvas.fill_hole(&hole, fill);
            } else if shared_clip {
                canvas.fill_rrect(&square, fill);
            } else if opaque {
                let half = self.widths.map(|width| width / 2.);
                let [t, r, b, l] = half;
                let area = [l, t, self.w - l - r, self.h - t - b];
                canvas.fill_rrect(&rounded(area, inner_corners(sides.outer, half)), fill);
            } else {
                canvas.fill_rrect(&outer, fill);
            }
        }
        let ring = if shared_clip { &square } else { &outer };
        fill_ring(canvas, &sides, ring, &hole, self.colors, pixel);
        if shared_clip {
            canvas.end_clip_layer();
        }
        true
    }
}

/// Paints only the border. `pixel` is the size of a device pixel.
pub(super) fn paint_border_sides(
    canvas: &mut BoxCanvas,
    sides: &BorderSides,
    [w, h]: [f32; 2],
    colors: [u32; 4],
    pixel: f32,
) {
    let outer = rounded([0., 0., w, h], sides.outer);
    fill_ring(canvas, sides, &outer, &hole(sides), colors, pixel);
}

fn fill_ring(
    canvas: &mut BoxCanvas,
    sides: &BorderSides,
    outer: &RoundedRect,
    hole: &RingHole,
    colors: [u32; 4],
    pixel: f32,
) {
    // A transparent side stays in the list: it takes its share of the pixels on a join.
    let outlines: [_; 4] = std::array::from_fn(|side| sides.part(side, pixel));
    let parts: [_; 4] = std::array::from_fn(|side| RingPart {
        outline: &outlines[side],
        color: argb_to_svg_rgba(colors[side]),
    });
    canvas.fill_ring_parts(outer, hole, &parts);
}

fn hole(sides: &BorderSides) -> RingHole {
    let Frame { x, y, w, h } = sides.padding;
    match &sides.inner {
        InnerCurve::Rounded(radii) => RingHole::Rounded(rounded([x, y, w, h], *radii)),
        InnerCurve::Cut { radii, .. } => RingHole::Cut {
            area: RoundedRect::rect(x, y, w, h),
            radii: radii.map(|[rx, ry]| (rx, ry)),
        },
    }
}

fn rounded([x, y, w, h]: [f32; 4], radii: [[f32; 2]; 4]) -> RoundedRect {
    RoundedRect::new(x, y, w, h, radii.map(|[rx, ry]| (rx, ry)))
}

#[cfg(test)]
#[path = "sided_box_tests.rs"]
mod tests;
