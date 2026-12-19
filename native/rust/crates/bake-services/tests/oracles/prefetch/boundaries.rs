//! Construct histories that need successful claims, including repeated stream IDs.
//! Random request metadata rarely produces two consecutive matches.

use super::*;

const URL: &str = "https://api.example.com/feed";

struct Run<'a> {
    sut: PrefetchStore<&'a FakeClock>,
    model: RefPrefetchStore<'a>,
}

impl<'a> Run<'a> {
    fn new(clock: &'a FakeClock) -> Self {
        Self {
            sut: PrefetchStore::new(clock),
            model: RefPrefetchStore::new(clock),
        }
    }

    fn start(&mut self) -> PrefetchId {
        let meta = PrefetchRequestMeta {
            method: "GET".into(),
            canonical_url: URL.into(),
            credentials: "omit".into(),
            declared_headers: vec![],
            host_injected_headers: vec![],
            refreshed_headers: vec![],
            body: None,
            ttl_ms: 5_000,
        };
        let id = self.model.start(meta.clone());
        assert_eq!(self.sut.start(meta), id);
        id
    }

    fn head(&mut self, id: PrefetchId, status: i32) {
        let head = ResponseHead {
            status,
            headers: vec![],
            final_url: URL.into(),
            redirected: false,
        };
        assert_eq!(
            self.sut.on_head(id, head.clone()),
            self.model.on_head(id, head)
        );
        self.check_stats();
    }

    fn chunk(&mut self, id: PrefetchId, len: usize) {
        let bytes = vec![7; len];
        assert_eq!(
            self.sut.on_chunk(id, bytes.clone()),
            self.model.on_chunk(id, bytes)
        );
        self.check_stats();
    }

    fn complete(&mut self, id: PrefetchId) {
        assert_eq!(self.sut.on_complete(id), self.model.on_complete(id));
        self.check_stats();
    }

    fn claim(&mut self, sid: StreamId) {
        assert_eq!(
            self.sut.claim("GET", URL, "omit", &[], None, sid),
            self.model.claim("GET", URL, "omit", &[], None, sid),
        );
        self.check_stats();
    }

    fn check_stats(&self) {
        assert_eq!(self.sut.stats(), self.model.stats());
    }
}

#[test]
fn only_first_head_is_delivered_or_replayed() {
    let clock = FakeClock::new(0);
    for attached in [true, false] {
        for duplicate in [200, 204, 404] {
            let mut run = Run::new(&clock);
            let id = run.start();
            if attached {
                run.claim(StreamId(1));
            }
            run.head(id, 200);
            run.head(id, duplicate);
            run.chunk(id, 2);
            run.complete(id);
            if !attached {
                run.claim(StreamId(1));
            }
        }
    }
}

#[test]
fn early_chunks_are_neither_streamed_nor_buffered() {
    let clock = FakeClock::new(0);
    for attached in [true, false] {
        let mut run = Run::new(&clock);
        let id = run.start();
        if attached {
            run.claim(StreamId(1));
        }
        run.chunk(id, 1);
        run.chunk(id, MAX_PREFETCH_BUFFER_BYTES + 1);
        run.head(id, 200);
        run.chunk(id, 2);
        if !attached {
            run.claim(StreamId(1));
        }
        run.complete(id);
    }
}

#[test]
fn unclaimed_buffer_limit_is_inclusive_across_chunks() {
    let clock = FakeClock::new(0);
    for prefix in [0, 1, MAX_PREFETCH_BUFFER_BYTES / 2] {
        for extra in [0, 1] {
            let mut run = Run::new(&clock);
            let id = run.start();
            run.head(id, 200);
            run.chunk(id, prefix);
            run.chunk(id, MAX_PREFETCH_BUFFER_BYTES - prefix + extra);
            run.complete(id);
            run.claim(StreamId(1));
        }
    }
}

#[test]
fn successful_reuse_detaches_the_previous_request() {
    let clock = FakeClock::new(0);
    for completed in [true, false] {
        let mut run = Run::new(&clock);
        let sid = StreamId(42);
        let old = run.start();
        run.claim(sid);
        run.claim(sid); // A miss leaves the first attachment live.
        run.head(old, 200);
        let new = run.start();
        run.head(new, 204);
        if completed {
            run.complete(new);
        }
        run.claim(sid);
        run.chunk(old, 1);
        run.complete(old);
        run.chunk(new, 2);
        assert_eq!(run.sut.cancel_stream(sid), run.model.cancel_stream(sid));
        run.check_stats();
    }
}

#[test]
fn invalidate_reports_transports_and_attached_streams() {
    let clock = FakeClock::new(0);
    let mut run = Run::new(&clock);
    let first = run.start();
    run.claim(StreamId(9));
    run.head(first, 200);
    let second = run.start();
    run.claim(StreamId(3));
    let pending = run.start();
    let completed = run.start();
    run.head(completed, 200);
    run.complete(completed);
    for _ in 0..2 {
        assert_eq!(run.sut.invalidate_all(), run.model.invalidate_all());
        run.check_stats();
        for sid in [StreamId(9), StreamId(3)] {
            assert_eq!(run.sut.cancel_stream(sid), run.model.cancel_stream(sid));
        }
        for id in [first, second, pending, completed] {
            run.head(id, 200);
            run.chunk(id, 1);
            run.complete(id);
        }
        run.claim(StreamId(3));
    }
}
