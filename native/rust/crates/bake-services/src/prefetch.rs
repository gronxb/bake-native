//! Pure, clock-injected Frame-0 HTTP prefetch state machine.
//!
//! Hosts drive this state machine from their transport callbacks (`on_head`, `on_chunk`,
//! `on_complete`, `on_error`) and call [`PrefetchStore::claim`] when JS opens a stream or
//! executes `fetch`. No threads, locks, or sockets live here.

use std::collections::HashMap;

use crate::clock::Clock;
use crate::prefetch_types::{headers_match_normalized, normalize_credentials};

pub use crate::prefetch_types::{
    ClaimResult, DEFAULT_TTL_MS, InvalidateResult, MAX_PREFETCH_BUFFER_BYTES, MAX_TTL_MS,
    MIN_TTL_MS, PrefetchEvent, PrefetchId, PrefetchRequestMeta, PrefetchStats, ResponseHead,
    StreamId, clamp_ttl_ms, headers_match, normalize_headers,
};

enum EntryState {
    InFlight {
        head: Option<ResponseHead>,
        chunks: Vec<Vec<u8>>,
        buffered_bytes: usize,
        attached_stream: Option<StreamId>,
    },
    Completed {
        head: ResponseHead,
        chunks: Vec<Vec<u8>>,
        completed_at_ms: u64,
    },
    Discarded,
}

struct PrefetchEntry {
    method: String,
    canonical_url: String,
    credentials: &'static str,
    declared_headers: Vec<(String, String)>,
    host_injected_headers: Vec<(String, String)>,
    refreshed_headers: Vec<(String, String)>,
    body: Option<String>,
    ttl_ms: u64,
    state: EntryState,
}

/// Pure prefetch buffering, matching, streaming-attachment, and expiration state machine.
pub struct PrefetchStore<C: Clock> {
    clock: C,
    next_id: u64,
    entries: HashMap<PrefetchId, PrefetchEntry>,
    unclaimed_order: Vec<PrefetchId>,
    stream_to_prefetch: HashMap<StreamId, PrefetchId>,
    started: u32,
    claimed: u32,
    expired: u32,
    discarded: u32,
    generation: u64,
}

impl<C: Clock> PrefetchStore<C> {
    /// Creates an empty prefetch store driven by `clock`.
    pub fn new(clock: C) -> Self {
        Self {
            clock,
            next_id: 1,
            entries: HashMap::new(),
            unclaimed_order: Vec::new(),
            stream_to_prefetch: HashMap::new(),
            started: 0,
            claimed: 0,
            expired: 0,
            discarded: 0,
            generation: 0,
        }
    }

    /// Returns a reference to the injected clock.
    pub fn clock(&self) -> &C {
        &self.clock
    }

    /// Registers a new in-flight prefetch and returns its unique [`PrefetchId`].
    pub fn start(&mut self, meta: PrefetchRequestMeta) -> PrefetchId {
        let id = PrefetchId(self.next_id);
        self.next_id = self.next_id.wrapping_add(1).max(1);

        let entry = PrefetchEntry {
            method: meta.method.trim().to_ascii_uppercase(),
            canonical_url: meta.canonical_url,
            credentials: normalize_credentials(&meta.credentials),
            declared_headers: normalize_headers(&meta.declared_headers),
            host_injected_headers: normalize_headers(&meta.host_injected_headers),
            refreshed_headers: normalize_headers(&meta.refreshed_headers),
            body: meta.body.filter(|b| !b.is_empty()),
            ttl_ms: clamp_ttl_ms(meta.ttl_ms),
            state: EntryState::InFlight {
                head: None,
                chunks: Vec::new(),
                buffered_bytes: 0,
                attached_stream: None,
            },
        };

        self.entries.insert(id, entry);
        self.unclaimed_order.push(id);
        self.started = self.started.saturating_add(1);
        id
    }

