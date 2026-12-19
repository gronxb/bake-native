use super::*;
use crate::host::HostCommand;
use std::net::TcpListener;

fn pending_pair() -> (GpuiPrefetchStore, String, TcpListener) {
    // Leave both sockets waiting on their response heads until the test drops the listener.
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/pending", listener.local_addr().unwrap());
    let request = ResolvedPrefetch {
        method: "GET".into(),
        url: url.clone(),
        headers: vec![],
        body: None,
        credentials: "same-origin".into(),
        ttl_ms: 15_000,
        sensitive_headers: vec![],
        token_refresh: None,
    };
    let store = GpuiPrefetchStore::new();
    store.start(vec![request.clone(), request], true);
    (store, url, listener)
}

#[test]
fn invalidate_all_aborts_attached_and_unclaimed_work_once() {
    let (store, url, _listener) = pending_pair();
    let (handle, rx) = DesktopHostHandle::new_for_test();
    assert!(store.claim(7, "GET", &url, &[], None, "same-origin", &handle));
    let current = store.inner.lock().unwrap().current.clone();
    let flags = current.lock().unwrap().cancels.clone();
    assert_eq!(flags.len(), 2);
    store.cancel_all();
    assert!(flags.values().all(|flag| flag.load(Ordering::Acquire)));
    assert_eq!(current.lock().unwrap().service.stats().generation, 1);
    assert_eq!((store.started_count(), store.claimed_count()), (0, 0));
    assert!(!store.abort(7));
    assert!(!store.claim(8, "GET", &url, &[], None, "same-origin", &handle));
    let HostCommand::EmitHostEvent { name, payload, .. } = rx.try_recv().unwrap() else {
        panic!("expected terminal error");
    };
    assert_eq!(name, "HttpStream.error");
    assert_eq!(payload.get("error").unwrap().as_str(), Some("invalidated"));
    assert_eq!(payload.get("id").unwrap().as_u64(), Some(7));
    assert!(matches!(payload.get("aborted"), Some(JsiValue::Bool(true))));
    store.cancel_all();
    assert!(rx.try_recv().is_err());
}

#[test]
fn grace_stops_unclaimed_work_but_allows_aborting_an_attached_stream() {
    let (store, url, _listener) = pending_pair();
    let (handle, rx) = DesktopHostHandle::new_for_test();
    assert!(store.claim(9, "GET", &url, &[], None, "same-origin", &handle));
    let current = store.inner.lock().unwrap().current.clone();
    let flags = current.lock().unwrap().cancels.clone();
    store.inner.lock().unwrap().end_grace(0);
    assert_eq!(
        flags.values().filter(|f| f.load(Ordering::Acquire)).count(),
        1
    );
    assert!(!store.claim(10, "GET", &url, &[], None, "same-origin", &handle));
    assert_eq!((store.started_count(), store.claimed_count()), (2, 1));
    assert!(rx.try_recv().is_err());
    assert!(store.abort(9));
    assert!(!store.abort(9));
    assert!(flags.values().all(|flag| flag.load(Ordering::Acquire)));
    assert_eq!(rx.try_iter().count(), 1);
}

#[test]
fn buffered_then_live_chunks_are_enqueued_in_order_with_the_original_status() {
    let store = GpuiPrefetchStore::new();
    let (handle, rx) = DesktopHostHandle::new_for_test();
    let current = store.inner.lock().unwrap().current.clone();
    let url = "https://example.com/feed";
    let id = {
        let mut batch = current.lock().unwrap();
        let id = batch.service.start(PrefetchRequestMeta {
            method: "GET".into(),
            canonical_url: canonicalize_url(url, false).unwrap(),
            credentials: "same-origin".into(),
            declared_headers: vec![],
            host_injected_headers: vec![],
            refreshed_headers: vec![],
            body: None,
            ttl_ms: 15_000,
        });
        batch.receive(
            id,
            PrefetchEvent::Head(ResponseHead {
                status: 206,
                headers: vec![],
                final_url: url.into(),
                redirected: false,
            }),
        );
        batch.receive(id, PrefetchEvent::Chunk(vec![1]));
        id
    };
    assert!(store.claim(7, "GET", url, &[], None, "same-origin", &handle));
    assert!(!store.claim(8, "GET", url, &[], None, "same-origin", &handle));
    let mut batch = current.lock().unwrap();
    batch.receive(id, PrefetchEvent::Chunk(vec![2]));
    batch.receive(id, PrefetchEvent::End);
    batch.receive(id, PrefetchEvent::Error("late".into()));
    assert!(batch.streams.is_empty());
    assert!(
        matches!(rx.try_recv(), Ok(HostCommand::EmitHostEvent {name,..}) if name == "HttpStream.open")
    );
    for n in [1, 2] {
        assert!(
            matches!(rx.try_recv(), Ok(HostCommand::StreamChunk {stream_id: 7,bytes,..}) if bytes == [n])
        );
    }
    let HostCommand::EmitHostEvent { name, payload, .. } = rx.try_recv().unwrap() else {
        panic!("missing done")
    };
    assert_eq!(name, "HttpStream.done");
    assert_eq!(payload.get("status").unwrap().as_u64(), Some(206));
    assert!(rx.try_recv().is_err());
}
