//! Safe Rust bindings over `native/jsi/bake_jsi_c.{h,cpp}` (Hermes + Signal Engine JSI `NativeState` handles).

#![allow(unsafe_op_in_unsafe_fn)]

pub mod doc_ops;
mod gpu;
mod keyboard;

pub use keyboard::KeyEvent;

pub use doc_ops::{
    JsiDocHandle, JsiDocOps, bake_jsi_runtime_new, bake_jsi_runtime_new_with_ops, ops_for,
};

use std::ffi::{c_char, c_int, c_void, CStr, CString};

use bake_core::doc::{CommitStats, Doc};
use bake_core::ffi::BakeAppLocale;
use bake_core::locale::AppLocale;
use bake_core::node::Node;
use bake_host::NativeHostConfig;

#[repr(C)]
pub struct BakeJsiRuntimeRaw {
    _private: [u8; 0],
}

#[repr(C)]
pub struct BakeJsiValueRaw {
    _private: [u8; 0],
}

#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BakeJsiValueKind {
    Undefined = 0,
    Null = 1,
    Bool = 2,
    Number = 3,
    String = 4,
    Array = 5,
    Object = 6,
    Bytes = 7,
}

/// Typed JS value exchanged across the JSI C ABI without JSON serialization.
#[derive(Debug, Clone, PartialEq)]
pub enum JsiValue {
    Undefined,
    Null,
    Bool(bool),
    Number(f64),
    String(String),
    Array(Vec<JsiValue>),
    Object(Vec<(String, JsiValue)>),
    Bytes(Vec<u8>),
}

impl JsiValue {
    pub fn as_bool(&self) -> Option<bool> {
        match self {
            JsiValue::Bool(b) => Some(*b),
            _ => None,
        }
    }

    pub fn as_f64(&self) -> Option<f64> {
        match self {
            JsiValue::Number(n) => Some(*n),
            _ => None,
        }
    }

    pub fn as_u64(&self) -> Option<u64> {
        match self {
            JsiValue::Number(n) if n.is_finite() && *n >= 0.0 => Some(*n as u64),
            _ => None,
        }
    }

    pub fn as_str(&self) -> Option<&str> {
        match self {
            JsiValue::String(s) => Some(s.as_str()),
            _ => None,
        }
    }

    pub fn as_bytes(&self) -> Option<&[u8]> {
        match self {
            JsiValue::Bytes(b) => Some(b.as_slice()),
            _ => None,
        }
    }

    pub fn as_array(&self) -> Option<&[JsiValue]> {
        match self {
            JsiValue::Array(items) => Some(items.as_slice()),
            _ => None,
        }
    }

    pub fn as_object(&self) -> Option<&[(String, JsiValue)]> {
        match self {
            JsiValue::Object(entries) => Some(entries.as_slice()),
            _ => None,
        }
    }

    pub fn get(&self, key: &str) -> Option<&JsiValue> {
        match self {
            JsiValue::Object(entries) => entries.iter().find(|(k, _)| k == key).map(|(_, v)| v),
            _ => None,
        }
    }

    pub fn to_lossy_string(&self) -> String {
        match self {
            JsiValue::String(s) => s.clone(),
            JsiValue::Undefined | JsiValue::Null => String::new(),
            JsiValue::Bool(b) => b.to_string(),
            JsiValue::Number(n) => n.to_string(),
            JsiValue::Bytes(b) => String::from_utf8_lossy(b).into_owned(),
            JsiValue::Array(_) | JsiValue::Object(_) => String::new(),
        }
    }

