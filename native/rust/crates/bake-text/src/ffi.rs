//! C ABI for platform text backends written outside Rust (Apple: Swift on CoreText).
//!
//! A host fills an [`BakeTextCallbacks`] table and calls [`bake_text_install_callbacks`] once at
//! startup; from then on [`TextSystem`] shapes, measures and draws through those callbacks while
//! line breaking and line boxes stay in Rust. The `bake_text_layout_*` functions expose the shared
//! layout to the host (and to the Apple golden tests). The C declarations are in
//! `native/rust/apple/Sources/CBakeText/include/bake_text.h`; keep both in sync.
//!
//! Text is UTF-16 everywhere (offsets, lengths). Callbacks may be called from any thread and must
//! be thread-safe; strings and arrays passed to them are valid only during the call.

use std::ffi::c_void;
use std::sync::Arc;

use bake_css::Rgba;

use crate::backend::{FontMetrics, LineBox, LineWidth, PaintTarget, Paragraph, ShapeRun, Shaped, TextBackend};
use crate::cache::{CacheLimits, TextBlock};
use crate::counters::{self, PARAGRAPHS_RELEASED, TextCounters};
use crate::style::{BlockStyle, LineHeight, OverflowWrap, TextAlign, TextRun, TextStyle, WhiteSpace, WordBreak};
use crate::system::TextSystem;

