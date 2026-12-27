//! The text-relevant slice of a computed style: what a backend needs to resolve a font and shape
//! a run, and what the shared line layout needs from the containing block.

use std::sync::Arc;

use bake_css::{ComputedStyle, CssLineHeight, CssOverflowWrap, CssTextAlign, CssWhiteSpace, CssWordBreak, Rgba};

/// The style of one inline run (font, spacing, paint).
#[derive(Clone, Debug, PartialEq)]
pub struct TextStyle {
    /// CSS `font-family` list in priority order (generic families included, unquoted or quoted).
    pub font_family: Arc<Vec<String>>,
    /// px.
    pub font_size: f64,
    /// 100..=900.
    pub font_weight: i64,
    pub italic: bool,
    /// px added after every character (CSS `letter-spacing`).
    pub letter_spacing: f64,
    pub color: Rgba,
    pub underline: bool,
    pub line_through: bool,
    /// CSS `font-synthesis-weight: auto`: a backend may draw a synthetic bold when the resolved
    /// face is lighter than asked for. Paint only: a synthetic bold never changes advances.
    pub font_synthesis_weight: bool,
    /// CSS `font-synthesis-style: auto`: a backend may draw a synthetic oblique when the resolved
    /// face is upright and italic was asked for. Paint only.
    pub font_synthesis_style: bool,
    /// CSS `font-variant-numeric` bitmask (`bake_css::FontVariantNumeric::bits()`, `0` == `normal`).
    /// Affects shaping and glyph advances (`tnum`/`pnum`/`lnum`/`onum`/`zero`).
    pub font_variant_numeric: u8,
    /// An ellipsis the layout inserted (`text-overflow: ellipsis`, `-webkit-line-clamp`), not
    /// content. Blink shapes it on its own (`LineTruncator::SetupEllipsis`): script Common, so
    /// the font's DFLT forms (a CJK face's centred "⋯" where Latin text gets a baseline "…"),
    /// and no letter-spacing. Backends that do not tell scripts apart shape it like any run.
    pub ellipsis: bool,
    /// Device px per CSS px the text is laid out for (1: CSS px). Chrome lays out in device px
    /// on a high-density screen (zoom-for-DSF), so the font metrics, the half-leading and the
    /// used line height round there ([`TextBackend::device_font_metrics`](crate::TextBackend),
    /// [`round_device`], [`baseline_offset`], [`LineHeight::used_at`]). Shaping and paint do not
    /// depend on it.
    pub scale: f64,
}

impl Default for TextStyle {
    fn default() -> Self {
        TextStyle {
            font_family: Arc::new(vec!["system-ui".into()]),
            font_size: 16.0,
            font_weight: 400,
            italic: false,
            letter_spacing: 0.0,
            color: Rgba::BLACK,
            underline: false,
            line_through: false,
            font_synthesis_weight: true,
            font_synthesis_style: true,
            font_variant_numeric: 0,
            ellipsis: false,
            scale: 1.0,
        }
    }
}

impl From<&ComputedStyle> for TextStyle {
    fn from(s: &ComputedStyle) -> Self {
        TextStyle {
            font_family: s.font_family.clone(),
            font_size: s.font_size,
            font_weight: s.font_weight,
            italic: s.italic,
            letter_spacing: s.letter_spacing,
            color: s.color,
            underline: s.underline_in_effect,
            line_through: s.line_through_in_effect,
            font_synthesis_weight: s.font_synthesis_weight,
            font_synthesis_style: s.font_synthesis_style,
            font_variant_numeric: s.c1.font_variant_numeric.bits(),
            ellipsis: false,
            scale: s.device_scale,
        }
    }
}

/// CSS `white-space`, as far as line layout is concerned (collapsing happens before text
/// reaches this crate).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
#[repr(u8)]
pub enum WhiteSpace {
    #[default]
    Normal = 0,
    Nowrap = 1,
    Pre = 2,
    PreWrap = 3,
    PreLine = 4,
    BreakSpaces = 5,
}

impl WhiteSpace {
    /// Soft wrapping allowed (`nowrap` and `pre` only break at hard newlines).
    pub fn wraps(self) -> bool {
        !matches!(self, WhiteSpace::Nowrap | WhiteSpace::Pre)
    }
}