    pub fn object_from_string_pairs<'a>(
        pairs: impl IntoIterator<Item = (&'a str, &'a str)>,
    ) -> Self {
        JsiValue::Object(
            pairs
                .into_iter()
                .map(|(k, v)| (k.to_owned(), JsiValue::String(v.to_owned())))
                .collect(),
        )
    }

    pub fn to_string_pairs(&self) -> Vec<(String, String)> {
        match self {
            JsiValue::Object(entries) => entries
                .iter()
                .filter_map(|(k, v)| match v {
                    JsiValue::String(s) => Some((k.clone(), s.clone())),
                    JsiValue::Number(n) => Some((k.clone(), n.to_string())),
                    JsiValue::Bool(b) => Some((k.clone(), b.to_string())),
                    _ => None,
                })
                .collect(),
            _ => Vec::new(),
        }
    }

    /// Reads a borrowed C `bake_jsi_value*` into an owned Rust `JsiValue`.
    ///
    /// # Safety
    /// `raw` must be null or a valid pointer to a `bake_jsi_value`.
    pub unsafe fn from_raw(raw: *const BakeJsiValueRaw) -> Self {
        if raw.is_null() {
            return JsiValue::Undefined;
        }
        match bake_jsi_value_get_kind(raw) {
            BakeJsiValueKind::Undefined => JsiValue::Undefined,
            BakeJsiValueKind::Null => JsiValue::Null,
            BakeJsiValueKind::Bool => JsiValue::Bool(bake_jsi_value_get_bool(raw) != 0),
            BakeJsiValueKind::Number => JsiValue::Number(bake_jsi_value_get_number(raw)),
            BakeJsiValueKind::String => {
                let mut len = 0usize;
                let ptr = bake_jsi_value_get_string(raw, &mut len);
                if ptr.is_null() || len == 0 {
                    JsiValue::String(String::new())
                } else {
                    let slice = std::slice::from_raw_parts(ptr as *const u8, len);
                    JsiValue::String(String::from_utf8_lossy(slice).into_owned())
                }
            }
            BakeJsiValueKind::Bytes => {
                let mut len = 0usize;
                let ptr = bake_jsi_value_get_bytes(raw, &mut len);
                if ptr.is_null() || len == 0 {
                    JsiValue::Bytes(Vec::new())
                } else {
                    JsiValue::Bytes(std::slice::from_raw_parts(ptr, len).to_vec())
                }
            }
            BakeJsiValueKind::Array => {
                let n = bake_jsi_value_count(raw);
                let mut items = Vec::with_capacity(n);
                for i in 0..n {
                    items.push(Self::from_raw(bake_jsi_value_item(raw, i)));
                }
                JsiValue::Array(items)
            }
            BakeJsiValueKind::Object => {
                let n = bake_jsi_value_count(raw);
                let mut entries = Vec::with_capacity(n);
                for i in 0..n {
                    let mut klen = 0usize;
                    let kptr = bake_jsi_value_key(raw, i, &mut klen);
                    let key = if kptr.is_null() || klen == 0 {
                        String::new()
                    } else {
                        String::from_utf8_lossy(std::slice::from_raw_parts(kptr as *const u8, klen))
                            .into_owned()
                    };
                    let val = Self::from_raw(bake_jsi_value_item(raw, i));
                    entries.push((key, val));
                }
                JsiValue::Object(entries)
            }
        }
    }

    /// Allocates an owned C `bake_jsi_value*` representing this value.
    /// Caller (or the C++ consumer) must free it via `bake_jsi_value_free`.
    pub fn to_raw(&self) -> *mut BakeJsiValueRaw {
        unsafe {
            match self {
                JsiValue::Undefined => bake_jsi_value_new_undefined(),
                JsiValue::Null => bake_jsi_value_new_null(),
                JsiValue::Bool(b) => bake_jsi_value_new_bool(u8::from(*b)),
                JsiValue::Number(n) => bake_jsi_value_new_number(*n),
                JsiValue::String(s) => {
                    bake_jsi_value_new_string(s.as_ptr() as *const c_char, s.len())
                }
                JsiValue::Bytes(b) => bake_jsi_value_new_bytes(b.as_ptr(), b.len()),
                JsiValue::Array(items) => {
                    let arr = bake_jsi_value_new_array(items.len());
                    for item in items {
                        bake_jsi_value_array_push(arr, item.to_raw());
                    }
                    arr
                }
                JsiValue::Object(entries) => {
                    let obj = bake_jsi_value_new_object(entries.len());
                    for (k, v) in entries {
                        bake_jsi_value_object_set(
                            obj,
                            k.as_ptr() as *const c_char,
                            k.len(),
                            v.to_raw(),
                        );
                    }
                    obj
                }
            }
        }
    }
}

