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

    /// `levels`: the paragraph's embedding levels (`InlineParagraph::levels`).
    pub(super) unsafe fn append(
        &mut self,
        n: &Node,
        text: &str,
        levels: Option<&[u8]>,
        m: &mut Measurement<impl NativeHostConfig>,
        styled: Option<StyledMeasureFn>,
    ) {
        if text.is_empty() {
            return;
        }
        let first = self.widths.len();
        if m.run_advances.is_some_and(|shape| self.append_shaped(n, text, levels.map(|l| &l[first..]), shape)) {
            return;
        }
        self.widths.truncate(first);
        let i = &n.computed.inherited;
        let numeric = crate::text_extras::inherited_font_variant_numeric(n);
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

    /// Measures each part of `text` in the direction it is drawn in. False when the host declines.
    unsafe fn append_shaped(&mut self, n: &Node, text: &str, levels: Option<&[u8]>, shape: RunAdvancesFn) -> bool {
        let spacing = n.computed.inherited.letter_spacing;
        for (part, rtl) in parts(text, levels) {
            let Some(widths) = shape_part(n, part, rtl, shape) else { return false };
            self.widths
                .extend(widths.into_iter().map(|w| if w == 0. { 0. } else { (w + spacing) as f64 }));
        }
        true
    }
}

/// The advance of each UTF-16 unit of `text`, in the font of `n`, without letter spacing.
pub(super) unsafe fn shape_part(n: &Node, text: &str, rtl: bool, shape: RunAdvancesFn) -> Option<Vec<f32>> {
    let i = &n.computed.inherited;
    let numeric = crate::text_extras::inherited_font_variant_numeric(n);
    shape(text_measure::node_font_families(n), text, i.font_size, i.font_weight, i.font_style != 0, rtl, numeric)
}

/// `text` cut where its embedding level changes, in reading order, and whether each part is right
/// to left. `levels` has one for each UTF-16 unit; without them all of the text is left to right.
fn parts<'a>(text: &'a str, levels: Option<&'a [u8]>) -> impl Iterator<Item = (&'a str, bool)> {
    let (mut rest, mut at) = (text, 0);
    std::iter::from_fn(move || {
        if rest.is_empty() {
            return None;
        }
        let Some(levels) = levels else { return Some((std::mem::take(&mut rest), false)) };
        let level = levels[at];
        let mut end = rest.len();
        for (byte, c) in rest.char_indices() {
            if levels[at] != level {
                end = byte;
                break;
            }
            at += c.len_utf16();
        }
        let (part, tail) = rest.split_at(end);
        rest = tail;
        Some((part, level % 2 == 1))
    })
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

#[cfg(test)]
mod tests {
    use super::parts;

    #[test]
    fn a_run_is_cut_where_its_level_changes() {
        let cut = |text, levels: Option<&[u8]>| parts(text, levels).map(|(t, r)| (t.to_owned(), r)).collect::<Vec<_>>();
        let own = |parts: &[(&str, bool)]| parts.iter().map(|&(t, r)| (t.to_owned(), r)).collect::<Vec<_>>();
        assert_eq!(cut("a א", None), own(&[("a א", false)]));
        assert_eq!(cut("", Some(&[])), own(&[]));
        // The emoji is two UTF-16 units. More levels follow for the runs after this one.
        assert_eq!(cut("a😀אב1", Some(&[0, 0, 0, 1, 1, 2, 1])), own(&[("a😀", false), ("אב", true), ("1", false)]));
    }
}
