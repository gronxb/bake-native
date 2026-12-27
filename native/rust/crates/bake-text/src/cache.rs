//! Text block reuse: a bounded cache of shaped layouts keyed by what shaping depends on, so a
//! restyle that leaves the text and its text-affecting style alone reuses the shaped paragraph
//! and its cached lines instead of shaping and breaking again.
//!
//! # Keys
//!
//! A paragraph's [`TextKey`] has two parts the core can compare cheaply:
//!
//! - **Shaping** ([`ShapeKey`]): the run text (concatenated, with run boundaries), each run's
//!   [`TextStyleKey`] (font family list, size, weight, italic, letter-spacing, font-variant-numeric)
//!   and the block's
//!   [`BlockKey`] (block font — line box metrics and tab stops come from it —, `line-height`,
//!   `white-space`). Advances, break opportunities and every line-breaking result depend on these
//!   and nothing else, so one [`TextLayout`] (with its line cache) serves every paragraph with an
//!   equal shaping key. `text-transform` is not a field: it changes the characters, so the core
//!   applies it before building runs and the key sees it through the text.
//! - **Paint** ([`PaintKey`] per run: colour, underline, line-through, `font-synthesis`) and `text-align`. They do
//!   not move a glyph or a line break, but a platform paragraph handle can bake paint in (the
//!   CoreText backend builds its typesetter from an attributed string with colour and underline,
//!   and draws from it). A paint-only change therefore reuses the layout and its lines (no line
//!   breaking) and asks the backend for one new drawable paragraph, lazily at the first draw
//!   ([`crate::TextCounters::paint_shapes`]). `text-align` only moves lines horizontally and is
//!   applied when positioning, never cached.
//!
//! Floats are compared by bit pattern, family lists by pointer first and then by content.
//!
//! # Memory
//!
//! [`CacheLimits`] bounds the cache by entry count and by total UTF-16 units (each unit carries an
//! 8-byte advance plus text and break storage); the least recently used layouts are evicted.
//! Within those bounds, entries no live block holds are kept for the [`MAX_IDLE`] most recently
//! used only (an amortized sweep drops the rest), so text that changes all the time (live
//! prices, a scrolled list) costs what is on screen plus that many, not the whole budget.
//! Each layout keeps at most [`crate::line_cache::MAX_RANGES`] definite-width line results plus
//! its unconstrained lines, and at most [`MAX_PAINT_VARIANTS`] extra paint paragraphs. A
//! [`TextBlock`] holds its layout by `Arc`, so a live block outlives eviction (its memory is owned
//! by the document, not the cache); evicting or clearing only drops the cache's reference, and
//! a backend paragraph is released once, when the last reference goes.
//!
//! The budget counts text only: per entry, up to [`MAX_PAINT_VARIANTS`] extra backend paragraphs,
//! the cached lines and the key's copy of the text come on top.
//!
//! # Invalidation
//!
//! Keys name fonts by CSS family list, not by the face the platform resolves. When the set of
//! fonts changes (a font registered at runtime, a system text-size change), the host clears the
//! cache ([`TextCache::clear`], `bake_text_cache_clear`) and rebuilds its blocks. Installing a new
//! backend replaces the process-wide cache.

use std::collections::{BTreeMap, HashMap};
use std::hash::{Hash, Hasher};
use std::ops::Range;
use std::sync::{Arc, Mutex, OnceLock};

use crate::backend::{LineBox, PaintTarget, Paragraph, ShapeRun, TextBackend};
use crate::counters::{self, PAINT_SHAPES, SHAPE_CALLS, TEXT_CACHE_EVICTIONS, TEXT_CACHE_HITS, TEXT_CACHE_MISSES};
use crate::layout::{Line, TextLayout, ellipsis};
use crate::style::{BlockStyle, LineHeight, OverflowWrap, TabSize, TextAlign, TextRun, TextStyle, WhiteSpace, WordBreak};

