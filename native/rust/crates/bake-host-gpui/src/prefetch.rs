//! Frame-0 HTTP prefetch store for `bake-host-gpui` (macOS / Windows desktop host).
//!
//! Starts validated `bake_core::prefetch::ResolvedPrefetch` requests on background threads before
//! Hermes boots, buffers up to 2 MiB per entry under a single mutex, and hands off `Completed` or
//! `InFlight` responses to `HttpStream.open` over the host's FIFO `HostCommand` queue without
//! synchronous JSI reentrancy or chunk reordering.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use bake_core::prefetch::{canonicalize_url, ResolvedPrefetch};
use bake_jsi::JsiValue;

use crate::host::DesktopHostHandle;

pub const MAX_PREFETCH_BUFFER_BYTES: usize = 2 * 1024 * 1024;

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
    inner: Mutex<StoreInner>,
    started: AtomicU32,
    claimed: AtomicU32,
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

fn headers_match(prefetched: &[(String, String)], requested: &[(String, String)]) -> bool {
    normalize_headers(prefetched) == normalize_headers(requested)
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
    handle.emit_host_event("HttpStream.open", payload);
}

fn emit_done_event(handle: &DesktopHostHandle, stream_id: u32, status: i32, aborted: bool) {
    let payload = JsiValue::Object(vec![
        ("id".to_owned(), JsiValue::Number(stream_id as f64)),
        ("status".to_owned(), JsiValue::Number(status as f64)),
        ("aborted".to_owned(), JsiValue::Bool(aborted)),
    ]);
    handle.emit_host_event("HttpStream.done", payload);
}

fn emit_error_event(handle: &DesktopHostHandle, stream_id: u32, error: String, aborted: bool) {
    let payload = JsiValue::Object(vec![
        ("id".to_owned(), JsiValue::Number(stream_id as f64)),
        ("error".to_owned(), JsiValue::String(error)),
        ("aborted".to_owned(), JsiValue::Bool(aborted)),
    ]);
    handle.emit_host_event("HttpStream.error", payload);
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

    pub fn start(&self, requests: Vec<ResolvedPrefetch>) {
        if requests.is_empty() {
            return;
        }
        for req in requests {
            let Some(canon) = canonicalize_url(&req.url, true) else {
                continue;
            };
            let cancel = Arc::new(AtomicBool::new(false));
            let ttl = Duration::from_millis(req.ttl_ms as u64);
            let entry = Arc::new(Mutex::new(PrefetchEntry {
                method: req.method.clone(),
                canonical_url: canon,
                credentials: req.credentials.clone(),
                declared_headers: normalize_headers(&req.headers),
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

            let url = req.url;
            let method = req.method;
            let headers = req.headers;
            std::thread::spawn(move || {
                let mut final_status = 200i32;
                let res = crate::net::stream_request_with_meta(
                    &url,
                    &method,
                    &headers,
                    &[],
                    &cancel,
                    Duration::from_secs(30),
                    |status, resp_headers, final_url, redirected| {
                        final_status = status;
                        let head = HeadInfo {
                            status,
                            headers: resp_headers.clone(),
                            final_url: final_url.to_owned(),
                            redirected,
                        };
                        if let Ok(mut guard) = entry.lock() {
                            if let EntryState::InFlight {
                                head: ref mut slot_head,
                                ref attached_stream_id,
                                ref attached_handle,
                                ..
                            } = guard.state
                            {
                                *slot_head = Some(head.clone());
                                if let (Some(sid), Some(handle)) =
                                    (*attached_stream_id, attached_handle.as_ref())
                                {
                                    emit_open_event(handle, sid, &head);
                                }
                            }
                        }
                    },
                    |chunk| {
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
                                match res {
                                    Ok(()) => emit_done_event(handle, sid, final_status, aborted),
                                    Err(err) => emit_error_event(handle, sid, err, aborted),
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
            });
        }
    }

    /// Attempt to claim a matching unclaimed prefetch for `stream_id`.
    /// Never re-enters JSI synchronously; all replayed events enqueue on `handle`'s FIFO queue.
    pub fn claim(
        &self,
        stream_id: u32,
        method: &str,
        url: &str,
        headers: &[(String, String)],
        credentials: &str,
        handle: &DesktopHostHandle,
    ) -> bool {
        let method_upper = method.trim().to_ascii_uppercase();
        if method_upper != "GET" && method_upper != "HEAD" {
            return false;
        }
        let Some(canon) = canonicalize_url(url, true) else {
            return false;
        };
        let norm_creds = match credentials {
            "include" => "include",
            "omit" => "omit",
            _ => "same-origin",
        };

        let matched_entry = {
            let Ok(mut inner) = self.inner.lock() else {
                return false;
            };
            let mut found_idx = None;
            for (idx, arc) in inner.unclaimed.iter().enumerate() {
                if let Ok(e) = arc.lock() {
                    if e.method == method_upper
                        && e.canonical_url == canon
                        && e.credentials == norm_creds
                        && headers_match(&e.declared_headers, headers)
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
        std::thread::spawn(move || {
            std::thread::sleep(grace);
            if let Ok(mut inner) = store.inner.lock() {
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

        let store = GpuiPrefetchStore::new();
        store.start(vec![
            ResolvedPrefetch {
                method: "GET".into(),
                url: ok_url.clone(),
                headers: vec![("accept".into(), "application/json".into())],
                credentials: "same-origin".into(),
                ttl_ms: 15_000,
            },
            ResolvedPrefetch {
                method: "GET".into(),
                url: err_url.clone(),
                headers: vec![],
                credentials: "same-origin".into(),
                ttl_ms: 15_000,
            },
        ]);

        std::thread::sleep(Duration::from_millis(120));
        assert_eq!(store.started_count(), 2);
        assert_eq!(ok_hits.load(Ordering::SeqCst), 1);

        let (handle, rx) = DesktopHostHandle::new_for_test();
        // Non-2xx is discarded (never replayed to JS).
        assert!(!store.claim(1, "GET", &err_url, &[], "same-origin", &handle));
        // 200 OK is claimed once.
        assert!(store.claim(
            2,
            "GET",
            &ok_url,
            &[("Accept".into(), "application/json".into())],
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
}
