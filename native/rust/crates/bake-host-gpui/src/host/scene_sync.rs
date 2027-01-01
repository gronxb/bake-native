//! Viewport sync, commit & virtual-list sync, scene building,
//! accessibility tree, timers/rAFs/motion ticks, and diagnostics.

#![allow(unsafe_op_in_unsafe_fn)]

use bake_core::doc::CommitStats;
use bake_core::list_empty_rows::{changed_items, newest_items_seq};
use bake_core::list_goal::Request;
use bake_core::node::{GeneratedKind, Node};
use bake_core::style_keys::{BAKE_LIST_FLAG_VISIBLE_ITEMS, HANDLER_LIST_BIND_ONLY, LIST_ASKS_FOR_ITEMS};
use bake_core::tags::{VIEW_KIND_LIST, VIEW_KIND_SCROLL};
use bake_host::NativeHostConfig;
use bake_jsi::JsiValue;

use crate::a11y::{A11yAnnouncement, DesktopA11yNode, build_desktop_a11y_tree};
use crate::scene::{SceneFrame, build_modal_overlay_scene, build_scene_frame_split};
use crate::virtual_list::{GpuiListConfig, GpuiVirtualListState, SlotEvent};

use super::BakeDesktopHost;

#[cfg(test)]
thread_local! {
    /// How often a host of this thread looked at all its lists. It does that after each of its commits.
    pub(in crate::host) static LIST_WALKS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

impl BakeDesktopHost {
    fn viewport_changed(&self, w: f32, h: f32, dpr: f32) -> bool {
        (self.doc.viewport_w - w).abs() > 0.5
            || (self.doc.viewport_h - h).abs() > 0.5
            || (self.doc.dpr - dpr).abs() > 0.01
    }

    pub fn set_viewport(&mut self, w: f32, h: f32, dpr: f32) {
        let changed = self.viewport_changed(w, h, dpr);
        self.doc.viewport_w = w;
        self.doc.viewport_h = h;
        self.doc.dpr = dpr;
        if let Some(rt) = &self.runtime {
            rt.update_viewport(w, h, dpr);
        }
        if changed {
            self.dispatch_or_queue_host_event("resize", bake_jsi::JsiValue::Null);
        }
    }

    /// The commit of a drawn frame. The window read the page for a screen reader before it. A new size, or what the app
    /// did when it heard of a layout, changed it since then.
    fn commit_drawn_frame(&mut self) {
        let commits = self.doc.host.commit_count();
        self.commit_current();
        if self.doc.host.commit_count() != commits {
            self.mark_visual_dirty();
        }
    }

    pub fn commit_current(&mut self) -> CommitStats {
        self.follow_fonts_of_the_process();
        let w = self.doc.viewport_w;
        let h = self.doc.viewport_h;
        let mut last_stats = CommitStats::default();
        let mut watching = Vec::new();
        for pass in 0..3 {
            // First what happened before there was a runtime to hear it.
            let mut img_events = std::mem::take(&mut self.early_images);
            img_events.append(&mut self.sync_images());
            last_stats = unsafe { self.doc.commit(w, h) };
            let list_mutated = self.sync_lists(&mut watching);
            if img_events.is_empty() && !list_mutated {
                break;
            }
            if self.runtime.is_none() {
                self.early_images = img_events;
                break;
            }
            let mut mutated = list_mutated;
            for event in img_events {
                mutated |= self.send_image_event(event);
            }
            if !mutated || pass == 2 {
                last_stats = unsafe { self.doc.commit(w, h) };
                self.sync_lists_for_this_frame(&mut watching);
                break;
            }
        }
        self.clamp_root_scroll();
        // Handing focus back runs the page's blur and focus handlers, which may change the page.
        if self.return_focus_after_sheet() {
            last_stats = unsafe { self.doc.commit(w, h) };
            self.sync_lists_for_this_frame(&mut watching);
        }
        // Focus the page moved itself (`element.focus()`, `blur()`, a dialog handing it back) or
        // that a commit took from a hidden node reaches its blur and focus handlers too, which may change the page.
        if self.report_focus() {
            last_stats = unsafe { self.doc.commit(w, h) };
            self.sync_lists_for_this_frame(&mut watching);
        }
        // An `onLayout` handler may change the page too. If that changes another observed box in the
        // host's commit, the next commit reports it.
        if let Some(rt) = &self.runtime
            && self.doc.take_layout_report()
        {
            rt.dispatch_layout();
            last_stats = unsafe { self.doc.commit(w, h) };
            self.sync_lists_for_this_frame(&mut watching);
        }
        // Report only the last pass. Changes made by observers settle in the next frame.
        if self.report_visible_items(&watching) {
            self.doc.host.request_frame();
        }
        let doc = &self.doc;
        self.text_edits.retain(|&id, _| unsafe {
            Self::is_descendant_of(doc.node_by_id(id), doc.root)
        });
        self.settle_field_scrolls();
        self.prune_stale_pending_select_menu();
        if let Some(tree) = self.a11y_tree() {
            self.a11y_tracker.observe(&tree, unsafe { self.doc.covered_live_regions() });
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

    /// The last look at the lists in a commit. Rows that got a slot in it are measured in the next frame, also
    /// when nobody touches the page.
    fn sync_lists_for_this_frame(&mut self, watching: &mut Vec<u64>) {
        if self.sync_lists(watching) {
            self.doc.host.request_frame();
        }
    }

    /// Synchronize every live `<List>` (`VIEW_KIND_LIST`) with `GpuiVirtualListState`, apply
    /// programmatic `scrollTo`, measure dynamic Taffy slot heights, report exact slot `(row, x, y)`
    /// and virtual content size back to `bake-core`, and dispatch any `(Bind | Unbind)` events.
    /// Returns `true` if a slot or visibility event mutated the JS document and requires another commit pass.
    pub fn sync_virtual_lists(&mut self) -> bool {
        let mut watching = Vec::new();
        let mutated = self.sync_lists(&mut watching);
        self.report_visible_items(&watching) || mutated
    }

    fn sync_lists(&mut self, watching: &mut Vec<u64>) -> bool {
        watching.clear();
        #[cfg(test)]
        LIST_WALKS.set(LIST_WALKS.get() + 1);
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
                vl.viewport_width = frame.w;

                let mut events = Vec::new();

                // A row edit gives slots new content while the controller still has their old indices.
                let last_seq = vl.last_rows_seq.replace(bake_core::list_place::newest_rows_seq(node));
                let rows = last_seq.and_then(|seq| bake_core::list_place::list_rows_command(node, seq));
                // Row edits can move a span even when the final set of indices is identical.
                // On scroll, reuse the layout without rebuilding the per-row flags.
                let spans = bake_core::list_place::full_width_rows(&*node);
                let changed = spans != vl.last_full_width_rows.as_ref();
                let moved = !spans.is_empty() && (rows.is_some() || cfg.item_count != vl.item_count);
                let full_width = (cfg.masonry && (changed || moved)).then_some(spans);
                if cfg.masonry && changed {
                    vl.last_full_width_rows = spans.into();
                }
                let frames = || {
                    (*node).children.iter().enumerate().filter_map(|(slot, &child)| {
                        // A missing frame has no measurement. A frame of height zero does.
                        let frame = (*child).applied.frame?;
                        Some((slot, if horiz { frame.w } else { frame.h }))
                    })
                };
                let measure_masonry = cfg.masonry && rows.is_none();
                if measure_masonry {
                    events.extend(vl.sync_with_masonry_frames(cfg, pool, vp_len, full_width, frames()));
                } else if rows.is_none() && vl.dynamic_height && vp_len > 0.0 {
                    let mut any_resized = false;
                    for (slot, size) in frames() {
                        if let Some(row) = vl.slot_to_row.get(slot).copied().flatten() {
                            any_resized |= vl.update_measured_size(row, size, vp_len);
                        }
                    }
                    if any_resized {
                        events.extend(vl.rebind_window(vp_len));
                    }
                }

                if let Some(rows) = &rows {
                    events.extend(vl.apply_rows(rows, cfg, vp_len));
                }

                // These count in the new rows. The slots are bound again below.
                if let Some(seq) = vl.last_items_seq.replace(newest_items_seq(node)) {
                    changed_items(node, seq).for_each(|rows| vl.items_changed(rows));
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

                if !measure_masonry {
                    events.extend(vl.sync_with_masonry_frames(
                        cfg, pool, vp_len, full_width, std::iter::empty(),
                    ));
                }

                if let Some((offset, _)) = requested {
                    events.extend(vl.scroll_to(offset, vp_len));
                }

                // C4: Apply the dynamic `scrollToIndex` and `scrollToEnd` using exact measured heights.
                if let Some((seq, request, _animated)) = bake_core::node::parse_list_scroll_index_attr(node) {
                    if seq != vl.last_scroll_index_seq {
                        vl.last_scroll_index_seq = seq;
                        events.extend(match request {
                            Request::Row(row) => vl.scroll_to_index(row as usize, vp_len),
                            _ => vl.scroll_to_end(vp_len),
                        });
                    }
                }

                if self.runtime.is_some() {
                    for news in vl.news_of_empty_rows() {
                        let news =
                            SlotEvent::Bind { slot_index: LIST_ASKS_FOR_ITEMS as usize, row_pos: news as usize };
                        // Before all binds: a render for one of them can bring new data.
                        pending_dispatches.insert(0, (u64::from((*node).layout_id), (*node).handlers, vec![news]));
                    }
                }

                if self.runtime.is_some() && config.flags & BAKE_LIST_FLAG_VISIBLE_ITEMS != 0 {
                    if frame.w > 0.0 && frame.h > 0.0 {
                        watching.push(u64::from((*node).layout_id));
                    }
                } else {
                    vl.last_visible = None;
                }
                self.sync_list_geometry(node, &mut vl, frame);
                let mut events = vl.events_for_javascript(events, self.runtime.is_some());
                if self.runtime.is_some() {
                    // After the events of the first screen: they take the place of all others.
                    events.extend(vl.ask_for_slots(vp_len));
                }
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
        list.viewport_width = frame.w;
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
            self.set_viewport(w, h, dpr);
        }
        self.commit_drawn_frame();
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
            let layers = crate::a11y::layers::layer_places(&self.doc.overlays);
            crate::a11y::layers::place_window_layers(&mut tree, &layers, page_top);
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

    /// The start of a frame, in the order of HTML: the `scroll` events, then the callbacks of `requestAnimationFrame`,
    /// then (in the commit after this) the layout. So a scroll that the layout makes is told in the next frame.
    /// Returns how much there was to do.
    pub fn flush_rafs(&mut self) -> usize {
        // Only a commit knows where such a list goes and how high its rows are.
        if self.a_told_list_still_has_to_move() {
            self.commit_current();
        }
        let settled = self.settle_wheels(self.state.now_ms());
        // Before the app hears: what it scrolls then asks for the next frame.
        let requested = self.doc.host.take_frame_request();
        if self.tell_scrolls() {
            self.commit_current();
        }
        for stop in &settled {
            self.finish_wheel(stop);
        }
        let now = self.state.now_ms();
        let rafs = self.state.timers.drain_frames();
        let count = rafs.len() + usize::from(requested || !settled.is_empty());
        if let Some(rt) = &self.runtime {
            for (_, id) in rafs {
                rt.fire_raf(id, now);
            }
        }
        count
    }

    /// Whether a scroll waits for the window to draw. The tick of the window can run many times before that, and a scroll is
    /// told once per drawn frame. So the tick leaves [`Self::flush_rafs`] to that frame, and asks for it.
    pub(crate) fn scroll_waits_for_drawing(&mut self) -> bool {
        let now = self.state.now_ms();
        self.doc.host.scrolled.is_for_the_next_drawn_frame(now)
    }

    /// The tick of the window: the timers that are due, then a frame unless a scroll waits for the window to draw. Returns
    /// how much there was to do, and whether a scroll waits.
    pub(crate) fn tick_timers_and_frame(&mut self) -> (usize, bool) {
        // First, because a timer can scroll.
        let timers = self.flush_due_timers();
        let scroll_waits = self.scroll_waits_for_drawing();
        (timers + if scroll_waits { 0 } else { self.flush_rafs() }, scroll_waits)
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
        self.state.timers.has_frames() || self.doc.host.frame_requested()
    }

    pub fn has_pending_timers_or_rafs(&self) -> bool {
        !self.wheels.is_empty() || self.state.timers.next_deadline().is_some() || self.has_pending_rafs()
    }

    pub fn ms_until_next_timer(&self) -> Option<f64> {
        self.state.timers.next_deadline().into_iter()
            .chain(self.wheels.iter().map(|wheel| wheel.due))
            .reduce(f64::min)
            .map(|due| (due - self.state.now_ms()).max(0.))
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
                if !c.is_null() && !(*c).removed && !(*c).computed.is_hidden() && !is_page_box(&*c) {
                    return find_bg(c, depth + 1);
                }
            }
            None
        }
        /// The color of the innermost box of the page that covers the top edge of the root: at the top of the page, not
        /// of what is scrolled into view, so the title bar does not change while the page scrolls.
        unsafe fn page_bg(root: *const Node, width: f32) -> Option<u32> {
            let boxes = (&(*root).children).iter().take_while(|&&c| is_page_box(&*c));
            let at_top = |c: &Node| c.applied.frame.is_some_and(|f| f.y <= 0.5 && f.y + f.h > 0.5);
            let full_width = |c: &Node| c.applied.frame.is_some_and(|f| f.x <= 0.5 && f.x + f.w >= width - 0.5);
            boxes
                .filter(|&&c| !(*c).computed.is_hidden() && at_top(&*c) && full_width(&*c))
                .map(|&c| (*c).computed.background_color)
                .filter(|bg| bg >> 24 >= 0xE0)
                .last()
        }
        fn is_page_box(node: &Node) -> bool {
            matches!(node.generated, Some(GeneratedKind::Page(_)))
        }
        let root = self.doc.root;
        let page = if root.is_null() { None } else { unsafe { page_bg(root, self.doc.viewport_w) } };
        page.or_else(|| unsafe { find_bg(root, 0) }).unwrap_or(if self.doc.dark_mode {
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

    /// Another clipboard than the computer's (`Clipboard::in_memory`).
    pub fn set_clipboard(&mut self, clipboard: crate::platform::Clipboard) {
        self.state.clipboard = clipboard;
    }

    pub fn views_created(&self) -> u32 {
        self.doc.host.views_created()
    }

    pub fn last_commit_stats(&self) -> CommitStats {
        self.state.last_commit
    }
}
