//! Frame-0 HTTP prefetch store for `bake-host-gpui` (macOS / Windows desktop host).
//!
//! Starts validated `bake_core::prefetch::ResolvedPrefetch` requests on background threads before
//! Hermes boots, buffers up to 2 MiB per entry under a single mutex, and hands off `Completed` or
//! `InFlight` responses to `HttpStream.open` over the host's FIFO `HostCommand` queue without
//! synchronous JSI reentrancy or chunk reordering.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use bake_core::prefetch::{
    apply_value_template, canonicalize_url, extract_json_path, ResolvedPrefetch,
    ResolvedTokenRefresh,
};
use bake_jsi::JsiValue;

use crate::host::DesktopHostHandle;

pub const MAX_PREFETCH_BUFFER_BYTES: usize = 2 * 1024 * 1024;
const MAX_TOKEN_REFRESH_BODY_BYTES: usize = 64 * 1024;

/// Optional host request interceptor invoked for BOTH Frame-0 prefetches and runtime
/// `HttpStream.open` requests (e.g., injecting live `Authorization` headers).
/// Return `false` to cancel/skip the request.
pub type PrepareRequestHook =
    Arc<dyn Fn(&str, &mut String, &mut Vec<(String, String)>) -> bool + Send + Sync>;

/// Optional callback invoked when cold-start token refresh persists a refreshed value back
/// into storage (`storageKey`, `value`).
pub type PersistStorageHook = Arc<dyn Fn(&str, &str) + Send + Sync>;

#[derive(Debug, Clone)]
struct HeadInfo {
    status: i32,
    headers: HashMap<String, String>,
    final_url: String,
    redirected: bool,
}

enum EntryState {
    InFlight {
        head: Option<HeadInfo>,
        chunks: Vec<Vec<u8>>,
        buffered_bytes: usize,
        attached_stream_id: Option<u32>,
        attached_handle: Option<DesktopHostHandle>,
    },
    Completed {
        head: HeadInfo,
        chunks: Vec<Vec<u8>>,
        completed_at: Instant,
        ttl: Duration,
    },
    Discarded,
}

struct PrefetchEntry {
    method: String,
    canonical_url: String,
    credentials: String,
    declared_headers: Vec<(String, String)>,
    host_injected_headers: Vec<(String, String)>,
    refreshed_headers: Vec<(String, String)>,
    body: Option<String>,
    cancel: Arc<AtomicBool>,
    state: EntryState,
}

#[derive(Default)]
struct StoreInner {
    unclaimed: Vec<Arc<Mutex<PrefetchEntry>>>,
    claimed_cancels: HashMap<u32, Arc<AtomicBool>>,
}

#[derive(Default)]
pub struct GpuiPrefetchStore {
    inner: Arc<Mutex<StoreInner>>,
    started: AtomicU32,
    claimed: AtomicU32,
    generation: AtomicU64,
}

fn normalize_headers(headers: &[(String, String)]) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = headers
        .iter()
        .filter_map(|(k, v)| {
            let lk = k.trim().to_ascii_lowercase();
            if lk.is_empty()
                || matches!(
                    lk.as_str(),
                    "user-agent" | "host" | "accept-encoding" | "connection" | "content-length"
                )
            {
                return None;
            }
            Some((lk, v.trim().to_owned()))
        })
        .collect();
    out.sort();
    out
}

fn headers_match(entry: &PrefetchEntry, requested: &[(String, String)]) -> bool {
    let norm_req = normalize_headers(requested);
    for (k, injected_val) in &entry.host_injected_headers {
        if let Some((_, js_val)) = norm_req.iter().find(|(rk, _)| rk == k) {
            if js_val != injected_val {
                return false;
            }
        }
    }
    let filtered_req: Vec<(String, String)> = norm_req
        .into_iter()
        .filter(|(rk, _)| !entry.host_injected_headers.iter().any(|(ik, _)| ik == rk))
        .collect();
    if entry.declared_headers == filtered_req {
        return true;
    }
    if !entry.refreshed_headers.is_empty() {
        // After a cold-start token refresh, JS may call with either the original stored header
        // or the freshly updated header value.
        let mut with_refreshed = entry.declared_headers.clone();
        for (rk, rv) in &entry.refreshed_headers {
            if let Some(existing) = with_refreshed.iter_mut().find(|(k, _)| k == rk) {
                existing.1 = rv.clone();
            } else {
                with_refreshed.push((rk.clone(), rv.clone()));
            }
        }
        with_refreshed.sort();
        if with_refreshed == filtered_req {
            return true;
        }
    }
    false
}

