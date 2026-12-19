//! Desktop transport and FIFO event adapter for the shared Frame-0 prefetch service.
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, Weak};
use std::time::Duration;

use bake_core::prefetch::{ResolvedPrefetch, canonicalize_url};
use bake_jsi::JsiValue;
pub use bake_services::MAX_PREFETCH_BUFFER_BYTES;
use bake_services::{
    ClaimResult, MonotonicClock, PrefetchEvent, PrefetchId, PrefetchRequestMeta, PrefetchStore,
    ResponseHead, StreamId, normalize_headers,
};

use crate::host::DesktopHostHandle;

#[cfg(test)]
mod lifecycle_tests;
#[cfg(test)]
mod tests;
mod transport;

/// Intercept a Frame-0 or runtime request. Return false to cancel it.
pub type PrepareRequestHook =
    Arc<dyn Fn(&str, &mut String, &mut Vec<(String, String)>) -> bool + Send + Sync>;

/// Persist a refreshed value under its storage key.
pub type PersistStorageHook = Arc<dyn Fn(&str, &str) + Send + Sync>;

struct Stream {
    handle: DesktopHostHandle,
    status: i32,
}

impl Stream {
    fn send(&mut self, id: StreamId, event: PrefetchEvent, aborted: bool) {
        let id_field = || ("id".into(), JsiValue::Number(id.0.into()));
        let (name, payload) = match event {
            PrefetchEvent::Head(head) => {
                self.status = head.status;
                let headers = head
                    .headers
                    .into_iter()
                    .map(|(k, v)| (k, JsiValue::String(v)))
                    .collect();
                (
                    "HttpStream.open",
                    vec![
                        id_field(),
                        ("status".into(), JsiValue::Number(head.status.into())),
                        ("headers".into(), JsiValue::Object(headers)),
                        ("url".into(), JsiValue::String(head.final_url)),
                        ("redirected".into(), JsiValue::Bool(head.redirected)),
                        ("prefetched".into(), JsiValue::Bool(true)),
                    ],
                )
            }
            PrefetchEvent::Chunk(bytes) => return self.handle.emit_stream_chunk(id.0, bytes),
            PrefetchEvent::End => (
                "HttpStream.done",
                vec![
                    id_field(),
                    ("status".into(), JsiValue::Number(self.status.into())),
                    ("aborted".into(), JsiValue::Bool(false)),
                ],
            ),
            PrefetchEvent::Error(error) => (
                "HttpStream.error",
                vec![
                    id_field(),
                    ("error".into(), JsiValue::String(error)),
                    ("aborted".into(), JsiValue::Bool(aborted)),
                ],
            ),
        };
        self.handle.emit_host_event(name, JsiValue::Object(payload));
    }
}

/// The lock covers both service calls and enqueueing their results, so a worker
/// cannot publish live chunks ahead of a concurrent claim's buffered events.
struct Batch {
    service: PrefetchStore<MonotonicClock>,
    cancels: HashMap<PrefetchId, Arc<AtomicBool>>,
    streams: HashMap<StreamId, (PrefetchId, Stream)>,
}

impl Default for Batch {
    fn default() -> Self {
        Self {
            service: PrefetchStore::new(MonotonicClock::new()),
            cancels: HashMap::new(),
            streams: HashMap::new(),
        }
    }
}

impl Batch {
    fn stop(&mut self, id: PrefetchId) {
        if let Some(flag) = self.cancels.remove(&id) {
            flag.store(true, Ordering::Release);
        }
    }

    fn abort(&mut self, sid: StreamId) -> bool {
        let Some(id) = self.service.cancel_stream(sid) else {
            return false;
        };
        self.stop(id);
        self.dispatch(
            (
                sid,
                PrefetchEvent::Error("The operation was aborted.".into()),
            ),
            true,
        );
        true
    }

    fn invalidate_all(&mut self) {
        let result = self.service.invalidate_all();
        for id in result.aborted_prefetches {
            self.stop(id);
        }
        for event in result.stream_errors {
            self.dispatch(event, true);
        }
    }

    fn dispatch(&mut self, (sid, event): (StreamId, PrefetchEvent), aborted: bool) {
        let terminal = matches!(event, PrefetchEvent::End | PrefetchEvent::Error(_));
        if let Some((_, stream)) = self.streams.get_mut(&sid) {
            stream.send(sid, event, aborted);
        }
        if terminal {
            self.streams.remove(&sid);
        }
    }

    fn receive(&mut self, id: PrefetchId, event: PrefetchEvent) {
        let before = self.service.stats().discarded;
        let live = match event {
            PrefetchEvent::Head(head) => self.service.on_head(id, head),
            PrefetchEvent::Chunk(bytes) => self.service.on_chunk(id, bytes),
            PrefetchEvent::End => self.service.on_complete(id),
            PrefetchEvent::Error(error) => self.service.on_error(id, error),
        };
        if let Some(event) = live {
            self.dispatch(event, false);
        } else if self.service.stats().discarded != before {
            // The service rejected this response. Stop reading its socket.
            self.stop(id);
        }
    }
}

#[derive(Default)]
struct Window {
    current: Arc<Mutex<Batch>>,
    // Grace ends matching but must not interrupt already claimed streams.
    // Only the live transport threads keep retired batches alive.
    draining: Vec<Weak<Mutex<Batch>>>,
    // The public counters are per reload. Service counters are cumulative.
    started_offset: i64,
    claimed_offset: i64,
}

