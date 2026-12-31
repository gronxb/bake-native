//! Shared desktop services for synchronous JSI calls and owned native requests.
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use super::handle::{DesktopModuleResult, SharedHostState};
use crate::modules::guard_module_call;
use crate::native_host::DesktopRequest;
use crate::platform::invoke_builtin_module;
use bake_jsi::JsiValue;

pub(super) fn dispatch(st: &mut SharedHostState, request: DesktopRequest) {
    match request {
        DesktopRequest::Module(call) => {
            let Ok(id) = u32::try_from(call.call_id) else {
                st.logs.push((
                    3,
                    format!("Module call ID exceeds desktop range: {}", call.call_id),
                ));
                return;
            };
            let result = match json(&call.args_json, "[]") {
                Ok(JsiValue::Array(args)) => invoke(st, id, &call.module, &call.method, &args),
                _ => DesktopModuleResult::Sync(Err("Expected module arguments array".into())),
            };
            if let DesktopModuleResult::Sync(value) = result {
                st.host_handle.settle_promise(id, value);
            }
        }
        DesktopRequest::Http(req) => {
            let Ok(id) = u32::try_from(req.request_id) else {
                st.logs
                    .push((3, format!("Fetch ID exceeds desktop range: {}", req.request_id)));
                return;
            };
            let Ok(headers @ JsiValue::Object(_)) = json(&req.headers_json, "{}") else {
                st.host_handle.settle_fetch(
                    id,
                    0,
                    Vec::new(),
                    "",
                    Some("Expected HTTP headers object".into()),
                );
                return;
            };
            let timeout = if req.timeout_ms == 0 {
                30_000
            } else {
                req.timeout_ms
            };
            fetch(
                st,
                id,
                req.url,
                req.method,
                headers.to_string_pairs(),
                req.body,
                Duration::from_millis(timeout.into()),
                req.allow_http != 0,
            );
        }
    }
}

fn json(raw: &str, empty: &str) -> Result<JsiValue, serde_json::Error> {
    serde_json::from_str(if raw.is_empty() { empty } else { raw })
        .map(|v| crate::plugin::decode_jsi_value(&v))
}

fn remove_owned_cancel(
    pending: &mut std::collections::HashMap<u32, Arc<AtomicBool>>,
    id: u32,
    owner: &Arc<AtomicBool>,
) {
    if pending.get(&id).is_some_and(|flag| Arc::ptr_eq(flag, owner)) {
        pending.remove(&id);
    }
}

#[test]
fn stale_worker_cannot_remove_reused_fetch_id() {
    let old = Arc::new(AtomicBool::new(true));
    let new = Arc::new(AtomicBool::new(false));
    let mut pending = std::collections::HashMap::from([(1, new.clone())]);
    remove_owned_cancel(&mut pending, 1, &old);
    assert!(Arc::ptr_eq(&pending[&1], &new));
    remove_owned_cancel(&mut pending, 1, &new);
    assert!(pending.is_empty());
}

#[allow(clippy::too_many_arguments)]
pub(super) fn fetch(
    st: &SharedHostState,
    req_id: u32,
    url_s: String,
    method_s: String,
    req_headers: Vec<(String, String)>,
    body_bytes: Vec<u8>,
    timeout: Duration,
    allow_http: bool,
) {
    let cancel = Arc::new(AtomicBool::new(false));
    if let Ok(mut map) = st.fetch_cancels.lock() {
        map.insert(req_id, cancel.clone());
    }
    let cancels = st.fetch_cancels.clone();
    let handle = st.host_handle.clone();
    std::thread::spawn(move || {
        let mut status = 0;
        let mut headers = Vec::new();
        let mut body = Vec::new();
        let res = crate::net::stream_request_prefetch(
            &url_s,
            &method_s,
            &req_headers,
            &body_bytes,
            &cancel,
            timeout,
            allow_http,
            &[],
            |code, fields, _, _| {
                status = code;
                headers = fields.iter().map(|(k, v)| (k.clone(), v.clone())).collect();
            },
            |bytes| {
                body.extend_from_slice(bytes);
                true
            },
        );
        if let Ok(mut map) = cancels.lock() {
            remove_owned_cancel(&mut map, req_id, &cancel);
        }
        match res {
            Ok(()) => {
                handle.settle_fetch(req_id, status, headers, String::from_utf8_lossy(&body), None);
            }
            Err(err) => {
                handle.settle_fetch(req_id, 0, Vec::new(), "", Some(err));
            }
        }
    });
}

