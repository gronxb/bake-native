//! For every mix of buffered, pending and claimed requests, discarding
//! speculative work cancels only unfinished unclaimed transports. A stream
//! already handed to the caller keeps its data and terminal event. Enumerate
//! three independent requests so claimed streams can surround discarded work.
use super::*;
use crate::clock::FakeClock;

fn request(url: &str) -> PrefetchRequestMeta {
    PrefetchRequestMeta {
        method: "GET".into(),
        canonical_url: url.into(),
        credentials: "same-origin".into(),
        declared_headers: vec![],
        host_injected_headers: vec![],
        refreshed_headers: vec![],
        body: None,
        ttl_ms: DEFAULT_TTL_MS,
    }
}

fn head(url: &str) -> ResponseHead {
    ResponseHead {
        status: 200,
        final_url: url.into(),
        headers: vec![],
        redirected: false,
    }
}

#[test]
fn discard_keeps_stream_cancellation_and_allows_same_url_restart() {
    let mut store = PrefetchStore::new(FakeClock::new(0));
    let url = "https://example.com/item";
    let attached = store.start(request(url));
    let abandoned = store.start(request(url));
    let sid = StreamId(42);
    store.claim("GET", url, "same-origin", &[], None, sid);
    assert_eq!(store.discard_unclaimed(), [abandoned.0]);
    assert_eq!(store.cancel_stream(sid), Some(attached));
    let fresh = store.start(request(url));
    store.on_head(abandoned, head(url));
    store.on_complete(abandoned);
    assert_eq!(
        store.claim("GET", url, "same-origin", &[], None, sid),
        ClaimResult::HitInFlight {
            prefetch_id: fresh,
            buffered_events: vec![]
        }
    );
    assert_eq!(store.on_complete(fresh), Some((sid, PrefetchEvent::End)));
    assert_eq!(store.stats().discarded, 1);
}

#[derive(Clone, Copy)]
enum State {
    Pending,
    Buffered,
    Complete,
    Attached,
    Streaming,
}

#[test]
fn discard_unclaimed_oracle() {
    use State::*;
    let states = [Pending, Buffered, Complete, Attached, Streaming];
    for a in states {
        for b in states {
            for c in states {
                verify([a, b, c]);
            }
        }
    }
}

fn verify(plan: [State; 3]) {
    use State::*;
    let mut store = PrefetchStore::new(FakeClock::new(0));
    let mut requests = Vec::new();
    let mut cancel = Vec::new();
    let mut claimed = 0;
    for (i, state) in plan.into_iter().enumerate() {
        let url = format!("https://example.com/{i}");
        let sid = StreamId(i as u32 + 10);
        let id = store.start(request(&url));
        if matches!(state, Buffered | Complete | Streaming) {
            store.on_head(id, head(&url));
            store.on_chunk(id, vec![7]);
        }
        match state {
            Complete => {
                store.on_complete(id);
            }
            Pending | Buffered => cancel.push(id.0),
            Attached | Streaming => {
                claimed += 1;
                assert!(
                    matches!(store.claim("GET", &url, "same-origin", &[], None, sid),
                    ClaimResult::HitInFlight { prefetch_id, .. } if prefetch_id == id)
                );
            }
        }
        requests.push((state, url, sid, id));
    }
    let mut actual = store.discard_unclaimed();
    actual.sort_unstable();
    assert_eq!(actual, cancel);
    assert!(store.discard_unclaimed().is_empty());
    assert_eq!(
        store.stats(),
        PrefetchStats {
            started: 3,
            claimed,
            discarded: 3 - claimed,
            ..Default::default()
        }
    );
    for (state, url, sid, id) in requests {
        assert_eq!(
            store.claim("GET", &url, "same-origin", &[], None, sid),
            ClaimResult::Miss
        );
        if matches!(state, Attached) {
            assert_eq!(
                store.on_head(id, head(&url)),
                Some((sid, PrefetchEvent::Head(head(&url))))
            );
        }
        let live = matches!(state, Attached | Streaming);
        assert_eq!(
            store.on_chunk(id, vec![9]),
            live.then_some((sid, PrefetchEvent::Chunk(vec![9])))
        );
        assert_eq!(
            store.on_complete(id),
            live.then_some((sid, PrefetchEvent::End))
        );
        assert_eq!(store.cancel_stream(sid), None);
    }
    assert_eq!(store.invalidate_all(), InvalidateResult::default());
}
