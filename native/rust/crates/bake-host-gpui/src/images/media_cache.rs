//! The decoded images of a host, shared between its decoding threads and the windows that paint
//! them.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, Weak};

use smallvec::SmallVec;

use super::DecodedMedia;

/// Above this many, images go: the one not used for the longest time first, and none that a window
/// shows.
const LIMIT: usize = 256;

#[derive(Debug, Clone)]
pub enum MediaCacheEntry {
    Pending,
    Ready(DecodedMedia),
    Failed(String),
}

impl MediaCacheEntry {
    pub(super) fn for_paint(self, src: &str, redraw: impl FnOnce()) -> Option<DecodedMedia> {
        match self {
            Self::Ready(media) => Some(media),
            // A bundle decode may finish after paint but before Hermes starts
            // draining host events. Don't leave a held frame missing the asset.
            Self::Pending if src.starts_with("asset://") => {
                redraw();
                None
            }
            Self::Pending | Self::Failed(_) => None,
        }
    }
}

/// A window that paints images: the number of its frames.
#[derive(Debug, Default)]
pub(crate) struct Viewer(Arc<AtomicU64>);

impl Viewer {
    pub fn start_frame(&self) {
        self.0.fetch_add(1, Ordering::Relaxed);
    }
}

#[derive(Debug)]
struct Slot {
    entry: MediaCacheEntry,
    last_used: u64,
    /// Which windows asked for it, and in which of their frames.
    viewers: SmallVec<[(Weak<AtomicU64>, u64); 1]>,
}

impl Slot {
    /// A frame that has just begun has not asked for its images yet, so the one before it counts too.
    fn on_screen(&self) -> bool {
        self.viewers.iter().any(|(viewer, seen)| {
            viewer
                .upgrade()
                .is_some_and(|frame| frame.load(Ordering::Relaxed) <= seen + 1)
        })
    }
}

#[derive(Debug, Default)]
struct Images {
    slots: HashMap<String, Slot>,
    clock: u64,
}

impl Images {
    fn put(&mut self, src: &str, entry: MediaCacheEntry) -> &mut Slot {
        self.clock += 1;
        let last_used = self.clock;
        match self.slots.get_mut(src) {
            Some(slot) => {
                slot.entry = entry;
                slot.last_used = last_used;
            }
            None => {
                let slot = Slot {
                    entry,
                    last_used,
                    viewers: SmallVec::new(),
                };
                self.slots.insert(src.to_owned(), slot);
            }
        }
        self.make_room(src);
        self.slots.get_mut(src).expect("the new image stays")
    }

    /// What is still loading stays too: its thread would only bring it back.
    fn make_room(&mut self, new: &str) {
        while self.slots.len() > LIMIT {
            let oldest = self
                .slots
                .iter()
                .filter(|(src, slot)| {
                    *src != new
                        && !matches!(slot.entry, MediaCacheEntry::Pending)
                        && !slot.on_screen()
                })
                .min_by_key(|(_, slot)| slot.last_used)
                .map(|(src, _)| src.clone());
            let Some(oldest) = oldest else { return };
            self.slots.remove(&oldest);
        }
    }
}

/// Thread-safe async decoded-media store shared between `BakeDesktopHost` (background workers)
/// and `SvgImageCache` / `BakeGpuiRootElement` (GPU paint thread).
#[derive(Debug, Clone, Default)]
pub struct SharedMediaCache {
    inner: Arc<Mutex<Images>>,
}

impl SharedMediaCache {
    pub fn get(&self, src: &str) -> Option<MediaCacheEntry> {
        Some(self.inner.lock().ok()?.slots.get(src)?.entry.clone())
    }

    /// The same for a painter: while its window shows the image, the image stays.
    pub(super) fn get_for(&self, src: &str, viewer: &Viewer) -> Option<MediaCacheEntry> {
        let mut images = self.inner.lock().ok()?;
        let images = &mut *images;
        let slot = images.slots.get_mut(src)?;
        images.clock += 1;
        slot.last_used = images.clock;
        let frame = viewer.0.load(Ordering::Relaxed);
        match slot
            .viewers
            .iter_mut()
            .find(|(known, _)| known.as_ptr() == Arc::as_ptr(&viewer.0))
        {
            Some((_, seen)) => *seen = frame,
            None => {
                slot.viewers.retain(|(known, _)| known.strong_count() > 0);
                slot.viewers.push((Arc::downgrade(&viewer.0), frame));
            }
        }
        Some(slot.entry.clone())
    }