fn execute_token_refresh(
    tr: &ResolvedTokenRefresh,
    cancel: &AtomicBool,
    allow_http: bool,
    on_persist: Option<&PersistStorageHook>,
) -> Option<Vec<(String, String)>> {
    let mut status_code = 0i32;
    let mut resp_bytes: Vec<u8> = Vec::new();
    let body_bytes = tr.body.as_deref().map(str::as_bytes).unwrap_or(&[]);
    let res = crate::net::stream_request_prefetch(
        &tr.url,
        &tr.method,
        &tr.headers,
        body_bytes,
        cancel,
        Duration::from_secs(10),
        allow_http,
        &[],
        |status, _, _, _| {
            status_code = status;
        },
        |chunk| {
            if cancel.load(Ordering::Acquire) {
                return false;
            }
            if resp_bytes.len() + chunk.len() > MAX_TOKEN_REFRESH_BODY_BYTES {
                return false;
            }
            resp_bytes.extend_from_slice(chunk);
            true
        },
    );
    if res.is_err() || !(200..300).contains(&status_code) {
        return None;
    }
    let json_text = std::str::from_utf8(&resp_bytes).ok()?;
    let mut mapped: Vec<(String, String)> = Vec::new();
    for m in &tr.mappings {
        let raw_val = extract_json_path(json_text, &m.json_path)?;
        let header_val = apply_value_template(&m.value_template, &raw_val)?;
        if let (Some(sk), Some(persist)) = (m.storage_key.as_deref(), on_persist) {
            persist(sk, &raw_val);
        }
        mapped.push((m.header.clone(), header_val));
    }
    if mapped.is_empty() {
        None
    } else {
        Some(mapped)
    }
}

fn apply_header_overrides(headers: &mut Vec<(String, String)>, overrides: &[(String, String)]) {
    for (k, v) in overrides {
        if let Some(existing) = headers
            .iter_mut()
            .find(|(ek, _)| ek.eq_ignore_ascii_case(k))
        {
            existing.1 = v.clone();
        } else {
            headers.push((k.clone(), v.clone()));
        }
    }
}

fn emit_open_event(handle: &DesktopHostHandle, stream_id: u32, head: &HeadInfo) {
    let hdr_val = JsiValue::Object(
        head.headers
            .iter()
            .map(|(k, v)| (k.clone(), JsiValue::String(v.clone())))
            .collect(),
    );
    let payload = JsiValue::Object(vec![
        ("id".to_owned(), JsiValue::Number(stream_id as f64)),
        ("status".to_owned(), JsiValue::Number(head.status as f64)),
        ("headers".to_owned(), hdr_val),
        ("url".to_owned(), JsiValue::String(head.final_url.clone())),
        ("redirected".to_owned(), JsiValue::Bool(head.redirected)),
        ("prefetched".to_owned(), JsiValue::Bool(true)),
    ]);
    handle.subscription_handle().emit_host_event("HttpStream.open", payload);
}

fn emit_done_event(handle: &DesktopHostHandle, stream_id: u32, status: i32, aborted: bool) {
    let payload = JsiValue::Object(vec![
        ("id".to_owned(), JsiValue::Number(stream_id as f64)),
        ("status".to_owned(), JsiValue::Number(status as f64)),
        ("aborted".to_owned(), JsiValue::Bool(aborted)),
    ]);
    handle.subscription_handle().emit_host_event("HttpStream.done", payload);
}

fn emit_error_event(handle: &DesktopHostHandle, stream_id: u32, error: String, aborted: bool) {
    let payload = JsiValue::Object(vec![
        ("id".to_owned(), JsiValue::Number(stream_id as f64)),
        ("error".to_owned(), JsiValue::String(error)),
        ("aborted".to_owned(), JsiValue::Bool(aborted)),
    ]);
    handle.subscription_handle().emit_host_event("HttpStream.error", payload);
}

impl GpuiPrefetchStore {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn started_count(&self) -> u32 {
        self.started.load(Ordering::Relaxed)
    }

    pub fn claimed_count(&self) -> u32 {
        self.claimed.load(Ordering::Relaxed)
    }

    pub fn start(&self, requests: Vec<ResolvedPrefetch>, allow_http: bool) {
        self.start_with_hooks(requests, allow_http, None, None);
    }

