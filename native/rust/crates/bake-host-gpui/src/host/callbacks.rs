//! C-ABI callbacks (`HostCallbacks` / `JsiEnvC`), `HttpStream` module handling, and screen-group
//! persistence helpers wired into `bake-core` and `bake-jsi`.

#![allow(unsafe_op_in_unsafe_fn)]

use std::ffi::{CStr, c_char, c_int, c_void};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use bake_core::doc::CommitStats;
use bake_jsi::{BakeJsiValueRaw, JsiValue};

use crate::dev_client::{HostFrame, console_level_name};
use crate::modules::guard_module_call;
use crate::platform::invoke_builtin_module;

use super::handle::{DesktopModuleResult, PendingTimer, SharedHostState};

pub(super) unsafe extern "C" fn gpui_create_view(ctx: *mut c_void, _vk: u32) -> *mut c_void {
    let st = &mut *(ctx as *mut SharedHostState);
    st.views_created += 1;
    st.next_view_id += 1;
    st.next_view_id as *mut c_void
}

pub(super) unsafe extern "C" fn gpui_create_custom_view(
    ctx: *mut c_void,
    vk: u32,
    _tid: u32,
) -> *mut c_void {
    gpui_create_view(ctx, vk)
}

pub(super) unsafe extern "C" fn gpui_schedule_timeout(
    ctx: *mut c_void,
    id: u32,
    delay_ms: f64,
    repeat: u8,
) {
    let st = &mut *(ctx as *mut SharedHostState);
    let now = st.now_ms();
    st.timers.push(PendingTimer {
        id,
        fire_at_ms: now + delay_ms.max(0.0),
        delay_ms: delay_ms.max(0.0),
        repeat: repeat != 0,
    });
}

pub(super) unsafe extern "C" fn gpui_cancel_timeout(ctx: *mut c_void, id: u32) {
    let st = &mut *(ctx as *mut SharedHostState);
    st.timers.retain(|t| t.id != id);
}

pub(super) unsafe extern "C" fn gpui_request_raf(ctx: *mut c_void, id: u32) {
    let st = &mut *(ctx as *mut SharedHostState);
    st.rafs.push(id);
}

