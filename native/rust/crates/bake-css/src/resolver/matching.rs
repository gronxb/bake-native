//! Selector matching, container-query checks, structural detection, and ancestor Bloom filter.

use std::sync::Arc;

use crate::element::El;
use crate::fxhash::fnv;
use crate::media;
use crate::selectors::{self, Combinator, ComplexSelector, PseudoClass};
use crate::types::CssElement;

use super::{CACHE_LIMIT, Entry, Match, Signature, StyleResolver};

pub(crate) fn is_structural(sel: &ComplexSelector) -> bool {
    if sel.combinators.iter().any(|c| matches!(c, Combinator::NextSibling | Combinator::SubsequentSibling)) {
        return true;
    }
    for c in &sel.compounds {
        for p in &c.pseudos {
            match p {
                PseudoClass::NthChild { .. } => return true,
                PseudoClass::Not(list) | PseudoClass::Is(list) => {
                    if list.iter().any(is_structural) {
                        return true;
                    }
                }
                _ => {}
            }
        }
    }
    false
}

impl StyleResolver {
    #[inline]
    pub(super) fn containers_match<E: CssElement>(&self, rule_idx: usize, el: &El<E>) -> bool {
        let cs = &self.rules[rule_idx].containers;
        if cs.is_empty() {
            return true;
        }
        cs.iter().all(|cq| {
            el.container_query_size(cq.name.as_deref(), cq.asks_height).is_some_and(|(w, h, both)| {
                media::matches_container(&cq.condition, w, h, both, &self.environment)
            })
        })
    }

    pub(super) fn matched_rules<E: CssElement>(&self, el: &El<E>) -> Vec<Match> {
        self.with_page(|| self.matched_rules_now(el))
    }

    fn matched_rules_now<E: CssElement>(&self, el: &El<E>) -> Vec<Match> {
        #[cfg(not(target_arch = "wasm32"))]
        let t0 = std::time::Instant::now();
        let mut out: Vec<Match> = Vec::new();
        // Single-compound selectors match by signature: memoized for host elements.
        let memo_key = (self.caches.get() && matches!(el, El::Host(_))).then(|| {
            let mut h = fnv(b't', el.tag());
            h = h.rotate_left(5) ^ el.id().map_or(0, |i| fnv(b'#', i));
            for c in el.classes() {
                h = h.rotate_left(5) ^ fnv(b'.', c);
            }
            h
        });
        let signature = |el: &El<E>| Signature {
            tag: el.tag().to_owned(),
            id: el.id().map(str::to_owned),
            classes: el.classes().to_vec(),
        };
        let memo_hit: Option<Arc<[Match]>> = memo_key.and_then(|k| {
            let memo = self.match_memo.borrow();
            let list = memo.get(&k)?;
            let sig = signature(el);
            list.iter().find(|(s, _)| *s == sig).map(|(_, m)| m.clone())
        });
        let mut simple_found: Vec<Match> = Vec::new();
        let mut lists: Vec<&Vec<Entry>> = Vec::new();
        if let Some(id) = el.id()
            && !self.by_id.is_empty()
            && let Some(l) = self.by_id.get(id)
        {
            lists.push(l);
        }
        if !self.by_class.is_empty() {
            let classes = el.classes();
            for (i, c) in classes.iter().enumerate() {
                if classes[..i].contains(c) {
                    continue;
                }
                if let Some(l) = self.by_class.get(c.as_str()) {
                    lists.push(l);
                }
            }
        }
        if let Some(l) = self.by_tag.get(el.tag()) {
            lists.push(l);
        }
        if !self.universal.is_empty() {
            lists.push(&self.universal);
        }
        // Build the ancestor Bloom filter only when enough candidates can use it.
        let mut with_ancestors = 0;
        for l in &lists {
            for e in l.iter() {
                if !e.ancestor_hashes.is_empty() {
                    with_ancestors += 1;
                }
            }
        }
        let filter = if with_ancestors > 6 { Some(AncestorFilter::new(el)) } else { None };
        let mut tested = 0u64;
        for l in &lists {
            for e in l.iter() {
                if let Some(f) = &filter
                    && !e.ancestor_hashes.is_empty()
                    && !f.may_contain_all(&e.ancestor_hashes)
                {
                    continue;
                }
                if e.simple && memo_hit.is_some() {
                    continue;
                }
                tested += 1;
                if self.containers_match(e.rule, el) && selectors::matches(&e.selector, el) {
                    let m = Match {
                        rule: e.rule,
                        specificity: e.specificity,
                        layer_rank: e.layer_rank,
                        user_agent: e.user_agent,
                    };
                    if e.simple && memo_key.is_some() {
                        simple_found.push(m);
                    }
                    out.push(m);
                }
            }
        }
        match (&memo_hit, memo_key) {
            (Some(hit), _) => out.extend(hit.iter().copied()),
            (None, Some(k)) => {
                let mut memo = self.match_memo.borrow_mut();
                if memo.len() >= CACHE_LIMIT {
                    memo.clear();
                }
                memo.entry(k).or_default().push((signature(el), simple_found.into()));
            }
            (None, None) => {}
        }
        self.count(|c| {
            c.match_passes += 1;
            c.selectors_tested += tested;
            c.memo_hits += u64::from(memo_hit.is_some());
            #[cfg(not(target_arch = "wasm32"))]
            {
                c.match_ns += t0.elapsed().as_nanos() as u64;
            }
        });
        out.sort_by(|a, b| {
            b.user_agent
                .cmp(&a.user_agent)
                .then(a.layer_rank.cmp(&b.layer_rank))
                .then(a.specificity.cmp(&b.specificity))
                .then(a.rule.cmp(&b.rule))
        });
        out
    }
}

