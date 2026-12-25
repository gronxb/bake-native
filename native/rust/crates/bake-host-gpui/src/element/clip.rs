//! Where a clip cuts, in the pixels of the window.

use bake_core::style::Frame;
use gpui::{Bounds, ContentMask, Pixels, Point, point, px, size};

use super::geometry::snapped_box;

/// The mask of a clip rectangle of the scene, whose root lies at `origin`.
///
/// Its edges go to whole device pixels by the rule of the boxes, as Blink's `UpdateOverflowClip` does with
/// `ToPixelSnappedRect`. The GPU keeps the pixels whose center is inside the mask, so an edge on half a pixel
/// would leave the last one of a snapped box to the rounding of the shader.
pub(crate) fn clip_mask(clip: Frame, origin: Point<Pixels>, scale: f32) -> ContentMask<Pixels> {
    let bounds = Bounds {
        origin: point(origin.x + px(clip.x), origin.y + px(clip.y)),
        size: size(px(clip.w.max(0.0)), px(clip.h.max(0.0))),
    };
    ContentMask {
        bounds: snapped_box(bounds, scale),
    }
}

/// The same edges `[left, top, right, bottom]` in device pixels, for a picture that starts at the root.
pub(crate) fn clip_px(clip: Frame, scale: f32) -> [i32; 4] {
    let bounds = clip_mask(clip, Point::default(), scale).bounds;
    let end = bounds.bottom_right();
    [bounds.origin.x, bounds.origin.y, end.x, end.y].map(|edge| (f32::from(edge) * scale).round() as i32)
}

#[cfg(test)]
#[path = "clip_tests.rs"]
mod tests;
