//! C-ABI callbacks (`JsiEnvC`), `HttpStream` module handling, and screen-group
//! persistence helpers wired into `bake-core` and `bake-jsi`.

#![allow(unsafe_op_in_unsafe_fn)]

use std::ffi::{CStr, OsString, c_char, c_int, c_void};
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::time::Duration;

use bake_core::doc::CommitStats;
use bake_jsi::{BakeJsiValueRaw, JsiValue};

use crate::dev_client::{HostFrame, console_level_name};

use super::handle::{DesktopModuleResult, SharedHostState};

pub(super) unsafe extern "C" fn gpui_schedule_timeout(
    ctx: *mut c_void,
    id: u32,
    delay_ms: f64,
    repeat: u8,
) {
    let st = &mut *(ctx as *mut SharedHostState);
    let delay = delay_ms.max(0.);
    st.timers.schedule(id, st.now_ms() + delay, (repeat != 0).then_some(delay));
}

pub(super) unsafe extern "C" fn gpui_cancel_timeout(ctx: *mut c_void, id: u32) {
    let st = &mut *(ctx as *mut SharedHostState);
    st.timers.cancel(id);
}

pub(super) unsafe extern "C" fn gpui_request_raf(ctx: *mut c_void, id: u32) {
    let st = &mut *(ctx as *mut SharedHostState);
    st.timers.request_frame(id);
}

pub(super) unsafe extern "C" fn gpui_cancel_raf(ctx: *mut c_void, id: u32) {
    let st = &mut *(ctx as *mut SharedHostState);
    st.timers.cancel_frame(id);
}

pub(super) unsafe extern "C" fn gpui_now_ms(ctx: *mut c_void) -> f64 {
    let st = &*(ctx as *const SharedHostState);
    st.now_ms()
}

pub(super) unsafe extern "C" fn gpui_console_log(
    ctx: *mut c_void,
    level: c_int,
    msg: *const c_char,
) {
    let st = &mut *(ctx as *mut SharedHostState);
    let s = CStr::from_ptr(msg).to_string_lossy().into_owned();
    let dev_line = s.starts_with("\u{0001}bake:dev ");
    if let Some(dev) = &st.dev_console {
        let _ = dev.send(HostFrame::Console { level: console_level_name(level), text: s.clone() });
    } else if !dev_line && let Some(sink) = st.console_sink.as_mut() {
        sink(level, &s);
    }
    if !dev_line {
        st.logs.push((level, s));
    }
}

/// This host's platform in the dev protocol's `hello`.
pub(super) fn dev_platform_name() -> &'static str {
    if cfg!(target_os = "macos") { "mac" } else { "windows" }
}

/// The folder for app data, from the variables `LOCALAPPDATA` and `HOME`.
fn app_data_of(local_app_data: Option<OsString>, home: Option<OsString>) -> PathBuf {
    let in_home = if cfg!(target_os = "macos") { "Library/Application Support" } else { ".config" };
    local_app_data
        .map(PathBuf::from)
        .or_else(|| home.map(|home| PathBuf::from(home).join(in_home)))
        .unwrap_or_else(std::env::temp_dir)
}

#[cfg(not(test))]
fn app_data() -> PathBuf {
    app_data_of(std::env::var_os("LOCALAPPDATA"), std::env::var_os("HOME"))
}

/// Unit tests save under a temporary folder of their process, never in the app data of whoever runs them.
#[cfg(test)]
fn app_data() -> PathBuf {
    std::env::temp_dir().join(format!("bake-host-state-{}", std::process::id()))
}

/// The file `key` is saved in on this machine, under `folder` of this user's app data.
pub(super) fn store_path(folder: &str, key: &str) -> PathBuf {
    let mut hash: u64 = 0xcbf29ce484222325;
    for b in key.as_bytes() {
        hash ^= *b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    app_data()
        .join("BakeNative")
        .join(folder)
        .join(format!("{hash:016x}.txt"))
}

pub(super) fn default_screen_group_store_path(bundle_dir: &Path) -> PathBuf {
    let canonical = std::fs::canonicalize(bundle_dir).unwrap_or_else(|_| bundle_dir.to_path_buf());
    store_path("screen-group", &canonical.to_string_lossy())
}

pub(super) fn read_persisted(path: &Path) -> Option<String> {
    std::fs::read_to_string(path)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

pub(super) fn write_persisted(path: &Path, value: &str) {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        let _ = std::fs::remove_file(path);
        return;
    }
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let _ = std::fs::write(path, trimmed);
}

/// Remove everything a launch of the bundle in `bundle_dir` saves on this machine: the screen
/// group and the language it last chose.
pub(super) fn clear_persisted_state(bundle_dir: &Path) {
    super::locale::forget_saved(bundle_dir);
    write_persisted(&default_screen_group_store_path(bundle_dir), "");
}

pub(super) unsafe extern "C" fn gpui_set_screen_group(ctx: *mut c_void, group: *const c_char) {
    let st = &mut *(ctx as *mut SharedHostState);
    let val = if group.is_null() {
        ""
    } else {
        CStr::from_ptr(group).to_str().unwrap_or("")
    };
    if let Some(ref path) = st.screen_group_store_path {
        write_persisted(path, val);
    }
}

unsafe extern "C" fn gpui_release_chunk_box(_release_ctx: *mut c_void, ptr: *const u8, len: usize) {
    if !ptr.is_null() && len > 0 {
        let _ = Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr as *mut u8, len));
    }
}