/// Extra paint paragraphs kept per cached layout (beyond the one it was shaped with).
pub const MAX_PAINT_VARIANTS: usize = 4;

const MAX_ELLIPSIS_FONTS: usize = 64;

/// The shaping-relevant part of a run style.
#[derive(Clone, Debug)]
pub struct TextStyleKey {
    font_family: Arc<Vec<String>>,
    font_size: u64,
    font_weight: i64,
    italic: bool,
    letter_spacing: u64,
    font_variant_numeric: u8,
    ellipsis: bool,
}

impl From<&TextStyle> for TextStyleKey {
    fn from(s: &TextStyle) -> Self {
        TextStyleKey {
            font_family: s.font_family.clone(),
            font_size: s.font_size.to_bits(),
            font_weight: s.font_weight,
            italic: s.italic,
            letter_spacing: s.letter_spacing.to_bits(),
            font_variant_numeric: s.font_variant_numeric,
            ellipsis: s.ellipsis,
        }
    }
}

impl PartialEq for TextStyleKey {
    fn eq(&self, o: &Self) -> bool {
        self.font_size == o.font_size
            && self.font_weight == o.font_weight
            && self.italic == o.italic
            && self.letter_spacing == o.letter_spacing
            && self.font_variant_numeric == o.font_variant_numeric
            && self.ellipsis == o.ellipsis
            && (Arc::ptr_eq(&self.font_family, &o.font_family) || self.font_family == o.font_family)
    }
}
impl Eq for TextStyleKey {}
impl Hash for TextStyleKey {
    fn hash<H: Hasher>(&self, h: &mut H) {
        (
            self.font_size,
            self.font_weight,
            self.italic,
            self.letter_spacing,
            self.font_variant_numeric,
            self.ellipsis,
        )
            .hash(h);
        self.font_family.hash(h);
    }
}

/// The paint part of a run style: what a drawable paragraph may bake in but layout never reads.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct PaintKey {
    color: [u64; 4],
    underline: bool,
    line_through: bool,
    synthesis: (bool, bool),
}

impl From<&TextStyle> for PaintKey {
    fn from(s: &TextStyle) -> Self {
        PaintKey {
            color: [s.color.r.to_bits(), s.color.g.to_bits(), s.color.b.to_bits(), s.color.a.to_bits()],
            underline: s.underline,
            line_through: s.line_through,
            synthesis: (s.font_synthesis_weight, s.font_synthesis_style),
        }
    }
}

/// The shaping-relevant part of a block style (`text-align` excluded: it only positions lines).
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct BlockKey {
    font: TextStyleKey,
    line_height: (u8, u64),
    white_space: WhiteSpace,
    tab_size: TabSize,
    word_break: WordBreak,
    overflow_wrap: OverflowWrap,
    /// The block font's metrics and line heights round at this scale ([`TextStyle::scale`]).
    scale: u64,
    /// The base direction it was shaped with.
    rtl: bool,
}

impl From<&BlockStyle> for BlockKey {
    fn from(b: &BlockStyle) -> Self {
        let line_height = match b.line_height {
            LineHeight::Normal => (0, 0),
            LineHeight::Px(v) => (1, v.to_bits()),
            LineHeight::Factor(f) => (2, f.to_bits()),
        };
        BlockKey {
            font: (&b.text).into(),
            line_height,
            white_space: b.white_space,
            tab_size: b.tab_size,
            word_break: b.word_break,
            overflow_wrap: b.overflow_wrap,
            scale: b.text.scale.to_bits(),
            rtl: b.rtl,
        }
    }
}

/// Everything a shaped layout (advances, break opportunities, lines) depends on.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct ShapeKey {
    text: Box<str>,
    /// Byte length and shaping style of each run.
    runs: Box<[(usize, TextStyleKey)]>,
    block: BlockKey,
}

