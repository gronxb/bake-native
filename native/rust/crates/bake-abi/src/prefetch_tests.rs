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
fn refresh_after_start_copies_bytes_and_teardown_drains_callbacks_once() {
    let mut log = Log::default();
    unsafe {
        let store = bake_prefetch_store_new(&Callbacks {
            ctx: std::ptr::from_mut(&mut log).cast(),
            abort: Some(abort),
            error: Some(data),
            chunk: Some(data),
            ..Callbacks::default()
        });
        let mut request = Request {
            method: "GET".into(),
            canonical_url: "https://example.org/".into(),
            ttl_ms: 60000,
            ..Request::default()
        };
        let id = bake_prefetch_store_start(store, &request);
        let header = Header {
            name: "X-Version".into(),
            value: "new".into(),
        };
        request.declared = Headers {
            ptr: &header,
            len: 1,
        };
        assert_eq!(bake_prefetch_store_claim(store, &request, 7), 0);
        assert_eq!(
            bake_prefetch_store_set_refreshed_headers(store, id, std::ptr::null(), 0),
            1
        );
        {
            let owned = String::from("new");
            let updated = Header {
                name: "x-version".into(),
                value: owned.as_str().into(),
            };
            assert_eq!(
                bake_prefetch_store_set_refreshed_headers(store, id, &updated, 1),
                1
            );
        }
        let bad = Bytes {
            ptr: [255u8].as_ptr(),
            len: 1,
        };
        let malformed = Header {
            name: header.name,
            value: bad,
        };
        assert_eq!(
            bake_prefetch_store_set_refreshed_headers(store, id, &malformed, 1),
            0
        );
        request.declared.ptr = &malformed;
        assert_eq!(bake_prefetch_store_start(store, &request), 0);
        request.declared.ptr = &header;
        assert_eq!(
            bake_prefetch_store_set_refreshed_headers(store, id, &header, usize::MAX),
            0
        );
        let mut attached = 0;
        assert_eq!(
            bake_prefetch_store_claim_transport(store, &request, 7, &mut attached),
            2
        );
        assert_eq!(attached, id);
        bake_prefetch_store_on_chunk(store, id, bad.ptr, usize::MAX);
        bake_prefetch_store_invalidate_all(store);
        bake_prefetch_store_invalidate_all(store);
        bake_prefetch_store_on_complete(store, id);
        assert_eq!(
            bake_prefetch_store_set_refreshed_headers(store, id, &header, 1),
            0
        );
        bake_prefetch_store_free(store);
    }
    assert_eq!(log.aborted.len(), 1);
    assert_eq!(log.events, [(7, b"invalidated".to_vec())]);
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
        let attached = bake_prefetch_store_start(store, &request);
        assert_eq!(bake_prefetch_store_claim(store, &request, 6), 2);
        let completed = bake_prefetch_store_start(store, &request);
        bake_prefetch_store_on_head(store, completed, &response);
        bake_prefetch_store_on_chunk(store, completed, b"unused".as_ptr(), 6);
        bake_prefetch_store_on_complete(store, completed);
        let unused = bake_prefetch_store_start(
            store,
            &Request {
                canonical_url: "https://example.org/unused".into(),
                method: "GET".into(),
                ..Default::default()
            },
        );
        assert_ne!(unused, 0);
        bake_prefetch_store_discard_unclaimed(store);
        bake_prefetch_store_discard_unclaimed(store);
        assert_eq!(log.aborted, [unused]);
        assert_eq!(bake_prefetch_store_claim(store, &request, 7), 0);
        bake_prefetch_store_on_head(store, attached, &response);
        bake_prefetch_store_on_complete(store, attached);
        assert_eq!(log.events.last(), Some(&(6, b"end".to_vec())));
        log.aborted.clear();
        let pending = bake_prefetch_store_start(store, &request);
        assert_eq!(bake_prefetch_store_claim(store, &request, 5), 2);
        bake_prefetch_store_invalidate_all(store);
        assert_eq!(log.aborted, [pending]);
        assert_eq!(log.events.last(), Some(&(5, b"invalidated".to_vec())));
        bake_prefetch_store_free(store);
    }
}

#[test]
fn discarded_response_stops_the_matching_transport() {
    let mut log = Log::default();
    unsafe {
        let store = bake_prefetch_store_new(&Callbacks {
            ctx: (&mut log as *mut Log).cast(),
            abort: Some(abort),
            ..Default::default()
        });
        let id = bake_prefetch_store_start(
            store,
            &Request {
                method: "GET".into(),
                canonical_url: "https://example.org/".into(),
                ..Default::default()
            },
        );
        bake_prefetch_store_on_head(
            store,
            id,
            &Head {
                status: 404,
                headers: Headers::default(),
                final_url: "".into(),
                redirected: 0,
            },
        );
        bake_prefetch_store_invalidate_all(store);
        assert_eq!(log.aborted, [id]);
        bake_prefetch_store_free(store);
    }
}
