//! Single-threaded prefetch bridge. Buffers are borrowed only for the duration of
//! each call. Callbacks run synchronously and must not reenter or free the store.
#![allow(unsafe_op_in_unsafe_fn)]
use crate::vnext_host::borrowed;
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

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_prefetch_store_new(callbacks: *const Callbacks) -> *mut Store {
    Box::into_raw(Box::new(Store {
        inner: PrefetchStore::new(MonotonicClock::new()),
        callbacks: callbacks.as_ref().copied().unwrap_or_default(),
    }))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_prefetch_store_free(store: *mut Store) {
    if !store.is_null() {
        drop(Box::from_raw(store));
    }
}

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

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_prefetch_store_claim(
    store: *mut Store,
    request: *const Request,
    stream: u32,
) -> u8 {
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
            buffered_events, ..
        } => (2, buffered_events),
    };
    for event in events {
        store.send(Some((id, event)));
    }
    result
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_prefetch_store_cancel_stream(store: *mut Store, stream: u32) -> u64 {
    store
        .as_mut()
        .and_then(|s| s.inner.cancel_stream(StreamId(stream)))
        .map_or(0, |id| id.0)
}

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
}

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
    let event = store.inner.on_chunk(PrefetchId(id), bytes.to_vec());
    store.send(event);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_prefetch_store_on_complete(store: *mut Store, id: u64) {
    if let Some(store) = store.as_mut() {
        let event = store.inner.on_complete(PrefetchId(id));
        store.send(event);
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_prefetch_store_on_error(store: *mut Store, id: u64, message: Bytes) {
    if let Some(store) = store.as_mut() {
        let event = store
            .inner
            .on_error(PrefetchId(id), message.string().unwrap_or_default());
        store.send(event);
    }
}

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
mod tests {
    use super::*;

    #[derive(Default)]
    struct Log {
        events: Vec<(u32, Vec<u8>)>,
        aborted: Vec<u64>,
    }

    unsafe extern "C" fn data(ctx: *mut c_void, id: u32, bytes: Bytes) {
        (*ctx.cast::<Log>())
            .events
            .push((id, borrowed(bytes.ptr, bytes.len).unwrap().to_vec()));
    }
    unsafe extern "C" fn head(ctx: *mut c_void, id: u32, h: *const Head) {
        data(ctx, id, (*h).final_url);
    }
    unsafe extern "C" fn end(ctx: *mut c_void, id: u32) {
        data(ctx, id, "end".into());
    }
    unsafe extern "C" fn abort(ctx: *mut c_void, id: u64) {
        (*ctx.cast::<Log>()).aborted.push(id);
    }

    #[test]
    fn replay_then_attach_forward_cancel_and_invalidate() {
        let mut log = Log::default();
        let callbacks = Callbacks {
            ctx: std::ptr::from_mut(&mut log).cast(),
            head: Some(head),
            chunk: Some(data),
            end: Some(end),
            error: Some(data),
            abort: Some(abort),
        };
        let request = Request {
            method: "GET".into(),
            canonical_url: "https://example.org/".into(),
            ttl_ms: 60000,
            ..Request::default()
        };
        let response = Head {
            status: 200,
            headers: Headers::default(),
            final_url: request.canonical_url,
            redirected: 0,
        };
        unsafe {
            let store = bake_prefetch_store_new(&callbacks);
            let id = bake_prefetch_store_start(store, &request);
            assert_ne!(id, 0);
            bake_prefetch_store_on_head(store, id, &response);
            bake_prefetch_store_on_chunk(store, id, [255, 0, 1].as_ptr(), 3);
            bake_prefetch_store_on_complete(store, id);
            assert!(log.events.is_empty());
            assert_eq!(bake_prefetch_store_claim(store, &request, 1), 1);
            assert_eq!(bake_prefetch_store_claim(store, &request, 2), 0);
            assert_eq!(
                log.events,
                [
                    (1, b"https://example.org/".to_vec()),
                    (1, vec![255, 0, 1]),
                    (1, b"end".to_vec())
                ]
            );
            let live = bake_prefetch_store_start(store, &request);
            assert_eq!(bake_prefetch_store_claim(store, &request, 3), 2);
            bake_prefetch_store_on_error(store, live, "offline".into());
            assert_eq!(log.events.last(), Some(&(3, b"offline".to_vec())));
            let canceled = bake_prefetch_store_start(store, &request);
            assert_eq!(bake_prefetch_store_claim(store, &request, 4), 2);
            assert_eq!(bake_prefetch_store_cancel_stream(store, 4), canceled);
            let pending = bake_prefetch_store_start(store, &request);
            assert_eq!(bake_prefetch_store_claim(store, &request, 5), 2);
            bake_prefetch_store_invalidate_all(store);
            assert_eq!(log.aborted, [pending]);
            assert_eq!(log.events.last(), Some(&(5, b"invalidated".to_vec())));
            bake_prefetch_store_free(store);
        }
    }
}
