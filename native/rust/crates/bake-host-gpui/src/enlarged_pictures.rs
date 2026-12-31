//! The enlarged copies a window draws in place of small pictures. `enlarged_copies.rs` says why
//! there are any, and which.
//!
//! A copy is made on another thread: until it is there, the picture is drawn as before. It goes
//! when a frame did not draw its picture enlarged. When there is no room, a picture gets none: no
//! copy is thrown out for another one, so a page that stands still never makes one twice.

use std::collections::HashMap;
use std::sync::Arc;

use gpui::{ImageId, RenderImage};

use crate::enlarged_copies::{Budget, Factor, enlarge};
use crate::pictures::{Picture, Pictures, new_image};

struct Copy {
    picture: Picture,
    factor: Factor,
    bytes: usize,
}

#[derive(Default)]
pub(crate) struct EnlargedPictures {
    copies: HashMap<ImageId, Copy>,
    /// With the bytes each will have.
    being_made: HashMap<ImageId, usize>,
    budget: Budget,
    started: usize,
}

/// A decoded picture: straight BGRA, four bytes a pixel.
pub(crate) struct Source<'a> {
    pub image: &'a Arc<RenderImage>,
    pub size: [u32; 2],
}

/// A copy to make. It may run on any thread.
pub(crate) struct CopyJob {
    id: ImageId,
    image: Arc<RenderImage>,
    size: [u32; 2],
    factor: Factor,
}

pub(crate) struct MadeCopy {
    id: ImageId,
    factor: Factor,
    image: Arc<RenderImage>,
}

impl CopyJob {
    pub fn run(self) -> Option<MadeCopy> {
        let image = new_image(enlarge(self.image.as_bytes(0)?, self.size, self.factor)?);
        Some(MadeCopy {
            id: self.id,
            factor: self.factor,
            image,
        })
    }
}

impl EnlargedPictures {
    /// What to draw in place of `source` at `drawn` device pixels, if there is a copy, and the copy
    /// to make for it, if it needs one and there is room.
    pub fn show(
        &mut self,
        source: Source,
        drawn: [f32; 2],
    ) -> (Option<Arc<RenderImage>>, Option<CopyJob>) {
        let Some(mut factor) = Factor::for_drawing(source.size, drawn) else {
            return (None, None);
        };
        let mut shown = None;
        if let Some(copy) = self.copies.get_mut(&source.image.id) {
            shown = Some(copy.picture.show());
            factor = factor.max(copy.factor);
            if factor == copy.factor || !factor.fits(source.size) {
                return (shown, None);
            }
        }
        let bytes = factor.bytes(source.size);
        if self.being_made.contains_key(&source.image.id) || !self.budget.take(bytes) {
            return (shown, None);
        }
        self.being_made.insert(source.image.id, bytes);
        self.started += 1;
        let job = CopyJob {
            id: source.image.id,
            image: source.image.clone(),
            size: source.size,
            factor,
        };
        (shown, Some(job))
    }

    /// Takes a copy that [`EnlargedPictures::show`] asked for. It counts as shown, so that the next
    /// frame can draw it.
    pub fn put(&mut self, made: MadeCopy, pictures: &Pictures) {
        // Not asked for: the window has a new document since.
        let Some(bytes) = self.being_made.remove(&made.id) else {
            return;
        };
        let copy = Copy {
            picture: pictures.own(made.image),
            factor: made.factor,
            bytes,
        };
        if let Some(smaller) = self.copies.insert(made.id, copy) {
            self.budget.give_back(smaller.bytes);
        }
    }

    /// Before [`Pictures::start_frame`].
    pub fn forget_unused(&mut self) {
        let budget = &mut self.budget;
        self.copies.retain(|_, copy| {
            let shown = copy.picture.shown_in_last_frame();
            if !shown {
                budget.give_back(copy.bytes);
            }
            shown
        });
    }

    pub fn being_made(&self) -> usize {
        self.being_made.len()
    }

