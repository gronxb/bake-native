//! Cascade and computed values (port of `Cascade/StyleResolver.swift`).

use std::cell::{OnceCell, RefCell};
use std::collections::HashMap;
use std::cell::Cell;
use std::sync::Arc;

use crate::colors::{self, system_color};
use crate::computed::ComputedStyle;
use crate::element::{El, NoElement, Page};
use crate::fxhash::{FxHashMap, fnv};
use crate::gradients;
use crate::inline::{self, InlineValue};
use crate::invalidation::InvalidationIndex;
use crate::lengths::{self, LenCtx, LenSpec};
use crate::media;
use crate::motion::{self, AnimationSpec, KeyframeValues, KeyframesRule, TimingFunction, TransitionSpec};
use crate::properties::{self, FontSizeSpec, LineHeightSpec, Prop, Spec, WeightSpec, Wide, grid_resolve};
use crate::selectors::{self, Combinator, ComplexSelector, PseudoClass, PseudoElement};
use crate::shorthands::{self, DeclValue, Declaration};
use crate::stylesheet::{self, Origin, StyleSheet};
use crate::text::{self, parse_double, smax, smin};
use crate::types::*;

#[derive(Clone)]
struct ActiveRule {
    /// Range into `decls`.
    start: usize,
    end: usize,
    containers: Vec<crate::media::ContainerQuery>,
}

struct Entry {
    rule: usize,
    selector: Arc<ComplexSelector>,
    specificity: i64,
    user_agent: bool,
    /// Hashes of ids/classes/tags that must appear on some ancestor (Bloom-filter fast reject).
    ancestor_hashes: Vec<u64>,
    /// One compound without attributes or pseudo-classes: matches by the subject's tag / id /
    /// classes alone (memoized per [`Signature`]).
    simple: bool,
}

#[derive(Clone, Copy)]
struct Match {
    rule: usize,
    specificity: i64,
    user_agent: bool,
}

type Expansion = Arc<Vec<(Prop, String, Option<Spec>)>>;

/// Work counters of one resolver (deterministic: what the style phase did, not how long it
/// took). Read with [`StyleResolver::counters`].
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct ResolverCounters {
    /// `compute` runs (cascade + computed values), synthetic document chain included.
    pub computes: u64,
    /// Selector matching passes (one per `compute`, or a memo miss).
    pub match_passes: u64,
    /// Candidate selectors tested against an element.
    pub selectors_tested: u64,
    /// Matches of single-compound selectors taken from the signature memo.
    pub memo_hits: u64,
    /// Styles shared from an element with the same matched rules and parent (no cascade).
    pub shared: u64,
    /// Time spent in selector matching, ns (the ceiling of what precomputed matches can save).
    pub match_ns: u64,
    /// Inline `transform` changes applied to the previous style without a cascade
    /// ([`StyleResolver::with_inline_transform`]).
    pub inline_transforms: u64,
}

/// What single-compound selectors (`tag`, `.a.b`, `#id`) can test: an element's tag, id and
/// classes. Elements with the same signature match the same such selectors.
#[derive(Clone, PartialEq, Eq)]
struct Signature {
    tag: String,
    id: Option<String>,
    classes: Vec<String>,
}

/// Style-sharing key: everything `compute` reads besides the parent's values (inline styles
/// and presentation hints are never shared).
#[derive(Clone, PartialEq, Eq, Hash)]
struct ShareKey {
    /// The parent `Arc` (kept alive by the entry, so the address is never reused meanwhile).
    parent: usize,
    native_control: bool,
    rules: Box<[u32]>,
}

struct Shared {
    _parent: Arc<ComputedStyle>,
    style: Arc<ComputedStyle>,
    reads_parent: bool,
}

/// Entries kept before a cache starts over (bounded memory; a miss only costs a cascade).
const CACHE_LIMIT: usize = 4096;
/// Style-sharing entries before the first sweep of unreachable ones.
const SHARE_SWEEP_MIN: usize = 256;

/// Matches elements against stylesheets and computes `ComputedStyle`s.
///
/// Not thread-safe (lazy caches); create one per environment (color scheme / viewport) change.
pub struct StyleResolver {
    pub environment: MediaEnvironment,
    rules: Vec<ActiveRule>,
    decls: Vec<Declaration>,
    /// `@keyframes` by name (a later sheet's rule wins).
    keyframes: FxHashMap<String, KeyframesRule>,
    /// Parallel to `decls`: true for user-agent declarations.
    decl_user_agent: Vec<bool>,
    by_id: FxHashMap<String, Vec<Entry>>,
    by_class: FxHashMap<String, Vec<Entry>>,
    by_tag: FxHashMap<String, Vec<Entry>>,
    universal: Vec<Entry>,
    /// Rules whose subject is a `::before` / `::after` (never matched against the
    /// element itself; [`Self::resolve_pseudo`] tests them all).
    pseudo_entries: Vec<(PseudoElement, Entry)>,
    initial: ComputedStyle,
    /// True when an active rule's match depends on an element's siblings or position
    /// (`+`, `~`, `:nth-*`, `:first/last/only-*`): then a change to a child list can restyle
    /// every child of that parent, not only the inserted ones.
    pub has_structural_selectors: bool,
    /// True when any active rule is inside an `@container` query block.
    pub has_container_queries: bool,
    html_style: OnceCell<ComputedStyle>,
    body_style: OnceCell<ComputedStyle>,
    /// What JS set on html and body ([`Self::set_page`]): their selectors match it, and
    /// [`Self::page_styles`] cascades their inline styles.
    page: RefCell<Option<Arc<Page>>>,
    root_style: OnceCell<ComputedStyle>,
    /// Some rule (author or user agent) declares `transform` ([`Self::with_inline_transform`]).
    declares_transform: OnceCell<bool>,
    important_opacity: bool,
    parse_cache: RefCell<FxHashMap<(usize, String), Option<Spec>>>,
    expand_cache: RefCell<FxHashMap<String, Expansion>>,
    counters: Cell<ResolverCounters>,
    invalidation: InvalidationIndex,
    /// Set by `apply_wide` when a cascade copies a non-inherited property from the parent.
    read_parent_box: Cell<bool>,
    read_safe_area: Cell<bool>,
    /// False: no memo, no sharing (the verify oracle's original path).
    caches: Cell<bool>,
    /// Single-compound matches by signature hash.
    match_memo: RefCell<FxHashMap<u64, Vec<(Signature, Arc<[Match]>)>>>,
    share: RefCell<FxHashMap<ShareKey, Shared>>,
    /// `share` size at which unreachable entries are swept.
    share_sweep_at: Cell<usize>,
}

