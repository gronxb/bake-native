//! Single-threaded prefetch bridge. Buffers are borrowed only for the duration of
//! each call. Callbacks run synchronously and must not reenter or free the store.
#![allow(unsafe_op_in_unsafe_fn)]
use crate::native_host::borrowed;
use bake_services::{
    ClaimResult, MonotonicClock, PrefetchEvent, PrefetchId, PrefetchRequestMeta, PrefetchStore,
    ResponseHead, StreamId,
};
use std::ffi::c_void;

#[repr(C)]
#[derive(Clone, Copy, Default)]
pub struct Bytes {
    pub ptr: *const u8,
    pub len: usize,
}

impl Bytes {
    unsafe fn string(self) -> Option<String> {
        Some(
            std::str::from_utf8(borrowed(self.ptr, self.len)?)
                .ok()?
                .to_owned(),
        )
    }
}

impl From<&str> for Bytes {
    fn from(s: &str) -> Self {
        Self {
            ptr: s.as_ptr(),
            len: s.len(),
        }
    }
}

#[repr(C)]
pub struct Header {
    pub name: Bytes,
    pub value: Bytes,
}

#[repr(C)]
#[derive(Default)]
pub struct Headers {
    pub ptr: *const Header,
    pub len: usize,
}

impl Headers {
    unsafe fn pairs(&self) -> Option<Vec<(String, String)>> {
        borrowed(self.ptr, self.len)?
            .iter()
            .map(|h| Some((h.name.string()?, h.value.string()?)))
            .collect()
    }
}

#[repr(C)]
#[derive(Default)]
pub struct Request {
    pub method: Bytes,
    pub canonical_url: Bytes,
    pub credentials: Bytes,
    pub body: Bytes,
    pub declared: Headers,
    pub injected: Headers,
    pub refreshed: Headers,
    pub ttl_ms: u64,
}

impl Request {
    unsafe fn meta(&self) -> Option<PrefetchRequestMeta> {
        Some(PrefetchRequestMeta {
            method: self.method.string()?,
            canonical_url: self.canonical_url.string()?,
            credentials: self.credentials.string()?,
            body: Some(self.body.string()?).filter(|s| !s.is_empty()),
            declared_headers: self.declared.pairs()?,
            host_injected_headers: self.injected.pairs()?,
            refreshed_headers: self.refreshed.pairs()?,
            ttl_ms: self.ttl_ms,
        })
    }
}

#[repr(C)]
pub struct Head {
    pub status: i32,
    pub headers: Headers,
    pub final_url: Bytes,
    pub redirected: u8,
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
pub struct Callbacks {
    pub ctx: *mut c_void,
    pub head: Option<unsafe extern "C" fn(*mut c_void, u32, *const Head)>,
    pub chunk: Option<unsafe extern "C" fn(*mut c_void, u32, Bytes)>,
    pub end: Option<unsafe extern "C" fn(*mut c_void, u32)>,
    pub error: Option<unsafe extern "C" fn(*mut c_void, u32, Bytes)>,
    pub abort: Option<unsafe extern "C" fn(*mut c_void, u64)>,
}

pub struct Store {
    inner: PrefetchStore<MonotonicClock>,
    callbacks: Callbacks,
}

impl Store {
    // A non-2xx unclaimed head or an over-cap chunk discards the entry synchronously.
    unsafe fn abort_if_discarded(&self, id: u64, before: u32) {
        if self.inner.stats().discarded != before {
            if let Some(abort) = self.callbacks.abort {
                abort(self.callbacks.ctx, id);
            }
        }
    }

