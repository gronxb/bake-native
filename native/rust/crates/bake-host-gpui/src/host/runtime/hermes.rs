//! Hermes environment and desktop module installation.
use super::super::callbacks::{
    gpui_cancel_raf, gpui_cancel_timeout, gpui_console_log, gpui_fetch_cancel, gpui_fetch_start,
    gpui_invoke_module, gpui_load_chunk, gpui_now_ms, gpui_on_commit, gpui_request_raf,
    gpui_root_window_origin, gpui_schedule_timeout, gpui_set_screen_group, gpui_wake_main,
};
use super::{BakeDesktopHost, JsiValue, SharedHostState};
use bake_jsi::{BakeRuntime, JsiEnvC};
use std::ffi::c_void;

impl BakeDesktopHost {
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
        let before = self.views_created();
        self.state.bundle_dir = self.bundle_dir.clone();
        let wake_target = std::sync::Arc::new(self.state.host_handle.clone());
        let wake_ctx = std::sync::Arc::as_ptr(&wake_target) as *mut c_void;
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
            root_window_origin: Some(gpui_root_window_origin),
            ..Default::default()
        };
        let rt = unsafe {
            BakeRuntime::new(
                &mut *self.doc,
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
        const DESKTOP_BUILTIN_MODULES: &[(&str, &[&str])] = &[
            ("Platform", &["info", "getOS", "delay"]),
            ("Clipboard", &["writeText", "readText", "setString", "getString"]),
            (
                "Linking",
                &["canOpenURL", "getInitialURL", "getInitialURLSync", "openURL"],
            ),
            ("Share", &["share"]),
            (
                "BakeDialogs",
                &["alert", "confirm", "prompt", "showAlert", "canPresentAlert", "dismissAlert", "pickImages"],
            ),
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
        if let Some((sw, sh, sdpr)) = self.screen_size {
            rt.set_global(
                "__bnScreenMetrics",
                &JsiValue::Object(vec![
                    ("width".to_owned(), JsiValue::Number(sw as f64)),
                    ("height".to_owned(), JsiValue::Number(sh as f64)),
                    ("scale".to_owned(), JsiValue::Number(sdpr as f64)),
                ]),
            );
        }
        if let Some(pre) = prelude_js {
            if !pre.trim().is_empty() {
                rt.eval_bundle(pre.as_bytes(), "prelude.js")?;
            }
        }
        rt.eval_bundle(bundle_bytes, source_url)?;
        // On error the local runtime drops before its wake context. On success
        // join the previous runtime's workers while their context is still alive.
        self.runtime = Some(rt);
        self.worker_wake_target = Some(wake_target);
        self.flush_due_timers();
        self.commit_current();
        self.views_created_on_adopt = self.views_created().saturating_sub(before);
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
        if had_pending {
            self.commit_current();
        }
        Ok(())
    }
}