pub(super) unsafe extern "C" fn gpui_wake_main(wake_ctx: *mut c_void) {
    if wake_ctx.is_null() {
        return;
    }
    let handle = &*(wake_ctx as *const super::handle::DesktopHostHandle);
    handle.wake_worker_events();
}

pub(super) unsafe extern "C" fn gpui_root_window_origin(
    ctx: *mut c_void,
    out_x: *mut f32,
    out_y: *mut f32,
) {
    let st = &*(ctx as *const SharedHostState);
    if !out_x.is_null() {
        *out_x = st.root_window_origin.0;
    }
    if !out_y.is_null() {
        *out_y = st.root_window_origin.1;
    }
}

pub(super) unsafe extern "C" fn gpui_load_chunk(
    ctx: *mut c_void,
    chunk_id: *const c_char,
    out_ptr: *mut *const u8,
    out_len: *mut usize,
    out_release: *mut Option<unsafe extern "C" fn(release_ctx: *mut c_void, ptr: *const u8, len: usize)>,
    out_release_ctx: *mut *mut c_void,
    err_buf: *mut c_char,
    err_cap: usize,
) -> c_int {
    let write_err = |msg: &str| {
        if !err_buf.is_null() && err_cap > 1 {
            let bytes = msg.as_bytes();
            let n = bytes.len().min(err_cap - 1);
            std::ptr::copy_nonoverlapping(bytes.as_ptr(), err_buf as *mut u8, n);
            *err_buf.add(n) = 0;
        }
    };
    if ctx.is_null() || chunk_id.is_null() {
        write_err("null ctx or chunk_id");
        return -1;
    }
    let st = &*(ctx as *const SharedHostState);
    let Some(ref dir) = st.bundle_dir else {
        write_err("bundle directory unavailable");
        return -1;
    };
    let rel = CStr::from_ptr(chunk_id).to_string_lossy();
    let candidate = dir.join(rel.as_ref());
    let path = if candidate.is_file() {
        candidate
    } else if rel.ends_with(".hbc") {
        let js_fallback = dir.join(format!("{}.js", &rel[..rel.len() - 4]));
        if js_fallback.is_file() {
            js_fallback
        } else {
            write_err(&format!("chunk not found: {}", rel));
            return -1;
        }
    } else {
        write_err(&format!("chunk not found: {}", rel));
        return -1;
    };
    match std::fs::read(&path) {
        Ok(bytes) if !bytes.is_empty() => {
            let boxed: Box<[u8]> = bytes.into_boxed_slice();
            let len = boxed.len();
            let raw = Box::into_raw(boxed) as *mut u8;
            *out_ptr = raw as *const u8;
            *out_len = len;
            *out_release = Some(gpui_release_chunk_box);
            *out_release_ctx = std::ptr::null_mut();
            1
        }
        Ok(_) => {
            write_err(&format!("empty chunk: {}", rel));
            -1
        }
        Err(err) => {
            write_err(&format!("failed to read chunk {}: {}", rel, err));
            -1
        }
    }
}

pub(super) unsafe extern "C" fn gpui_on_commit(ctx: *mut c_void, stats: CommitStats) {
    let st = &mut *(ctx as *mut SharedHostState);
    st.last_commit = stats;
}

pub(super) unsafe extern "C" fn gpui_fetch_start(
    ctx: *mut c_void,
    req_id: u32,
    url: *const c_char,
    method: *const c_char,
    headers: *const BakeJsiValueRaw,
    body: *const c_char,
) {
    if ctx.is_null() || url.is_null() {
        return;
    }
    let st = &mut *(ctx as *mut SharedHostState);
    let url_s = CStr::from_ptr(url).to_string_lossy().into_owned();
    let method_s = if method.is_null() {
        "GET".to_owned()
    } else {
        CStr::from_ptr(method).to_string_lossy().into_owned()
    };
    let req_headers = JsiValue::from_raw(headers).to_string_pairs();
    let body_bytes = if body.is_null() {
        Vec::new()
    } else {
        CStr::from_ptr(body).to_bytes().to_vec()
    };

    super::services::fetch(st, req_id, url_s, method_s, req_headers, body_bytes, Duration::from_secs(30), true);
}

pub(super) unsafe extern "C" fn gpui_fetch_cancel(ctx: *mut c_void, req_id: u32) {
    if ctx.is_null() {
        return;
    }
    let st = &mut *(ctx as *mut SharedHostState);
    if let Ok(mut map) = st.fetch_cancels.lock() {
        if let Some(flag) = map.remove(&req_id) {
            flag.store(true, Ordering::Release);
        }
    }
}

