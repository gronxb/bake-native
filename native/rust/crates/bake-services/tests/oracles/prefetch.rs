//! Reference state-machine oracle for [`PrefetchStore`].
//!
//! For every stream, only the first head and subsequent nonempty chunks can
//! reach JS, whether replayed or delivered live. For every unclaimed response,
//! the buffer limit is inclusive. A successful claim replaces any previous
//! attachment for that stream, so late callbacks from it must be silent.
//! For every invalidation, the host must abort each in-flight request and
//! terminate each attached stream exactly once. Only unclaimed entries add
//! to the discard count. The model tracks these obligations in start order.

mod boundaries;

use bake_services::{
    ClaimResult, Clock, FakeClock, InvalidateResult, MAX_PREFETCH_BUFFER_BYTES, PrefetchEvent,
    PrefetchId, PrefetchRequestMeta, PrefetchStats, PrefetchStore, ResponseHead, StreamId,
    clamp_ttl_ms, headers_match,
};

use super::Rng;

#[derive(Clone)]
enum RefState {
    InFlight {
        head: Option<ResponseHead>,
        chunks: Vec<Vec<u8>>,
        attached: Option<StreamId>,
    },
    Completed {
        head: ResponseHead,
        chunks: Vec<Vec<u8>>,
        completed_at_ms: u64,
    },
    Gone,
}

#[derive(Clone)]
struct RefEntry {
    id: PrefetchId,
    method: String,
    canonical_url: String,
    credentials: String,
    declared_headers: Vec<(String, String)>,
    host_injected_headers: Vec<(String, String)>,
    refreshed_headers: Vec<(String, String)>,
    body: Option<String>,
    ttl_ms: u64,
    state: RefState,
}

struct RefPrefetchStore<'a> {
    clock: &'a FakeClock,
    next_id: u64,
    entries: Vec<RefEntry>,
    started: u32,
    claimed: u32,
    expired: u32,
    discarded: u32,
    generation: u64,
}

impl<'a> RefPrefetchStore<'a> {
    fn new(clock: &'a FakeClock) -> Self {
        Self {
            clock,
            next_id: 1,
            entries: Vec::new(),
            started: 0,
            claimed: 0,
            expired: 0,
            discarded: 0,
            generation: 0,
        }
    }

    fn norm_creds(c: &str) -> String {
        match c {
            "include" => "include".to_owned(),
            "omit" => "omit".to_owned(),
            _ => "same-origin".to_owned(),
        }
    }

    fn start(&mut self, meta: PrefetchRequestMeta) -> PrefetchId {
        let id = PrefetchId(self.next_id);
        self.next_id += 1;
        self.entries.push(RefEntry {
            id,
            method: meta.method.trim().to_ascii_uppercase(),
            canonical_url: meta.canonical_url,
            credentials: Self::norm_creds(&meta.credentials),
            declared_headers: meta.declared_headers,
            host_injected_headers: meta.host_injected_headers,
            refreshed_headers: meta.refreshed_headers,
            body: meta.body.filter(|b| !b.is_empty()),
            ttl_ms: clamp_ttl_ms(meta.ttl_ms),
            state: RefState::InFlight {
                head: None,
                chunks: Vec::new(),
                attached: None,
            },
        });
        self.started += 1;
        id
    }

    fn set_refreshed(&mut self, id: PrefetchId, refreshed: Vec<(String, String)>) -> bool {
        if let Some(e) = self.entries.iter_mut().find(|e| e.id == id)
            && !matches!(e.state, RefState::Gone)
        {
            e.refreshed_headers = refreshed;
            return true;
        }
        false
    }

    fn on_head(&mut self, id: PrefetchId, head: ResponseHead) -> Option<(StreamId, PrefetchEvent)> {
        let e = self.entries.iter_mut().find(|e| e.id == id)?;
        match &mut e.state {
            RefState::InFlight { head: Some(_), .. } => None,
            RefState::InFlight {
                head: slot,
                attached: Some(sid),
                ..
            } => {
                *slot = Some(head.clone());
                Some((*sid, PrefetchEvent::Head(head)))
            }
            RefState::InFlight {
                head: slot,
                attached: None,
                ..
            } => {
                if !(200..300).contains(&head.status) {
                    e.state = RefState::Gone;
                    self.discarded += 1;
                } else {
                    *slot = Some(head);
                }
                None
            }
            _ => None,
        }
    }