    pub fn start_with_hooks(
        &self,
        requests: Vec<ResolvedPrefetch>,
        allow_http: bool,
        on_prepare: Option<PrepareRequestHook>,
        on_persist: Option<PersistStorageHook>,
    ) {
        if requests.is_empty() {
            return;
        }
        for req in requests {
            let mut url = req.url;
            let mut headers = req.headers;
            let declared_keys: Vec<String> = headers
                .iter()
                .map(|(k, _)| k.trim().to_ascii_lowercase())
                .collect();
            if let Some(ref hook) = on_prepare {
                if !hook(&req.method, &mut url, &mut headers) {
                    continue;
                }
            }
            let Some(canon) = canonicalize_url(&url, allow_http) else {
                continue;
            };
            let norm_all = normalize_headers(&headers);
            let mut host_injected_headers = Vec::new();
            let mut declared_headers = Vec::new();
            for (k, v) in norm_all {
                if declared_keys.iter().any(|dk| dk == &k) {
                    declared_headers.push((k, v));
                } else {
                    host_injected_headers.push((k, v));
                }
            }
            let norm_body = req.body.filter(|b| !b.is_empty());
            let cancel = Arc::new(AtomicBool::new(false));
            let ttl = Duration::from_millis(req.ttl_ms as u64);
            let entry = Arc::new(Mutex::new(PrefetchEntry {
                method: req.method.clone(),
                canonical_url: canon,
                credentials: req.credentials.clone(),
                declared_headers,
                host_injected_headers,
                refreshed_headers: Vec::new(),
                body: norm_body.clone(),
                cancel: cancel.clone(),
                state: EntryState::InFlight {
                    head: None,
                    chunks: Vec::new(),
                    buffered_bytes: 0,
                    attached_stream_id: None,
                    attached_handle: None,
                },
            }));

            if let Ok(mut inner) = self.inner.lock() {
                inner.unclaimed.push(entry.clone());
            }
            self.started.fetch_add(1, Ordering::Relaxed);

            let inner_ref = Arc::clone(&self.inner);
            let method = req.method;
            let sensitive_headers = req.sensitive_headers;
            let token_refresh = req.token_refresh;
            let persist_hook = on_persist.clone();
            let body_bytes = norm_body.map(String::into_bytes).unwrap_or_default();
            std::thread::spawn(move || {
                // Optional pre-flight refresh (`when: "always"`).
                if let Some(ref tr) = token_refresh {
                    if tr.when == "always" {
                        if let Some(mapped) = execute_token_refresh(
                            tr,
                            &cancel,
                            allow_http,
                            persist_hook.as_ref(),
                        ) {
                            apply_header_overrides(&mut headers, &mapped);
                            if let Ok(mut guard) = entry.lock() {
                                guard.refreshed_headers = normalize_headers(&mapped);
                            }
                        } else if tr.on_failure == "skip" {
                            if let Ok(mut guard) = entry.lock() {
                                guard.state = EntryState::Discarded;
                            }
                            return;
                        }
                    }
                }

                let mut attempt = 0u8;
                let mut final_status = 200i32;
                let mut res: Result<(), String>;
                loop {
                    let saw_401_for_retry = AtomicBool::new(false);
                    let can_retry_401 = attempt == 0
                        && token_refresh
                            .as_ref()
                            .is_some_and(|tr| tr.when == "on401");
                    res = crate::net::stream_request_prefetch(
                        &url,
                        &method,
                        &headers,
                        &body_bytes,
                        &cancel,
                        Duration::from_secs(30),
                        allow_http,
                        &sensitive_headers,
                        |status, resp_headers, final_url, redirected| {
                            final_status = status;
                            if status == 401 && can_retry_401 {
                                saw_401_for_retry.store(true, Ordering::Release);
                                return;
                            }
                            let head = HeadInfo {
                                status,
                                headers: resp_headers.clone(),
                                final_url: final_url.to_owned(),
                                redirected,
                            };
                            if let Ok(mut guard) = entry.lock() {
                                let mut discard_non_2xx = false;
                                if let EntryState::InFlight {
                                    head: ref mut slot_head,
                                    ref attached_stream_id,
                                    ref attached_handle,
                                    ..
                                } = guard.state
                                {
                                    if attached_stream_id.is_none() && !(200..300).contains(&status) {
                                        discard_non_2xx = true;
                                    } else {
                                        *slot_head = Some(head.clone());
                                        if let (Some(sid), Some(handle)) =
                                            (*attached_stream_id, attached_handle.as_ref())
                                        {
                                            emit_open_event(handle, sid, &head);
                                        }
                                    }
                                }
                                if discard_non_2xx {
                                    cancel.store(true, Ordering::Release);
                                    guard.state = EntryState::Discarded;
                                }
                            }
                        },
                        |chunk| {
                            if saw_401_for_retry.load(Ordering::Acquire) {
                                return false;
                            }
                            if cancel.load(Ordering::Acquire) {
                                return false;
                            }
                            if chunk.is_empty() {
                                return true;
                            }
                            if let Ok(mut guard) = entry.lock() {
                                match &mut guard.state {
                                    EntryState::InFlight {
                                        chunks,
                                        buffered_bytes,
                                        attached_stream_id,
                                        attached_handle,
                                        ..
                                    } => {
                                        if let (Some(sid), Some(handle)) =
                                            (*attached_stream_id, attached_handle.as_ref())
                                        {
                                            handle.emit_stream_chunk(sid, chunk.to_vec());
                                            return true;
                                        }
                                        if *buffered_bytes + chunk.len() > MAX_PREFETCH_BUFFER_BYTES {
                                            cancel.store(true, Ordering::Release);
                                            guard.state = EntryState::Discarded;
                                            return false;
                                        }
                                        *buffered_bytes += chunk.len();
                                        chunks.push(chunk.to_vec());
                                        return true;
                                    }
                                    _ => return false,
                                }
                            }
                            false
                        },
                    );

                    if saw_401_for_retry.load(Ordering::Acquire) && !cancel.load(Ordering::Acquire) {
                        if let Some(ref tr) = token_refresh {
                            if let Some(mapped) = execute_token_refresh(
                                tr,
                                &cancel,
                                allow_http,
                                persist_hook.as_ref(),
                            ) {
                                apply_header_overrides(&mut headers, &mapped);
                                if let Ok(mut guard) = entry.lock() {
                                    guard.refreshed_headers = normalize_headers(&mapped);
                                }
                                attempt += 1;
                                continue;
                            }
                        }
                        // Refresh failed on 401 -> discard fail-closed so JS handles 401 normally.
                        if let Ok(mut guard) = entry.lock() {
                            if let EntryState::InFlight {
                                attached_stream_id: Some(sid),
                                attached_handle: Some(handle),
                                ..
                            } = &guard.state
                            {
                                let h401 = HeadInfo {
                                    status: 401,
                                    headers: HashMap::new(),
                                    final_url: url.clone(),
                                    redirected: false,
                                };
                                emit_open_event(handle, *sid, &h401);
                            } else {
                                guard.state = EntryState::Discarded;
                            }
                        }
                    }
                    break;
                }

                let mut finished_sid: Option<u32> = None;
                if let Ok(mut guard) = entry.lock() {
                    let aborted = cancel.load(Ordering::Acquire);
                    match std::mem::replace(&mut guard.state, EntryState::Discarded) {
                        EntryState::InFlight {
                            head,
                            chunks,
                            attached_stream_id,
                            attached_handle,
                            ..
                        } => {
                            if let (Some(sid), Some(handle)) =
                                (attached_stream_id, attached_handle.as_ref())
                            {
                                finished_sid = Some(sid);
                                if aborted {
                                    let msg = match res {
                                        Err(e) => e,
                                        Ok(()) => "The operation was aborted.".to_owned(),
                                    };
                                    emit_error_event(handle, sid, msg, true);
                                } else {
                                    match res {
                                        Ok(()) => emit_done_event(handle, sid, final_status, false),
                                        Err(err) => emit_error_event(handle, sid, err, false),
                                    }
                                }
                            } else if res.is_ok() && !aborted {
                                if let Some(h) = head {
                                    if (200..300).contains(&h.status) {
                                        guard.state = EntryState::Completed {
                                            head: h,
                                            chunks,
                                            completed_at: Instant::now(),
                                            ttl,
                                        };
                                    }
                                }
                            }
                        }
                        other => {
                            guard.state = other;
                        }
                    }
                }
                if let Some(sid) = finished_sid {
                    if let Ok(mut inner) = inner_ref.lock() {
                        inner.claimed_cancels.remove(&sid);
                    }
                }
            });
        }
    }

