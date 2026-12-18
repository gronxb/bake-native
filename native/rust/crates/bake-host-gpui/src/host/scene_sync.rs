//! Viewport sync, media/image decode coordination, commit & virtual-list sync, scene building,
//! accessibility tree, timers/rAFs/motion ticks, and diagnostics.

#![allow(unsafe_op_in_unsafe_fn)]

use std::collections::{HashMap, HashSet};
use std::time::{Duration, Instant};

use bake_core::doc::CommitStats;
use bake_core::node::Node;
use bake_core::style_keys::{HANDLER_LIST_BIND_ONLY, HANDLER_LOAD};
use bake_core::tags::{VIEW_KIND_IMAGE, VIEW_KIND_LIST};
use bake_jsi::JsiValue;

use crate::a11y::{A11yAnnouncement, DesktopA11yNode, build_desktop_a11y_tree};
use crate::images::{
    MediaCacheEntry, SharedMediaCache, bundle_image_sizes, decode_media_from_bytes,
    fetch_and_decode_media, is_remote_url, load_source_bytes_ex,
};
use crate::scene::{
    SceneFrame, build_modal_overlay_scene, build_scene_frame, build_scene_frame_split,
    collect_chrome_from_doc,
};
use crate::virtual_list::{GpuiListConfig, GpuiVirtualListState, SlotEvent};

use super::BakeDesktopHost;
use super::handle::ImageEvent;

impl BakeDesktopHost {
    pub fn set_viewport(&mut self, w: f32, h: f32, dpr: f32) {
        let changed = (self.doc.viewport_w - w).abs() > 0.5
            || (self.doc.viewport_h - h).abs() > 0.5
            || (self.doc.dpr - dpr).abs() > 0.01;
        self.doc.viewport_w = w;
        self.doc.viewport_h = h;
        self.doc.dpr = dpr;
        if let Some(rt) = &self.runtime {
            rt.update_viewport(w, h, dpr);
        }
        if changed || !self.visual_viewport_emitted {
            self.emit_visual_viewport();
        }
        if changed {
            self.dispatch_or_queue_host_event("resize", bake_jsi::JsiValue::Null);
        }
    }

    /// Returns the shared thread-safe decoded media cache so `BakeGpuiRootElement` paints
    /// background-decoded `RenderImage`s without ever blocking on the UI thread.
    pub fn shared_media_cache(&self) -> SharedMediaCache {
        self.media_cache.clone()
    }

    pub fn set_async_images(&mut self, enabled: bool) {
        self.async_images = enabled;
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
        unsafe fn collect(node: *mut Node, src: &str, out: &mut Vec<*mut Node>) {
            if node.is_null() || (*node).removed {
                return;
            }
            if (*node).effective_view_kind() == VIEW_KIND_IMAGE
                && (*node).image_src.as_deref() == Some(src)
            {
                out.push(node);
            }
            for &c in &(*node).children {
                collect(c, src, out);
            }
        }
        let mut matched = Vec::new();
        unsafe { collect(self.doc.root, src, &mut matched) };
        for node_ptr in matched {
            let key = node_ptr as usize;
            if self
                .decoded_image_notified
                .get(&key)
                .is_some_and(|prev| prev == src)
            {
                continue;
            }
            self.decoded_image_notified.insert(key, src.to_owned());
            let has_load = (unsafe { (*node_ptr).handlers } & HANDLER_LOAD) != 0;
            match result {
                Ok((nw, nh)) => {
                    unsafe { self.doc.set_intrinsic_size(node_ptr, *nw, *nh) };
                    if has_load {
                        if let Some(rt) = &self.runtime {
                            let payload = JsiValue::Object(vec![
                                ("naturalWidth".to_owned(), JsiValue::Number(*nw as f64)),
                                ("naturalHeight".to_owned(), JsiValue::Number(*nh as f64)),
                            ]);
                            rt.dispatch_event(node_ptr, "load", 0.0, Some(&payload));
                        }
                    }
                }
                Err(msg) => {
                    if has_load {
                        if let Some(rt) = &self.runtime {
                            let payload = JsiValue::Object(vec![
                                ("error".to_owned(), JsiValue::String(msg.clone())),
                            ]);
                            rt.dispatch_event(node_ptr, "error", 0.0, Some(&payload));
                        }
                    }
                }
            }
        }
    }

