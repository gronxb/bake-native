//! The pictures a window's painters hand to GPUI. GPUI copies each into the window's atlas at its
//! first paint and keeps it there until `Window::drop_image`.

use std::cell::{Cell, RefCell};
use std::collections::HashSet;
use std::rc::Rc;
use std::sync::Arc;

use gpui::{ImageId, RenderImage, Window};
use smallvec::smallvec;

use crate::images::DecodedMedia;

/// The pictures of one window. Its caches share it.
#[derive(Clone, Default)]
pub(crate) struct Pictures(Rc<Shared>);

#[derive(Default)]
struct Shared {
    live: Cell<usize>,
    decoded: RefCell<HashSet<ImageId>>,
}

impl Pictures {
    pub fn make(&self, pixels: image::RgbaImage) -> Arc<RenderImage> {
        self.0.live.set(self.0.live.get() + 1);
        new_image(pixels)
    }

    pub fn drop_image(&self, window: &mut Window, image: Arc<RenderImage>) {
        self.0.live.set(self.0.live.get() - 1);
        let _ = window.drop_image(image);
    }

    /// Counts a decoded image when a painter gets it for the first time: only then can it be in
    /// this window's atlas.
    pub fn count_decoded(&self, media: &DecodedMedia) {
        if let DecodedMedia::Raster { image, .. } = media
            && self.0.decoded.borrow_mut().insert(image.id)
        {
            self.0.live.set(self.0.live.get() + 1);
        }
    }

    /// Pictures made and not dropped yet.
    pub fn live(&self) -> usize {
        self.0.live.get()
    }
}

/// A decoded image. It belongs to no window until one shows it, and may be made on any thread.
pub(crate) fn new_image(pixels: image::RgbaImage) -> Arc<RenderImage> {
    Arc::new(RenderImage::new(smallvec![image::Frame::new(pixels)]))
}
