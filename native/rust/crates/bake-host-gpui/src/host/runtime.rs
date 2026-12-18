//! `BakeDesktopHost` construction, document reset, bundle/screen/stylesheet loading,
//! Hermes boot, and dev-server hot-reload / HMR integration.

#![allow(unsafe_op_in_unsafe_fn)]

use std::collections::HashMap;
use std::ffi::{CString, c_void};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::time::Instant;

use bake_core::baked::{BakedError, compute_hbc_identity, load_baked_with_params};
use bake_core::doc::{CommitStats, Doc, HostCallbacks};
use bake_jsi::{BakeRuntime, JsiEnvC, JsiValue};

use crate::a11y::A11yLiveTracker;
use crate::dev_client::{DevClient, HostFrame, ServerFrame};
use crate::image_picker::ImagePicker;
use crate::images::SharedMediaCache;
use crate::platform::platform_os_name;

use super::BakeDesktopHost;
use super::callbacks::{
    clear_persisted_state, default_screen_group_store_path, dev_platform_name, gpui_cancel_raf, gpui_cancel_timeout,
    gpui_console_log, gpui_create_custom_view, gpui_create_view, gpui_fetch_cancel,
    gpui_fetch_start, gpui_invoke_module, gpui_load_chunk, gpui_now_ms, gpui_on_commit,
    gpui_request_raf, gpui_schedule_timeout, gpui_set_screen_group, gpui_wake_main, read_persisted_screen_group,
};
use super::handle::{BundleSource, SharedHostState, WakeSignal};
use super::text::{
    gpui_font_metrics, gpui_measure_text, gpui_styled_font_metrics, gpui_styled_measure_text,
};

impl BakeDesktopHost {
    pub fn new(width: f32, height: f32, dpr: f32) -> Self {
        if bake_text::TextSystem::installed().is_none() {
            crate::text_measure::install(None);
        }
        let mut state = Box::new(SharedHostState {
            started_at: Some(Instant::now()),
            ..Default::default()
        });
        let doc = Self::new_doc(&mut state, width, height, dpr);

        let platform_cstr = CString::new(platform_os_name()).unwrap();
        Self {
            runtime: None,
            worker_wake_target: None,
            doc,
            state,
            _platform_cstr: platform_cstr,
            bundle_dir: None,
            active_screen: None,
            active_screen_group: None,
            active_screen_params_json: None,
            initial_props_json: None,
            views: HashMap::new(),
            virtual_lists: HashMap::new(),
            synced_images: HashMap::new(),
            bundle_image_sizes: None,
            decoded_image_notified: HashMap::new(),
            media_cache: SharedMediaCache::default(),
            async_images: true,
            text_edits: HashMap::new(),
            focused_value_on_entry: None,
            a11y_tracker: A11yLiveTracker::default(),
            sheet_focus: Default::default(),
            focus_report: Default::default(),
            pointer_down: false,
            a11y_options_open: 0,
            pointer_over: 0,
            touch_action_lock: 0,
            visibility_sent: true,
            pending_host_events: Vec::new(),
            visual_viewport_emitted: false,
            separate_modal_layer: false,
            modal_insets: [0.0; 4],
            views_before_hermes: 0,
            views_created_on_adopt: 0,
            baked_loaded: false,
            launch_screen: None,
            launch_screen_params: None,
            document_epoch: 0,
            dev: None,
            dev_build: 0,
            visual_dirty: false,
        }
    }

    /// An empty document whose host callbacks reach `state`.
    fn new_doc(state: &mut SharedHostState, width: f32, height: f32, dpr: f32) -> Box<Doc> {
        let host_cb = HostCallbacks {
            ctx: state as *mut SharedHostState as *mut c_void,
            create_view: Some(gpui_create_view),
            create_custom_view: Some(gpui_create_custom_view),
            measure_text: Some(gpui_measure_text),
            font_metrics: Some(gpui_font_metrics),
            ..Default::default()
        };
        let mut doc = Doc::new(host_cb, 1 as *mut c_void);
        doc.styled_measure = Some(gpui_styled_measure_text);
        doc.styled_font_metrics = Some(gpui_styled_font_metrics);
        doc.supports_inline_fragments = true;
        doc.layout.html_pickers = true;
        doc.viewport_w = width;
        doc.viewport_h = height;
        doc.dpr = dpr;
        doc
    }

