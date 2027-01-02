//! Pure, safe (`#![forbid(unsafe_code)]`) host service state machines for BakeNative.
//!
//! Provides deterministic, clock-injected implementations of:
//! - [`clock`]: injectable monotonic clock trait, fake test clock, and monotonic production clock
//! - [`text_cache`]: O(1) bounded LRU text measurement cache
//! - [`prefetch`]: Frame-0 HTTP prefetch buffering, matching, streaming-attachment, and TTL store
//! - [`timers`]: deterministic timeout, interval, and animation-frame scheduler
//! - [`file_address`]: the path that a `file:` address names

#![forbid(unsafe_code)]

pub mod clock;
pub mod fast_hash;
pub mod file_address;
pub mod prefetch;
pub mod prefetch_types;
pub mod text_cache;
pub mod timers;

pub use clock::{Clock, FakeClock, MonotonicClock};
pub use prefetch::{
    ClaimResult, DEFAULT_TTL_MS, InvalidateResult, MAX_PREFETCH_BUFFER_BYTES, MAX_TTL_MS,
    MIN_TTL_MS, PrefetchEvent, PrefetchId, PrefetchRequestMeta, PrefetchStats, PrefetchStore,
    ResponseHead, StreamId, clamp_ttl_ms, headers_match, normalize_headers,
};
pub use text_cache::{MeasuredSize, TextCacheStats, TextMeasureCache, TextMeasureKey};
pub use timers::{FiredTimer, FrameId, TimerId, TimerScheduler};
