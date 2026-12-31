//! Host configuration setters, custom view/module registration, host-event dispatch,
//! visibility notifications, and `HostCommand` queue draining.

#![allow(unsafe_op_in_unsafe_fn)]

use std::cell::RefCell;
use std::path::PathBuf;
use std::rc::Rc;
use std::sync::Arc;
use std::sync::atomic::Ordering;

use bake_jsi::JsiValue;
use gpui::{SharedString, WindowTextSystem};

use super::BakeDesktopHost;
use super::handle::{DesktopHostHandle, DesktopModuleHandler, HostCommand};
use super::test_bridge::find_live_node;

impl BakeDesktopHost {
    pub fn set_bundle_dir(&mut self, dir: Option<PathBuf>) {
        if dir == self.bundle_dir {
            return;
        }
        self.bundle_image_sizes = None;
        let registry = dir.as_deref().map(crate::fonts::AppFontRegistry::from_bundle_dir).unwrap_or_default();
        crate::text_measure::install_with_faces(dir.as_deref(), registry.font_face_set().clone());
        *self.state.app_fonts.borrow_mut() = registry;
        // SAFETY: these setters run on the document thread between commits.
        unsafe { self.doc.invalidate_font_metrics() };
        self.bundle_dir = dir;
    }

    pub(crate) fn app_fonts(&self) -> Rc<RefCell<crate::fonts::AppFontRegistry>> {
        self.state.app_fonts.clone()
    }

    /// Record the attached native desktop window handle (`HWND` on Windows, `NSWindow *` on macOS)
    /// so `native.BakeDialogs` can present native system dialogs. Pass `0` when detached/headless.
    pub fn set_native_window(&self, raw_handle: usize) {
        if self.state.native_window.swap(raw_handle, Ordering::AcqRel) != raw_handle {
            self.state.dialogs.dismiss(None);
        }
    }

    pub fn clear_native_window(&self) {
        self.set_native_window(0);
    }

    pub fn native_window(&self) -> usize {
        self.state.native_window.load(Ordering::Acquire)
    }

    pub(crate) fn present_image_picker(&mut self, cx: &gpui::App) {
        self.state.image_picker.present(cx, &self.state.host_handle);
    }

    /// Control whether `BakeGpuiRootElement` omits modal overlays (because `BakeGpuiView` renders
    /// them in a full-window overlay above the custom titlebar).
    pub fn set_separate_modal_layer(&mut self, separate: bool) {
        self.separate_modal_layer = separate;
    }

    pub fn separate_modal_layer(&self) -> bool {
        self.separate_modal_layer
    }

    /// Update the separate modal layer state and viewport from the current document and window size,
    /// committing when the modal layer or its viewport changed so accessibility trees read before
    /// paint observe the full-window modal layout. Ordinary non-modal frames and steady modal
    /// frames do not commit. Returns whether a modal overlay is currently open.
    pub(crate) fn sync_modal_layer(&mut self, win_w: f32, win_h: f32, show_titlebar: bool) -> bool {
        let was_separate = self.separate_modal_layer;
        let modal_open = self.doc.has_modal();
        let viewport_changed = if show_titlebar && modal_open {
            self.set_separate_modal_layer(true);
            let [top, right, bottom, left] = self.modal_insets();
            self.doc.set_modal_viewport(win_w, win_h, top, right, bottom, left)
        } else {
            self.set_separate_modal_layer(false);
            self.doc.clear_modal_viewport()
        };
        if viewport_changed || was_separate != self.separate_modal_layer {
            self.commit_current();
        }
        modal_open
    }

    /// Record that the page changed after the window read it for a screen reader, so the window must draw again.
    pub(crate) fn mark_visual_dirty(&mut self) {
        self.visual_dirty = true;
    }

    /// Take and clear the synchronous visual-dirty flag.
    pub(crate) fn take_visual_dirty(&mut self) -> bool {
        std::mem::take(&mut self.visual_dirty)
    }