    /// Load `src` into this host's (empty) document: its stylesheet, the baked first frame when
    /// it has one, then the JS runtime and the bundle.
    pub(crate) fn load_bundle(&mut self, src: &BundleSource) -> Result<(), String> {
        self.launch_screen = src.screen.clone();
        self.launch_screen_params = src.screen_params.clone();
        self.set_bundle_dir(src.bundle_dir.clone());
        if let Some(dir) = &src.bundle_dir {
            self.try_load_sibling_css(dir);
        }
        if let Some(baked) = &src.baked_bytes {
            self.set_screen(src.screen.clone());
            self.set_screen_params(src.screen_params.as_deref());
            if let Err(err) = self.load_baked_first_frame(baked, Some(&src.bundle_bytes)) {
                eprintln!("baked frame refused (fail-closed): {err:?}; mounting from JS");
            }
        } else if let Some(dir) = &src.bundle_dir {
            self.set_screen_params(src.screen_params.as_deref());
            self.resolve_and_load_screen_frame(dir, &src.bundle_bytes, src.screen.as_deref());
        } else {
            self.set_screen(src.screen.clone());
            self.set_screen_params(src.screen_params.as_deref());
        }
        self.boot_hermes_and_eval(&src.bundle_bytes, &src.source_url)
    }

    /// Show `src` in place of what this host shows now (a dev server's `reload`): a new JS
    /// runtime over a new document, for the same window, viewport and environment. The host's
    /// handles, its dev server connection, its module handler and its storage stay.
    pub(crate) fn reload_bundle(&mut self, src: &BundleSource) -> Result<(), String> {
        let was_visible = self.visibility_sent;
        self.reset_document();
        self.load_bundle(src)?;
        if !was_visible {
            self.set_visibility(false);
        }
        self.commit_current();
        Ok(())
    }

    /// Drop the JS runtime and the document, and everything this host holds about them.
    fn reset_document(&mut self) {
        self.runtime = None;
        // The node the focus report holds belongs to the document going away.
        self.forget_focus_report();

        let st = &mut *self.state;
        for module in st.modules.values_mut() {
            module.cancel_subscriptions(&st.host_handle);
        }
        st.sockets.clear();
        st.timers.clear();
        st.rafs.clear();
        st.last_commit = CommitStats::default();
        st.prefetch.cancel_all();
        for cancels in [&st.fetch_cancels, &st.stream_cancels] {
            if let Ok(mut map) = cancels.lock() {
                for cancel in map.values() {
                    cancel.store(true, Ordering::Release);
                }
                map.clear();
            }
        }
        st.host_handle.epoch += 1;
        st.image_picker = ImagePicker::default();

        let old = &self.doc;
        let (dark, rtl, locale, insets, font_scale) = (
            old.dark_mode,
            old.rtl,
            old.locale.clone(),
            old.safe_insets,
            old.font_scale,
        );
        let (external_header, external_tabbar) = (old.external_header, old.external_tabbar);
        let mut doc = Self::new_doc(st, old.viewport_w, old.viewport_h, old.dpr);
        unsafe {
            doc.set_environment(dark, doc.dpr, rtl, &locale);
            doc.set_font_scale(font_scale);
            doc.set_root_insets(insets[0], insets[1], insets[2], insets[3]);
            doc.set_external_chrome(external_header, external_tabbar);
        }
        self.doc = doc;

        self.active_screen = None;
        self.active_screen_group = None;
        self.active_screen_params_json = None;
        self.virtual_lists.clear();
        self.synced_images.clear();
        self.decoded_image_notified.clear();
        self.media_cache = SharedMediaCache::default();
        self.text_edits.clear();
        self.focused_value_on_entry = None;
        self.a11y_tracker = A11yLiveTracker::default();
        self.sheet_focus = Default::default();
        self.pointer_down = false;
        self.a11y_options_open = 0;
        self.pointer_over = 0;
        self.touch_action_lock = 0;
        self.visibility_sent = true;
        self.pending_host_events.clear();
        self.visual_viewport_emitted = false;
        self.separate_modal_layer = false;
        self.views_before_hermes = 0;
        self.views_created_on_adopt = 0;
        self.baked_loaded = false;
        self.document_epoch += 1;
    }

