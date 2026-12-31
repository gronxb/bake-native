//! The lines a text is drawn in where the core gave none: the rule that breaks them, and the lines the page has drawn,
//! which the copy of the page behind a blur draws again. The copy breaks and measures nothing. Pure: the caller measures.

use std::collections::HashMap;
use std::ops::Range;

use crate::host::wrap_text_lines_styled;

/// One line as the page has drawn it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct PageLine<'a> {
    pub text: &'a str,
    /// It ends in an inserted "…", which is not in `text`.
    pub ellipsis: bool,
    /// From the left edge of the content box.
    pub x: f32,
}

struct Kept {
    text: Range<usize>,
    ellipsis: bool,
    x: f32,
}

/// The lines the page broke in this frame, by node, then those of the dialogs in their own layer. All of them are in two
/// buffers that keep their size from frame to frame. A page with nothing to blur keeps none.
///
/// A node has at most one text in a scene: `visit_slot` (`scene/builder/paint.rs`) pushes one record for a view, and
/// the scene visits each view once. It skips an open overlay among the children and a sheet by `skip_node`, and draws
/// them after the page.
#[derive(Default)]
pub(crate) struct PageLines {
    wanted: bool,
    text: String,
    lines: Vec<Kept>,
    nodes: HashMap<usize, Range<usize>>,
    /// How many lines and bytes are the page's, once a layer is painted over it.
    page_end: Option<(usize, usize)>,
}

impl PageLines {
    /// A new frame. `wanted`: a blur may be drawn over this page.
    pub(crate) fn begin(&mut self, wanted: bool) {
        self.wanted = wanted;
        self.text.clear();
        self.lines.clear();
        self.nodes.clear();
        self.page_end = None;
    }

    /// The layer over the page is painted, perhaps again without the page: its own lines start anew.
    pub(crate) fn begin_layer(&mut self) {
        let (lines, bytes) = *self.page_end.get_or_insert((self.lines.len(), self.text.len()));
        if self.lines.len() > lines {
            self.lines.truncate(lines);
            self.text.truncate(bytes);
            self.nodes.retain(|_, range| range.end <= lines);
        }
    }

    /// The next lines are those of `node`.
    pub(crate) fn start(&mut self, node: usize) {
        if self.wanted {
            self.nodes.insert(node, self.lines.len()..self.lines.len());
        }
    }

    pub(crate) fn push(&mut self, node: usize, line: PageLine<'_>) {
        let Some(range) = self.nodes.get_mut(&node) else { return };
        let from = self.text.len();
        self.text.push_str(line.text);
        self.lines.push(Kept { text: from..self.text.len(), ellipsis: line.ellipsis, x: line.x });
        range.end = self.lines.len();
    }

    /// Top to bottom. None for a text that the page did not draw.
    pub(crate) fn of(&self, node: usize) -> impl Iterator<Item = PageLine<'_>> {
        self.lines[self.nodes.get(&node).cloned().unwrap_or(0..0)]
            .iter()
            .map(|kept| PageLine { text: &self.text[kept.text.clone()], ellipsis: kept.ellipsis, x: kept.x })
    }
}

/// A line in a box of one line may be this much wider than the box before it is broken.
const SLACK: f32 = 8.0;

/// What of a text's style decides its lines.
pub(crate) struct LineRule {
    pub max_lines: u8,
    pub ellipsis: bool,
    pub preserve_spaces: bool,
    pub nowrap: bool,
    pub word_break: u8,
    pub letter_spacing: f32,
}

impl LineRule {
    /// The lines of `text` in a box of `width` x `height`, and whether each ends in an inserted "…". `advance` is the
    /// width of a piece without `letter-spacing`.
    pub(crate) fn lines(
        &self,
        text: &str,
        [width, height]: [f32; 2],
        line_height: f32,
        advance: impl Fn(&str) -> f32,
        ellipsis_width: impl Fn() -> f32,
    ) -> Vec<(String, bool)> {
        let measure = |s: &str| spaced_width(s, advance(s), self.letter_spacing);
        // With one line allowed the text stays whole however wide it is, so it is not measured.
        if !self.ellipsis
            && !text.contains('\n')
            && (self.max_lines == 1 || fits_one_line(measure(text), [width, height], line_height, self.max_lines))
        {
            return vec![(text.to_owned(), false)];
        }
        wrap_text_lines_styled(
            text,
            width,
            self.max_lines,
            self.ellipsis,
            self.preserve_spaces,
            self.nowrap,
            self.word_break,
            |s| if self.ellipsis && s == "…" { ellipsis_width() } else { measure(s) },
        )
    }
}