    /// Records headers updated by a cold-start token refresh for an existing prefetch entry.
    /// Returns `true` if the entry is still present and not discarded.
    pub fn set_refreshed_headers(
        &mut self,
        id: PrefetchId,
        refreshed_headers: Vec<(String, String)>,
    ) -> bool {
        let Some(entry) = self.entries.get_mut(&id) else {
            return false;
        };
        if matches!(entry.state, EntryState::Discarded) {
            return false;
        }
        entry.refreshed_headers = normalize_headers(&refreshed_headers);
        true
    }

    /// Delivers only the first HTTP response head for an in-flight prefetch.
    ///
    /// If a stream is already attached, returns `Some((stream_id, PrefetchEvent::Head(head)))`.
    /// Unclaimed non-2xx responses are discarded fail-closed.
    pub fn on_head(
        &mut self,
        id: PrefetchId,
        head: ResponseHead,
    ) -> Option<(StreamId, PrefetchEvent)> {
        let EntryState::InFlight {
            head: slot @ None,
            attached_stream,
            ..
        } = &mut self.entries.get_mut(&id)?.state
        else {
            return None;
        };
        if let Some(sid) = *attached_stream {
            *slot = Some(head.clone());
            return Some((sid, PrefetchEvent::Head(head)));
        }
        if (200..300).contains(&head.status) {
            *slot = Some(head);
        } else {
            self.discard_one(id);
        }
        None
    }

    /// Delivers a response body chunk for an in-flight prefetch.
    ///
    /// Empty and pre-head chunks are ignored. Attached streams forward chunks without applying the
    /// unclaimed buffer cap. Unclaimed entries that exceed [`MAX_PREFETCH_BUFFER_BYTES`] are
    /// discarded fail-closed.
    pub fn on_chunk(
        &mut self,
        id: PrefetchId,
        chunk: Vec<u8>,
    ) -> Option<(StreamId, PrefetchEvent)> {
        if chunk.is_empty() {
            return None;
        }

        let EntryState::InFlight {
            head: Some(_),
            chunks,
            buffered_bytes,
            attached_stream,
        } = &mut self.entries.get_mut(&id)?.state
        else {
            return None;
        };
        if let Some(sid) = *attached_stream {
            return Some((sid, PrefetchEvent::Chunk(chunk)));
        }
        if buffered_bytes.saturating_add(chunk.len()) > MAX_PREFETCH_BUFFER_BYTES {
            self.discard_one(id);
        } else {
            *buffered_bytes += chunk.len();
            chunks.push(chunk);
        }
        None
    }

    /// Marks an in-flight prefetch as successfully completed.
    ///
    /// Attached streams receive `PrefetchEvent::End` and are detached. Unclaimed entries with a
    /// buffered 2xx head transition to `Completed`; otherwise they are discarded.
    pub fn on_complete(&mut self, id: PrefetchId) -> Option<(StreamId, PrefetchEvent)> {
        let entry = self.entries.get_mut(&id)?;
        let prev = std::mem::replace(&mut entry.state, EntryState::Discarded);
        match prev {
            EntryState::InFlight {
                attached_stream: Some(sid),
                ..
            } => {
                self.entries.remove(&id);
                self.stream_to_prefetch.remove(&sid);
                Some((sid, PrefetchEvent::End))
            }
            EntryState::InFlight {
                head: Some(h),
                chunks,
                attached_stream: None,
                ..
            } if (200..300).contains(&h.status) => {
                entry.state = EntryState::Completed {
                    head: h,
                    chunks,
                    completed_at_ms: self.clock.now_ms(),
                };
                None
            }
            EntryState::InFlight {
                attached_stream: None,
                ..
            } => {
                self.entries.remove(&id);
                self.remove_unclaimed(id);
                self.discarded = self.discarded.saturating_add(1);
                None
            }
            other => {
                entry.state = other;
                None
            }
        }
    }