fn is_structural(sel: &ComplexSelector) -> bool {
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

const EMPTY: i64 = i64::MIN;

/// Per-element cascade state shared by the lookups of one `compute`.
struct Cascade<'a> {
    slots: Vec<i64>,
    /// The slots hold inline-logical declarations at their rtl side.
    flipped: bool,
    local: &'a [Declaration],
    declared: HashMap<String, String>,
    /// Raw pending shorthand value -> expansion (after var substitution).
    pending_local: FxHashMap<String, (&'static str, Expansion)>,
}

impl StyleResolver {
    pub fn new(sheets: &[&StyleSheet], environment: MediaEnvironment) -> StyleResolver {
        Self::with_user_agent(StyleSheet::user_agent(), sheets, environment)
    }

    /// [`StyleResolver::new`] with another user-agent sheet in place of [`USER_AGENT_CSS`]
    /// (the golden tests replay the WebKit sheet the frozen Swift engine had).
    ///
    /// [`USER_AGENT_CSS`]: crate::USER_AGENT_CSS
    #[doc(hidden)]
    pub fn with_user_agent(ua: &StyleSheet, sheets: &[&StyleSheet], environment: MediaEnvironment) -> StyleResolver {
        let mut ini = ComputedStyle::default();
        ini.font_size = environment.root_font_size;
        ini.border_width = Edges::all(3.0); // `medium`; zeroed in post-processing while border-style is none
        let mut r = StyleResolver {
            environment,
            rules: Vec::new(),
            decls: Vec::new(),
            keyframes: FxHashMap::default(),
            decl_user_agent: Vec::new(),
            by_id: FxHashMap::default(),
            by_class: FxHashMap::default(),
            by_tag: FxHashMap::default(),
            universal: Vec::new(),
            pseudo_entries: Vec::new(),
            initial: ini,
            has_structural_selectors: false,
            has_container_queries: false,
            html_style: OnceCell::new(),
            body_style: OnceCell::new(),
            page: RefCell::new(None),
            root_style: OnceCell::new(),
            declares_transform: OnceCell::new(),
            important_opacity: false,
            parse_cache: RefCell::new(FxHashMap::default()),
            expand_cache: RefCell::new(FxHashMap::default()),
            counters: Cell::new(ResolverCounters::default()),
            invalidation: InvalidationIndex::default(),
            read_parent_box: Cell::new(false),
            read_safe_area: Cell::new(false),
            caches: Cell::new(true),
            match_memo: RefCell::new(FxHashMap::default()),
            share: RefCell::new(FxHashMap::default()),
            share_sweep_at: Cell::new(SHARE_SWEEP_MIN),
        };
        let mut all: Vec<&StyleSheet> = vec![ua];
        all.extend(sheets.iter().copied().filter(|s| !std::ptr::eq(*s, ua)));
        for sheet in all {
            for k in &sheet.keyframes {
                r.keyframes.insert(k.name.clone(), k.clone());
            }
            let ua = sheet.origin == Origin::UserAgent;
            for rule in &sheet.rules {
                if !rule.media.iter().all(|m| media::matches(m, &environment)) {
                    continue;
                }
                let ri = r.rules.len();
                let start = r.decls.len();
                r.important_opacity |= rule.declarations.iter().any(|d| d.prop == Some(Prop::Opacity) && d.important);
                r.decls.extend(rule.declarations.iter().cloned());
                r.decl_user_agent.extend(std::iter::repeat_n(ua, rule.declarations.len()));
                if !rule.containers.is_empty() {
                    r.has_container_queries = true;
                }
                r.rules.push(ActiveRule { start, end: r.decls.len(), containers: rule.containers.clone() });
                for sel in &rule.selectors {
                    if sel.compounds.iter().any(|c| c.never_matches) {
                        continue;
                    }
                    if !ua && is_structural(sel) {
                        r.has_structural_selectors = true;
                    }
                    r.invalidation.add(sel);
                    let e = Entry {
                        rule: ri,
                        selector: Arc::new(sel.clone()),
                        specificity: sel.specificity,
                        user_agent: ua,
                        ancestor_hashes: required_hashes(sel),
                        simple: rule.containers.is_empty()
                            && sel.compounds.len() == 1
                            && sel.compounds[0].attrs.is_empty()
                            && sel.compounds[0].pseudos.is_empty(),
                    };
                    let subject = sel.subject();
                    if let Some(pe) = subject.pseudo_element {
                        r.pseudo_entries.push((pe, e));
                    } else if let Some(id) = &subject.id {
                        r.by_id.entry(id.clone()).or_default().push(e);
                    } else if let Some(c) = subject.classes.first() {
                        r.by_class.entry(c.clone()).or_default().push(e);
                    } else if let Some(t) = &subject.tag {
                        r.by_tag.entry(t.clone()).or_default().push(e);
                    } else {
                        r.universal.push(e);
                    }
                }
            }
        }
        r
    }

    /// True when any active rule is gated by an `@container` query.
    pub fn has_container_queries(&self) -> bool {
        self.has_container_queries
    }

    /// True once a computed value or keyframe has consulted this resolver's safe area.
    pub fn reads_safe_area(&self) -> bool {
        self.read_safe_area.get()
    }

    #[inline]
    fn containers_match<E: CssElement>(&self, rule_idx: usize, el: &El<E>) -> bool {
        let cs = &self.rules[rule_idx].containers;
        if cs.is_empty() {
            return true;
        }
        cs.iter().all(|cq| {
            el.container_query_size(cq.name.as_deref()).is_some_and(|(w, h, both)| {
                media::matches_container(&cq.condition, w, h, both, &self.environment)
            })
        })
    }

    /// True when some active rule styles a `::before` / `::after`.
    pub fn has_pseudo_rules(&self) -> bool {
        !self.pseudo_entries.is_empty()
    }

    /// The computed style of `element`'s pseudo-element `pe`, inheriting from the
    /// element's own computed `style`; None when no rule styles it (it is not generated). The
    /// element's presentation hints and inline style do not apply to it.
    pub fn resolve_pseudo<E: CssElement>(&self, element: &E, pe: PseudoElement, style: &ComputedStyle) -> Option<ComputedStyle> {
        if self.pseudo_entries.is_empty() {
            return None;
        }
        self.html_style();
        let el = El::Host(element.clone());
        let mut matched: Vec<Match> = self.with_page(|| {
            self.pseudo_entries
                .iter()
                .filter(|(p, e)| *p == pe && self.containers_match(e.rule, &el) && selectors::matches(&e.selector, &el))
                .map(|(_, e)| Match { rule: e.rule, specificity: e.specificity, user_agent: e.user_agent })
                .collect()
        });
        if matched.is_empty() {
            return None;
        }
        matched.sort_by(|a, b| {
            b.user_agent.cmp(&a.user_agent).then(a.specificity.cmp(&b.specificity)).then(a.rule.cmp(&b.rule))
        });
        Some(self.compute_matched_ex(&el, matched, &[], Some(style), true))
    }

    /// What a change to one element can do to others' styles (incremental restyle).
    pub fn invalidation(&self) -> &InvalidationIndex {
        &self.invalidation
    }

    /// Turns the match memo and style sharing off (on by default): every element is matched
    /// and cascaded on its own, the original path a verify pass compares with.
    pub fn without_caches(self) -> StyleResolver {
        self.caches.set(false);
        self
    }

    /// Computed style for a host `element` without inline styles under `parent`, shared with
    /// any earlier element of this resolver with the same matched rules, native-control state
    /// and parent `Arc` (1,000 identical rows cascade once). Also reports, as
    /// [`Self::resolve_reporting`], whether it copies a non-inherited parent property.
    pub fn resolve_shared<E: CssElement>(&self, element: &E, parent: &Arc<ComputedStyle>) -> (Arc<ComputedStyle>, bool) {
        self.html_style();
        let el = El::Host(element.clone());
        if !self.caches.get() || inline::may_have_presentation_hints(el.tag()) {
            self.read_parent_box.set(false);
            let s = self.compute(&el, &[], Some(parent));
            return (Arc::new(s), self.read_parent_box.replace(false));
        }
        let matched = self.matched_rules(&el);
        let key = ShareKey {
            parent: Arc::as_ptr(parent) as usize,
            native_control: has_native_control(&el),
            rules: matched.iter().map(|m| m.rule as u32).collect(),
        };
        if let Some(s) = self.share.borrow().get(&key) {
            self.count(|c| c.shared += 1);
            return (s.style.clone(), s.reads_parent);
        }
        self.read_parent_box.set(false);
        let style = Arc::new(self.compute_matched(&el, matched, &[], Some(parent)));
        let reads_parent = self.read_parent_box.replace(false);
        let mut share = self.share.borrow_mut();
        if share.len() >= self.share_sweep_at.get() {
            // An entry whose parent style nothing outside the cache holds can never match
            // again (keys name the parent by address and the entry keeps it alive): drop those
            // first, so the styles of rows that scrolled away go with them. The cache's own
            // references are every entry naming that parent plus the entry that produced it
            // (its style); dropping an entry can free the next level, so repeat while
            // something went (a pass per tree level at most). Amortized: the next sweep waits
            // until the cache doubles again.
            loop {
                let before = share.len();
                let mut inner: FxHashMap<usize, usize> = FxHashMap::default();
                for (k, s) in share.iter() {
                    *inner.entry(k.parent).or_default() += 1;
                    *inner.entry(Arc::as_ptr(&s.style) as usize).or_default() += 1;
                }
                share.retain(|k, s| Arc::strong_count(&s._parent) > inner.get(&k.parent).copied().unwrap_or(0));
                if share.len() == before {
                    break;
                }
            }
            if share.len() >= CACHE_LIMIT {
                share.clear();
            }
            self.share_sweep_at.set((share.len() * 2).max(SHARE_SWEEP_MIN));
        }
        share.insert(key, Shared { _parent: parent.clone(), style: style.clone(), reads_parent });
        (style, reads_parent)
    }

    /// Entries in the lazy caches: (parse, expand, match memo, share) (inspect `memory`).
    pub fn cache_lens(&self) -> [usize; 4] {
        [
            self.parse_cache.borrow().len(),
            self.expand_cache.borrow().len(),
            self.match_memo.borrow().values().map(Vec::len).sum(),
            self.share.borrow().len(),
        ]
    }

    /// What this resolver has done so far.
    pub fn counters(&self) -> ResolverCounters {
        self.counters.get()
    }

    fn count(&self, f: impl FnOnce(&mut ResolverCounters)) {
        let mut c = self.counters.get();
        f(&mut c);
        self.counters.set(c);
    }

    /// Number of active (media-matching) rules, including the UA sheet.
    pub fn active_rule_count(&self) -> usize {
        self.rules.len()
    }

    /// Computed styles of the synthetic document chain `<html><body><div id="root">`.
    pub fn html_style(&self) -> &ComputedStyle {
        self.html_style.get_or_init(|| self.compute::<NoElement>(&El::Html(None), &[], None))
    }
    pub fn body_style(&self) -> &ComputedStyle {
        if let Some(s) = self.body_style.get() {
            return s;
        }
        let parent = self.html_style();
        self.body_style.get_or_init(|| self.compute::<NoElement>(&El::Body(None), &[], Some(parent)))
    }
    pub fn root_style(&self) -> &ComputedStyle {
        if let Some(s) = self.root_style.get() {
            return s;
        }
        let parent = self.body_style();
        self.root_style.get_or_init(|| self.compute::<NoElement>(&El::Root(None), &[], Some(parent)))
    }

    /// What the browser paints behind everything: html's background, else body's (propagated),
    /// else the UA canvas color for the root color-scheme.
    pub fn canvas_background(&self) -> Rgba {
        Self::canvas_of(self.html_style(), self.body_style())
    }

    /// [`Self::canvas_background`] for these html and body styles.
    pub fn canvas_of(html: &ComputedStyle, body: &ComputedStyle) -> Rgba {
        let painted = |c: Option<Rgba>| c.filter(|c| c.a > 0.0);
        painted(html.background_color)
            .or(painted(body.background_color))
            .unwrap_or_else(|| html.canvas_color())
    }

    /// Sets what JS set on html and body (`document.documentElement` / `document.body`: classes,
    /// attributes, inline style). Host elements' selectors see it in their ancestor chain from the
    /// next match on; [`Self::page_styles`] cascades it. None (or an empty page): the plain
    /// synthetic elements.
    pub fn set_page(&self, page: Option<Arc<Page>>) {
        *self.page.borrow_mut() = page.filter(|p| **p != Page::default());
    }

    /// The html, body and `#root` styles for the page JS set ([`Self::set_page`]); the cached
    /// [`Self::html_style`] ones when it set nothing.
    pub fn page_styles(&self) -> (ComputedStyle, ComputedStyle, ComputedStyle) {
        let Some(page) = self.page.borrow().clone() else {
            return (self.html_style().clone(), self.body_style().clone(), self.root_style().clone());
        };
        crate::element::with_page(Some(page.clone()), || {
            let html = self.compute::<NoElement>(&El::Html(Some(page.clone())), &inline::declarations(&page.html.style), None);
            let body = self.compute::<NoElement>(&El::Body(Some(page.clone())), &inline::declarations(&page.body.style), Some(&html));
            let root = self.compute::<NoElement>(&El::Root(Some(page.clone())), &[], Some(&body));
            (html, body, root)
        })
    }

    /// Runs `f` with this resolver's page above every host element's top node.
    fn with_page<T>(&self, f: impl FnOnce() -> T) -> T {
        let page = self.page.borrow().clone();
        if page.is_none() {
            return f();
        }
        crate::element::with_page(page, f)
    }

    /// Computed style for `element`. `parent` is the parent's computed style (the app's top node
    /// passes `root_style()`). `inline` is the Octane `style` prop: camelCase keys.
    pub fn resolve<E: CssElement, K: AsRef<str>>(
        &self,
        element: &E,
        inline: Option<&[(K, InlineValue)]>,
        parent: Option<&ComputedStyle>,
    ) -> ComputedStyle {
        let decls = inline.map(inline::declarations).unwrap_or_default();
        self.compute(&El::Host(element.clone()), &decls, parent)
    }

    /// [`Self::resolve`], and whether the style copies a non-inherited property from `parent`
    /// (an explicit `inherit`): then a parent change outside
    /// [`ComputedStyle::same_for_children`] can change it.
    pub fn resolve_reporting<E: CssElement, K: AsRef<str>>(
        &self,
        element: &E,
        inline: Option<&[(K, InlineValue)]>,
        parent: Option<&ComputedStyle>,
    ) -> (ComputedStyle, bool) {
        // The page chain may cascade (once) inside `compute`: settle it first.
        self.html_style();
        self.read_parent_box.set(false);
        let s = self.resolve(element, inline, parent);
        (s, self.read_parent_box.replace(false))
    }

    /// `old`, this element's computed style from this resolver (same parent, same matched
    /// rules), with its inline `transform` now `value`, without a cascade: the commit of a loop
    /// that moves views by their inline transform alone. `None` when only a cascade gives the
    /// answer: a rule (author or user agent) declares `transform`, or the value is a CSS-wide
    /// keyword, uses `var()` / `env()` / `attr()`, is `!important` or is invalid. The value
    /// computes as in the cascade (`resolve_motion`): lengths against the element's font size,
    /// the root's and the viewport. The value is parsed once (the cascade validates it, then
    /// computes it: twice).
    pub fn with_inline_transform(&self, old: &ComputedStyle, value: &str) -> Option<ComputedStyle> {
        let (ops, raw) = self.inline_transform_ops(old, value)?;
        Some(self.patch_transform(old, ops, raw))
    }

    /// What the inline `transform` `value` computes to on the element whose style is `old`, and
    /// the text the cascade would declare for it: the two arguments of
    /// [`Self::patch_inline_transform_ops`], which then is [`Self::with_inline_transform`] in
    /// place. `None`: only a cascade gives the answer (see [`Self::with_inline_transform`]).
    pub fn inline_transform_ops<'v>(&self, old: &ComputedStyle, value: &'v str) -> Option<(Vec<motion::TransformOp>, &'v str)> {
        if self.declares_transform() {
            return None;
        }
        if ["var(", "env(", "attr("].iter().any(|f| text::contains_lower(value, f)) {
            return None;
        }
        // The declaration the cascade would read (`inline::declarations`): the trimmed value, not
        // important; a CSS-wide keyword or an invalid value is no transform list.
        let (raw, important) = stylesheet::split_important(text::trim(value));
        let raw = text::trim(raw);
        if important || raw.is_empty() {
            return None;
        }
        let ctx = LenCtx {
            em: old.font_size,
            rem: self.html_style().font_size,
            vw: self.environment.viewport_width,
            vh: self.environment.viewport_height,
        };
        let ops = motion::transform(raw, &|t| lengths::lin(t).map(|l| ctx.length_lin(&l)))?;
        Some((ops, raw))
    }

    /// [`Self::with_inline_transform`] for a value already computed: `ops` are what `text` (a
    /// plain transform list of px lengths, degrees and numbers, as a numeric transform prints;
    /// bake-document `Transform::text`) computes to. None when a rule declares `transform`.
    pub fn with_inline_transform_ops(&self, old: &ComputedStyle, ops: Vec<motion::TransformOp>, text: &str) -> Option<ComputedStyle> {
        if self.declares_transform() {
            return None;
        }
        Some(self.patch_transform(old, ops, text))
    }

    /// Some rule (author or user agent) declares `transform`: an inline value may lose to it, so
    /// it is not patched in ([`Self::with_inline_transform`]).
    pub fn declares_inline_transform_rule(&self) -> bool {
        self.declares_transform()
    }

    /// Some rule (author or user agent) declares `transform`: an inline value may lose to it.
    fn declares_transform(&self) -> bool {
        *self.declares_transform.get_or_init(|| self.decls.iter().any(|d| d.prop == Some(Prop::Transform)))
    }

    /// Replace a numeric inline opacity when matching and cascade cannot change its answer.
    pub fn with_inline_opacity(&self, old: &ComputedStyle, value: f64) -> Option<ComputedStyle> {
        if self.important_opacity || self.invalidation.reads_inline_style || !(0.0..=1.0).contains(&value) {
            return None;
        }
        let declared = text::format_number(value);
        let mut style = old.clone();
        style.opacity = parse_double(&declared)?;
        style.declared.insert("opacity".to_owned(), declared);
        Some(style)
    }

    /// [`Self::with_inline_transform_ops`] in place: `style` gets the new transform (false, and
    /// `style` untouched, when a rule declares `transform`). With `Arc::make_mut` on a style no
    /// one else holds, nothing is copied.
    pub fn patch_inline_transform_ops(&self, style: &mut ComputedStyle, ops: Vec<motion::TransformOp>, text: &str) -> bool {
        if self.declares_transform() {
            return false;
        }
        style.set_own_transform(ops);
        style.declared.set_transform(text);
        self.count(|c| c.inline_transforms += 1);
        true
    }

    fn patch_transform(&self, old: &ComputedStyle, ops: Vec<motion::TransformOp>, declared: &str) -> ComputedStyle {
        let mut s = old.clone();
        s.set_own_transform(ops);
        s.declared.set_transform(declared);
        self.count(|c| c.inline_transforms += 1);
        s
    }

    /// Same as `resolve` but with a CSS `style` attribute string.
    pub fn resolve_style_attribute<E: CssElement>(
        &self,
        element: &E,
        style_attribute: &str,
        parent: Option<&ComputedStyle>,
    ) -> ComputedStyle {
        let decls = stylesheet::parse_declarations(&text::strip_comments(style_attribute));
        self.compute(&El::Host(element.clone()), &decls, parent)
    }

    /// Number of rules (ignoring interaction state) that match `element`. Debug helper.
    pub fn matched_rule_count<E: CssElement>(&self, element: &E) -> usize {
        self.matched_rules(&El::Host(element.clone())).len()
    }

    // MARK: - Matching

    fn matched_rules<E: CssElement>(&self, el: &El<E>) -> Vec<Match> {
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
                    let m = Match { rule: e.rule, specificity: e.specificity, user_agent: e.user_agent };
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
            b.user_agent.cmp(&a.user_agent).then(a.specificity.cmp(&b.specificity)).then(a.rule.cmp(&b.rule))
        });
        out
    }

    // MARK: - Cascade + compute

    fn compute<E: CssElement>(
        &self,
        el: &El<E>,
        inline: &[Declaration],
        parent: Option<&ComputedStyle>,
    ) -> ComputedStyle {
        let matched = self.matched_rules(el);
        self.compute_matched(el, matched, inline, parent)
    }

    fn compute_matched<E: CssElement>(
        &self,
        el: &El<E>,
        matched: Vec<Match>,
        inline: &[Declaration],
        parent: Option<&ComputedStyle>,
    ) -> ComputedStyle {
        self.compute_matched_ex(el, matched, inline, parent, false)
    }

    /// `pseudo`: the style of a pseudo-element of `el` (no presentation hints, no control).
    fn compute_matched_ex<E: CssElement>(
        &self,
        el: &El<E>,
        matched: Vec<Match>,
        inline: &[Declaration],
        parent: Option<&ComputedStyle>,
        pseudo: bool,
    ) -> ComputedStyle {
        self.count(|c| c.computes += 1);
        // Slot value: >= 0 index into `decls`; < 0 is -(i + 1) into `local` (hints + inline).
        let mut slots = vec![EMPTY; Prop::COUNT];
        // Ordered (first-declared first) so custom-property resolution is deterministic.
        let mut customs: Vec<(String, String)> = Vec::new();
        let mut local: Vec<Declaration> = Vec::new();
        if !pseudo {
            inline::presentation_hints(el, &mut local);
        }
        let hints_count = local.len();
        local.extend(inline.iter().cloned());

        fn set_custom(customs: &mut Vec<(String, String)>, k: &str, v: &str) {
            if let Some(e) = customs.iter_mut().find(|(n, _)| n == k) {
                e.1 = v.to_owned();
            } else {
                customs.push((k.to_owned(), v.to_owned()));
            }
        }
        // `flip`: inline-logical declarations set their rtl side (`Prop::flipped_inline`).
        let apply_rule = |slots: &mut Vec<i64>, customs: &mut Vec<(String, String)>, r: &ActiveRule, important: bool, flip: bool| {
            for i in r.start..r.end {
                let d = &self.decls[i];
                if d.important == important {
                    if let Some(p) = d.prop {
                        let p = if flip && d.inline_logical { p.flipped_inline() } else { p };
                        slots[p.idx()] = i as i64;
                    } else if let Some(c) = &d.custom {
                        set_custom(customs, c, &d.custom_value);
                    }
                }
            }
        };
        let apply_local =
            |slots: &mut Vec<i64>, customs: &mut Vec<(String, String)>, start: usize, end: usize, important: bool, flip: bool| {
                for (i, d) in local.iter().enumerate().take(end).skip(start) {
                    if d.important == important {
                        if let Some(p) = d.prop {
                            let p = if flip && d.inline_logical { p.flipped_inline() } else { p };
                            slots[p.idx()] = -(i as i64 + 1);
                        } else if let Some(c) = &d.custom {
                            set_custom(customs, c, &d.custom_value);
                        }
                    }
                }
            };
        let local_count = local.len();
        let fill = |slots: &mut Vec<i64>, customs: &mut Vec<(String, String)>, flip: bool| {
            for m in matched.iter().filter(|m| m.user_agent) {
                apply_rule(slots, customs, &self.rules[m.rule], false, flip);
            }
            if hints_count > 0 {
                apply_local(slots, customs, 0, hints_count, false, flip);
            }
            for m in matched.iter().filter(|m| !m.user_agent) {
                apply_rule(slots, customs, &self.rules[m.rule], false, flip);
            }
            if !inline.is_empty() {
                apply_local(slots, customs, hints_count, local_count, false, flip);
            }
            for m in matched.iter().filter(|m| !m.user_agent) {
                apply_rule(slots, customs, &self.rules[m.rule], true, flip);
            }
            if !inline.is_empty() {
                apply_local(slots, customs, hints_count, local_count, true, flip);
            }
            for m in matched.iter().filter(|m| m.user_agent) {
                apply_rule(slots, customs, &self.rules[m.rule], true, flip);
            }
        };
        fill(&mut slots, &mut customs, false);

        // Custom properties.
        let custom: Arc<HashMap<String, String>> = match parent {
            Some(p) if customs.is_empty() => p.custom_properties.clone(),
            _ => {
                let mut c: HashMap<String, String> =
                    parent.map(|p| (*p.custom_properties).clone()).unwrap_or_default();
                if !customs.is_empty() {
                    resolve_custom_properties(&customs, &mut c);
                }
                Arc::new(c)
            }
        };

        let parent_style: &ComputedStyle = parent.unwrap_or(&self.initial);
        let mut s = self.initial.clone();
        if let Some(p) = parent {
            s.inherit_from(p);
        }
        s.custom_properties = custom.clone();
        let is_root = parent.is_none();
        let rem_base = if is_root { self.environment.root_font_size } else { self.html_style().font_size };

        let mut cx = Cascade { slots, flipped: false, local: &local, declared: HashMap::new(), pending_local: FxHashMap::default() };

        // `direction` first: which physical side an inline-logical declaration sets depends on
        // the element's own direction (css-logical-1), so in an rtl element the slots are
        // filled again with those declarations flipped (cascade order is kept: the last
        // declaration of a physical side wins, whichever name set it).
        if let Some(sp) = self.spec_for(&mut cx, Prop::Direction, &custom) {
            self.apply_early(Prop::Direction, &sp, &mut s, parent_style, rem_base);
        }
        if s.rtl() {
            let logical = |d: &Declaration| d.inline_logical;
            let any = local.iter().any(logical)
                || matched.iter().any(|m| {
                    let r = &self.rules[m.rule];
                    self.decls[r.start..r.end].iter().any(logical)
                });
            if any {
                let mut slots = vec![EMPTY; Prop::COUNT];
                let mut ignored = Vec::new();
                fill(&mut slots, &mut ignored, true);
                cx.slots = slots;
                cx.flipped = true;
            }
        }

        // Phase 1: color-scheme, font-family, font-size, color.
        for p in [Prop::ColorScheme, Prop::FontFamily, Prop::FontSize, Prop::Color] {
            let Some(sp) = self.spec_for(&mut cx, p, &custom) else { continue };
            self.apply_early(p, &sp, &mut s, parent_style, rem_base);
        }
        if let Some(f) = s.font_size_keyword_factor {
            let mono = s.font_family.len() == 1 && s.font_family[0] == "monospace";
            let medium = self.environment.root_font_size * if mono { 13.0 / 16.0 } else { 1.0 };
            s.font_size = crate::properties::keyword_font_size(f, medium);
        }
        s.border_color = Edges::all(s.color);
        // rem on the root element (except for its own font-size) is its own computed font-size.
        let ctx = LenCtx {
            em: s.font_size,
            rem: if is_root { s.font_size } else { rem_base },
            vw: self.environment.viewport_width,
            vh: self.environment.viewport_height,
        };

        // Phase 2: everything else.
        for &p in Prop::late() {
            let Some(sp) = self.spec_for(&mut cx, p, &custom) else { continue };
            self.apply_late(p, &sp, &mut s, parent_style, &ctx);
        }

        if !s.motion_raw.is_empty() {
            self.resolve_motion(&mut s, &ctx, &custom);
        }

        // Post-processing.
        if s.border_style.top == "none" || s.border_style.top == "hidden" {
            s.border_width.top = 0.0;
        }
        if s.border_style.right == "none" || s.border_style.right == "hidden" {
            s.border_width.right = 0.0;
        }
        if s.border_style.bottom == "none" || s.border_style.bottom == "hidden" {
            s.border_width.bottom = 0.0;
        }
        if s.border_style.left == "none" || s.border_style.left == "hidden" {
            s.border_width.left = 0.0;
        }
        s.snap_line_widths(self.environment.line_width_scale);

        // A clamped vertical `-webkit-box` is a block container (Chromium computes
        // `flow-root` / `inline-block`).
        if s.line_clamp_active().is_some() {
            s.display = match s.display {
                CssDisplay::InlineFlex => CssDisplay::InlineBlock,
                CssDisplay::Flex => CssDisplay::Block,
                d => d,
            };
        }
        let parent_is_flex_or_grid = parent.is_some_and(|p| {
            matches!(p.display, CssDisplay::Flex | CssDisplay::InlineFlex | CssDisplay::Grid | CssDisplay::InlineGrid)
        });
        if is_root
            || parent_is_flex_or_grid
            || s.position == CssPosition::Absolute
            || s.position == CssPosition::Fixed
        {
            s.display = match s.display {
                CssDisplay::Inline | CssDisplay::InlineBlock => CssDisplay::Block,
                CssDisplay::InlineFlex => CssDisplay::Flex,
                CssDisplay::InlineGrid => CssDisplay::Grid,
                d => d,
            };
        }
        if s.overflow_x != s.overflow_y {
            fn fix(o: CssOverflow) -> CssOverflow {
                match o {
                    CssOverflow::Visible => CssOverflow::Auto,
                    CssOverflow::Clip => CssOverflow::Hidden,
                    o => o,
                }
            }
            let xv = s.overflow_x == CssOverflow::Visible || s.overflow_x == CssOverflow::Clip;
            let yv = s.overflow_y == CssOverflow::Visible || s.overflow_y == CssOverflow::Clip;
            if xv != yv {
                if xv {
                    s.overflow_x = fix(s.overflow_x);
                } else {
                    s.overflow_y = fix(s.overflow_y);
                }
            }
        }
        let atomic = matches!(s.display, CssDisplay::InlineBlock | CssDisplay::InlineFlex | CssDisplay::InlineGrid)
            || s.position == CssPosition::Absolute
            || s.position == CssPosition::Fixed;
        let inherit_decorations = parent.is_some() && !atomic;
        s.underline_in_effect = s.text_decoration_underline || (inherit_decorations && parent_style.underline_in_effect);
        s.line_through_in_effect =
            s.text_decoration_line_through || (inherit_decorations && parent_style.line_through_in_effect);

        // Native control appearance: an author's `appearance` decides; otherwise any author box
        // paint (background, border, radius) makes the control the author's, as in WebKit.
        let authored = |p: Prop| -> bool {
            let idx = cx.slots[p.idx()];
            if idx == EMPTY {
                return false;
            }
            if idx >= 0 { !self.decl_user_agent[idx as usize] } else { (-idx - 1) as usize >= hints_count }
        };
        if pseudo || !has_native_control(el) {
            // No platform counterpart the hosts can show: the box is drawn like any other element.
            s.native_appearance = false;
        } else if authored(Prop::Appearance) {
            s.native_appearance = s.appearance == CssAppearance::Auto;
        } else {
            s.native_appearance = !AUTHOR_PAINT_PROPS.iter().any(|&p| authored(p));
        }

        // `background-clip: border-box` (the initial value, which every `background` shorthand
        // sets) is not a declaration worth keeping: styles without a clip keep their bytes.
        if cx.declared.get("background-clip").is_some_and(|v| v == "border-box") {
            cx.declared.remove("background-clip");
        }
        s.declared = std::mem::take(&mut cx.declared).into();
        s.normalize_rare();
        s
    }

    // Check after var() substitution so custom properties and fallbacks count only when used.
    fn substitute_value(&self, value: &str, custom: &HashMap<String, String>) -> Option<String> {
        let v = substitute(value, &|n| custom.get(n).cloned())?;
        if !has_env(v.as_bytes()) {
            return Some(v);
        }
        self.read_safe_area.set(true);
        substitute_env(&v, &self.environment.safe_area)
    }

    fn spec_for(&self, cx: &mut Cascade<'_>, p: Prop, custom: &HashMap<String, String>) -> Option<Spec> {
        let idx = cx.slots[p.idx()];
        if idx == EMPTY {
            return None;
        }
        let decl = if idx >= 0 { &self.decls[idx as usize] } else { &cx.local[(-idx - 1) as usize] };
        // The longhand a flipped inline-logical shorthand expanded it as (its ltr side).
        let expanded_as = if cx.flipped && decl.inline_logical { p.flipped_inline() } else { p };
        let dv = &decl.value;
        match dv {
            DeclValue::Spec(sp, raw) => {
                cx.declared.insert(p.name().to_owned(), raw.clone());
                Some(sp.clone())
            }
            DeclValue::Unresolved(raw) => {
                let Some(sub) = self.substitute_value(raw, custom) else {
                    cx.declared.insert(p.name().to_owned(), "unset".to_owned());
                    return Some(Spec::Wide(Wide::Unset));
                };
                let sp = self.parse_cached(p, &sub);
                cx.declared.insert(p.name().to_owned(), sub);
                Some(sp.unwrap_or(Spec::Wide(Wide::Unset)))
            }
            DeclValue::Pending { shorthand, raw } => {
                let fresh = match cx.pending_local.get(raw) {
                    Some((sh, _)) => sh != shorthand,
                    None => true,
                };
                if fresh {
                    let map = match self.substitute_value(raw, custom) {
                        Some(sub) => self.expand_cached(shorthand, &sub),
                        None => Arc::new(Vec::new()),
                    };
                    cx.pending_local.insert(raw.clone(), (shorthand, map));
                }
                let map = cx.pending_local[raw].1.clone();
                let Some((_, v, sp)) = map.iter().rev().find(|(lp, _, _)| *lp == expanded_as) else {
                    // A `background` without a url() layer leaves its position / size /
                    // repeat out (shorthands.rs): their initial values, not a declaration.
                    if matches!(p, Prop::BackgroundPosition | Prop::BackgroundSize | Prop::BackgroundRepeat) {
                        return None;
                    }
                    // An invalid `background` resets the clip, which is not kept as a declaration
                    // (as `border-box` is not: see `declared` below).
                    if p == Prop::BackgroundClip {
                        return Some(Spec::Wide(Wide::Unset));
                    }
                    cx.declared.insert(p.name().to_owned(), "unset".to_owned());
                    return Some(Spec::Wide(Wide::Unset));
                };
                cx.declared.insert(p.name().to_owned(), v.clone());
                Some(sp.clone().unwrap_or(Spec::Wide(Wide::Unset)))
            }
        }
    }

    fn parse_cached(&self, p: Prop, value: &str) -> Option<Spec> {
        let key = (p.idx(), value.to_owned());
        if let Some(hit) = self.parse_cache.borrow().get(&key) {
            return hit.clone();
        }
        let spec = properties::parse(p, value);
        let mut cache = self.parse_cache.borrow_mut();
        if cache.len() > 4096 {
            cache.clear();
        }
        cache.insert(key, spec.clone());
        spec
    }

    fn expand_cached(&self, shorthand: &str, value: &str) -> Expansion {
        let key = format!("{shorthand}\u{0}{value}");
        if let Some(hit) = self.expand_cache.borrow().get(&key) {
            return hit.clone();
        }
        let mut map: Vec<(Prop, String, Option<Spec>)> = Vec::new();
        if let Some(exp) = shorthands::expand(shorthand, value) {
            for (lp, v) in exp {
                let sp = properties::parse(lp, &v);
                map.push((lp, v, sp));
            }
        }
        let map = Arc::new(map);
        let mut cache = self.expand_cache.borrow_mut();
        if cache.len() > 2048 {
            cache.clear();
        }
        cache.insert(key, map.clone());
        map
    }

    /// Turns the declared motion longhands into `transform`, `transitions` and `animations`
    /// (lists repeat cyclically, as CSS does; keyframes resolve against this element).
    fn resolve_motion(&self, s: &mut ComputedStyle, c: &LenCtx, custom: &HashMap<String, String>) {
        let raw: Vec<(usize, String)> = std::mem::take(&mut s.motion_raw);
        let get = |p: Prop| raw.iter().find(|(k, _)| *k == p.idx()).map(|(_, v)| v.as_str());
        let len = |t: &str| lengths::lin(t).map(|l| c.length_lin(&l));
        if let Some(t) = get(Prop::Transform) {
            s.set_own_transform(motion::transform(t, &len).unwrap_or_default());
        }
        if [Prop::Translate, Prop::Rotate, Prop::Scale].iter().any(|&p| get(p).is_some()) {
            let mut ind = s.motion.individual_transforms;
            if let Some(t) = get(Prop::Translate) {
                ind.translate = motion::translate_property(t, &len).flatten();
            }
            if let Some(t) = get(Prop::Rotate) {
                ind.rotate = motion::rotate_property(t).flatten();
            }
            if let Some(t) = get(Prop::Scale) {
                ind.scale = motion::scale_property(t).flatten();
            }
            s.set_individual_transforms(ind);
        }
        let items = |p: Prop, fallback: &str| -> Vec<String> {
            get(p).map(motion::list).unwrap_or_else(|| vec![fallback.to_owned()])
        };
        if raw.iter().any(|(k, _)| *k >= Prop::TransitionProperty.idx() && *k <= Prop::TransitionDelay.idx()) {
            let props = items(Prop::TransitionProperty, "all");
            let durs = items(Prop::TransitionDuration, "0s");
            let tims = items(Prop::TransitionTimingFunction, "ease");
            let dels = items(Prop::TransitionDelay, "0s");
            s.motion.write().transitions = (0..props.len())
                .filter_map(|i| {
                    let p = text::lower(&props[i]);
                    if p == "none" {
                        return None;
                    }
                    let d = motion::at(&durs, i).and_then(|x| motion::time(x))?;
                    let del = motion::at(&dels, i).and_then(|x| motion::time(x)).unwrap_or(0.0);
                    if !(d > 0.0 || del > 0.0) {
                        return None;
                    }
                    Some(TransitionSpec {
                        property: p,
                        duration: d,
                        delay: del,
                        timing: motion::at(&tims, i).and_then(|x| TimingFunction::parse(x)).unwrap_or(TimingFunction::EASE),
                    })
                })
                .collect();
        }
        if let Some(names) = get(Prop::AnimationName).map(motion::list) {
            let durs = items(Prop::AnimationDuration, "0s");
            let tims = items(Prop::AnimationTimingFunction, "ease");
            let dels = items(Prop::AnimationDelay, "0s");
            let counts = items(Prop::AnimationIterationCount, "1");
            let dirs = items(Prop::AnimationDirection, "normal");
            let fills = items(Prop::AnimationFillMode, "none");
            let snapshot = s.clone();
            s.motion.write().animations = (0..names.len())
                .filter_map(|i| {
                    let name = &names[i];
                    if name == "none" {
                        return None;
                    }
                    let rule = self.keyframes.get(name)?;
                    let d = motion::at(&durs, i).and_then(|x| motion::time(x))?;
                    if !(d > 0.0) {
                        return None;
                    }
                    let count = motion::at(&counts, i)
                        .map(|x| if x == "infinite" { -1.0 } else { parse_double(x).unwrap_or(1.0) })
                        .unwrap_or(1.0);
                    Some(AnimationSpec {
                        name: name.clone(),
                        duration: d,
                        delay: motion::at(&dels, i).and_then(|x| motion::time(x)).unwrap_or(0.0),
                        timing: motion::at(&tims, i).and_then(|x| TimingFunction::parse(x)).unwrap_or(TimingFunction::EASE),
                        iterations: count,
                        direction: text::lower(motion::at(&dirs, i).map(|x| x.as_str()).unwrap_or("normal")),
                        fill: text::lower(motion::at(&fills, i).map(|x| x.as_str()).unwrap_or("none")),
                        frames: frames(rule, &snapshot, c, custom, self),
                    })
                })
                .collect();
        }
    }

    // MARK: - Applying values

    fn copy_prop(&self, p: Prop, src: &ComputedStyle, s: &mut ComputedStyle, is_initial: bool) {
        use Prop as P;
        match p {
            P::ColorScheme => s.color_scheme = src.color_scheme,
            P::FontFamily => s.font_family = src.font_family.clone(),
            P::FontSize => {
                s.font_size = src.font_size;
                s.font_size_keyword_factor = src.font_size_keyword_factor;
            }
            P::Color => {
                s.color = if is_initial {
                    system_color("canvastext", s.color_scheme).unwrap_or(Rgba::BLACK)
                } else {
                    src.color
                }
            }
            P::Display => {
                s.display = src.display;
                crate::rare_set!(s.c1, legacy_box, src.c1.legacy_box);
            }
            P::Position => s.position = src.position,
            P::Top => {
                s.top = src.top;
                crate::anchor::copy_slot(p.idx(), src, s);
            }
            P::Right => {
                s.right = src.right;
                crate::anchor::copy_slot(p.idx(), src, s);
            }
            P::Bottom => {
                s.bottom = src.bottom;
                crate::anchor::copy_slot(p.idx(), src, s);
            }
            P::Left => {
                s.left = src.left;
                crate::anchor::copy_slot(p.idx(), src, s);
            }
            P::ZIndex => s.z_index = src.z_index,
            P::BoxSizing => s.box_sizing = src.box_sizing,
            P::Width => {
                s.width = src.width;
                crate::anchor::copy_slot(p.idx(), src, s);
            }
            P::Height => {
                s.height = src.height;
                crate::anchor::copy_slot(p.idx(), src, s);
            }
            P::MinWidth => {
                s.min_width = src.min_width;
                crate::anchor::copy_slot(p.idx(), src, s);
            }
            P::MinHeight => {
                s.min_height = src.min_height;
                crate::anchor::copy_slot(p.idx(), src, s);
            }
            P::MaxWidth => {
                s.max_width = src.max_width;
                crate::anchor::copy_slot(p.idx(), src, s);
            }
            P::MaxHeight => {
                s.max_height = src.max_height;
                crate::anchor::copy_slot(p.idx(), src, s);
            }
            P::MarginTop => s.margin.top = src.margin.top,
            P::MarginRight => s.margin.right = src.margin.right,
            P::MarginBottom => s.margin.bottom = src.margin.bottom,
            P::MarginLeft => s.margin.left = src.margin.left,
            P::PaddingTop => s.padding.top = src.padding.top,
            P::PaddingRight => s.padding.right = src.padding.right,
            P::PaddingBottom => s.padding.bottom = src.padding.bottom,
            P::PaddingLeft => s.padding.left = src.padding.left,
            P::ScrollMarginTop => crate::rare_set!(s.c1, scroll_margin.top, src.c1.scroll_margin.top),
            P::ScrollMarginRight => crate::rare_set!(s.c1, scroll_margin.right, src.c1.scroll_margin.right),
            P::ScrollMarginBottom => crate::rare_set!(s.c1, scroll_margin.bottom, src.c1.scroll_margin.bottom),
            P::ScrollMarginLeft => crate::rare_set!(s.c1, scroll_margin.left, src.c1.scroll_margin.left),
            P::ScrollPaddingTop => crate::rare_set!(s.c1, scroll_padding.top, src.c1.scroll_padding.top),
            P::ScrollPaddingRight => crate::rare_set!(s.c1, scroll_padding.right, src.c1.scroll_padding.right),
            P::ScrollPaddingBottom => crate::rare_set!(s.c1, scroll_padding.bottom, src.c1.scroll_padding.bottom),
            P::ScrollPaddingLeft => crate::rare_set!(s.c1, scroll_padding.left, src.c1.scroll_padding.left),
            P::BorderTopWidth => s.border_width.top = if is_initial { 3.0 } else { src.border_width.top },
            P::BorderRightWidth => s.border_width.right = if is_initial { 3.0 } else { src.border_width.right },
            P::BorderBottomWidth => s.border_width.bottom = if is_initial { 3.0 } else { src.border_width.bottom },
            P::BorderLeftWidth => s.border_width.left = if is_initial { 3.0 } else { src.border_width.left },
            P::BorderTopStyle => s.border_style.top.clone_from(&src.border_style.top),
            P::BorderRightStyle => s.border_style.right.clone_from(&src.border_style.right),
            P::BorderBottomStyle => s.border_style.bottom.clone_from(&src.border_style.bottom),
            P::BorderLeftStyle => s.border_style.left.clone_from(&src.border_style.left),
            P::BorderTopColor => s.border_color.top = if is_initial { s.color } else { src.border_color.top },
            P::BorderRightColor => s.border_color.right = if is_initial { s.color } else { src.border_color.right },
            P::BorderBottomColor => s.border_color.bottom = if is_initial { s.color } else { src.border_color.bottom },
            P::BorderLeftColor => s.border_color.left = if is_initial { s.color } else { src.border_color.left },
            P::BorderTopLeftRadius => {
                s.border_radius.top_left = src.border_radius.top_left;
                s.border_radius_vertical.top_left = src.border_radius_vertical.top_left;
            }
            P::BorderTopRightRadius => {
                s.border_radius.top_right = src.border_radius.top_right;
                s.border_radius_vertical.top_right = src.border_radius_vertical.top_right;
            }
            P::BorderBottomRightRadius => {
                s.border_radius.bottom_right = src.border_radius.bottom_right;
                s.border_radius_vertical.bottom_right = src.border_radius_vertical.bottom_right;
            }
            P::BorderBottomLeftRadius => {
                s.border_radius.bottom_left = src.border_radius.bottom_left;
                s.border_radius_vertical.bottom_left = src.border_radius_vertical.bottom_left;
            }
            P::OverflowX => s.overflow_x = src.overflow_x,
            P::OverflowY => s.overflow_y = src.overflow_y,
            P::BackgroundColor => s.background_color = src.background_color,
            P::BackgroundImage => {
                crate::rare_set!(s.bg, background_image, src.bg.background_image.clone());
                crate::rare_set!(s.bg, background_gradient, src.bg.background_gradient.clone());
                crate::rare_set!(s.bg, background_radial, src.bg.background_radial.clone());
                crate::rare_set!(s.bg, background_conic, src.bg.background_conic.clone());
            }
            P::Opacity => s.opacity = src.opacity,
            P::Visibility => s.visibility = src.visibility,
            P::FontWeight => s.font_weight = src.font_weight,
            P::FontStyle => s.italic = src.italic,
            P::LineHeight => s.line_height = src.line_height,
            P::LetterSpacing => s.letter_spacing = src.letter_spacing,
            P::TextAlign => s.text_align = src.text_align,
            P::Direction => s.direction = src.direction,
            P::UnicodeBidi => s.unicode_bidi = src.unicode_bidi,
            // The declared map carries it (the core resolves it against the border box).
            P::TransformOrigin => {}
            P::TextDecorationLine => {
                s.text_decoration_underline = src.text_decoration_underline;
                s.text_decoration_line_through = src.text_decoration_line_through;
                s.text_decoration_overline = src.text_decoration_overline;
            }
            P::TextTransform => s.text_transform = src.text_transform,
            P::WhiteSpace => s.white_space = src.white_space,
            P::ListStyleType => s.list_style_type.clone_from(&src.list_style_type),
            P::Cursor => s.cursor.clone_from(&src.cursor),
            P::Appearance => s.appearance = src.appearance,
            P::Transform => s.set_own_transform(src.own_transform().to_vec()),
            P::Translate | P::Rotate | P::Scale => {
                let mut ind = s.motion.individual_transforms;
                let from = src.motion.individual_transforms;
                match p {
                    P::Translate => ind.translate = from.translate,
                    P::Rotate => ind.rotate = from.rotate,
                    _ => ind.scale = from.scale,
                }
                s.set_individual_transforms(ind);
            }
            P::TransitionProperty | P::TransitionDuration | P::TransitionTimingFunction | P::TransitionDelay => {
                crate::rare_set!(s.motion, transitions, src.motion.transitions.clone())
            }
            P::AnimationName
            | P::AnimationDuration
            | P::AnimationTimingFunction
            | P::AnimationDelay
            | P::AnimationIterationCount
            | P::AnimationDirection
            | P::AnimationFillMode => crate::rare_set!(s.motion, animations, src.motion.animations.clone()),
            P::FlexDirection => s.flex_direction = src.flex_direction,
            P::FlexWrap => s.flex_wrap = src.flex_wrap,
            P::JustifyContent => s.justify_content = src.justify_content,
            P::AlignItems => s.align_items = src.align_items,
            P::AlignSelf => s.align_self = src.align_self,
            P::AlignContent => s.align_content = src.align_content,
            P::JustifyItems => s.justify_items = src.justify_items,
            P::JustifySelf => s.justify_self = src.justify_self,
            P::FlexGrow => s.flex_grow = src.flex_grow,
            P::FlexShrink => s.flex_shrink = src.flex_shrink,
            P::FlexBasis => s.flex_basis = src.flex_basis,
            P::Order => s.order = src.order,
            P::RowGap => s.row_gap = src.row_gap,
            P::ColumnGap => s.column_gap = src.column_gap,
            P::GridTemplateColumns => crate::rare_set!(s.grid, grid_template_columns, src.grid.grid_template_columns.clone()),
            P::GridTemplateRows => crate::rare_set!(s.grid, grid_template_rows, src.grid.grid_template_rows.clone()),
            P::GridColumnStart => crate::rare_set!(s.grid, grid_column.start, src.grid.grid_column.start.clone()),
            P::GridColumnEnd => crate::rare_set!(s.grid, grid_column.end, src.grid.grid_column.end.clone()),
            P::GridRowStart => crate::rare_set!(s.grid, grid_row.start, src.grid.grid_row.start.clone()),
            P::GridRowEnd => crate::rare_set!(s.grid, grid_row.end, src.grid.grid_row.end.clone()),
            P::GridTemplateAreas => crate::rare_set!(s.grid, grid_template_areas, src.grid.grid_template_areas.clone()),
            P::GridAutoRows => crate::rare_set!(s.grid, grid_auto_rows, src.grid.grid_auto_rows.clone()),
            P::GridAutoColumns => crate::rare_set!(s.grid, grid_auto_columns, src.grid.grid_auto_columns.clone()),
            P::GridAutoFlow => crate::rare_set!(s.grid, grid_auto_flow, src.grid.grid_auto_flow),
            P::Fill => crate::rare_set!(s.svg, fill, src.svg.fill),
            P::Stroke => crate::rare_set!(s.svg, stroke, src.svg.stroke),
            P::StrokeWidth => crate::rare_set!(s.svg, stroke_width, src.svg.stroke_width),
            P::FillOpacity => crate::rare_set!(s.svg, fill_opacity, src.svg.fill_opacity),
            P::StrokeOpacity => crate::rare_set!(s.svg, stroke_opacity, src.svg.stroke_opacity),
            P::AccentColor => crate::rare_set!(s.fx, accent_color, src.fx.accent_color),
            P::FontSynthesisWeight => s.font_synthesis_weight = src.font_synthesis_weight,
            P::FontSynthesisStyle => s.font_synthesis_style = src.font_synthesis_style,
            P::WebkitFontSmoothing => s.font_smoothing = src.font_smoothing,
            P::VerticalAlign => {
                s.vertical_align = src.vertical_align;
                s.vertical_align_length = src.vertical_align_length;
            }
            P::AspectRatio => crate::rare_set!(s.c1, aspect_ratio, src.c1.aspect_ratio),
            P::TextOverflow => crate::rare_set!(s.c1, text_overflow, src.c1.text_overflow),
            P::WebkitLineClamp => crate::rare_set!(s.c1, line_clamp, src.c1.line_clamp),
            P::WebkitBoxOrient => crate::rare_set!(s.c1, box_orient_vertical, src.c1.box_orient_vertical),
            P::WordBreak => crate::rare_set!(s.c1, word_break, src.c1.word_break),
            P::OverflowWrap => crate::rare_set!(s.c1, overflow_wrap, src.c1.overflow_wrap),
            P::PointerEvents => crate::rare_set!(s.c1, pointer_events, src.c1.pointer_events),
            P::UserSelect => crate::rare_set!(s.c1, user_select, src.c1.user_select),
            P::TouchAction => crate::rare_set!(s.c1, touch_action, src.c1.touch_action),
            P::Isolation => crate::rare_set!(s.c1, isolation, src.c1.isolation),
            P::AnchorName => crate::rare_set!(s.c1, anchor_name, src.c1.anchor_name.clone()),
            P::PositionAnchor => crate::rare_set!(s.c1, position_anchor, src.c1.position_anchor.clone()),
            P::PositionTryFallbacks => crate::rare_set!(s.c1, position_try, src.c1.position_try.clone()),
            P::Content => crate::rare_set!(s.c1, content, src.c1.content.clone()),
            P::BoxShadow => crate::rare_set!(s.fx, box_shadow, src.fx.box_shadow.clone()),
            P::TextShadow => crate::rare_set!(s.fx, text_shadow, src.fx.text_shadow.clone()),
            P::OutlineStyle => crate::rare_set!(s.fx, outline_style, src.fx.outline_style),
            P::OutlineWidth => crate::rare_set!(s.fx, outline_width, if is_initial { 3.0 } else { src.fx.outline_width }),
            P::OutlineColor => crate::rare_set!(s.fx, outline_color, src.fx.outline_color),
            P::OutlineOffset => crate::rare_set!(s.fx, outline_offset, src.fx.outline_offset),
            P::Filter => crate::rare_set!(s.fx, filter, src.fx.filter.clone()),
            P::BackdropFilter => crate::rare_set!(s.fx, backdrop_filter, src.fx.backdrop_filter.clone()),
            P::ObjectFit => crate::rare_set!(s.bg, object_fit, src.bg.object_fit),
            P::ObjectPosition => crate::rare_set!(s.bg, object_position, src.bg.object_position.clone()),
            P::BackgroundSize => crate::rare_set!(s.bg, background_size, src.bg.background_size.clone()),
            P::BackgroundPosition => crate::rare_set!(s.bg, background_position, src.bg.background_position.clone()),
            P::BackgroundRepeat => crate::rare_set!(s.bg, background_repeat, src.bg.background_repeat),
            P::BackgroundClip => crate::rare_set!(s.bg, background_clip, src.bg.background_clip),
            P::BorderCollapse => crate::rare_set!(s.c1, border_collapse, src.c1.border_collapse),
            P::CaptionSide => crate::rare_set!(s.c1, caption_side, src.c1.caption_side),
            P::FieldSizing => crate::rare_set!(s.c1, field_sizing, src.c1.field_sizing),
            P::ContainerType => crate::rare_set!(s.c1, container_type, src.c1.container_type),
            P::ContainerName => crate::rare_set!(s.c1, container_name, src.c1.container_name.clone()),
            P::TabSize => crate::rare_set!(s.c1, tab_size, src.c1.tab_size),
            P::ClipPath => crate::rare_set!(s.c1, clip_path_empty, src.c1.clip_path_empty),
            P::TextWrap => crate::rare_set!(s.c1, text_wrap, src.c1.text_wrap),
            P::TextIndent | P::FontFeatureSettings | P::FontVariationSettings => {}
        }
    }

    fn apply_wide(&self, p: Prop, w: Wide, s: &mut ComputedStyle, parent: &ComputedStyle) {
        let inherit = w == Wide::Inherit || (w == Wide::Unset && p.inherited());
        if inherit && !p.inherited() {
            self.read_parent_box.set(true);
        }
        let src = if inherit { parent } else { &self.initial };
        self.copy_prop(p, src, s, !inherit);
    }

    fn apply_early(&self, p: Prop, sp: &Spec, s: &mut ComputedStyle, parent: &ComputedStyle, rem_base: f64) {
        if let Spec::Wide(w) = sp {
            self.apply_wide(p, *w, s, parent);
            return;
        }
        let env = &self.environment;
        match (p, sp) {
            (Prop::ColorScheme, Spec::Scheme { light, dark }) => {
                s.color_scheme = if *light && *dark {
                    env.color_scheme
                } else if *dark {
                    ColorScheme::Dark
                } else {
                    ColorScheme::Light
                };
            }
            (Prop::FontFamily, Spec::Families(f)) => s.font_family = f.clone(),
            (Prop::FontSize, Spec::FontSize(fs)) => {
                let pfs = parent.font_size;
                let pf = parent.font_size_keyword_factor;
                match fs {
                    FontSizeSpec::Keyword(k) => {
                        s.font_size_keyword_factor = Some(*k);
                        s.font_size = crate::properties::keyword_font_size(*k, env.root_font_size);
                    }
                    FontSizeSpec::Larger => {
                        s.font_size = pfs * 1.2;
                        s.font_size_keyword_factor = pf.map(|f| f * 1.2);
                    }
                    FontSizeSpec::Smaller => {
                        s.font_size = pfs / 1.2;
                        s.font_size_keyword_factor = pf.map(|f| f / 1.2);
                    }
                    FontSizeSpec::Len(ls) => {
                        let c = LenCtx { em: pfs, rem: rem_base, vw: env.viewport_width, vh: env.viewport_height };
                        s.font_size = smax(0.0, c.length(ls).resolve(Some(pfs)).unwrap_or(pfs));
                        s.font_size_keyword_factor = match (ls, pf) {
                            (LenSpec::Lin(l), Some(pf)) if l.is_pure_relative_font() => Some(pf * (l.em + l.pct / 100.0)),
                            _ => None,
                        };
                    }
                }
            }
            (Prop::Color, Spec::Color(c)) => s.color = c.resolve(parent.color, s.color_scheme),
            (Prop::Direction, Spec::Kw(k)) => s.direction = CssDirection::from_keyword(k).unwrap_or(CssDirection::Ltr),
            _ => {}
        }
    }

    fn apply_late(&self, p: Prop, sp: &Spec, s: &mut ComputedStyle, parent: &ComputedStyle, c: &LenCtx) {
        use Prop as P;
        match sp {
            Spec::Wide(w) => self.apply_wide(p, *w, s, parent),
            Spec::Kw(k) => {
                let k = k.as_str();
                match p {
                    P::Display => {
                        // The 2009 box lays out as flex (a clamped vertical one as a
                        // block, below); `legacy_box` remembers it.
                        crate::rare_set!(s.c1, legacy_box, matches!(k, "-webkit-box" | "-webkit-inline-box"));
                        s.display = match k {
                            "-webkit-box" => CssDisplay::Flex,
                            "-webkit-inline-box" => CssDisplay::InlineFlex,
                            _ => CssDisplay::from_keyword(k).unwrap_or(CssDisplay::Inline),
                        };
                    }
                    P::TextOverflow => crate::rare_set!(s.c1, text_overflow, CssTextOverflow::from_keyword(k).unwrap_or(CssTextOverflow::Clip)),
                    P::OutlineStyle => crate::rare_set!(s.fx, outline_style, CssOutlineStyle::from_keyword(k).unwrap_or(CssOutlineStyle::None)),
                    P::WebkitBoxOrient => crate::rare_set!(s.c1, box_orient_vertical, k == "vertical"),
                    P::WordBreak => crate::rare_set!(s.c1, word_break, CssWordBreak::from_keyword(k).unwrap_or(CssWordBreak::Normal)),
                    P::OverflowWrap => crate::rare_set!(s.c1, overflow_wrap, CssOverflowWrap::from_keyword(k).unwrap_or(CssOverflowWrap::Normal)),
                    P::PointerEvents => crate::rare_set!(s.c1, pointer_events, CssPointerEvents::from_keyword(k).unwrap_or(CssPointerEvents::Auto)),
                    P::UserSelect => crate::rare_set!(s.c1, user_select, CssUserSelect::from_keyword(k).unwrap_or(CssUserSelect::Auto)),
                    P::TouchAction => crate::rare_set!(s.c1, touch_action, CssTouchAction::from_keyword(k).unwrap_or(CssTouchAction::Auto)),
                    P::Isolation => crate::rare_set!(s.c1, isolation, CssIsolation::from_keyword(k).unwrap_or(CssIsolation::Auto)),
                    P::Position => s.position = CssPosition::from_keyword(k).unwrap_or(CssPosition::Static),
                    P::BoxSizing => s.box_sizing = CssBoxSizing::from_keyword(k).unwrap_or(CssBoxSizing::ContentBox),
                    P::BackgroundClip => crate::rare_set!(s.bg, background_clip, CssBackgroundClip::from_keyword(k).unwrap_or(CssBackgroundClip::BorderBox)),
                    P::BorderCollapse => crate::rare_set!(s.c1, border_collapse, CssBorderCollapse::from_keyword(k).unwrap_or(CssBorderCollapse::Separate)),
                    P::CaptionSide => crate::rare_set!(s.c1, caption_side, CssCaptionSide::from_keyword(k).unwrap_or(CssCaptionSide::Top)),
                    P::FieldSizing => crate::rare_set!(s.c1, field_sizing, CssFieldSizing::from_keyword(k).unwrap_or(CssFieldSizing::Fixed)),
                    P::ContainerType => crate::rare_set!(s.c1, container_type, CssContainerType::from_keyword(k).unwrap_or(CssContainerType::Normal)),
                    P::TextWrap => crate::rare_set!(
                        s.c1,
                        text_wrap,
                        CssTextWrap::from_keyword(k).unwrap_or(CssTextWrap::Auto)
                    ),
                    P::ClipPath => crate::rare_set!(s.c1, clip_path_empty, false),
                    P::BorderTopStyle => s.border_style.top = k.to_owned(),
                    P::BorderRightStyle => s.border_style.right = k.to_owned(),
                    P::BorderBottomStyle => s.border_style.bottom = k.to_owned(),
                    P::BorderLeftStyle => s.border_style.left = k.to_owned(),
                    P::OverflowX => s.overflow_x = CssOverflow::from_keyword(k).unwrap_or(CssOverflow::Visible),
                    P::OverflowY => s.overflow_y = CssOverflow::from_keyword(k).unwrap_or(CssOverflow::Visible),
                    P::Visibility => s.visibility = CssVisibility::from_keyword(k).unwrap_or(CssVisibility::Visible),
                    P::FontStyle => s.italic = k == "italic",
                    P::FontSynthesisWeight => s.font_synthesis_weight = k != "none",
                    P::FontSynthesisStyle => s.font_synthesis_style = k != "none",
                    P::WebkitFontSmoothing => s.font_smoothing = CssFontSmoothing::from_keyword(k).unwrap_or(CssFontSmoothing::Auto),
                    P::UnicodeBidi => s.unicode_bidi = CssUnicodeBidi::from_keyword(k).unwrap_or(CssUnicodeBidi::Normal),
                    P::TextAlign => {
                        if k == "match-parent" {
                            // `start` / `end` against the parent's direction.
                            let (start, end) = if parent.rtl() {
                                (CssTextAlign::Right, CssTextAlign::Left)
                            } else {
                                (CssTextAlign::Left, CssTextAlign::Right)
                            };
                            s.text_align = match parent.text_align {
                                CssTextAlign::Start => start,
                                CssTextAlign::End => end,
                                other => other,
                            };
                        } else {
                            s.text_align = CssTextAlign::from_keyword(k).unwrap_or(CssTextAlign::Start);
                        }
                    }
                    P::TextTransform => {
                        s.text_transform = CssTextTransform::from_keyword(k).unwrap_or(CssTextTransform::None)
                    }
                    P::WhiteSpace => {
                        s.white_space = CssWhiteSpace::from_keyword(k).unwrap_or(CssWhiteSpace::Normal);
                        // CSS Text 4: `white-space` is a shorthand that resets `text-wrap-mode`/`text-wrap-style`.
                        crate::rare_set!(s.c1, text_wrap, CssTextWrap::Auto);
                    }
                    P::VerticalAlign => {
                        s.vertical_align = CssVerticalAlign::from_keyword(k).unwrap_or(CssVerticalAlign::Baseline);
                        s.vertical_align_length = Length::Px(0.0);
                    }
                    P::ListStyleType => s.list_style_type = k.to_owned(),
                    P::Cursor => s.cursor = k.to_owned(),
                    P::Appearance => s.appearance = CssAppearance::from_keyword(k).unwrap_or(CssAppearance::Auto),
                    P::FlexDirection => {
                        s.flex_direction = CssFlexDirection::from_keyword(k).unwrap_or(CssFlexDirection::Row)
                    }
                    P::FlexWrap => s.flex_wrap = CssFlexWrap::from_keyword(k).unwrap_or(CssFlexWrap::Nowrap),
                    P::GridAutoFlow => crate::rare_set!(s.grid, grid_auto_flow, CssGridAutoFlow::from_keyword(k).unwrap_or(CssGridAutoFlow::Row)),
                    P::JustifyContent => s.justify_content = CssAlign::from_keyword(k).unwrap_or(CssAlign::Normal),
                    P::AlignItems => s.align_items = CssAlign::from_keyword(k).unwrap_or(CssAlign::Normal),
                    P::AlignSelf => s.align_self = CssAlign::from_keyword(k).unwrap_or(CssAlign::Auto),
                    P::AlignContent => s.align_content = CssAlign::from_keyword(k).unwrap_or(CssAlign::Normal),
                    P::JustifyItems => s.justify_items = CssAlign::from_keyword(k).unwrap_or(CssAlign::Normal),
                    P::JustifySelf => s.justify_self = CssAlign::from_keyword(k).unwrap_or(CssAlign::Auto),
                    _ => {}
                }
            }
            Spec::Anchor(a) => {
                let f = a.compute(c);
                let v = f.fallback.unwrap_or(Length::Auto);
                match p {
                    P::Top => s.top = v,
                    P::Right => s.right = v,
                    P::Bottom => s.bottom = v,
                    P::Left => s.left = v,
                    _ => return,
                }
                crate::anchor::set_inset(p.idx(), s, Some(f));
            }
            Spec::AnchorSize(a) => {
                let f = a.compute(c);
                let v = f.fallback.unwrap_or(Length::Auto);
                match p {
                    P::Width => s.width = v,
                    P::Height => s.height = v,
                    P::MinWidth => s.min_width = v,
                    P::MinHeight => s.min_height = v,
                    P::MaxWidth => s.max_width = if v == Length::Auto { Length::None } else { v },
                    P::MaxHeight => s.max_height = if v == Length::Auto { Length::None } else { v },
                    _ => return,
                }
                crate::anchor::set_size(p.idx(), s, Some(f));
            }
            Spec::Raw(r) if matches!(p, P::AnchorName | P::PositionAnchor | P::PositionTryFallbacks | P::ContainerName) => match p {
                P::AnchorName => crate::rare_set!(s.c1, anchor_name, std::sync::Arc::new(r.as_deref().map(|r| crate::anchor::parse_anchor_names(r).unwrap_or_default()).unwrap_or_default())),
                P::PositionAnchor => crate::rare_set!(s.c1, position_anchor, r.clone()),
                P::ContainerName => crate::rare_set!(s.c1, container_name, std::sync::Arc::new(r.as_deref().map(|r| r.split_whitespace().map(str::to_owned).collect()).unwrap_or_default())),
                _ => crate::rare_set!(s.c1, position_try, r.as_deref().and_then(crate::anchor::parse_try_fallbacks).unwrap_or_default()),
            },
            Spec::Len(ls) => {
                let v = c.length(ls);
                if s.c1.anchors.is_some() {
                    crate::anchor::clear_slot(p.idx(), s);
                }
                match p {
                    P::Top => s.top = v,
                    P::Right => s.right = v,
                    P::Bottom => s.bottom = v,
                    P::Left => s.left = v,
                    P::Width => s.width = v,
                    P::Height => s.height = v,
                    P::MinWidth => s.min_width = v,
                    P::MinHeight => s.min_height = v,
                    P::MaxWidth => s.max_width = if v == Length::Auto { Length::None } else { v }, // intrinsic keywords
                    P::MaxHeight => s.max_height = if v == Length::Auto { Length::None } else { v },
                    P::MarginTop => s.margin.top = v,
                    P::MarginRight => s.margin.right = v,
                    P::MarginBottom => s.margin.bottom = v,
                    P::MarginLeft => s.margin.left = v,
                    P::PaddingTop => s.padding.top = v,
                    P::PaddingRight => s.padding.right = v,
                    P::PaddingBottom => s.padding.bottom = v,
                    P::PaddingLeft => s.padding.left = v,
                    P::ScrollMarginTop => crate::rare_set!(s.c1, scroll_margin.top, v),
                    P::ScrollMarginRight => crate::rare_set!(s.c1, scroll_margin.right, v),
                    P::ScrollMarginBottom => crate::rare_set!(s.c1, scroll_margin.bottom, v),
                    P::ScrollMarginLeft => crate::rare_set!(s.c1, scroll_margin.left, v),
                    P::ScrollPaddingTop => crate::rare_set!(s.c1, scroll_padding.top, v),
                    P::ScrollPaddingRight => crate::rare_set!(s.c1, scroll_padding.right, v),
                    P::ScrollPaddingBottom => crate::rare_set!(s.c1, scroll_padding.bottom, v),
                    P::ScrollPaddingLeft => crate::rare_set!(s.c1, scroll_padding.left, v),
                    P::BorderTopWidth => s.border_width.top = v.resolve(Some(0.0)).unwrap_or(0.0),
                    P::BorderRightWidth => s.border_width.right = v.resolve(Some(0.0)).unwrap_or(0.0),
                    P::BorderBottomWidth => s.border_width.bottom = v.resolve(Some(0.0)).unwrap_or(0.0),
                    P::BorderLeftWidth => s.border_width.left = v.resolve(Some(0.0)).unwrap_or(0.0),
                    P::LetterSpacing => s.letter_spacing = v.resolve(Some(s.font_size)).unwrap_or(0.0),
                    P::VerticalAlign => {
                        s.vertical_align = CssVerticalAlign::Length;
                        s.vertical_align_length = match v {
                            Length::Percent(_) | Length::Px(_) => v,
                            other => Length::Px(other.resolve(Some(0.0)).unwrap_or(0.0)),
                        };
                    }
                    P::FlexBasis => {
                        s.flex_basis =
                            if *ls == LenSpec::Content { CssFlexBasis::Content } else { CssFlexBasis::Length(v) }
                    }
                    P::RowGap => s.row_gap = v,
                    P::ColumnGap => s.column_gap = v,
                    P::StrokeWidth => crate::rare_set!(s.svg, stroke_width, v.resolve(Some(0.0)).unwrap_or(1.0)),
                    P::OutlineWidth => crate::rare_set!(s.fx, outline_width, v.resolve(Some(0.0)).unwrap_or(3.0).max(0.0)),
                    P::OutlineOffset => crate::rare_set!(s.fx, outline_offset, v.resolve(Some(0.0)).unwrap_or(0.0)),
                    _ => {}
                }
            }
            Spec::Num(n) => match p {
                P::Opacity => s.opacity = *n,
                P::FillOpacity => crate::rare_set!(s.svg, fill_opacity, *n),
                P::StrokeOpacity => crate::rare_set!(s.svg, stroke_opacity, *n),
                P::FlexGrow => s.flex_grow = *n,
                P::FlexShrink => s.flex_shrink = *n,
                P::TabSize => crate::rare_set!(s.c1, tab_size, n.round().clamp(0.0, 64.0) as u8),
                _ => {}
            },
            Spec::Int(i) => {
                if p == P::WebkitLineClamp {
                    crate::rare_set!(s.c1, line_clamp, i.map(|n| n.clamp(1, i64::from(u32::MAX)) as u32));
                } else if p == P::ZIndex {
                    s.z_index = *i;
                } else if p == P::Order {
                    s.order = i.unwrap_or(0);
                }
            }
            Spec::Color(col) => {
                let v = col.resolve(s.color, s.color_scheme);
                match p {
                    P::BorderTopColor => s.border_color.top = v,
                    P::BorderRightColor => s.border_color.right = v,
                    P::BorderBottomColor => s.border_color.bottom = v,
                    P::BorderLeftColor => s.border_color.left = v,
                    P::BackgroundColor => s.background_color = if v.a == 0.0 { None } else { Some(v) },
                    // `currentcolor` stays None (follows `color`).
                    P::OutlineColor => crate::rare_set!(s.fx, outline_color, if matches!(col, crate::colors::ColorSpec::CurrentColor) { None } else { Some(v) }),
                    _ => {}
                }
            }
            Spec::Paint(col) => {
                let v = col.as_ref().map(|c| c.resolve(s.color, s.color_scheme));
                if p == P::Fill {
                    crate::rare_set!(s.svg, fill, v);
                } else if p == P::Stroke {
                    crate::rare_set!(s.svg, stroke, v);
                } else if p == P::AccentColor {
                    crate::rare_set!(s.fx, accent_color, v);
                }
            }
            Spec::Weight(w) => match w {
                WeightSpec::Value(v) => s.font_weight = *v,
                WeightSpec::Bolder => {
                    let pw = parent.font_weight;
                    s.font_weight = if pw < 350 {
                        400
                    } else if pw < 550 {
                        700
                    } else {
                        900
                    };
                }
                WeightSpec::Lighter => {
                    let pw = parent.font_weight;
                    s.font_weight = if pw < 550 {
                        100
                    } else if pw < 750 {
                        400
                    } else {
                        700
                    };
                }
            },
            Spec::LineHeight(lh) => match lh {
                LineHeightSpec::Normal => s.line_height = CssLineHeight::Normal,
                LineHeightSpec::Factor(f) => s.line_height = CssLineHeight::Factor(*f),
                LineHeightSpec::Len(ls) => {
                    s.line_height =
                        CssLineHeight::Px(c.length(ls).resolve(Some(s.font_size)).unwrap_or(s.font_size * 1.2))
                }
            },
            Spec::Tracks(t) => {
                let v: Vec<GridTrack> = t.iter().map(|x| grid_resolve(x, c)).collect();
                match p {
                    P::GridTemplateColumns => crate::rare_set!(s.grid, grid_template_columns, v),
                    P::GridAutoRows => crate::rare_set!(s.grid, grid_auto_rows, v),
                    P::GridAutoColumns => crate::rare_set!(s.grid, grid_auto_columns, v),
                    _ => crate::rare_set!(s.grid, grid_template_rows, v),
                }
            }
            Spec::GridLine(l) => match p {
                P::GridColumnStart => crate::rare_set!(s.grid, grid_column.start, l.clone()),
                P::GridColumnEnd => crate::rare_set!(s.grid, grid_column.end, l.clone()),
                P::GridRowStart => crate::rare_set!(s.grid, grid_row.start, l.clone()),
                P::GridRowEnd => crate::rare_set!(s.grid, grid_row.end, l.clone()),
                _ => {}
            },
            Spec::Areas(a) => crate::rare_set!(s.grid, grid_template_areas, a.clone().map(Arc::new)),
            Spec::Radius(h, v) => {
                let hv = c.length(h);
                let vv = c.length(v);
                match p {
                    P::BorderTopLeftRadius => {
                        s.border_radius.top_left = hv;
                        s.border_radius_vertical.top_left = vv;
                    }
                    P::BorderTopRightRadius => {
                        s.border_radius.top_right = hv;
                        s.border_radius_vertical.top_right = vv;
                    }
                    P::BorderBottomRightRadius => {
                        s.border_radius.bottom_right = hv;
                        s.border_radius_vertical.bottom_right = vv;
                    }
                    P::BorderBottomLeftRadius => {
                        s.border_radius.bottom_left = hv;
                        s.border_radius_vertical.bottom_left = vv;
                    }
                    _ => {}
                }
            }
            Spec::Decoration { underline, line_through, overline } => {
                s.text_decoration_underline = *underline;
                s.text_decoration_line_through = *line_through;
                s.text_decoration_overline = *overline;
            }
            Spec::Raw(r) if matches!(p, P::BoxShadow | P::TextShadow | P::Filter | P::BackdropFilter) => {
                let current = s.color;
                let scheme = s.color_scheme;
                let len = |t: &str| lengths::lin(t).filter(|l| !l.has_pct).map(|l| c.length_lin(&l).resolve(Some(0.0)).unwrap_or(0.0));
                let col = |t: &str| colors::parse(t).map(|cs| cs.resolve(current, scheme));
                match (p, r) {
                    (P::Filter, Some(r)) => crate::rare_set!(s.fx, filter, crate::effects::filters(r, &len, &col, current).unwrap_or_default()),
                    (P::Filter, None) => crate::rare_set!(s.fx, filter, Vec::new()),
                    (P::BackdropFilter, Some(r)) => crate::rare_set!(s.fx, backdrop_filter, crate::effects::filters(r, &len, &col, current).unwrap_or_default()),
                    (P::BackdropFilter, None) => crate::rare_set!(s.fx, backdrop_filter, Vec::new()),
                    (_, Some(r)) => {
                        let v = crate::effects::shadows(r, p == P::BoxShadow, &len, &col, current).unwrap_or_default();
                        if p == P::BoxShadow { crate::rare_set!(s.fx, box_shadow, v) } else { crate::rare_set!(s.fx, text_shadow, v) }
                    }
                    (_, None) => {
                        if p == P::BoxShadow { crate::rare_set!(s.fx, box_shadow, Vec::new()) } else { crate::rare_set!(s.fx, text_shadow, Vec::new()) }
                    }
                }
            }
            Spec::Raw(Some(r)) if p == P::ClipPath => {
                crate::rare_set!(s.c1, clip_path_empty, crate::support::clip_path_is_empty_inset(r));
            }
            Spec::Raw(Some(r)) if matches!(p, P::ObjectFit | P::ObjectPosition | P::BackgroundSize | P::BackgroundPosition | P::BackgroundRepeat) => {
                // Image properties: validated at parse time, computed here.
                use crate::images as im;
                let len = |t: &str| lengths::lin(t).map(|l| c.length_lin(&l));
                match p {
                    P::ObjectFit => crate::rare_set!(s.bg, object_fit, im::CssObjectFit::from_keyword(r).unwrap_or_default()),
                    P::ObjectPosition => crate::rare_set!(s.bg, object_position, im::parse_position(r, &len).unwrap_or(im::CssImagePosition::CENTER)),
                    P::BackgroundPosition => crate::rare_set!(s.bg, background_position, im::parse_position(r, &len).unwrap_or(im::CssImagePosition::TOP_LEFT)),
                    P::BackgroundSize => crate::rare_set!(s.bg, background_size, im::parse_background_size(r, &len).unwrap_or_default()),
                    _ => crate::rare_set!(s.bg, background_repeat, im::parse_background_repeat(r).unwrap_or_default()),
                }
            }
            // Validated at parse time; the declared map carries it (no motion longhand).
            Spec::Raw(_) if p == P::TransformOrigin => {}
            Spec::Raw(r) => {
                if p.idx() >= P::Transform.idx()
                    && let Some(r) = r
                {
                    if let Some(e) = s.motion_raw.iter_mut().find(|(k, _)| *k == p.idx()) {
                        e.1 = r.clone();
                    } else {
                        s.motion_raw.push((p.idx(), r.clone()));
                    }
                } else if p == P::BackgroundImage {
                    crate::rare_set!(s.bg, background_image, r.clone());
                    let current = s.color;
                    let scheme = s.color_scheme;
                    let g = r.as_ref().and_then(|r| {
                        gradients::any(
                            r,
                            &|t| lengths::lin(t).map(|l| c.length_lin(&l)),
                            &|t| colors::parse(t).map(|cs| cs.resolve(current, scheme)),
                        )
                    });
                    let (linear, radial, conic) = match g {
                        Some(gradients::AnyGradient::Linear(g)) => (Some(g), None, None),
                        Some(gradients::AnyGradient::Radial(g)) => (None, Some(g), None),
                        Some(gradients::AnyGradient::Conic(g)) => (None, None, Some(g)),
                        None => (None, None, None),
                    };
                    crate::rare_set!(s.bg, background_gradient, linear);
                    crate::rare_set!(s.bg, background_radial, radial);
                    crate::rare_set!(s.bg, background_conic, conic);
                }
            }
            Spec::Ratio(r, auto) => {
                crate::rare_set!(s.c1, aspect_ratio, r.map(|ratio| CssAspectRatio { ratio, auto: *auto }));
            }
            Spec::Content(c) => crate::rare_set!(s.c1, content, c.clone()),
            Spec::Families(_) | Spec::FontSize(_) | Spec::Scheme { .. } => {}
        }
    }
}