    fn on_chunk(&mut self, id: PrefetchId, chunk: Vec<u8>) -> Option<(StreamId, PrefetchEvent)> {
        if chunk.is_empty() {
            return None;
        }
        let e = self.entries.iter_mut().find(|e| e.id == id)?;
        match &mut e.state {
            RefState::InFlight { head: None, .. } => None,
            RefState::InFlight {
                attached: Some(sid),
                ..
            } => Some((*sid, PrefetchEvent::Chunk(chunk))),
            RefState::InFlight {
                chunks,
                attached: None,
                ..
            } => {
                chunks.push(chunk);
                if chunks.iter().map(Vec::len).sum::<usize>() > MAX_PREFETCH_BUFFER_BYTES {
                    e.state = RefState::Gone;
                    self.discarded += 1;
                }
                None
            }
            _ => None,
        }
    }

    fn on_complete(&mut self, id: PrefetchId) -> Option<(StreamId, PrefetchEvent)> {
        let e = self.entries.iter_mut().find(|e| e.id == id)?;
        let prev = std::mem::replace(&mut e.state, RefState::Gone);
        match prev {
            RefState::InFlight {
                attached: Some(sid),
                ..
            } => Some((sid, PrefetchEvent::End)),
            RefState::InFlight {
                head: Some(h),
                chunks,
                attached: None,
                ..
            } if (200..300).contains(&h.status) => {
                e.state = RefState::Completed {
                    head: h,
                    chunks,
                    completed_at_ms: self.clock.now_ms(),
                };
                None
            }
            RefState::InFlight { attached: None, .. } => {
                self.discarded += 1;
                None
            }
            other => {
                e.state = other;
                None
            }
        }
    }

    fn on_error(&mut self, id: PrefetchId, msg: String) -> Option<(StreamId, PrefetchEvent)> {
        let e = self.entries.iter_mut().find(|e| e.id == id)?;
        let prev = std::mem::replace(&mut e.state, RefState::Gone);
        match prev {
            RefState::InFlight {
                attached: Some(sid),
                ..
            } => Some((sid, PrefetchEvent::Error(msg))),
            RefState::InFlight { attached: None, .. } => {
                self.discarded += 1;
                None
            }
            other => {
                e.state = other;
                None
            }
        }
    }

    fn purge_expired(&mut self) -> usize {
        let now = self.clock.now_ms();
        let mut count = 0;
        for e in &mut self.entries {
            if let RefState::Completed {
                completed_at_ms, ..
            } = e.state
                && now.saturating_sub(completed_at_ms) > e.ttl_ms
            {
                e.state = RefState::Gone;
                count += 1;
                self.expired += 1;
            }
        }
        count
    }

    fn claim(
        &mut self,
        method: &str,
        url: &str,
        creds: &str,
        headers: &[(String, String)],
        body: Option<&str>,
        stream_id: StreamId,
    ) -> ClaimResult {
        self.purge_expired();
        let method_upper = method.trim().to_ascii_uppercase();
        if !matches!(method_upper.as_str(), "GET" | "HEAD" | "POST") {
            return ClaimResult::Miss;
        }
        let norm_creds = Self::norm_creds(creds);
        let norm_body = body.filter(|b| !b.is_empty());

        let pos = self.entries.iter().position(|e| {
            let unclaimed = matches!(
                e.state,
                RefState::InFlight { attached: None, .. } | RefState::Completed { .. }
            );
            unclaimed
                && e.method == method_upper
                && e.canonical_url == url
                && e.credentials == norm_creds
                && e.body.as_deref() == norm_body
                && headers_match(
                    &e.declared_headers,
                    &e.host_injected_headers,
                    &e.refreshed_headers,
                    headers,
                )
        });
        let Some(idx) = pos else {
            return ClaimResult::Miss;
        };
        for other in &mut self.entries {
            if matches!(other.state, RefState::InFlight { attached: Some(s), .. } if s == stream_id)
            {
                other.state = RefState::Gone;
            }
        }
        let e = &mut self.entries[idx];
        match &mut e.state {
            RefState::Completed { head, chunks, .. } => {
                let mut events = vec![PrefetchEvent::Head(head.clone())];
                for c in std::mem::take(chunks) {
                    if !c.is_empty() {
                        events.push(PrefetchEvent::Chunk(c));
                    }
                }
                events.push(PrefetchEvent::End);
                e.state = RefState::Gone;
                self.claimed += 1;
                ClaimResult::HitCompleted { events }
            }
            RefState::InFlight {
                head,
                chunks,
                attached,
            } => {
                *attached = Some(stream_id);
                let mut buffered_events = Vec::new();
                if let Some(h) = head.clone() {
                    buffered_events.push(PrefetchEvent::Head(h));
                }
                for c in std::mem::take(chunks) {
                    if !c.is_empty() {
                        buffered_events.push(PrefetchEvent::Chunk(c));
                    }
                }
                self.claimed += 1;
                ClaimResult::HitInFlight {
                    prefetch_id: e.id,
                    buffered_events,
                }
            }
            RefState::Gone => ClaimResult::Miss,
        }
    }

