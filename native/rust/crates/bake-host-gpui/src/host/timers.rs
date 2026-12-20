use std::cell::RefCell;
use std::collections::HashMap;

use bake_services::{FiredTimer, FrameId, TimerId, TimerScheduler};

/// Hermes assigns independent IDs to timers and frames. Keep them as payloads,
/// including when an interval gets a fresh scheduler handle before calling JS.
#[derive(Default)]
pub(super) struct JsTimers {
    queue: RefCell<TimerScheduler<u32>>,
    timers: HashMap<u32, (TimerId, Option<f64>)>,
    frames: HashMap<u32, FrameId>,
}

impl JsTimers {
    pub fn schedule(&mut self, id: u32, due: f64, interval: Option<f64>) {
        // Nonnegative f64 bit patterns sort chronologically. Use absolute keys
        // so neither fractional deadlines nor the interval's first delay round.
        let handle = self.queue.get_mut().set_timeout(0, due.to_bits(), id);
        self.timers.insert(id, (handle, interval));
    }

    pub fn cancel(&mut self, id: u32) {
        if let Some((handle, _)) = self.timers.remove(&id) {
            self.queue.get_mut().clear_timer(handle);
        }
    }

    // Pruning cancelled deadlines is internal to a read-only host query.
    pub fn next_deadline(&self) -> Option<f64> {
        self.queue
            .borrow_mut()
            .next_deadline_ms()
            .map(f64::from_bits)
    }

    pub fn tick(&mut self, now: f64) -> Vec<FiredTimer<u32>> {
        let due = self.queue.get_mut().tick(now.to_bits());
        for event in &due {
            if let Some((_, Some(delay))) = self.timers.remove(&event.payload) {
                self.schedule(event.payload, now + delay.max(1.), Some(delay));
            }
        }
        due
    }

    pub fn request_frame(&mut self, id: u32) {
        self.frames
            .insert(id, self.queue.get_mut().request_frame(id));
    }

    pub fn cancel_frame(&mut self, id: u32) {
        if let Some(handle) = self.frames.remove(&id) {
            self.queue.get_mut().cancel_frame(handle);
        }
    }

    pub fn drain_frames(&mut self) -> Vec<(FrameId, u32)> {
        self.frames.clear();
        self.queue.get_mut().drain_frames()
    }

    pub fn has_frames(&self) -> bool {
        !self.frames.is_empty()
    }
}

#[cfg(test)]
#[test]
fn fractional_deadlines_keep_js_ids_fifo_and_reschedule_from_tick_time() {
    let mut timers = JsTimers::default();
    timers.schedule(99, 1.125, Some(0.125));
    timers.schedule(3, 1.125, None);
    timers.schedule(55, 0.5, None);
    timers.cancel(55);
    assert_eq!(timers.next_deadline(), Some(1.125));
    assert!(timers.tick(1.124).is_empty());
    let due = timers.tick(1.25);
    assert_eq!(due.iter().map(|t| t.payload).collect::<Vec<_>>(), [99, 3]);
    assert_eq!(timers.next_deadline(), Some(2.25));
    timers.cancel(99);
    assert!(timers.tick(3.).is_empty());
}