    /// Attempt to claim a matching unclaimed prefetch for `stream_id`.
    /// Never re-enters JSI synchronously; all replayed events enqueue on `handle`'s FIFO queue.
    #[allow(clippy::too_many_arguments)]
    pub fn claim(
        &self,
        stream_id: u32,
        method: &str,
        url: &str,
        headers: &[(String, String)],
        body: Option<&str>,
        credentials: &str,
        handle: &DesktopHostHandle,
    ) -> bool {
        let method_upper = method.trim().to_ascii_uppercase();
        if method_upper != "GET" && method_upper != "HEAD" && method_upper != "POST" {
            return false;
        }
        let Some(canon) = canonicalize_url(url, true) else {
            return false;
        };
        let norm_body = body.filter(|b| !b.is_empty());
        let norm_creds = match credentials {
            "include" => "include",
            "omit" => "omit",
            _ => "same-origin",
        };

        let matched_entry = {
            let Ok(mut inner) = self.inner.lock() else {
                return false;
            };
            // Drop any already-discarded entries so they never shadow valid entries behind them.
            inner.unclaimed.retain(|arc| {
                arc.lock()
                    .map(|e| !matches!(e.state, EntryState::Discarded))
                    .unwrap_or(false)
            });
            let mut found_idx = None;
            for (idx, arc) in inner.unclaimed.iter().enumerate() {
                if let Ok(e) = arc.lock() {
                    if !matches!(e.state, EntryState::Discarded)
                        && e.method == method_upper
                        && e.canonical_url == canon
                        && e.credentials == norm_creds
                        && e.body.as_deref() == norm_body
                        && headers_match(&e, headers)
                    {
                        found_idx = Some(idx);
                        break;
                    }
                }
            }
            found_idx.map(|i| inner.unclaimed.remove(i))
        };

        let Some(entry_arc) = matched_entry else {
            return false;
        };

        let Ok(mut entry) = entry_arc.lock() else {
            return false;
        };
        match &mut entry.state {
            EntryState::Completed {
                head,
                chunks,
                completed_at,
                ttl,
            } => {
                if completed_at.elapsed() > *ttl {
                    entry.state = EntryState::Discarded;
                    return false;
                }
                let head_clone = head.clone();
                let drained = std::mem::take(chunks);
                entry.state = EntryState::Discarded;
                drop(entry);
                self.claimed.fetch_add(1, Ordering::Relaxed);
                emit_open_event(handle, stream_id, &head_clone);
                for chunk in drained {
                    if !chunk.is_empty() {
                        handle.emit_stream_chunk(stream_id, chunk);
                    }
                }
                emit_done_event(handle, stream_id, head_clone.status, false);
                true
            }
            EntryState::InFlight {
                head,
                chunks,
                attached_stream_id,
                attached_handle,
                ..
            } => {
                *attached_stream_id = Some(stream_id);
                *attached_handle = Some(handle.clone());
                let head_opt = head.clone();
                let drained = std::mem::take(chunks);
                let cancel_flag = entry.cancel.clone();
                if let Ok(mut inner) = self.inner.lock() {
                    inner.claimed_cancels.insert(stream_id, cancel_flag);
                }
                // Replay buffered events under lock so live chunks arriving next strictly follow in FIFO order.
                if let Some(h) = head_opt {
                    emit_open_event(handle, stream_id, &h);
                }
                for chunk in drained {
                    if !chunk.is_empty() {
                        handle.emit_stream_chunk(stream_id, chunk);
                    }
                }
                self.claimed.fetch_add(1, Ordering::Relaxed);
                true
            }
            EntryState::Discarded => false,
        }
    }