pub(super) fn invoke(
    st: &mut SharedHostState,
    req_id: u32,
    m: &str,
    f: &str,
    args: &[JsiValue],
) -> DesktopModuleResult {
    // Core asks when it creates the first node of a view (views.js).
    if m == "BakeViews" && f == "isRegistered" {
        let known = args.first().and_then(JsiValue::as_f64).is_some_and(|id| st.views.contains_key(&(id as u32)));
        return DesktopModuleResult::Sync(Ok(JsiValue::Bool(known)));
    }
    let call = (st.host_handle.epoch, req_id);
    let result = guard_module_call(|| {
        Ok(st
            .modules
            .get_mut(m)
            .and_then(|module| module.invoke(f, req_id, args, &st.host_handle))
            .or_else(|| {
                st.module_handler
                    .as_ref()
                    .map(|handler| handler(req_id, m, f, args, &st.host_handle))
            })
            .unwrap_or(DesktopModuleResult::Unhandled))
    })
    .unwrap_or_else(|error| DesktopModuleResult::Sync(Err(error)));
    if result != DesktopModuleResult::Unhandled {
        if result == DesktopModuleResult::AsyncPending {
            st.host_handle.calls.accepted(call, Some((m, f)));
        }
        return result;
    }

    if m == "BakeDialogs" {
        let win = st.native_window.load(Ordering::Acquire);
        let handle = st.host_handle.clone();
        let result = if f == "pickImages" {
            let result = st.image_picker.request(req_id, args, win);
            handle.wake.notify();
            result
        } else {
            crate::dialogs::invoke_dialog(req_id, f, args, win, handle, &st.dialogs)
        };
        if result != DesktopModuleResult::Unhandled {
            if result == DesktopModuleResult::AsyncPending {
                st.host_handle.calls.accepted(call, None);
            }
            return result;
        }
    }

    // A promise the host settles after a wait, as the iOS and Android hosts do.
    if m == "Platform" && f == "delay" {
        st.host_handle.settle_after(
            req_id,
            crate::platform::platform_delay(args),
            crate::platform::platform_delay_elapsed,
        );
        st.host_handle.calls.accepted(call, None);
        return DesktopModuleResult::AsyncPending;
    }

    if m == "HttpStream" || m == "WebSocket" {
        let result = if m == "WebSocket" {
            Some(crate::websocket::invoke(
                &mut st.sockets,
                f,
                args,
                st.host_handle.clone(),
            ))
        } else {
            handle_http_stream_module(st, f, args)
        };
        if let Some(res) = result {
            return DesktopModuleResult::Sync(res);
        }
    }
    DesktopModuleResult::Sync(invoke_builtin_module(
        m,
        f,
        args,
        &mut st.storage,
        &mut st.clipboard,
    ))
}

fn handle_http_stream_module(
    st: &SharedHostState,
    method: &str,
    args: &[JsiValue],
) -> Option<Result<JsiValue, String>> {
    match method {
        "open" => {
            let url = args.first().and_then(|v| v.as_str()).unwrap_or("").to_owned();
            if url.is_empty() {
                return Some(Err("HttpStream.open requires a URL".to_owned()));
            }
            let opts = args.get(1);
            let http_method = opts
                .and_then(|o| o.get("method"))
                .and_then(|v| v.as_str())
                .unwrap_or("GET")
                .to_owned();
            let req_headers = opts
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
            // A prefetch follows redirects, so only a request that may follow takes one.
            let follow_redirects = opts
                .and_then(|o| o.get("redirect"))
                .and_then(|v| v.as_str())
                .is_none_or(|mode| mode == "follow");
            if let (true, Ok(body_str)) = (follow_redirects, std::str::from_utf8(&body_bytes)) {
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
                    follow_redirects,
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
                    remove_owned_cancel(&mut map, stream_id, &cancel);
                }
                match res {
                    Ok(()) => {
                        let payload = JsiValue::Object(vec![
                            ("id".to_owned(), JsiValue::Number(stream_id as f64)),
                            ("status".to_owned(), JsiValue::Number(status_code as f64)),
                            (
                                "aborted".to_owned(),
                                JsiValue::Bool(cancel.load(Ordering::Acquire)),
                            ),
                        ]);
                        handle.emit_host_event("HttpStream.done", payload);
                    }
                    Err(err) => {
                        let payload = JsiValue::Object(vec![
                            ("id".to_owned(), JsiValue::Number(stream_id as f64)),
                            ("error".to_owned(), JsiValue::String(err)),
                            (
                                "aborted".to_owned(),
                                JsiValue::Bool(cancel.load(Ordering::Acquire)),
                            ),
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::host::BakeDesktopHost;
    use bake_host::{HttpReq, ModuleCall, NativeHostConfig};

    #[test]
    fn native_work_reaches_the_desktop_loop_once() {
        let mut host = BakeDesktopHost::new(320., 480., 1.);
        let called = Arc::new(AtomicBool::new(false));
        let flag = called.clone();
        host.set_module_handler(Arc::new(move |id, module, method, args, _| {
            assert_eq!((id, module, method), (42, "Tasks", "add"));
            assert_eq!(args, &[JsiValue::String("read".into())]);
            assert!(!flag.swap(true, Ordering::SeqCst));
            DesktopModuleResult::Sync(Ok(JsiValue::Null))
        }));
        let args = String::from(r#"["read"]"#);
        host.doc.host.invoke_module(&ModuleCall {
            call_id: 42,
            module_ptr: b"Tasks".as_ptr(),
            module_len: 5,
            method_ptr: b"add".as_ptr(),
            method_len: 3,
            args_json_ptr: args.as_ptr(),
            args_json_len: args.len(),
        });
        drop(args);
        host.doc.host.start_http(&HttpReq {
            request_id: 43,
            headers_json_ptr: b"[".as_ptr(),
            headers_json_len: 1,
            ..Default::default()
        });
        assert!(host.has_pending_host_commands());
        assert_eq!(host.drain_host_commands(), (2, false));
        assert!(called.load(Ordering::SeqCst));
        assert!(!host.has_pending_host_commands());
        host.doc.host.request_frame();
        host.doc.host.request_frame();
        assert!(host.has_pending_rafs());
        assert_eq!(host.flush_rafs(), 1);
        assert!(!host.has_pending_timers_or_rafs());
    }
}