    /// The insets a modal reads as `env(safe-area-inset-*)` (top, right, bottom, left): the parts
    /// of the window the modal layer covers but window chrome keeps.
    pub fn set_modal_insets(&mut self, insets: [f32; 4]) {
        self.modal_insets = insets;
    }

    pub fn modal_insets(&self) -> [f32; 4] {
        self.modal_insets
    }

    pub(crate) fn surfaces(&self) -> &std::collections::HashMap<u32, crate::surface::Provider> {
        &self.state.surfaces
    }

    pub(crate) fn views(&self) -> &std::collections::HashMap<u32, crate::ViewDefinition> {
        &self.state.views
    }

    /// Register a GPUI view factory using the same stable type ID as defineCustomView, before the
    /// page first shows the view. The bundle may already run.
    pub fn register_view(&mut self, view: crate::ViewDefinition) -> Result<(), String> {
        if view.name.is_empty() {
            return Err("expected a nonempty native view name".into());
        }
        let id = bake_core::custom_view::custom_view_type_id(view.name);
        if let Some(existing) = self.state.views.get(&id) {
            return Err(format!("native views {} and {} share type ID {id}", existing.name, view.name));
        }
        if self.state.surfaces.contains_key(&id) {
            return Err(format!("native view {} conflicts with a plugin surface", view.name));
        }
        self.state.views.insert(id, view);
        Ok(())
    }

    /// Expose a module on this host before booting Hermes.
    pub fn register_module(&mut self, module: crate::ModuleDefinition) -> Result<(), String> {
        if self.runtime.is_some() {
            return Err("register modules before loading the bundle".into());
        }
        if self.state.modules.contains_key(module.name.as_ref()) {
            return Err(format!("duplicate native module: {}", module.name));
        }
        if let Some((name, provider)) = &module.surface {
            let id = bake_core::custom_view::custom_view_type_id(name);
            if self.state.views.contains_key(&id) || self.state.surfaces.contains_key(&id) {
                return Err(format!("plugin surface {name} conflicts with an existing view"));
            }
            self.state.surfaces.insert(id, *provider);
        }
        self.state.modules.insert(module.name.clone(), module);
        Ok(())
    }

    /// Install a custom native module handler invoked before built-in desktop modules.
    pub fn set_module_handler(&mut self, handler: DesktopModuleHandler) {
        self.state.module_handler = Some(handler);
        if let Some(rt) = &self.runtime {
            rt.set_global("__bnAllowUnregisteredModules", &JsiValue::Bool(true));
        }
    }

    /// Returns a cloneable, thread-safe (`Send + Sync`) handle for settling async promises,
    /// emitting host events into Hermes, and requesting application quit.
    pub fn host_handle(&self) -> DesktopHostHandle {
        self.state.host_handle.clone()
    }

    pub fn has_custom_module_handler(&self) -> bool {
        self.state.module_handler.is_some()
    }

    pub fn has_pending_host_commands(&self) -> bool {
        self.state.cmd_pending.load(Ordering::Acquire) || self.doc.host.has_requests()
    }

    pub(super) fn dispatch_or_queue_host_event(&mut self, name: &str, payload: JsiValue) {
        let safe_name = name.replace('\0', "");
        if let Some(rt) = &self.runtime {
            rt.dispatch_host_event(&safe_name, &payload);
        } else {
            self.pending_host_events.push((safe_name, payload));
        }
    }

    pub(crate) fn window_visible(&self) -> bool {
        self.visibility_sent
    }

    /// Notify JS Page Visibility (`document.visibilityState` / `visibilitychange`) of a visibility
    /// transition. Duplicate states are ignored; transitions before Hermes boots are queued and
    /// flushed right after the initial commit.
    pub fn set_visibility(&mut self, visible: bool) {
        if visible == self.visibility_sent {
            return;
        }
        self.visibility_sent = visible;
        let payload = JsiValue::String(if visible { "visible" } else { "hidden" }.to_owned());
        self.dispatch_or_queue_host_event("__bakeVisibility", payload);
        if self.runtime.is_some() {
            self.commit_current();
        }
    }

