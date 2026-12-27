//! Text block reuse and the line-break cache: counters before/after on scenarios that
//! mirror `examples/bench` and the showcase live tick, cached == uncached equivalence, paint
//! variants, the memory budget, and backend paragraphs released exactly once.
//!
//! The counters are process-wide, so every test in this file holds `LOCK`.

use std::sync::atomic::{AtomicU64, Ordering::SeqCst};
use std::sync::{Arc, Mutex, MutexGuard};

use bake_css::Rgba;
use bake_text::*;

static LOCK: Mutex<()> = Mutex::new(());

fn lock() -> MutexGuard<'static, ()> {
    let g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    set_caching(true);
    reset_counters();
    g
}

fn style(size: f64, weight: i64, color: Rgba) -> TextStyle {
    TextStyle { font_size: size, font_weight: weight, color, ..Default::default() }
}

fn block_of(s: &TextStyle) -> BlockStyle {
    BlockStyle { text: s.clone(), ..Default::default() }
}

const GREY: Rgba = Rgba { r: 0.4, g: 0.4, b: 0.4, a: 1.0 };

/// Runs `step` and returns the counters it moved.
fn count(step: impl FnOnce()) -> TextCounters {
    let before = counters();
    step();
    counters().since(&before)
}

// MARK: - Equivalence: the cache never changes a result.

/// Texts over every white-space mode, tabs, preserved trailing spaces, CJK, hyphens.
fn corpus() -> Vec<(Vec<TextRun>, BlockStyle)> {
    let texts = [
        "one two three four five six seven eight nine ten",
        "Supercalifragilisticexpialidocious word and more words",
        "pre-wrap keeps   spaces\nand wraps long lines when needed ok   \n\nblank above   ",
        "a\tb\tccc dd\te   f",
        "가나다라마바사 아자차카 타파하。끝",
        "well-known state-of-the-art x ( y ) z",
        "trailing nbsp\u{00A0}\u{00A0} and ideographic\u{3000}space\u{3000}",
        "",
        "\n",
        "  leading spaces then text  ",
    ];
    let modes = [WhiteSpace::Normal, WhiteSpace::Nowrap, WhiteSpace::Pre, WhiteSpace::PreWrap, WhiteSpace::PreLine, WhiteSpace::BreakSpaces];
    let mut out = Vec::new();
    for t in texts {
        for ws in modes {
            for ls in [0.0, 1.5] {
                let s = TextStyle { font_size: 10.0, letter_spacing: ls, ..Default::default() };
                out.push((vec![TextRun::new(t, s.clone())], BlockStyle { text: s, white_space: ws, ..Default::default() }));
            }
        }
    }
    let small = TextStyle { font_size: 10.0, ..Default::default() };
    let big = TextStyle { font_size: 24.0, ..Default::default() };
    out.push((
        vec![TextRun::new("small run ", small.clone()), TextRun::new("BIG RUN ", big), TextRun::new("tail text", small.clone())],
        BlockStyle { text: small, ..Default::default() },
    ));
    out
}

#[test]
fn cached_lines_equal_fresh_greedy_at_every_width() {
    let _g = lock();
    let mut seed = 0x9E3779B97F4A7C15u64;
    let mut rand = move || {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed
    };
    for (runs, block) in corpus() {
        let cached = TextLayout::new(Arc::new(FixedBackend), runs.clone(), block.clone());
        let fresh = TextLayout::new(Arc::new(FixedBackend), runs, block);
        set_caching(false);
        let natural = fresh.measure(None).0;
        let min = fresh.min_content_width();
        let mut widths: Vec<Option<f64>> = vec![None, Some(0.5), Some(min), Some(natural), Some(natural - 1.0 / 64.0)];
        for w in (0..90).map(|k| k as f64 * 4.37) {
            widths.push(Some(w));
            widths.push(Some(w as f32 as f64));
        }
        let probes: Vec<f64> = widths.iter().flat_map(|&w| fresh.lines(w)).map(|l| l.width).collect();
        for p in probes {
            widths.extend([Some(p), Some(p.next_down()), Some(p.next_up()), Some(ceil_px(p, 1.0))]);
        }
        set_caching(true);
        // Shuffled, twice (the second round is served from the cache).
        for _ in 0..2 {
            for k in (1..widths.len()).rev() {
                widths.swap(k, (rand() % (k as u64 + 1)) as usize);
            }
            for &w in &widths {
                let got = cached.lines(w);
                set_caching(false);
                let want = fresh.lines(w);
                let want_measure = fresh.measure(w);
                set_caching(true);
                assert_eq!(got, want, "{:?} {:?} at {w:?}", cached.string(), cached.block().white_space);
                assert_eq!(cached.measure(w), want_measure);
            }
        }
    }
}

