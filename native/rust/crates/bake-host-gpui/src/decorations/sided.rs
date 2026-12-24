//! Bitmaps of a rounded box whose solid border sides have their own colors.
use bake_core::paint_effects::sided_box::SidedBox;
use bake_svg::{BoxCanvas, Transform};
use smallvec::SmallVec;

/// Device pixels: x, y, width, height.
pub(crate) type Area = [u32; 4];

/// The longest piece of the frame of a box too large for one bitmap.
const PIECE_LENGTH: u32 = 2048;

/// The `[x, y, w, h]` part of a box that is `full` device pixels large, as straight BGRA.
/// `shape` is in CSS px, `sub` are quarters of a device pixel the box is shifted by.
pub(super) fn raster(
    shape: &SidedBox,
    sub: [u8; 2],
    full: [u32; 2],
    [x, y, w, h]: Area,
    scale: f32,
) -> Option<image::RgbaImage> {
    let shift = |sub: u8, at: u32| f64::from(sub) * 0.25 - f64::from(at);
    // A shifted box has one more pixel to end in.
    let length = |full: u32, sub: u8| (full as f32 - f32::from(u8::from(sub > 0))).max(1.0);
    let to_piece = Transform::translation(shift(sub[0], x), shift(sub[1], y));
    // The curves of a piece are smoothed as in the whole box.
    let mut canvas =
        BoxCanvas::new(w, h, to_piece, (x as i32, y as i32))?.part_of(full[0], full[1]);
    let device = SidedBox {
        w: length(full[0], sub[0]),
        h: length(full[1], sub[1]),
        corners: shape.corners.map(|radii| radii.map(|r| r * scale)),
        widths: shape.widths.map(|width| width * scale),
        ..*shape
    };
    if !device.paint(&mut canvas, 1.0) {
        return None;
    }
    image::RgbaImage::from_raw(w, h, crate::images::straight_bgra(canvas.finish().data))
}

/// Cuts a box that is too large for one bitmap into the pieces of its frame, which hold its whole
/// border, and the middle, which is only background. They cover the box once.
pub(crate) fn frame_pieces(
    shape: &SidedBox,
    [w, h]: [u32; 2],
    scale: f32,
) -> (SmallVec<[Area; 8]>, Area) {
    let [tl, tr, br, bl] = shape.corners;
    let [top, right, bottom, left] = shape.widths;
    // One pixel more for the edge, one for a shifted box.
    let reach = |a: f32, b: f32, width: f32| (a.max(b).max(width) * scale).ceil() as u32 + 2;
    let y0 = reach(tl[1], tr[1], top).min(h);
    let y1 = h - reach(bl[1], br[1], bottom).min(h - y0);
    let x0 = reach(tl[0], bl[0], left).min(w);
    let x1 = w - reach(tr[0], br[0], right).min(w - x0);
    let mut pieces = SmallVec::new();
    for [from_x, from_y, to_x, to_y] in [
        [0, 0, w, y0],
        [0, y1, w, h],
        [0, y0, x0, y1],
        [x1, y0, w, y1],
    ] {
        for y in (from_y..to_y).step_by(PIECE_LENGTH as usize) {
            for x in (from_x..to_x).step_by(PIECE_LENGTH as usize) {
                pieces.push([
                    x,
                    y,
                    (to_x - x).min(PIECE_LENGTH),
                    (to_y - y).min(PIECE_LENGTH),
                ]);
            }
        }
    }
    (pieces, [x0, y0, x1 - x0, y1 - y0])
}

#[cfg(test)]
#[path = "sided_tests.rs"]
mod tests;