    unsafe fn send(&self, event: Option<(StreamId, PrefetchEvent)>) {
        let Some((StreamId(id), event)) = event else {
            return;
        };
        let cb = self.callbacks;
        match event {
            PrefetchEvent::Head(head) => {
                if let Some(f) = cb.head {
                    let headers: Vec<_> = head
                        .headers
                        .iter()
                        .map(|(k, v)| Header {
                            name: k.as_str().into(),
                            value: v.as_str().into(),
                        })
                        .collect();
                    f(
                        cb.ctx,
                        id,
                        &Head {
                            status: head.status,
                            headers: Headers {
                                ptr: headers.as_ptr(),
                                len: headers.len(),
                            },
                            final_url: head.final_url.as_str().into(),
                            redirected: head.redirected.into(),
                        },
                    );
                }
            }
            PrefetchEvent::Chunk(bytes) => {
                if let Some(f) = cb.chunk {
                    f(
                        cb.ctx,
                        id,
                        Bytes {
                            ptr: bytes.as_ptr(),
                            len: bytes.len(),
                        },
                    );
                }
            }
            PrefetchEvent::End => {
                if let Some(f) = cb.end {
                    f(cb.ctx, id);
                }
            }
            PrefetchEvent::Error(e) => {
                if let Some(f) = cb.error {
                    f(cb.ctx, id, e.as_str().into());
                }
            }
        }
    }
}

/// # Safety
/// A non-null callback table must be aligned and readable. Its contents are copied.
/// Keep callbacks and context valid through free. Serialize calls on one thread.
/// Callbacks must not unwind, reenter, free the store or retain borrowed payloads.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_prefetch_store_new(callbacks: *const Callbacks) -> *mut Store {
    Box::into_raw(Box::new(Store {
        inner: PrefetchStore::new(MonotonicClock::new()),
        callbacks: callbacks.as_ref().copied().unwrap_or_default(),
    }))
}

/// # Safety
/// Pass null or a live owned store exactly once after invalidation and after all
/// calls and transport notifications have stopped. Keep the context alive until return.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_prefetch_store_free(store: *mut Store) {
    if !store.is_null() {
        drop(Box::from_raw(store));
    }
}

/// # Safety
/// Use a live store or null. Serialize without reentry and keep callbacks and context alive through free.
/// The request and nonempty nested slices must be aligned, readable and stable during the call.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_prefetch_store_start(
    store: *mut Store,
    request: *const Request,
) -> u64 {
    let Some(store) = store.as_mut() else {
        return 0;
    };
    let Some(meta) = request.as_ref().and_then(|r| r.meta()) else {
        return 0;
    };
    store.inner.start(meta).0
}

/// # Safety
/// Use a live store or null. Serialize without reentry and keep callbacks and context alive through free.
/// Nonempty header and byte slices must be aligned, readable and stable during the call.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_prefetch_store_set_refreshed_headers(
    store: *mut Store,
    transport_id: u64,
    ptr: *const Header,
    len: usize,
) -> u8 {
    let Some(store) = store.as_mut() else {
        return 0;
    };
    let Some(headers) = (Headers { ptr, len }).pairs() else {
        return 0;
    };
    store
        .inner
        .set_refreshed_headers(PrefetchId(transport_id), headers)
        .into()
}

/// # Safety
/// Use a live store or null. Serialize without reentry and keep callbacks and context alive through free.
/// The request and nonempty nested slices must be aligned, readable and stable during the call.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_prefetch_store_claim(
    store: *mut Store,
    request: *const Request,
    stream: u32,
) -> u8 {
    bake_prefetch_store_claim_transport(store, request, stream, std::ptr::null_mut())
}

/// As claim, also identify the live HTTP task to keep through grace cleanup.
/// # Safety
/// As for bake_prefetch_store_claim. A non-null output must be writable and exclusive.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_prefetch_store_claim_transport(
    store: *mut Store,
    request: *const Request,
    stream: u32,
    transport: *mut u64,
) -> u8 {
    if let Some(out) = transport.as_mut() {
        *out = 0;
    }
    let Some(store) = store.as_mut() else {
        return 0;
    };
    let Some(meta) = request.as_ref().and_then(|r| r.meta()) else {
        return 0;
    };
    let id = StreamId(stream);
    let (result, events) = match store.inner.claim(
        &meta.method,
        &meta.canonical_url,
        &meta.credentials,
        &meta.declared_headers,
        meta.body.as_deref(),
        id,
    ) {
        ClaimResult::Miss => return 0,
        ClaimResult::HitCompleted { events } => (1, events),
        ClaimResult::HitInFlight {
            buffered_events,
            prefetch_id,
        } => {
            if let Some(out) = transport.as_mut() {
                *out = prefetch_id.0;
            }
            (2, buffered_events)
        }
    };
    for event in events {
        store.send(Some((id, event)));
    }
    result
}