    /// Drain all queued [`HostCommand`]s sent through [`DesktopHostHandle`] (settling async
    /// promises, dispatching host events, and observing quit requests).
    /// Returns `(processed_count, should_quit)`.
    pub fn drain_host_commands(&mut self) -> (usize, bool) {
        let mut total_processed = 0usize;
        let mut should_quit = false;

        for _ in 0..8 {
            for request in self.doc.host.drain_requests() {
                super::services::dispatch(&mut self.state, request);
            }
            let mut batch = Vec::new();
            while let Ok(cmd) = self.state.cmd_rx.try_recv() {
                batch.push(cmd);
            }
            self.state.cmd_pending.store(false, Ordering::Release);
            if batch.is_empty() {
                break;
            }
            let mut pass_processed = 0usize;
            for cmd in batch {
                match cmd {
                    HostCommand::SettlePromise { epoch, req_id, result } => {
                        if let Some(rt) = self.runtime.as_ref().filter(|_| epoch == self.state.host_handle.epoch) {
                            self.state.image_picker.settled(req_id);
                            match &result {
                                Ok(val) => rt.settle_promise(req_id, Ok(val)),
                                Err(err) => {
                                    let safe = err.replace('\0', "");
                                    rt.settle_promise(req_id, Err(&safe));
                                }
                            }
                        }
                        pass_processed += 1;
                    }
                    HostCommand::SettleFetch {
                        epoch,
                        req_id,
                        status,
                        headers,
                        body,
                        error,
                    } => {
                        if let Some(rt) = self.runtime.as_ref().filter(|_| epoch == self.state.host_handle.epoch) {
                            let hdr_val = JsiValue::Object(
                                headers
                                    .into_iter()
                                    .map(|(k, v)| (k, JsiValue::String(v)))
                                    .collect(),
                            );
                            let safe_b = body.replace('\0', "");
                            let safe_e = error.map(|e| e.replace('\0', ""));
                            rt.settle_fetch(req_id, status, &hdr_val, &safe_b, safe_e.as_deref());
                        }
                        pass_processed += 1;
                    }
                    HostCommand::DrainWorkerEvents => {
                        if let Some(rt) = self.runtime.as_ref() {
                            rt.drain_worker_events();
                        }
                        pass_processed += 1;
                    }
                    HostCommand::ImageDecoded { epoch, src, result } => {
                        if epoch != self.state.host_handle.epoch {
                            continue;
                        }
                        self.apply_decoded_image_result(&src, &result);
                        pass_processed += 1;
                    }
                    HostCommand::SocketEvent { epoch, id, kind, data } => {
                        if epoch != self.state.host_handle.epoch || !self.state.sockets.contains_key(&id) {
                            continue;
                        }
                        if matches!(kind, "close" | "error") {
                            self.state.sockets.remove(&id);
                        }
                        let mut fields = vec![
                            ("id".into(), JsiValue::Number(id as f64)),
                            ("type".into(), JsiValue::String(kind.into())),
                        ];
                        if let JsiValue::Object(close) = data {
                            fields.extend(close);
                        } else {
                            fields.push(("data".into(), data));
                        }
                        self.dispatch_or_queue_host_event("WebSocket", JsiValue::Object(fields));
                        pass_processed += 1;
                    }
                    HostCommand::ViewEvent { epoch, layout_id, name, detail } => {
                        if let Some(rt) = self.runtime.as_ref().filter(|_| epoch == self.state.host_handle.epoch) {
                            let target = unsafe { find_live_node(self.doc.root, |n| u64::from(n.layout_id) == layout_id) };
                            if !target.is_null() {
                                rt.dispatch_event(target, &name, 0.0, Some(&detail));
                                pass_processed += 1;
                            }
                        }
                    }
                    HostCommand::EmitHostEvent { epoch, name, payload } => {
                        if epoch.is_none_or(|e| e == self.state.host_handle.epoch) {
                            self.dispatch_or_queue_host_event(&name, payload);
                        }
                        pass_processed += 1;
                    }
                    HostCommand::StreamChunk { epoch, stream_id, bytes } => {
                        if epoch == self.state.host_handle.epoch {
                            let handled = self
                                .runtime
                                .as_ref()
                                .is_some_and(|rt| rt.dispatch_stream_chunk(stream_id, &bytes));
                            if !handled {
                                let text = String::from_utf8_lossy(&bytes).into_owned();
                                let payload = JsiValue::Object(vec![
                                    ("id".to_owned(), JsiValue::Number(stream_id as f64)),
                                    ("chunk".to_owned(), JsiValue::String(text)),
                                ]);
                                self.dispatch_or_queue_host_event("HttpStream.chunk", payload);
                            }
                        }
                        pass_processed += 1;
                    }
                    HostCommand::SetVisibility(visible) => {
                        if visible != self.visibility_sent {
                            self.set_visibility(visible);
                            pass_processed += 1;
                        }
                    }
                    HostCommand::A11yAction {
                        node_key,
                        action,
                        value,
                    } => {
                        // Counted whether or not the page handled it: a press on what takes no
                        // press still moves focus, and the window must show (and tell assistive
                        // technology) what changed.
                        self.a11y_perform_action(node_key, &action, value.as_deref());
                        pass_processed += 1;
                    }
                    HostCommand::CommitSelectMenu {
                        node_key,
                        layout_id,
                        document_epoch,
                        value,
                        label,
                    } => {
                        if self.commit_select_menu_selection(
                            node_key,
                            layout_id,
                            document_epoch,
                            &value,
                            &label,
                        ) {
                            pass_processed += 1;
                        }
                    }
                    HostCommand::Quit => {
                        should_quit = true;
                        pass_processed += 1;
                    }
                    HostCommand::Dev(frame) => {
                        should_quit |= self.apply_dev_frame(frame);
                        pass_processed += 1;
                    }
                }
            }
            total_processed += pass_processed;
            if pass_processed > 0 {
                self.commit_current();
            }
            if should_quit {
                break;
            }
        }

        (total_processed, should_quit)
    }