    fn cancel_stream(&mut self, stream_id: StreamId) -> Option<PrefetchId> {
        for e in &mut self.entries {
            if matches!(e.state, RefState::InFlight { attached: Some(s), .. } if s == stream_id) {
                e.state = RefState::Gone;
                return Some(e.id);
            }
        }
        None
    }

    fn invalidate_all(&mut self) -> InvalidateResult {
        self.generation += 1;
        self.discarded += self.stats().active_unclaimed as u32;
        let mut result = InvalidateResult::default();
        for e in &mut self.entries {
            if let RefState::InFlight { attached, .. } = e.state {
                result.aborted_prefetches.push(e.id);
                if let Some(sid) = attached {
                    result
                        .stream_errors
                        .push((sid, PrefetchEvent::Error("invalidated".into())));
                }
            }
            e.state = RefState::Gone;
        }
        result.stream_errors.sort_unstable_by_key(|(sid, _)| sid.0);
        result
    }

    fn stats(&self) -> PrefetchStats {
        let active_unclaimed = self
            .entries
            .iter()
            .filter(|e| {
                matches!(
                    e.state,
                    RefState::InFlight { attached: None, .. } | RefState::Completed { .. }
                )
            })
            .count();
        PrefetchStats {
            started: self.started,
            claimed: self.claimed,
            expired: self.expired,
            discarded: self.discarded,
            active_unclaimed,
            generation: self.generation,
        }
    }
}