    /// See `document_epoch`.
    pub(crate) fn document_epoch(&self) -> u64 {
        self.document_epoch
    }

    pub(crate) fn wake_signal(&self) -> Arc<WakeSignal> {
        self.state.host_handle.wake.clone()
    }

    /// Connect to the dev server at `addr` (`host:port`), which this host shows `build` of.
    pub(crate) fn connect_dev_server(&mut self, addr: &str, build: u32) {
        let Some(addr) = crate::dev_client::normalize_addr(addr) else { return };
        let handle = self.host_handle();
        let client = DevClient::connect(addr, dev_platform_name(), build, move |frame| handle.dev_frame(frame));
        self.state.dev_console = Some(client.sender());
        self.dev_build = build;
        self.dev = Some(client);
    }

    /// Tell the dev server the build this host was started with is on screen, `ms` after the
    /// host started.
    pub(crate) fn report_dev_shown(&self) {
        let phase = if self.runtime.is_some() { "hydrated" } else { "baked" };
        self.dev_send(HostFrame::Shown { build: self.dev_build, ms: self.state.now_ms(), phase });
    }

    fn dev_send(&self, frame: HostFrame) {
        if let Some(dev) = &self.dev {
            dev.send(frame);
        }
    }

    /// Apply one dev server frame and answer it. Returns whether the host should exit.
    pub(super) fn apply_dev_frame(&mut self, frame: ServerFrame) -> bool {
        let started = Instant::now();
        let ms = |since: Instant| since.elapsed().as_secs_f64() * 1000.0;
        match frame {
            ServerFrame::Css { seq, key, css } => {
                unsafe { self.doc.set_stylesheet(&key, &css) };
                self.commit_current();
                self.dev_send(HostFrame::Applied { seq, level: 0, ms: ms(started) });
            }
            ServerFrame::Js { seq, modules: _, bytes } => {
                let result = match &self.runtime {
                    Some(rt) => rt.eval_bundle(&bytes, &format!("hmr-{seq}.hbc")).map(|()| {
                        rt.take_global_number("__bakeHmrLastLevel")
                            .filter(|level| (0.0..=3.0).contains(level))
                            .map_or(1, |level| level as u8)
                    }),
                    None => Err(format!("{}: no JS runtime to patch", crate::dev_client::NEEDS_RELOAD_MARKER)),
                };
                self.commit_current();
                self.dev_send(match result {
                    Ok(level) => HostFrame::Applied { seq, level, ms: ms(started) },
                    Err(message) => HostFrame::js_error(seq, message),
                });
            }
            ServerFrame::Reload { seq, build, dir } => {
                let result = BundleSource::from_dir(&dir, self.launch_screen.clone(), self.launch_screen_params.clone())
                    .and_then(|src| self.reload_bundle(&src));
                match result {
                    Ok(()) => {
                        self.dev_build = build;
                        if let Some(dev) = &self.dev {
                            dev.set_build(build);
                        }
                        let ms = ms(started);
                        self.dev_send(HostFrame::Applied { seq, level: 3, ms });
                        self.dev_send(HostFrame::Shown { build, ms, phase: "hydrated" });
                    }
                    Err(message) => self.dev_send(HostFrame::Error { seq, message, needs_reload: false }),
                }
            }
            ServerFrame::Restart { .. } => return true,
        }
        false
    }

    pub fn load_stylesheet(&mut self, css: &str) {
        if !css.trim().is_empty() {
            unsafe { self.doc.load_stylesheet(css) };
        }
    }

    /// Auto-load `app.css` alongside `app.hbc` / `frame.baked` when present in `dir`.
    pub fn try_load_sibling_css(&mut self, dir: &Path) -> bool {
        if self.bundle_dir.is_none() {
            self.bundle_dir = Some(dir.to_path_buf());
        }
        let css_path = dir.join("app.css");
        if let Ok(css) = std::fs::read_to_string(&css_path) {
            if !css.trim().is_empty() {
                unsafe { self.doc.set_stylesheet("app.css", &css) };
                return true;
            }
        }
        false
    }

    pub fn set_screen(&mut self, screen: Option<String>) {
        self.active_screen = screen.and_then(|s| {
            let t = s.trim().to_string();
            if t.is_empty() { None } else { Some(t) }
        });
    }

