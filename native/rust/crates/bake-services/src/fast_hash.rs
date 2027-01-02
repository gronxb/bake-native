//! Maps for keys that come from the page itself, where a small hash is enough and a strong one takes longer than the rest.

use std::collections::{HashMap, HashSet};
use std::hash::{BuildHasherDefault, Hasher};

pub type FastMap<K, V> = HashMap<K, V, BuildHasherDefault<FastHasher>>;
pub type FastSet<K> = HashSet<K, BuildHasherDefault<FastHasher>>;

/// The hash of the Rust compiler: one multiplication for each eight bytes. It does not hold against keys that somebody
/// chose so that they collide.
#[derive(Default, Clone, Copy)]
pub struct FastHasher(u64);

impl FastHasher {
    #[inline(always)]
    fn add(&mut self, word: u64) {
        self.0 = (self.0.rotate_left(5) ^ word).wrapping_mul(0x517c_c1b7_2722_0a95);
    }
}

impl Hasher for FastHasher {
    #[inline]
    fn write(&mut self, bytes: &[u8]) {
        let mut chunks = bytes.chunks_exact(8);
        for chunk in &mut chunks {
            self.add(u64::from_le_bytes(chunk.try_into().unwrap()));
        }
        let rest = chunks.remainder();
        if !rest.is_empty() {
            let mut last = [0; 8];
            last[..rest.len()].copy_from_slice(rest);
            self.add(u64::from_le_bytes(last));
        }
    }

    #[inline]
    fn write_u8(&mut self, n: u8) {
        self.add(n.into());
    }

    #[inline]
    fn write_u16(&mut self, n: u16) {
        self.add(n.into());
    }

    #[inline]
    fn write_u32(&mut self, n: u32) {
        self.add(n.into());
    }

    #[inline]
    fn write_u64(&mut self, n: u64) {
        self.add(n);
    }

    #[inline]
    fn write_usize(&mut self, n: usize) {
        self.add(n as u64);
    }

    /// A map takes the place of a key from the low bits. Those of an address are zero, and stay zero in a product.
    #[inline]
    fn finish(&self) -> u64 {
        self.0.rotate_left(26)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::hash::Hash;

    fn places<K: Hash>(keys: impl Iterator<Item = K>) -> usize {
        let place = |key: K| {
            let mut hasher = FastHasher::default();
            key.hash(&mut hasher);
            hasher.finish() % 1024
        };
        keys.map(place).collect::<HashSet<_>>().len()
    }

    /// A random hash puts 1,024 keys in about 647 of 1,024 places.
    #[test]
    fn keys_as_a_page_has_them_go_to_many_places() {
        assert!(places((0..1024_usize).map(|i| 0x1_0000_0000 + i * 1024)) > 500, "addresses");
        assert!(places((0..1024).map(|i| format!("some words {i} beside"))) > 500, "texts that differ in the middle");
        assert!(places((0..1024).map(|i| format!("{i}"))) > 500, "numbers");
        assert!(places((0..1024_u32).map(|i| ("text", (i as f32 * 0.5).to_bits()))) > 500, "widths");
    }
}
