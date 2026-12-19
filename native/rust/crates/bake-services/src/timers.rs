//! Deterministic timer (timeout/interval) and animation-frame scheduler.

use std::cmp::Reverse;
use std::collections::{BinaryHeap, HashMap};

/// Unique identifier for a scheduled timeout or interval timer.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct TimerId(pub u64);

/// Unique identifier for a scheduled animation frame callback.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct FrameId(pub u64);

/// A timer that fired during [`TimerScheduler::tick`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FiredTimer<P> {
    pub id: TimerId,
    pub payload: P,
    pub is_interval: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
struct HeapKey {
    due_ms: u64,
    seq: u64,
    id: TimerId,
}

struct TimerEntry<P> {
    payload: P,
    interval_ms: Option<u64>,
    clone_fn: Option<fn(&P) -> P>,
    active_seq: u64,
}

/// Pure, deterministic scheduler for timeouts, intervals, and `requestAnimationFrame` queues.
pub struct TimerScheduler<P> {
    next_timer_id: u64,
    next_seq: u64,
    heap: BinaryHeap<Reverse<HeapKey>>,
    entries: HashMap<TimerId, TimerEntry<P>>,
    next_frame_id: u64,
    frames: Vec<(FrameId, Option<P>)>,
    frame_index: HashMap<FrameId, usize>,
}

impl<P> Default for TimerScheduler<P> {
    fn default() -> Self {
        Self::new()
    }
}

impl<P> TimerScheduler<P> {
    /// Creates an empty timer and frame scheduler.
    pub fn new() -> Self {
        Self {
            next_timer_id: 1,
            next_seq: 1,
            heap: BinaryHeap::new(),
            entries: HashMap::new(),
            next_frame_id: 1,
            frames: Vec::new(),
            frame_index: HashMap::new(),
        }
    }

    /// Schedules a one-shot timeout firing at `now_ms.saturating_add(delay_ms)`.
    pub fn set_timeout(&mut self, now_ms: u64, delay_ms: u64, payload: P) -> TimerId {
        let id = TimerId(self.next_timer_id);
        self.next_timer_id = self.next_timer_id.wrapping_add(1).max(1);
        let seq = self.next_seq;
        self.next_seq = self.next_seq.saturating_add(1);
        let due_ms = now_ms.saturating_add(delay_ms);

        self.entries.insert(
            id,
            TimerEntry {
                payload,
                interval_ms: None,
                clone_fn: None,
                active_seq: seq,
            },
        );
        self.heap.push(Reverse(HeapKey { due_ms, seq, id }));
        id
    }

    /// Schedules a repeating interval timer whose first firing occurs at
    /// `now_ms.saturating_add(interval_ms)`. Subsequent firings are scheduled at
    /// `tick_now_ms.saturating_add(interval_ms.max(1))` so a single tick never livelocks.
    pub fn set_interval(&mut self, now_ms: u64, interval_ms: u64, payload: P) -> TimerId
    where
        P: Clone,
    {
        let id = TimerId(self.next_timer_id);
        self.next_timer_id = self.next_timer_id.wrapping_add(1).max(1);
        let seq = self.next_seq;
        self.next_seq = self.next_seq.saturating_add(1);
        let due_ms = now_ms.saturating_add(interval_ms);

        self.entries.insert(
            id,
            TimerEntry {
                payload,
                interval_ms: Some(interval_ms),
                clone_fn: Some(P::clone),
                active_seq: seq,
            },
        );
        self.heap.push(Reverse(HeapKey { due_ms, seq, id }));
        id
    }

    /// Cancels a scheduled timeout or interval. Returns `true` if the timer was active.
    pub fn clear_timer(&mut self, id: TimerId) -> bool {
        let removed = self.entries.remove(&id).is_some();
        self.compact_heap();
        removed
    }

    /// Returns the number of currently active timers.
    pub fn pending_timer_count(&self) -> usize {
        self.entries.len()
    }

    /// Returns the earliest deadline among live timers, skipping cancelled tombstones.
    pub fn next_deadline_ms(&mut self) -> Option<u64> {
        self.prune_top_tombstones();
        self.heap.peek().map(|Reverse(k)| k.due_ms)
    }

