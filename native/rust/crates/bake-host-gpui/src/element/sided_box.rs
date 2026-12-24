//! Painting of a rounded box whose solid border sides have their own colors.

use std::cell::RefCell;
use std::rc::Rc;

use bake_core::paint_effects::sided_box::SidedBox;
use gpui::{App, Bounds, Corners, Pixels, Window, fill, point, px, size};
use smallvec::SmallVec;

use super::box_paint::paint_with_opacity;
use super::geometry::{argb_to_hsla, preblend_argb_over_backdrop};
use crate::decorations::{Area, Decoration, Piece, frame_pieces};
use crate::images::SvgImageCache;
use crate::scene::PaintRecord;

/// `Window::paint_image` rounds the origin down and the size up to device pixels. This much of a
/// pixel to the inside keeps a rounding error of `x / scale * scale` from moving a piece.
const SNAP: f32 = 1.0 / 64.0;

/// Where a piece goes in the window, in CSS px. `corner` is the box's, in device pixels.
fn piece_bounds(corner: [f32; 2], [x, y, w, h]: Area, scale: f32, snap: f32) -> Bounds<Pixels> {
    let at = |corner: f32, offset: u32| px((corner + offset as f32 + snap) / scale);
    let length = |length: u32| px((length as f32 - snap) / scale);
    Bounds::new(
        point(at(corner[0], x), at(corner[1], y)),
        size(length(w), length(h)),
    )
}

/// Paints `shape` at `bounds`, shifted by `sub` quarters of a device pixel. False, with nothing
/// painted, when it needs a larger bitmap than the cache takes.
pub(super) fn paint_sided_box(
    rec: &PaintRecord,
    mut shape: SidedBox,
    bounds: Bounds<Pixels>,
    sub: [u8; 2],
    svg_cache: &Rc<RefCell<SvgImageCache>>,
    window: &mut Window,
    cx: &mut App,
) -> bool {
    let mut opacity = rec.opacity;
    if rec.opacity_group_has_ancestor_bg
        && let Some(group) = rec.opacity_group
    {
        let blend =
            |argb| preblend_argb_over_backdrop(argb, group.backdrop_argb, group.group_opacity);
        shape.colors = shape.colors.map(blend);
        shape.background = blend(shape.background);
        opacity = group.inner_opacity;
    }
    let scale = window.scale_factor();
    let bitmap = |area: Bounds<Pixels>, piece| {
        let (w, h) = (area.size.width.into(), area.size.height.into());
        let decoration = Decoration::Sided { shape, sub, piece };
        svg_cache
            .borrow_mut()
            .decorations
            .get(decoration, w, h, scale)
            .map(|image| (area, image))
    };
    let mut images = SmallVec::<[_; 8]>::new();
    let mut middle = None;
    if let Some(whole) = bitmap(bounds, None) {
        images.push(whole);
    } else {
        let full = [bounds.size.width, bounds.size.height]
            .map(|length| (f32::from(length) * scale).round().max(1.0) as u32);
        let corner =
            [bounds.origin.x, bounds.origin.y].map(|at| (f32::from(at) * scale + SNAP).floor());
        let (pieces, rest) = frame_pieces(&shape, full, scale);
        for area in pieces {
            let piece = Piece {
                full,
                at: [area[0], area[1]],
            };
            let Some(image) = bitmap(piece_bounds(corner, area, scale, SNAP), Some(piece)) else {
                return false;
            };
            images.push(image);
        }
        middle = (rest[2] > 0 && rest[3] > 0).then(|| piece_bounds(corner, rest, scale, 0.0));
    }
    let mut painted = true;
    paint_with_opacity(opacity, bounds, window, cx, |window, _cx| {
        if let Some(middle) = middle {
            window.paint_quad(fill(middle, argb_to_hsla(shape.background, 1.0)));
        }
        for (area, image) in images {
            painted &= window
                .paint_image(area, Corners::all(px(0.0)), image, 0, false)
                .is_ok();
        }
    });
    painted
}

#[cfg(test)]
mod tests {
    use gpui::ScaledPixels;

    use super::*;

    #[test]
    fn a_piece_lands_on_its_own_device_pixels_at_every_scale() {
        // What `Window::paint_image` does with the bounds.
        let painted = |bounds: Bounds<Pixels>, scale| {
            let bounds = bounds.scale(scale);
            let (origin, size) = (
                bounds.origin.map(|at| at.floor()),
                bounds.size.map(|length| length.ceil()),
            );
            [origin.x, origin.y, size.width, size.height]
        };
        let mut moved = 0;
        for scale in [1.0, 1.25, 1.5, 1.75, 2.0, 2.25] {
            for corner in (0..700).step_by(7) {
                for offset in (0..3000).step_by(13) {
                    for length in [2, 43, 77, 2048] {
                        let area = [offset, offset + 1, length, length + 1];
                        let place = |snap| {
                            let corner = [corner as f32, corner as f32 + 3.0];
                            painted(piece_bounds(corner, area, scale, snap), scale)
                        };
                        let [x, y, w, h] = area.map(|v| v as f32);
                        let expected = [corner as f32 + x, corner as f32 + 3.0 + y, w, h]
                            .map(ScaledPixels::from);
                        assert_eq!(place(SNAP), expected, "scale {scale}");
                        moved += usize::from(place(0.0) != expected);
                    }
                }
            }
        }
        // Calibration: without it pieces do move.
        assert!(
            moved > 0,
            "setup failed: no rounding error in these numbers"
        );
    }

    #[test]
    fn a_piece_keeps_its_bitmap_size_at_125_percent() {
        let scale = 1.25;
        let shape = SidedBox {
            w: 3501.0,
            h: 41.0,
            corners: [[12.0; 2]; 4],
            widths: [3.0, 1.0, 0.0, 5.0],
            colors: [0xFFE1_1D48, 0xFF16_A34A, 0, 0xFF25_63EB],
            background: 0xFFFF_FFFF,
            padding_clip: false,
        };
        let full = [shape.w, shape.h].map(|length| (length * scale).round() as u32);
        let (pieces, _) = frame_pieces(&shape, full, scale);
        assert!(pieces.len() > 4, "setup failed: the box is not cut");
        let mut cache = crate::decorations::DecorationCache::default();
        for area @ [x, y, w, h] in pieces {
            let bounds = piece_bounds([7.0, 3.0], area, scale, SNAP);
            let decoration = Decoration::Sided {
                shape,
                sub: [0; 2],
                piece: Some(Piece { full, at: [x, y] }),
            };
            let (width, height) = (bounds.size.width.into(), bounds.size.height.into());
            let image = cache
                .get(decoration, width, height, scale)
                .expect("a piece");
            let size = image.size(0);
            assert_eq!(
                [size.width.0, size.height.0],
                [w as i32, h as i32],
                "{area:?}"
            );
        }
    }
}