/// Keyframe blocks → values per offset (missing 0% / 100% take the element's own values).
fn frames(
    rule: &KeyframesRule,
    s: &ComputedStyle,
    c: &LenCtx,
    custom: &HashMap<String, String>,
    resolver: &StyleResolver,
) -> Vec<KeyframeValues> {
    let mut out: Vec<KeyframeValues> = Vec::new();
    // The transform channels each frame sets (`transform`, `translate`, `rotate`, `scale`),
    // parallel to `out` until the sort.
    let mut channels: Vec<FrameTransforms> = Vec::new();
    for (offsets, declarations) in &rule.blocks {
        let mut v = KeyframeValues::default();
        let mut ch = FrameTransforms::default();
        for (name, value0) in declarations {
            let Some(value) = resolver.substitute_value(value0, custom) else { continue };
            match text::lower(name).as_str() {
                "opacity" => v.opacity = motion::number(&value).map(|x| smin(1.0, smax(0.0, x))),
                "transform" | "-webkit-transform" => {
                    ch.own = motion::transform(&value, &|t| lengths::lin(t).map(|l| c.length_lin(&l)))
                }
                "height" => {
                    v.height = if text::lower(text::trim(&value)) == "auto" {
                        Some(Length::Auto)
                    } else {
                        lengths::lin(&value).map(|l| c.length_lin(&l))
                    }
                }
                "translate" => ch.translate = motion::translate_property(&value, &|t| lengths::lin(t).map(|l| c.length_lin(&l))),
                "rotate" => ch.rotate = motion::rotate_property(&value),
                "scale" => ch.scale = motion::scale_property(&value),
                "background-color" | "background" => {
                    v.background_color = colors::parse(&value).map(|cs| cs.resolve(s.color, s.color_scheme))
                }
                "color" => v.color = colors::parse(&value).map(|cs| cs.resolve(s.color, s.color_scheme)),
                "border-color" => {
                    let sides: Vec<String> = text::components(&value);
                    let cols: Vec<Option<Rgba>> =
                        sides.iter().map(|t| colors::parse(t).map(|cs| cs.resolve(s.color, s.color_scheme))).collect();
                    if (1..=4).contains(&cols.len()) && cols.iter().all(Option::is_some) {
                        let c = |i: usize| cols[i];
                        v.border_color = Some(match cols.len() {
                            1 => [c(0), c(0), c(0), c(0)],
                            2 => [c(0), c(1), c(0), c(1)],
                            3 => [c(0), c(1), c(2), c(1)],
                            _ => [c(0), c(1), c(2), c(3)],
                        });
                    }
                }
                side @ ("border-top-color" | "border-right-color" | "border-bottom-color" | "border-left-color") => {
                    let i = ["border-top-color", "border-right-color", "border-bottom-color", "border-left-color"]
                        .iter()
                        .position(|n| *n == side)
                        .unwrap_or(0);
                    let mut sides = v.border_color.unwrap_or([None; 4]);
                    sides[i] = colors::parse(&value).map(|cs| cs.resolve(s.color, s.color_scheme));
                    v.border_color = Some(sides);
                }
                "outline-color" => v.outline_color = colors::parse(&value).map(|cs| cs.resolve(s.color, s.color_scheme)),
                p @ ("box-shadow" | "filter") => {
                    let current = s.color;
                    let scheme = s.color_scheme;
                    let len = |t: &str| {
                        lengths::lin(t).filter(|l| !l.has_pct).map(|l| c.length_lin(&l).resolve(Some(0.0)).unwrap_or(0.0))
                    };
                    let col = |t: &str| colors::parse(t).map(|cs| cs.resolve(current, scheme));
                    if p == "filter" {
                        v.filter = crate::effects::filters(&value, &len, &col, current);
                    } else {
                        v.box_shadow = crate::effects::shadows(&value, true, &len, &col, current);
                    }
                }
                "animation-timing-function" => v.timing = TimingFunction::parse(&value),
                _ => {}
            }
        }
        for &o in offsets {
            let mut f = v.clone();
            f.offset = o;
            out.push(f);
            channels.push(ch.clone());
        }
    }
    // Swift `sort` (introsort) vs a stable sort only differ for equal offsets.
    let mut order: Vec<usize> = (0..out.len()).collect();
    order.sort_by(|&a, &b| out[a].offset.partial_cmp(&out[b].offset).unwrap_or(std::cmp::Ordering::Equal));
    let mut sorted: Vec<KeyframeValues> = order.iter().map(|&i| out[i].clone()).collect();
    let channels: Vec<FrameTransforms> = order.iter().map(|&i| channels[i].clone()).collect();
    compose_frame_transforms(&mut sorted, &channels, s);
    let mut out = sorted;
    // The core samples its paint properties against the element's own values where a frame
    // does not set them; the compositor ones get the element's values at 0% / 100% here. No
    // background is transparent when a frame animates it (the missing end would otherwise leave
    // one frame, a constant color instead of the fade Chromium shows).
    let animates_background = out.iter().any(|f| f.background_color.is_some());
    let own = KeyframeValues {
        offset: 0.0,
        opacity: Some(s.opacity),
        transform: Some(if channels_individual(&channels, s) {
            motion::compose(&s.motion.individual_transforms, s.own_transform(), true)
        } else {
            s.transform.clone()
        }),
        background_color: s.background_color.or(animates_background.then_some(Rgba::TRANSPARENT)),
        ..Default::default()
    };
    if out.first().map(|f| f.offset) != Some(0.0) {
        let mut f = own.clone();
        f.offset = 0.0;
        out.insert(0, f);
    }
    if out.last().map(|f| f.offset) != Some(1.0) {
        let mut f = own;
        f.offset = 1.0;
        out.push(f);
    }
    out
}

