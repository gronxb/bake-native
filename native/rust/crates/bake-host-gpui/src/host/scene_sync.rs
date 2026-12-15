//! Viewport sync, media/image decode coordination, commit & virtual-list sync, scene building,
//! accessibility tree/actions, timers/rAFs/motion ticks, and diagnostics.

#![allow(unsafe_op_in_unsafe_fn)]

use std::collections::{HashMap, HashSet};
use std::time::{Duration, Instant};

use bake_core::controls::ControlKind;
use bake_core::doc::CommitStats;
use bake_core::node::{DIRTY_A11Y, DIRTY_CONTROL, Node, mark_dirty};
use bake_core::style_keys::{HANDLER_LOAD, HANDLER_PRESS};
use bake_core::tags::{VIEW_KIND_IMAGE, VIEW_KIND_LIST};
use bake_jsi::JsiValue;

use crate::a11y::{A11yAnnouncement, DesktopA11yNode, build_desktop_a11y_tree, chrome_part_of};
use crate::images::{
    MediaCacheEntry, SharedMediaCache, bundle_image_sizes, decode_media_from_bytes,
    fetch_and_decode_media, is_remote_url, load_source_bytes_ex,
};
use crate::scene::{
    SceneFrame, build_modal_overlay_scene, build_scene_frame, build_scene_frame_split,
    collect_chrome_from_doc,
};
use crate::virtual_list::GpuiVirtualListState;

use super::BakeDesktopHost;
use super::handle::ImageEvent;
use super::test_bridge::find_live_node;

impl BakeDesktopHost {
    pub fn set_viewport(&mut self, w: f32, h: f32, dpr: f32) {
        let changed =
            (self.doc.viewport_w - w).abs() > 0.5 || (self.doc.viewport_h - h).abs() > 0.5;
        self.doc.viewport_w = w;
        self.doc.viewport_h = h;
        self.doc.dpr = dpr;
        if let Some(rt) = &self.runtime {
            rt.update_viewport(w, h, dpr);
        }
        if changed || !self.visual_viewport_emitted {
            self.emit_visual_viewport();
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
            self.sync_virtual_lists();
            if img_events.is_empty() {
                break;
            }
            let Some(rt) = &self.runtime else {
                break;
            };
            let mut mutated = false;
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
                self.sync_virtual_lists();
                break;
            }
        }
        self.clamp_root_scroll();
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