#[test]
fn prefetch_store_matches_reference_model() {
    let clock = FakeClock::new(1_000);
    let mut sut = PrefetchStore::new(&clock);
    let mut model = RefPrefetchStore::new(&clock);
    let mut rng = Rng::new(0xBA4E_7E57_0002);
    let mut known_ids: Vec<PrefetchId> = Vec::new();
    let mut next_stream_id: u32 = 1;

    let urls = [
        "https://api.example.com/feed",
        "https://api.example.com/profile",
        "https://api.example.com/items?p=1",
    ];
    let methods = ["GET", "POST", "HEAD"];
    let creds = ["same-origin", "include", "omit"];
    let ttls = [0u64, 500, 1_000, 5_000, 15_000, 90_000];

    for step in 0..1_500 {
        match rng.range(100) {
            0..=19 => {
                let meta = PrefetchRequestMeta {
                    method: methods[rng.range(methods.len())].to_owned(),
                    canonical_url: urls[rng.range(urls.len())].to_owned(),
                    credentials: creds[rng.range(creds.len())].to_owned(),
                    declared_headers: vec![
                        ("Authorization".to_owned(), "Bearer old".to_owned()),
                        ("User-Agent".to_owned(), "ignore".to_owned()),
                    ],
                    host_injected_headers: if rng.range(2) == 0 {
                        vec![("X-Host".to_owned(), "v1".to_owned())]
                    } else {
                        vec![]
                    },
                    refreshed_headers: if rng.range(3) == 0 {
                        vec![("Authorization".to_owned(), "Bearer new".to_owned())]
                    } else {
                        vec![]
                    },
                    body: if rng.range(3) == 0 {
                        Some("{}".to_owned())
                    } else {
                        None
                    },
                    ttl_ms: ttls[rng.range(ttls.len())],
                };
                let id_s = sut.start(meta.clone());
                let id_m = model.start(meta);
                assert_eq!(id_s, id_m, "step={step}");
                known_ids.push(id_s);
            }
            20..=33 if !known_ids.is_empty() => {
                let id = known_ids[rng.range(known_ids.len())];
                let head = ResponseHead {
                    status: [200, 204, 404, 500][rng.range(4)],
                    headers: vec![("content-type".to_owned(), "application/json".to_owned())],
                    final_url: urls[rng.range(urls.len())].to_owned(),
                    redirected: rng.range(4) == 0,
                };
                assert_eq!(
                    sut.on_head(id, head.clone()),
                    model.on_head(id, head),
                    "step={step}"
                );
            }
            34..=51 if !known_ids.is_empty() => {
                let id = known_ids[rng.range(known_ids.len())];
                let chunk = match rng.range(12) {
                    0 => vec![],
                    1 => vec![7u8; MAX_PREFETCH_BUFFER_BYTES / 2 + 1024],
                    _ => vec![(step & 0xff) as u8; 1 + rng.range(64)],
                };
                assert_eq!(
                    sut.on_chunk(id, chunk.clone()),
                    model.on_chunk(id, chunk),
                    "step={step}"
                );
            }
            52..=61 if !known_ids.is_empty() => {
                let id = known_ids[rng.range(known_ids.len())];
                assert_eq!(sut.on_complete(id), model.on_complete(id), "step={step}");
            }
            62..=67 if !known_ids.is_empty() => {
                let id = known_ids[rng.range(known_ids.len())];
                let msg = format!("err_{step}");
                assert_eq!(
                    sut.on_error(id, msg.clone()),
                    model.on_error(id, msg),
                    "step={step}"
                );
            }
            68..=70 if !known_ids.is_empty() => {
                let id = known_ids[rng.range(known_ids.len())];
                let refreshed = vec![("Authorization".to_owned(), "Bearer new".to_owned())];
                assert_eq!(
                    sut.set_refreshed_headers(id, refreshed.clone()),
                    model.set_refreshed(id, refreshed),
                    "step={step}"
                );
            }
            71..=85 => {
                let url = urls[rng.range(urls.len())];
                let method = methods[rng.range(methods.len())];
                let cred = creds[rng.range(creds.len())];
                let body = if rng.range(3) == 0 { Some("{}") } else { None };
                let mut hdrs = match rng.range(3) {
                    0 => vec![("authorization".to_owned(), "Bearer old".to_owned())],
                    1 => vec![("authorization".to_owned(), "Bearer new".to_owned())],
                    _ => vec![("authorization".to_owned(), "Bearer wrong".to_owned())],
                };
                match rng.range(3) {
                    0 => hdrs.push(("x-host".to_owned(), "v1".to_owned())),
                    1 => hdrs.push(("x-host".to_owned(), "mismatch".to_owned())),
                    _ => {}
                }
                let sid = StreamId(next_stream_id);
                next_stream_id += 1;
                assert_eq!(
                    sut.claim(method, url, cred, &hdrs, body, sid),
                    model.claim(method, url, cred, &hdrs, body, sid),
                    "step={step}"
                );
            }
            86..=90 => {
                let sid = StreamId(1 + rng.range(next_stream_id.max(2) as usize) as u32);
                assert_eq!(
                    sut.cancel_stream(sid),
                    model.cancel_stream(sid),
                    "step={step}"
                );
            }
            91..=95 => {
                clock.advance_ms([0u64, 500, 1_500, 10_000, 65_000][rng.range(5)]);
            }
            96..=97 => {
                assert_eq!(sut.purge_expired(), model.purge_expired(), "step={step}");
            }
            _ => {
                assert_eq!(sut.invalidate_all(), model.invalidate_all(), "step={step}");
            }
        }
        assert_eq!(sut.stats(), model.stats(), "step={step}");
    }
}