    pub fn set_default_font_family(&mut self, family: Option<String>) {
        if family.as_deref() == self.default_font_family() {
            return;
        }
        self.state.default_font_family = family.map(SharedString::from);
        super::DesktopFonts::install(&self.state, &mut self.doc.host);
        unsafe { self.doc.invalidate_font_metrics() };
    }

    pub fn default_font_family(&self) -> Option<&str> {
        self.state.default_font_family.as_ref().map(|s| s.as_ref())
    }

    pub fn set_ellipsis_cmap_glyph(&mut self, gid: Option<u32>) {
        self.state.ellipsis_cmap_glyph = gid;
    }

    pub fn ellipsis_cmap_glyph(&self) -> Option<u32> {
        self.state.ellipsis_cmap_glyph
    }

    pub fn ensure_text_system(&mut self, ts: Arc<WindowTextSystem>) {
        if self.state.text_system.is_none() {
            self.state.text_system = Some(ts);
            super::DesktopFonts::install(&self.state, &mut self.doc.host);
            unsafe { self.doc.invalidate_font_metrics() };
        }
    }

    pub fn set_environment(&mut self, dark: bool, dpr: f32, rtl: bool, locale: &str) {
        bake_text::TextSystem::set_device_scale(f64::from(dpr));
        unsafe { self.doc.set_environment(dark, dpr, rtl, locale) };
    }

    /// Returns whether it is new. The caller commits.
    pub fn set_device_media(&mut self, device: bake_css::DeviceMedia) -> bool {
        let new = self.doc.device_media() != device;
        if new {
            unsafe { self.doc.set_device_media(device) };
        }
        new
    }

    /// What the system says of motion now. The same value again costs this comparison: no commit and no frame.
    /// Returns whether it is new.
    pub(crate) fn follow_reduced_motion(&mut self, reduced_motion: bool) -> bool {
        let new = self.set_device_media(bake_css::DeviceMedia { reduced_motion, ..self.doc.device_media() });
        if new {
            self.commit_current();
        }
        new
    }

