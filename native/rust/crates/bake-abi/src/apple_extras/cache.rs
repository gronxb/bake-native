//! Per-document diffing caches for Apple CSS extras, backdrop blur, and inline fragments.

use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, OnceLock};

use bake_core::node::InlineFragment;
use bake_core::paint_effects::BoxEffectSpec;

use super::mask::CachedMaskKey;

#[derive(Clone, PartialEq)]
pub(super) struct CachedEffectsKey {
    pub spec: BoxEffectSpec,
    pub dpr_bits: u32,
    pub suppress_children: bool,
}

#[derive(Clone, PartialEq, Eq)]
pub(super) struct CachedTextExtras {
    pub font_family_csv: String,
    pub font_synthesis: u8,
    pub text_shadow_spec: String,
    pub font_variant_numeric: u8,
    pub underline_offset_bits: Option<u32>,
    pub placeholder_color_argb: Option<u32>,
}

#[derive(Default)]
pub(super) struct DocExtrasCache {
    pub effects: HashMap<usize, CachedEffectsKey>,
    pub text_extras: HashMap<usize, CachedTextExtras>,
    pub backdrop_blurs: HashMap<usize, u32>,
    pub inline_fragments: HashMap<usize, Vec<InlineFragment>>,
    pub masks: HashMap<usize, CachedMaskKey>,
}

pub(super) fn doc_caches() -> &'static Mutex<HashMap<usize, DocExtrasCache>> {
    static CACHES: OnceLock<Mutex<HashMap<usize, DocExtrasCache>>> = OnceLock::new();
    CACHES.get_or_init(|| Mutex::new(HashMap::new()))
}

pub(super) fn prune_stale_keys<V>(map: &mut HashMap<usize, V>, visited: &HashSet<usize>) {
    let stale: Vec<usize> = map
        .keys()
        .copied()
        .filter(|k| !visited.contains(k))
        .collect();
    for k in stale {
        map.remove(&k);
    }
}

pub(super) fn release_doc_cache(doc_key: usize) {
    if let Ok(mut map) = doc_caches().lock() {
        map.remove(&doc_key);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prunes_only_unvisited_keys() {
        let mut map: HashMap<usize, u32> = HashMap::from([(1, 10), (2, 20), (3, 30)]);
        let visited: HashSet<usize> = HashSet::from([2, 99]);
        prune_stale_keys(&mut map, &visited);
        assert_eq!(map.len(), 1);
        assert_eq!(map.get(&2), Some(&20));
    }

    #[test]
    fn releases_doc_cache_entry_by_key() {
        let key = 0xDEAD_BEEF_usize;
        {
            let mut map = doc_caches().lock().unwrap();
            let entry = map.entry(key).or_default();
            entry.backdrop_blurs.insert(42, 4.0f32.to_bits());
        }
        release_doc_cache(key);
        let map = doc_caches().lock().unwrap();
        assert!(!map.contains_key(&key));
    }
}
