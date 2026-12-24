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
        let place = |[x, y, w, h]: Area| {
            let css = |device: u32| px(device as f32 / scale);
            Bounds::new(bounds.origin + point(css(x), css(y)), size(css(w), css(h)))
        };
        let (pieces, rest) = frame_pieces(&shape, full, scale);
        for area in pieces {
            let piece = Piece {
                full,
                at: [area[0], area[1]],
            };
            let Some(image) = bitmap(place(area), Some(piece)) else {
                return false;
            };
            images.push(image);
        }
        middle = (rest[2] > 0 && rest[3] > 0).then(|| place(rest));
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
