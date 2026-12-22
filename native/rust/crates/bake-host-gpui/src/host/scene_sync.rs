//! Viewport sync, commit & virtual-list sync, scene building,
//! accessibility tree, timers/rAFs/motion ticks, and diagnostics.

#![allow(unsafe_op_in_unsafe_fn)]

use bake_core::doc::CommitStats;
use bake_core::node::Node;
use bake_core::style_keys::HANDLER_LIST_BIND_ONLY;
use bake_core::tags::{VIEW_KIND_LIST, VIEW_KIND_SCROLL};
use bake_jsi::JsiValue;

use crate::a11y::{A11yAnnouncement, DesktopA11yNode, build_desktop_a11y_tree};
use crate::scene::{
    SceneFrame, build_modal_overlay_scene, build_scene_frame_split,
    collect_chrome_from_doc,
};
use crate::virtual_list::{GpuiListConfig, GpuiVirtualListState, SlotEvent};

use super::BakeDesktopHost;
use super::handle::ImageEvent;

impl BakeDesktopHost {
    fn viewport_changed(&self, w: f32, h: f32, dpr: f32) -> bool {
        (self.doc.viewport_w - w).abs() > 0.5
            || (self.doc.viewport_h - h).abs() > 0.5
            || self.doc.dpr() != dpr
    }

    pub fn set_viewport(&mut self, w: f32, h: f32, dpr: f32) {
        self.sync_viewport(w, h, dpr, false);
    }

    pub(crate) fn commit_window_viewport(&mut self, w: f32, h: f32, dpr: f32) {
        self.sync_viewport(w, h, dpr, true);
    }