pub(super) unsafe extern "C" fn gpui_cancel_raf(ctx: *mut c_void, id: u32) {
    let st = &mut *(ctx as *mut SharedHostState);
    st.rafs.retain(|&x| x != id);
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

pub(super) fn default_screen_group_store_path(bundle_dir: &Path) -> PathBuf {
    let base = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .or_else(|| {
            std::env::var_os("HOME").map(|h| {
                #[cfg(target_os = "macos")]
                {
                    PathBuf::from(h).join("Library/Application Support")
                }
                #[cfg(not(target_os = "macos"))]
                {
                    PathBuf::from(h).join(".config")
                }
            })
        })
        .unwrap_or_else(std::env::temp_dir);
    let canonical = std::fs::canonicalize(bundle_dir).unwrap_or_else(|_| bundle_dir.to_path_buf());
    let key_str = canonical.to_string_lossy();
    let mut hash: u64 = 0xcbf29ce484222325;
    for b in key_str.as_bytes() {
        hash ^= *b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    base.join("BakeNative")
        .join("screen-group")
        .join(format!("{hash:016x}.txt"))
}

pub(super) fn read_persisted_screen_group(path: &Path) -> Option<String> {
    std::fs::read_to_string(path)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

pub(super) fn write_persisted_screen_group(path: &Path, group: &str) {
    let trimmed = group.trim();
    if trimmed.is_empty() {
        let _ = std::fs::remove_file(path);
        return;
    }
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let _ = std::fs::write(path, trimmed);
}

/// Remove everything a launch of the bundle in `bundle_dir` saves on this machine: today, the
/// screen group it last chose.
pub(super) fn clear_persisted_state(bundle_dir: &Path) {
    write_persisted_screen_group(&default_screen_group_store_path(bundle_dir), "");
}

pub(super) unsafe extern "C" fn gpui_set_screen_group(ctx: *mut c_void, group: *const c_char) {
    let st = &mut *(ctx as *mut SharedHostState);
    let val = if group.is_null() {
        ""
    } else {
        CStr::from_ptr(group).to_str().unwrap_or("")
    };
    if let Some(ref path) = st.screen_group_store_path {
        write_persisted_screen_group(path, val);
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

    let cancel = Arc::new(AtomicBool::new(false));
    if let Ok(mut map) = st.fetch_cancels.lock() {
        map.insert(req_id, cancel.clone());
    }
    let cancels = st.fetch_cancels.clone();
    let handle = st.host_handle.clone();
    std::thread::spawn(move || {
        let res = crate::net::fetch_request(
            &url_s,
            &method_s,
            &req_headers,
            &body_bytes,
            &cancel,
            Duration::from_secs(30),
        );
        if let Ok(mut map) = cancels.lock() {
            map.remove(&req_id);
        }
        match res {
            Ok(resp) => {
                let body_s = resp.body_utf8();
                let resp_headers: Vec<(String, String)> = resp.headers.into_iter().collect();
                handle.settle_fetch(req_id, resp.status, resp_headers, body_s, None);
            }
            Err(err) => {
                handle.settle_fetch(req_id, 0, Vec::new(), "", Some(err));
            }
        }
    });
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

fn handle_http_stream_module(
    st: &SharedHostState,
    method: &str,
    args: &[JsiValue],
) -> Option<Result<JsiValue, String>> {
    match method {
        "open" => {
            let mut url = args
                .first()
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_owned();
            if url.is_empty() {
                return Some(Err("HttpStream.open requires a URL".to_owned()));
            }
            let opts = args.get(1);
            let http_method = opts
                .and_then(|o| o.get("method"))
                .and_then(|v| v.as_str())
                .unwrap_or("GET")
                .to_owned();
            let mut req_headers = opts
                .and_then(|o| o.get("headers"))
                .map(JsiValue::to_string_pairs)
                .unwrap_or_default();
            let credentials = opts
                .and_then(|o| o.get("credentials"))
                .and_then(|v| v.as_str())
                .unwrap_or("same-origin");
            let body_bytes = opts
                .and_then(|o| o.get("body"))
                .map(|v| match v {
                    JsiValue::String(s) => s.as_bytes().to_vec(),
                    JsiValue::Bytes(b) => b.clone(),
                    JsiValue::Null | JsiValue::Undefined => Vec::new(),
                    other => other.to_lossy_string().into_bytes(),
                })
                .unwrap_or_default();

            let timeout = match opts.and_then(|o| o.get("stream")) {
                Some(JsiValue::Bool(false)) => Duration::from_secs(30),
                _ => Duration::from_secs(3600),
            };
            let stream_id = st.next_stream_id.fetch_add(1, Ordering::Relaxed);
            if let Ok(body_str) = std::str::from_utf8(&body_bytes) {
                let body_opt = if body_str.is_empty() { None } else { Some(body_str) };
                if st.prefetch.claim(
                    stream_id,
                    &http_method,
                    &url,
                    &req_headers,
                    body_opt,
                    credentials,
                    &st.host_handle,
                ) {
                    return Some(Ok(JsiValue::Number(stream_id as f64)));
                }
            }
            if let Some(ref hook) = st.prepare_request {
                if !hook(&http_method, &mut url, &mut req_headers) {
                    return Some(Err("Request cancelled by host".to_owned()));
                }
            }
            let cancel = Arc::new(AtomicBool::new(false));
            if let Ok(mut map) = st.stream_cancels.lock() {
                map.insert(stream_id, cancel.clone());
            }
            let cancels = st.stream_cancels.clone();
            let handle = st.host_handle.subscription_handle();
            std::thread::spawn(move || {
                let mut status_code = 200i32;
                let res = crate::net::stream_request_with_meta(
                    &url,
                    &http_method,
                    &req_headers,
                    &body_bytes,
                    &cancel,
                    timeout,
                    |status, hdrs, final_url, redirected| {
                        status_code = status;
                        let hdr_val = JsiValue::Object(
                            hdrs.iter()
                                .map(|(k, v)| (k.clone(), JsiValue::String(v.clone())))
                                .collect(),
                        );
                        let payload = JsiValue::Object(vec![
                            ("id".to_owned(), JsiValue::Number(stream_id as f64)),
                            ("status".to_owned(), JsiValue::Number(status as f64)),
                            ("headers".to_owned(), hdr_val),
                            ("url".to_owned(), JsiValue::String(final_url.to_owned())),
                            ("redirected".to_owned(), JsiValue::Bool(redirected)),
                        ]);
                        handle.emit_host_event("HttpStream.open", payload);
                    },
                    |chunk| {
                        if cancel.load(Ordering::Acquire) {
                            return false;
                        }
                        if !chunk.is_empty() {
                            handle.emit_stream_chunk(stream_id, chunk.to_vec());
                        }
                        true
                    },
                );
                if let Ok(mut map) = cancels.lock() {
                    map.remove(&stream_id);
                }
                match res {
                    Ok(()) => {
                        let payload = JsiValue::Object(vec![
                            ("id".to_owned(), JsiValue::Number(stream_id as f64)),
                            ("status".to_owned(), JsiValue::Number(status_code as f64)),
                            ("aborted".to_owned(), JsiValue::Bool(cancel.load(Ordering::Acquire))),
                        ]);
                        handle.emit_host_event("HttpStream.done", payload);
                    }
                    Err(err) => {
                        let payload = JsiValue::Object(vec![
                            ("id".to_owned(), JsiValue::Number(stream_id as f64)),
                            ("error".to_owned(), JsiValue::String(err)),
                            ("aborted".to_owned(), JsiValue::Bool(cancel.load(Ordering::Acquire))),
                        ]);
                        handle.emit_host_event("HttpStream.error", payload);
                    }
                }
            });
            Some(Ok(JsiValue::Number(stream_id as f64)))
        }
        "abort" => {
            let sid = args.first().and_then(|v| v.as_u64()).unwrap_or(0) as u32;
            let mut aborted = st.prefetch.abort(sid);
            if let Ok(mut map) = st.stream_cancels.lock() {
                if let Some(flag) = map.remove(&sid) {
                    flag.store(true, Ordering::Release);
                    aborted = true;
                }
            }
            Some(Ok(JsiValue::Bool(aborted)))
        }
        _ => None,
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

    let result = guard_module_call(|| {
        Ok(st
            .modules
            .get_mut(m.as_ref())
            .and_then(|module| module.invoke(&f, req_id, args, &st.host_handle))
            .or_else(|| {
                st.module_handler
                    .as_ref()
                    .map(|handler| handler(req_id, &m, &f, args, &st.host_handle))
            })
            .unwrap_or(DesktopModuleResult::Unhandled))
    })
    .unwrap_or_else(|error| DesktopModuleResult::Sync(Err(error)));
    match result {
        DesktopModuleResult::Sync(Ok(val)) => {
            *out_result = val.to_raw();
            return 1;
        }
        DesktopModuleResult::Sync(Err(err)) => {
            write_cstr(&err, err_buf, err_cap);
            return -1;
        }
        DesktopModuleResult::AsyncPending => {
            return 2;
        }
        DesktopModuleResult::Unhandled => {}
    }

    if m == "BakeDialogs" {
        let win = st.native_window.load(Ordering::Acquire);
        let handle = st.host_handle.clone();
        let result = if f == "pickImages" {
            let result = st.image_picker.request(req_id, args, win);
            handle.wake.notify();
            result
        } else {
            crate::dialogs::invoke_dialog(req_id, &f, args, win, handle)
        };
        match result {
            DesktopModuleResult::Sync(Ok(val)) => {
                *out_result = val.to_raw();
                return 1;
            }
            DesktopModuleResult::Sync(Err(err)) => {
                write_cstr(&err, err_buf, err_cap);
                return -1;
            }
            DesktopModuleResult::AsyncPending => {
                return 2;
            }
            DesktopModuleResult::Unhandled => {}
        }
    }

    // A promise the host settles after a wait, as the iOS and Android hosts do.
    if m == "Platform" && f == "delay" {
        st.host_handle.settle_after(
            req_id,
            crate::platform::platform_delay(args),
            crate::platform::platform_delay_elapsed,
        );
        return 2;
    }

    if m == "HttpStream" || m == "WebSocket" {
        let result = if m == "WebSocket" {
            Some(crate::websocket::invoke(&mut st.sockets, &f, args, st.host_handle.clone()))
        } else {
            handle_http_stream_module(st, &f, args)
        };
        if let Some(res) = result {
            return match res {
                Ok(val) => {
                    *out_result = val.to_raw();
                    1
                }
                Err(err) => {
                    write_cstr(&err, err_buf, err_cap);
                    -1
                }
            };
        }
    }

    match invoke_builtin_module(&m, &f, args, &mut st.storage, &mut st.clipboard) {
        Ok(val) => {
            *out_result = val.to_raw();
            1
        }
        Err(err) => {
            write_cstr(&err, err_buf, err_cap);
            -1
        }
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
        write_persisted_screen_group(&path, "  auth  ");
        assert_eq!(read_persisted_screen_group(&path).as_deref(), Some("auth"));
        write_persisted_screen_group(&path, "   ");
        assert_eq!(read_persisted_screen_group(&path), None);
    }

    #[test]
    fn clear_persisted_state_forgets_the_saved_screen_group_of_that_bundle_only() {
        let root = std::env::temp_dir().join(format!("bn-fresh-state-test-{}", std::process::id()));
        let (cleared, kept) = (root.join("cleared"), root.join("kept"));
        let (cleared_path, kept_path) =
            (default_screen_group_store_path(&cleared), default_screen_group_store_path(&kept));
        write_persisted_screen_group(&cleared_path, "auth");
        write_persisted_screen_group(&kept_path, "main");

        clear_persisted_state(&cleared);
        assert_eq!(read_persisted_screen_group(&cleared_path), None);
        assert!(!cleared_path.exists());
        assert_eq!(read_persisted_screen_group(&kept_path).as_deref(), Some("main"));

        // Clearing a bundle that saved nothing is not an error.
        clear_persisted_state(&cleared);
        clear_persisted_state(&kept);
        assert!(!kept_path.exists());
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