/// Form controls with a native counterpart: push buttons, single-line text fields and the
/// system form controls. Every other element keeps the initial `true`, which only controls read.
fn has_native_control<E: CssElement>(e: &El<E>) -> bool {
    match e.tag() {
        "textarea" => false,
        "input" => {
            let ty = e.attribute("type").map(|t| text::lower(&t)).unwrap_or_else(|| "text".to_owned());
            TEXT_INPUT_TYPES.contains(&ty.as_str()) || FORM_CONTROL_TYPES.contains(&ty.as_str())
        }
        _ => true,
    }
}

const TEXT_INPUT_TYPES: [&str; 8] = ["", "text", "search", "email", "url", "tel", "password", "number"];
const FORM_CONTROL_TYPES: [&str; 6] = ["checkbox", "range", "date", "time", "datetime-local", "color"];

const AUTHOR_PAINT_PROPS: [Prop; 18] = [
    Prop::BackgroundColor,
    Prop::BackgroundImage,
    Prop::BorderTopWidth,
    Prop::BorderRightWidth,
    Prop::BorderBottomWidth,
    Prop::BorderLeftWidth,
    Prop::BorderTopStyle,
    Prop::BorderRightStyle,
    Prop::BorderBottomStyle,
    Prop::BorderLeftStyle,
    Prop::BorderTopColor,
    Prop::BorderRightColor,
    Prop::BorderBottomColor,
    Prop::BorderLeftColor,
    Prop::BorderTopLeftRadius,
    Prop::BorderTopRightRadius,
    Prop::BorderBottomRightRadius,
    Prop::BorderBottomLeftRadius,
];