impl From<bool> for JsiValue {
    fn from(v: bool) -> Self {
        JsiValue::Bool(v)
    }
}
impl From<f64> for JsiValue {
    fn from(v: f64) -> Self {
        JsiValue::Number(v)
    }
}
impl From<i32> for JsiValue {
    fn from(v: i32) -> Self {
        JsiValue::Number(v as f64)
    }
}
impl From<u32> for JsiValue {
    fn from(v: u32) -> Self {
        JsiValue::Number(v as f64)
    }
}
impl From<&str> for JsiValue {
    fn from(v: &str) -> Self {
        JsiValue::String(v.to_owned())
    }
}
impl From<String> for JsiValue {
    fn from(v: String) -> Self {
        JsiValue::String(v)
    }
}
impl From<Vec<u8>> for JsiValue {
    fn from(v: Vec<u8>) -> Self {
        JsiValue::Bytes(v)
    }
}
impl<T: Into<JsiValue>> From<Option<T>> for JsiValue {
    fn from(v: Option<T>) -> Self {
        match v {
            Some(inner) => inner.into(),
            None => JsiValue::Null,
        }
    }
}

struct OwnedRawValue(*mut BakeJsiValueRaw);

impl OwnedRawValue {
    fn new(v: &JsiValue) -> Self {
        Self(v.to_raw())
    }

    fn as_ptr(&self) -> *const BakeJsiValueRaw {
        self.0
    }
}

impl Drop for OwnedRawValue {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe { bake_jsi_value_free(self.0) };
        }
    }
}

