//! Safe, O(1) bounded LRU cache for text measurement results.

use crate::fast_hash::FastMap;
use std::borrow::Borrow;
use std::hash::{Hash, Hasher};
use std::sync::Arc;

/// Normalizes an `f32` into canonical bit representation so `-0.0` equals `+0.0` and all `NaN`
/// bit patterns collapse to a single canonical `NaN`.
#[inline]
fn canonical_f32_bits(value: f32) -> u32 {
    if value.is_nan() {
        f32::NAN.to_bits()
    } else if value == 0.0 {
        0.0_f32.to_bits()
    } else {
        value.to_bits()
    }
}

/// Deterministic lookup key for a text measurement request.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct MeasureKey<S, F> {
    pub text: S,
    pub font_family: S,
    style: Option<(usize, u8, u8, F)>,
    pub font_size_bits: u32,
    pub weight: u16,
    pub italic: bool,
    pub max_lines: u8,
    pub max_width_bits: u32,
    pub letter_spacing_bits: u32,
    pub line_height_bits: u32,
    pub dpr_bits: u32,
}

pub type TextMeasureKey = MeasureKey<String, Vec<String>>;
pub type TextMeasureKeyRef<'a> = MeasureKey<&'a str, &'a [String]>;

impl<S, F> MeasureKey<S, F> {
    /// Constructs a canonicalized key from float measurement parameters.
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        text: impl Into<S>,
        font_family: impl Into<S>,
        font_size: f32,
        weight: u16,
        italic: bool,
        max_lines: u8,
        max_width: f32,
        letter_spacing: f32,
        line_height: f32,
        dpr: f32,
    ) -> Self {
        Self {
            style: None,
            text: text.into(),
            font_family: font_family.into(),
            font_size_bits: canonical_f32_bits(font_size),
            weight,
            italic,
            max_lines,
            max_width_bits: canonical_f32_bits(max_width),
            letter_spacing_bits: canonical_f32_bits(letter_spacing),
            line_height_bits: canonical_f32_bits(line_height),
            dpr_bits: canonical_f32_bits(dpr),
        }
    }

    fn map<'a, T, G>(
        &'a self,
        string: impl Fn(&'a S) -> T,
        families: impl Fn(&'a F) -> G,
    ) -> MeasureKey<T, G> {
        MeasureKey {
            text: string(&self.text),
            font_family: string(&self.font_family),
            style: self
                .style
                .as_ref()
                .map(|(id, word, numeric, list)| (*id, *word, *numeric, families(list))),
            font_size_bits: self.font_size_bits,
            weight: self.weight,
            italic: self.italic,
            max_lines: self.max_lines,
            max_width_bits: self.max_width_bits,
            letter_spacing_bits: self.letter_spacing_bits,
            line_height_bits: self.line_height_bits,
            dpr_bits: self.dpr_bits,
        }
    }
}

impl<'a> TextMeasureKeyRef<'a> {
    /// Keep styled requests separate, including the order of fallback families.
    pub fn with_style(
        mut self,
        callback: usize,
        word_break: u8,
        numeric: u8,
        families: &'a [String],
    ) -> Self {
        self.style = Some((callback, word_break, numeric, families));
        self
    }

    pub fn into_owned(self) -> TextMeasureKey {
        self.map(|s| (*s).to_owned(), |list| list.to_vec())
    }
}

// Borrow needs a reference, but the borrowed form is assembled by value.
// Both sides expose the same stack-only view to HashMap for hashing and equality.
trait KeyView {
    fn view(&self) -> TextMeasureKeyRef<'_>;
}

impl KeyView for TextMeasureKey {
    fn view(&self) -> TextMeasureKeyRef<'_> {
        self.map(String::as_str, Vec::as_slice)
    }
}

impl KeyView for TextMeasureKeyRef<'_> {
    fn view(&self) -> TextMeasureKeyRef<'_> {
        self.clone()
    }
}

impl Hash for dyn KeyView + '_ {
    fn hash<H: Hasher>(&self, state: &mut H) {
        self.view().hash(state);
    }
}
impl PartialEq for dyn KeyView + '_ {
    fn eq(&self, other: &Self) -> bool {
        self.view() == other.view()
    }
}
impl Eq for dyn KeyView + '_ {}

// The LRU and the index share a single copy of the owned strings.
#[derive(Clone, PartialEq, Eq, Hash)]
struct StoredKey(Arc<TextMeasureKey>);

impl<'a> Borrow<dyn KeyView + 'a> for StoredKey {
    fn borrow(&self) -> &(dyn KeyView + 'a) {
        self.0.as_ref()
    }
}

