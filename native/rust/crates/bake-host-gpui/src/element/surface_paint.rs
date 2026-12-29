//! Keep one native subscription and one atlas image per mounted custom surface.
use super::{SvgImageCache, compute_object_fit_box};
use crate::pictures::Picture;
use crate::surface::{Mount, Provider};
use gpui::{Bounds, ContentMask, Corners, Pixels, Window, point, px, size};
use std::{cell::RefCell, collections::HashMap, rc::Rc};

type Key = (u64, u32);
struct Slot {
    props: String,
    mount: Mount,
    picture: Option<(Picture, f32, f32)>,
    fit: u8,
    seen: bool,
}

#[derive(Default)]
pub(crate) struct SurfaceCache(HashMap<Key, Slot>);

impl SurfaceCache {
    pub(super) fn begin_page(&mut self) {
        for slot in self.0.values_mut() {
            slot.seen = false;
        }
    }
    // A separate modal layer shares the page's cache and finishes the frame.
    pub(super) fn finish(&mut self) {
        self.0.retain(|_, slot| slot.seen);
    }
}

pub(super) fn paint(
    images: &Rc<RefCell<SvgImageCache>>,
    key: Key,
    provider: Provider,
    props: &str,
    bounds: Bounds<Pixels>,
    corners: Corners<Pixels>,
    window: &mut Window,
    cx: &gpui::App,
) {
    let (again, draw) = prepare(&mut images.borrow_mut(), key, provider, props, bounds);
    if again {
        window.request_animation_frame();
    }
    if let Some((dest, image)) = draw {
        window.with_content_mask(Some(ContentMask { bounds }), |window| {
            // A solid frame has no texture detail. Draw it directly even on its first paint.
            if let Some([b, g, r, a]) = image.as_bytes(0) {
                window.paint_quad(gpui::quad(
                    dest, corners, gpui::rgba(u32::from_be_bytes([*r, *g, *b, *a])),
                    gpui::Edges::all(px(0.)), gpui::transparent_black(), gpui::BorderStyle::Solid,
                ));
            } else {
                let frame = super::enlarged_paint::raster_for_size(&image, dest.size, images, window, cx);
                let _ = window.paint_image(dest, corners, frame, 0, false);
            }
        });
    }
}

type Draw = (Bounds<Pixels>, std::sync::Arc<gpui::RenderImage>);

fn prepare(
    cache: &mut SvgImageCache,
    key: Key,
    provider: Provider,
    props: &str,
    bounds: Bounds<Pixels>,
) -> (bool, Option<Draw>) {
    let slots = &mut cache.surfaces.0;
    if slots.get(&key).is_some_and(|slot| slot.props != props) {
        slots.remove(&key);
    }
    let slot = match slots.entry(key) {
        std::collections::hash_map::Entry::Occupied(e) => e.into_mut(),
        std::collections::hash_map::Entry::Vacant(e) => {
            let Some(mount) = provider.mount(props) else {
                return (false, None);
            };
            let value = serde_json::from_str::<serde_json::Value>(props).unwrap_or_default();
            let fit = match value.get("contentFit").and_then(|f| f.as_str()) {
                Some("cover") => 0,
                Some("fill") => 2,
                _ => 1,
            };
            e.insert(Slot {
                props: props.to_owned(),
                mount,
                picture: None,
                fit,
                seen: true,
            })
        }
    };
    slot.seen = true;
    let update = slot.mount.update();
    if update.clear {
        slot.picture = None;
    }
    if let Some(frame) = update.frame
        && let Some(image) = image::RgbaImage::from_raw(frame.width, frame.height, frame.bgra)
    {
        slot.picture = Some((
            cache.pictures.make(image),
            frame.width as f32,
            frame.height as f32,
        ));
    }
    if let Some((picture, width, height)) = &mut slot.picture {
        let (dx, dy, w, h) = compute_object_fit_box(
            *width,
            *height,
            bounds.size.width.into(),
            bounds.size.height.into(),
            slot.fit,
            0.5,
            0.0,
            0.5,
            0.0,
        );
        let dest = Bounds {
            origin: point(bounds.origin.x + px(dx), bounds.origin.y + px(dy)),
            size: size(px(w), px(h)),
        };
        return (update.again, Some((dest, picture.show())));
    }
    (update.again, None)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;
    use std::ffi::c_void;

    thread_local! { static CLOSES: Cell<usize> = const { Cell::new(0) }; }

    unsafe extern "C" fn open(_: *const u8, _: usize) -> *mut c_void {
        Box::into_raw(Box::new(0u8)).cast()
    }

    unsafe extern "C" fn close(raw: *mut c_void) {
        drop(unsafe { Box::from_raw(raw.cast::<u8>()) });
        CLOSES.with(|count| count.set(count.get() + 1));
    }

    unsafe extern "C" fn read(
        raw: *mut c_void, sequence: u64, ctx: *mut c_void, emit: crate::surface::Emit,
    ) -> u32 {
        let step = unsafe { &mut *raw.cast::<u8>() };
        *step += 1;
        if *step <= 2 && sequence == u64::from(*step - 1) {
            let pixel = [*step, 8, 7, 255];
            unsafe { emit(ctx, u64::from(*step), 1, 1, pixel.as_ptr(), pixel.len()) };
        }
        u32::from(*step == 1)
    }

    #[test]
    fn repaint_reuses_mount_and_replacement_and_removal_close_once() {
        let provider = Provider::linked(open, read, close);
        let mut cache = SvgImageCache::default();
        let bounds = Bounds { origin: point(px(0.), px(0.)), size: size(px(20.), px(10.)) };
        let advance = |cache: &SvgImageCache, expected: &[u8]| {
            let mut retired = Vec::new();
            cache.pictures.next_frame(|image| retired.push(image.as_bytes(0).unwrap()[0]));
            assert_eq!(retired, expected);
        };
        let draw = |cache: &mut SvgImageCache, props: &str| {
            cache.surfaces.begin_page();
            let (again, image) = prepare(cache, (1, 2), provider, props, bounds);
            cache.surfaces.finish();
            let (dest, pixels) = image.unwrap();
            (again, dest, pixels.as_bytes(0).unwrap().to_vec())
        };
        advance(&cache, &[]);
        let first = draw(&mut cache, "{}");
        assert!(first.0);
        assert_eq!(first.1.size, size(px(10.), px(10.)));
        assert_eq!(first.2, [1, 8, 7, 255]);
        advance(&cache, &[]);
        let second = draw(&mut cache, "{}");
        assert!(!second.0);
        assert_eq!(second.2, [2, 8, 7, 255]);
        advance(&cache, &[1]);
        assert_eq!(draw(&mut cache, "{}"), second);
        CLOSES.with(|count| assert_eq!(count.get(), 0));
        advance(&cache, &[]);
        let replaced = draw(&mut cache, r#"{"contentFit":"fill"}"#);
        assert_eq!(replaced.1, bounds);
        assert_eq!(replaced.2, first.2);
        advance(&cache, &[2]);
        assert_eq!(cache.pictures.live(), 1);
        CLOSES.with(|count| assert_eq!(count.get(), 1));
        cache.surfaces.begin_page();
        cache.surfaces.finish();
        advance(&cache, &[1]);
        assert_eq!(cache.pictures.live(), 0);
        drop(cache);
        CLOSES.with(|count| assert_eq!(count.get(), 2));
    }
}
