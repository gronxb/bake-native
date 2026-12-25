//! Whether the core broke a line of a text, for a host that breaks lines itself. Such a host draws the letters it
//! shapes, and with `letter-spacing` or in several styles they can be a little wider or narrower than the core
//! measured them. Then its own answer can be another one than the core's, whose lines the box has room for.
use super::text_measure::measurer;
use super::*;
use bake_host::CountedLines;
use std::cell::RefCell;

/// Two widths of one box: computed in two ways, they differ by less than this. Boxes are on 1/64 device pixel.
const SAME_WIDTH: f32 = 0.002;

/// What the layout measured of one text. A text that is whole in a box is whole in every wider one, and one that is
/// broken is broken in every narrower one. Lives as long as the layout keeps the measured sizes:
/// [`TaffyLayout::mark_dirty`](crate::layout::LayoutEngine::mark_dirty) clears both.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct MeasuredBreaks {
    whole_from: f32,
    broken_to: f32,
}

impl Default for MeasuredBreaks {
    fn default() -> Self {
        Self { whole_from: f32::INFINITY, broken_to: 0.0 }
    }
}

impl MeasuredBreaks {
    pub(super) fn note(self, width: f32, broken: bool) -> Self {
        if broken {
            Self { broken_to: self.broken_to.max(width), ..self }
        } else {
            Self { whole_from: self.whole_from.min(width), ..self }
        }
    }

    /// `None`: never measured at a width that tells it.
    pub(super) fn broken_at(self, width: f32) -> Option<bool> {
        if width >= self.whole_from {
            Some(false)
        } else if width <= self.broken_to {
            Some(true)
        } else if width + SAME_WIDTH >= self.whole_from {
            Some(false)
        } else if width - SAME_WIDTH <= self.broken_to {
            Some(true)
        } else {
            None
        }
    }
}

/// Whether a clamp hides if the core broke a line of a text of `hard` lines (its own line breaks end them): then it
/// leaves as many lines as the text has anyway.
pub(super) fn clamp_hides_breaks(hard: usize, max_lines: u8) -> bool {
    max_lines > 0 && hard >= usize::from(max_lines)
}

/// How many lines of `line` are in `height`. `None` when that is no whole number: the text was measured in another
/// font than the line, as with a family that has a file for each range of letters.
pub(super) fn line_count(height: f32, line: f32) -> Option<usize> {
    let lines = height / line;
    ((lines - lines.round()).abs() < 0.01).then_some(lines.round() as usize)
}

/// Whether the core broke a line. `ends` are the ends of the lines in the UTF-16 `text`. A line that ends with the
/// text's own line break is whole. `cut`: a clamp took the lines after them.
pub(super) fn soft_line_end(text: &[u16], ends: impl ExactSizeIterator<Item = usize>, cut: bool) -> bool {
    const NEWLINE: u16 = 0x0A;
    let ends_inside = if cut { ends.len() } else { ends.len().saturating_sub(1) };
    ends.take(ends_inside).any(|end| end == 0 || text.get(end - 1) != Some(&NEWLINE))
}

impl<H: NativeHostConfig> Doc<H> {
    /// What the host is told about the lines of `node` in a content box of `width`.
    ///
    /// [`CountedLines::Untold`] for a text in one style without `letter-spacing`: the host measured it for the core, so
    /// it finds the same lines again. Also for a text that the layout never measured, because its box has a fixed
    /// width and height: the host breaks it by its own width, and measuring it here would be one more call for each
    /// new text.
    pub(super) unsafe fn counted_lines(&mut self, node: *mut Node, width: f32) -> CountedLines {
        if !H::BREAKS_LINES || width <= 0.0 {
            return CountedLines::Untold;
        }
        let broken = if let Some(lines) = (*node).balanced_text.as_deref() {
            // The host gets these lines as the text's own. A word can be wider than the box.
            let spaced = (*node).computed.inherited.letter_spacing.abs() > 0.001;
            let fits = |line: &str| self.balanced_line_width(&*node, line) <= width + BALANCED_SLACK;
            (spaced && lines.split('\n').all(fits)).then_some(false)
        } else if let Some(p) = &(*node).paragraph {
            p.has_broken_line(width + SAME_WIDTH)
        } else {
            let known = (*node).measured_breaks.get();
            if known == MeasuredBreaks::default() {
                return CountedLines::Untold;
            }
            known.broken_at(width).or_else(|| {
                // The layout knew the size of this box without the text. It measured the text for another width, so
                // this is asked once for each new width, and mostly answered by the cache.
                let (styled, fonts) = (self.styled_measure, self.styled_font_metrics);
                measurer(&mut self.measurement(), styled, fonts, &RefCell::default())(
                    node,
                    MeasureWidth::Definite(width),
                );
                (*node).measured_breaks.get().broken_at(width)
            })
        };
        match broken {
            None => CountedLines::Untold,
            Some(false) => CountedLines::Whole,
            Some(true) => CountedLines::Broken,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_measured_width_answers_for_the_widths_beyond_it() {
        let none = MeasuredBreaks::default();
        assert_eq!(none.broken_at(100.0), None);
        let known = none.note(100.0, false).note(60.0, true).note(140.0, false).note(40.0, true);
        for (width, broken) in [
            (30.0, Some(true)),
            (60.0, Some(true)),
            (60.001, Some(true)),
            (80.0, None),
            (99.999, Some(false)),
            (100.0, Some(false)),
            (500.0, Some(false)),
        ] {
            assert_eq!(known.broken_at(width), broken, "{width}");
        }
    }

    #[test]
    fn a_clamp_can_hide_whether_a_line_was_broken() {
        for (hard, max_lines, hidden) in [
            (1, 0, false),
            (9, 0, false),
            (1, 2, false),
            (2, 3, false),
            // Two lines of two: the first can be broken and the second cut.
            (2, 2, true),
            (1, 1, true),
            (3, 2, true),
        ] {
            assert_eq!(clamp_hides_breaks(hard, max_lines), hidden, "{hard} lines, clamp {max_lines}");
        }
    }

    #[test]
    fn only_a_whole_number_of_lines_is_a_count() {
        for line in [10.2, 12.0, 14.88, 17.142_857] {
            for lines in [1, 2, 3, 40] {
                assert_eq!(line_count(lines as f32 * line, line), Some(lines), "{lines} of {line} px");
            }
        }
        for (height, line) in [(6.0 * 10.2, 12.0), (3.0 * 14.88, 12.0), (14.88, 12.0), (12.0, 0.0)] {
            assert_eq!(line_count(height, line), None, "{height} px of {line} px");
        }
    }

    #[test]
    fn only_a_line_that_ends_before_the_break_of_the_text_is_broken() {
        let text: Vec<u16> = "ab\ncd ef".encode_utf16().collect();
        for (ends, cut, broken) in [
            (vec![3, 8], false, false),
            (vec![3, 6, 8], false, true),
            (vec![2, 3, 8], false, true),
            (vec![3], true, false),
            (vec![3, 6], true, true),
            (vec![], false, false),
        ] {
            assert_eq!(soft_line_end(&text, ends.iter().copied(), cut), broken, "{ends:?}, cut {cut}");
        }
    }
}
