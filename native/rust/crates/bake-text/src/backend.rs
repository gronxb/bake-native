//! The platform seam: what the shared line layout needs from a platform text system.
//!
//! A backend only shapes and measures; it never decides where lines break or how tall they are.
//! Line breaking (greedy, at CSS soft wrap opportunities), line boxes (`line-height` with
//! half-leading), hanging trailing whitespace, tab stops and `text-align` live in
//! [`crate::TextLayout`], so every platform lays text out with the same algorithm. The backend
//! that shapes a paragraph is also the one that draws it ([`TextBackend::draw`]), so what was
//! measured is what is painted.

use std::any::Any;
use std::ffi::c_void;
use std::ops::Range;

use crate::style::TextStyle;

/// Metrics of the font a style resolves to, in px.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct FontMetrics {
    pub ascent: f64,
    /// Positive (distance below the baseline).
    pub descent: f64,
    /// Line gap.
    pub leading: f64,
    /// CSS `line-height: normal` for this font. The rounding of ascent / descent / line gap is
    /// platform policy (WebKit rounds on macOS, ceils on iOS), so the backend computes it.
    pub normal_line_height: f64,
    /// Advance of U+0020 (the unit of CSS `tab-size`).
    pub space_advance: f64,
}

/// One styled range of the paragraph handed to [`TextBackend::shape`], in UTF-16 code units.
#[derive(Clone, Debug)]
pub struct ShapeRun<'a> {
    pub range: Range<usize>,
    pub style: &'a TextStyle,
}

/// A shaped paragraph: the advances layout measures with, and the backend's own object that
/// draws them (a CoreText typesetter, a DirectWrite layout, ...).
pub struct Shaped {
    /// One entry per UTF-16 code unit of the paragraph: the advance (px, letter-spacing
    /// included) of the glyphs whose cluster starts at that unit; 0 for the other units of a
    /// cluster. Must be measured on the whole paragraph (contextual shaping, kerning), so the
    /// width of any line `[s, e)` between clusters is the sum of its entries.
    pub advances: Vec<f64>,
    /// Backend-specific state kept for [`TextBackend::draw`]; dropped with the layout.
    pub paragraph: Paragraph,
}

/// The platform metrics for a tab-free range.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct LineWidth {
    /// Advance width of the whole line, trailing whitespace included.
    pub typographic: f64,
    /// Platform trailing whitespace width, used only to preserve its rounding when it agrees
    /// with the CSS-trimmed range.
    pub trailing_whitespace: f64,
}

/// Opaque backend state for one shaped paragraph.
pub struct Paragraph(pub Box<dyn Any + Send + Sync>);

impl Paragraph {
    /// A paragraph with no drawing state (measuring-only backends).
    pub fn none() -> Self {
        Paragraph(Box::new(()))
    }
    pub fn downcast_ref<T: 'static>(&self) -> Option<&T> {
        self.0.downcast_ref()
    }
}

/// A laid-out line, positioned in the content box (y down, origin at the box's top-left).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct LineBox {
    /// UTF-16 range of the line, including trailing whitespace and the hard newline.
    pub start: usize,
    pub end: usize,
    /// Width without trailing whitespace (which hangs, as in CSS).
    pub width: f64,
    /// Left edge of the line after `text-align`.
    pub x: f64,
    /// Top of the line box.
    pub top: f64,
    /// Baseline: `top + half-leading + ascent` of the block font.
    pub baseline: f64,
}

/// The platform's drawing target (for example a `CGContextRef`), passed through untouched.
#[derive(Clone, Copy, Debug)]
pub struct PaintTarget(pub *mut c_void);

/// One verb of a glyph outline ([`TextBackend::outline`]): px, y down.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum OutlineVerb {
    MoveTo(f64, f64),
    LineTo(f64, f64),
    QuadTo(f64, f64, f64, f64),
    CubicTo(f64, f64, f64, f64, f64, f64),
    Close,
}

