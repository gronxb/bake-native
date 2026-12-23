//! Snapshot host measurements before passing an owned, thread-safe backend to bake-text.
use super::*;
use bake_text::{FixedBackend, FontMetrics, LineBox, PaintTarget, Paragraph, ShapeRun, Shaped, TextBackend};

#[derive(Default)]
pub(super) struct Advances {
    fonts: Vec<(TextStyle, FontMetrics)>,
    pub(super) widths: Vec<f64>,
    pub(super) has_tabs: bool,
}

impl Advances {
    pub(super) unsafe fn add_font(
        &mut self,
        n: &Node,
        style: &TextStyle,
        m: &mut Measurement<impl NativeHostConfig>,
        font: Option<StyledFontMetricsFn>,
    ) {
        if self.fonts.iter().any(|(s, _)| s == style) {
            return;
        }
        let i = &n.computed.inherited;
        let metrics = m.hooks.query_node_font_metrics(font, n).unwrap_or_else(|| {
            let h = if m.available() {
                m.measure(Some(n), "Ag", i.font_size, i.font_weight, 1, f32::INFINITY).1
            } else {
                (i.font_size * 1.25).ceil()
            };
            let ascent = (h * 0.8).round();
            HostFontMetrics {
                ascent,
                descent: h - ascent,
                normal_line_height: h,
                ..Default::default()
            }
        });
        self.fonts.push((
            style.clone(),
            FontMetrics {
                ascent: metrics.ascent.into(),
                descent: metrics.descent.into(),
                leading: 0.,
                normal_line_height: metrics.normal_line_height.into(),
                space_advance: if self.has_tabs {
                    m.measure(Some(n), " ", i.font_size, i.font_weight, 1, f32::INFINITY)
                        .0
                        .into()
                } else {
                    0.
                },
            },
        ));
    }

    pub(super) unsafe fn append(
        &mut self,
        n: &Node,
        text: &str,
        m: &mut Measurement<impl NativeHostConfig>,
        styled: Option<StyledMeasureFn>,
    ) {
        let i = &n.computed.inherited;
        let numeric = crate::text_extras::inherited_font_variant_numeric(n);
        if text.is_empty() {
            return;
        }
        if let Some(widths) = m.run_advances.and_then(|shape| {
            shape(
                text_measure::node_font_families(n),
                text,
                i.font_size,
                i.font_weight,
                i.font_style != 0,
                i.direction == 1,
                numeric,
            )
        }) {
            self.widths.extend(
                widths
                    .into_iter()
                    .map(|w| if w == 0. { 0. } else { (w + i.letter_spacing) as f64 }),
            );
            return;
        }
        // Prefix differences preserve kerning and ligatures within each shaped run.
        // Limit each measurement to a short prefix, including for unbroken text.
        let mut start = 0;
        let mut previous = 0.;
        for (at, c) in text.char_indices() {
            let end = at + c.len_utf8();
            let part = &text[start..end];
            let w = styled
                .and_then(|cb| m.styled(cb, n, part, 1, f32::INFINITY, numeric))
                .unwrap_or_else(|| m.measure(Some(n), part, i.font_size, i.font_weight, 1, f32::INFINITY))
                .0;
            self.widths.push((w - previous + i.letter_spacing) as f64);
            if c.len_utf16() == 2 {
                self.widths.push(0.);
            }
            previous = w;
            if c == '\n' || part.len() >= 128 {
                start = end;
                previous = 0.;
            }
        }
    }
}

impl TextBackend for Advances {
    fn font_metrics(&self, style: &TextStyle) -> FontMetrics {
        self.fonts.iter().find(|(s, _)| s == style).unwrap().1
    }
    fn device_font_metrics(&self, style: &TextStyle) -> FontMetrics {
        // The host has already rounded at its device scale and returned logical pixels.
        self.font_metrics(style)
    }
    fn shape(&self, _: &[u16], _: &[ShapeRun<'_>]) -> Shaped {
        Shaped {
            advances: self.widths.clone(),
            paragraph: Paragraph::none(),
        }
    }
    fn line_breaks(&self, text: &[u16]) -> Vec<usize> {
        FixedBackend.line_breaks(text)
    }
    fn draw(&self, _: &Paragraph, _: &[LineBox], _: (f64, f64), _: PaintTarget) {}
}