/// The full identity of a text block: shaping (shared layout) + paint + alignment.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TextKey {
    pub shape: Arc<ShapeKey>,
    pub paint: Box<[PaintKey]>,
    pub align: TextAlign,
}

impl TextKey {
    pub fn new(runs: &[TextRun], block: &BlockStyle) -> Self {
        let mut text = String::with_capacity(runs.iter().map(|r| r.text.len()).sum());
        runs.iter().for_each(|r| text.push_str(&r.text));
        TextKey {
            shape: Arc::new(ShapeKey {
                text: text.into(),
                runs: runs.iter().map(|r| (r.text.len(), (&r.style).into())).collect(),
                block: block.into(),
            }),
            paint: paint_of(runs),
            align: block.text_align,
        }
    }

    /// Same layout (no reshaping, no line breaking) as `other`.
    pub fn same_shaping(&self, other: &TextKey) -> bool {
        Arc::ptr_eq(&self.shape, &other.shape) || self.shape == other.shape
    }
}

fn paint_of(runs: &[TextRun]) -> Box<[PaintKey]> {
    runs.iter().map(|r| PaintKey::from(&r.style)).collect()
}

/// A drawable paragraph for paint that differs from the layout's own, shaped at first draw.
type PaintSlot = Arc<OnceLock<Paragraph>>;
/// A block's paint variant: its slot and the run ranges (UTF-16) and styles to shape it with.
type PaintVariant = (PaintSlot, Box<[(Range<usize>, TextStyle)]>);

/// A text block the core keeps per text node: a shared shaped [`TextLayout`] (measure through
/// [`TextBlock::layout`] / [`crate::text_measure`]) plus this block's paint and alignment.
pub struct TextBlock {
    key: TextKey,
    layout: Arc<TextLayout>,
    /// Run ranges (UTF-16) and styles, kept only when this block paints differently from the
    /// layout's own runs.
    paint: Option<PaintVariant>,
}

impl TextBlock {
    /// A block with its own layout (no cache).
    pub fn uncached(backend: Arc<dyn TextBackend>, runs: Vec<TextRun>, block: BlockStyle) -> Self {
        let key = TextKey::new(&runs, &block);
        TextBlock { key, layout: Arc::new(TextLayout::new(backend, runs, block)), paint: None }
    }

    pub fn key(&self) -> &TextKey {
        &self.key
    }
    /// The shared layout (measure, lines, metrics). Its own `text-align` and paint may be another
    /// block's; position and draw through this block.
    pub fn layout(&self) -> &Arc<TextLayout> {
        &self.layout
    }
    pub fn text_align(&self) -> TextAlign {
        self.key.align
    }
    /// `(width, height)` wrapped at `max_width` (None = max-content).
    pub fn measure(&self, max_width: Option<f64>) -> (f64, f64) {
        self.layout.measure(max_width)
    }
    pub fn min_content_width(&self) -> f64 {
        self.layout.min_content_width()
    }
    /// The cached lines for a width class.
    pub fn lines(&self, max_width: Option<f64>) -> Arc<[Line]> {
        self.layout.cached_lines(max_width)
    }
    /// The cached lines at `width`, positioned with this block's `text-align`.
    pub fn line_boxes(&self, width: f64) -> Vec<LineBox> {
        self.layout.position(&self.layout.cached_lines(Some(width)), width, self.key.align)
    }

    /// The paragraph to draw: the layout's own, or this block's paint variant (shaped once).
    pub fn paragraph(&self) -> &Paragraph {
        match &self.paint {
            None => self.layout.paragraph(),
            Some((slot, runs)) => slot.get_or_init(|| {
                let shape_runs: Vec<ShapeRun<'_>> =
                    runs.iter().map(|(r, style)| ShapeRun { range: r.clone(), style }).collect();
                SHAPE_CALLS.add();
                PAINT_SHAPES.add();
                // The same base direction as the layout's paragraph: it draws its lines.
                self.layout.backend().shape_directed(self.layout.utf16(), &shape_runs, self.layout.block().rtl).paragraph
            }),
        }
    }