/// A UTF-8 string slice.
#[repr(C)]
#[derive(Clone, Copy)]
pub struct BakeTextStr {
    pub ptr: *const u8,
    pub len: usize,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct BakeTextStyle {
    /// CSS font-family list, priority order.
    pub families: *const BakeTextStr,
    pub family_count: usize,
    pub font_size: f64,
    pub letter_spacing: f64,
    /// sRGB r, g, b, a in 0...1.
    pub color: [f64; 4],
    pub font_weight: i32,
    pub italic: u8,
    pub underline: u8,
    pub line_through: u8,
    /// 1: the ellipsis the core inserted (`text-overflow`, `-webkit-line-clamp`;
    /// [`TextStyle::ellipsis`]): shaped apart from the line, as Blink does. It sits in what was
    /// padding, so a caller that zeroes the struct gets 0 (ordinary text).
    pub ellipsis: u8,
    /// CSS `font-synthesis: none` parts (`BAKE_TEXT_NO_*_SYNTHESIS` bits): no synthetic bold /
    /// oblique for an `@font-face` face that lacks the weight / style. Former padding, so a caller
    /// that zeroes the struct gets `auto` (synthesis allowed).
    pub no_synthesis: u8,
}

pub const BAKE_TEXT_NO_WEIGHT_SYNTHESIS: u8 = 1;
pub const BAKE_TEXT_NO_STYLE_SYNTHESIS: u8 = 2;

impl BakeTextStyle {
    /// `font-synthesis` (weight, style): whether synthetic bold / oblique is allowed.
    fn synthesis(&self) -> (bool, bool) {
        (self.no_synthesis & BAKE_TEXT_NO_WEIGHT_SYNTHESIS == 0, self.no_synthesis & BAKE_TEXT_NO_STYLE_SYNTHESIS == 0)
    }
}

/// A styled range of a paragraph (UTF-16 offsets).
#[repr(C)]
#[derive(Clone, Copy)]
pub struct BakeTextRun {
    pub start: usize,
    pub length: usize,
    pub style: BakeTextStyle,
}

pub const BAKE_TEXT_LINE_HEIGHT_NORMAL: u8 = 0;
pub const BAKE_TEXT_LINE_HEIGHT_PX: u8 = 1;
pub const BAKE_TEXT_LINE_HEIGHT_FACTOR: u8 = 2;

#[repr(C)]
#[derive(Clone, Copy)]
pub struct BakeTextBlock {
    pub style: BakeTextStyle,
    /// px or factor, per `line_height_kind`.
    pub line_height: f64,
    /// `BAKE_TEXT_LINE_HEIGHT_*`.
    pub line_height_kind: u8,
    /// normal 0, nowrap 1, pre 2, pre-wrap 3, pre-line 4, break-spaces 5.
    pub white_space: u8,
    /// start 0, left 1, center 2, right 3, end 4, justify 5.
    pub text_align: u8,
    /// `word-break`: normal 0, break-all 1, keep-all 2 (`break-word` arrives as normal +
    /// overflow-wrap anywhere). Padding before the field existed, so zero is `normal`.
    pub word_break: u8,
    /// `overflow-wrap`: normal 0, break-word 1, anywhere 2.
    pub overflow_wrap: u8,
    /// `direction`: ltr 0, rtl 1 (the paragraph's base direction).
    pub direction: u8,
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
pub struct BakeTextFontMetrics {
    pub ascent: f64,
    pub descent: f64,
    pub leading: f64,
    pub normal_line_height: f64,
    pub space_advance: f64,
    /// Blink's `FontMetrics::XHeight` in px, unrounded (bake-text/X-HEIGHT.md). Negative or NaN:
    /// the font has none, and Blink's fallback (the rounded ascent * 0.56) applies. 0: the
    /// backend does not report it ([`TextBackend::x_height`] is `None`).
    pub x_height: f64,
}

/// A positioned line (see [`LineBox`]).
#[repr(C)]
#[derive(Clone, Copy, Default)]
pub struct BakeTextLine {
    pub start: usize,
    pub end: usize,
    pub width: f64,
    pub x: f64,
    pub top: f64,
    pub baseline: f64,
}

/// The platform backend. `context` is passed back to every callback.
#[repr(C)]
#[derive(Clone, Copy)]
pub struct BakeTextCallbacks {
    pub context: *mut c_void,
    /// Metrics of the font `style` resolves to.
    pub font_metrics: unsafe extern "C" fn(context: *mut c_void, style: *const BakeTextStyle, out: *mut BakeTextFontMetrics),
    /// Shapes the whole paragraph; writes `length` advances (one per UTF-16 unit, 0 inside a
    /// cluster, letter-spacing included) and returns the backend's paragraph object for `draw`
    /// and `line_width` (released through `release`; may be null). `base_rtl` (1): the
    /// paragraph's base direction is right to left, and its lines are drawn with it.
    pub shape: unsafe extern "C" fn(
        context: *mut c_void,
        text: *const u16,
        length: usize,
        runs: *const BakeTextRun,
        run_count: usize,
        out_advances: *mut f64,
        base_rtl: u8,
    ) -> *mut c_void,
    /// Optional (null: layout sums the advances). The platform's width of the line
    /// `start..end` of `paragraph` (trailing whitespace included) and of its hanging trailing
    /// whitespace.
    pub line_width: Option<
        unsafe extern "C" fn(
            context: *mut c_void,
            paragraph: *mut c_void,
            start: usize,
            end: usize,
            out_typographic: *mut f64,
            out_trailing_whitespace: *mut f64,
        ),
    >,
    /// The platform line-break iterator's opportunities (UTF-16 offsets where a line may
    /// start), ascending; writes at most `capacity` (== `length`) and returns the count.
    pub line_breaks:
        unsafe extern "C" fn(context: *mut c_void, text: *const u16, length: usize, out: *mut usize, capacity: usize) -> usize,
    /// Draws `lines` of `paragraph` at `origin` (content box top-left, y down) into `target`.
    pub draw: unsafe extern "C" fn(
        context: *mut c_void,
        paragraph: *mut c_void,
        lines: *const BakeTextLine,
        line_count: usize,
        origin_x: f64,
        origin_y: f64,
        target: *mut c_void,
    ),
    /// Releases a paragraph returned by `shape`.
    pub release: unsafe extern "C" fn(context: *mut c_void, paragraph: *mut c_void),
}

/// A [`TextBackend`] over C callbacks.
pub struct CallbackBackend {
    cb: BakeTextCallbacks,
}

// The callback contract requires thread-safe callbacks.
unsafe impl Send for CallbackBackend {}
unsafe impl Sync for CallbackBackend {}

struct CallbackParagraph {
    ptr: *mut c_void,
    cb: BakeTextCallbacks,
}
unsafe impl Send for CallbackParagraph {}
unsafe impl Sync for CallbackParagraph {}
impl Drop for CallbackParagraph {
    fn drop(&mut self) {
        if !self.ptr.is_null() {
            PARAGRAPHS_RELEASED.add();
            unsafe { (self.cb.release)(self.cb.context, self.ptr) }
        }
    }
}

/// A `TextStyle` as C, with the family slices it points into.
struct CStyle {
    _families: Vec<BakeTextStr>,
    style: BakeTextStyle,
}

impl CStyle {
    fn new(s: &TextStyle) -> Self {
        let families: Vec<BakeTextStr> = s.font_family.iter().map(|f| BakeTextStr { ptr: f.as_ptr(), len: f.len() }).collect();
        let style = BakeTextStyle {
            families: families.as_ptr(),
            family_count: families.len(),
            font_size: s.font_size,
            letter_spacing: s.letter_spacing,
            color: [s.color.r, s.color.g, s.color.b, s.color.a],
            font_weight: s.font_weight as i32,
            italic: s.italic as u8,
            underline: s.underline as u8,
            line_through: s.line_through as u8,
            ellipsis: s.ellipsis as u8,
            no_synthesis: if s.font_synthesis_weight { 0 } else { BAKE_TEXT_NO_WEIGHT_SYNTHESIS }
                | if s.font_synthesis_style { 0 } else { BAKE_TEXT_NO_STYLE_SYNTHESIS },
        };
        CStyle { _families: families, style }
    }
}

impl CallbackBackend {
    /// # Safety
    /// The callbacks must be valid for the life of the backend and thread-safe.
    pub unsafe fn new(cb: BakeTextCallbacks) -> Self {
        CallbackBackend { cb }
    }
}

impl CallbackBackend {
    fn c_metrics(&self, style: &TextStyle) -> BakeTextFontMetrics {
        let cs = CStyle::new(style);
        let mut m = BakeTextFontMetrics::default();
        unsafe { (self.cb.font_metrics)(self.cb.context, &cs.style, &mut m) };
        m
    }
}

impl TextBackend for CallbackBackend {
    fn font_metrics(&self, style: &TextStyle) -> FontMetrics {
        let m = self.c_metrics(style);
        FontMetrics {
            ascent: m.ascent,
            descent: m.descent,
            leading: m.leading,
            normal_line_height: m.normal_line_height,
            space_advance: m.space_advance,
        }
    }