    fn sync_viewport(&mut self, w: f32, h: f32, dpr: f32, building_frame: bool) {
        let changed = self.viewport_changed(w, h, dpr);
        self.doc.viewport_w = w;
        self.doc.viewport_h = h;
        // SAFETY: viewport updates run on the window thread before commit.
        if unsafe { self.doc.set_device_scale(dpr) } {
            bake_text::TextSystem::set_device_scale(f64::from(self.doc.dpr()));
        }
        if let Some(rt) = &self.runtime {
            rt.update_viewport(w, h, dpr);
        }
        // Setting up a viewport before loading a bundle needs no empty commit.
        // A live resize handler measures and scrolls against the new bounds.
        if building_frame || (changed && self.runtime.is_some()) {
            self.commit_current();
        }
        if !changed {
            return;
        }
        let before = self.doc.host.resize_checkpoint();
        self.dispatch_or_queue_host_event("resize", bake_jsi::JsiValue::Null);
        // Raw writes dirty the tree. A JS commit clears those bits, but its
        // images and list slots still need desktop sync before this frame.
        // SAFETY: Doc owns its root for the entire window lifetime.
        if self.runtime.is_some()
            && (self.doc.host.resize_checkpoint() != before
                || self.doc.layout_dirty()
                || unsafe { (*self.doc.root).dirty != 0 })
        {
            self.commit_current();
        }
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
                    ImageEvent::Load { id, src, w: nw, h: nh } => {
                        let Some(node) = self.live_image(id, &src) else { continue };
                        let payload = JsiValue::Object(vec![
                            ("naturalWidth".to_owned(), JsiValue::Number(nw as f64)),
                            ("naturalHeight".to_owned(), JsiValue::Number(nh as f64)),
                        ]);
                        if rt.dispatch_event(node, "load", 0.0, Some(&payload)) {
                            mutated = true;
                        }
                    }
                    ImageEvent::Error { id, src, msg } => {
                        let Some(node) = self.live_image(id, &src) else { continue };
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
        let doc = &self.doc;
        self.text_edits.retain(|&id, _| unsafe {
            Self::is_descendant_of(doc.node_by_id(id), doc.root)
        });
        self.prune_stale_pending_select_menu();
        if let Some(tree) = self.a11y_tree() {
            self.a11y_tracker.observe(&tree);
        }
        last_stats
    }

    /// User scrolls update both the DOM geometry and the retained paint table,
    /// without enqueueing a new programmatic request.
    pub(super) unsafe fn set_live_scroll(&mut self, node: *mut Node, x: f32, y: f32) {
        self.doc.set_scroll_offset(node, x, y);
        self.doc.host.record_scroll(&*node);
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
                self.set_live_scroll(root, cur_x, clamped_y);
            }
        }
    }

    /// Synchronize every live `<List>` (`VIEW_KIND_LIST`) with `GpuiVirtualListState`, apply
    /// programmatic `scrollTo`, measure dynamic Taffy slot heights, report exact slot `(row, x, y)`
    /// and virtual content size back to `bake-core`, and dispatch any `(Bind | Unbind)` events.
    /// Returns `true` if any slot event mutated the JS document and requires another commit pass.
    pub fn sync_virtual_lists(&mut self) -> bool {
        unsafe fn collect_lists(
            node: *mut Node,
            host: &mut crate::native_host::GpuiNativeHost,
            out: &mut Vec<*mut Node>,
        ) {
            if node.is_null() || (*node).removed {
                return;
            }
            match (*node).effective_view_kind() {
                VIEW_KIND_LIST => out.push(node),
                VIEW_KIND_SCROLL => host.record_scroll(&*node),
                _ if (*node).is_root => host.record_scroll(&*node),
                _ => {}
            }
            for &c in &(*node).children {
                collect_lists(c, host, out);
            }
        }

        let mut list_nodes = Vec::new();
        unsafe { collect_lists(self.doc.root, &mut self.doc.host, &mut list_nodes) };

        let mut pending_dispatches = Vec::new();

        for node in list_nodes {
            unsafe {
                let Some(slot) = self.doc.host.list_slot((*node).view) else { continue };
                let Some(config) = slot.list_config else { continue };
                let cfg = GpuiListConfig::from(config);
                let horiz = cfg.horizontal;
                let requested = slot.list_scroll_to.take();
                let frame = (*node).applied.frame.unwrap_or_default();
                let vp_len = if horiz { frame.w } else { frame.h };
                let pool = (*node).children.len();
                // Temporarily move the retained controller out while updating Doc geometry.
                let is_new = slot.list.is_none();
                let mut vl = slot.list.take().unwrap_or_else(|| Box::new(GpuiVirtualListState::new_with_config(cfg, pool)));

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
                if requested.is_none() && scroll_changed {
                    events.extend(vl.scroll_to(node_scroll, vp_len));
                }

                events.extend(vl.sync_config_with_viewport(cfg, pool, vp_len));

                if let Some((offset, _)) = requested {
                    events.extend(vl.scroll_to(offset, vp_len));
                }

                // C4: Apply dynamic `ListHandle.scrollToIndex` command using exact measured heights.
                if let Some((seq, index, _animated)) = bake_core::node::parse_list_scroll_index_attr(node) {
                    if seq != vl.last_scroll_index_seq {
                        vl.last_scroll_index_seq = seq;
                        events.extend(vl.scroll_to_index(index as usize, vp_len));
                    }
                }

                self.sync_list_geometry(node, &mut vl, frame);
                self.doc.host.list_slot((*node).view).unwrap().list = Some(vl);
                if !events.is_empty() {
                    pending_dispatches.push((u64::from((*node).layout_id), (*node).handlers, events));
                }
            }
        }

        let mut mutated = false;
        for (id, handlers, events) in pending_dispatches {
            mutated |= self.dispatch_slot_events(id, handlers, events);
        }
        mutated
    }

    /// Wheel and programmatic scroll must publish the same row coordinates to
    /// hit testing, accessibility and the retained scene before calling JS.
    pub(super) unsafe fn sync_list_geometry(
        &mut self,
        node: *mut Node,
        list: &mut GpuiVirtualListState,
        frame: bake_core::style::Frame,
    ) -> (f32, f32) {
        let viewport = list.viewport_len(frame.w, frame.h);
        let (w, h) = list.content_extent(frame.w, frame.h);
        self.doc.set_list_content_size(node, w, h);
        let (x, y) = list.scroll_xy();
        self.set_live_scroll(node, x, y);
        list.last_synced_scroll = list.scroll_offset;
        for (i, slot) in (*node).children.clone().into_iter().enumerate() {
            if let Some((row, (x, y))) = list.slot_placement(i, viewport) {
                self.doc.set_list_slot_layout(slot, row.try_into().ok(), x, y);
            } else {
                self.doc.set_list_slot_layout(slot, None, 0., 0.);
            }
        }
        (w, h)
    }

    pub(super) fn dispatch_slot_events(&self, id: u64, handlers: u32, events: Vec<SlotEvent>) -> bool {
        let Some(rt) = &self.runtime else { return false };
        let mut mutated = false;
        for event in events {
            let Some(node) = self.live_node(id) else { break };
            let (name, value) = match event {
                SlotEvent::Bind { slot_index, row_pos } => ("bind", slot_index as f64 * 16777216. + row_pos as f64),
                SlotEvent::Unbind { slot_index } if handlers & HANDLER_LIST_BIND_ONLY == 0 => ("unbind", slot_index as f64),
                SlotEvent::Unbind { .. } => continue,
            };
            mutated |= rt.dispatch_event(node, name, value, None);
        }
        mutated
    }

    pub fn build_scene(&mut self, w: f32, h: f32, dpr: f32) -> SceneFrame {
        self.build_scene_split(w, h, dpr, true)
    }

    /// Build the page scene, omitting modal top-layer overlays when `include_modal_overlays` is false.
    pub fn build_scene_split(
        &mut self,
        w: f32,
        h: f32,
        dpr: f32,
        include_modal_overlays: bool,
    ) -> SceneFrame {
        if self.viewport_changed(w, h, dpr) {
            self.commit_window_viewport(w, h, dpr);
        } else {
            self.commit_current();
        }
        unsafe {
            build_scene_frame_split(
                &self.doc,
                &self.text_edits,
                include_modal_overlays,
            )
        }
    }

    /// Record the BakeNative root viewport's live top-left origin in OS window logical px.
    pub fn set_root_window_origin(&mut self, x: f32, y: f32) {
        self.state.root_window_origin = (x, y);
    }

    /// Build the full-window modal overlay scene spanning `(0, 0, win_w, win_h)` above GPUI chrome.
    pub fn build_modal_scene(&mut self, win_w: f32, win_h: f32) -> SceneFrame {
        let [top, right, bottom, left] = self.modal_insets;
        self.doc.set_modal_viewport(win_w, win_h, top, right, bottom, left);
        self.commit_current();
        unsafe {
            build_modal_overlay_scene(
                &self.doc,
                &self.text_edits,
                win_w,
                win_h,
            )
        }
    }

    pub fn has_visible_native_header(&self) -> bool {
        !self.chrome_headers().is_empty()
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
        let due = self.state.timers.tick(self.state.now_ms());
        let Some(rt) = &self.runtime else { return 0 };
        for event in &due {
            rt.fire_timer(event.payload);
        }
        due.len()
    }

    pub fn flush_rafs(&mut self) -> usize {
        let now = self.state.now_ms();
        let rafs = self.state.timers.drain_frames();
        let count = rafs.len() + self.doc.host.timers.drain_frames().len();
        if let Some(rt) = &self.runtime {
            for (_, id) in rafs {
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
        let completions: Vec<_> = unsafe { self.doc.tick_motion(now) }.into_iter()
            .filter_map(|c| unsafe { c.node.as_ref().map(|n| (u64::from(n.layout_id), c)) })
            .collect();
        self.commit_current();
        if !completions.is_empty() {
            if let Some(rt) = &self.runtime {
                for (id, c) in &completions {
                    let Some(node) = self.live_node(*id) else { continue };
                    let ev_type = if c.is_animation {
                        "animationend"
                    } else {
                        "transitionend"
                    };
                    let extra = JsiValue::String(c.name.clone());
                    rt.dispatch_event(node, ev_type, c.elapsed_ms, Some(&extra));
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
        self.state.timers.has_frames() || self.doc.host.timers.has_pending_frames()
    }

    pub fn has_pending_timers_or_rafs(&self) -> bool {
        self.state.timers.next_deadline().is_some() || self.has_pending_rafs()
    }

    pub fn ms_until_next_timer(&self) -> Option<f64> {
        self.state.timers.next_deadline().map(|due| (due - self.state.now_ms()).max(0.))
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
        self.doc.host.views_created()
    }

    pub fn last_commit_stats(&self) -> CommitStats {
        self.state.last_commit
    }
}