impl From<CssWhiteSpace> for WhiteSpace {
    fn from(w: CssWhiteSpace) -> Self {
        match w {
            CssWhiteSpace::Normal => WhiteSpace::Normal,
            CssWhiteSpace::Nowrap => WhiteSpace::Nowrap,
            CssWhiteSpace::Pre => WhiteSpace::Pre,
            CssWhiteSpace::PreWrap => WhiteSpace::PreWrap,
            CssWhiteSpace::PreLine => WhiteSpace::PreLine,
            CssWhiteSpace::BreakSpaces => WhiteSpace::BreakSpaces,
        }
    }
}

/// CSS `word-break` as line breaking uses it: `break-word` is `Normal` with
/// [`OverflowWrap::Anywhere`].
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
#[repr(u8)]
pub enum WordBreak {
    #[default]
    Normal = 0,
    /// Soft wrap opportunities between any two letters / digits (typographic character units).
    BreakAll = 1,
    /// No soft wrap opportunities between letters / digits (CJK and Hangul included).
    KeepAll = 2,
}

impl WordBreak {
    /// By its number in a typed style.
    pub fn from_code(code: u8) -> Self {
        match code {
            1 => Self::BreakAll,
            2 => Self::KeepAll,
            _ => Self::Normal,
        }
    }
}

/// CSS `overflow-wrap`: what happens to a piece wider than the line.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
#[repr(u8)]
pub enum OverflowWrap {
    /// It overflows on a line of its own.
    #[default]
    Normal = 0,
    /// It breaks at the last grapheme that fits (min-content ignores these breaks).
    BreakWord = 1,
    /// As `BreakWord`, and min-content counts the breaks.
    Anywhere = 2,
}

/// The line-breaking pair of a computed style: `word-break: break-word` folds into
/// `overflow-wrap: anywhere` (as Chromium, whose min-content then counts the breaks).
pub fn line_breaking(word_break: CssWordBreak, overflow_wrap: CssOverflowWrap) -> (WordBreak, OverflowWrap) {
    let wrap = match overflow_wrap {
        CssOverflowWrap::Normal => OverflowWrap::Normal,
        CssOverflowWrap::BreakWord => OverflowWrap::BreakWord,
        CssOverflowWrap::Anywhere => OverflowWrap::Anywhere,
    };
    match word_break {
        CssWordBreak::Normal => (WordBreak::Normal, wrap),
        CssWordBreak::BreakAll => (WordBreak::BreakAll, wrap),
        CssWordBreak::KeepAll => (WordBreak::KeepAll, wrap),
        CssWordBreak::BreakWord => (WordBreak::Normal, OverflowWrap::Anywhere),
    }
}

/// CSS `text-align` (`justify` lays out as `start`, like the Swift renderer).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
#[repr(u8)]
pub enum TextAlign {
    #[default]
    Start = 0,
    Left = 1,
    Center = 2,
    Right = 3,
    End = 4,
    Justify = 5,
}

impl TextAlign {
    /// The physical side (`Left`, `Center` or `Right`) for a paragraph of base direction rtl /
    /// ltr: `start` (and `justify`, laid out as `start`) is the right in rtl, `end` the left.
    pub fn physical(self, rtl: bool) -> TextAlign {
        match self {
            TextAlign::Start | TextAlign::Justify => if rtl { TextAlign::Right } else { TextAlign::Left },
            TextAlign::End => if rtl { TextAlign::Left } else { TextAlign::Right },
            a => a,
        }
    }
}

impl From<CssTextAlign> for TextAlign {
    fn from(a: CssTextAlign) -> Self {
        match a {
            CssTextAlign::Start => TextAlign::Start,
            CssTextAlign::Left => TextAlign::Left,
            CssTextAlign::Center => TextAlign::Center,
            CssTextAlign::Right => TextAlign::Right,
            CssTextAlign::End => TextAlign::End,
            CssTextAlign::Justify => TextAlign::Justify,
        }
    }
}

/// CSS `line-height`.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub enum LineHeight {
    /// From the block font's metrics (the backend's `normal_line_height`).
    #[default]
    Normal,
    Px(f64),
    /// Unitless factor of the block's font size.
    Factor(f64),
}