    /// The `x_height` the callbacks report (on Apple, CoreText through Blink's Apple rule:
    /// bake-text/X-HEIGHT.md). Blink's fallback, the rounded ascent * 0.56, when the font has
    /// none; `None` when the callbacks report 0.
    fn x_height(&self, style: &TextStyle) -> Option<f64> {
        let m = self.c_metrics(style);
        if m.x_height > 0.0 {
            Some(m.x_height)
        } else if m.x_height == 0.0 {
            None
        } else {
            Some(m.ascent * 0.56)
        }
    }

    /// The Core Text package shapes the paragraph as one attributed string.
    fn kerns_over_seams(&self) -> bool {
        true
    }

    fn shape(&self, text: &[u16], runs: &[ShapeRun<'_>]) -> Shaped {
        self.shape_directed(text, runs, false)
    }

    fn shape_directed(&self, text: &[u16], runs: &[ShapeRun<'_>], rtl: bool) -> Shaped {
        let styles: Vec<CStyle> = runs.iter().map(|r| CStyle::new(r.style)).collect();
        let cruns: Vec<BakeTextRun> = runs
            .iter()
            .zip(&styles)
            .map(|(r, s)| BakeTextRun { start: r.range.start, length: r.range.len(), style: s.style })
            .collect();
        let mut advances = vec![0.0; text.len()];
        let ptr = unsafe {
            (self.cb.shape)(
                self.cb.context,
                text.as_ptr(),
                text.len(),
                cruns.as_ptr(),
                cruns.len(),
                advances.as_mut_ptr(),
                u8::from(rtl),
            )
        };
        Shaped { advances, paragraph: Paragraph(Box::new(CallbackParagraph { ptr, cb: self.cb })) }
    }

    fn line_width(&self, paragraph: &Paragraph, start: usize, end: usize) -> Option<LineWidth> {
        let f = self.cb.line_width?;
        let p = paragraph.downcast_ref::<CallbackParagraph>()?;
        let mut w = LineWidth::default();
        unsafe { f(self.cb.context, p.ptr, start, end, &mut w.typographic, &mut w.trailing_whitespace) };
        Some(w)
    }

    fn line_breaks(&self, text: &[u16]) -> Vec<usize> {
        let mut out = vec![0usize; text.len()];
        let n = unsafe { (self.cb.line_breaks)(self.cb.context, text.as_ptr(), text.len(), out.as_mut_ptr(), out.len()) };
        out.truncate(n.min(text.len()));
        out
    }

    fn draw(&self, paragraph: &Paragraph, lines: &[LineBox], origin: (f64, f64), target: PaintTarget) {
        let Some(p) = paragraph.downcast_ref::<CallbackParagraph>() else { return };
        let cl: Vec<BakeTextLine> = lines.iter().map(c_line).collect();
        unsafe { (self.cb.draw)(self.cb.context, p.ptr, cl.as_ptr(), cl.len(), origin.0, origin.1, target.0) }
    }
}

fn c_line(l: &LineBox) -> BakeTextLine {
    BakeTextLine { start: l.start, end: l.end, width: l.width, x: l.x, top: l.top, baseline: l.baseline }
}

// MARK: - C -> Rust values

unsafe fn slice<'a, T>(ptr: *const T, len: usize) -> &'a [T] {
    if len == 0 || ptr.is_null() { &[] } else { unsafe { std::slice::from_raw_parts(ptr, len) } }
}

unsafe fn text_style(s: &BakeTextStyle) -> TextStyle {
    let families = unsafe { slice(s.families, s.family_count) }
        .iter()
        .map(|f| String::from_utf8_lossy(unsafe { slice(f.ptr, f.len) }).into_owned())
        .collect();
    TextStyle {
        font_family: Arc::new(families),
        font_size: s.font_size,
        font_weight: s.font_weight as i64,
        italic: s.italic != 0,
        letter_spacing: s.letter_spacing,
        color: Rgba { r: s.color[0], g: s.color[1], b: s.color[2], a: s.color[3] },
        underline: s.underline != 0,
        line_through: s.line_through != 0,
        ellipsis: s.ellipsis != 0,
        font_synthesis_weight: s.synthesis().0,
        font_synthesis_style: s.synthesis().1,
        // Hosts draw what the core laid out, at the scale it laid text out for.
        scale: TextSystem::device_scale(),
        ..TextStyle::default()
    }
}

unsafe fn block_style(b: &BakeTextBlock) -> BlockStyle {
    BlockStyle {
        text: unsafe { text_style(&b.style) },
        line_height: match b.line_height_kind {
            BAKE_TEXT_LINE_HEIGHT_PX => LineHeight::Px(b.line_height),
            BAKE_TEXT_LINE_HEIGHT_FACTOR => LineHeight::Factor(b.line_height),
            _ => LineHeight::Normal,
        },
        white_space: match b.white_space {
            1 => WhiteSpace::Nowrap,
            2 => WhiteSpace::Pre,
            3 => WhiteSpace::PreWrap,
            4 => WhiteSpace::PreLine,
            5 => WhiteSpace::BreakSpaces,
            _ => WhiteSpace::Normal,
        },
        word_break: match b.word_break {
            1 => WordBreak::BreakAll,
            2 => WordBreak::KeepAll,
            _ => WordBreak::Normal,
        },
        overflow_wrap: match b.overflow_wrap {
            1 => OverflowWrap::BreakWord,
            2 => OverflowWrap::Anywhere,
            _ => OverflowWrap::Normal,
        },
        text_align: match b.text_align {
            1 => TextAlign::Left,
            2 => TextAlign::Center,
            3 => TextAlign::Right,
            4 => TextAlign::End,
            5 => TextAlign::Justify,
            _ => TextAlign::Start,
        },
        rtl: b.direction == 1,
        tab_size: Default::default(),
    }
}

fn max_width(w: f64) -> Option<f64> {
    w.is_finite().then_some(w)
}

// MARK: - Exports

/// Installs the platform backend as the process-wide [`TextSystem`] backend.
///
/// # Safety
/// `callbacks` must point to a valid table whose functions stay valid for the process lifetime.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_text_install_callbacks(callbacks: *const BakeTextCallbacks) {
    let cb = unsafe { *callbacks };
    TextSystem::install(Arc::new(unsafe { CallbackBackend::new(cb) }));
}

/// An opaque text block ([`TextBlock`]: a shaped layout, its line cache, its paint).
pub struct BakeTextLayout(TextBlock);

/// A layout of `text` (UTF-16) with styled `runs` in a block, shaped for this block alone; null
/// when no backend is installed.
///
/// # Safety
/// Pointers must be valid for the given lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_text_layout_new(
    text: *const u16,
    length: usize,
    runs: *const BakeTextRun,
    run_count: usize,
    block: *const BakeTextBlock,
) -> *mut BakeTextLayout {
    let Some(backend) = TextSystem::installed() else { return std::ptr::null_mut() };
    let (runs, block) = unsafe { runs_and_block(text, length, runs, run_count, block) };
    Box::into_raw(Box::new(BakeTextLayout(TextBlock::uncached(backend, runs, block))))
}

/// Like [`bake_text_layout_new`], through the process-wide text cache: a block whose text and
/// shaping style match a cached one reuses its shaped paragraph and line results.
///
/// # Safety
/// Pointers must be valid for the given lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_text_layout_new_cached(
    text: *const u16,
    length: usize,
    runs: *const BakeTextRun,
    run_count: usize,
    block: *const BakeTextBlock,
) -> *mut BakeTextLayout {
    if TextSystem::installed().is_none() {
        return std::ptr::null_mut();
    }
    let (runs, block) = unsafe { runs_and_block(text, length, runs, run_count, block) };
    Box::into_raw(Box::new(BakeTextLayout(TextSystem::text_block(runs, block))))
}

unsafe fn runs_and_block(
    text: *const u16,
    length: usize,
    runs: *const BakeTextRun,
    run_count: usize,
    block: *const BakeTextBlock,
) -> (Vec<TextRun>, BlockStyle) {
    let text = unsafe { slice(text, length) };
    let runs: Vec<TextRun> = unsafe { slice(runs, run_count) }
        .iter()
        .map(|r| {
            let start = r.start.min(text.len());
            let end = (r.start + r.length).min(text.len());
            TextRun { text: String::from_utf16_lossy(&text[start..end]), style: unsafe { text_style(&r.style) } }
        })
        .collect();
    (runs, unsafe { block_style(&*block) })
}

/// # Safety
/// `layout` must come from [`bake_text_layout_new`] (or be null).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_text_layout_free(layout: *mut BakeTextLayout) {
    if !layout.is_null() {
        drop(unsafe { Box::from_raw(layout) });
    }
}