// MARK: - Ancestor Bloom filter

struct AncestorFilter {
    bits: [u64; 4],
}

fn hash_tag(tag: &str) -> u64 {
    fnv(b'<', tag)
}
fn hash_id(id: &str) -> u64 {
    fnv(b'#', id)
}
fn hash_cls(cls: &str) -> u64 {
    fnv(0, cls)
}

impl AncestorFilter {
    fn new<E: CssElement>(el: &El<E>) -> Self {
        let mut f = AncestorFilter { bits: [0; 4] };
        let mut cur = el.parent();
        while let Some(p) = cur {
            f.insert(hash_tag(p.tag()));
            if let Some(id) = p.id() {
                f.insert(hash_id(id));
            }
            for c in p.classes() {
                f.insert(hash_cls(c));
            }
            cur = p.parent();
        }
        f
    }
    #[inline]
    fn set(&mut self, bit: u64) {
        self.bits[(bit >> 6) as usize & 3] |= 1u64 << (bit & 63);
    }
    #[inline]
    fn test(&self, bit: u64) -> bool {
        self.bits[(bit >> 6) as usize & 3] & (1u64 << (bit & 63)) != 0
    }
    fn insert(&mut self, h: u64) {
        self.set(h & 255);
        self.set((h >> 8) & 255);
    }
    fn may_contain(&self, h: u64) -> bool {
        self.test(h & 255) && self.test((h >> 8) & 255)
    }
    fn may_contain_all(&self, hs: &[u64]) -> bool {
        hs.iter().all(|&h| self.may_contain(h))
    }
}

/// Hashes of compounds that must be ancestors of the subject (those followed by a child or
/// descendant combinator).
pub(super) fn required_hashes(sel: &ComplexSelector) -> Vec<u64> {
    let mut out = Vec::new();
    for (i, comb) in sel.combinators.iter().enumerate() {
        if !matches!(comb, Combinator::Child | Combinator::Descendant) {
            continue;
        }
        let c = &sel.compounds[i];
        if let Some(id) = &c.id {
            out.push(hash_id(id));
        }
        for cls in &c.classes {
            out.push(hash_cls(cls));
        }
        if let Some(t) = &c.tag
            && c.id.is_none()
            && c.classes.is_empty()
        {
            out.push(hash_tag(t));
        }
    }
    out.truncate(4);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ancestor_filter_inserts_and_tests_hashes() {
        let mut filter = AncestorFilter { bits: [0; 4] };
        let h_tag = hash_tag("section");
        let h_id = hash_id("main");
        let h_cls = hash_cls("card");
        let h_absent = hash_cls("not-inserted-xyz");
        filter.insert(h_tag);
        filter.insert(h_id);
        filter.insert(h_cls);

        assert!(filter.may_contain_all(&[h_tag, h_id, h_cls]));
        assert!(!filter.may_contain(h_absent));
    }

    #[test]
    fn required_hashes_collects_ancestor_combinators_only_and_caps_at_four() {
        let sel = selectors::parse_list("#root .a.b.c.d > span", false).unwrap().pop().unwrap();
        let hs = required_hashes(&sel);
        assert_eq!(hs.len(), 4);
        assert_eq!(hs[0], hash_id("root"));
        assert_eq!(hs[1], hash_cls("a"));

        let sibling = selectors::parse_list(".prev + .next", false).unwrap().pop().unwrap();
        assert!(required_hashes(&sibling).is_empty());
    }

    #[test]
    fn is_structural_detects_siblings_nth_child_and_nested_not() {
        let plain = selectors::parse_list("div > .card", false).unwrap().pop().unwrap();
        let sibling = selectors::parse_list("h1 + p", false).unwrap().pop().unwrap();
        let nth = selectors::parse_list("li:nth-child(2n)", false).unwrap().pop().unwrap();
        let nested = selectors::parse_list("li:not(:first-child)", false).unwrap().pop().unwrap();

        assert!(!is_structural(&plain));
        assert!(is_structural(&sibling));
        assert!(is_structural(&nth));
        assert!(is_structural(&nested));
    }
}
