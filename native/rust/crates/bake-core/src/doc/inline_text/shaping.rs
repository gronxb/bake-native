//! Snapshot host measurements before passing an owned, thread-safe backend to bake-text.
use super::*;
use bake_text::{
    FixedBackend, FontMetrics, LineBox, PaintTarget, Paragraph, ShapeRun, Shaped, TextBackend, soft_wrap_opportunities,
};

/// The direction of a text that a host shapes in one call.
#[derive(Clone, Copy, Debug)]
pub enum RunDirection<'a> {
    One { rtl: bool },
    /// The embedding level of each UTF-16 unit. There are at least two different ones.
    Mixed(&'a [u8]),
}

impl<'a> RunDirection<'a> {
    fn of(levels: &'a [u8]) -> Self {
        match levels {
            [first, rest @ ..] if rest.iter().any(|level| level != first) => Self::Mixed(levels),
            _ => Self::One { rtl: levels.first().is_some_and(|level| level % 2 == 1) },
        }
    }

    /// The parts to shape apart, in reading order: the UTF-16 end of each, and whether it is drawn
    /// from right to left. `units` is the length of the text. Allocates nothing.
    pub fn parts(self, units: usize) -> impl Iterator<Item = (usize, bool)> + 'a {
        let (one, levels) = match self {
            Self::One { rtl } => (Some((units, rtl)), &[][..]),
            Self::Mixed(levels) => (None, levels),
        };
        let mut end = 0;
        one.into_iter().chain(levels.chunk_by(|a, b| a == b).map(move |part| {
            end += part.len();
            (end, part[0] % 2 == 1)
        }))
    }
}

#[derive(Default)]
pub(super) struct Advances {
    fonts: Vec<(TextStyle, FontMetrics)>,
    pub(super) widths: Vec<f64>,
    pub(super) has_tabs: bool,
    /// No line breaks inside a word, so nobody reads the width of a part of one (`narrow_text`).
    pub(super) whole_words: bool,
    /// The text is a single word from left to right.
    pub(super) one_word: bool,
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
        let levels = levels.map(|levels| {
            let first = self.widths.len();
            &levels[first..first + text.encode_utf16().count()]
        });
        let direction = levels.map_or(RunDirection::One { rtl: false }, RunDirection::of);
        let ends = self.whole_words.then(|| piece_ends(text, levels));
        // The width of a single word is known: it was too wide for its box.
        let one_word = ends.as_ref().is_some_and(|ends| ends.len() == 1) && matches!(direction, RunDirection::One { rtl: false });
        self.one_word = one_word;
        if let Some(widths) = m.run_advances.filter(|_| !one_word).and_then(|shape| shape_run(n, text, direction, shape)) {
            let spacing = n.computed.inherited.letter_spacing;
            self.widths
                .extend(widths.into_iter().map(|w| if w == 0. { 0. } else { (w + spacing) as f64 }));
            return;
        }
        let i = &n.computed.inherited;
        let numeric = crate::text_extras::inherited_font_variant_numeric(n);
        // Prefix differences preserve kerning and ligatures within each shaped run.
        // Limit each measurement to a short prefix, including for unbroken text.
        let mut start = 0;
        let mut previous = 0.;
        // The piece since the last measure: its characters, and the unit that gets its width.
        let (mut chars, mut first) = (0, self.widths.len());
        let mut unit = 0;
        for (at, c) in text.char_indices() {
            let end = at + c.len_utf8();
            chars += 1;
            unit += c.len_utf16();
            self.widths.extend(std::iter::repeat_n(0., c.len_utf16()));
            if ends.as_ref().is_some_and(|ends| ends.binary_search(&unit).is_err()) {
                continue;
            }
            let part = &text[start..end];
            let w = styled
                .and_then(|cb| m.styled(cb, n, part, 1, f32::INFINITY, numeric))
                .unwrap_or_else(|| m.measure(Some(n), part, i.font_size, i.font_weight, 1, f32::INFINITY))
                .0;
            self.widths[first] = (w - previous + chars as f32 * i.letter_spacing) as f64;
            (chars, first) = (0, self.widths.len());
            previous = w;
            if c == '\n' || part.len() >= 128 {
                start = end;
                previous = 0.;
            }
        }
    }
}