/// `v` (px) rounded to a whole device px at `scale` device px per CSS px (Blink rounds font
/// metrics after zoom). Scale 1: `v.round()`.
pub fn round_device(v: f64, scale: f64) -> f64 {
    if scale == 1.0 || !(scale > 0.0) { v.round() } else { (v * scale).round() / scale }
}

/// The baseline's distance below the top of a line box `line_height` tall for a font `ascent` /
/// `descent` (rounded, [`round_device`]): Blink's `CalculateLeadingSpace` floors the half-leading
/// above the text to a whole px of the space it lays out in, a device px at `scale` (the rest
/// goes below). At 3x, 15px text in a 22.5px line (67.5 device px, ascent 44 + descent 10)
/// sits 44 + 6 device px down, 16.667 CSS px, where CSS-px rounding gives 17.
pub fn baseline_offset(line_height: f64, ascent: f64, descent: f64, scale: f64) -> f64 {
    let leading = line_height - (ascent + descent);
    if scale == 1.0 || !(scale > 0.0) {
        return ascent + (leading / 2.0).floor();
    }
    // In device LayoutUnits first: thirds of a CSS px are not exact in binary.
    let device = (leading * scale * 64.0).round() / 64.0;
    ascent + (device / 2.0).floor() / scale
}

impl LineHeight {
    /// [`Self::used`] for text laid out at `scale` device px per CSS px: Blink resolves the
    /// line height from the zoomed font size and keeps it as a device-px LayoutUnit.
    pub fn used_at(self, font_size: f64, scale: f64) -> Option<f64> {
        if scale == 1.0 || !(scale > 0.0) {
            return self.used(font_size);
        }
        let device = match self {
            LineHeight::Px(v) => LineHeight::Px(v * scale),
            other => other,
        };
        device.used(font_size * scale).map(|v| v / scale)
    }

    /// The used line height (px) at `font_size`, None for `normal` (the font's metrics decide).
    /// Blink keeps it as a LayoutUnit (1/64 px). Unsnapped, every line adds up to 1/64 px and boxes
    /// below many lines cross a device-px rounding edge that Chromium's do not (norrow on Windows:
    /// 439.5 → 440 where Chromium's 439.484 → 439). Measured in Chromium 159 (one-line block
    /// heights, 185 font-size × line-height pairs; the `used_matches_chromium` test keeps some):
    /// - a factor applies to the font size rounded to a LayoutUnit first, as a percentage in float,
    ///   and the product is floored: 13px × 1.4 = 18.1875, 0.82rem (13.12 → 13.125) × 1.4 = 18.375;
    /// - a length (px, or a percentage the cascade already resolved) is rounded: 18.368px → 18.375.
    pub fn used(self, font_size: f64) -> Option<f64> {
        Some(match self {
            LineHeight::Normal => return None,
            LineHeight::Px(v) => ((v as f32 * 64.0).round() / 64.0) as f64,
            LineHeight::Factor(f) => {
                let size = (font_size as f32 * 64.0).round() / 64.0;
                let v = size * (f * 100.0) as f32 / 100.0;
                ((v * 64.0).floor() / 64.0) as f64
            }
        })
    }
}

#[cfg(test)]
mod line_height_tests {
    use super::LineHeight;

    /// One-line block heights from Chromium 159 (`<div style="font-size; line-height">x</div>`).
    #[test]
    fn used_matches_chromium() {
        let factor = [
            (13.0, 1.4, 18.1875), (17.0, 1.3, 22.09375), (13.12, 1.4, 18.375), (15.2, 1.6, 24.3125),
            (13.1, 1.4, 18.328125), (13.109, 1.4, 18.34375), (13.117, 1.4, 18.34375),
            (16.66, 1.333, 22.1875), (14.3, 1.15, 16.4375), (17.6, 1.1, 19.34375),
        ];
        let px = [(18.3, 18.296875), (18.368, 18.375), (20.01, 20.015625), (17.99, 17.984375), (18.999, 19.0)];
        let mut bad = Vec::new();
        for (size, f, want) in factor {
            let got = LineHeight::Factor(f).used(size).unwrap();
            if got != want { bad.push(format!("{size}px × {f}: {got}, Chromium {want}")); }
        }
        for (v, want) in px {
            let got = LineHeight::Px(v).used(13.0).unwrap();
            if got != want { bad.push(format!("{v}px: {got}, Chromium {want}")); }
        }
        assert!(bad.is_empty(), "{bad:#?}");
    }