/// Whether `a` and `b` share one shaped paragraph (and its line cache): 1 or 0.
///
/// # Safety
/// Both must be valid layouts.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_text_layout_shares_shaping(a: *const BakeTextLayout, b: *const BakeTextLayout) -> u8 {
    Arc::ptr_eq(unsafe { &(*a).0 }.layout(), unsafe { &(*b).0 }.layout()) as u8
}

/// Size of the text wrapped at `max_width` (not finite: no wrapping).
///
/// # Safety
/// `layout` must be valid; outputs must be writable.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_text_layout_measure(layout: *const BakeTextLayout, max_width_px: f64, out_width: *mut f64, out_height: *mut f64) {
    let (w, h) = unsafe { &(*layout).0 }.measure(max_width(max_width_px));
    unsafe {
        *out_width = w;
        *out_height = h;
    }
}

/// CSS min-content width.
///
/// # Safety
/// `layout` must be valid.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_text_layout_min_content_width(layout: *const BakeTextLayout) -> f64 {
    unsafe { &(*layout).0 }.min_content_width()
}

/// The line box height.
///
/// # Safety
/// `layout` must be valid.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_text_layout_line_height(layout: *const BakeTextLayout) -> f64 {
    unsafe { &(*layout).0 }.layout().line_height()
}

