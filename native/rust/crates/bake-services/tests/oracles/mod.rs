//! Shared deterministic PRNG and submodule declarations for model-based oracles.

pub struct Rng(u64);

impl Rng {
    pub fn new(seed: u64) -> Self {
        Self(seed.max(1))
    }

    pub fn next_u64(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.0 = x;
        x
    }

    pub fn range(&mut self, bound: usize) -> usize {
        (self.next_u64() as usize) % bound
    }
}

mod prefetch;
mod text_cache;
mod timers;
