//! The default width of a text field, kept on its node. The character widths of its font are kept for all fields
//! (`font_cache`): a new `size`, or a font used before, asks the host for none.
use super::font_cache::Font;
use super::measurement::Measurement;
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
                let font = self.hooks.query_node_font_metrics(styled_font_metrics, n).unwrap_or_default();
                let exact = self.char_advances.and_then(|f| f(self.hooks.ctx, families, size, weight, italic));
                let (x, zero) = exact.unwrap_or_else(|| {
                    let mut advance = |ch: &str| {
                        styled_measure
                            .filter(|_| !families.is_empty())
                            .and_then(|sm| self.styled(sm, n, ch, 1, f32::INFINITY, 0))
                            .unwrap_or_else(|| self.measure(Some(n), ch, size, weight, 1, f32::INFINITY))
                            .0
                    };
                    (advance("x"), advance("0"))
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
}
