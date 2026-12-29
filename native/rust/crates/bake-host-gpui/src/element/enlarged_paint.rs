//! Draws a small picture that is enlarged from its copy (`enlarged_pictures.rs`).

use std::cell::RefCell;
use std::rc::Rc;
use std::sync::Arc;

use gpui::{App, Pixels, RenderImage, Size, Window};

use crate::images::{DecodedMedia, SvgImageCache};

/// The image to paint for a decoded picture at `drawn`. A copy it needs is made in the background,
/// and the window paints once more when it is there. None for an SVG.
pub(super) fn image_for_size(
    media: &DecodedMedia,
    drawn: Size<Pixels>,
    images: &Rc<RefCell<SvgImageCache>>,
    window: &Window,
    cx: &App,
) -> Option<Arc<RenderImage>> {
    let DecodedMedia::Raster { image, .. } = media else {
        return None;
    };
    Some(raster_for_size(image, drawn, images, window, cx))
}

pub(super) fn raster_for_size(
    image: &Arc<RenderImage>,
    drawn: Size<Pixels>,
    images: &Rc<RefCell<SvgImageCache>>,
    window: &Window,
    cx: &App,
) -> Arc<RenderImage> {
    let scale = window.scale_factor();
    let drawn = [drawn.width, drawn.height].map(|side| f32::from(side) * scale);
    let (copy, job) = images.borrow_mut().enlarged(image, drawn);
    if let Some(job) = job {
        let made = cx.background_executor().spawn(async move { job.run() });
        let (images, window) = (Rc::downgrade(images), window.window_handle());
        cx.spawn(async move |cx| {
            let (Some(made), Some(images)) = (made.await, images.upgrade()) else {
                return;
            };
            images.borrow_mut().put_enlarged(made);
            // An error means that the window is closed.
            let _ = window.update(cx, |_, window, _| window.refresh());
        })
        .detach();
    }
    copy.unwrap_or_else(|| image.clone())
}