/// The UTF-16 offsets in `text` where a line can end or a piece of a line can: at each break opportunity, around each
/// space, where the direction changes, and at the end. In order.
fn piece_ends(text: &str, levels: Option<&[u8]>) -> Vec<usize> {
    let units: Vec<u16> = text.encode_utf16().collect();
    let space = |unit: u16| char::from_u32(unit.into()).is_some_and(char::is_whitespace);
    let mut ends = soft_wrap_opportunities(&units, FixedBackend.line_breaks(&units));
    ends.extend((1..units.len()).filter(|&i| {
        space(units[i - 1]) || space(units[i]) || levels.is_some_and(|levels| levels[i - 1] != levels[i])
    }));
    ends.push(units.len());
    ends.sort_unstable();
    ends.dedup();
    ends
}

/// The advance of each UTF-16 unit of `text`, in the font of `n`, without letter spacing.
pub(super) unsafe fn shape_run(
    n: &Node, text: &str, direction: RunDirection<'_>, shape: RunAdvancesFn,
) -> Option<Vec<f32>> {
    let i = &n.computed.inherited;
    let numeric = crate::text_extras::inherited_font_variant_numeric(n);
    shape(text_measure::node_font_families(n), text, i.font_size, i.font_weight, i.font_style != 0, direction, numeric)
}

/// The advances of a word from left to right, from the call the host has for it.
pub(super) unsafe fn word_advances(n: &Node, word: &str, m: &Measurement<impl NativeHostConfig>) -> Option<Vec<f32>> {
    let i = &n.computed.inherited;
    let advances = match m.word_advances {
        Some(ask) => {
            let numeric = crate::text_extras::inherited_font_variant_numeric(n);
            let families = text_measure::node_font_families(n);
            ask(m.hooks.ctx, families, word, i.font_size, i.font_weight, i.font_style != 0, numeric)
        }
        None => m.run_advances.and_then(|shape| shape_run(n, word, RunDirection::One { rtl: false }, shape)),
    };
    advances.filter(|advances| advances.len() == word.encode_utf16().count())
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
    use super::{RunDirection, piece_ends};

    #[test]
    fn a_word_is_one_piece() {
        let pieces = |text: &str| {
            let units: Vec<u16> = text.encode_utf16().collect();
            let mut start = 0;
            let ends = piece_ends(text, None);
            ends.iter().map(|&end| String::from_utf16(&units[std::mem::replace(&mut start, end)..end]).unwrap()).collect::<Vec<_>>()
        };
        assert_eq!(pieces("a.com/b/c&d=1"), ["a.com/b/c&d=1"]);
        // Chromium breaks a line after a "?" (`bake-text/corpus/breaks.json`).
        assert_eq!(pieces("a.com/b/c?d=1"), ["a.com/b/c?", "d=1"]);
        assert_eq!(pieces("Mina  Kim\tis"), ["Mina", " ", " ", "Kim", "\t", "is"]);
        assert_eq!(pieces("well-known 合同"), ["well-", "known", " ", "合", "同"]);
        assert_eq!(pieces("a😀 b\nc"), ["a", "😀", " ", "b", "\n", "c"]);
        // "ab" and "(" in a text from right to left.
        assert_eq!(piece_ends("ab(", Some(&[2, 2, 1])), [2, 3]);
    }

    #[test]
    fn a_run_is_cut_where_its_level_changes() {
        let cut = |levels: &[u8]| RunDirection::of(levels).parts(levels.len()).collect::<Vec<_>>();
        assert_eq!(cut(&[0, 0, 0]), [(3, false)]);
        assert_eq!(cut(&[1, 1]), [(2, true)]);
        // "a😀אב1": the emoji is two UTF-16 units.
        assert_eq!(cut(&[0, 0, 0, 1, 1, 2]), [(3, false), (5, true), (6, false)]);
        // Two parts in one direction that are not drawn side by side: "אב 12ab".
        assert_eq!(cut(&[1, 1, 1, 2, 2, 0, 0]), [(3, true), (5, false), (7, false)]);
    }

    #[test]
    fn a_run_of_one_level_needs_no_cut_points() {
        assert!(matches!(RunDirection::of(&[2, 2]), RunDirection::One { rtl: false }));
        assert!(matches!(RunDirection::of(&[1]), RunDirection::One { rtl: true }));
        assert!(matches!(RunDirection::of(&[1, 2]), RunDirection::Mixed(_)));
    }
}
