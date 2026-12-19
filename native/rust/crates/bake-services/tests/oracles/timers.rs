//! Reference priority-queue oracle for [`TimerScheduler`].

use bake_services::{FiredTimer, FrameId, TimerId, TimerScheduler};

use super::Rng;

struct RefTimer {
    id: TimerId,
    due_ms: u64,
    seq: u64,
    payload: u32,
    interval_ms: Option<u64>,
}

struct RefTimerScheduler {
    next_timer_id: u64,
    next_seq: u64,
    timers: Vec<RefTimer>,
    next_frame_id: u64,
    frames: Vec<(FrameId, u32)>,
}

impl RefTimerScheduler {
    fn new() -> Self {
        Self {
            next_timer_id: 1,
            next_seq: 1,
            timers: Vec::new(),
            next_frame_id: 1,
            frames: Vec::new(),
        }
    }

    fn set_timeout(&mut self, now_ms: u64, delay_ms: u64, payload: u32) -> TimerId {
        let id = TimerId(self.next_timer_id);
        self.next_timer_id += 1;
        let seq = self.next_seq;
        self.next_seq += 1;
        self.timers.push(RefTimer {
            id,
            due_ms: now_ms.saturating_add(delay_ms),
            seq,
            payload,
            interval_ms: None,
        });
        id
    }

    fn set_interval(&mut self, now_ms: u64, interval_ms: u64, payload: u32) -> TimerId {
        let id = TimerId(self.next_timer_id);
        self.next_timer_id += 1;
        let seq = self.next_seq;
        self.next_seq += 1;
        self.timers.push(RefTimer {
            id,
            due_ms: now_ms.saturating_add(interval_ms),
            seq,
            payload,
            interval_ms: Some(interval_ms),
        });
        id
    }

    fn clear_timer(&mut self, id: TimerId) -> bool {
        if let Some(pos) = self.timers.iter().position(|t| t.id == id) {
            self.timers.remove(pos);
            true
        } else {
            false
        }
    }

    fn next_deadline_ms(&self) -> Option<u64> {
        self.timers.iter().map(|t| t.due_ms).min()
    }

    fn tick(&mut self, now_ms: u64) -> Vec<FiredTimer<u32>> {
        self.timers.sort_by_key(|t| (t.due_ms, t.seq));
        let mut fired = Vec::new();
        let mut remaining = Vec::new();
        for mut t in std::mem::take(&mut self.timers) {
            if t.due_ms <= now_ms {
                if let Some(iv) = t.interval_ms {
                    fired.push(FiredTimer {
                        id: t.id,
                        payload: t.payload,
                        is_interval: true,
                    });
                    t.due_ms = now_ms.saturating_add(iv.max(1));
                    t.seq = self.next_seq;
                    self.next_seq += 1;
                    remaining.push(t);
                } else {
                    fired.push(FiredTimer {
                        id: t.id,
                        payload: t.payload,
                        is_interval: false,
                    });
                }
            } else {
                remaining.push(t);
            }
        }
        self.timers = remaining;
        fired
    }

    fn request_frame(&mut self, payload: u32) -> FrameId {
        let id = FrameId(self.next_frame_id);
        self.next_frame_id += 1;
        self.frames.push((id, payload));
        id
    }

    fn cancel_frame(&mut self, id: FrameId) -> bool {
        if let Some(pos) = self.frames.iter().position(|(fid, _)| *fid == id) {
            self.frames.remove(pos);
            true
        } else {
            false
        }
    }

    fn has_pending_frames(&self) -> bool {
        !self.frames.is_empty()
    }

    fn drain_frames(&mut self) -> Vec<(FrameId, u32)> {
        std::mem::take(&mut self.frames)
    }
}

#[test]
fn timer_scheduler_matches_reference_model() {
    let mut sut = TimerScheduler::<u32>::new();
    let mut model = RefTimerScheduler::new();
    let mut rng = Rng::new(0xBA4E_7E57_0003);
    let mut now_ms: u64 = 0;
    let mut known_timers: Vec<TimerId> = Vec::new();
    let mut known_frames: Vec<FrameId> = Vec::new();

    for step in 0..2_500u32 {
        match rng.range(100) {
            0..=27 => {
                let delay = [0u64, 1, 2, 5, 10, 40][rng.range(6)];
                let id_s = sut.set_timeout(now_ms, delay, step);
                let id_m = model.set_timeout(now_ms, delay, step);
                assert_eq!(id_s, id_m, "step={step}");
                known_timers.push(id_s);
            }
            28..=42 => {
                let iv = [0u64, 1, 3, 10, 25][rng.range(5)];
                let id_s = sut.set_interval(now_ms, iv, step);
                let id_m = model.set_interval(now_ms, iv, step);
                assert_eq!(id_s, id_m, "step={step}");
                known_timers.push(id_s);
            }
            43..=57 if !known_timers.is_empty() => {
                let id = known_timers[rng.range(known_timers.len())];
                assert_eq!(sut.clear_timer(id), model.clear_timer(id), "step={step}");
            }
            58..=77 => {
                let jump = [0u64, 1, 2, 5, 15, 100][rng.range(6)];
                now_ms = now_ms.saturating_add(jump);
                assert_eq!(sut.tick(now_ms), model.tick(now_ms), "step={step}");
            }
            78..=88 => {
                let f_s = sut.request_frame(step);
                let f_m = model.request_frame(step);
                assert_eq!(f_s, f_m, "step={step}");
                known_frames.push(f_s);
            }
            89..=94 if !known_frames.is_empty() => {
                let fid = known_frames[rng.range(known_frames.len())];
                assert_eq!(
                    sut.cancel_frame(fid),
                    model.cancel_frame(fid),
                    "step={step}"
                );
            }
            _ => {
                assert_eq!(sut.drain_frames(), model.drain_frames(), "step={step}");
                let next_s = sut.request_frame(step ^ 0xFFFF);
                let next_m = model.request_frame(step ^ 0xFFFF);
                assert_eq!(next_s, next_m);
                known_frames.push(next_s);
            }
        }
        assert_eq!(
            sut.next_deadline_ms(),
            model.next_deadline_ms(),
            "step={step}"
        );
        assert_eq!(
            sut.has_pending_frames(),
            model.has_pending_frames(),
            "step={step}"
        );
        assert_eq!(sut.pending_timer_count(), model.timers.len(), "step={step}");
    }

    // Boundary check: interval firing at u64::MAX must never livelock.
    let mut edge = TimerScheduler::<u32>::new();
    let iv = edge.set_interval(u64::MAX - 5, 10, 99);
    let fired = edge.tick(u64::MAX);
    assert_eq!(
        fired,
        vec![FiredTimer {
            id: iv,
            payload: 99,
            is_interval: true,
        }]
    );
    assert_eq!(edge.next_deadline_ms(), Some(u64::MAX));
}