    pub fn mark_pending_if_absent(&self, src: &str) -> Option<MediaCacheEntry> {
        let mut images = self.inner.lock().ok()?;
        if let Some(slot) = images.slots.get(src) {
            return Some(slot.entry.clone());
        }
        images.put(src, MediaCacheEntry::Pending);
        None
    }

    pub fn set_ready(&self, src: &str, media: DecodedMedia) {
        if let Ok(mut images) = self.inner.lock() {
            images.put(src, MediaCacheEntry::Ready(media));
        }
    }

    pub fn set_failed(&self, src: &str, err: String) {
        if let Ok(mut images) = self.inner.lock() {
            images.put(src, MediaCacheEntry::Failed(err));
        }
    }

    pub fn pending_count(&self) -> usize {
        self.inner
            .lock()
            .map(|images| {
                images
                    .slots
                    .values()
                    .filter(|slot| matches!(slot.entry, MediaCacheEntry::Pending))
                    .count()
            })
            .unwrap_or(0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn icon() -> DecodedMedia {
        DecodedMedia::Svg {
            xml: "<svg/>".into(),
            natural_w: 24.0,
            natural_h: 16.0,
        }
    }

    fn load(cache: &SharedMediaCache, names: std::ops::Range<usize>) {
        for i in names {
            cache.set_ready(&i.to_string(), icon());
        }
    }

    fn frame(cache: &SharedMediaCache, viewer: &Viewer, shown: &[&str]) {
        viewer.start_frame();
        for src in shown {
            cache.get_for(src, viewer);
        }
    }

    #[test]
    fn held_frame_redraws_only_until_a_bundled_image_resolves() {
        let cache = SharedMediaCache::default();
        let local = "asset://shoe.svg";
        let remote = "https://example.org/photo.jpg";
        cache.mark_pending_if_absent(local);
        cache.mark_pending_if_absent(remote);
        let mut redraws = 0;
        let mut paint = |src: &str| cache.get(src).unwrap().for_paint(src, || redraws += 1);
        assert!(paint(local).is_none());
        assert!(paint(remote).is_none());
        cache.set_ready(local, icon());
        assert_eq!(paint(local).unwrap().natural_size(), (24.0, 16.0));
        cache.set_failed(local, "file removed".into());
        assert!(paint(local).is_none());
        assert_eq!(redraws, 1);
    }

    #[test]
    fn the_images_not_used_for_the_longest_time_go_first() {
        let cache = SharedMediaCache::default();
        load(&cache, 0..LIMIT);
        let viewer = Viewer::default();
        frame(&cache, &viewer, &["0"]);
        frame(&cache, &viewer, &[]);
        frame(&cache, &viewer, &[]);
        load(&cache, LIMIT..LIMIT + 2);
        let gone: Vec<_> = (0..LIMIT + 2)
            .filter(|i| cache.get(&i.to_string()).is_none())
            .collect();
        assert_eq!(gone, [1, 2]);
    }

    #[test]
    fn an_image_that_the_last_frame_of_any_window_used_stays() {
        let cache = SharedMediaCache::default();
        cache.set_ready("first", icon());
        cache.set_ready("second", icon());
        let (first, second) = (Viewer::default(), Viewer::default());
        frame(&cache, &first, &["first"]);
        frame(&cache, &second, &["second"]);
        // The first window goes on, the other one has nothing new to paint.
        for i in 0..4 {
            load(&cache, i * 300..(i + 1) * 300);
            frame(&cache, &first, &["first"]);
        }
        assert!(cache.get("first").is_some() && cache.get("second").is_some());
        // Also in the middle of a frame that has not come to it yet.
        first.start_frame();
        load(&cache, 0..300);
        assert!(cache.get("first").is_some());
        // Not shown any more, and a closed window.
        first.start_frame();
        drop(second);
        load(&cache, 300..600);
        assert!(cache.get("first").is_none() && cache.get("second").is_none());
    }

    #[test]
    fn more_images_on_screen_than_the_limit_all_stay() {
        let cache = SharedMediaCache::default();
        let names: Vec<_> = (0..LIMIT + 50).map(|i| i.to_string()).collect();
        let shown: Vec<_> = names.iter().map(String::as_str).collect();
        let viewer = Viewer::default();
        for src in &shown {
            cache.mark_pending_if_absent(src);
        }
        frame(&cache, &viewer, &shown);
        for src in &shown {
            cache.set_ready(src, icon());
        }
        assert!(shown.iter().all(|src| cache.get(src).is_some()));
    }
}