/// Measured text layout dimensions in logical pixels.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct MeasuredSize {
    pub width: f32,
    pub height: f32,
}

/// Telemetry counters and occupancy snapshot for [`TextMeasureCache`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct TextCacheStats {
    pub hits: u64,
    pub misses: u64,
    pub evictions: u64,
    pub len: usize,
    pub capacity: usize,
}

struct Node {
    key: StoredKey,
    value: MeasuredSize,
    prev: Option<usize>,
    next: Option<usize>,
}

/// Safe O(1) bounded LRU cache backed by an index-based doubly-linked list and a [`FastMap`].
///
/// A cache created with `capacity == 0` acts as a pass-through cache: lookups always miss and
/// inserts are no-ops.
pub struct TextMeasureCache {
    capacity: usize,
    /// Nothing is evicted until `let_go`.
    keeps_all: bool,
    nodes: Vec<Node>,
    free_slots: Vec<usize>,
    index: FastMap<StoredKey, usize>,
    head: Option<usize>,
    tail: Option<usize>,
    len: usize,
    hits: u64,
    misses: u64,
    evictions: u64,
}

impl TextMeasureCache {
    /// Creates a new bounded LRU cache with the given `capacity`.
    pub fn new(capacity: usize) -> Self {
        // A cache without a limit says nothing about how many entries come.
        let expected = if capacity == usize::MAX { 0 } else { capacity.min(1024) };
        Self {
            capacity,
            keeps_all: false,
            nodes: Vec::with_capacity(expected),
            free_slots: Vec::new(),
            index: FastMap::with_capacity_and_hasher(expected, Default::default()),
            head: None,
            tail: None,
            len: 0,
            hits: 0,
            misses: 0,
            evictions: 0,
        }
    }

    /// Returns the configured maximum number of entries.
    pub fn capacity(&self) -> usize {
        self.capacity
    }

    /// Returns the current number of cached entries.
    pub fn len(&self) -> usize {
        self.len
    }

    /// Returns `true` if the cache currently holds no entries.
    pub fn is_empty(&self) -> bool {
        self.len == 0
    }

    /// Looks up `key`, promoting it to most-recently-used on a hit.
    pub fn get(&mut self, key: &TextMeasureKey) -> Option<MeasuredSize> {
        self.get_ref(&key.view())
    }

    /// Look up existing strings without allocating or formatting an owned key.
    pub fn get_ref(&mut self, key: &TextMeasureKeyRef<'_>) -> Option<MeasuredSize> {
        if let Some(&idx) = self.index.get(key as &dyn KeyView) {
            self.hits = self.hits.saturating_add(1);
            self.move_to_front(idx);
            Some(self.nodes[idx].value)
        } else {
            self.misses = self.misses.saturating_add(1);
            None
        }
    }

    /// Inserts or updates `key` with `size`, promoting it to most-recently-used and evicting the
    /// least-recently-used entry if at capacity.
    pub fn insert(&mut self, key: TextMeasureKey, size: MeasuredSize) {
        if self.capacity == 0 {
            return;
        }
        if let Some(&idx) = self.index.get(&key as &dyn KeyView) {
            self.nodes[idx].value = size;
            self.move_to_front(idx);
            return;
        }
        self.insert_new(key, size);
    }

    /// Inserts `key`, which is not there, and evicts for it.
    fn insert_new(&mut self, key: TextMeasureKey, size: MeasuredSize) {
        if !self.keeps_all
            && self.len == self.capacity
            && let Some(evicted_idx) = self.pop_back()
        {
            self.index.remove(&self.nodes[evicted_idx].key);
            self.free_slots.push(evicted_idx);
            self.len -= 1;
            self.evictions = self.evictions.saturating_add(1);
        }

        self.add(StoredKey(Arc::new(key)), size);
    }

    /// Adds an entry that is not there.
    fn add(&mut self, key: StoredKey, size: MeasuredSize) {
        let idx = self.alloc_node(key.clone(), size);
        self.push_front(idx);
        self.index.insert(key, idx);
        self.len += 1;
    }

    /// Returns the cached measurement for `key`, or computes it with `f` and caches the result.
    pub fn get_or_measure<F: FnOnce() -> MeasuredSize>(
        &mut self,
        key: TextMeasureKey,
        f: F,
    ) -> MeasuredSize {
        if let Some(size) = self.get(&key) {
            return size;
        }
        let size = f();
        self.insert(key, size);
        size
    }

