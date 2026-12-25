//! Where a clip cuts, in the pixels of the window.

use bake_core::style::Frame;
use gpui::{Bounds, ContentMask, Pixels, Point, point, px, size};

/// The mask of a clip rectangle of the scene, whose root lies at `origin`.
pub(crate) fn clip_mask(clip: Frame, origin: Point<Pixels>, _scale: f32) -> ContentMask<Pixels> {
    ContentMask {
        bounds: Bounds {
            origin: point(origin.x + px(clip.x), origin.y + px(clip.y)),
            size: size(px(clip.w.max(0.0)), px(clip.h.max(0.0))),
        },
    }
}

#[cfg(test)]
#[path = "clip_tests.rs"]
mod tests;