#[repr(C)]
#[derive(Debug, Clone, Copy, Default)]
pub struct FinalizerStats {
    pub main_thread_hash: u64,
    pub total_finalized: u32,
    pub same_thread_finalized: u32,
    pub other_thread_finalized: u32,
    pub last_finalizer_thread_hash: u64,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct JsiEnvC {
    pub ctx: *mut c_void,
    pub schedule_timeout: Option<unsafe extern "C" fn(ctx: *mut c_void, id: u32, delay_ms: f64, repeat: u8)>,
    pub cancel_timeout: Option<unsafe extern "C" fn(ctx: *mut c_void, id: u32)>,
    pub request_raf: Option<unsafe extern "C" fn(ctx: *mut c_void, id: u32)>,
    pub cancel_raf: Option<unsafe extern "C" fn(ctx: *mut c_void, id: u32)>,
    pub now_ms: Option<unsafe extern "C" fn(ctx: *mut c_void) -> f64>,
    pub console_log: Option<unsafe extern "C" fn(ctx: *mut c_void, level: c_int, msg: *const c_char)>,
    pub on_commit: Option<unsafe extern "C" fn(ctx: *mut c_void, stats: CommitStats)>,
    pub fetch_start: Option<
        unsafe extern "C" fn(
            ctx: *mut c_void,
            req_id: u32,
            url: *const c_char,
            method: *const c_char,
            headers: *const BakeJsiValueRaw,
            body: *const c_char,
        ),
    >,
    pub fetch_cancel: Option<unsafe extern "C" fn(ctx: *mut c_void, req_id: u32)>,
    pub invoke_module: Option<
        unsafe extern "C" fn(
            ctx: *mut c_void,
            req_id: u32,
            module_name: *const c_char,
            method_name: *const c_char,
            args: *const BakeJsiValueRaw,
            out_result: *mut *mut BakeJsiValueRaw,
            err_buf: *mut c_char,
            err_cap: usize,
        ) -> c_int,
    >,
    pub invoke_view_command: Option<
        unsafe extern "C" fn(
            ctx: *mut c_void,
            req_id: u32,
            node_key: f64,
            view_name: *const c_char,
            cmd_name: *const c_char,
            args: *const BakeJsiValueRaw,
            out_result: *mut *mut BakeJsiValueRaw,
            err_buf: *mut c_char,
            err_cap: usize,
        ) -> c_int,
    >,
    pub set_screen_group: Option<unsafe extern "C" fn(ctx: *mut c_void, group: *const c_char)>,
    pub save_locale: Option<unsafe extern "C" fn(ctx: *mut c_void, tag: *const c_char)>,
    pub platform_os: *const c_char,
    pub load_chunk: Option<
        unsafe extern "C" fn(
            ctx: *mut c_void,
            chunk_id: *const c_char,
            out_ptr: *mut *const u8,
            out_len: *mut usize,
            out_release: *mut Option<unsafe extern "C" fn(release_ctx: *mut c_void, ptr: *const u8, len: usize)>,
            out_release_ctx: *mut *mut c_void,
            err_buf: *mut c_char,
            err_cap: usize,
        ) -> c_int,
    >,
    pub wake_main: Option<unsafe extern "C" fn(ctx: *mut c_void)>,
    pub wake_ctx: *mut c_void,
    pub root_window_origin: Option<unsafe extern "C" fn(ctx: *mut c_void, out_x: *mut f32, out_y: *mut f32)>,
}

impl Default for JsiEnvC {
    fn default() -> Self {
        Self {
            ctx: std::ptr::null_mut(),
            schedule_timeout: None,
            cancel_timeout: None,
            request_raf: None,
            cancel_raf: None,
            now_ms: None,
            console_log: None,
            on_commit: None,
            fetch_start: None,
            fetch_cancel: None,
            invoke_module: None,
            invoke_view_command: None,
            set_screen_group: None,
            save_locale: None,
            platform_os: std::ptr::null(),
            load_chunk: None,
            wake_main: None,
            wake_ctx: std::ptr::null_mut(),
            root_window_origin: None,
        }
    }
}

unsafe extern "C" {
    pub fn bake_jsi_value_get_kind(v: *const BakeJsiValueRaw) -> BakeJsiValueKind;
    pub fn bake_jsi_value_get_bool(v: *const BakeJsiValueRaw) -> u8;
    pub fn bake_jsi_value_get_number(v: *const BakeJsiValueRaw) -> f64;
    pub fn bake_jsi_value_get_string(v: *const BakeJsiValueRaw, out_len: *mut usize) -> *const c_char;
    pub fn bake_jsi_value_get_bytes(v: *const BakeJsiValueRaw, out_len: *mut usize) -> *const u8;
    pub fn bake_jsi_value_count(v: *const BakeJsiValueRaw) -> usize;
    pub fn bake_jsi_value_item(v: *const BakeJsiValueRaw, index: usize) -> *const BakeJsiValueRaw;
    pub fn bake_jsi_value_key(v: *const BakeJsiValueRaw, index: usize, out_len: *mut usize) -> *const c_char;

    pub fn bake_jsi_value_new_undefined() -> *mut BakeJsiValueRaw;
    pub fn bake_jsi_value_new_null() -> *mut BakeJsiValueRaw;
    pub fn bake_jsi_value_new_bool(b: u8) -> *mut BakeJsiValueRaw;
    pub fn bake_jsi_value_new_number(n: f64) -> *mut BakeJsiValueRaw;
    pub fn bake_jsi_value_new_string(utf8: *const c_char, len: usize) -> *mut BakeJsiValueRaw;
    pub fn bake_jsi_value_new_bytes(bytes: *const u8, len: usize) -> *mut BakeJsiValueRaw;
    pub fn bake_jsi_value_new_array(reserve: usize) -> *mut BakeJsiValueRaw;
    pub fn bake_jsi_value_new_object(reserve: usize) -> *mut BakeJsiValueRaw;
    pub fn bake_jsi_value_array_push(arr: *mut BakeJsiValueRaw, item: *mut BakeJsiValueRaw);
    pub fn bake_jsi_value_object_set(
        obj: *mut BakeJsiValueRaw,
        key: *const c_char,
        key_len: usize,
        val: *mut BakeJsiValueRaw,
    );
    pub fn bake_jsi_value_free(v: *mut BakeJsiValueRaw);

    pub fn bake_jsi_runtime_free(rt: *mut BakeJsiRuntimeRaw);
    pub fn bake_jsi_runtime_free_then(
        rt: *mut BakeJsiRuntimeRaw,
        freed: Option<unsafe extern "C" fn(ctx: *mut c_void)>,
        ctx: *mut c_void,
    );
    pub fn bake_jsi_runtime_close(rt: *mut BakeJsiRuntimeRaw);
    pub fn bake_jsi_update_viewport(rt: *mut BakeJsiRuntimeRaw, w: f32, h: f32, dpr: f32);
    pub fn bake_jsi_set_font_scale(rt: *mut BakeJsiRuntimeRaw, font_scale: f32);
    pub fn bake_jsi_set_locale(
        rt: *mut BakeJsiRuntimeRaw,
        locale: *const BakeAppLocale,
        host_property: *const c_char,
        can_save: u8,
    );
    pub fn bake_jsi_set_screen(rt: *mut BakeJsiRuntimeRaw, screen: *const c_char);
    pub fn bake_jsi_set_screen_group(rt: *mut BakeJsiRuntimeRaw, group: *const c_char);
    pub fn bake_jsi_set_screen_params(rt: *mut BakeJsiRuntimeRaw, params: *const BakeJsiValueRaw);
    pub fn bake_jsi_set_global(
        rt: *mut BakeJsiRuntimeRaw,
        name: *const c_char,
        value: *const BakeJsiValueRaw,
    );
    fn bake_jsi_run_android_bundle(rt: *mut BakeJsiRuntimeRaw, bytes: *const u8, len: usize) -> bool;
    pub fn bake_jsi_eval_bundle(
        rt: *mut BakeJsiRuntimeRaw,
        bytes: *const u8,
        len: usize,
        source_url: *const c_char,
        err_buf: *mut c_char,
        err_cap: usize,
    ) -> c_int;
    pub fn bake_jsi_dispatch_event(
        rt: *mut BakeJsiRuntimeRaw,
        node: *mut c_void,
        event_type: *const c_char,
        payload: f64,
        extra: *const BakeJsiValueRaw,
    ) -> c_int;
    pub fn bake_jsi_dispatch_host_event(
        rt: *mut BakeJsiRuntimeRaw,
        name: *const c_char,
        payload: *const BakeJsiValueRaw,
    );
    pub fn bake_jsi_dispatch_stream_chunk(
        rt: *mut BakeJsiRuntimeRaw,
        stream_id: u32,
        bytes: *const u8,
        len: usize,
    ) -> c_int;
    pub fn bake_jsi_fire_timer(rt: *mut BakeJsiRuntimeRaw, id: u32);
    pub fn bake_jsi_fire_raf(rt: *mut BakeJsiRuntimeRaw, id: u32, timestamp_ms: f64);
    pub fn bake_jsi_settle_fetch(
        rt: *mut BakeJsiRuntimeRaw,
        req_id: u32,
        status: c_int,
        headers: *const BakeJsiValueRaw,
        body_utf8: *const c_char,
        error_utf8: *const c_char,
    );
    pub fn bake_jsi_settle_promise(
        rt: *mut BakeJsiRuntimeRaw,
        req_id: u32,
        ok: u8,
        value: *const BakeJsiValueRaw,
        error_utf8: *const c_char,
    );
    pub fn bake_jsi_drain_worker_events(rt: *mut BakeJsiRuntimeRaw) -> usize;
    pub fn bake_jsi_take_global_number(rt: *mut BakeJsiRuntimeRaw, name: *const c_char, fallback: f64) -> f64;
    pub fn bake_jsi_collect_garbage(rt: *mut BakeJsiRuntimeRaw);
    pub fn bake_jsi_trim_memory(rt: *mut BakeJsiRuntimeRaw, screen: u8) -> u8;
    pub fn bake_jsi_get_finalizer_stats(rt: *const BakeJsiRuntimeRaw, out: *mut FinalizerStats);
    pub fn bake_jsi_bytecode_version() -> u32;
}

/// Owned Hermes + direct JSI bridge attached to a `bake_core::doc::Doc`.
/// Must be dropped BEFORE the `Doc` it references!
pub struct BakeRuntime {
    raw: *mut BakeJsiRuntimeRaw,
}

impl BakeRuntime {
    /// Creates a new Hermes runtime and installs `__bn.*` + Web/RN globals against `doc`.
    ///
    /// # Safety
    /// Keep the document and callback contexts live and at stable addresses through drop.
    /// Serialize runtime and document access on the document thread without reentry.
    pub unsafe fn new<H: NativeHostConfig>(
        doc: *mut Doc<H>,
        env: &JsiEnvC,
        viewport_w: f32,
        viewport_h: f32,
        dpr: f32,
    ) -> Self {
        let raw = bake_jsi_runtime_new_with_ops(JsiDocHandle::new(doc), env, viewport_w, viewport_h, dpr);
        assert!(!raw.is_null(), "bake_jsi_runtime_new returned null");
        Self { raw }
    }