    fn spawn_async_media_decode(&self, src: String) {
        if self.media_cache.mark_pending_if_absent(&src).is_some() {
            return;
        }
        let cache = self.media_cache.clone();
        let base_dir = self.bundle_dir.clone();
        let handle = self.state.host_handle.clone();
        std::thread::spawn(move || {
            match fetch_and_decode_media(&src, base_dir.as_deref()) {
                Ok(media) => {
                    let nat = media.natural_size();
                    cache.set_ready(&src, media);
                    handle.notify_image_decoded(src, Ok(nat));
                }
                Err(err) => {
                    cache.set_failed(&src, err.clone());
                    handle.notify_image_decoded(src, Err(err));
                }
            }
        });
    }

    fn sync_images(&mut self) -> Vec<ImageEvent> {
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
            if let Some(mask_url) = (*node).css_computed.as_deref().and_then(|c| c.bg.mask.url()) {
                if !mask_url.is_empty() {
                    bg_urls.push(mask_url);
                }
            }
            for &c in &(*node).children {
                walk(c, imgs, bg_urls);
            }
        }
        let mut nodes = Vec::new();
        let mut bg_urls = Vec::new();
        unsafe { walk(self.doc.root, &mut nodes, &mut bg_urls) };
        let live: HashSet<usize> = nodes.iter().map(|&(n, _)| n as usize).collect();
        self.synced_images.retain(|k, _| live.contains(k));
        self.decoded_image_notified.retain(|k, _| live.contains(k));

        for bg_url in bg_urls {
            if is_remote_url(&bg_url) && self.media_cache.get(&bg_url).is_none() {
                self.spawn_async_media_decode(bg_url);
            }
        }

