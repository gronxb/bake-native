//! Cascade and computed values (port of `Cascade/StyleResolver.swift`).

mod apply;
mod cascade;
mod copy;
mod inline_patch;
mod matching;
pub(crate) use matching::is_structural;
mod motion_resolve;
mod vars;

use std::cell::{Cell, OnceCell, RefCell};
use std::sync::Arc;

use crate::border::MEDIUM_LINE_WIDTH;
use crate::computed::ComputedStyle;
use crate::element::{El, NoElement, Page};
use crate::fxhash::FxHashMap;
use crate::inline::{self, InlineValue};
use crate::invalidation::{InvalidationIndex, LayerRule};
use crate::layers::{LayerTree, Specificity, UNLAYERED, scope_path_to_sheet};
use crate::media;
use crate::motion::KeyframesRule;
use crate::properties::{InlineFontSize, Prop, Spec};
use crate::registered_props::RegisteredProperty;
use crate::selectors::{self, ComplexSelector, PseudoElement};
use crate::shorthands::Declaration;
use crate::stylesheet::{self, Origin, StyleSheet};
use crate::text;
use crate::types::*;

pub use vars::{substitute_env, substitute_vars};
#[allow(unused_imports)]
pub(crate) use vars::{has_env, is_env_at, substitute};

#[derive(Clone)]
struct ActiveRule {
    /// Range into `decls`.
    start: usize,
    end: usize,
    containers: Vec<crate::media::ContainerQuery>,
    layer_rank: u32,
}

struct Entry {
    rule: usize,
    selector: Arc<ComplexSelector>,
    specificity: Specificity,
    layer_rank: u32,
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
    specificity: Specificity,
    layer_rank: u32,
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
    /// The inline font size, where the style needs it ([`cascade::SizeNeed`]).
    font_size: Option<(u8, u64)>,
}

