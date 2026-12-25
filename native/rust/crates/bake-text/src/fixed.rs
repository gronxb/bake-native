//! A deterministic backend with fixed advances, for unit tests and golden tests that must not
//! depend on installed fonts. Never used for drawing (its `draw` does nothing).
//!
//! Rules (all in em of the run's font size, letter-spacing added to every character):
//! - advance 1em for wide characters (Hangul, CJK, kana, fullwidth forms, emoji ≥ U+1F000),
//!   0 for combining marks, ZWJ / ZWNJ and variation selectors, 0.5em for everything else
//!   (spaces included); the trailing unit of a surrogate pair is 0;
//! - metrics: ascent 0.8em, descent 0.2em, no line gap, `line-height: normal` = round(1.2em),
//!   space advance 0.5em;
//! - line breaks (the UAX #14 part): after a hyphen-minus or U+2010 that follows a letter or
//!   digit, and before and after every wide character except before closing punctuation
//!   (`、。，．）」』】〉》！？：；` and their ASCII forms) or hyphens (`-`, U+2010), and
//!   never beside a joiner or a no-break character.

use crate::backend::{FontMetrics, LineBox, PaintTarget, Paragraph, ShapeRun, Shaped, TextBackend};
use crate::style::TextStyle;

#[derive(Clone, Copy, Debug, Default)]
pub struct FixedBackend;

impl FixedBackend {
    fn advance_em(c: u32) -> f64 {
        if is_zero_width(c) {
            0.0
        } else if is_wide(c) {
            1.0
        } else {
            0.5
        }
    }
}

fn is_wide(c: u32) -> bool {
    matches!(c,
        0x1100..=0x115F | 0x2E80..=0x303E | 0x3041..=0x33FF | 0x3400..=0x4DBF | 0x4E00..=0x9FFF |
        0xA000..=0xA4CF | 0xAC00..=0xD7A3 | 0xF900..=0xFAFF | 0xFE30..=0xFE4F | 0xFF00..=0xFF60 |
        0xFFE0..=0xFFE6 | 0x1F000..=0x1FAFF | 0x20000..=0x3FFFD)
}

fn is_zero_width(c: u32) -> bool {
    matches!(c, 0x0300..=0x036F | 0x200B..=0x200D | 0xFE00..=0xFE0F | 0x1F3FB..=0x1F3FF | 0xE0100..=0xE01EF)
}

/// No line breaks before or after it: the joiners and the no-break characters (UAX #14 LB8a, LB11, LB12).
fn is_glue(c: u32) -> bool {
    matches!(c, 0xA0 | 0x200D | 0x2011 | 0x202F | 0x2060 | 0xFEFF)
}

fn is_closing(c: u32) -> bool {
    matches!(c,
        0x3001 | 0x3002 | 0xFF0C | 0xFF0E | 0xFF09 | 0x300D | 0x300F | 0x3011 | 0x3009 | 0x300B |
        0xFF01 | 0xFF1F | 0xFF1A | 0xFF1B | 0x29 | 0x2C | 0x2E | 0x21 | 0x3F | 0x3A | 0x3B)
}

/// (UTF-16 offset, scalar) for each character.
fn scalars(text: &[u16]) -> Vec<(usize, u32)> {
    let mut out = Vec::with_capacity(text.len());
    let mut i = 0;
    for r in char::decode_utf16(text.iter().copied()) {
        let c = r.map_or(0xFFFD, |c| c as u32);
        out.push((i, c));
        i += if c > 0xFFFF { 2 } else { 1 };
    }
    out
}

impl TextBackend for FixedBackend {
    fn font_metrics(&self, style: &TextStyle) -> FontMetrics {
        let s = style.font_size;
        FontMetrics { ascent: 0.8 * s, descent: 0.2 * s, leading: 0.0, normal_line_height: (1.2 * s).round(), space_advance: 0.5 * s }
    }

    fn x_height(&self, style: &TextStyle) -> Option<f64> {
        Some(0.5 * style.font_size)
    }

    fn shape(&self, text: &[u16], runs: &[ShapeRun<'_>]) -> Shaped {
        let mut advances = vec![0.0; text.len()];
        for run in runs {
            let slice = &text[run.range.clone()];
            for (i, c) in scalars(slice) {
                let a = Self::advance_em(c) * run.style.font_size;
                advances[run.range.start + i] = if a == 0.0 { 0.0 } else { a + run.style.letter_spacing };
            }
        }
        Shaped { advances, paragraph: Paragraph::none() }
    }

    fn line_breaks(&self, text: &[u16]) -> Vec<usize> {
        let cs = scalars(text);
        let mut out = Vec::new();
        for k in 1..cs.len() {
            let (at, c) = cs[k];
            let (_, p) = cs[k - 1];
            let after_hyphen = (p == 0x2D || p == 0x2010)
                && k >= 2
                && char::from_u32(cs[k - 2].1).is_some_and(|c| c.is_alphanumeric())
                && char::from_u32(c).is_some_and(|c| c.is_alphanumeric());
            let wide = (is_wide(p) || is_wide(c))
                && !is_closing(c)
                && !is_zero_width(c)
                && !is_glue(p)
                && !is_glue(c)
                && c != 0x20
                && p != 0x20
                && c != 0x2D
                && c != 0x2010;
            if after_hyphen || wide {
                out.push(at);
            }
        }
        out
    }

    fn draw(&self, _: &Paragraph, _: &[LineBox], _: (f64, f64), _: PaintTarget) {}
}