fn resolve_custom_properties(customs: &[(String, String)], custom: &mut HashMap<String, String>) {
    let mut own: Vec<(&str, &str)> = Vec::new();
    for (k, v) in customs {
        match text::lower(text::trim(v)).as_str() {
            "inherit" | "unset" | "revert" | "revert-layer" => continue,
            "initial" => {
                custom.remove(k);
            }
            _ => own.push((k, v)),
        }
    }
    for (k, v) in &own {
        custom.insert((*k).to_owned(), (*v).to_owned());
    }
    let snapshot = custom.clone();
    let is_own = |n: &str| own.iter().any(|(k, _)| *k == n);
    struct St<'a> {
        cache: HashMap<String, Option<String>>,
        visiting: Vec<String>,
        snapshot: &'a HashMap<String, String>,
    }
    fn res(st: &RefCell<St<'_>>, is_own: &dyn Fn(&str) -> bool, name: &str) -> Option<String> {
        if let Some(r) = st.borrow().cache.get(name) {
            return r.clone();
        }
        let raw = st.borrow().snapshot.get(name).cloned()?;
        if !is_own(name) || !raw.contains("var(") {
            return Some(raw);
        }
        if st.borrow().visiting.iter().any(|v| v == name) {
            return None;
        }
        st.borrow_mut().visiting.push(name.to_owned());
        let out = substitute(&raw, &|n| res(st, is_own, n));
        st.borrow_mut().visiting.retain(|v| v != name);
        st.borrow_mut().cache.insert(name.to_owned(), out.clone());
        out
    }
    let st = RefCell::new(St { cache: HashMap::new(), visiting: Vec::new(), snapshot: &snapshot });
    for (k, _) in &own {
        match res(&st, &is_own, k) {
            Some(v) => {
                custom.insert((*k).to_owned(), v);
            }
            None => {
                custom.remove(*k);
            }
        }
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
fn required_hashes(sel: &ComplexSelector) -> Vec<u64> {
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

// MARK: - var()

/// Replaces every `var(--name[, fallback])`. Returns None when a reference is invalid
/// (missing without fallback) -> "invalid at computed-value time".
pub(crate) fn substitute(value: &str, lookup: &dyn Fn(&str) -> Option<String>) -> Option<String> {
    let b = value.as_bytes();
    if !b.windows(4).any(|w| (w[0] | 0x20) == b'v' && (w[1] | 0x20) == b'a' && (w[2] | 0x20) == b'r' && w[3] == b'(') {
        return Some(text::trim(value).to_owned());
    }
    let mut out: Vec<u8> = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if i + 4 <= b.len()
            && (b[i] | 0x20) == b'v'
            && (b[i + 1] | 0x20) == b'a'
            && (b[i + 2] | 0x20) == b'r'
            && b[i + 3] == b'('
            && (i == 0 || !is_ident(b[i - 1]))
        {
            let close = text::matching_paren(b, i + 3)?;
            let inner = text::decode(&b[i + 4..close]);
            let (name, fallback) = match first_top_level_comma(&inner) {
                Some(comma) => (text::trim(&inner[..comma]).to_owned(), Some(inner[comma + 1..].to_owned())),
                None => (text::trim(&inner).to_owned(), None),
            };
            let mut replacement = if let Some(v) = lookup(&name) {
                v
            } else if let Some(fb) = fallback {
                substitute(text::trim(&fb), lookup)?
            } else {
                return None;
            };
            if replacement.contains("var(") {
                replacement = substitute(&replacement, lookup)?;
            }
            out.extend_from_slice(replacement.as_bytes());
            // CSS Variables Level 1: adjacent `var()` calls (e.g. minified `var(--a)var(--b)`)
            // remain separate tokens and must not glue into a single identifier/dimension.
            if close + 1 < b.len()
                && matches!(
                    b[close + 1],
                    b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'_' | b'-' | b'.'
                )
                && replacement.as_bytes().last().is_some_and(|&l| {
                    !l.is_ascii_whitespace() && !matches!(l, b'(' | b',' | b'/' | b':' | b';')
                })
            {
                out.push(b' ');
            }
            i = close + 1;
            continue;
        }
        out.push(b[i]);
        i += 1;
    }
    Some(text::trim(&text::decode(&out)).to_owned())
}

pub(crate) fn is_env_at(b: &[u8], i: usize) -> bool {
    i + 4 <= b.len()
        && (b[i] | 0x20) == b'e'
        && (b[i + 1] | 0x20) == b'n'
        && (b[i + 2] | 0x20) == b'v'
        && b[i + 3] == b'('
        && (i == 0 || !is_ident(b[i - 1]))
}

pub(crate) fn has_env(b: &[u8]) -> bool {
    (0..b.len()).any(|i| is_env_at(b, i))
}

// MARK: - env()

/// Replaces every `env(name[, fallback])` (css-env-1) with the environment's value in px: the
/// four `safe-area-inset-*` names (case-sensitive, as in Chromium). An unknown name takes its
/// fallback; with none the value is invalid at computed-value time (None). The build-time lint
/// rejects every other name.
pub fn substitute_env(value: &str, safe: &SafeAreaInsets) -> Option<String> {
    let b = value.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if is_env_at(b, i) {
            let close = text::matching_paren(b, i + 3)?;
            let inner = text::decode(&b[i + 4..close]);
            let (name, fallback) = match first_top_level_comma(&inner) {
                Some(comma) => (text::trim(&inner[..comma]).to_owned(), Some(inner[comma + 1..].to_owned())),
                None => (text::trim(&inner).to_owned(), None),
            };
            let replacement = if let Some(px) = safe.get(&name) {
                format!("{}px", px)
            } else if let Some(fb) = fallback {
                substitute_env(text::trim(&fb), safe)?
            } else {
                return None;
            };
            out.extend_from_slice(replacement.as_bytes());
            i = close + 1;
            continue;
        }
        out.push(b[i]);
        i += 1;
    }
    Some(text::trim(&text::decode(&out)).to_owned())
}