/// The lines at `max_width` (not finite: no wrapping; then positioned in a 0-wide box). Writes
/// at most `capacity` lines and returns the line count.
///
/// # Safety
/// `layout` must be valid; `out` writable for `capacity` lines.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_text_layout_lines(
    layout: *const BakeTextLayout,
    max_width_px: f64,
    out: *mut BakeTextLine,
    capacity: usize,
) -> usize {
    let b = unsafe { &(*layout).0 };
    let l = b.layout();
    let boxes: Vec<LineBox> = match max_width(max_width_px) {
        Some(w) => b.line_boxes(w),
        None => {
            let half = (l.line_height() - (l.metrics().ascent + l.metrics().descent)) / 2.0;
            l.lines(None)
                .iter()
                .enumerate()
                .map(|(i, ln)| {
                    let top = i as f64 * l.line_height();
                    LineBox { start: ln.start, end: ln.end, width: ln.width, x: 0.0, top, baseline: top + half + l.metrics().ascent }
                })
                .collect()
        }
    };
    for (i, b) in boxes.iter().take(capacity).enumerate() {
        unsafe { *out.add(i) = c_line(b) };
    }
    boxes.len()
}

/// Draws into `target` filling the content box (y down).
///
/// # Safety
/// `layout` must be valid; `target` is what the installed backend's `draw` expects.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_text_layout_draw(layout: *const BakeTextLayout, x: f64, y: f64, width: f64, height: f64, target: *mut c_void) {
    unsafe { &(*layout).0 }.draw((x, y, width, height), PaintTarget(target));
}