pub(super) unsafe extern "C" fn gpui_invoke_module(
    ctx: *mut c_void,
    req_id: u32,
    mod_name: *const c_char,
    meth_name: *const c_char,
    args_raw: *const BakeJsiValueRaw,
    out_result: *mut *mut BakeJsiValueRaw,
    err_buf: *mut c_char,
    err_cap: usize,
) -> c_int {
    let st = &mut *(ctx as *mut SharedHostState);
    let m = CStr::from_ptr(mod_name).to_string_lossy();
    let f = CStr::from_ptr(meth_name).to_string_lossy();
    let args_val = JsiValue::from_raw(args_raw);
    let args: &[JsiValue] = args_val.as_array().unwrap_or(&[]);

    let write_cstr = |s: &str, buf: *mut c_char, cap: usize| {
        if buf.is_null() || cap == 0 {
            return;
        }
        let bytes = s.as_bytes();
        let n = bytes.len().min(cap.saturating_sub(1));
        std::ptr::copy_nonoverlapping(bytes.as_ptr() as *const c_char, buf, n);
        *buf.add(n) = 0;
    };

    match super::services::invoke(st, req_id, &m, &f, args) {
        DesktopModuleResult::Sync(Ok(val)) => {
            *out_result = val.to_raw();
            1
        }
        DesktopModuleResult::Sync(Err(err)) => {
            write_cstr(&err, err_buf, err_cap);
            -1
        }
        DesktopModuleResult::AsyncPending => 2,
        DesktopModuleResult::Unhandled => 0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn platform_delay_resolves_after_the_wait_without_blocking_the_page() {
        let mut host = crate::host::BakeDesktopHost::new(320.0, 480.0, 1.0);
        host.boot_hermes_and_eval(
            br#"
            __bn.invokeModule('Platform', 'delay', [30]).then(
                function (ms) { console.log("waited=" + (ms >= 25)); },
                function (e) { console.log("rejected=" + e); });
            console.log("after the call");
            "#,
            "platform_delay.js",
        )
        .expect("eval");
        let logged = |host: &crate::host::BakeDesktopHost, what: &str| {
            host.logs().iter().any(|(_, m)| m == what)
        };
        assert!(logged(&host, "after the call"), "the call returns a promise at once");
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        while !logged(&host, "waited=true") && std::time::Instant::now() < deadline {
            host.drain_host_commands();
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        assert!(logged(&host, "waited=true"), "logs: {:?}", host.logs());
    }

    #[test]
    fn screen_group_persistence_roundtrip_and_clear() {
        let path = std::env::temp_dir().join(format!("bn-screen-group-test-{}.txt", std::process::id()));
        write_persisted(&path, "  auth  ");
        assert_eq!(read_persisted(&path).as_deref(), Some("auth"));
        write_persisted(&path, "   ");
        assert_eq!(read_persisted(&path), None);
    }

    #[test]
    fn clear_persisted_state_forgets_the_saved_screen_group_of_that_bundle_only() {
        let root = std::env::temp_dir().join(format!("bn-fresh-state-test-{}", std::process::id()));
        let (cleared, kept) = (root.join("cleared"), root.join("kept"));
        let (cleared_path, kept_path) =
            (default_screen_group_store_path(&cleared), default_screen_group_store_path(&kept));
        write_persisted(&cleared_path, "auth");
        write_persisted(&kept_path, "main");

        clear_persisted_state(&cleared);
        assert_eq!(read_persisted(&cleared_path), None);
        assert!(!cleared_path.exists());
        assert_eq!(read_persisted(&kept_path).as_deref(), Some("main"));

        // Clearing a bundle that saved nothing is not an error.
        clear_persisted_state(&cleared);
        clear_persisted_state(&kept);
        assert!(!kept_path.exists());
    }

    #[test]
    fn app_data_is_local_app_data_then_the_home_folder() {
        let some = |path: &str| Some(OsString::from(path));
        assert_eq!(app_data_of(some("/local"), some("/home")), Path::new("/local"));
        let in_home = if cfg!(target_os = "macos") { "/home/Library/Application Support" } else { "/home/.config" };
        assert_eq!(app_data_of(None, some("/home")), Path::new(in_home));
        assert_eq!(app_data_of(None, None), std::env::temp_dir());
    }

    /// Compares paths only: a test that fails here has written nothing.
    #[test]
    fn no_unit_test_reaches_the_app_data_of_the_user() {
        for folder in ["screen-group", "locale"] {
            let path = store_path(folder, "some app");
            assert!(path.starts_with(std::env::temp_dir()), "{}", path.display());
        }
    }

    #[test]
    fn default_screen_group_store_path_is_deterministic_and_distinct() {
        let dir_a = Path::new("/tmp/bakenative-demo-app-a");
        let dir_b = Path::new("/tmp/bakenative-demo-app-b");
        let a1 = default_screen_group_store_path(dir_a);
        let a2 = default_screen_group_store_path(dir_a);
        let b = default_screen_group_store_path(dir_b);
        assert_eq!(a1, a2);
        assert_ne!(a1, b);
        assert!(a1.to_string_lossy().ends_with(".txt"));
    }
}