    /// Fires all live timers with `due_ms <= now_ms` in strict `(due_ms, seq)` order.
    ///
    /// Intervals are rescheduled at `now_ms.saturating_add(interval_ms.max(1))` and pushed after
    /// the current tick completes, guaranteeing a single `tick` call never livelocks even when
    /// `interval_ms == 0` or `now_ms == u64::MAX`.
    pub fn tick(&mut self, now_ms: u64) -> Vec<FiredTimer<P>> {
        let mut fired = Vec::new();
        let mut rescheduled = Vec::new();

        while let Some(&Reverse(top)) = self.heap.peek() {
            if top.due_ms > now_ms {
                break;
            }
            self.heap.pop();

            let is_live = self
                .entries
                .get(&top.id)
                .is_some_and(|e| e.active_seq == top.seq);
            if !is_live {
                continue;
            }

            let is_interval = self
                .entries
                .get(&top.id)
                .is_some_and(|e| e.interval_ms.is_some());

            if is_interval {
                let entry = self
                    .entries
                    .get_mut(&top.id)
                    .expect("verified live interval entry");
                let interval_ms = entry.interval_ms.expect("verified interval_ms");
                let clone_fn = entry.clone_fn.expect("verified clone_fn");
                let payload = clone_fn(&entry.payload);

                let seq = self.next_seq;
                self.next_seq = self.next_seq.saturating_add(1);
                entry.active_seq = seq;

                let next_due = now_ms.saturating_add(interval_ms.max(1));
                rescheduled.push(Reverse(HeapKey {
                    due_ms: next_due,
                    seq,
                    id: top.id,
                }));

                fired.push(FiredTimer {
                    id: top.id,
                    payload,
                    is_interval: true,
                });
            } else if let Some(entry) = self.entries.remove(&top.id) {
                fired.push(FiredTimer {
                    id: top.id,
                    payload: entry.payload,
                    is_interval: false,
                });
            }
        }

        for item in rescheduled {
            self.heap.push(item);
        }
        self.compact_heap();
        fired
    }

    /// Queues a callback payload for the next animation frame in registration order.
    pub fn request_frame(&mut self, payload: P) -> FrameId {
        let id = FrameId(self.next_frame_id);
        self.next_frame_id = self.next_frame_id.wrapping_add(1).max(1);
        let idx = self.frames.len();
        self.frames.push((id, Some(payload)));
        self.frame_index.insert(id, idx);
        id
    }

    /// Cancels a pending animation frame request. Returns `true` if it was pending.
    pub fn cancel_frame(&mut self, id: FrameId) -> bool {
        if let Some(idx) = self.frame_index.remove(&id) {
            self.frames[idx].1 = None;
            if self.frame_index.is_empty() {
                self.frames.clear();
            }
            true
        } else {
            false
        }
    }

    /// Returns `true` if at least one uncancelled animation frame callback is queued.
    pub fn has_pending_frames(&self) -> bool {
        !self.frame_index.is_empty()
    }

    /// Returns the number of currently pending animation frame callbacks.
    pub fn pending_frame_count(&self) -> usize {
        self.frame_index.len()
    }

    /// Snapshots and clears the current animation frame queue in registration order.
    ///
    /// Any `request_frame` calls made while processing the returned batch are queued for the next
    /// frame.
    pub fn drain_frames(&mut self) -> Vec<(FrameId, P)> {
        self.frame_index.clear();
        let queued = std::mem::take(&mut self.frames);
        queued
            .into_iter()
            .filter_map(|(id, payload)| payload.map(|p| (id, p)))
            .collect()
    }

    // An earlier live deadline can keep cancelled timers buried indefinitely.
    fn compact_heap(&mut self) {
        if self.entries.is_empty() {
            self.heap.clear();
        } else if self.heap.len() > self.entries.len().saturating_mul(4).saturating_add(64) {
            self.heap.retain(|Reverse(key)| {
                self.entries
                    .get(&key.id)
                    .is_some_and(|entry| entry.active_seq == key.seq)
            });
        }
    }

