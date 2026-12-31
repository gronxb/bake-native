//! Synchronize media decoding and intrinsic image sizes with the document.
#![allow(unsafe_op_in_unsafe_fn)]
use super::BakeDesktopHost;
use super::handle::ImageEvent;
use crate::images::{
    MediaCacheEntry, SharedMediaCache, bundle_image_sizes, decode_media_from_bytes, fetch_and_decode_media,
    is_remote_url, load_source_bytes_ex,
};
use bake_core::node::Node;
use bake_core::style_keys::HANDLER_LOAD;
use bake_core::tags::VIEW_KIND_IMAGE;
use bake_jsi::JsiValue;
use std::collections::HashSet;
use std::time::{Duration, Instant};

impl BakeDesktopHost {
    /// Returns the shared thread-safe decoded media cache so `BakeGpuiRootElement` paints
    /// background-decoded `RenderImage`s without ever blocking on the UI thread.
    pub fn shared_media_cache(&self) -> SharedMediaCache {
        self.media_cache.clone()
    }

    pub fn pending_image_decodes(&self) -> usize {
        self.media_cache.pending_count()
    }

    pub fn has_active_network_or_image_work(&self) -> bool {
        self.media_cache.pending_count() > 0
            || self.state.fetch_cancels.lock().is_ok_and(|m| !m.is_empty())
            || self.state.stream_cancels.lock().is_ok_and(|m| !m.is_empty())
    }