    /// Draws the cached lines into `target`, filling the content box `(x, y, width, height)`.
    pub fn draw(&self, rect: (f64, f64, f64, f64), target: PaintTarget) {
        self.layout.draw_lines(self.paragraph(), self.line_boxes(rect.2), (rect.0, rect.1), target);
    }
}

/// Cached layouts no live block uses that a [`TextCache`] keeps (the most recently used ones):
/// text that left the screen (a scrolled-away row, a price that ticked) comes back from these
/// without shaping. The rest of the idle entries go at the next sweep, so the cache holds what is
/// on screen plus this many, not up to [`CacheLimits::max_entries`] of stale text (each with its
/// platform paragraph, a few KB on CoreText).
pub const MAX_IDLE: usize = 1024;

/// Bounds of a [`TextCache`].
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct CacheLimits {
    /// Cached layouts.
    pub max_entries: usize,
    /// Sum over cached layouts of their UTF-16 length plus [`ENTRY_OVERHEAD`].
    pub max_cost: usize,
}

/// Cost of an entry beyond its text, in UTF-16 units (so empty texts count too).
pub const ENTRY_OVERHEAD: usize = 64;

impl Default for CacheLimits {
    /// 4096 layouts, 1M units (about 8 MiB of advances plus text and lines).
    fn default() -> Self {
        CacheLimits { max_entries: 4096, max_cost: 1 << 20 }
    }
}

/// Lookups on one cache.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct CacheStats {
    pub hits: u64,
    pub misses: u64,
    pub evictions: u64,
    pub entries: usize,
    pub cost: usize,
}

struct Entry {
    layout: Arc<TextLayout>,
    /// The paint the layout was shaped with.
    paint: Box<[PaintKey]>,
    /// Other paints seen for this layout, most recent first.
    variants: Vec<(Box<[PaintKey]>, PaintSlot)>,
    tick: u64,
    cost: usize,
}

struct Inner {
    map: HashMap<Arc<ShapeKey>, Entry>,
    ellipses: HashMap<(TextStyleKey, bool, bool), (&'static str, f64)>,
    /// tick -> key, least recently used first.
    order: BTreeMap<u64, Arc<ShapeKey>>,
    tick: u64,
    cost: usize,
    limits: CacheLimits,
    stats: CacheStats,
    /// Entry count at which idle entries beyond [`MAX_IDLE`] are swept.
    sweep_at: usize,
}

/// A bounded LRU cache of shaped layouts over one backend.
pub struct TextCache {
    backend: Arc<dyn TextBackend>,
    inner: Mutex<Inner>,
}

impl TextCache {
    pub fn new(backend: Arc<dyn TextBackend>) -> Self {
        Self::with_limits(backend, CacheLimits::default())
    }

    pub fn with_limits(backend: Arc<dyn TextBackend>, limits: CacheLimits) -> Self {
        TextCache {
            backend,
            inner: Mutex::new(Inner {
                map: HashMap::new(),
                ellipses: HashMap::new(),
                order: BTreeMap::new(),
                tick: 0,
                cost: 0,
                limits,
                stats: CacheStats::default(),
                sweep_at: 2 * MAX_IDLE,
            }),
        }
    }

    pub fn backend(&self) -> &Arc<dyn TextBackend> {
        &self.backend
    }