// MARK: - Keys, paint and alignment.

#[test]
fn keys_split_shaping_from_paint() {
    let _g = lock();
    let a = style(16.0, 400, Rgba::BLACK);
    let red = TextStyle { color: Rgba { r: 1.0, g: 0.0, b: 0.0, a: 1.0 }, underline: true, ..a.clone() };
    let k = |s: &TextStyle, align| TextKey::new(&[TextRun::new("Hello", s.clone())], &BlockStyle { text: a.clone(), text_align: align, ..Default::default() });
    let base = k(&a, TextAlign::Start);
    assert!(base.same_shaping(&k(&red, TextAlign::Start)));
    assert_ne!(base, k(&red, TextAlign::Start));
    assert!(base.same_shaping(&k(&a, TextAlign::Center)));
    for changed in [
        TextStyle { font_size: 17.0, ..a.clone() },
        TextStyle { font_weight: 700, ..a.clone() },
        TextStyle { italic: true, ..a.clone() },
        TextStyle { letter_spacing: 0.5, ..a.clone() },
        TextStyle { font_family: Arc::new(vec!["serif".into()]), ..a.clone() },
    ] {
        assert!(!base.same_shaping(&k(&changed, TextAlign::Start)), "{changed:?}");
    }
    // Run boundaries, line-height and white-space are shaping too.
    let two = TextKey::new(&[TextRun::new("Hel", a.clone()), TextRun::new("lo", a.clone())], &block_of(&a));
    assert!(!base.same_shaping(&two));
    let lh = TextKey::new(&[TextRun::new("Hello", a.clone())], &BlockStyle { line_height: LineHeight::Px(30.0), ..block_of(&a) });
    assert!(!base.same_shaping(&lh));
    let ws = TextKey::new(&[TextRun::new("Hello", a.clone())], &BlockStyle { white_space: WhiteSpace::Pre, ..block_of(&a) });
    assert!(!base.same_shaping(&ws));
    // The style key alone, for the core's per-element comparison.
    assert_eq!(TextStyleKey::from(&a), TextStyleKey::from(&red));
    assert_ne!(PaintKey::from(&a), PaintKey::from(&red));
}

/// A backend whose paragraphs remember the colour they were shaped with and count their drops;
/// `draw` records the colour of the paragraph it was handed.
#[derive(Default)]
struct Recording {
    shapes: AtomicU64,
    released: Arc<AtomicU64>,
    drawn: Mutex<Vec<Rgba>>,
}

struct Token {
    color: Rgba,
    released: Arc<AtomicU64>,
}

impl Drop for Token {
    fn drop(&mut self) {
        self.released.fetch_add(1, SeqCst);
    }
}