    fn prune_top_tombstones(&mut self) {
        while let Some(&Reverse(top)) = self.heap.peek() {
            let is_live = self
                .entries
                .get(&top.id)
                .is_some_and(|e| e.active_seq == top.seq);
            if is_live {
                break;
            }
            self.heap.pop();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cancelled_timers_behind_a_live_deadline_stay_bounded() {
        let mut sched = TimerScheduler::new();
        let first = sched.set_interval(0, 1, ());
        let mut peak = 0;
        for _ in 0..10_000 {
            let later = sched.set_timeout(0, 100, ());
            assert!(sched.clear_timer(later));
            peak = peak.max(sched.heap.len());
        }
        assert!(peak <= 68, "peak heap length was {peak}");
        assert_eq!(sched.next_deadline_ms(), Some(1));
        assert_eq!(sched.tick(1)[0].id, first);
        assert_eq!(sched.tick(2)[0].id, first);
        assert!(sched.clear_timer(first));
        assert!(sched.heap.is_empty());
    }

    #[test]
    fn firing_a_batch_rechecks_the_bound_with_the_remaining_live_timers() {
        let mut sched = TimerScheduler::new();
        let interval = sched.set_interval(0, 1, ());
        for _ in 0..32 {
            sched.set_timeout(0, 1, ());
        }
        for _ in 0..100 {
            let later = sched.set_timeout(0, 100, ());
            assert!(sched.clear_timer(later));
        }
        assert_eq!(sched.tick(1).len(), 33);
        assert!(sched.heap.len() <= 68);
        assert_eq!(sched.tick(2)[0].id, interval);
    }

    #[test]
    fn fires_in_due_then_sequence_order() {
        let mut sched = TimerScheduler::new();
        let t1 = sched.set_timeout(0, 10, "first-10");
        let t2 = sched.set_timeout(0, 5, "at-5");
        let t3 = sched.set_timeout(0, 10, "second-10");
        assert_eq!(sched.next_deadline_ms(), Some(5));

        let fired = sched.tick(10);
        let ids: Vec<_> = fired.iter().map(|f| (f.id, f.payload)).collect();
        assert_eq!(ids, vec![(t2, "at-5"), (t1, "first-10"), (t3, "second-10")]);
        assert_eq!(sched.next_deadline_ms(), None);
    }

    #[test]
    fn zero_interval_never_livelocks_and_reschedules_from_tick_time() {
        let mut sched = TimerScheduler::new();
        let iv = sched.set_interval(100, 0, "ping");
        assert_eq!(sched.next_deadline_ms(), Some(100));

        let f1 = sched.tick(100);
        assert_eq!(f1.len(), 1);
        assert_eq!(f1[0].id, iv);
        assert!(f1[0].is_interval);
        assert_eq!(sched.next_deadline_ms(), Some(101));

        // Large clock jump still fires once per tick and anchors next deadline at now + 1.
        let f2 = sched.tick(500);
        assert_eq!(f2.len(), 1);
        assert_eq!(sched.next_deadline_ms(), Some(501));

        assert!(sched.clear_timer(iv));
        assert!(!sched.clear_timer(iv));
        assert_eq!(sched.next_deadline_ms(), None);
    }

    #[test]
    fn raf_drain_snapshots_and_preserves_order() {
        let mut sched = TimerScheduler::new();
        assert!(!sched.has_pending_frames());
        let f1 = sched.request_frame("a");
        let f2 = sched.request_frame("b");
        let f3 = sched.request_frame("c");
        assert!(sched.cancel_frame(f2));
        assert!(!sched.cancel_frame(f2));
        assert!(sched.has_pending_frames());

        let batch = sched.drain_frames();
        assert_eq!(batch, vec![(f1, "a"), (f3, "c")]);
        assert!(!sched.has_pending_frames());

        // New requests during callback execution belong to the next frame.
        let f4 = sched.request_frame("next");
        assert_eq!(sched.drain_frames(), vec![(f4, "next")]);
    }
}
