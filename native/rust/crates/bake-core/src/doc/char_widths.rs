//! The default width of a text field, kept on its node, and the widths of a few characters of a font: the ones a text
//! field needs, "W" and "…". They are kept for all nodes (`font_cache`), so a font used before asks the host for none.
use super::font_cache::Font;
use super::measurement::Measurement;
use super::text_measure::node_font_families;
use super::*;
use crate::controls::input_size;
use crate::text_field_size::{CharWidths, DefaultWidth, fallback_width, intrinsic_width};

impl DocCore {
    /// How many default text field widths layout has computed.
    pub fn default_width_runs(&self) -> u64 {
        self.fonts.borrow().default_widths
    }
}

impl<H: NativeHostConfig> Measurement<'_, H> {
    /// The default content width of the text field `n`.
    pub unsafe fn default_width(
        &mut self,
        n: &Node,
        styled_measure: Option<StyledMeasureFn>,
        styled_font_metrics: Option<StyledFontMetricsFn>,
    ) -> f32 {
        let (dpr, fonts) = (self.dpr, self.fonts.borrow().generation);
        if let Some(kept) = n.default_width.get()
            && kept.fonts == fonts
            && kept.dpr == dpr
        {
            return kept.width;
        }
        self.fonts.borrow_mut().default_widths += 1;
        let size = input_size(n.get_attr("size"));
        let width = if self.available() {
            intrinsic_width(size, self.char_widths(n, styled_measure, styled_font_metrics), dpr)
        } else {
            fallback_width(size, n.computed.inherited.font_size, dpr)
        };
        n.default_width.set(Some(DefaultWidth { width, dpr, fonts }));
        width
    }

    /// The character widths of `n`'s font, with `n`'s letter-spacing.
    unsafe fn char_widths(
        &mut self,
        n: &Node,
        styled_measure: Option<StyledMeasureFn>,
        styled_font_metrics: Option<StyledFontMetricsFn>,
    ) -> CharWidths {
        let asked = Font::of(n, self.dpr);
        let Font { families, size, weight, italic, .. } = asked;
        let kept = self.fonts.borrow().widths(asked);
        let mut widths = match kept {
            Some(widths) => widths,
            None => {
                let font = self.font_metrics(styled_font_metrics, n).unwrap_or_default();
                let exact = self.char_advances.and_then(|f| f(self.hooks.ctx, families, size, weight, italic));
                let (x, zero) = exact.unwrap_or_else(|| {
                    (self.one_line(n, "x", styled_measure).0, self.one_line(n, "0", styled_measure).0)
                });
                // A host that reports no widths gets Blink's Apple rule
                // (`SimpleFontData::PlatformInit`): the advance of 'x' and the rounded ascent.
                // Without font metrics the ascent is 0 (unknown), which adds nothing: the average is
                // measured, so it is not mixed with an estimated maximum.
                let widths = CharWidths {
                    avg: if font.avg_char_width > 0.0 { font.avg_char_width } else { x },
                    max: if font.max_char_width > 0.0 { font.max_char_width } else { font.ascent },
                    zero,
                    letter_spacing: 0.0,
                }
                .for_family(families.first().map_or("", String::as_str));
                self.fonts.borrow_mut().keep_widths(asked, widths);
                widths
            }
        };
        widths.letter_spacing = n.computed.inherited.letter_spacing;
        widths
    }

    /// The size of `text` in `n`'s font on one line, without letter spacing.
    unsafe fn one_line(&mut self, n: &Node, text: &str, styled_measure: Option<StyledMeasureFn>) -> (f32, f32) {
        let i = &n.computed.inherited;
        styled_measure
            .filter(|_| !node_font_families(n).is_empty())
            .and_then(|sm| self.styled(sm, n, text, 1, f32::INFINITY, 0))
            .unwrap_or_else(|| self.measure(Some(n), text, i.font_size, i.font_weight, 1, f32::INFINITY))
    }

    /// The size of "W" in `n`'s font, without letter spacing: as high as any line of the font.
    pub unsafe fn widest_letter(&mut self, n: &Node, styled_measure: Option<StyledMeasureFn>) -> (f32, f32) {
        if !self.available() {
            // No host to ask. A width of 0 says nothing about the font, and the height is the one of every text then.
            return (0., (n.computed.inherited.font_size * 1.25).ceil());
        }
        let font = Font::of(n, self.dpr);
        let kept = self.fonts.borrow().widest_letter(font);
        if let Some(size) = kept {
            return size;
        }
        let size = self.one_line(n, "W", styled_measure);
        self.fonts.borrow_mut().keep_widest_letter(font, size);
        size
    }

    /// The width of the "…" of a cut line in `n`'s font. `ask` gets it from the host.
    pub fn ellipsis(&mut self, n: &Node, numeric: u8, ask: impl FnOnce(&mut Self) -> f32) -> f32 {
        let font = Font::of(n, self.dpr);
        let kept = self.fonts.borrow().ellipsis(font, numeric);
        if let Some(width) = kept {
            return width;
        }
        let width = ask(self);
        self.fonts.borrow_mut().keep_ellipsis(font, numeric, width);
        width
    }
}