    /// An inserted ellipsis depends on the font, while the surrounding text may change every commit.
    pub fn ellipsis(&self, style: &TextStyle) -> (&'static str, f64) {
        if !counters::caching() {
            return ellipsis(self.backend.as_ref(), style);
        }
        let key = (TextStyleKey::from(style), style.font_synthesis_weight, style.font_synthesis_style);
        let generation = crate::system::TextSystem::generation();
        if let Some(value) = self.lock().ellipses.get(&key) {
            return *value;
        }
        let value = ellipsis(self.backend.as_ref(), style);
        let mut inner = self.lock();
        // Font registration can clear the cache while the backend measures the glyph.
        if generation == crate::system::TextSystem::generation() {
            if inner.ellipses.len() >= MAX_ELLIPSIS_FONTS {
                inner.ellipses.clear();
            }
            inner.ellipses.insert(key, value);
        }
        value
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// A block for `runs` in `block`: the cached layout when the shaping key matches (no shaping,
    /// lines from its cache), else a new layout, cached.
    pub fn get(&self, runs: Vec<TextRun>, block: BlockStyle) -> TextBlock {
        if !counters::caching() {
            TEXT_CACHE_MISSES.add();
            return TextBlock::uncached(self.backend.clone(), runs, block);
        }
        let key = TextKey::new(&runs, &block);
        if let Some(b) = self.lookup(&key, &runs) {
            return b;
        }
        TEXT_CACHE_MISSES.add();
        let layout = Arc::new(TextLayout::new(self.backend.clone(), runs, block));
        let mut inner = self.lock();
        inner.stats.misses += 1;
        inner.tick += 1;
        let tick = inner.tick;
        // Another thread inserted the same key meanwhile: keep that entry, return ours uncached.
        if inner.map.contains_key(&key.shape) {
            return TextBlock { key, layout, paint: None };
        }
        let cost = layout.utf16().len() + ENTRY_OVERHEAD;
        inner.cost += cost;
        inner.order.insert(tick, key.shape.clone());
        inner.map.insert(key.shape.clone(), Entry { layout: layout.clone(), paint: key.paint.clone(), variants: Vec::new(), tick, cost });
        Self::evict(&mut inner);
        if inner.map.len() >= inner.sweep_at {
            Self::sweep_idle(&mut inner);
        }
        TextBlock { key, layout, paint: None }
    }

    fn lookup(&self, key: &TextKey, runs: &[TextRun]) -> Option<TextBlock> {
        let mut guard = self.lock();
        let inner = &mut *guard;
        inner.tick += 1;
        let tick = inner.tick;
        let shape = inner.map.get_key_value(&key.shape)?.0.clone();
        let e = inner.map.get_mut(&shape)?;
        inner.order.remove(&e.tick);
        e.tick = tick;
        inner.order.insert(tick, shape.clone());
        inner.stats.hits += 1;
        TEXT_CACHE_HITS.add();
        let paint = (e.paint != key.paint).then(|| {
            let slot = match e.variants.iter().position(|(p, _)| *p == key.paint) {
                Some(i) => {
                    let v = e.variants.remove(i);
                    let slot = v.1.clone();
                    e.variants.insert(0, v);
                    slot
                }
                None => {
                    let slot: PaintSlot = Arc::new(OnceLock::new());
                    e.variants.insert(0, (key.paint.clone(), slot.clone()));
                    e.variants.truncate(MAX_PAINT_VARIANTS);
                    slot
                }
            };
            (slot, run_ranges(runs))
        });
        // The cached key's `Arc`, so equal blocks share one key and compare by pointer.
        Some(TextBlock { key: TextKey { shape, ..key.clone() }, layout: e.layout.clone(), paint })
    }

    fn evict(inner: &mut Inner) {
        while inner.map.len() > inner.limits.max_entries || (inner.cost > inner.limits.max_cost && !inner.map.is_empty()) {
            let Some((_, k)) = inner.order.pop_first() else { break };
            if let Some(e) = inner.map.remove(&k) {
                inner.cost -= e.cost;
                inner.stats.evictions += 1;
                TEXT_CACHE_EVICTIONS.add();
            }
        }
    }

    /// Drops idle entries (no block outside the cache holds their layout) beyond the
    /// [`MAX_IDLE`] most recently used. Amortized: the next sweep waits until the cache has grown
    /// by half again (at least [`MAX_IDLE`] entries).
    fn sweep_idle(inner: &mut Inner) {
        let mut idle = 0;
        let mut gone = Vec::new();
        for (&tick, k) in inner.order.iter().rev() {
            if inner.map.get(k).is_some_and(|e| Arc::strong_count(&e.layout) == 1) {
                idle += 1;
                if idle > MAX_IDLE {
                    gone.push(tick);
                }
            }
        }
        for tick in gone {
            if let Some(k) = inner.order.remove(&tick)
                && let Some(e) = inner.map.remove(&k)
            {
                inner.cost -= e.cost;
                inner.stats.evictions += 1;
                TEXT_CACHE_EVICTIONS.add();
            }
        }
        let n = inner.map.len();
        inner.sweep_at = n + (n / 2).max(MAX_IDLE);
    }

    /// Drops every cached layout (live blocks keep theirs).
    pub fn clear(&self) {
        crate::system::bump_generation();
        let mut inner = self.lock();
        inner.map.clear();
        inner.ellipses.clear();
        inner.order.clear();
        inner.cost = 0;
    }

    pub fn set_limits(&self, limits: CacheLimits) {
        let mut inner = self.lock();
        inner.limits = limits;
        Self::evict(&mut inner);
    }

    pub fn limits(&self) -> CacheLimits {
        self.lock().limits
    }

    pub fn stats(&self) -> CacheStats {
        let inner = self.lock();
        CacheStats { entries: inner.map.len(), cost: inner.cost, ..inner.stats }
    }
}

/// UTF-16 ranges and styles of the non-empty runs (as `TextLayout::new` hands them to `shape`).
fn run_ranges(runs: &[TextRun]) -> Box<[(Range<usize>, TextStyle)]> {
    let mut start = 0;
    let mut out = Vec::with_capacity(runs.len());
    for r in runs {
        let len = r.text.encode_utf16().count();
        if len > 0 {
            out.push((start..start + len, r.style.clone()));
        }
        start += len;
    }
    out.into()
}

#[cfg(test)]
mod font_variant_numeric_tests {
    use super::*;
    use bake_css::FontVariantNumeric;