impl Window {
    fn end_grace(&mut self, generation: u64) {
        let mut batch = self.current.lock().unwrap();
        let stats = batch.service.stats();
        if stats.generation != generation {
            return;
        }
        self.started_offset += i64::from(stats.started);
        self.claimed_offset += i64::from(stats.claimed);
        if batch.streams.is_empty() {
            batch.invalidate_all();
        } else {
            let pending: Vec<_> = batch
                .cancels
                .keys()
                .copied()
                .filter(|id| !batch.streams.values().any(|(attached, _)| attached == id))
                .collect();
            for id in pending {
                batch.stop(id);
                batch.service.on_error(id, String::new());
            }
            self.draining.retain(|weak| weak.strong_count() > 0);
            self.draining.push(Arc::downgrade(&self.current));
        }
        drop(batch);
        self.current = Arc::default();
    }
}

#[derive(Default)]
pub struct GpuiPrefetchStore {
    inner: Mutex<Window>,
}

impl GpuiPrefetchStore {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn started_count(&self) -> u32 {
        let window = self.inner.lock().unwrap();
        (window.started_offset + i64::from(window.current.lock().unwrap().service.stats().started))
            as u32
    }

    pub fn claimed_count(&self) -> u32 {
        let window = self.inner.lock().unwrap();
        (window.claimed_offset + i64::from(window.current.lock().unwrap().service.stats().claimed))
            as u32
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
        let current = self.inner.lock().unwrap().current.clone();
        let generation = current.lock().unwrap().service.stats().generation;
        for mut req in requests {
            let declared = normalize_headers(&req.headers);
            if let Some(hook) = &on_prepare
                && !hook(&req.method, &mut req.url, &mut req.headers)
            {
                continue;
            }
            let Some(canonical_url) = canonicalize_url(&req.url, allow_http) else {
                continue;
            };
            let (declared_headers, host_injected_headers) = normalize_headers(&req.headers)
                .into_iter()
                .partition(|pair| declared.contains(pair));
            let meta = PrefetchRequestMeta {
                method: req.method.clone(),
                canonical_url,
                credentials: req.credentials.clone(),
                declared_headers,
                host_injected_headers,
                refreshed_headers: Vec::new(),
                body: req.body.clone(),
                ttl_ms: req.ttl_ms.into(),
            };
            let window = self.inner.lock().unwrap();
            if !Arc::ptr_eq(&current, &window.current) {
                return;
            }
            let cancel = Arc::new(AtomicBool::new(false));
            let mut batch = current.lock().unwrap();
            if batch.service.stats().generation != generation {
                return;
            }
            let id = batch.service.start(meta);
            batch.cancels.insert(id, cancel.clone());
            drop(batch);
            drop(window);
            let worker = transport::Worker {
                batch: current.clone(),
                id,
                cancel,
            };
            let persist = on_persist.clone();
            std::thread::spawn(move || worker.run(req, allow_http, persist.as_ref()));
        }
    }

    /// Enqueues the entire replay before handing the stream to its transport.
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
        let Some(url) = canonicalize_url(url, true) else {
            return false;
        };
        let window = self.inner.lock().unwrap();
        let mut batch = window.current.lock().unwrap();
        let sid = StreamId(stream_id);
        let result = batch
            .service
            .claim(method, &url, credentials, headers, body, sid);
        let (events, attached) = match result {
            ClaimResult::Miss => return false,
            ClaimResult::HitCompleted { events } => (events, None),
            ClaimResult::HitInFlight {
                prefetch_id,
                buffered_events,
            } => (buffered_events, Some(prefetch_id)),
        };
        // A successful claim replaces any previous service attachment for this ID.
        if let Some((old, _)) = batch.streams.remove(&sid) {
            batch.stop(old);
        }
        let mut stream = Stream {
            handle: handle.subscription_handle(),
            status: 0,
        };
        for event in events {
            stream.send(sid, event, false);
        }
        if let Some(id) = attached {
            batch.streams.insert(sid, (id, stream));
        }
        true
    }

    pub fn abort(&self, stream_id: u32) -> bool {
        let window = self.inner.lock().unwrap();
        let sid = StreamId(stream_id);
        window.current.lock().unwrap().abort(sid)
            || window
                .draining
                .iter()
                .filter_map(Weak::upgrade)
                .any(|b| b.lock().unwrap().abort(sid))
    }

    pub fn cancel_all(&self) {
        let mut window = self.inner.lock().unwrap();
        window.current.lock().unwrap().invalidate_all();
        for batch in window.draining.iter().filter_map(Weak::upgrade) {
            batch.lock().unwrap().invalidate_all();
        }
        window.draining.clear();
        let stats = window.current.lock().unwrap().service.stats();
        window.started_offset = -i64::from(stats.started);
        window.claimed_offset = -i64::from(stats.claimed);
    }

    pub fn schedule_grace_cleanup(self: &Arc<Self>, grace: Duration) {
        let current = self.inner.lock().unwrap().current.clone();
        let generation = current.lock().unwrap().service.stats().generation;
        let store = self.clone();
        std::thread::spawn(move || {
            std::thread::sleep(grace);
            let mut window = store.inner.lock().unwrap();
            if Arc::ptr_eq(&current, &window.current) {
                window.end_grace(generation);
            }
        });
    }
}
