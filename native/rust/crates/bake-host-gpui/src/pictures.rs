//! The pictures a window's painters hand to GPUI: the one place that makes and drops them.
//!
//! GPUI copies a picture into the window's atlas at its first paint and keeps it there until
//! `Window::drop_image`. So a cache holds a [`Picture`], which cannot be lost: once it leaves its
//! cache, in whatever way, it is dropped from the atlas when the next frame starts. Not at once,
//! because the frame being painted may show it already.

use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::rc::Rc;
use std::sync::{Arc, Weak};

use gpui::{ImageId, RenderImage, Window};
use smallvec::smallvec;

use crate::images::DecodedMedia;

/// What a window may keep of pictures its last frame did not show, in bytes of pixels. Above it, all
/// of those go. What is on screen does not count and stays, however large it is. The drawn SVGs in main
/// memory (`images/svg_rasters.rs`) have the same limit.
pub(crate) const UNUSED_BYTES: usize = 64 * 1024 * 1024;

/// The pictures of one window. Its caches share it.
#[derive(Clone, Default)]
pub(crate) struct Pictures(Rc<Shared>);

#[derive(Default)]
struct Shared {
    frame: Cell<u64>,
    live: Cell<usize>,
    /// The pixels of the pictures in a cache, and of those among them that this frame shows.
    kept_bytes: Cell<usize>,
    shown_bytes: Cell<usize>,
    /// In no cache any more, but maybe on screen.
    left: RefCell<Vec<Arc<RenderImage>>>,
}

impl Pictures {
    pub fn make(&self, pixels: image::RgbaImage) -> Picture {
        self.own(new_image(pixels))
    }

    pub fn own(&self, image: Arc<RenderImage>) -> Picture {
        let bytes = image.as_bytes(0).map_or(0, <[u8]>::len);
        self.0.live.set(self.0.live.get() + 1);
        self.0.kept_bytes.set(self.0.kept_bytes.get() + bytes);
        self.0.shown_bytes.set(self.0.shown_bytes.get() + bytes);
        Picture {
            image,
            bytes,
            frame: self.0.frame.get(),
            pictures: self.clone(),
        }
    }

    /// Before the page paints. The caches have let go of what the last frame did not show.
    pub fn start_frame(&self, window: &mut Window) {
        self.next_frame(|image| {
            let _ = window.drop_image(image);
        });
    }

    pub fn next_frame(&self, drop: impl FnMut(Arc<RenderImage>)) {
        let mut left = self.0.left.borrow_mut();
        self.0.live.set(self.0.live.get() - left.len());
        left.drain(..).for_each(drop);
        self.0.frame.set(self.0.frame.get() + 1);
        self.0.shown_bytes.set(0);
    }

    fn unused_bytes(&self) -> usize {
        self.0.kept_bytes.get() - self.0.shown_bytes.get()
    }

    /// Before [`Pictures::start_frame`]: whether the caches must let go of all the last frame did
    /// not show.
    pub fn too_many_unused(&self) -> bool {
        self.unused_bytes() > UNUSED_BYTES
    }

    /// Pictures made and not dropped yet.
    pub fn live(&self) -> usize {
        self.0.live.get()
    }
}

pub(crate) struct Picture {
    image: Arc<RenderImage>,
    bytes: usize,
    /// The last frame that showed it.
    frame: u64,
    pictures: Pictures,
}

impl Picture {
    /// The image for `Window::paint_image`.
    pub fn show(&mut self) -> Arc<RenderImage> {
        self.mark_shown();
        self.image.clone()
    }

    fn mark_shown(&mut self) {
        if !self.shown_in_last_frame() {
            let shared = &self.pictures.0;
            self.frame = shared.frame.get();
            shared
                .shown_bytes
                .set(shared.shown_bytes.get() + self.bytes);
        }
    }

    /// For a cache that tidies up before [`Pictures::start_frame`].
    pub fn shown_in_last_frame(&self) -> bool {
        self.frame == self.pictures.0.frame.get()
    }
}

impl Picture {
    pub fn bench_bytes(&self) -> usize {
        self.bytes
    }
}
impl Drop for Picture {
    fn drop(&mut self) {
        let shared = &self.pictures.0;
        shared.kept_bytes.set(shared.kept_bytes.get() - self.bytes);
        if self.shown_in_last_frame() {
            shared
                .shown_bytes
                .set(shared.shown_bytes.get() - self.bytes);
        }
        shared.left.borrow_mut().push(self.image.clone());
    }
}

/// The decoded images this window's painters got. The caches that hold them are shared: with other
/// windows, and with the threads that decode. None of them can reach this window's atlas.
#[derive(Default)]
pub(crate) struct DecodedPictures(HashMap<ImageId, (Picture, Weak<Vec<u8>>)>);

impl DecodedPictures {
    pub fn mark_shown(&mut self, media: &DecodedMedia, pictures: &Pictures) {
        if let DecodedMedia::Raster {
            image, bgra_pixels, ..
        } = media
        {
            self.0
                .entry(image.id)
                .or_insert_with(|| (pictures.own(image.clone()), Arc::downgrade(bgra_pixels)))
                .0
                .mark_shown();
        }
    }

    /// Lets go of the images that no cache holds any more. The pixels tell: every cache has them
    /// beside the image, and no window's list keeps them alive.
    pub fn forget_uncached(&mut self) {
        self.0.retain(|_, (picture, pixels)| {
            pixels.strong_count() > 0 || picture.shown_in_last_frame()
        });
    }

    /// Also those a cache still holds. One that is shown again is copied into the atlas again.
    pub fn forget_unused(&mut self) {
        self.0
            .retain(|_, (picture, _)| picture.shown_in_last_frame());
    }
}