    #[test]
    fn shape_key_distinguishes_font_variant_numeric() {
        let base_style = TextStyle::default();
        assert_eq!(base_style.font_variant_numeric, 0);

        let mut tnum_style = base_style.clone();
        tnum_style.font_variant_numeric = FontVariantNumeric::TABULAR_NUMS.bits();

        let block_normal = BlockStyle { text: base_style.clone(), ..BlockStyle::default() };
        let block_tnum = BlockStyle { text: tnum_style.clone(), ..BlockStyle::default() };

        let k_normal = TextKey::new(&[TextRun::new("12345", base_style.clone())], &block_normal);
        let k_tnum_run = TextKey::new(&[TextRun::new("12345", tnum_style.clone())], &block_normal);
        let k_tnum_both = TextKey::new(&[TextRun::new("12345", tnum_style)], &block_tnum);

        assert!(!k_normal.same_shaping(&k_tnum_run));
        assert!(!k_tnum_run.same_shaping(&k_tnum_both));
        assert_eq!(
            k_normal.shape,
            TextKey::new(&[TextRun::new("12345", base_style)], &block_normal).shape
        );
    }

    #[test]
    fn text_style_from_computed_copies_font_variant_numeric_bits() {
        let mut cs = bake_css::ComputedStyle::default();
        let expected = FontVariantNumeric::from_bits(
            FontVariantNumeric::TABULAR_NUMS.bits() | FontVariantNumeric::SLASHED_ZERO.bits(),
        );
        cs.c1.write().font_variant_numeric = expected;
        let ts = TextStyle::from(&cs);
        assert_eq!(ts.font_variant_numeric, expected.bits());
    }
}