/// The CSS line box height for a block (NaN when no backend is installed).
///
/// # Safety
/// `block` must be valid.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_text_line_height(block: *const BakeTextBlock) -> f64 {
    if TextSystem::installed().is_none() {
        return f64::NAN;
    }
    TextSystem::line_height(&unsafe { block_style(&*block) })
}

/// Width of `text` on one line in `style`'s font, no letter-spacing (NaN when no backend).
///
/// # Safety
/// Pointers must be valid.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_text_width(text: *const u16, length: usize, style: *const BakeTextStyle) -> f64 {
    if TextSystem::installed().is_none() {
        return f64::NAN;
    }
    let s = String::from_utf16_lossy(unsafe { slice(text, length) });
    TextSystem::width(&s, &unsafe { text_style(&*style) })
}

/// Text work counters (see [`TextCounters`]).
#[repr(C)]
#[derive(Clone, Copy, Default)]
pub struct BakeTextCounters {
    pub layouts_created: u64,
    pub shape_calls: u64,
    pub paint_shapes: u64,
    pub line_breaks: u64,
    pub line_cache_hits: u64,
    pub text_cache_hits: u64,
    pub text_cache_misses: u64,
    pub text_cache_evictions: u64,
    pub paragraphs_released: u64,
}

impl From<TextCounters> for BakeTextCounters {
    fn from(c: TextCounters) -> Self {
        BakeTextCounters {
            layouts_created: c.layouts_created,
            shape_calls: c.shape_calls,
            paint_shapes: c.paint_shapes,
            line_breaks: c.line_breaks,
            line_cache_hits: c.line_cache_hits,
            text_cache_hits: c.text_cache_hits,
            text_cache_misses: c.text_cache_misses,
            text_cache_evictions: c.text_cache_evictions,
            paragraphs_released: c.paragraphs_released,
        }
    }
}