    /// Marks an in-flight prefetch as failed with `msg`.
    ///
    /// Attached streams receive `PrefetchEvent::Error(msg)` and are detached. Unclaimed entries
    /// are discarded fail-closed.
    pub fn on_error(&mut self, id: PrefetchId, msg: String) -> Option<(StreamId, PrefetchEvent)> {
        let entry = self.entries.get_mut(&id)?;
        let prev = std::mem::replace(&mut entry.state, EntryState::Discarded);
        match prev {
            EntryState::InFlight {
                attached_stream: Some(sid),
                ..
            } => {
                self.entries.remove(&id);
                self.stream_to_prefetch.remove(&sid);
                Some((sid, PrefetchEvent::Error(msg)))
            }
            EntryState::InFlight {
                attached_stream: None,
                ..
            } => {
                self.entries.remove(&id);
                self.remove_unclaimed(id);
                self.discarded = self.discarded.saturating_add(1);
                None
            }
            other => {
                entry.state = other;
                None
            }
        }
    }

    /// Attempts to claim the earliest matching unclaimed prefetch for `stream_id`.
    ///
    /// Purges expired completed entries first so expired responses never shadow newer live
    /// entries. Each prefetch can be claimed at most once.
    pub fn claim(
        &mut self,
        method: &str,
        canonical_url: &str,
        credentials: &str,
        headers: &[(String, String)],
        body: Option<&str>,
        stream_id: StreamId,
    ) -> ClaimResult {
        self.purge_expired();

        let method_upper = method.trim().to_ascii_uppercase();
        if !matches!(method_upper.as_str(), "GET" | "HEAD" | "POST") {
            return ClaimResult::Miss;
        }
        let norm_creds = normalize_credentials(credentials);
        let norm_body = body.filter(|b| !b.is_empty());

        let found_pos = self.unclaimed_order.iter().position(|id| {
            self.entries.get(id).is_some_and(|e| {
                !matches!(e.state, EntryState::Discarded)
                    && e.method == method_upper
                    && e.canonical_url == canonical_url
                    && e.credentials == norm_creds
                    && e.body.as_deref() == norm_body
                    && headers_match_normalized(
                        &e.declared_headers,
                        &e.host_injected_headers,
                        &e.refreshed_headers,
                        headers,
                    )
            })
        });

        let Some(pos) = found_pos else {
            return ClaimResult::Miss;
        };
        let id = self.unclaimed_order.remove(pos);

        if let Some(prev_id) = self.stream_to_prefetch.remove(&stream_id) {
            self.entries.remove(&prev_id);
        }

        let Some(entry) = self.entries.get_mut(&id) else {
            return ClaimResult::Miss;
        };

        match &mut entry.state {
            EntryState::Completed { head, chunks, .. } => {
                let mut events = Vec::with_capacity(chunks.len() + 2);
                events.push(PrefetchEvent::Head(head.clone()));
                for chunk in std::mem::take(chunks) {
                    if !chunk.is_empty() {
                        events.push(PrefetchEvent::Chunk(chunk));
                    }
                }
                events.push(PrefetchEvent::End);
                self.entries.remove(&id);
                self.claimed = self.claimed.saturating_add(1);
                ClaimResult::HitCompleted { events }
            }
            EntryState::InFlight {
                head,
                chunks,
                buffered_bytes,
                attached_stream,
            } => {
                *attached_stream = Some(stream_id);
                let mut buffered_events =
                    Vec::with_capacity(chunks.len() + usize::from(head.is_some()));
                if let Some(h) = head.clone() {
                    buffered_events.push(PrefetchEvent::Head(h));
                }
                for chunk in std::mem::take(chunks) {
                    if !chunk.is_empty() {
                        buffered_events.push(PrefetchEvent::Chunk(chunk));
                    }
                }
                *buffered_bytes = 0;
                self.stream_to_prefetch.insert(stream_id, id);
                self.claimed = self.claimed.saturating_add(1);
                ClaimResult::HitInFlight {
                    prefetch_id: id,
                    buffered_events,
                }
            }
            EntryState::Discarded => ClaimResult::Miss,
        }
    }

    /// Cancels an attached stream, returning the underlying [`PrefetchId`] so the host can abort
    /// its active HTTP transport request.
    pub fn cancel_stream(&mut self, stream_id: StreamId) -> Option<PrefetchId> {
        let id = self.stream_to_prefetch.remove(&stream_id)?;
        self.entries.remove(&id);
        Some(id)
    }