    pub fn set_screen_params(&mut self, params_json: Option<&str>) {
        let parsed = params_json
            .map(bake_core::screen::parse_screen_params_json)
            .unwrap_or_default();
        self.active_screen_params_json = if parsed.is_empty() {
            None
        } else {
            Some(bake_core::screen::params_to_json(&parsed))
        };
    }

    pub fn active_screen_params_json(&self) -> Option<&str> {
        self.active_screen_params_json.as_deref()
    }

    /// Forget what earlier launches of the bundle in `bundle_dir` saved on this machine, so the
    /// next `load_bundle` starts as a first launch does. Module storage is not on disk.
    pub fn clear_persisted_state(bundle_dir: &Path) {
        clear_persisted_state(bundle_dir);
    }

    pub fn set_screen_group_store_path(&mut self, path: PathBuf) {
        self.state.screen_group_store_path = Some(path);
    }

    pub fn active_screen_group(&self) -> Option<&str> {
        self.active_screen_group.as_deref()
    }

    pub fn active_screen(&self) -> Option<&str> {
        self.active_screen.as_deref()
    }

    /// Resolve launch screen + active group fail-closed (`explicit` + persisted `saved_group` ->
    /// `manifest.json`) and load its paired `.baked` frame if the screen is baked.
    pub fn resolve_and_load_screen_frame(
        &mut self,
        bundle_dir: &Path,
        bundle_bytes: &[u8],
        explicit_screen: Option<&str>,
    ) -> bake_core::screen::ResolvedScreen {
        if self.bundle_dir.is_none() {
            self.bundle_dir = Some(bundle_dir.to_path_buf());
        }
        if self.state.screen_group_store_path.is_none() {
            self.state.screen_group_store_path = Some(default_screen_group_store_path(bundle_dir));
        }
        let saved_group = self
            .state
            .screen_group_store_path
            .as_deref()
            .and_then(read_persisted_screen_group);
        let manifest_json = std::fs::read_to_string(bundle_dir.join("manifest.json")).ok();
        let resolved = bake_core::screen::resolve_screen(
            explicit_screen,
            saved_group.as_deref(),
            manifest_json.as_deref(),
        );
        self.active_screen = resolved.screen.clone();
        self.active_screen_group = resolved.group.clone();
        let raw_query = self
            .active_screen_params_json
            .as_deref()
            .map(bake_core::screen::parse_screen_params_json)
            .unwrap_or_default();
        let merged = bake_core::screen::build_frame_params(&resolved, &raw_query);
        self.active_screen_params_json = if merged.is_empty() {
            None
        } else {
            Some(bake_core::screen::params_to_json(&merged))
        };
        if resolved.error.is_none() {
            if let Some(ref manifest) = manifest_json {
                let allow_http = std::env::var("BAKE_ALLOW_HTTP_PREFETCH")
                    .is_ok_and(|v| v == "1" || v.eq_ignore_ascii_case("true"));
                let mut storage_pairs: Vec<(String, String)> = self
                    .state
                    .storage
                    .iter()
                    .filter_map(|(k, v)| match v {
                        JsiValue::String(s) => Some((k.clone(), s.clone())),
                        JsiValue::Bool(b) => Some((k.clone(), if *b { "true" } else { "false" }.to_owned())),
                        JsiValue::Number(n) if n.is_finite() => {
                            let s = if n.fract() == 0.0 && *n >= i64::MIN as f64 && *n <= i64::MAX as f64 {
                                (*n as i64).to_string()
                            } else {
                                n.to_string()
                            };
                            Some((k.clone(), s))
                        }
                        _ => None,
                    })
                    .collect();
                if let Some(keys) = bake_core::prefetch::prefetch_input_keys(manifest, resolved.screen.as_deref()) {
                    let handle = self.state.host_handle.clone();
                    for key in keys.storage {
                        if let Some(rest) = key.strip_prefix("kv:") {
                            if let Some((store_id, item_key)) = rest.split_once('/') {
                                if let Some(module) = self.state.modules.get_mut("KvStorage") {
                                    let args = [
                                        JsiValue::String(item_key.to_owned()),
                                        JsiValue::Object(vec![("id".to_owned(), JsiValue::String(store_id.to_owned()))]),
                                    ];
                                    if let Some(crate::host::DesktopModuleResult::Sync(Ok(JsiValue::String(val)))) =
                                        module.invoke("getString", 0, &args, &handle)
                                    {
                                        storage_pairs.push((key, val));
                                    }
                                }
                            }
                        } else if let Some(item_key) = key.strip_prefix("secure:") {
                            if let Some(module) = self.state.modules.get_mut("SecureStorage") {
                                let args = [JsiValue::String(item_key.to_owned())];
                                if let Some(crate::host::DesktopModuleResult::Sync(Ok(JsiValue::String(val)))) =
                                    module.invoke("getItemSync", 0, &args, &handle)
                                {
                                    storage_pairs.push((key, val));
                                }
                            }
                        }
                    }
                }
                let storage_json = if storage_pairs.is_empty() {
                    None
                } else {
                    Some(bake_core::screen::params_to_json(&storage_pairs))
                };
                let prefetches = bake_core::prefetch::resolve_prefetches(
                    manifest,
                    resolved.screen.as_deref(),
                    self.active_screen_params_json.as_deref(),
                    self.initial_props_json.as_deref(),
                    storage_json.as_deref(),
                    allow_http,
                );
                if !prefetches.is_empty() {
                    self.state.prefetch.start_with_hooks(
                        prefetches,
                        allow_http,
                        self.state.prepare_request.clone(),
                        None,
                    );
                }
            }
        }
        if let Some(ref rel) = resolved.frame_rel_path {
            let frame_path = bundle_dir.join(rel);
            if let Ok(bytes) = std::fs::read(&frame_path) {
                if let Err(err) = self.load_baked_first_frame(&bytes, Some(bundle_bytes)) {
                    eprintln!("baked frame refused (fail-closed): {err:?}; mounting from JS");
                }
            }
        }
        resolved
    }