    pub fn set_font_scale(&mut self, font_scale: f32) -> bool {
        let prev = self.doc.font_scale;
        unsafe { self.doc.set_font_scale(font_scale) };
        let next = self.doc.font_scale;
        if (next - prev).abs() <= 1e-4 {
            return false;
        }
        // Commit the relaid-out doc before notifying JS so synchronous `Dimensions` listeners
        // querying layout observe the updated frames immediately.
        if self.doc.viewport_w > 0.0 && self.doc.viewport_h > 0.0 && self.doc.live_nodes > 1 {
            self.commit_current();
        }
        if let Some(rt) = self.runtime.as_ref() {
            rt.set_font_scale(next);
            let payload = bake_jsi::JsiValue::Object(vec![(
                "fontScale".to_owned(),
                bake_jsi::JsiValue::Number(f64::from(next)),
            )]);
            rt.dispatch_host_event("__bakeFontScale", &payload);
        }
        if self.doc.viewport_w > 0.0 && self.doc.viewport_h > 0.0 && self.doc.live_nodes > 1 {
            self.commit_current();
        }
        true
    }

    pub fn font_scale(&self) -> f32 {
        self.doc.font_scale
    }
}

#[cfg(test)]
mod tests {
    use bake_core::tags::Tag;

    use crate::host::BakeDesktopHost;

    #[test]
    fn font_registration_remeasures_warm_text_at_the_same_viewport() {
        let mut host = BakeDesktopHost::new(320., 480., 1.);
        let bundle = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/font-registration");
        // SAFETY: the test owns this live document and mutates it between commits.
        unsafe {
            let doc = &mut host.doc;
            let label = doc.create_baked_node(Tag::Text);
            doc.insert_node(doc.root, label, std::ptr::null_mut());
            doc.set_text(label, "font probe");
            doc.commit(320., 480.);
            assert!(!doc.text_cache.is_empty());
        }
        let runs = host.doc.layout_runs;
        host.set_bundle_dir(Some(bundle));
        assert!(!host.app_fonts().borrow().font_face_set().is_empty());
        assert!(host.doc.text_cache.is_empty());
        assert!(host.doc.layout_dirty());
        unsafe { host.doc.commit(320., 480.) };
        assert!(host.doc.layout_runs > runs);
        assert!(!host.doc.text_cache.is_empty());

        host.set_default_font_family(Some("RegistrationProbe".into()));
        assert!(host.doc.text_cache.is_empty());
        unsafe { host.doc.commit(320., 480.) };
        assert!(!host.doc.text_cache.is_empty());
        host.set_bundle_dir(None);
        assert!(host.doc.text_cache.is_empty());
    }

    #[test]
    fn a_press_the_page_does_not_handle_still_counts_when_it_moves_focus() {
        let mut host = BakeDesktopHost::new(400.0, 600.0, 1.0);
        let js = format!(
            r#"
            var root = __bn.root();
            var field = __bn.create({input});
            __bn.attr(field, "aria-label", "Search");
            __bn.insert(root, field, null);
            var blank = __bn.create({div});
            __bn.insert(root, blank, null);
            __bn.text(blank, "Nothing to focus here");
            globalThis.__bnDispatch = function() {{ return 0; }};
            __bn.commit();
            "#,
            input = Tag::TextInput as u32,
            div = Tag::View as u32,
        );
        host.boot_hermes_and_eval(js.as_bytes(), "commands_a11y.js").expect("eval");
        host.build_scene(400.0, 600.0, 1.0);
        let tree = host.a11y_tree().expect("a tree");
        let field = tree.find_by_role("textbox", Some("Search"))[0].node_key;
        let text = tree.children.iter().find(|n| n.label == "Nothing to focus here").expect("the text").node_key;
        let handle = host.host_handle();

        handle.perform_a11y_action(field, "focus", None);
        assert_eq!(host.drain_host_commands().0, 1);
        assert!(!host.doc.input.focused.is_null());

        handle.perform_a11y_action(text, "invoke", None);
        assert_eq!(host.drain_host_commands().0, 1, "the window is told to show the focus move");
        assert!(host.doc.input.focused.is_null(), "the field lost focus");
    }
}