    /// Baselines and line heights of one-line blocks in Chromium 159 at 3x
    /// (`--force-device-scale-factor=3`, zoom-for-DSF: layout in device px), system-ui on macOS
    /// (CoreText ascent / descent per px of font size 0.9668 / 0.2109, line gap 0). Rounding in CSS px
    /// puts 13px / 1.5 at 14 and 17px / 1.5 at 18: 0.67 and 1 CSS px above Chrome.
    #[test]
    fn device_px_baselines_match_chromium_at_3x() {
        use super::{baseline_offset, round_device};
        let (a, d) = (43.505859375 / 45.0, 9.4921875 / 45.0);
        // (font size, line-height, Chromium's line height, Chromium's baseline), CSS px.
        let cases = [
            (13.0, LineHeight::Factor(1.5), 19.5, 14.666666),
            (15.0, LineHeight::Factor(1.5), 22.5, 17.0),
            (17.0, LineHeight::Factor(1.5), 25.5, 19.0),
            (13.12, LineHeight::Factor(1.5), 19.677083, 14.666666),
            (15.0, LineHeight::Normal, 17.666666, 14.666666),
            (12.0, LineHeight::Normal, 14.333333, 11.666666),
            (48.0, LineHeight::Normal, 56.333333, 46.333333),
            (15.0, LineHeight::Px(20.0), 20.0, 15.666666),
        ];
        let mut bad = Vec::new();
        for (size, lh, want_lh, want_base) in cases {
            let (asc, desc) = (round_device(a * size, 3.0), round_device(d * size, 3.0));
            let used = lh.used_at(size, 3.0).unwrap_or(asc + desc);
            let base = baseline_offset(used, asc, desc, 3.0);
            if (used - want_lh).abs() > 1e-4 || (base - want_base).abs() > 1e-4 {
                bad.push(format!("{size}px {lh:?}: {used} / {base}, Chromium {want_lh} / {want_base}"));
            }
            // Scale 1 is the CSS-px rule as before.
            assert_eq!(baseline_offset(used, asc, desc, 1.0), asc + ((used - (asc + desc)) / 2.0).floor());
        }
        assert!(bad.is_empty(), "{bad:#?}");
    }
}

impl From<CssLineHeight> for LineHeight {
    fn from(l: CssLineHeight) -> Self {
        match l {
            CssLineHeight::Normal => LineHeight::Normal,
            CssLineHeight::Px(v) => LineHeight::Px(v),
            CssLineHeight::Factor(f) => LineHeight::Factor(f),
        }
    }
}

/// CSS `tab-size`: how many spaces lie between two tab stops.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct TabSize(pub u8);

impl Default for TabSize {
    fn default() -> Self {
        Self(8)
    }
}

/// Block-level properties, from the containing element's style. Its `text` is the block font:
/// the line box height and the half-leading come from it, not from the runs.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct BlockStyle {
    pub text: TextStyle,
    pub line_height: LineHeight,
    pub white_space: WhiteSpace,
    pub tab_size: TabSize,
    pub text_align: TextAlign,
    /// Line breaking.
    pub word_break: WordBreak,
    pub overflow_wrap: OverflowWrap,
    /// The paragraph's base direction is right to left (`direction: rtl`): the backend shapes
    /// and draws it with that base direction (bidi reordering inside a line is the platform's),
    /// `start` / `end` alignment flips, and trailing white space hangs on the left.
    pub rtl: bool,
}

impl From<&ComputedStyle> for BlockStyle {
    fn from(s: &ComputedStyle) -> Self {
        let (word_break, overflow_wrap) = line_breaking(s.c1.word_break, s.c1.overflow_wrap);
        BlockStyle {
            text: TextStyle::from(s),
            line_height: s.line_height.into(),
            white_space: s.white_space.into(),
            tab_size: TabSize(s.c1.tab_size),
            text_align: s.text_align.into(),
            word_break,
            overflow_wrap,
            rtl: s.rtl(),
        }
    }
}

/// A run of inline text with its style.
#[derive(Clone, Debug, PartialEq)]
pub struct TextRun {
    pub text: String,
    pub style: TextStyle,
}

impl TextRun {
    pub fn new(text: impl Into<String>, style: TextStyle) -> Self {
        TextRun { text: text.into(), style }
    }
}