struct Shared {
    _parent: Arc<ComputedStyle>,
    style: Arc<ComputedStyle>,
    reads_parent: bool,
    size_need: cascade::SizeNeed,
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
    /// `@property` definitions by `--name` (a later valid registration wins).
    registered_properties: FxHashMap<String, RegisteredProperty>,
    /// Parallel to `decls`: true for user-agent declarations.
    decl_user_agent: Vec<bool>,
    by_id: FxHashMap<String, Vec<Entry>>,
    by_class: FxHashMap<String, Vec<Entry>>,
    by_tag: FxHashMap<String, Vec<Entry>>,
    universal: Vec<Entry>,
    /// Rules whose subject is a `::before` / `::after` / `::placeholder` (never
    /// matched against the element itself; [`Self::resolve_pseudo`] tests them).
    pseudo_entries: Vec<(PseudoElement, Entry)>,
    /// Bitmask of [`PseudoElement`] kinds present in `pseudo_entries`.
    pseudo_mask: u8,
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
        ini.border_width = Edges::all(MEDIUM_LINE_WIDTH); // zeroed in post-processing while border-style is none
        let mut r = StyleResolver {
            environment,
            rules: Vec::new(),
            decls: Vec::new(),
            keyframes: FxHashMap::default(),
            registered_properties: FxHashMap::default(),
            decl_user_agent: Vec::new(),
            by_id: FxHashMap::default(),
            by_class: FxHashMap::default(),
            by_tag: FxHashMap::default(),
            universal: Vec::new(),
            pseudo_entries: Vec::new(),
            pseudo_mask: 0,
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
        let mut layer_tree = LayerTree::default();
        for (sheet_idx, sheet) in all.iter().enumerate() {
            if sheet.origin == Origin::Author {
                for path in &sheet.layer_order {
                    layer_tree.declare_path(&scope_path_to_sheet(path, sheet_idx));
                }
            }
        }
        let layer_ranks = layer_tree.ranks();
        for (sheet_idx, sheet) in all.iter().enumerate() {
            if sheet.origin == Origin::Author {
                for rp in &sheet.registered_properties {
                    r.registered_properties.insert(rp.name.clone(), rp.clone());
                }
            }
            for k in &sheet.keyframes {
                r.keyframes.insert(k.name.clone(), k.clone());
            }
            let ua = sheet.origin == Origin::UserAgent;
            for rule in &sheet.rules {
                if !rule.media.iter().all(|m| media::matches(m, &environment)) {
                    continue;
                }
                let layer_rank = if ua {
                    UNLAYERED
                } else {
                    rule.layer
                        .as_deref()
                        .and_then(|p| layer_ranks.get(&scope_path_to_sheet(p, sheet_idx)).copied())
                        .unwrap_or(UNLAYERED)
                };
                if !rule.selectors.iter().any(|s| !s.compounds.iter().any(|c| c.never_matches)) {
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
                r.rules.push(ActiveRule { start, end: r.decls.len(), containers: rule.containers.clone(), layer_rank });
                let layer_rule = LayerRule::of(&rule.declarations);
                r.invalidation.add_layer_rule(&rule.selectors, layer_rule);
                for sel in &rule.selectors {
                    if sel.compounds.iter().any(|c| c.never_matches) {
                        continue;
                    }
                    if !ua && is_structural(sel) {
                        r.has_structural_selectors = true;
                    }
                    r.invalidation.add(sel);
                    let selector = Arc::new(sel.clone());
                    r.invalidation.add_layer(&selector, layer_rule);
                    let e = Entry {
                        rule: ri,
                        selector,
                        specificity: sel.specificity,
                        layer_rank,
                        user_agent: ua,
                        ancestor_hashes: matching::required_hashes(sel),
                        simple: rule.containers.is_empty()
                            && sel.compounds.len() == 1
                            && sel.compounds[0].attrs.is_empty()
                            && sel.compounds[0].pseudos.is_empty(),
                    };
                    let subject = sel.subject();
                    if let Some(pe) = subject.pseudo_element {
                        r.pseudo_mask |= pe.bit();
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

    /// True when some active rule styles a `::before` / `::after` / `::placeholder`.
    pub fn has_pseudo_rules(&self) -> bool {
        !self.pseudo_entries.is_empty()
    }

    /// True when some active rule styles the specific pseudo-element `pe`.
    pub fn has_pseudo_rules_for(&self, pe: PseudoElement) -> bool {
        (self.pseudo_mask & pe.bit()) != 0
    }

    /// The computed style of `element`'s pseudo-element `pe`, inheriting from the
    /// element's own computed `style`; None when no rule styles it (it is not generated). The
    /// element's presentation hints and inline style do not apply to it.
    pub fn resolve_pseudo<E: CssElement>(&self, element: &E, pe: PseudoElement, style: &ComputedStyle) -> Option<ComputedStyle> {
        if !self.has_pseudo_rules_for(pe) {
            return None;
        }
        self.html_style();
        let el = El::Host(element.clone());
        let mut matched: Vec<Match> = self.with_page(|| {
            self.pseudo_entries
                .iter()
                .filter(|(p, e)| *p == pe && self.containers_match(e.rule, &el) && selectors::matches(&e.selector, &el))
                .map(|(_, e)| Match {
                    rule: e.rule,
                    specificity: e.specificity,
                    layer_rank: e.layer_rank,
                    user_agent: e.user_agent,
                })
                .collect()
        });
        if matched.is_empty() {
            return None;
        }
        matched.sort_by(|a, b| {
            b.user_agent
                .cmp(&a.user_agent)
                .then(a.layer_rank.cmp(&b.layer_rank))
                .then(a.specificity.cmp(&b.specificity))
                .then(a.rule.cmp(&b.rule))
        });
        Some(self.compute_matched(&el, matched, &[], None, Some(style), true).style)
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
    /// Elements with different `font_size`s share too, unless a value of the style needs the size.
    pub fn resolve_shared<E: CssElement>(
        &self,
        element: &E,
        font_size: Option<InlineFontSize>,
        parent: &Arc<ComputedStyle>,
    ) -> (Arc<ComputedStyle>, bool) {
        self.html_style();
        let el = El::Host(element.clone());
        if !self.caches.get() || inline::may_have_presentation_hints(el.tag()) {
            self.read_parent_box.set(false);
            let s = self.compute(&el, &[], font_size, Some(parent));
            return (Arc::new(s), self.read_parent_box.replace(false));
        }
        let matched = self.matched_rules(&el);
        let mut key = ShareKey {
            parent: Arc::as_ptr(parent) as usize,
            native_control: cascade::has_native_control(&el),
            rules: matched.iter().map(|m| m.rule as u32).collect(),
            font_size: None,
        };
        let size_key = font_size.map(InlineFontSize::key);
        {
            let share = self.share.borrow();
            let mut hit = share.get(&key);
            if size_key.is_some() && hit.is_none_or(|s| s.size_need.of(font_size)) {
                key.font_size = size_key;
                hit = share.get(&key);
            }
            if let Some(s) = hit {
                self.count(|c| c.shared += 1);
                return (s.style.clone(), s.reads_parent);
            }
        }
        self.read_parent_box.set(false);
        let computed = self.compute_matched(&el, matched, &[], font_size, Some(parent), false);
        let size_need = computed.size_need;
        if !size_need.of(font_size) {
            key.font_size = None;
        }
        let style = Arc::new(computed.style);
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
        share.insert(key, Shared { _parent: parent.clone(), style: style.clone(), reads_parent, size_need });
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
        self.html_style.get_or_init(|| self.compute::<NoElement>(&El::Html(None), &[], None, None))
    }
    pub fn body_style(&self) -> &ComputedStyle {
        if let Some(s) = self.body_style.get() {
            return s;
        }
        let parent = self.html_style();
        self.body_style.get_or_init(|| self.compute::<NoElement>(&El::Body(None), &[], None, Some(parent)))
    }
    pub fn root_style(&self) -> &ComputedStyle {
        if let Some(s) = self.root_style.get() {
            return s;
        }
        let parent = self.body_style();
        self.root_style.get_or_init(|| self.compute::<NoElement>(&El::Root(None), &[], None, Some(parent)))
    }

    /// What the browser paints behind everything: html's background, else body's (propagated),
    /// else the UA canvas color for the root color-scheme.
    pub fn canvas_background(&self) -> Rgba {
        Self::canvas_of(self.html_style(), self.body_style())
    }

    /// [`Self::canvas_background`] for these html and body styles.
    pub fn canvas_of(html: &ComputedStyle, body: &ComputedStyle) -> Rgba {
        let color = Self::canvas_source(html, body).background_color;
        color.filter(|c| c.a > 0.0).unwrap_or_else(|| html.canvas_color())
    }

    /// Whose background the window takes: html's when it paints one, a color or an image, else body's
    /// (CSS Backgrounds 3 §2.11.2).
    pub fn canvas_source<'a>(html: &'a ComputedStyle, body: &'a ComputedStyle) -> &'a ComputedStyle {
        let painted = html.background_color.is_some_and(|c| c.a > 0.0) || html.bg.has_image();
        if painted { html } else { body }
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
            let html = self.compute::<NoElement>(&El::Html(Some(page.clone())), &inline::declarations(&page.html.style), None, None);
            let body = self.compute::<NoElement>(&El::Body(Some(page.clone())), &inline::declarations(&page.body.style), None, Some(&html));
            let root = self.compute::<NoElement>(&El::Root(Some(page.clone())), &[], None, Some(&body));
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
        self.compute(&El::Host(element.clone()), &decls, None, parent)
    }

    /// [`Self::resolve`], and whether the style copies a non-inherited property from `parent`
    /// (an explicit `inherit`): then a parent change outside the inherited properties can change it.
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

    /// Same as `resolve` but with a CSS `style` attribute string, and `font_size` in place of its `font-size`.
    pub fn resolve_style_attribute<E: CssElement>(
        &self,
        element: &E,
        style_attribute: &str,
        font_size: Option<InlineFontSize>,
        parent: Option<&ComputedStyle>,
    ) -> ComputedStyle {
        let decls = stylesheet::parse_declarations(&text::strip_comments(style_attribute));
        self.compute(&El::Host(element.clone()), &decls, font_size, parent)
    }

    /// Number of rules (ignoring interaction state) that match `element`. Debug helper.
    pub fn matched_rule_count<E: CssElement>(&self, element: &E) -> usize {
        self.matched_rules(&El::Host(element.clone())).len()
    }
}