    /// Removes all unclaimed completed entries whose TTL has elapsed, returning how many expired.
    pub fn purge_expired(&mut self) -> usize {
        let now_ms = self.clock.now_ms();
        let mut expired_count = 0usize;
        let mut idx = 0;
        while idx < self.unclaimed_order.len() {
            let id = self.unclaimed_order[idx];
            let is_expired = self.entries.get(&id).is_some_and(|e| match e.state {
                EntryState::Completed {
                    completed_at_ms, ..
                } => now_ms.saturating_sub(completed_at_ms) > e.ttl_ms,
                _ => false,
            });
            if is_expired {
                self.unclaimed_order.remove(idx);
                self.entries.remove(&id);
                expired_count += 1;
                self.expired = self.expired.saturating_add(1);
            } else {
                idx += 1;
            }
        }
        expired_count
    }

    /// Drop speculative responses without interrupting streams already claimed by JS.
    /// Only unfinished requests need transport cancellation. Keep the current generation.
    #[must_use = "abort the returned transports"]
    pub fn discard_unclaimed(&mut self) -> Vec<u64> {
        let mut cancel = Vec::new();
        for id in self.unclaimed_order.drain(..) {
            if let Some(entry) = self.entries.remove(&id) {
                self.discarded = self.discarded.saturating_add(1);
                if matches!(entry.state, EntryState::InFlight { .. }) {
                    cancel.push(id.0);
                }
            }
        }
        cancel
    }

    /// Invalidates all unclaimed and in-flight entries and increments the store generation.
    ///
    /// Active unclaimed entries are counted as discarded; cumulative telemetry counters remain
    /// monotonic across invalidations.
    /// The host must abort the returned requests and forward each terminal stream error.
    pub fn invalidate_all(&mut self) -> InvalidateResult {
        self.generation = self.generation.saturating_add(1);
        let unclaimed_dropped = self.unclaimed_order.len();
        self.discarded = self
            .discarded
            .saturating_add(u32::try_from(unclaimed_dropped).unwrap_or(u32::MAX));
        self.unclaimed_order.clear();
        let mut aborted_prefetches: Vec<_> = self
            .entries
            .drain()
            .filter_map(|(id, entry)| {
                matches!(entry.state, EntryState::InFlight { .. }).then_some(id)
            })
            .collect();
        let mut stream_errors: Vec<_> = self
            .stream_to_prefetch
            .drain()
            .map(|(sid, _)| (sid, PrefetchEvent::Error("invalidated".to_owned())))
            .collect();
        aborted_prefetches.sort_unstable_by_key(|id| id.0);
        stream_errors.sort_unstable_by_key(|(sid, _)| sid.0);
        InvalidateResult {
            aborted_prefetches,
            stream_errors,
        }
    }

    /// Returns a snapshot of store counters, active unclaimed count, and generation.
    pub fn stats(&self) -> PrefetchStats {
        PrefetchStats {
            started: self.started,
            claimed: self.claimed,
            expired: self.expired,
            discarded: self.discarded,
            active_unclaimed: self.unclaimed_order.len(),
            generation: self.generation,
        }
    }

    fn remove_unclaimed(&mut self, id: PrefetchId) {
        if let Some(pos) = self.unclaimed_order.iter().position(|&x| x == id) {
            self.unclaimed_order.remove(pos);
        }
    }