        let mut events = Vec::new();
        for (node_ptr, src_opt) in nodes {
            let key = node_ptr as usize;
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
                let sizes = self.bundle_image_sizes.get_or_insert_with(|| bundle_image_sizes(dir));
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
                            events.push(ImageEvent::Load { node: node_ptr, w: nw, h: nh });
                        }
                    }
                    MediaCacheEntry::Failed(msg) => {
                        self.decoded_image_notified.insert(key, src.clone());
                        if has_load {
                            events.push(ImageEvent::Error { node: node_ptr, msg });
                        }
                    }
                    MediaCacheEntry::Pending => {}
                }
                continue;
            }

            let inline_svg = src.trim().to_ascii_lowercase().starts_with("data:image/svg+xml");
            if !self.async_images || inline_svg {
                match load_source_bytes_ex(&src, self.bundle_dir.as_deref(), !self.async_images)
                    .and_then(|bytes| decode_media_from_bytes(&bytes))
                {
                    Ok(media) => {
                        let (nw, nh) = media.natural_size();
                        self.media_cache.set_ready(&src, media);
                        self.decoded_image_notified.insert(key, src.clone());
                        unsafe { self.doc.set_intrinsic_size(node_ptr, nw, nh) };
                        if has_load {
                            events.push(ImageEvent::Load { node: node_ptr, w: nw, h: nh });
                        }
                    }
                    Err(msg) => {
                        self.media_cache.set_failed(&src, msg.clone());
                        self.decoded_image_notified.insert(key, src.clone());
                        if has_load {
                            events.push(ImageEvent::Error { node: node_ptr, msg });
                        }
                    }
                }
            } else {
                self.spawn_async_media_decode(src);
            }
        }
        events
    }

    pub fn commit_current(&mut self) -> CommitStats {
        let w = self.doc.viewport_w;
        let h = self.doc.viewport_h;
        let mut last_stats = CommitStats::default();
        for pass in 0..3 {
            let img_events = self.sync_images();
            last_stats = unsafe { self.doc.commit(w, h) };
            let list_mutated = self.sync_virtual_lists();
            if img_events.is_empty() && !list_mutated {
                break;
            }
            let Some(rt) = &self.runtime else {
                break;
            };
            let mut mutated = list_mutated;
            for ev in img_events {
                match ev {
                    ImageEvent::Load { node, w: nw, h: nh } => {
                        let payload = JsiValue::Object(vec![
                            ("naturalWidth".to_owned(), JsiValue::Number(nw as f64)),
                            ("naturalHeight".to_owned(), JsiValue::Number(nh as f64)),
                        ]);
                        if rt.dispatch_event(node, "load", 0.0, Some(&payload)) {
                            mutated = true;
                        }
                    }
                    ImageEvent::Error { node, msg } => {
                        let payload = JsiValue::Object(vec![
                            ("error".to_owned(), JsiValue::String(msg)),
                        ]);
                        if rt.dispatch_event(node, "error", 0.0, Some(&payload)) {
                            mutated = true;
                        }
                    }
                }
            }
            if !mutated || pass == 2 {
                last_stats = unsafe { self.doc.commit(w, h) };
                let _ = self.sync_virtual_lists();
                break;
            }
        }
        self.clamp_root_scroll();
        // Handing focus back runs the page's blur and focus handlers, which may change the page.
        if self.return_focus_after_sheet() {
            last_stats = unsafe { self.doc.commit(w, h) };
            let _ = self.sync_virtual_lists();
        }
        // Focus the page moved itself (`element.focus()`, `blur()`, a dialog handing it back)
        // reaches its blur and focus handlers too, which may change the page.
        if self.report_focus() {
            last_stats = unsafe { self.doc.commit(w, h) };
            let _ = self.sync_virtual_lists();
        }
        if let Some(tree) = self.a11y_tree() {
            self.a11y_tracker.observe(&tree);
        }
        last_stats
    }

    fn clamp_root_scroll(&mut self) {
        let root = self.doc.root;
        if root.is_null() {
            return;
        }
        unsafe {
            let content_h = self.doc.content_height();
            let max_y = (content_h.round() - self.doc.viewport_h).max(0.0);
            let cur_y = (*root).scroll_y;
            if cur_y > max_y + 0.01 || cur_y < 0.0 {
                let clamped_y = cur_y.clamp(0.0, max_y);
                let cur_x = (*root).scroll_x;
                self.doc.set_scroll_offset(root, cur_x, clamped_y);
            }
        }
    }

    /// Synchronize every live `<List>` (`VIEW_KIND_LIST`) with `GpuiVirtualListState`, apply
    /// programmatic `scrollTo`, measure dynamic Taffy slot heights, report exact slot `(row, x, y)`
    /// and virtual content size back to `bake-core`, and dispatch any `(Bind | Unbind)` events.
    /// Returns `true` if any slot event mutated the JS document and requires another commit pass.
    pub fn sync_virtual_lists(&mut self) -> bool {
        unsafe fn collect_lists(node: *mut Node, out: &mut Vec<*mut Node>) {
            if node.is_null() || (*node).removed {
                return;
            }
            if (*node).effective_view_kind() == VIEW_KIND_LIST {
                out.push(node);
            }
            for &c in &(*node).children {
                collect_lists(c, out);
            }
        }

        let mut list_nodes = Vec::new();
        unsafe { collect_lists(self.doc.root, &mut list_nodes) };

        // Prune removed `<List>` nodes so freed addresses can never collide with stale state.
        let live_keys: HashSet<usize> = list_nodes.iter().map(|&p| p as usize).collect();
        self.virtual_lists.retain(|k, _| live_keys.contains(k));

        let mut pending_dispatches: Vec<(*mut Node, u32, Vec<SlotEvent>)> = Vec::new();

        for node in list_nodes {
            unsafe {
                let count = (*node).computed.list_item_count as usize;
                let item_h = (*node).computed.list_item_height;
                let horiz = (*node).computed.list_horizontal;
                let flags = (*node).computed.list_flags;
                let cfg = GpuiListConfig::from_node_fields(count, item_h, horiz, flags);
                let frame = (*node).applied.frame.unwrap_or_default();
                let vp_len = if horiz { frame.w } else { frame.h };
                let pool = (*node).children.len();
                let key = node as usize;

                let is_new = !self.virtual_lists.contains_key(&key);
                let vl = self
                    .virtual_lists
                    .entry(key)
                    .or_insert_with(|| GpuiVirtualListState::new_with_config(cfg, pool));

                let mut events = Vec::new();

                // C2: Measure currently bound slots BEFORE applying any scroll/config rebinding so
                // Taffy frames always belong to the row currently rendered in each slot (never
                // poisoning a newly bound row with the previous row's height).
                if vl.dynamic_height && vp_len > 0.0 {
                    let mut any_resized = false;
                    for (slot_idx, &slot_child) in (*node).children.iter().enumerate() {
                        if let Some(row) = vl.slot_to_row.get(slot_idx).copied().flatten() {
                            if row < vl.item_count {
                                let sf = (*slot_child).applied.frame.unwrap_or_default();
                                let measured = if horiz { sf.w } else { sf.h };
                                if measured > 0.0 && vl.update_measured_size(row, measured, vp_len) {
                                    any_resized = true;
                                }
                            }
                        }
                    }
                    if any_resized {
                        events.extend(vl.rebind_window(vp_len));
                    }
                }

                // M4: Apply prepend-at-index-0 height shift before syncing `item_count`.
                if let Some((seq, delta)) = bake_core::node::parse_list_prepend_attr(node) {
                    if seq != vl.last_prepend_seq {
                        vl.last_prepend_seq = seq;
                        events.extend(vl.apply_prepend(delta as usize, vp_len));
                    }
                }

                // M2: Detect programmatic `bake_node_scroll_to` (including pre-first-commit non-zero scroll).
                let node_scroll = if horiz { (*node).scroll_x } else { (*node).scroll_y };
                let scroll_changed = if is_new {
                    node_scroll.abs() > 1e-3
                } else {
                    (node_scroll - vl.last_synced_scroll).abs() > 1e-3
                };
                if scroll_changed {
                    events.extend(vl.scroll_to(node_scroll, vp_len));
                }

                events.extend(vl.sync_config_with_viewport(cfg, pool, vp_len));

                // C4: Apply dynamic `ListHandle.scrollToIndex` command using exact measured heights.
                if let Some((seq, index, _animated)) = bake_core::node::parse_list_scroll_index_attr(node) {
                    if seq != vl.last_scroll_index_seq {
                        vl.last_scroll_index_seq = seq;
                        events.extend(vl.scroll_to_index(index as usize, vp_len));
                    }
                }

                // Sync virtual content size, clamped scroll offset, and exact bound/unbound slot
                // coordinates back to `bake-core` for layout dump, a11y frames, and hit-testing.
                let (cw, ch) = vl.content_extent(frame.w, frame.h);
                self.doc.set_list_content_size(node, cw, ch);
                let (sx, sy) = if horiz { (vl.scroll_offset, 0.0) } else { (0.0, vl.scroll_offset) };
                self.doc.set_scroll_offset(node, sx, sy);
                vl.last_synced_scroll = vl.scroll_offset;

                let slots = (*node).children.clone();
                for (slot_idx, slot) in slots.into_iter().enumerate() {
                    match vl.slot_to_row.get(slot_idx).copied().flatten() {
                        Some(row) => {
                            let (cx, cy) = vl
                                .slot_content_offset(slot_idx, vp_len)
                                .unwrap_or((0.0, row as f32 * vl.item_height));
                            self.doc
                                .set_list_slot_layout(slot, u32::try_from(row).ok(), cx, cy);
                        }
                        None => {
                            self.doc.set_list_slot_layout(slot, None, 0.0, 0.0);
                        }
                    }
                }

                if !events.is_empty() {
                    pending_dispatches.push((node, (*node).handlers, events));
                }
            }
        }

        let mut mutated = false;
        if let Some(rt) = &self.runtime {
            for (node, handlers, events) in pending_dispatches {
                let bind_only = (handlers & HANDLER_LIST_BIND_ONLY) != 0;
                for ev in events {
                    match ev {
                        SlotEvent::Bind { slot_index, row_pos } => {
                            let packed = (slot_index as f64) * 16777216.0 + (row_pos as f64);
                            if rt.dispatch_event(node, "bind", packed, None) {
                                mutated = true;
                            }
                        }
                        SlotEvent::Unbind { slot_index } if !bind_only => {
                            if rt.dispatch_event(node, "unbind", slot_index as f64, None) {
                                mutated = true;
                            }
                        }
                        SlotEvent::Unbind { .. } => {}
                    }
                }
            }
        }
        mutated
    }

    pub fn build_scene(&mut self, w: f32, h: f32, dpr: f32) -> SceneFrame {
        if (self.doc.viewport_w - w).abs() > 0.5 || (self.doc.viewport_h - h).abs() > 0.5 {
            self.set_viewport(w, h, dpr);
        }
        self.commit_current();
        unsafe { build_scene_frame(&self.doc, &self.virtual_lists, &self.text_edits) }
    }

    /// Build the page scene, omitting modal top-layer overlays when `include_modal_overlays` is false.
    pub fn build_scene_split(
        &mut self,
        w: f32,
        h: f32,
        dpr: f32,
        include_modal_overlays: bool,
    ) -> SceneFrame {
        if (self.doc.viewport_w - w).abs() > 0.5 || (self.doc.viewport_h - h).abs() > 0.5 {
            self.set_viewport(w, h, dpr);
        }
        self.commit_current();
        unsafe {
            build_scene_frame_split(
                &self.doc,
                &self.virtual_lists,
                &self.text_edits,
                include_modal_overlays,
            )
        }
    }

    /// Build the full-window modal overlay scene spanning `(0, 0, win_w, win_h)` above GPUI chrome.
    pub fn build_modal_scene(&mut self, win_w: f32, win_h: f32) -> SceneFrame {
        let [top, right, bottom, left] = self.modal_insets;
        self.doc.set_modal_viewport(win_w, win_h, top, right, bottom, left);
        self.commit_current();
        unsafe {
            build_modal_overlay_scene(
                &self.doc,
                &self.virtual_lists,
                &self.text_edits,
                win_w,
                win_h,
            )
        }
    }

    pub fn has_visible_native_header(&self) -> bool {
        !unsafe { collect_chrome_from_doc(&self.doc) }.0.is_empty()
    }

    pub fn set_external_chrome(&mut self, external_header: bool, external_tabbar: bool) {
        unsafe {
            self.doc.set_external_chrome(external_header, external_tabbar);
        }
    }

    pub fn chrome_headers(&self) -> Vec<crate::scene::HeaderPaint> {
        unsafe { collect_chrome_from_doc(&self.doc) }.0
    }

    pub fn chrome_tab_bars(&self) -> Vec<crate::scene::TabBarPaint> {
        unsafe { collect_chrome_from_doc(&self.doc) }.1
    }

    // ---- Desktop Accessibility (a11y) API ----

    /// Build the current desktop semantic accessibility tree.
    pub fn a11y_tree(&self) -> Option<DesktopA11yNode> {
        let mut tree = unsafe { build_desktop_a11y_tree(&self.doc) }?;
        if self.a11y_options_open != 0 {
            crate::a11y::select_menu::attach_options_menu(&mut tree, self.a11y_options_open);
        }
        Some(tree)
    }

    /// The accessibility tree as a window shows it with the page `page_top` below the window's
    /// top (a title strip above it). A modal dialog, and what is shown above it, is drawn in a
    /// layer of its own over the whole window, from the window's top
    /// ([`Self::separate_modal_layer`]): those nodes are moved so that, placed like the page's,
    /// they are where that layer shows them.
    pub fn a11y_tree_in_window(&self, page_top: f32) -> Option<DesktopA11yNode> {
        let mut tree = self.a11y_tree()?;
        if self.separate_modal_layer() && page_top != 0.0 {
            let entries = &self.doc.overlays.entries;
            let first_modal = entries
                .iter()
                .position(|e| e.is_modal)
                .unwrap_or(entries.len());
            for entry in &entries[first_modal..] {
                crate::a11y::sheet::move_subtree_by(
                    &mut tree,
                    crate::a11y::node_key_of(entry.node as usize),
                    0.0,
                    -page_top,
                );
            }
        }
        Some(tree)
    }

    /// Serialize the current desktop accessibility tree as JSON.
    pub fn a11y_tree_json(&self) -> String {
        self.a11y_tree()
            .map(|t| t.to_json_value().to_string())
            .unwrap_or_else(|| "null".to_owned())
    }

    /// Recorded `aria-live` announcements observed across commits.
    pub fn a11y_announcements(&self) -> &[A11yAnnouncement] {
        &self.a11y_tracker.announcements
    }

    // ---- Timers, rAFs, CSS motion & diagnostics ----

    pub fn flush_due_timers(&mut self) -> usize {
        let now = self.state.now_ms();
        let mut fired = 0;
        let mut due = Vec::new();
        let mut remaining = Vec::new();
        for mut t in self.state.timers.drain(..) {
            if t.fire_at_ms <= now {
                due.push(t.id);
                if t.repeat {
                    t.fire_at_ms = now + t.delay_ms.max(1.0);
                    remaining.push(t);
                }
            } else {
                remaining.push(t);
            }
        }
        self.state.timers = remaining;
        if let Some(rt) = &self.runtime {
            for id in due {
                rt.fire_timer(id);
                fired += 1;
            }
        }
        fired
    }

    pub fn flush_rafs(&mut self) -> usize {
        let now = self.state.now_ms();
        let rafs: Vec<u32> = std::mem::take(&mut self.state.rafs);
        let count = rafs.len();
        if let Some(rt) = &self.runtime {
            for id in rafs {
                rt.fire_raf(id, now);
            }
        }
        count
    }

    /// Advance CSS transitions and `@keyframes` animations to the host's monotonic clock,
    /// dispatching `transitionend`/`animationend` events and committing visual updates.
    pub fn tick_motion(&mut self) -> u32 {
        if self.doc.motion.is_empty() {
            return 0;
        }
        let now = self.state.now_ms();
        let completions = unsafe { self.doc.tick_motion(now) };
        self.commit_current();
        if !completions.is_empty() {
            if let Some(rt) = &self.runtime {
                for c in &completions {
                    let ev_type = if c.is_animation {
                        "animationend"
                    } else {
                        "transitionend"
                    };
                    let extra = JsiValue::String(c.name.clone());
                    rt.dispatch_event(c.node, ev_type, c.elapsed_ms, Some(&extra));
                }
            }
            self.commit_current();
        }
        self.doc.motion.active_count()
    }

    pub fn has_active_motion(&self) -> bool {
        !self.doc.motion.is_empty()
    }

    pub fn has_pending_rafs(&self) -> bool {
        !self.state.rafs.is_empty()
    }

    pub fn has_pending_timers_or_rafs(&self) -> bool {
        !self.state.timers.is_empty() || !self.state.rafs.is_empty()
    }

    pub fn ms_until_next_timer(&self) -> Option<f64> {
        if self.state.timers.is_empty() {
            return None;
        }
        let now = self.state.now_ms();
        self.state
            .timers
            .iter()
            .map(|t| (t.fire_at_ms - now).max(0.0))
            .fold(None, |acc: Option<f64>, v| Some(acc.map_or(v, |a| a.min(v))))
    }

    /// Auto-detect the page's top background color (ARGB) so the integrated custom titlebar
    /// blends seamlessly with light or dark apps.
    pub fn detect_page_background_argb(&self) -> u32 {
        unsafe fn find_bg(node: *const Node, depth: u8) -> Option<u32> {
            if node.is_null() || (*node).removed {
                return None;
            }
            let bg = (*node).computed.background_color;
            if ((bg >> 24) & 0xFF) >= 0xE0 {
                return Some(bg);
            }
            if depth >= 3 {
                return None;
            }
            for &c in &(*node).children {
                if !c.is_null() && !(*c).removed && !(*c).computed.is_hidden() {
                    if let Some(found) = find_bg(c, depth + 1) {
                        return Some(found);
                    }
                    break;
                }
            }
            None
        }
        unsafe { find_bg(self.doc.root, 0) }.unwrap_or(if self.doc.dark_mode {
            0xFF09090B
        } else {
            0xFFFFFFFF
        })
    }

    pub fn logs(&self) -> &[(i32, String)] {
        &self.state.logs
    }

    /// Where console lines and uncaught errors go while no `bake dev` server receives them
    /// (`run_desktop_window` installs [`system_console_sink`](super::system_console_sink)).
    pub fn set_console_sink(&mut self, sink: Option<super::ConsoleSink>) {
        self.state.console_sink = sink;
    }

    pub fn views_created(&self) -> u32 {
        self.state.views_created
    }

    pub fn last_commit_stats(&self) -> CommitStats {
        self.state.last_commit
    }
}