    pub fn get_or_measure_ref<F: FnOnce() -> MeasuredSize>(
        &mut self,
        key: TextMeasureKeyRef<'_>,
        measure: F,
    ) -> MeasuredSize {
        if let Some(size) = self.get_ref(&key) {
            return size;
        }
        let size = measure();
        if self.capacity != 0 {
            self.insert_new(key.into_owned(), size);
        }
        size
    }

    /// Evicts nothing until `let_go`, so work that asks for a text twice measures it once, however many texts come between.
    pub fn keep_all(&mut self) {
        self.keeps_all = true;
    }

    /// Evicts what is over the capacity. What stays is what a cache that evicted all the time would hold.
    pub fn let_go(&mut self) {
        self.keeps_all = false;
        self.keep_newest(self.capacity);
    }

    /// Evicts all but the `count` entries that were asked for last, and gives their memory back.
    pub fn keep_newest(&mut self, count: usize) {
        if self.len <= count {
            return;
        }
        // Built again, because the memory of the others would stay with the cache.
        let newest: Vec<_> = std::iter::successors(self.head, |&i| self.nodes[i].next).take(count).collect();
        let mut fewer = Self { capacity: self.capacity, keeps_all: self.keeps_all, ..Self::new(count) };
        for &i in newest.iter().rev() {
            fewer.add(self.nodes[i].key.clone(), self.nodes[i].value);
        }
        (fewer.hits, fewer.misses) = (self.hits, self.misses);
        fewer.evictions = self.evictions.saturating_add((self.len - count) as u64);
        *self = fewer;
    }

    /// Clears all cached entries while preserving cumulative `hits`, `misses`, and `evictions`
    /// counters and the configured `capacity`.
    pub fn invalidate_all(&mut self) {
        self.nodes.clear();
        self.free_slots.clear();
        self.index.clear();
        self.head = None;
        self.tail = None;
        self.len = 0;
    }

    /// Returns a snapshot of cache counters and occupancy.
    pub fn stats(&self) -> TextCacheStats {
        TextCacheStats {
            hits: self.hits,
            misses: self.misses,
            evictions: self.evictions,
            len: self.len,
            capacity: self.capacity,
        }
    }

    fn alloc_node(&mut self, key: StoredKey, value: MeasuredSize) -> usize {
        if let Some(idx) = self.free_slots.pop() {
            let node = &mut self.nodes[idx];
            node.key = key;
            node.value = value;
            node.prev = None;
            node.next = None;
            idx
        } else {
            let idx = self.nodes.len();
            self.nodes.push(Node {
                key,
                value,
                prev: None,
                next: None,
            });
            idx
        }
    }

    fn unlink(&mut self, idx: usize) {
        let prev = self.nodes[idx].prev;
        let next = self.nodes[idx].next;
        match prev {
            Some(p) => self.nodes[p].next = next,
            None => self.head = next,
        }
        match next {
            Some(n) => self.nodes[n].prev = prev,
            None => self.tail = prev,
        }
        self.nodes[idx].prev = None;
        self.nodes[idx].next = None;
    }

    fn push_front(&mut self, idx: usize) {
        let old_head = self.head;
        self.nodes[idx].prev = None;
        self.nodes[idx].next = old_head;
        match old_head {
            Some(h) => self.nodes[h].prev = Some(idx),
            None => self.tail = Some(idx),
        }
        self.head = Some(idx);
    }

    fn move_to_front(&mut self, idx: usize) {
        if self.head == Some(idx) {
            return;
        }
        self.unlink(idx);
        self.push_front(idx);
    }