    fn discard_one(&mut self, id: PrefetchId) {
        self.entries.remove(&id);
        self.remove_unclaimed(id);
        self.discarded = self.discarded.saturating_add(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::clock::FakeClock;

    fn sample_meta(url: &str, ttl_ms: u64) -> PrefetchRequestMeta {
        PrefetchRequestMeta {
            method: "GET".to_owned(),
            canonical_url: url.to_owned(),
            credentials: "same-origin".to_owned(),
            declared_headers: vec![("Accept".to_owned(), "application/json".to_owned())],
            host_injected_headers: vec![("Authorization".to_owned(), "Bearer host".to_owned())],
            refreshed_headers: Vec::new(),
            body: None,
            ttl_ms,
        }
    }

    fn head_200(url: &str) -> ResponseHead {
        ResponseHead {
            status: 200,
            headers: vec![("content-type".to_owned(), "application/json".to_owned())],
            final_url: url.to_owned(),
            redirected: false,
        }
    }

    #[test]
    fn invalidation_reports_live_work_once_and_discards_only_unclaimed_entries() {
        let clock = FakeClock::new(0);
        let mut store = PrefetchStore::new(&clock);
        let meta = sample_meta("https://api.example.com/a", DEFAULT_TTL_MS);
        let attached = store.start(meta.clone());
        let pending = store.start(meta.clone());
        let completed = store.start(meta.clone());
        let sid = StreamId(7);
        store.claim(
            "GET",
            &meta.canonical_url,
            "same-origin",
            &meta.declared_headers,
            None,
            sid,
        );
        store.on_head(completed, head_200(&meta.canonical_url));
        store.on_complete(completed);

        assert_eq!(
            store.invalidate_all(),
            InvalidateResult {
                aborted_prefetches: vec![attached, pending],
                stream_errors: vec![(sid, PrefetchEvent::Error("invalidated".into()))],
            }
        );
        assert_eq!(store.stats().generation, 1);
        assert_eq!(store.stats().active_unclaimed, 0);
        assert_eq!(store.stats().discarded, 2);
        assert_eq!(store.cancel_stream(sid), None);
        assert_eq!(store.on_complete(attached), None);
        assert_eq!(store.invalidate_all(), InvalidateResult::default());
        assert_eq!(store.stats().generation, 2);
        assert_eq!(store.stats().discarded, 2);
    }

    #[test]
    fn ttl_clamping_and_expiration() {
        let clock = FakeClock::new(10_000);
        let mut store = PrefetchStore::new(&clock);
        let id = store.start(sample_meta("https://api.example.com/a", 250));
        assert_eq!(
            store.on_head(id, head_200("https://api.example.com/a")),
            None
        );
        assert_eq!(store.on_complete(id), None);

        clock.advance_ms(1_000);
        assert_eq!(store.purge_expired(), 0);
        clock.advance_ms(1);
        assert_eq!(
            store.claim(
                "GET",
                "https://api.example.com/a",
                "same-origin",
                &[("accept".to_owned(), "application/json".to_owned())],
                None,
                StreamId(1),
            ),
            ClaimResult::Miss
        );
        assert_eq!(store.stats().expired, 1);
    }

    #[test]
    fn buffer_overflow_discards_unclaimed_but_allows_attached_streaming() {
        let clock = FakeClock::new(0);
        let mut store = PrefetchStore::new(&clock);

        let id1 = store.start(sample_meta("https://api.example.com/big", DEFAULT_TTL_MS));
        assert_eq!(
            store.on_head(id1, head_200("https://api.example.com/big")),
            None
        );
        assert_eq!(
            store.on_chunk(id1, vec![1u8; MAX_PREFETCH_BUFFER_BYTES + 1]),
            None
        );
        assert_eq!(store.stats().discarded, 1);
        assert_eq!(store.stats().active_unclaimed, 0);

        let id2 = store.start(sample_meta(
            "https://api.example.com/stream",
            DEFAULT_TTL_MS,
        ));
        let claim = store.claim(
            "GET",
            "https://api.example.com/stream",
            "same-origin",
            &[("accept".to_owned(), "application/json".to_owned())],
            None,
            StreamId(7),
        );
        assert_eq!(
            claim,
            ClaimResult::HitInFlight {
                prefetch_id: id2,
                buffered_events: vec![],
            }
        );
        let head = head_200("https://api.example.com/stream");
        assert_eq!(
            store.on_head(id2, head.clone()),
            Some((StreamId(7), PrefetchEvent::Head(head)))
        );
        let big = vec![9u8; MAX_PREFETCH_BUFFER_BYTES + 1024];
        let streamed = store.on_chunk(id2, big.clone());
        assert_eq!(streamed, Some((StreamId(7), PrefetchEvent::Chunk(big))));
        assert_eq!(
            store.on_complete(id2),
            Some((StreamId(7), PrefetchEvent::End))
        );
    }
}

#[cfg(test)]
#[path = "prefetch_discard_tests.rs"]
mod discard_tests;
