//! Keep one native subscription and one atlas image per mounted custom surface.
use super::{SvgImageCache, compute_object_fit_box};
use crate::pictures::Picture;
use crate::surface::{Mount, Provider};
use gpui::{Bounds, ContentMask, Corners, Pixels, Window, point, px, size};
use std::collections::HashMap;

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
    cache: &mut SvgImageCache,
    key: Key,
    provider: Provider,
    props: &str,
    bounds: Bounds<Pixels>,
    corners: Corners<Pixels>,
    window: &mut Window,
) {
    let slots = &mut cache.surfaces.0;
    if slots.get(&key).is_some_and(|slot| slot.props != props) {
        slots.remove(&key);
    }
    let slot = match slots.entry(key) {
        std::collections::hash_map::Entry::Occupied(e) => e.into_mut(),
        std::collections::hash_map::Entry::Vacant(e) => {
            let Some(mount) = provider.mount(props) else {
                return;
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
    if update.again {
        window.request_animation_frame();
    }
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
        window.with_content_mask(Some(ContentMask { bounds }), |window| {
            let _ = window.paint_image(dest, corners, picture.show(), 0, false);
        });
    }
}