pub(crate) fn fits_one_line(text_width: f32, [width, height]: [f32; 2], line_height: f32, max_lines: u8) -> bool {
    text_width <= width || (max_lines != 1 && height <= line_height * 1.65 && text_width <= width + SLACK)
}

pub(crate) fn spaced_width(text: &str, width: f32, spacing: f32) -> f32 {
    if spacing.abs() > 0.01 {
        (width + spacing * text.chars().count() as f32).max(0.0)
    } else {
        width
    }
}

/// Where a drawn line stands, in px from the left edge of its content box.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct LinePlace {
    /// The left edge of all that is drawn.
    pub line: f32,
    pub text: f32,
    pub sign: f32,
}

/// Places a line of `text` px, and the inserted "…" of `sign` px behind it, in a box of `room` px. A line that is
/// `cut_at_letter` was too long, so it stands at the start edge for every `align` (0 left, 1 center, 2 right). It can still
/// be wider than the box, because the first letter always stays. Then it runs out at its end: from right to left that is
/// the left side, where the "…" is.
pub(crate) fn place_line(align: u8, room: f32, text: f32, sign: Option<f32>, cut_at_letter: bool, rtl: bool) -> LinePlace {
    let free = room - text - sign.unwrap_or(0.0);
    let line = match align {
        _ if cut_at_letter => if rtl { free } else { 0.0 },
        1 => (free * 0.5).max(0.0),
        2 => free.max(0.0),
        _ => 0.0,
    };
    match sign {
        Some(sign) if rtl => LinePlace { line, text: line + sign, sign: line },
        _ => LinePlace { line, text: line, sign: line + text },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RULE: LineRule =
        LineRule { max_lines: 0, ellipsis: false, preserve_spaces: false, nowrap: false, word_break: 0, letter_spacing: 0.0 };

    /// 8 px a character, 10 px a line and an ellipsis of 12 px.
    fn lines(rule: &LineRule, text: &str, size: [f32; 2]) -> Vec<(String, bool)> {
        rule.lines(text, size, 10.0, |s| s.chars().count() as f32 * 8.0, || 12.0)
    }

    #[test]
    fn the_page_keeps_the_lines_of_each_text_for_one_frame() {
        let line = |text, ellipsis, x| PageLine { text, ellipsis, x };
        let of = |kept: &PageLines, node| kept.of(node).map(|l| (l.text.to_owned(), l.ellipsis, l.x)).collect::<Vec<_>>();
        let mut kept = PageLines::default();
        kept.begin(true);
        kept.start(1);
        kept.push(1, line("one", false, 0.0));
        kept.push(1, line("", false, 0.0));
        kept.push(1, line("tw", true, 2.5));
        kept.start(2);
        kept.push(2, line("글", false, 1.0));
        assert_eq!(of(&kept, 1), [("one".to_owned(), false, 0.0), (String::new(), false, 0.0), ("tw".to_owned(), true, 2.5)]);
        assert_eq!(of(&kept, 2), [("글".to_owned(), false, 1.0)]);
        assert!(of(&kept, 3).is_empty());
        kept.begin(false);
        kept.start(1);
        kept.push(1, line("one", false, 0.0));
        assert!(of(&kept, 1).is_empty(), "nothing blurs this page");
    }

    #[test]
    fn a_layer_painted_again_keeps_the_page_and_replaces_its_own_lines() {
        let line = |text| PageLine { text, ellipsis: false, x: 0.0 };
        let mut kept = PageLines::default();
        kept.begin(true);
        kept.start(1);
        kept.push(1, line("page"));
        for text in ["dialog", "dialog again", "last"] {
            kept.begin_layer();
            assert_eq!(kept.of(2).count(), 0);
            kept.start(2);
            kept.push(2, line(text));
            assert_eq!(kept.of(1).collect::<Vec<_>>(), [line("page")]);
            assert_eq!(kept.of(2).collect::<Vec<_>>(), [line(text)]);
            assert_eq!(kept.lines.len(), 2);
        }
        kept.begin(true);
        kept.begin_layer();
        assert_eq!(kept.of(1).count(), 0);
    }

    #[test]
    fn spacing_counts_characters_and_never_makes_a_negative_advance() {
        assert_eq!(spaced_width("a글", 10., 2.), 14.);
        assert_eq!(spaced_width("a글", 10., -6.), 0.);
        assert_eq!(spaced_width("abc", 10., 0.01), 10.);
    }

    #[test]
    fn a_text_of_one_line_without_an_ellipsis_stays_whole_and_is_not_measured() {
        for text in ["a placeholder ", "  한국어 문장", "abc שלום עולם", "👨\u{200D}👩\u{200D}👧 x", " "] {
            for (preserve_spaces, nowrap) in [(true, true), (true, false), (false, true), (false, false)] {
                let measure = |s: &str| -> f32 { panic!("{s:?} is measured") };
                let whole = [(text.to_owned(), false)];
                assert_eq!(wrap_text_lines_styled(text, 1.0, 1, false, preserve_spaces, nowrap, 0, measure), whole);
                let rule = LineRule { max_lines: 1, preserve_spaces, nowrap, ..RULE };
                assert_eq!(rule.lines(text, [1.0, 10.0], 10.0, measure, || panic!("the ellipsis is measured")), whole);
            }
        }
    }

    #[test]
    fn letter_spacing_decides_the_lines_in_both_directions() {
        assert_eq!(lines(&LineRule { letter_spacing: -1.0, ..RULE }, "Warm layers", [77.0, 10.0]).len(), 1);
        assert_eq!(lines(&LineRule { letter_spacing: 2.0, ..RULE }, "Warm layers", [88.0, 10.0]).len(), 2);
    }

    #[test]
    fn the_slack_is_only_for_a_box_of_one_line_without_a_clamp() {
        assert_eq!(lines(&RULE, "Warm layers", [80.0, 10.0]).len(), 1);
        assert_eq!(lines(&RULE, "Warm layers", [79.0, 10.0]).len(), 2);
        assert_eq!(lines(&RULE, "Warm layers", [80.0, 20.0]).len(), 2);
        assert!(!fits_one_line(88.0, [80.0, 10.0], 10.0, 1));
    }

    /// Chromium 159.0.8154.6 with `direction: rtl; white-space: nowrap; text-overflow: ellipsis`: in boxes of 8 and 22 px
    /// the picture is that of a letter whose right edge is the box's right edge, with the sign on its left.
    #[test]
    fn a_line_cut_at_a_letter_runs_out_at_its_end() {
        for align in 0..=2 {
            for (room, rtl, line, text, sign) in [
                // A first letter of 12 px and a sign of 16 px.
                (8.0, true, -20.0, -4.0, -20.0),
                (22.0, true, -6.0, 10.0, -6.0),
                (40.0, true, 12.0, 28.0, 12.0),
                (8.0, false, 0.0, 0.0, 12.0),
                (40.0, false, 0.0, 0.0, 12.0),
            ] {
                let place = place_line(align, room, 12.0, Some(16.0), true, rtl);
                assert_eq!(place, LinePlace { line, text, sign }, "align {align}, {room} px, right to left: {rtl}");
            }
        }
    }

    #[test]
    fn other_lines_stand_where_text_align_says() {
        let line = |align, room| place_line(align, room, 20.0, None, false, false).line;
        assert_eq!([0, 1, 2].map(|align| line(align, 50.0)), [0.0, 15.0, 30.0]);
        assert_eq!([0, 1, 2].map(|align| line(align, 10.0)), [0.0; 3], "too long");
        // Under a clamp the line is cut behind a word and keeps its alignment.
        assert_eq!(place_line(1, 50.0, 20.0, Some(10.0), false, false), LinePlace { line: 10.0, text: 10.0, sign: 30.0 });
        assert_eq!(place_line(2, 50.0, 20.0, Some(10.0), false, true), LinePlace { line: 20.0, text: 30.0, sign: 20.0 });
    }

    #[test]
    fn a_cut_line_leaves_room_for_its_ellipsis() {
        let rule = LineRule { ellipsis: true, max_lines: 1, nowrap: true, ..RULE };
        assert_eq!(lines(&rule, "Warm layers", [60.0, 10.0]), [("Warm l".to_owned(), true)]);
    }
}