    /// Block up to `timeout` draining background image decodes (useful for deterministic
    /// headless checks and `parity5` screenshot capture).
    pub fn wait_for_pending_images(&mut self, timeout: Duration) -> bool {
        let deadline = Instant::now() + timeout;
        loop {
            let (n, _) = self.drain_host_commands();
            if self.media_cache.pending_count() == 0 && n == 0 && !self.has_pending_host_commands() {
                return true;
            }
            if Instant::now() >= deadline {
                return self.media_cache.pending_count() == 0;
            }
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    pub(super) fn apply_decoded_image_result(&mut self, src: &str, result: &Result<(f32, f32), String>) {
        unsafe fn collect(node: *mut Node, src: &str, out: &mut Vec<u64>) {
            if node.is_null() || (*node).removed {
                return;
            }
            if (*node).effective_view_kind() == VIEW_KIND_IMAGE && (*node).image_src.as_deref() == Some(src) {
                out.push(u64::from((*node).layout_id));
            }
            for &c in &(*node).children {
                collect(c, src, out);
            }
        }
        let mut matched = Vec::new();
        unsafe { collect(self.doc.root, src, &mut matched) };
        for key in matched {
            let Some(node_ptr) = self.live_image(key, src) else { continue };
            if self
                .decoded_image_notified
                .get(&key)
                .is_some_and(|prev| prev == src)
            {
                continue;
            }
            self.decoded_image_notified.insert(key, src.to_owned());
            let has_load = (unsafe { (*node_ptr).handlers } & HANDLER_LOAD) != 0;
            if let Ok((w, h)) = *result {
                unsafe { self.doc.set_intrinsic_size(node_ptr, w, h) };
            }
            if has_load {
                let src = src.to_owned();
                self.send_image_event(match result {
                    &Ok((w, h)) => ImageEvent::Load { id: key, src, w, h },
                    Err(msg) => ImageEvent::Error { id: key, src, msg: msg.clone() },
                });
            }
        }
    }

    /// Tells the page, and returns whether that changed the document. Without a runtime the event
    /// waits for the first commit that has one.
    pub(super) fn send_image_event(&mut self, event: ImageEvent) -> bool {
        let Some(rt) = &self.runtime else {
            self.early_images.push(event);
            return false;
        };
        let ev_type = match &event {
            ImageEvent::Load { .. } => "load",
            ImageEvent::Error { .. } => "error",
        };
        let (id, src, payload) = match event {
            ImageEvent::Load { id, src, w, h } => (
                id,
                src,
                vec![
                    ("naturalWidth".to_owned(), JsiValue::Number(f64::from(w))),
                    ("naturalHeight".to_owned(), JsiValue::Number(f64::from(h))),
                ],
            ),
            ImageEvent::Error { id, src, msg } => (id, src, vec![("error".to_owned(), JsiValue::String(msg))]),
        };
        self.live_image(id, &src)
            .is_some_and(|node| rt.dispatch_event(node, ev_type, 0.0, Some(&JsiValue::Object(payload))))
    }

    pub(super) fn live_image(&self, id: u64, src: &str) -> Option<*mut Node> {
        let node = self.live_node(id)?;
        let image = unsafe { &*node };
        (image.effective_view_kind() == VIEW_KIND_IMAGE && image.image_src.as_deref() == Some(src))
            .then_some(node)
    }

    fn spawn_async_media_decode(&self, src: String) {
        if self.media_cache.mark_pending_if_absent(&src).is_some() {
            return;
        }
        let cache = self.media_cache.clone();
        let base_dir = self.bundle_dir.clone();
        let handle = self.state.host_handle.clone();
        std::thread::spawn(move || match fetch_and_decode_media(&src, base_dir.as_deref()) {
            Ok(media) => {
                let nat = media.natural_size();
                cache.set_ready(&src, media);
                handle.notify_image_decoded(src, Ok(nat));
            }
            Err(err) => {
                cache.set_failed(&src, err.clone());
                handle.notify_image_decoded(src, Err(err));
            }
        });
    }

    /// A painter wants to show images that the cache has thrown out.
    pub(crate) fn load_images_again(&self, srcs: Vec<String>) {
        for src in srcs {
            self.spawn_async_media_decode(src);
        }
    }

    pub(super) fn sync_images(&mut self) -> Vec<ImageEvent> {
        unsafe fn walk(
            node: *mut Node,
            imgs: &mut Vec<(*mut Node, Option<String>)>,
            bg_urls: &mut Vec<String>,
        ) {
            if node.is_null() || (*node).removed {
                return;
            }
            if (*node).effective_view_kind() == VIEW_KIND_IMAGE {
                imgs.push((node, (*node).image_src.as_deref().map(ToOwned::to_owned)));
            }
            if let Some((url, _)) = &(*node).applied.background_image {
                if !url.is_empty() {
                    bg_urls.push(url.clone());
                }
            }
            for &c in &(*node).children {
                walk(c, imgs, bg_urls);
            }
        }
        let mut nodes = Vec::new();
        let mut bg_urls = Vec::new();
        unsafe { walk(self.doc.root, &mut nodes, &mut bg_urls) };
        let live: HashSet<u64> = nodes.iter().map(|&(n, _)| unsafe { u64::from((*n).layout_id) }).collect();
        self.synced_images.retain(|k, _| live.contains(k));
        self.decoded_image_notified.retain(|k, _| live.contains(k));

        for bg_url in bg_urls {
            if is_remote_url(&bg_url) && self.media_cache.get(&bg_url).is_none() {
                self.spawn_async_media_decode(bg_url);
            }
        }

        let mut events = Vec::new();
        for (node_ptr, src_opt) in nodes {
            let key = unsafe { u64::from((*node_ptr).layout_id) };
            let Some(src) = src_opt else {
                self.synced_images.remove(&key);
                self.decoded_image_notified.remove(&key);
                continue;
            };
            if self.synced_images.get(&key).is_some_and(|prev| prev == &src) {
                continue;
            }
            self.synced_images.insert(key, src.clone());
            self.decoded_image_notified.remove(&key);
            let has_load = (unsafe { (*node_ptr).handlers } & HANDLER_LOAD) != 0;

            if let (Some(dir), Some(file)) = (self.bundle_dir.as_deref(), src.strip_prefix("asset://")) {
                let sizes = self
                    .bundle_image_sizes
                    .get_or_insert_with(|| bundle_image_sizes(dir));
                if let Some(&(w, h)) = sizes.get(file.trim_start_matches('/')) {
                    unsafe { self.doc.set_intrinsic_size(node_ptr, w, h) };
                }
            }

            if let Some(entry) = self.media_cache.get(&src) {
                match entry {
                    MediaCacheEntry::Ready(media) => {
                        let (nw, nh) = media.natural_size();
                        self.decoded_image_notified.insert(key, src.clone());
                        unsafe { self.doc.set_intrinsic_size(node_ptr, nw, nh) };
                        if has_load {
                            events.push(ImageEvent::Load {
                                id: key, src,
                                w: nw,
                                h: nh,
                            });
                        }
                    }
                    MediaCacheEntry::Failed(msg) => {
                        self.decoded_image_notified.insert(key, src.clone());
                        if has_load {
                            events.push(ImageEvent::Error { id: key, src, msg });
                        }
                    }
                    MediaCacheEntry::Pending => {}
                }
                continue;
            }

            let inline_svg = src.trim().to_ascii_lowercase().starts_with("data:image/svg+xml");
            if inline_svg {
                match load_source_bytes_ex(&src, self.bundle_dir.as_deref(), false)
                    .and_then(|bytes| decode_media_from_bytes(&bytes))
                {
                    Ok(media) => {
                        let (nw, nh) = media.natural_size();
                        self.media_cache.set_ready(&src, media);
                        self.decoded_image_notified.insert(key, src.clone());
                        unsafe { self.doc.set_intrinsic_size(node_ptr, nw, nh) };
                        if has_load {
                            events.push(ImageEvent::Load {
                                id: key, src,
                                w: nw,
                                h: nh,
                            });
                        }
                    }
                    Err(msg) => {
                        self.media_cache.set_failed(&src, msg.clone());
                        self.decoded_image_notified.insert(key, src.clone());
                        if has_load {
                            events.push(ImageEvent::Error { id: key, src, msg });
                        }
                    }
                }
            } else {
                self.spawn_async_media_decode(src);
            }
        }
        events
    }
}