/// Glyph coverage in device px ([`TextBackend::glyph_mask`]): `width` x `height` 8-bit
/// coverage rows with their top-left pixel at (`left`, `top`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GlyphMask {
    pub left: i32,
    pub top: i32,
    pub width: u32,
    pub height: u32,
    pub coverage: Vec<u8>,
}

/// A platform text system. Implementations must be deterministic for equal inputs (layout
/// measures the same paragraph many times and caches nothing across calls).
pub trait TextBackend: Send + Sync {
    /// Metrics of the font `style` resolves to (font-family fallback, weight, italic, size).
    fn font_metrics(&self, style: &TextStyle) -> FontMetrics;

    /// [`Self::font_metrics`] as Blink has them at `style.scale` device px per CSS px, in CSS px.
    /// Chrome on a high-density screen lays out in device px (zoom-for-DSF): the font is created
    /// at the zoomed size and `SimpleFontData` rounds its ascent, descent and line gap there, so a
    /// 15px system font at 3x is 65 / 14 device px (21.67 CSS px tall), not 21. The backend is
    /// asked for the font at `font_size × scale` (its rounding and platform hacks then apply in
    /// device px, as Blink's do) and the result is divided back. Metrics scale linearly with the
    /// size (CoreText, DirectWrite and Skia scale design units), so nothing else moves. Scale 1
    /// is exactly [`Self::font_metrics`].
    fn device_font_metrics(&self, style: &TextStyle) -> FontMetrics {
        let s = style.scale;
        if s == 1.0 || !(s > 0.0) {
            return self.font_metrics(style);
        }
        let m = self.font_metrics(&TextStyle { font_size: style.font_size * s, scale: 1.0, ..style.clone() });
        FontMetrics {
            ascent: m.ascent / s,
            descent: m.descent / s,
            leading: m.leading / s,
            normal_line_height: m.normal_line_height / s,
            space_advance: m.space_advance / s,
        }
    }

    /// The x-height (px, unrounded) of the font `style` resolves to. CSS `vertical-align:
    /// middle` puts the box's midpoint half of it above the parent's baseline.
    ///
    /// The value must be the one Chromium uses on the platform (Blink `FontMetrics::XHeight`,
    /// set in `SimpleFontData::PlatformInit` from Skia's `SkFontMetrics::fXHeight`); the full
    /// per-platform rule is in `bake-text/X-HEIGHT.md`. In short: the font's own x-height at
    /// `font_size` (OS/2 `sxHeight`; on Windows `DWRITE_FONT_METRICS::xHeight`, which Skia's
    /// DirectWrite scaler reports); on Apple the ink top of the `x` glyph instead; and for a
    /// font that reports none (0), Blink's guess `ascent * 0.56` with the rounded ascent.
    ///
    /// `None` (the default) means the backend does not report it: inline layout falls back to
    /// half the font size. Every platform backend (DirectWrite, CoreText, Minikin) reports it,
    /// so `vertical-align: middle` is supported on every target.
    fn x_height(&self, style: &TextStyle) -> Option<f64> {
        let _ = style;
        None
    }

    /// Blink `SimpleFontData` `(avg_char_width, max_char_width)` in CSS px for `<input>`
    /// intrinsic width (`TextFieldIntrinsicInlineSize`), evaluated at `style.scale` device px
    /// per CSS px.
    ///
    /// `None` (the default) lets the core derive `avg_char_width` from `'x'` and `max_char_width`
    /// from the font's rounded ascent (Blink's Apple formula).
    fn char_width_metrics(&self, style: &TextStyle) -> Option<(f64, f64)> {
        let _ = style;
        None
    }

    /// Whether [`Self::shape`] kerns two letters of one font that are in two runs, as its contract asks. A backend
    /// that shapes each run apart says no. Its callers add that kerning then (`inline::Seam`), and only then.
    fn kerns_over_seams(&self) -> bool {
        true
    }