    pub fn sync_virtual_lists(&mut self) {
        unsafe fn walk(node: *mut Node, lists: &mut HashMap<usize, GpuiVirtualListState>) {
            if node.is_null() || (*node).removed {
                return;
            }
            if (*node).effective_view_kind() == VIEW_KIND_LIST {
                let count = (*node).computed.list_item_count as usize;
                let item_h = (*node).computed.list_item_height;
                let horiz = (*node).computed.list_horizontal;
                let pool = (*node).children.len();
                let entry = lists
                    .entry(node as usize)
                    .or_insert_with(|| GpuiVirtualListState::new(count, item_h, horiz, pool));
                entry.sync_config(count, item_h, horiz, pool);
            }
            for &c in &(*node).children {
                walk(c, lists);
            }
        }
        unsafe { walk(self.doc.root, &mut self.virtual_lists) };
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
        self.doc.set_modal_viewport(win_w, win_h, 0.0, 0.0, 0.0, 0.0);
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
        unsafe { build_desktop_a11y_tree(&self.doc) }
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

    /// Perform a semantic accessibility action (`"invoke"`, `"toggle"`, `"focus"`, `"setValue"`,
    /// a page step `"scrollUp"` / `"scrollDown"` / `"scrollLeft"` / `"scrollRight"`, or
    /// `"scrollIntoView"`) on a live node identified by its `node_key` from [`Self::a11y_tree`].
    pub fn a11y_perform_action(
        &mut self,
        node_key: u64,
        action: &str,
        value: Option<&str>,
    ) -> bool {
        // A title, a bar button or a tab of a native header or tab bar: not a node, a part of one.
        if let Some((bar, part)) = chrome_part_of(node_key) {
            return matches!(action, "invoke" | "toggle") && self.press_chrome_part(bar, part);
        }
        let target = unsafe {
            find_live_node(self.doc.root, |n| (n as *const Node as u64) & 0x0000_FFFF_FFFF_FFFF == node_key)
        };
        if target.is_null() {
            return false;
        }
        // Scrolling shows a node, it does not use it: a disabled one scrolls like any other.
        if let Some(moved) = self.a11y_scroll(target, action) {
            return moved;
        }
        if unsafe { (*target).a11y.disabled || (*target).control.as_ref().is_some_and(|c| c.disabled) } {
            return false;
        }
        match action {
            "focus" => {
                self.set_focus_with_events(target, true);
                self.commit_current();
                true
            }
            "setValue" => {
                let text = value.unwrap_or("");
                self.set_focus_with_events(target, false);
                let ctrl_kind = unsafe { (*target).control.as_ref().map(|c| c.kind) };
                match ctrl_kind {
                    Some(ControlKind::Slider) => {
                        if let Ok(num) = text.trim().parse::<f64>() {
                            unsafe {
                                if let Some(ctrl) = &mut (*target).control {
                                    let clamped = num.clamp(ctrl.min, ctrl.max);
                                    ctrl.numeric_value = clamped;
                                    let s = if clamped.fract() == 0.0 {
                                        format!("{}", clamped as i64)
                                    } else {
                                        format!("{clamped}")
                                    };
                                    ctrl.value = s.clone();
                                    mark_dirty(target, DIRTY_CONTROL | DIRTY_A11Y);
                                    if let Some(rt) = &self.runtime {
                                        let extra = JsiValue::String(s);
                                        rt.dispatch_event(target, "input", clamped, Some(&extra));
                                        rt.dispatch_event(target, "change", clamped, Some(&extra));
                                    }
                                    self.commit_current();
                                    return true;
                                }
                            }
                        }
                        false
                    }
                    Some(ControlKind::Select) => {
                        unsafe {
                            if let Some(ctrl) = &mut (*target).control {
                                ctrl.value = text.to_owned();
                                mark_dirty(target, DIRTY_CONTROL | DIRTY_A11Y);
                                if let Some(rt) = &self.runtime {
                                    let extra = JsiValue::String(text.to_owned());
                                    rt.dispatch_event(target, "change", 0.0, Some(&extra));
                                }
                                self.commit_current();
                                return true;
                            }
                        }
                        false
                    }
                    _ => self.handle_text_input(text),
                }
            }
            "toggle" => {
                unsafe {
                    if let Some(ctrl) = &mut (*target).control {
                        if matches!(
                            ctrl.kind,
                            ControlKind::Checkbox | ControlKind::Radio | ControlKind::Toggle
                        ) {
                            let next = match ctrl.kind {
                                ControlKind::Radio => true,
                                _ => !ctrl.checked,
                            };
                            ctrl.checked = next;
                            mark_dirty(target, DIRTY_CONTROL | DIRTY_A11Y);
                            if let Some(rt) = &self.runtime {
                                let s = JsiValue::String(if next { "true" } else { "false" }.to_owned());
                                rt.dispatch_event(
                                    target,
                                    "change",
                                    if next { 1.0 } else { 0.0 },
                                    Some(&s),
                                );
                            }
                            self.commit_current();
                            return true;
                        }
                    }
                }
                if let Some(rt) = &self.runtime {
                    let ok = rt.dispatch_event(target, "press", 0.0, None);
                    self.commit_current();
                    return ok;
                }
                false
            }
            "invoke" => {
                self.set_focus_with_events(target, false);
                let mut cur = target;
                while !cur.is_null() {
                    if (unsafe { (*cur).handlers } & HANDLER_PRESS) != 0 {
                        if let Some(rt) = &self.runtime {
                            let ok = rt.dispatch_event(cur, "press", 0.0, None);
                            self.commit_current();
                            return ok;
                        }
                        return false;
                    }
                    cur = unsafe { (*cur).parent };
                }
                false
            }
            _ => false,
        }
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