    /// Closes the page of this runtime from inside a call into it. The code that runs goes on to its
    /// end and can still call native modules; nothing enters any more. The owner drops the runtime
    /// when no call runs.
    pub fn close(&self) {
        unsafe { bake_jsi_runtime_close(self.raw) }
    }

    pub fn bytecode_version() -> u32 {
        unsafe { bake_jsi_bytecode_version() }
    }

    pub fn update_viewport(&self, w: f32, h: f32, dpr: f32) {
        unsafe { bake_jsi_update_viewport(self.raw, w, h, dpr) }
    }

    pub fn set_font_scale(&self, font_scale: f32) {
        unsafe { bake_jsi_set_font_scale(self.raw, font_scale) }
    }

    /// The app's language, before the bundle runs. `host_property`: the name of the property the
    /// embedding app gave it with; `can_save`: the host has a key to save the app's own choice under.
    pub fn set_locale(&self, locale: &AppLocale, host_property: Option<&CStr>, can_save: bool) {
        let locale = BakeAppLocale::from(locale);
        let property = host_property.map_or(std::ptr::null(), CStr::as_ptr);
        unsafe { bake_jsi_set_locale(self.raw, &locale, property, u8::from(can_save)) }
    }

    pub fn set_screen(&self, screen: Option<&str>) {
        match screen.filter(|s| !s.is_empty()) {
            Some(s) => {
                if let Ok(cs) = CString::new(s) {
                    unsafe { bake_jsi_set_screen(self.raw, cs.as_ptr()) }
                }
            }
            None => unsafe { bake_jsi_set_screen(self.raw, std::ptr::null()) },
        }
    }