    /// Shapes the paragraph `text` (UTF-16) whose styled ranges are `runs` (ascending,
    /// covering the text).
    fn shape(&self, text: &[u16], runs: &[ShapeRun<'_>]) -> Shaped;

    /// [`Self::shape`] for a paragraph whose base direction is right to left when `rtl`: the
    /// backend's paragraph draws its lines with that base direction (the platform reorders
    /// bidi runs inside a line, trailing white space at the line's left). Advances stay per
    /// UTF-16 unit in logical order. The default shapes left to right: a backend without it
    /// draws rtl paragraphs with the wrong base direction, so the CSS lint keeps `direction:
    /// rtl` off its targets.
    fn shape_directed(&self, text: &[u16], runs: &[ShapeRun<'_>], rtl: bool) -> Shaped {
        let _ = rtl;
        self.shape(text, runs)
    }

    /// Measures a tab-free range `start..end` of a shaped paragraph. This is optional.
    /// Backends such as CoreText reshape at range edges (for example Arabic joining).
    /// Without a callback, layout sums the shaped advances. Rust chooses the ranges and
    /// applies CSS tab stops and trailing whitespace rules.
    fn line_width(&self, paragraph: &Paragraph, start: usize, end: usize) -> Option<LineWidth> {
        let _ = (paragraph, start, end);
        None
    }

    /// The platform line-break iterator's opportunities (Unicode line breaking, UAX #14):
    /// UTF-16 offsets where a line may start. Layout applies CSS and Chromium tailoring
    /// and ignores offsets outside `1..text.len()`.
    fn line_breaks(&self, text: &[u16]) -> Vec<usize>;

    /// Draws `lines` of a paragraph this backend shaped, offset by `origin` (the content box's
    /// top-left in the target's y-down coordinates). Lines with tabs arrive in tab-free
    /// pieces at the same baseline, each with its own horizontal position.
    fn draw(&self, paragraph: &Paragraph, lines: &[LineBox], origin: (f64, f64), target: PaintTarget);

    /// Whether the primary font of `style` (the first family that resolves, before any
    /// per-character fallback) has a glyph for `c`. Blink asks it of U+2026 before inserting
    /// an ellipsis (`LineTruncator::SetupEllipsis`: "..." when the primary font has no "…").
    /// The default answers yes (the ellipsis is always U+2026).
    fn primary_has_char(&self, style: &TextStyle, c: char) -> bool {
        let _ = (style, c);
        true
    }

    /// The family names of the faces a shaped paragraph draws with, one per run, for the parity layout
    /// dump: only a build that records what it draws asks. The default knows none.
    fn drawn_families(&self, paragraph: &Paragraph) -> Vec<String> {
        let _ = paragraph;
        Vec::new()
    }

    /// The glyph outlines of a shaped paragraph set on one line (vector text: SVG `<text>`),
    /// its first glyph's origin at (0, 0) on the baseline, glyphs advancing by the shaped
    /// advances, synthetic bold / oblique included. None when the backend has no outlines (SVG
    /// text then draws nothing).
    fn outline(&self, paragraph: &Paragraph) -> Option<Vec<OutlineVerb>> {
        let _ = paragraph;
        None
    }

    /// The glyph coverage of a shaped paragraph set on one line as the platform's browser
    /// rasterizes text (vector text in a bitmap: SVG `<text>` in the shared rasterizer):
    /// the line's start on the baseline at `origin` (device px), `scale` device px per CSS px,
    /// `color` the text colour (rgba 0...1; masks may be gamma-corrected for it). One mask per
    /// run; None when the backend has none (the outline is filled instead).
    fn glyph_mask(&self, paragraph: &Paragraph, origin: (f64, f64), scale: f64, color: [f64; 4]) -> Option<Vec<GlyphMask>> {
        let _ = (paragraph, origin, scale, color);
        None
    }

    /// [`glyph_mask`](Self::glyph_mask) of the glyphs whose first letter is in the UTF-16 range `part`, each where it
    /// is in the whole line.
    fn glyph_mask_of(
        &self, paragraph: &Paragraph, part: std::ops::Range<usize>, origin: (f64, f64), scale: f64, color: [f64; 4],
    ) -> Option<Vec<GlyphMask>> {
        let _ = (paragraph, part, origin, scale, color);
        None
    }
}
