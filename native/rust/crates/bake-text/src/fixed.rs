//! A deterministic backend with fixed advances, for unit tests and golden tests that must not
//! depend on installed fonts. Never used for drawing (its `draw` does nothing).
//!
//! Rules (all in em of the run's font size, letter-spacing added to every character):
//! - advance 1em for wide characters (Hangul, CJK, kana, fullwidth forms, emoji ≥ U+1F000),
//!   0 for combining marks, ZWJ / ZWNJ and variation selectors, 0.5em for everything else
//!   (spaces included); the trailing unit of a surrogate pair is 0;
//! - metrics: ascent 0.8em, descent 0.2em, no line gap, `line-height: normal` = round(1.2em),
//!   space advance 0.5em;
//! - line breaks (the UAX #14 part): `breaks`, the only part that also runs in an app. The core breaks the
//!   lines of a paragraph with it where the platform tells it no breaks.

use crate::breaks::{is_wide, line_breaks, scalars};
use crate::backend::{FontMetrics, LineBox, PaintTarget, Paragraph, ShapeRun, Shaped, TextBackend};
use crate::style::{TextStyle, WordBreak};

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

fn is_zero_width(c: u32) -> bool {
    matches!(c, 0x0300..=0x036F | 0x200B..=0x200D | 0xFE00..=0xFE0F | 0x1F3FB..=0x1F3FF | 0xE0100..=0xE01EF)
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
        line_breaks(text, WordBreak::Normal)
    }

    fn draw(&self, _: &Paragraph, _: &[LineBox], _: (f64, f64), _: PaintTarget) {}
}