/// The process-wide text counters.
///
/// # Safety
/// `out` must be writable.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_text_counters(out: *mut BakeTextCounters) {
    unsafe { *out = counters::counters().into() };
}

/// Zeroes the text counters.
#[unsafe(no_mangle)]
pub extern "C" fn bake_text_counters_reset() {
    counters::reset_counters();
}

/// Turns the text and line caches on (nonzero, default) or off (before/after measurements).
#[unsafe(no_mangle)]
pub extern "C" fn bake_text_set_caching(enabled: u8) {
    counters::set_caching(enabled != 0);
}

/// Drops every layout cached by the process-wide text cache (live layouts keep theirs).
#[unsafe(no_mangle)]
pub extern "C" fn bake_text_cache_clear() {
    if TextSystem::installed().is_some() {
        TextSystem::cache().clear();
    }
}

/// Bounds the process-wide text cache: at most `max_entries` layouts and `max_cost` UTF-16
/// units (text length plus a per-entry overhead), least recently used evicted first.
#[unsafe(no_mangle)]
pub extern "C" fn bake_text_cache_set_limits(max_entries: usize, max_cost: usize) {
    if TextSystem::installed().is_some() {
        TextSystem::cache().set_limits(CacheLimits { max_entries, max_cost });
    }
}

// ---------------------------------------------------------------- @font-face (app faces)

/// A snapshot of the process's app faces (`crate::faces::app_faces`), retained by the host.
pub struct BakeTextFaces(Arc<crate::faces::FontFaceSet>);

/// One resolved `font-family` entry (`crate::faces::Resolved`): `face` >= 0 is an app face of
/// the snapshot, drawn at `weight` (`wght` of a variable face) with the given synthesis
/// (paint only); `face` < 0 is the platform family `style.families[family]`.
#[repr(C)]
#[derive(Clone, Copy, Default)]
pub struct BakeTextFaceEntry {
    pub face: i32,
    pub family: u32,
    pub weight: f64,
    pub synthetic_bold: u8,
    pub synthetic_oblique: u8,
}

/// The faces' generation: changes whenever the process's app faces do (0: none yet).
#[unsafe(no_mangle)]
pub extern "C" fn bake_text_faces_generation() -> u64 {
    crate::faces::app_generation()
}

/// The current app faces, retained (release with `bake_text_faces_release`); null when no bundle
/// declared any. `out_generation` (may be null) receives their generation.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_text_faces_current(out_generation: *mut u64) -> *mut BakeTextFaces {
    let generation = crate::faces::app_generation();
    let set = crate::faces::app_faces();
    if !out_generation.is_null() {
        unsafe { *out_generation = generation };
    }
    if set.is_empty() { std::ptr::null_mut() } else { Box::into_raw(Box::new(BakeTextFaces(set))) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_text_faces_release(faces: *mut BakeTextFaces) {
    if !faces.is_null() {
        drop(unsafe { Box::from_raw(faces) });
    }
}

/// Registers the `@font-face` faces of the bundle in `dir` (UTF-8 path; its `manifest.json`
/// `fonts`). Roots do this themselves when they open; for tools and tests. Returns 1 when the
/// process's faces changed.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_text_faces_register(dir: BakeTextStr, bodies: *const BakeTextStr, count: usize) -> u8 {
    let dir = unsafe { str_of(dir) };
    let bodies: Vec<String> = unsafe { slice(bodies, count) }.iter().map(|b| unsafe { str_of(*b) }).collect();
    crate::faces::register_bundle(std::path::Path::new(&dir), &bodies) as u8
}