    pub fn set_screen_group(&self, group: Option<&str>) {
        match group.filter(|s| !s.is_empty()) {
            Some(g) => {
                if let Ok(cs) = CString::new(g) {
                    unsafe { bake_jsi_set_screen_group(self.raw, cs.as_ptr()) }
                }
            }
            None => unsafe { bake_jsi_set_screen_group(self.raw, std::ptr::null()) },
        }
    }

    pub fn set_screen_params(&self, params: Option<&JsiValue>) {
        match params {
            Some(val) => {
                let raw = OwnedRawValue::new(val);
                unsafe { bake_jsi_set_screen_params(self.raw, raw.as_ptr()) }
            }
            None => unsafe { bake_jsi_set_screen_params(self.raw, std::ptr::null()) },
        }
    }

    pub fn set_global(&self, name: &str, value: &JsiValue) {
        if let Ok(n) = CString::new(name) {
            let raw = OwnedRawValue::new(value);
            unsafe { bake_jsi_set_global(self.raw, n.as_ptr(), raw.as_ptr()) }
        }
    }

    /// Runs Android's startup bundle, reporting throws directly to the console. False means entry was refused.
    #[must_use]
    pub fn run_android_bundle(&self, bytes: &[u8]) -> bool {
        unsafe { bake_jsi_run_android_bundle(self.raw, bytes.as_ptr(), bytes.len()) }
    }

    pub fn eval_bundle(&self, bytes: &[u8], source_url: &str) -> Result<(), String> {
        let url = CString::new(source_url).unwrap_or_else(|_| CString::new("app.hbc").unwrap());
        let mut err_buf = vec![0u8; 4096];
        let rc = unsafe {
            bake_jsi_eval_bundle(
                self.raw,
                bytes.as_ptr(),
                bytes.len(),
                url.as_ptr(),
                err_buf.as_mut_ptr() as *mut c_char,
                err_buf.len(),
            )
        };
        if rc == 0 {
            Ok(())
        } else {
            let msg = unsafe { CStr::from_ptr(err_buf.as_ptr() as *const c_char) }
                .to_string_lossy()
                .into_owned();
            Err(msg)
        }
    }

    /// Dispatch a DOM/host event to JS `__bnDispatch` with a typed `JsiValue` extra payload (zero JSON)
    /// and return the raw bitmask: bit 0 (`1`) = handled, bit 1 (`2`) = `preventDefault()` called (`3` = both).
    pub fn dispatch_event_flags(
        &self,
        node: *mut Node,
        event_type: &str,
        payload: f64,
        extra: Option<&JsiValue>,
    ) -> i32 {
        let ty = CString::new(event_type).unwrap();
        let ex = extra.map(OwnedRawValue::new);
        let ex_ptr = ex.as_ref().map(|v| v.as_ptr()).unwrap_or(std::ptr::null());
        unsafe { bake_jsi_dispatch_event(self.raw, node as *mut c_void, ty.as_ptr(), payload, ex_ptr) }
    }

    pub fn dispatch_event(
        &self,
        node: *mut Node,
        event_type: &str,
        payload: f64,
        extra: Option<&JsiValue>,
    ) -> bool {
        self.dispatch_event_flags(node, event_type, payload, extra) != 0
    }