impl TextBackend for Recording {
    fn font_metrics(&self, s: &TextStyle) -> FontMetrics {
        FixedBackend.font_metrics(s)
    }
    fn shape(&self, text: &[u16], runs: &[ShapeRun<'_>]) -> Shaped {
        self.shapes.fetch_add(1, SeqCst);
        let advances = FixedBackend.shape(text, runs).advances;
        let color = runs.first().map_or(Rgba::BLACK, |r| r.style.color);
        Shaped { advances, paragraph: Paragraph(Box::new(Token { color, released: self.released.clone() })) }
    }
    fn line_breaks(&self, text: &[u16]) -> Vec<usize> {
        FixedBackend.line_breaks(text)
    }
    fn draw(&self, p: &Paragraph, _: &[LineBox], _: (f64, f64), _: PaintTarget) {
        self.drawn.lock().unwrap().push(p.downcast_ref::<Token>().unwrap().color);
    }
}

#[test]
fn unchanged_measure_and_draw_share_the_shaped_paragraph() {
    let _g = lock();
    let backend = Arc::new(Recording::default());
    let cache = TextCache::new(backend.clone());
    let font = style(16.0, 400, Rgba::BLACK);
    let get = || cache.get(vec![TextRun::new("AV office ", font.clone())], block_of(&font));
    let measured = get();
    let (_, h) = measured.measure(Some(240.0));
    let layout = measured.layout();
    assert_eq!(layout.glyph_advance(), layout.piece_width(0, layout.utf16().len()));
    get().draw((0.0, 0.0, 240.0, h), PaintTarget(std::ptr::null_mut()));
    assert_eq!(backend.shapes.load(SeqCst), 1);
    assert_eq!(backend.drawn.lock().unwrap().len(), 1);
    drop(measured);
    cache.clear();
    assert_eq!(backend.released.load(SeqCst), 1);
}

#[test]
fn paint_change_reuses_layout_and_lines_and_draws_new_paint() {
    let _g = lock();
    let backend = Arc::new(Recording::default());
    let cache = TextCache::new(backend.clone());
    let black = style(10.0, 400, Rgba::BLACK);
    let red = TextStyle { color: Rgba { r: 1.0, g: 0.0, b: 0.0, a: 1.0 }, ..black.clone() };
    let get = |s: &TextStyle, align| cache.get(vec![TextRun::new("aa bbbb cc", s.clone())], BlockStyle { text: black.clone(), text_align: align, ..Default::default() });
    let rect = (0.0, 0.0, 30.0, 36.0);
    let target = PaintTarget(std::ptr::null_mut());

    let a = get(&black, TextAlign::Start);
    a.draw(rect, target);
    let c = count(|| {
        let b = get(&red, TextAlign::Start);
        assert!(Arc::ptr_eq(a.layout(), b.layout()));
        assert_eq!(b.measure(Some(30.0)), a.measure(Some(30.0)));
        b.draw(rect, target);
        b.draw(rect, target);
        // Back to black: the layout's own paragraph, nothing shaped.
        get(&black, TextAlign::Start).draw(rect, target);
        // Alignment moves lines, nothing else.
        let centered = get(&black, TextAlign::Center);
        assert_eq!(centered.line_boxes(30.0)[0].x, 10.0);
        assert_eq!(a.line_boxes(30.0)[0].x, 0.0);
    });
    assert_eq!((c.layouts_created, c.line_breaks, c.shape_calls, c.paint_shapes), (0, 0, 1, 1));
    assert_eq!(*backend.drawn.lock().unwrap(), vec![Rgba::BLACK, red.color, red.color, Rgba::BLACK]);
    // A second red block shares the variant paragraph.
    let c = count(|| get(&red, TextAlign::Start).draw(rect, target));
    assert_eq!(c.shape_calls, 0);
}

// MARK: - Memory bound and release-once.

#[test]
fn budget_evicts_least_recently_used() {
    let _g = lock();
    let cache = TextCache::with_limits(Arc::new(FixedBackend), CacheLimits { max_entries: 3, max_cost: usize::MAX });
    let s = style(10.0, 400, Rgba::BLACK);
    let get = |t: &str| cache.get(vec![TextRun::new(t, s.clone())], block_of(&s));
    for t in ["a", "b", "c"] {
        get(t);
    }
    get("a"); // a is now the most recent
    get("d"); // evicts b
    let c = count(|| {
        get("a");
        get("c");
        get("d");
    });
    assert_eq!(c.layouts_created, 0);
    let c = count(|| {
        get("b");
    });
    assert_eq!((c.layouts_created, c.text_cache_evictions), (1, 1));
    assert_eq!(cache.stats().entries, 3);

    // Cost budget: UTF-16 units plus a per-entry overhead.
    cache.set_limits(CacheLimits { max_entries: 100, max_cost: 2 * (ENTRY_OVERHEAD + 10) });
    assert!(cache.stats().cost <= 2 * (ENTRY_OVERHEAD + 10));
    for t in ["0123456789", "abcdefghij", "ABCDEFGHIJ"] {
        get(t);
    }
    let st = cache.stats();
    assert_eq!((st.entries, st.cost), (2, 2 * (ENTRY_OVERHEAD + 10)));
}

#[test]
fn idle_entries_beyond_max_idle_are_swept_live_ones_stay() {
    // Text no block holds any more (a price that ticked, a row that scrolled away) is kept for
    // the MAX_IDLE most recently used entries only; entries live blocks hold are never swept.
    let _g = lock();
    let cache = TextCache::new(Arc::new(FixedBackend));
    let s = style(10.0, 400, Rgba::BLACK);
    let get = |t: &str| cache.get(vec![TextRun::new(t, s.clone())], block_of(&s));
    let live: Vec<TextBlock> = (0..300).map(|i| get(&format!("live {i}"))).collect();
    for i in 0..4 * MAX_IDLE {
        get(&format!("idle {i}"));
    }
    let st = cache.stats();
    assert!(st.entries <= live.len() + 2 * MAX_IDLE, "{st:?}");
    // The live blocks' entries are still cached (no shaping), and so are recent idle ones.
    let c = count(|| {
        for i in 0..live.len() {
            get(&format!("live {i}"));
        }
        get(&format!("idle {}", 4 * MAX_IDLE - 1));
    });
    assert_eq!(c.layouts_created, 0, "{c:?}");
    drop(live);
}

#[test]
fn every_backend_paragraph_is_released_exactly_once() {
    let _g = lock();
    let backend = Arc::new(Recording::default());
    let s = style(10.0, 400, Rgba::BLACK);
    let red = TextStyle { color: Rgba { r: 1.0, g: 0.0, b: 0.0, a: 1.0 }, ..s.clone() };
    let target = PaintTarget(std::ptr::null_mut());
    {
        let cache = TextCache::with_limits(backend.clone(), CacheLimits { max_entries: 1, max_cost: usize::MAX });
        let get = |t: &str, st: &TextStyle| cache.get(vec![TextRun::new(t, st.clone())], block_of(&s));
        // Evicted while a block is alive: released only when the block goes.
        let a = get("alpha", &s);
        let _b = get("beta", &s);
        assert_eq!(backend.released.load(SeqCst), 0);
        drop(a);
        assert_eq!(backend.released.load(SeqCst), 1);
        // Re-created after eviction: a new paragraph.
        let a2 = get("alpha", &s);
        assert_eq!(backend.shapes.load(SeqCst), 3);
        // Paint variant shaped at draw, then cleared with blocks alive.
        let a2_red = get("alpha", &red);
        a2_red.draw((0.0, 0.0, 100.0, 12.0), target);
        assert_eq!(backend.shapes.load(SeqCst), 4);
        // The cache holds alpha (+ its red variant); beta was evicted but `_b` is alive.
        cache.clear();
        assert_eq!(backend.released.load(SeqCst), 1, "every cached layout is still in use");
        drop(_b);
        assert_eq!(backend.released.load(SeqCst), 2);
        drop(a2_red);
        assert_eq!(backend.released.load(SeqCst), 3, "the red variant");
        drop(a2);
        assert_eq!(backend.released.load(SeqCst), 4);
    }
    let shapes = backend.shapes.load(SeqCst);
    assert_eq!(backend.released.load(SeqCst), shapes);

    // Replacing the installed backend drops the global cache with it.
    let installed = Arc::new(Recording::default());
    TextSystem::install(installed.clone());
    drop(TextSystem::text_block(vec![TextRun::new("global", s.clone())], block_of(&s)));
    assert_eq!(installed.released.load(SeqCst), 0, "the cache keeps it");
    TextSystem::install(Arc::new(FixedBackend));
    assert_eq!(installed.released.load(SeqCst), 1);
}

#[test]
fn repeated_ellipsis_measurements_reuse_the_width_until_fonts_change() {
    let _g = lock();
    let backend = Arc::new(Recording::default());
    TextSystem::install(backend.clone());
    let name = style(16.0, 600, Rgba::BLACK);
    let ticker = style(13.0, 400, GREY);
    let other_name = style(16.0, 600, GREY);
    for _ in 0..64 {
        assert_eq!(TextSystem::ellipsis(&name), ("\u{2026}", 8.0));
        assert_eq!(TextSystem::ellipsis(&ticker), ("\u{2026}", 6.5));
        assert_eq!(TextSystem::ellipsis(&other_name), ("\u{2026}", 8.0));
    }
    assert_eq!(backend.shapes.load(SeqCst), 2, "the name and ticker need one measurement each");
    assert_eq!(backend.released.load(SeqCst), 2, "only widths are cached");

    TextSystem::cache().clear();
    assert_eq!(TextSystem::ellipsis(&name), ("\u{2026}", 8.0));
    assert_eq!(backend.shapes.load(SeqCst), 3);

    let replacement = Arc::new(Recording::default());
    TextSystem::install(replacement.clone());
    assert_eq!(TextSystem::ellipsis(&name), ("\u{2026}", 8.0));
    assert_eq!(replacement.shapes.load(SeqCst), 1);
}

#[test]
fn caching_off_matches_the_swift_text_block() {
    let _g = lock();
    set_caching(false);
    let cache = TextCache::new(Arc::new(FixedBackend));
    let s = style(10.0, 400, Rgba::BLACK);
    let c = count(|| {
        let a = cache.get(vec![TextRun::new("aaaa bbbb", s.clone())], block_of(&s));
        let _ = cache.get(vec![TextRun::new("aaaa bbbb", s.clone())], block_of(&s));
        a.measure(None);
        a.measure(Some(30.0));
        a.draw((0.0, 0.0, 30.0, 24.0), PaintTarget(std::ptr::null_mut()));
    });
    set_caching(true);
    assert_eq!((c.layouts_created, c.shape_calls, c.line_breaks, c.line_cache_hits, c.text_cache_hits), (2, 2, 3, 0, 0));
}