#[inline(always)]
fn is_ident(c: u8) -> bool {
    c.is_ascii_digit() || ((c | 0x20) >= 97 && (c | 0x20) <= 122) || c == b'-' || c == b'_'
}

fn first_top_level_comma(s: &str) -> Option<usize> {
    let mut depth = 0i32;
    let mut quote: Option<char> = None;
    for (idx, c) in s.char_indices() {
        if let Some(q) = quote {
            if c == q {
                quote = None;
            }
        } else if c == '"' || c == '\'' {
            quote = Some(c);
        } else if c == '(' {
            depth += 1;
        } else if c == ')' {
            depth -= 1;
        } else if c == ',' && depth == 0 {
            return Some(idx);
        }
    }
    None
}

/// The transform channels one keyframe sets.
#[derive(Clone, Default)]
struct FrameTransforms {
    own: Option<Vec<motion::TransformOp>>,
    /// Outer `Some`: the frame sets the property (inner `None`: `none`).
    translate: Option<Option<(Length, Length)>>,
    rotate: Option<Option<f64>>,
    scale: Option<Option<(f64, f64)>>,
}

impl FrameTransforms {
    fn any(&self) -> bool {
        self.own.is_some() || self.translate.is_some() || self.rotate.is_some() || self.scale.is_some()
    }
}