/// Resolves `style`'s family list against `faces`: writes at most `capacity` entries in chain
/// order and returns the entry count, or 0 when the list names no app family (the host resolves
/// it as before).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_text_faces_resolve(
    faces: *const BakeTextFaces,
    style: *const BakeTextStyle,
    out: *mut BakeTextFaceEntry,
    capacity: usize,
) -> usize {
    let (Some(faces), Some(style)) = (unsafe { faces.as_ref() }, unsafe { style.as_ref() }) else { return 0 };
    let families: Vec<String> = unsafe { slice(style.families, style.family_count) }.iter().map(|f| unsafe { str_of(*f) }).collect();
    let Some(entries) = faces.0.resolve(&families, style.font_weight as f32, style.italic != 0, style.synthesis()) else { return 0 };
    for (i, e) in entries.iter().take(capacity).enumerate() {
        let c = match *e {
            crate::faces::Resolved::Face { face, weight, synthetic_bold, synthetic_oblique } => BakeTextFaceEntry {
                face: face as i32,
                family: 0,
                weight: weight as f64,
                synthetic_bold: synthetic_bold as u8,
                synthetic_oblique: synthetic_oblique as u8,
            },
            crate::faces::Resolved::Platform { family } => BakeTextFaceEntry { face: -1, family: family as u32, ..Default::default() },
        };
        unsafe { *out.add(i) = c };
    }
    entries.len()
}

pub const BAKE_TEXT_FACE_SOURCE_FILE: u8 = 0;
pub const BAKE_TEXT_FACE_SOURCE_LOCAL: u8 = 1;

/// Source `index` of face `face` in priority order: `out_kind` BAKE_TEXT_FACE_SOURCE_FILE (an
/// absolute path) or _LOCAL (a full or PostScript name); copies at most `capacity` UTF-8 bytes
/// into `buf` and returns the full length, or `SIZE_MAX` when there is no such source.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_text_faces_source(
    faces: *const BakeTextFaces,
    face: usize,
    index: usize,
    out_kind: *mut u8,
    buf: *mut u8,
    capacity: usize,
) -> usize {
    let Some(faces) = (unsafe { faces.as_ref() }) else { return usize::MAX };
    let Some(source) = faces.0.faces().get(face).and_then(|f| f.sources.get(index)) else { return usize::MAX };
    let (kind, text) = match source {
        crate::faces::FaceSource::File { path, .. } => (BAKE_TEXT_FACE_SOURCE_FILE, path.to_string_lossy().into_owned()),
        crate::faces::FaceSource::Local(name) => (BAKE_TEXT_FACE_SOURCE_LOCAL, name.clone()),
    };
    if !out_kind.is_null() {
        unsafe { *out_kind = kind };
    }
    if !buf.is_null() {
        let n = text.len().min(capacity);
        unsafe { std::ptr::copy_nonoverlapping(text.as_ptr(), buf, n) };
    }
    text.len()
}

/// Face `face`'s `unicode-range` as inclusive (first, last) pairs: writes at most `capacity`
/// pairs (2 * capacity values) and returns the pair count.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_text_faces_ranges(faces: *const BakeTextFaces, face: usize, out: *mut u32, capacity: usize) -> usize {
    let Some(f) = (unsafe { faces.as_ref() }).and_then(|faces| faces.0.faces().get(face)) else { return 0 };
    for (i, &(a, b)) in f.rule.unicode_range.iter().take(capacity).enumerate() {
        unsafe {
            *out.add(2 * i) = a;
            *out.add(2 * i + 1) = b;
        }
    }
    f.rule.unicode_range.len()
}

unsafe fn str_of(s: BakeTextStr) -> String {
    if s.ptr.is_null() {
        return String::new();
    }
    String::from_utf8_lossy(unsafe { std::slice::from_raw_parts(s.ptr, s.len) }).into_owned()
}