    pub fn abort(&self, stream_id: u32) -> bool {
        if let Ok(mut inner) = self.inner.lock() {
            if let Some(flag) = inner.claimed_cancels.remove(&stream_id) {
                flag.store(true, Ordering::Release);
                return true;
            }
        }
        false
    }

    pub fn cancel_all(&self) {
        self.generation.fetch_add(1, Ordering::AcqRel);
        self.started.store(0, Ordering::Relaxed);
        self.claimed.store(0, Ordering::Relaxed);
        if let Ok(mut inner) = self.inner.lock() {
            for arc in inner.unclaimed.drain(..) {
                if let Ok(mut e) = arc.lock() {
                    e.cancel.store(true, Ordering::Release);
                    e.state = EntryState::Discarded;
                }
            }
            for (_, flag) in inner.claimed_cancels.drain() {
                flag.store(true, Ordering::Release);
            }
        }
    }

    pub fn schedule_grace_cleanup(self: &Arc<Self>, grace: Duration) {
        let store = Arc::clone(self);
        let generation = self.generation.load(Ordering::Acquire);
        std::thread::spawn(move || {
            std::thread::sleep(grace);
            if store.generation.load(Ordering::Acquire) != generation {
                return;
            }
            if let Ok(mut inner) = store.inner.lock() {
                if store.generation.load(Ordering::Acquire) != generation {
                    return;
                }
                for arc in inner.unclaimed.drain(..) {
                    if let Ok(mut e) = arc.lock() {
                        e.cancel.store(true, Ordering::Release);
                        e.state = EntryState::Discarded;
                    }
                }
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    fn spawn_test_server(status: &str, body: &'static [u8], delay: Duration) -> (String, Arc<AtomicU32>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let hits = Arc::new(AtomicU32::new(0));
        let hits_bg = hits.clone();
        let status_owned = status.to_owned();
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                hits_bg.fetch_add(1, Ordering::SeqCst);
                let mut s = stream;
                let mut buf = [0u8; 1024];
                let _ = s.read(&mut buf);
                if !delay.is_zero() {
                    std::thread::sleep(delay);
                }
                let resp = format!(
                    "HTTP/1.1 {status_owned}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                let _ = s.write_all(resp.as_bytes());
                let _ = s.write_all(body);
                let _ = s.flush();
            }
        });
        (format!("http://127.0.0.1:{}/api/feed", addr.port()), hits)
    }

    #[test]
    fn claims_completed_prefetch_once_and_discards_non_2xx() {
        let (ok_url, ok_hits) = spawn_test_server("200 OK", br#"{"ok":true}"#, Duration::ZERO);
        let (err_url, _err_hits) = spawn_test_server("401 Unauthorized", b"nope", Duration::ZERO);

        let store = Arc::new(GpuiPrefetchStore::new());
        store.start(
            vec![
                ResolvedPrefetch {
                    method: "GET".into(),
                    url: ok_url.clone(),
                    headers: vec![("accept".into(), "application/json".into())],
                    body: None,
                    credentials: "same-origin".into(),
                    ttl_ms: 15_000,
                    sensitive_headers: vec![],
                    token_refresh: None,
                },
                ResolvedPrefetch {
                    method: "GET".into(),
                    url: err_url.clone(),
                    headers: vec![],
                    body: None,
                    credentials: "same-origin".into(),
                    ttl_ms: 15_000,
                    sensitive_headers: vec![],
                    token_refresh: None,
                },
            ],
            true,
        );

        std::thread::sleep(Duration::from_millis(120));
        assert_eq!(store.started_count(), 2);
        assert_eq!(ok_hits.load(Ordering::SeqCst), 1);

        let (handle, rx) = DesktopHostHandle::new_for_test();
        // Non-2xx is discarded (never replayed to JS).
        assert!(!store.claim(1, "GET", &err_url, &[], None, "same-origin", &handle));
        // 200 OK is claimed once.
        assert!(store.claim(
            2,
            "GET",
            &ok_url,
            &[("Accept".into(), "application/json".into())],
            None,
            "same-origin",
            &handle
        ));
        assert_eq!(store.claimed_count(), 1);
        // Second claim misses (single-use -> refetch hits network).
        assert!(!store.claim(
            3,
            "GET",
            &ok_url,
            &[("Accept".into(), "application/json".into())],
            None,
            "same-origin",
            &handle
        ));
        // Verify FIFO open -> chunk -> done queued.
        let mut count = 0;
        while rx.try_recv().is_ok() {
            count += 1;
        }
        assert_eq!(count, 3);
    }

    #[test]
    fn claims_post_matching_body_and_misses_on_mismatched_body() {
        let (post_url, hits) = spawn_test_server("200 OK", br#"{"posted":true}"#, Duration::ZERO);
        let store = Arc::new(GpuiPrefetchStore::new());
        store.start(
            vec![ResolvedPrefetch {
                method: "POST".into(),
                url: post_url.clone(),
                headers: vec![("content-type".into(), "application/json".into())],
                body: Some(r#"{"id":"42"}"#.into()),
                credentials: "same-origin".into(),
                ttl_ms: 15_000,
                sensitive_headers: vec![],
                token_refresh: None,
            }],
            true,
        );
        std::thread::sleep(Duration::from_millis(120));
        assert_eq!(hits.load(Ordering::SeqCst), 1);

        let (handle, _rx) = DesktopHostHandle::new_for_test();
        // Mismatched body misses without consuming the entry.
        assert!(!store.claim(
            1,
            "POST",
            &post_url,
            &[("Content-Type".into(), "application/json".into())],
            Some(r#"{"id":"99"}"#),
            "same-origin",
            &handle
        ));
        // Exact body claims once.
        assert!(store.claim(
            2,
            "POST",
            &post_url,
            &[("Content-Type".into(), "application/json".into())],
            Some(r#"{"id":"42"}"#),
            "same-origin",
            &handle
        ));
        assert_eq!(store.claimed_count(), 1);
    }

    #[test]
    fn grace_cleanup_from_old_generation_does_not_wipe_reloaded_prefetches() {
        let (url, _hits) = spawn_test_server("200 OK", br#"{"ok":true}"#, Duration::ZERO);
        let store = Arc::new(GpuiPrefetchStore::new());
        store.schedule_grace_cleanup(Duration::from_millis(80));
        // Simulate reload before old grace timer fires.
        store.cancel_all();
        store.start(
            vec![ResolvedPrefetch {
                method: "GET".into(),
                url: url.clone(),
                headers: vec![],
                body: None,
                credentials: "same-origin".into(),
                ttl_ms: 15_000,
                sensitive_headers: vec![],
                token_refresh: None,
            }],
            true,
        );
        std::thread::sleep(Duration::from_millis(160));
        let (handle, _rx) = DesktopHostHandle::new_for_test();
        assert!(store.claim(1, "GET", &url, &[], None, "same-origin", &handle));
    }

    #[test]
    fn prepare_request_injects_auth_header_and_allows_plain_js_claim() {
        let seen_auth = Arc::new(Mutex::new(String::new()));
        let seen_auth_srv = Arc::clone(&seen_auth);
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
        let port = listener.local_addr().expect("addr").port();
        std::thread::spawn(move || {
            if let Ok((mut stream, _)) = listener.accept() {
                let mut buf = [0u8; 4096];
                let n = stream.read(&mut buf).unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]);
                for line in req.lines() {
                    if let Some((k, v)) = line.split_once(':') {
                        if k.eq_ignore_ascii_case("authorization") {
                            *seen_auth_srv.lock().unwrap() = v.trim().to_string();
                        }
                    }
                }
                let body = br#"{"user":"alice"}"#;
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                let _ = stream.write_all(resp.as_bytes());
                let _ = stream.write_all(body);
            }
        });
        let url = format!("http://127.0.0.1:{port}/me");
        let store = Arc::new(GpuiPrefetchStore::new());
        let hook: PrepareRequestHook = Arc::new(|_method, _url, headers| {
            headers.push(("Authorization".into(), "Bearer host-secret".into()));
            true
        });
        store.start_with_hooks(
            vec![ResolvedPrefetch {
                method: "GET".into(),
                url: url.clone(),
                headers: vec![("accept".into(), "application/json".into())],
                body: None,
                credentials: "same-origin".into(),
                ttl_ms: 15_000,
                sensitive_headers: vec![],
                token_refresh: None,
            }],
            true,
            Some(hook),
            None,
        );
        std::thread::sleep(Duration::from_millis(120));
        assert_eq!(*seen_auth.lock().unwrap(), "Bearer host-secret");
        let (handle, _rx) = DesktopHostHandle::new_for_test();
        // Plain JS fetch() without Authorization header claims the host-authenticated prefetch!
        assert!(store.claim(
            1,
            "GET",
            &url,
            &[("Accept".into(), "application/json".into())],
            None,
            "same-origin",
            &handle
        ));
    }

    #[test]
    fn token_refresh_on401_retries_persists_and_claims() {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
        let port = listener.local_addr().expect("addr").port();
        let data_hits = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let refresh_hits = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let data_hits_srv = Arc::clone(&data_hits);
        let refresh_hits_srv = Arc::clone(&refresh_hits);
        std::thread::spawn(move || {
            for _ in 0..4 {
                if let Ok((mut stream, _)) = listener.accept() {
                    let mut buf = [0u8; 4096];
                    let n = stream.read(&mut buf).unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]).to_string();
                    let first_line = req.lines().next().unwrap_or("");
                    if first_line.starts_with("POST /refresh ") {
                        refresh_hits_srv.fetch_add(1, Ordering::SeqCst);
                        let body = br#"{"data":{"access_token":"fresh-tok-2"}}"#;
                        let resp = format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                            body.len()
                        );
                        let _ = stream.write_all(resp.as_bytes());
                        let _ = stream.write_all(body);
                    } else {
                        data_hits_srv.fetch_add(1, Ordering::SeqCst);
                        let has_fresh = req.lines().any(|l| {
                            l.to_ascii_lowercase().starts_with("authorization:")
                                && l.contains("Bearer fresh-tok-2")
                        });
                        if has_fresh {
                            let body = br#"{"secret":"ok"}"#;
                            let resp = format!(
                                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                                body.len()
                            );
                            let _ = stream.write_all(resp.as_bytes());
                            let _ = stream.write_all(body);
                        } else {
                            let resp = "HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                            let _ = stream.write_all(resp.as_bytes());
                        }
                    }
                }
            }
        });
        let url = format!("http://127.0.0.1:{port}/me");
        let refresh_url = format!("http://127.0.0.1:{port}/refresh");
        let persisted = Arc::new(Mutex::new(Vec::<(String, String)>::new()));
        let persisted_cb = Arc::clone(&persisted);
        let persist_hook: PersistStorageHook = Arc::new(move |k, v| {
            persisted_cb.lock().unwrap().push((k.to_owned(), v.to_owned()));
        });
        let store = Arc::new(GpuiPrefetchStore::new());
        store.start_with_hooks(
            vec![ResolvedPrefetch {
                method: "GET".into(),
                url: url.clone(),
                headers: vec![("authorization".into(), "Bearer expired-tok-1".into())],
                body: None,
                credentials: "same-origin".into(),
                ttl_ms: 15_000,
                sensitive_headers: vec!["authorization".into()],
                token_refresh: Some(bake_core::prefetch::ResolvedTokenRefresh {
                    method: "POST".into(),
                    url: refresh_url,
                    headers: vec![("content-type".into(), "application/json".into())],
                    body: Some(r#"{"refresh_token":"rt-1"}"#.into()),
                    when: "on401".into(),
                    on_failure: "useStoredHeaders".into(),
                    mappings: vec![bake_core::prefetch::TokenRefreshMapping {
                        header: "authorization".into(),
                        json_path: "data.access_token".into(),
                        value_template: "Bearer {{value}}".into(),
                        storage_key: Some("kv:auth/access".into()),
                    }],
                }),
            }],
            true,
            None,
            Some(persist_hook),
        );
        std::thread::sleep(Duration::from_millis(200));
        assert_eq!(refresh_hits.load(Ordering::SeqCst), 1);
        assert_eq!(data_hits.load(Ordering::SeqCst), 2);
        assert_eq!(
            *persisted.lock().unwrap(),
            vec![("kv:auth/access".into(), "fresh-tok-2".into())]
        );
        let (handle, _rx) = DesktopHostHandle::new_for_test();
        // JS still passing expired token claims the refreshed 200 OK seamlessly.
        assert!(store.claim(
            1,
            "GET",
            &url,
            &[("Authorization".into(), "Bearer expired-tok-1".into())],
            None,
            "same-origin",
            &handle
        ));
    }

    #[test]
    fn sensitive_headers_stripped_on_cross_origin_redirect() {
        let target_listener = TcpListener::bind("127.0.0.1:0").expect("bind target");
        let target_port = target_listener.local_addr().expect("addr").port();
        let target_headers = Arc::new(Mutex::new(String::new()));
        let target_headers_srv = Arc::clone(&target_headers);
        std::thread::spawn(move || {
            if let Ok((mut stream, _)) = target_listener.accept() {
                let mut buf = [0u8; 4096];
                let n = stream.read(&mut buf).unwrap_or(0);
                *target_headers_srv.lock().unwrap() = String::from_utf8_lossy(&buf[..n]).to_lowercase();
                let resp = "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok";
                let _ = stream.write_all(resp.as_bytes());
            }
        });

        let src_listener = TcpListener::bind("127.0.0.1:0").expect("bind src");
        let src_port = src_listener.local_addr().expect("addr").port();
        let target_url = format!("http://127.0.0.1:{target_port}/dest");
        let loc_hdr = target_url.clone();
        std::thread::spawn(move || {
            if let Ok((mut stream, _)) = src_listener.accept() {
                let mut buf = [0u8; 4096];
                let _ = stream.read(&mut buf);
                let resp = format!(
                    "HTTP/1.1 302 Found\r\nLocation: {loc_hdr}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                );
                let _ = stream.write_all(resp.as_bytes());
            }
        });

        let src_url = format!("http://127.0.0.1:{src_port}/start");
        let store = Arc::new(GpuiPrefetchStore::new());
        store.start_with_hooks(
            vec![ResolvedPrefetch {
                method: "GET".into(),
                url: src_url.clone(),
                headers: vec![
                    ("auth".into(), "secret-custom".into()),
                    ("x-api-key".into(), "key-123".into()),
                    ("x-public".into(), "keep-me".into()),
                ],
                body: None,
                credentials: "same-origin".into(),
                ttl_ms: 15_000,
                sensitive_headers: vec!["auth".into(), "x-api-key".into()],
                token_refresh: None,
            }],
            true,
            None,
            None,
        );
        std::thread::sleep(Duration::from_millis(160));
        let received = target_headers.lock().unwrap().clone();
        assert!(!received.contains("secret-custom"), "custom auth header leaked: {received}");
        assert!(!received.contains("key-123"), "x-api-key leaked: {received}");
        assert!(received.contains("x-public: keep-me"), "non-sensitive header missing: {received}");
    }
}