/// Some frame sets `translate` / `rotate` / `scale`, or the element has one.
fn channels_individual(channels: &[FrameTransforms], s: &ComputedStyle) -> bool {
    !s.motion.individual_transforms.is_none()
        || channels.iter().any(|c| c.translate.is_some() || c.rotate.is_some() || c.scale.is_some())
}

/// Each frame's composed `transform` list ([`motion::compose`]). Without individual transform
/// properties (in the frames or on the element) a frame's list is its `transform`, as before.
/// Otherwise every frame that sets any transform channel gets all four, so the host's one
/// `transform` animation runs each as Chromium runs each property: a channel the frame does not
/// set is that property's value at the frame's offset, interpolated linearly between the
/// neighbouring frames that set it (the element's own value at 0% / 100% when none does);
/// `transform` itself takes the last frame's value before it (the element's at the start).
fn compose_frame_transforms(out: &mut [KeyframeValues], channels: &[FrameTransforms], s: &ComputedStyle) {
    if !channels_individual(channels, s) {
        for (f, c) in out.iter_mut().zip(channels) {
            f.transform = c.own.clone();
        }
        return;
    }
    let own_ind = s.motion.individual_transforms;
    // One channel's value at offset `o`: from the frames that set it, linear between them.
    fn at<T: Copy>(o: f64, pts: &[(f64, T)], mix: &dyn Fn(T, T, f64) -> T) -> T {
        let next = pts.iter().position(|p| p.0 >= o).unwrap_or(pts.len() - 1);
        if next == 0 || pts[next].0 <= o {
            return pts[next].1;
        }
        let (a, b) = (pts[next - 1], pts[next]);
        let u = if b.0 > a.0 { (o - a.0) / (b.0 - a.0) } else { 1.0 };
        mix(a.1, b.1, u)
    }
    fn points<T: Copy>(out: &[KeyframeValues], channels: &[FrameTransforms], get: &dyn Fn(&FrameTransforms) -> Option<T>, own: T) -> Vec<(f64, T)> {
        let mut pts: Vec<(f64, T)> = out.iter().zip(channels).filter_map(|(f, c)| get(c).map(|v| (f.offset, v))).collect();
        if pts.first().map(|p| p.0) != Some(0.0) {
            pts.insert(0, (0.0, own));
        }
        if pts.last().map(|p| p.0) != Some(1.0) {
            pts.push((1.0, own));
        }
        pts
    }
    let lerp = |a: f64, b: f64, u: f64| a + (b - a) * u;
    let len_parts = |l: Length| match l {
        Length::Px(v) => (v, 0.0),
        Length::Percent(p) => (0.0, p),
        Length::Calc { px, percent } => (px, percent),
        _ => (0.0, 0.0),
    };
    let mix_len = move |a: Length, b: Length, u: f64| {
        let ((ap, aq), (bp, bq)) = (len_parts(a), len_parts(b));
        let (px, pc) = (lerp(ap, bp, u), lerp(aq, bq, u));
        if pc == 0.0 { Length::Px(px) } else if px == 0.0 { Length::Percent(pc) } else { Length::Calc { px, percent: pc } }
    };
    let z = Length::Px(0.0);
    let tr = points(out, channels, &|c| c.translate.map(|t| t.unwrap_or((z, z))), own_ind.translate.unwrap_or((z, z)));
    let ro = points(out, channels, &|c| c.rotate.map(|r| r.unwrap_or(0.0)), own_ind.rotate.unwrap_or(0.0));
    let sc = points(out, channels, &|c| c.scale.map(|v| v.unwrap_or((1.0, 1.0))), own_ind.scale.unwrap_or((1.0, 1.0)));
    let mut own = s.own_transform().to_vec();
    for (f, c) in out.iter_mut().zip(channels) {
        if let Some(o) = &c.own {
            own = o.clone();
        }
        if !c.any() {
            f.transform = None;
            continue;
        }
        let ind = motion::IndividualTransforms {
            translate: Some(at(f.offset, &tr, &|a: (Length, Length), b: (Length, Length), u| (mix_len(a.0, b.0, u), mix_len(a.1, b.1, u)))),
            rotate: Some(at(f.offset, &ro, &|a: f64, b: f64, u| lerp(a, b, u))),
            scale: Some(at(f.offset, &sc, &|a: (f64, f64), b: (f64, f64), u| (lerp(a.0, b.0, u), lerp(a.1, b.1, u)))),
        };
        f.transform = Some(motion::compose(&ind, &own, true));
    }
}