    /// Cold-start step 1 (BEFORE Hermes): load `.baked` and lay out the first frame.
    pub fn load_baked_first_frame(
        &mut self,
        baked_bytes: &[u8],
        bundle_bytes: Option<&[u8]>,
    ) -> Result<CommitStats, BakedError> {
        let expected = bundle_bytes
            .filter(|b| b.len() >= 20)
            .map(compute_hbc_identity);
        load_baked_with_params(
            &mut self.doc,
            baked_bytes,
            expected,
            self.active_screen_params_json.as_deref(),
        )?;
        self.baked_loaded = true;
        let stats = self.commit_current();
        self.views_before_hermes = self.state.views_created;
        Ok(stats)
    }

    /// Cold-start step 2: boot Hermes, evaluate `.hbc`/`.js` bundle, adopt baked views,
    /// and record `views_created_on_adopt`.
    pub fn boot_hermes_and_eval(&mut self, bundle_bytes: &[u8], source_url: &str) -> Result<(), String> {
        self.boot_hermes_with_prelude(None, bundle_bytes, source_url)
    }

    /// Boot Hermes with an optional small JS prelude evaluated before `bundle_bytes`.
    pub fn boot_hermes_with_prelude(
        &mut self,
        prelude_js: Option<&str>,
        bundle_bytes: &[u8],
        source_url: &str,
    ) -> Result<(), String> {
        let before = self.state.views_created;
        self.state.bundle_dir = self.bundle_dir.clone();
        let wake_target = std::sync::Arc::new(self.state.host_handle.clone());
        let wake_ctx = std::sync::Arc::as_ptr(&wake_target) as *mut c_void;
        self.worker_wake_target = Some(wake_target);
        let state_ptr: *mut SharedHostState = &mut *self.state;
        let jsi_env = JsiEnvC {
            ctx: state_ptr as *mut c_void,
            schedule_timeout: Some(gpui_schedule_timeout),
            cancel_timeout: Some(gpui_cancel_timeout),
            request_raf: Some(gpui_request_raf),
            cancel_raf: Some(gpui_cancel_raf),
            now_ms: Some(gpui_now_ms),
            console_log: Some(gpui_console_log),
            on_commit: Some(gpui_on_commit),
            fetch_start: Some(gpui_fetch_start),
            fetch_cancel: Some(gpui_fetch_cancel),
            invoke_module: Some(gpui_invoke_module),
            set_screen_group: Some(gpui_set_screen_group),
            platform_os: self._platform_cstr.as_ptr(),
            load_chunk: Some(gpui_load_chunk),
            wake_main: Some(gpui_wake_main),
            wake_ctx,
            ..Default::default()
        };
        let doc_ptr: *mut Doc = &mut *self.doc;
        let rt = unsafe {
            BakeRuntime::new(
                doc_ptr,
                &jsi_env,
                self.doc.viewport_w,
                self.doc.viewport_h,
                self.doc.dpr,
            )
        };
        if let Some(ref screen) = self.active_screen {
            rt.set_screen(Some(screen));
        }
        if let Some(ref group) = self.active_screen_group {
            rt.set_screen_group(Some(group));
        }
        if let Some(ref params_json) = self.active_screen_params_json {
            let parsed = bake_core::screen::parse_screen_params_json(params_json);
            if !parsed.is_empty() {
                let val = JsiValue::Object(
                    parsed
                        .into_iter()
                        .map(|(k, v)| (k, JsiValue::String(v)))
                        .collect(),
                );
                rt.set_screen_params(Some(&val));
            }
        }
        if let Some(ref props_json) = self.initial_props_json {
            let trimmed = props_json.trim();
            if !trimmed.is_empty() {
                let escaped = bake_core::prefetch::encode_json_string(trimmed);
                let script = format!("globalThis.__bakeInitialProps = JSON.parse(\"{escaped}\");");
                let _ = rt.eval_bundle(script.as_bytes(), "initial_props.js");
            }
        }
        const DESKTOP_BUILTIN_MODULES: &[(&str, &[&str])] = &[
            ("Platform", &["info", "getOS", "delay"]),
            ("Clipboard", &["writeText", "readText", "setString", "getString"]),
            ("Linking", &["canOpenURL", "getInitialURL", "getInitialURLSync", "openURL"]),
            ("Share", &["share"]),
            ("BakeDialogs", &["alert", "confirm", "prompt", "showAlert", "pickImages"]),
            ("HttpStream", &["open", "abort"]),
            ("Storage", &["set", "setItem", "get", "getItem", "keys"]),
        ];
        let mut allowed_modules: Vec<String> = Vec::new();
        let mut allowed_methods: Vec<(String, Vec<String>)> = Vec::new();
        for (name, methods) in DESKTOP_BUILTIN_MODULES {
            allowed_modules.push((*name).to_owned());
            allowed_methods.push((
                (*name).to_owned(),
                methods.iter().map(|m| (*m).to_owned()).collect(),
            ));
        }
        let mut module_constants: Vec<(String, JsiValue)> = Vec::new();
        for module in self.state.modules.values() {
            let name = module.name.as_ref().to_owned();
            let members = module.member_names();
            if let Some((_, existing)) = allowed_methods.iter_mut().find(|(n, _)| n == &name) {
                for m in members {
                    if !existing.contains(&m) {
                        existing.push(m);
                    }
                }
            } else {
                allowed_modules.push(name.clone());
                allowed_methods.push((name.clone(), members));
            }
            let consts = module.constants();
            if !consts.is_empty() {
                module_constants.push((name, JsiValue::Object(consts)));
            }
        }
        rt.set_global(
            "__bnAllowedModules",
            &JsiValue::Array(allowed_modules.into_iter().map(JsiValue::String).collect()),
        );
        rt.set_global(
            "__bnAllowedMethods",
            &JsiValue::Object(
                allowed_methods
                    .into_iter()
                    .map(|(n, ms)| (n, JsiValue::Array(ms.into_iter().map(JsiValue::String).collect())))
                    .collect(),
            ),
        );
        if !module_constants.is_empty() {
            rt.set_global("__bnModuleConstants", &JsiValue::Object(module_constants));
        }
        if self.state.module_handler.is_some() {
            rt.set_global("__bnAllowUnregisteredModules", &JsiValue::Bool(true));
        }
        if let Some(pre) = prelude_js {
            if !pre.trim().is_empty() {
                rt.eval_bundle(pre.as_bytes(), "prelude.js")?;
            }
        }
        rt.eval_bundle(bundle_bytes, source_url)?;
        self.runtime = Some(rt);
        self.flush_due_timers();
        self.commit_current();
        self.views_created_on_adopt = self.state.views_created.saturating_sub(before);
        self.state
            .prefetch
            .schedule_grace_cleanup(std::time::Duration::from_secs(3));

        let pending = std::mem::take(&mut self.pending_host_events);
        let had_pending = !pending.is_empty();
        if let Some(rt) = &self.runtime {
            for (name, payload) in pending {
                rt.dispatch_host_event(&name, &payload);
            }
        }
        if !self.visual_viewport_emitted {
            self.emit_visual_viewport();
        }
        if had_pending {
            self.commit_current();
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_core::baked::encode_baked_from_doc;
    use bake_core::tags::Tag;

    fn sample_baked(label: &str, hbc_identity: u64) -> Vec<u8> {
        let mut doc = Doc::new(HostCallbacks::default(), 1 as *mut c_void);
        unsafe {
            let n = doc.create_node(Tag::Text);
            doc.set_text(n, label);
            doc.insert_node(doc.root, n, std::ptr::null_mut());
            encode_baked_from_doc(&doc, "", 0, hbc_identity, 400.0, 300.0)
        }
    }

    fn text_bundle(label: &str) -> Vec<u8> {
        format!(
            r#"
            var tree = __bn.takeHydrationTree();
            if (tree && tree.children.length === 1) {{
                __bn.text(tree.children[0].h, {label:?});
            }} else {{
                var n = __bn.create({text});
                __bn.text(n, {label:?});
                __bn.insert(__bn.root(), n, null);
            }}
            __bn.commit();
            "#,
            text = Tag::Text as u32
        )
        .into_bytes()
    }

    fn root_texts(host: &BakeDesktopHost) -> Vec<String> {
        unsafe {
            (*host.doc.root)
                .children
                .iter()
                .filter_map(|&child| (*child).text.as_deref().map(str::to_owned))
                .collect()
        }
    }

    #[test]
    fn load_bundle_falls_back_to_js_when_explicit_baked_mismatches_bundle() {
        let bundle_bytes = text_bundle("Live B");
        let wrong_id = compute_hbc_identity(&bundle_bytes) ^ 0xff;
        let stale_baked = sample_baked("Stale A", wrong_id);

        let mut host = BakeDesktopHost::new(400.0, 300.0, 1.0);
        host.load_bundle(&BundleSource {
            bundle_bytes,
            source_url: "app.js".to_string(),
            baked_bytes: Some(stale_baked),
            bundle_dir: None,
            screen: None,
            screen_params: None,
        })
        .expect("mismatched baked must fall back to JS instead of aborting load_bundle");

        assert!(!host.baked_loaded, "mismatched baked frame must not be loaded");
        assert_eq!(host.views_before_hermes, 0, "mismatched baked frame must create zero views");
        assert_eq!(root_texts(&host), vec!["Live B"]);
    }

    #[test]
    fn load_bundle_falls_back_to_js_when_explicit_baked_is_corrupt() {
        let bundle_bytes = text_bundle("Live After Corrupt");
        let mut host = BakeDesktopHost::new(400.0, 300.0, 1.0);
        host.load_bundle(&BundleSource {
            bundle_bytes,
            source_url: "app.js".to_string(),
            baked_bytes: Some(b"not a valid baked snapshot".to_vec()),
            bundle_dir: None,
            screen: None,
            screen_params: None,
        })
        .expect("corrupt baked must fall back to JS instead of aborting load_bundle");

        assert!(!host.baked_loaded);
        assert_eq!(host.views_before_hermes, 0);
        assert_eq!(root_texts(&host), vec!["Live After Corrupt"]);
    }

    #[test]
    fn load_bundle_adopts_when_explicit_baked_matches_bundle() {
        let bundle_bytes = text_bundle("Matched Screen");
        let hbc_id = compute_hbc_identity(&bundle_bytes);
        let matching_baked = sample_baked("Matched Screen", hbc_id);

        let mut host = BakeDesktopHost::new(400.0, 300.0, 1.0);
        host.load_bundle(&BundleSource {
            bundle_bytes,
            source_url: "app.js".to_string(),
            baked_bytes: Some(matching_baked),
            bundle_dir: None,
            screen: None,
            screen_params: None,
        })
        .expect("matching baked loads and adopts");

        assert!(host.baked_loaded, "matching baked frame should load");
        assert_eq!(host.views_before_hermes, 1);
        assert_eq!(host.views_created_on_adopt, 0);
        assert_eq!(root_texts(&host), vec!["Matched Screen"]);
    }
}