    fn pop_back(&mut self) -> Option<usize> {
        let idx = self.tail?;
        self.unlink(idx);
        Some(idx)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key(text: &str) -> TextMeasureKey {
        TextMeasureKey::new(
            text,
            "Inter",
            14.0,
            400,
            false,
            0,
            f32::INFINITY,
            0.0,
            1.2,
            2.0,
        )
    }

    #[test]
    fn canonicalizes_negative_zero_and_nan() {
        let a = TextMeasureKey::new("hi", "Sans", -0.0, 400, false, 1, f32::NAN, -0.0, 1.0, 1.0);
        let alt_nan = f32::from_bits(0x7fc0_1234);
        assert!(alt_nan.is_nan());
        let b = TextMeasureKey::new("hi", "Sans", 0.0, 400, false, 1, alt_nan, 0.0, 1.0, 1.0);
        assert_eq!(a, b);
    }

    #[test]
    fn borrowed_lookups_preserve_identity_and_promote_the_lru() {
        let mut cache = TextMeasureCache::new(2);
        let size = MeasuredSize {
            width: 45.,
            height: 12.,
        };
        cache.insert(key("one"), size);
        let families = ["Inter".into(), "sans".into()];
        let owned = key("one");
        let plain = owned.view();
        let styled = plain.clone().with_style(1, 2, 3, &families);
        assert_eq!(cache.get_ref(&styled), None);
        cache.insert(styled.clone().into_owned(), size);
        assert_eq!(cache.get_ref(&styled), Some(size));
        let reversed = [families[1].clone(), families[0].clone()];
        assert_eq!(
            cache.get_ref(&plain.clone().with_style(1, 2, 3, &reversed)),
            None
        );
        assert_eq!(
            cache.get_or_measure_ref(plain, || panic!("unexpected miss")),
            size
        );
        cache.insert(key("three"), size);
        assert_eq!(cache.get_ref(&styled), None);
        assert_eq!(cache.get(&owned), Some(size));
    }

    #[test]
    fn a_cache_that_keeps_all_for_a_while_holds_afterwards_what_it_would_have_held() {
        let (mut always, mut later, mut seed) = (TextMeasureCache::new(8), TextMeasureCache::new(8), 1_u32);
        for round in 0..200 {
            later.keep_all();
            let mut asked = std::collections::HashSet::new();
            for _ in 0..round % 40 {
                seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                let name = (seed >> 16) % 24;
                let size = MeasuredSize { width: name as f32, height: 1. };
                let mut measured = false;
                let first = asked.insert(name);
                always.get_or_measure(key(&name.to_string()), || size);
                assert_eq!(later.get_or_measure(key(&name.to_string()), || (measured = true, size).1), size);
                assert!(first || !measured, "{name} was measured twice");
            }
            later.let_go();
            let order = |cache: &TextMeasureCache| -> Vec<_> {
                std::iter::successors(cache.head, |&i| cache.nodes[i].next).map(|i| (cache.nodes[i].key.0.text.clone(), cache.nodes[i].value.width)).collect()
            };
            assert_eq!(order(&later), order(&always), "round {round}");
            assert_eq!((later.len(), later.index.len()), (always.len(), always.index.len()));
            assert!(later.nodes.len() <= 8 && later.nodes.capacity() <= 16, "the memory of the others went");
        }
        assert!(later.stats().evictions > 100 && later.stats().misses < always.stats().misses);
    }

    #[test]
    fn zero_capacity_cache_is_passthrough() {
        let mut cache = TextMeasureCache::new(0);
        let mut calls = 0;
        let s1 = cache.get_or_measure(key("a"), || {
            calls += 1;
            MeasuredSize {
                width: 10.0,
                height: 12.0,
            }
        });
        let s2 = cache.get_or_measure(key("a"), || {
            calls += 1;
            MeasuredSize {
                width: 10.0,
                height: 12.0,
            }
        });
        assert_eq!(s1, s2);
        assert_eq!(calls, 2);
        assert_eq!(
            cache.stats(),
            TextCacheStats {
                hits: 0,
                misses: 2,
                evictions: 0,
                len: 0,
                capacity: 0,
            }
        );
    }

    #[test]
    fn evicts_least_recently_used_and_preserves_counters_on_invalidate() {
        let mut cache = TextMeasureCache::new(2);
        cache.insert(
            key("a"),
            MeasuredSize {
                width: 1.0,
                height: 1.0,
            },
        );
        cache.insert(
            key("b"),
            MeasuredSize {
                width: 2.0,
                height: 2.0,
            },
        );
        assert_eq!(
            cache.get(&key("a")),
            Some(MeasuredSize {
                width: 1.0,
                height: 1.0
            })
        );
        // "b" is now LRU; inserting "c" must evict "b".
        cache.insert(
            key("c"),
            MeasuredSize {
                width: 3.0,
                height: 3.0,
            },
        );
        assert_eq!(cache.get(&key("b")), None);
        assert_eq!(
            cache.get(&key("a")),
            Some(MeasuredSize {
                width: 1.0,
                height: 1.0
            })
        );
        assert_eq!(
            cache.get(&key("c")),
            Some(MeasuredSize {
                width: 3.0,
                height: 3.0
            })
        );

        cache.invalidate_all();
        assert!(cache.is_empty());
        let stats = cache.stats();
        assert_eq!(stats.len, 0);
        assert_eq!(stats.capacity, 2);
        assert_eq!(stats.hits, 3);
        assert_eq!(stats.misses, 1);
        assert_eq!(stats.evictions, 1);
    }
}