/// A decoded image. It belongs to no window until one shows it, and may be made on any thread.
pub(crate) fn new_image(pixels: image::RgbaImage) -> Arc<RenderImage> {
    Arc::new(RenderImage::new(smallvec![image::Frame::new(pixels)]))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pixels() -> image::RgbaImage {
        image::RgbaImage::new(1, 1)
    }

    fn dropped(pictures: &Pictures) -> Vec<ImageId> {
        let mut ids = Vec::new();
        pictures.next_frame(|image| ids.push(image.id));
        ids
    }

    #[test]
    fn a_picture_that_is_replaced_in_a_cache_goes_with_the_next_frame() {
        let pictures = Pictures::default();
        let mut cache = HashMap::from([("key", pictures.make(pixels()))]);
        let old = cache.get_mut("key").unwrap().show().id;
        assert!(dropped(&pictures).is_empty());
        cache.insert("key", pictures.make(pixels()));
        assert_eq!(
            pictures.live(),
            2,
            "the frame being painted may show the old one"
        );
        assert_eq!(dropped(&pictures), [old]);
        assert_eq!(pictures.live(), 1);
    }

    #[test]
    fn a_picture_made_again_in_the_same_frame_stays_and_the_old_one_goes() {
        let pictures = Pictures::default();
        let mut cache = HashMap::from([("key", pictures.make(pixels()))]);
        let old = cache.get_mut("key").unwrap().show().id;
        cache.clear();
        let new = cache
            .entry("key")
            .or_insert_with(|| pictures.make(pixels()))
            .show()
            .id;
        assert_ne!(old, new);
        assert_eq!(dropped(&pictures), [old]);
        assert!(dropped(&pictures).is_empty());
        assert_eq!(pictures.live(), 1);
        drop(cache);
        assert_eq!(dropped(&pictures), [new]);
        assert_eq!(pictures.live(), 0);
    }

    #[test]
    fn a_picture_knows_whether_the_last_frame_showed_it() {
        let pictures = Pictures::default();
        let mut picture = pictures.make(pixels());
        assert!(picture.shown_in_last_frame());
        dropped(&pictures);
        assert!(!picture.shown_in_last_frame());
        picture.show();
        assert!(picture.shown_in_last_frame());
    }

    #[test]
    fn each_window_drops_a_decoded_image_that_no_cache_holds_any_more() {
        let image = new_image(pixels());
        let id = image.id;
        let media = DecodedMedia::Raster {
            image,
            bgra_pixels: Arc::new(vec![0; 4]),
            width: 1,
            height: 1,
        };
        let mut windows = [(); 2].map(|()| (Pictures::default(), DecodedPictures::default()));
        for (pictures, decoded) in &mut windows {
            decoded.mark_shown(&media, pictures);
            decoded.mark_shown(&media, pictures);
            assert_eq!(pictures.live(), 1);
        }
        let mut frame = |i: usize| {
            let (pictures, decoded) = &mut windows[i];
            decoded.forget_uncached();
            dropped(pictures)
        };
        assert_eq!(
            (frame(0), frame(0)),
            (vec![], vec![]),
            "a cache still holds it"
        );
        drop(media);
        assert_eq!((frame(0), frame(0)), (vec![id], vec![]));
        assert!(frame(1).is_empty(), "this window's last frame showed it");
        assert_eq!(frame(1), [id]);
    }

    #[test]
    fn only_kept_pictures_that_are_not_shown_count_as_unused() {
        let pictures = Pictures::default();
        // Four bytes each.
        let mut first = pictures.make(pixels());
        let second = pictures.make(pixels());
        assert_eq!(
            pictures.unused_bytes(),
            0,
            "the frame that makes them shows them"
        );
        dropped(&pictures);
        assert_eq!(pictures.unused_bytes(), 8);
        first.show();
        first.show();
        assert_eq!(pictures.unused_bytes(), 4);
        drop(second);
        assert_eq!(pictures.unused_bytes(), 0);
        drop(first);
        assert_eq!(pictures.unused_bytes(), 0);
        dropped(&pictures);
        assert_eq!((pictures.unused_bytes(), pictures.live()), (0, 0));
    }

    #[test]
    fn a_decoded_image_let_go_for_its_size_comes_back_while_a_cache_holds_it() {
        let image = new_image(pixels());
        let id = image.id;
        let media = DecodedMedia::Raster {
            image,
            bgra_pixels: Arc::new(vec![0; 4]),
            width: 1,
            height: 1,
        };
        let pictures = Pictures::default();
        let mut decoded = DecodedPictures::default();
        decoded.mark_shown(&media, &pictures);
        decoded.forget_unused();
        assert!(dropped(&pictures).is_empty(), "it is on screen");
        decoded.forget_unused();
        assert_eq!(dropped(&pictures), [id]);
        decoded.mark_shown(&media, &pictures);
        assert!(dropped(&pictures).is_empty());
        assert_eq!(pictures.live(), 1);
    }

    #[test]
    fn no_other_file_makes_or_drops_a_picture() {
        fn walk(dir: &std::path::Path, found: &mut Vec<std::path::PathBuf>) {
            for entry in std::fs::read_dir(dir).unwrap() {
                let path = entry.unwrap().path();
                if path.is_dir() {
                    walk(&path, found);
                } else if path.extension().is_some_and(|e| e == "rs")
                    && !path.ends_with("pictures.rs")
                {
                    let source = std::fs::read_to_string(&path).unwrap();
                    if source.contains("RenderImage::new(") || source.contains("drop_image(") {
                        found.push(path);
                    }
                }
            }
        }
        let mut found = Vec::new();
        walk(
            &std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src"),
            &mut found,
        );
        assert!(
            found.is_empty(),
            "make pictures with `Pictures::make`: {found:?}"
        );
    }
}
