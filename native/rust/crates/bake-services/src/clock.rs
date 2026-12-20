//! Injectable monotonic clock abstractions for deterministic service state machines.

use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Instant;

/// Monotonic millisecond clock injected into time-dependent services.
pub trait Clock {
    /// Returns the current monotonic timestamp in milliseconds.
    fn now_ms(&self) -> u64;
}

impl<C: Clock + ?Sized> Clock for &C {
    fn now_ms(&self) -> u64 {
        (**self).now_ms()
    }
}

/// Deterministic clock backed by an atomic millisecond counter for tests and simulations.
#[derive(Debug, Default)]
pub struct FakeClock {
    now_ms: AtomicU64,
}

impl FakeClock {
    /// Creates a new fake clock initialized at `start_ms`.
    pub fn new(start_ms: u64) -> Self {
        Self {
            now_ms: AtomicU64::new(start_ms),
        }
    }

    /// Sets the clock directly to `ms`.
    pub fn set_ms(&self, ms: u64) {
        self.now_ms.store(ms, Ordering::SeqCst);
    }

    /// Advances the clock by `delta` milliseconds (saturating at `u64::MAX`) and returns the new
    /// timestamp.
    pub fn advance_ms(&self, delta: u64) -> u64 {
        let mut prev = self.now_ms.load(Ordering::SeqCst);
        loop {
            let next = prev.saturating_add(delta);
            match self
                .now_ms
                .compare_exchange_weak(prev, next, Ordering::SeqCst, Ordering::SeqCst)
            {
                Ok(_) => return next,
                Err(actual) => prev = actual,
            }
        }
    }
}

impl Clock for FakeClock {
    fn now_ms(&self) -> u64 {
        self.now_ms.load(Ordering::SeqCst)
    }
}

/// Production clock adapter backed by [`std::time::Instant`].
#[derive(Debug, Clone, Copy)]
pub struct MonotonicClock {
    origin: Instant,
}

impl MonotonicClock {
    /// Creates a new monotonic clock anchored at the current instant.
    pub fn new() -> Self {
        Self {
            origin: Instant::now(),
        }
    }
}

impl Default for MonotonicClock {
    fn default() -> Self {
        Self::new()
    }
}

impl Clock for MonotonicClock {
    fn now_ms(&self) -> u64 {
        self.origin.elapsed().as_millis().min(u64::MAX as u128) as u64
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fake_clock_set_and_advance() {
        let clock = FakeClock::new(100);
        assert_eq!(clock.now_ms(), 100);
        assert_eq!(clock.advance_ms(50), 150);
        assert_eq!(clock.now_ms(), 150);
        clock.set_ms(u64::MAX - 5);
        assert_eq!(clock.advance_ms(20), u64::MAX);
        assert_eq!(clock.now_ms(), u64::MAX);
    }

    #[test]
    fn clock_ref_delegates() {
        let clock = FakeClock::new(42);
        let clock_ref: &FakeClock = &clock;
        assert_eq!(clock_ref.now_ms(), 42);
        clock.advance_ms(8);
        assert_eq!(clock_ref.now_ms(), 50);
    }

    #[test]
    fn monotonic_clock_is_non_decreasing() {
        let clock = MonotonicClock::new();
        let t0 = clock.now_ms();
        let t1 = clock.now_ms();
        assert!(t1 >= t0);
    }
}
