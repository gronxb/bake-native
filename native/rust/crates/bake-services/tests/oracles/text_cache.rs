//! Reference LRU oracle for [`TextMeasureCache`].

use bake_services::{MeasuredSize, TextCacheStats, TextMeasureCache, TextMeasureKey};

use super::Rng;

struct RefLru {
    capacity: usize,
    entries: Vec<(TextMeasureKey, MeasuredSize)>, // index 0 = MRU, last = LRU
    hits: u64,
    misses: u64,
    evictions: u64,
}

impl RefLru {
    fn new(capacity: usize) -> Self {
        Self {
            capacity,
            entries: Vec::new(),
            hits: 0,
            misses: 0,
            evictions: 0,
        }
    }

    fn get(&mut self, key: &TextMeasureKey) -> Option<MeasuredSize> {
        if let Some(pos) = self.entries.iter().position(|(k, _)| k == key) {
            self.hits += 1;
            let item = self.entries.remove(pos);
            let val = item.1;
            self.entries.insert(0, item);
            Some(val)
        } else {
            self.misses += 1;
            None
        }
    }

    fn insert(&mut self, key: TextMeasureKey, size: MeasuredSize) {
        if self.capacity == 0 {
            return;
        }
        if let Some(pos) = self.entries.iter().position(|(k, _)| k == &key) {
            self.entries.remove(pos);
            self.entries.insert(0, (key, size));
            return;
        }
        if self.entries.len() == self.capacity {
            self.entries.pop();
            self.evictions += 1;
        }
        self.entries.insert(0, (key, size));
    }

    fn invalidate_all(&mut self) {
        self.entries.clear();
    }

    fn stats(&self) -> TextCacheStats {
        TextCacheStats {
            hits: self.hits,
            misses: self.misses,
            evictions: self.evictions,
            len: self.entries.len(),
            capacity: self.capacity,
        }
    }
}

fn gen_text_key(rng: &mut Rng, key_space: usize) -> TextMeasureKey {
    let idx = rng.range(key_space);
    let neg_zero = if rng.range(2) == 0 { -0.0 } else { 0.0 };
    let nan_variant = if rng.range(2) == 0 {
        f32::NAN
    } else {
        f32::from_bits(0x7fc0_0abc)
    };
    let max_width = if idx.is_multiple_of(5) {
        nan_variant
    } else {
        (idx as f32) * 10.0 + neg_zero
    };
    TextMeasureKey::new(
        format!("txt_{}", idx % 11),
        if idx.is_multiple_of(2) {
            "Inter"
        } else {
            "Mono"
        },
        12.0 + (idx % 4) as f32 + neg_zero,
        400 + ((idx % 3) as u16) * 100,
        idx.is_multiple_of(3),
        (idx % 4) as u8,
        max_width,
        neg_zero,
        1.25,
        2.0,
    )
}

#[test]
fn text_measure_cache_matches_reference_lru() {
    let mut rng = Rng::new(0xBA4E_7E57_0001);
    for capacity in [0usize, 1, 2, 4, 16] {
        let mut sut = TextMeasureCache::new(capacity);
        let mut model = RefLru::new(capacity);
        let key_space = (capacity * 2).max(6);

        for step in 0..600 {
            let key = gen_text_key(&mut rng, key_space);
            match rng.range(20) {
                0..=7 => {
                    assert_eq!(sut.get(&key), model.get(&key), "cap={capacity} step={step}");
                }
                8..=13 => {
                    let size = MeasuredSize {
                        width: (step % 200) as f32,
                        height: (step % 50) as f32,
                    };
                    sut.insert(key.clone(), size);
                    model.insert(key, size);
                }
                14..=18 => {
                    let size = MeasuredSize {
                        width: (step % 300) as f32,
                        height: 24.0,
                    };
                    let mut sut_called = false;
                    let sut_res = sut.get_or_measure(key.clone(), || {
                        sut_called = true;
                        size
                    });
                    let mut model_called = false;
                    let model_res = match model.get(&key) {
                        Some(v) => v,
                        None => {
                            model_called = true;
                            model.insert(key, size);
                            size
                        }
                    };
                    assert_eq!(sut_res, model_res);
                    assert_eq!(sut_called, model_called);
                }
                _ => {
                    sut.invalidate_all();
                    model.invalidate_all();
                }
            }
            assert_eq!(sut.stats(), model.stats(), "cap={capacity} step={step}");
            assert_eq!(sut.len(), model.entries.len());
            assert_eq!(sut.is_empty(), model.entries.is_empty());
        }
    }
}