/// # Safety
/// Use a live store or null. Serialize without reentry and keep callbacks and context alive through free.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_prefetch_store_cancel_stream(store: *mut Store, stream: u32) -> u64 {
    store
        .as_mut()
        .and_then(|s| s.inner.cancel_stream(StreamId(stream)))
        .map_or(0, |id| id.0)
}

/// # Safety
/// Use a live store or null. Serialize without reentry and keep callbacks and context alive through free.
/// The head and nonempty nested slices must be aligned, readable and stable during the call.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_prefetch_store_on_head(
    store: *mut Store,
    id: u64,
    head: *const Head,
) {
    let (Some(store), Some(h)) = (store.as_mut(), head.as_ref()) else {
        return;
    };
    let (Some(headers), Some(final_url)) = (h.headers.pairs(), h.final_url.string()) else {
        return;
    };
    let discarded = store.inner.stats().discarded;
    let event = store.inner.on_head(
        PrefetchId(id),
        ResponseHead {
            status: h.status,
            headers,
            final_url,
            redirected: h.redirected != 0,
        },
    );
    store.send(event);
    store.abort_if_discarded(id, discarded);
}

/// # Safety
/// Use a live store or null. Serialize without reentry and keep callbacks and context alive through free.
/// A nonempty chunk must be readable and immutable for len bytes during the call.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_prefetch_store_on_chunk(
    store: *mut Store,
    id: u64,
    ptr: *const u8,
    len: usize,
) {
    let (Some(store), Some(bytes)) = (store.as_mut(), borrowed(ptr, len)) else {
        return;
    };
    let discarded = store.inner.stats().discarded;
    let event = store.inner.on_chunk(PrefetchId(id), bytes.to_vec());
    store.send(event);
    store.abort_if_discarded(id, discarded);
}

/// # Safety
/// Use a live store or null. Serialize without reentry and keep callbacks and context alive through free.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_prefetch_store_on_complete(store: *mut Store, id: u64) {
    if let Some(store) = store.as_mut() {
        let event = store.inner.on_complete(PrefetchId(id));
        store.send(event);
    }
}

/// # Safety
/// Use a live store or null. Serialize without reentry and keep callbacks and context alive through free.
/// A nonempty message must be readable and immutable for its byte length during the call.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_prefetch_store_on_error(store: *mut Store, id: u64, message: Bytes) {
    if let Some(store) = store.as_mut() {
        let event = store
            .inner
            .on_error(PrefetchId(id), message.string().unwrap_or_default());
        store.send(event);
    }
}

/// # Safety
/// Use a live store or null. Serialize without reentry and keep callbacks and context alive through free.
/// The abort callback runs synchronously for each unfinished discarded transport.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_prefetch_store_discard_unclaimed(store: *mut Store) {
    let Some(store) = store.as_mut() else { return };
    let ids = store.inner.discard_unclaimed();
    if let Some(abort) = store.callbacks.abort {
        for id in ids {
            abort(store.callbacks.ctx, id);
        }
    }
}

/// # Safety
/// Use a live store or null. Serialize without reentry and keep callbacks and context alive through free.
/// Run before free. Abort and error callbacks may run synchronously.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_prefetch_store_invalidate_all(store: *mut Store) {
    let Some(store) = store.as_mut() else { return };
    let result = store.inner.invalidate_all();
    if let Some(abort) = store.callbacks.abort {
        for id in result.aborted_prefetches {
            abort(store.callbacks.ctx, id.0);
        }
    }
    for event in result.stream_errors {
        store.send(Some(event));
    }
}

#[cfg(test)]
#[path = "prefetch_tests.rs"]
mod tests;
