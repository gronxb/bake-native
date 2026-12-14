//! The shared rasterizer (feature `raster`): [`rasterize`] draws an SVG with tiny-skia (Skia's
//! CPU raster pipeline: Chromium's renderer) into premultiplied RGBA. Every host blits these
//! pixels, so inline SVG looks the same on every platform.

mod blend;
mod canvas;
mod convert;

use tiny_skia::{Pixmap, PixmapMut};

use crate::{Size, SvgElement, SvgRgba, Transform};

pub use canvas::RasterCanvas;

/// A rasterized SVG: `width` x `height` premultiplied RGBA8, rows top to bottom.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Raster {
    pub width: u32,
    pub height: u32,
    pub data: Vec<u8>,
}

/// Draws `svg` laid out in a `size` box (CSS px) into a `width` x `height` device-pixel bitmap;
/// `transform` maps the box's px to device px (usually the device scale and the box's
/// fractional pixel offset). None for an empty bitmap.
pub fn rasterize(
    svg: &SvgElement,
    size: Size,
    width: u32,
    height: u32,
    transform: Transform,
    current_color: SvgRgba,
) -> Option<Raster> {
    rasterize_at(svg, size, width, height, transform, current_color, (0, 0))
}

/// [`rasterize`] for a bitmap whose top-left pixel is `device_origin` in device space (the
/// whole-pixel position it is blitted at). Skia computes edges, and decides whether a shape is
/// convex, on device-space floats, so the same SVG can cover pixels differently at another
/// position; drawing with the real origin gives the pixels Chromium draws there.
pub fn rasterize_at(
    svg: &SvgElement,
    size: Size,
    width: u32,
    height: u32,
    transform: Transform,
    current_color: SvgRgba,
    device_origin: (i32, i32),
) -> Option<Raster> {
    let mut canvas = RasterCanvas::new(width, height, transform)?;
    canvas.origin = device_origin;
    crate::draw(svg, &mut canvas, size, current_color);
    let Surface::Owned(pixels) = canvas.finish() else { unreachable!("a new canvas owns its pixels") };
    Some(Raster {
        width,
        height,
        data: pixels.take(),
    })
}

/// [`rasterize_at`] into the caller's `out`: `width * height * 4` bytes of premultiplied RGBA
/// rows, top to bottom, which must be zero (transparent) on entry. No bitmap is allocated or
/// copied: a host hands its own buffer (a CGImage's, a direct ByteBuffer, a reused Vec) and the
/// pixels are drawn there. False when the size is empty or `out` is too short.
#[allow(clippy::too_many_arguments)]
pub fn rasterize_into(
    svg: &SvgElement,
    size: Size,
    width: u32,
    height: u32,
    transform: Transform,
    current_color: SvgRgba,
    device_origin: (i32, i32),
    out: &mut [u8],
) -> bool {
    let Some(len) = (width as usize).checked_mul(height as usize).and_then(|n| n.checked_mul(4)) else { return false };
    if width == 0 || height == 0 || out.len() < len {
        return false;
    }
    let mut canvas = RasterCanvas::with_surface(Surface::Borrowed { data: &mut out[..len], width, height }, transform);
    canvas.origin = device_origin;
    crate::draw(svg, &mut canvas, size, current_color);
    canvas.finish();
    true
}

/// The pixels a [`RasterCanvas`] draws into: its own, or a caller's buffer ([`rasterize_into`]).
pub enum Surface<'a> {
    Owned(Pixmap),
    Borrowed { data: &'a mut [u8], width: u32, height: u32 },
}

impl Surface<'_> {
    pub(super) fn width(&self) -> u32 {
        match self {
            Surface::Owned(p) => p.width(),
            Surface::Borrowed { width, .. } => *width,
        }
    }

    pub(super) fn height(&self) -> u32 {
        match self {
            Surface::Owned(p) => p.height(),
            Surface::Borrowed { height, .. } => *height,
        }
    }

    pub(super) fn as_mut(&mut self) -> PixmapMut<'_> {
        match self {
            Surface::Owned(p) => p.as_mut(),
            Surface::Borrowed { data, width, height } => {
                PixmapMut::from_bytes(data, *width, *height).expect("checked by rasterize_into")
            }
        }
    }

    pub(super) fn as_ref(&self) -> tiny_skia::PixmapRef<'_> {
        match self {
            Surface::Owned(p) => p.as_ref(),
            Surface::Borrowed { data, width, height } => {
                tiny_skia::PixmapRef::from_bytes(data, *width, *height).expect("checked by rasterize_into")
            }
        }
    }
}