    /// How many were asked for since the document started.
    pub fn started(&self) -> usize {
        self.started
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Window {
        pictures: Pictures,
        enlarged: EnlargedPictures,
    }

    struct Decoded(Arc<RenderImage>, u32);

    fn decoded(side: u32) -> Decoded {
        let pixels = image::RgbaImage::new(side, side);
        Decoded(new_image(pixels), side)
    }

    impl Window {
        fn new() -> Self {
            Self {
                pictures: Pictures::default(),
                enlarged: EnlargedPictures::default(),
            }
        }

        /// Draws each picture at its scale. Returns the widths of what is drawn, 0 for a picture as
        /// it is, and the copies to make.
        fn frame(&mut self, drawn: &[(&Decoded, f32)]) -> (Vec<u32>, Vec<CopyJob>) {
            self.enlarged.forget_unused();
            self.pictures.next_frame(|_| {});
            let mut widths = Vec::new();
            let mut jobs = Vec::new();
            for (Decoded(image, side), scale) in drawn {
                let source = Source {
                    image,
                    size: [*side; 2],
                };
                let (shown, job) = self.enlarged.show(source, [*side as f32 * scale; 2]);
                widths.push(shown.map_or(0, |image| image.size(0).width.0 as u32));
                jobs.extend(job);
            }
            (widths, jobs)
        }

        fn finish(&mut self, jobs: Vec<CopyJob>) {
            for job in jobs {
                self.enlarged
                    .put(job.run().expect("a copy"), &self.pictures);
            }
        }
    }

    #[test]
    fn a_copy_job_keeps_its_own_frame_when_the_provider_has_moved_on() {
        let mut window = Window::new();
        let pixel = [51, 85, 238, 255];
        let old = Decoded(new_image(image::RgbaImage::from_pixel(2, 2, image::Rgba(pixel))), 2);
        let (_, mut jobs) = window.frame(&[(&old, 4.)]);
        drop(old);
        let next = decoded(2);
        let (_, more) = window.frame(&[(&next, 4.)]);
        let made = jobs.pop().unwrap().run().unwrap();
        assert_eq!(made.image.as_bytes(0).unwrap(), pixel.repeat(100));
        window.enlarged.put(made, &window.pictures);
        assert_eq!(window.frame(&[(&next, 4.)]).0, [0]);
        window.finish(more);
        assert_eq!(window.frame(&[(&next, 4.)]).0, [10]);
    }

    #[test]
    fn a_copy_is_made_once_and_drawn_from_then_on() {
        let (mut window, tile) = (Window::new(), decoded(16));
        let (widths, jobs) = window.frame(&[(&tile, 4.0)]);
        assert_eq!((widths, jobs.len()), (vec![0], 1));
        // Not there yet.
        let (widths, more) = window.frame(&[(&tile, 4.0)]);
        assert_eq!((widths, more.len()), (vec![0], 0));
        assert_eq!(window.enlarged.being_made(), 1);
        window.finish(jobs);
        assert_eq!(window.enlarged.being_made(), 0);
        for _ in 0..3 {
            let (widths, more) = window.frame(&[(&tile, 4.0)]);
            assert_eq!((widths, more.len()), (vec![80], 0));
        }
        assert_eq!(window.enlarged.started(), 1);
    }

    #[test]
    fn a_picture_that_is_not_enlarged_is_drawn_as_it_is() {
        let (mut window, tile) = (Window::new(), decoded(16));
        let (_, jobs) = window.frame(&[(&tile, 2.0)]);
        window.finish(jobs);
        let (widths, jobs) = window.frame(&[(&tile, 1.0), (&tile, 0.5), (&tile, 1.1)]);
        assert_eq!((widths, jobs.len()), (vec![0, 0, 48], 0));
    }

    #[test]
    fn the_largest_size_decides_and_a_smaller_one_makes_no_other_copy() {
        let (mut window, tile) = (Window::new(), decoded(16));
        let (_, jobs) = window.frame(&[(&tile, 2.0), (&tile, 6.0)]);
        window.finish(jobs);
        // The first size asked for its own. The second one asks when that is there.
        let (widths, jobs) = window.frame(&[(&tile, 2.0), (&tile, 6.0)]);
        assert_eq!((widths, jobs.len()), (vec![48, 48], 1));
        window.finish(jobs);
        for _ in 0..3 {
            let (widths, jobs) = window.frame(&[(&tile, 2.0), (&tile, 6.0)]);
            assert_eq!((widths, jobs.len()), (vec![112, 112], 0));
        }
        assert_eq!(window.pictures.live(), 1, "the smaller copy is gone");
    }

    #[test]
    fn a_still_page_with_more_than_fits_starts_no_further_copy() {
        let mut window = Window::new();
        let tiles: Vec<_> = (0..12).map(|_| decoded(256)).collect();
        let page: Vec<_> = tiles.iter().map(|tile| (tile, 1.5)).collect();
        let (_, jobs) = window.frame(&page);
        assert_eq!(jobs.len(), 7, "running ones count too");
        window.finish(jobs);
        for _ in 0..5 {
            let (widths, jobs) = window.frame(&page);
            assert_eq!(jobs.len(), 0);
            assert_eq!(widths, [vec![768; 7], vec![0; 5]].concat());
        }
        assert_eq!(window.enlarged.started(), 7);
    }

    #[test]
    fn a_copy_goes_when_a_frame_did_not_draw_its_picture_enlarged() {
        let mut window = Window::new();
        let tiles: Vec<_> = (0..8).map(|_| decoded(256)).collect();
        let page: Vec<_> = tiles.iter().map(|tile| (tile, 1.5)).collect();
        let (_, jobs) = window.frame(&page[..7]);
        window.finish(jobs);
        assert_eq!(window.frame(&page).1.len(), 0, "full");
        // The first one is drawn at its own size, and its place is free one frame later.
        let mut other = page.clone();
        other[0].1 = 1.0;
        assert_eq!(window.frame(&other).1.len(), 0);
        let (_, jobs) = window.frame(&other);
        assert_eq!(jobs.len(), 1);
        window.finish(jobs);
        assert_eq!(window.frame(&other).0, [vec![0], vec![768; 7]].concat());
        window.frame(&[]);
        assert_eq!(window.pictures.live(), 7, "the frame before showed them");
        window.frame(&[]);
        assert_eq!(window.pictures.live(), 0);
        assert_eq!(window.frame(&page[..7]).1.len(), 7, "all the room is back");
    }

    #[test]
    fn a_copy_that_nobody_waits_for_is_thrown_away() {
        let (mut window, tile) = (Window::new(), decoded(16));
        let (_, jobs) = window.frame(&[(&tile, 4.0)]);
        window.enlarged = EnlargedPictures::default();
        window.finish(jobs);
        assert_eq!(window.pictures.live(), 0);
    }
}