    /// Asks JS to read the boxes it observes again. The host calls it after a commit of its own when
    /// `DocCore::take_layout_report` says so, never inside the commit: a listener may commit.
    pub fn dispatch_layout(&self) {
        self.dispatch_event(std::ptr::null_mut(), "layout", 0.0, None);
    }

    pub fn dispatch_host_event(&self, name: &str, payload: &JsiValue) {
        let n = CString::new(name).unwrap();
        let raw = OwnedRawValue::new(payload);
        unsafe { bake_jsi_dispatch_host_event(self.raw, n.as_ptr(), raw.as_ptr()) }
    }

    /// Delivers a raw binary HTTP stream chunk directly to JS (`globalThis.__bnStreamChunk`) as a
    /// `Uint8Array` backed by a single-copy `ArrayBuffer` (zero JSON / zero UTF-8 re-encoding).
    /// Returns `true` if handled, `false` if JS has not installed `__bnStreamChunk`.
    pub fn dispatch_stream_chunk(&self, stream_id: u32, bytes: &[u8]) -> bool {
        unsafe { bake_jsi_dispatch_stream_chunk(self.raw, stream_id, bytes.as_ptr(), bytes.len()) != 0 }
    }

    pub fn fire_timer(&self, id: u32) {
        unsafe { bake_jsi_fire_timer(self.raw, id) }
    }

    pub fn fire_raf(&self, id: u32, timestamp_ms: f64) {
        unsafe { bake_jsi_fire_raf(self.raw, id, timestamp_ms) }
    }

    pub fn settle_fetch(
        &self,
        req_id: u32,
        status: i32,
        headers: &JsiValue,
        body: &str,
        error: Option<&str>,
    ) {
        let h = OwnedRawValue::new(headers);
        let b = CString::new(body).unwrap_or_else(|_| CString::new("").unwrap());
        let e = error.map(|s| CString::new(s).unwrap_or_else(|_| CString::new("fetch error").unwrap()));
        let e_ptr = e.as_ref().map(|c| c.as_ptr()).unwrap_or(std::ptr::null());
        unsafe { bake_jsi_settle_fetch(self.raw, req_id, status, h.as_ptr(), b.as_ptr(), e_ptr) }
    }

    pub fn settle_promise(&self, req_id: u32, result: Result<&JsiValue, &str>) {
        match result {
            Ok(val) => {
                let raw = OwnedRawValue::new(val);
                unsafe { bake_jsi_settle_promise(self.raw, req_id, 1, raw.as_ptr(), std::ptr::null()) }
            }
            Err(err) => {
                let e = CString::new(err).unwrap_or_else(|_| CString::new("error").unwrap());
                unsafe { bake_jsi_settle_promise(self.raw, req_id, 0, std::ptr::null(), e.as_ptr()) }
            }
        }
    }

    /// Drains all queued Dedicated Worker -> main thread events (messages, errors, console logs)
    /// and returns the number of events processed.
    pub fn drain_worker_events(&self) -> usize {
        unsafe { bake_jsi_drain_worker_events(self.raw) }
    }

    /// The global `name` when it holds a number, which is then cleared: what a script this
    /// host evaluated left for it (HMR: `__bakeHmrLastLevel`).
    pub fn take_global_number(&self, name: &str) -> Option<f64> {
        let n = CString::new(name).ok()?;
        let v = unsafe { bake_jsi_take_global_number(self.raw, n.as_ptr(), f64::NAN) };
        (!v.is_nan()).then_some(v)
    }

    pub fn collect_garbage(&self) {
        unsafe { bake_jsi_collect_garbage(self.raw) }
    }

    /// Memory is short. False: ask again in the next frame. Drain the release queue of the document before and after
    /// the call, and again when `wake_main` asks for the main thread.
    pub fn trim_memory(&self, screen: bake_core::doc::TrimScreen) -> bool {
        unsafe { bake_jsi_trim_memory(self.raw, screen as u8) != 0 }
    }

    pub fn finalizer_stats(&self) -> FinalizerStats {
        let mut out = FinalizerStats::default();
        unsafe { bake_jsi_get_finalizer_stats(self.raw, &mut out) };
        out
    }
}

impl Drop for BakeRuntime {
    fn drop(&mut self) {
        if !self.raw.is_null() {
            unsafe { bake_jsi_runtime_free(self.raw) };
            self.raw = std::ptr::null_mut();
        }
    }
}
