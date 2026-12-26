//! Shared line layout on the deterministic backend (font-independent behaviors of the Swift
//! `TextLayoutTests`, plus the line box, tab, hanging-whitespace and measure-hook rules).

use std::sync::Arc;

use bake_text::*;

fn style(size: f64) -> TextStyle {
    TextStyle { font_size: size, ..Default::default() }
}

fn block_ws(text: &str, size: f64, white_space: WhiteSpace) -> TextLayout {
    let s = style(size);
    TextLayout::new(Arc::new(FixedBackend), vec![TextRun::new(text, s.clone())], BlockStyle { text: s, white_space, ..Default::default() })
}

fn block(text: &str) -> TextLayout {
    block_ws(text, 10.0, WhiteSpace::Normal)
}

fn starts(t: &TextLayout, w: Option<f64>) -> Vec<usize> {
    t.lines(w).iter().map(|l| l.start).collect()
}

/// UAX #14 forbids a break between "( " and "y"; WebKit breaks after any space.
#[test]
fn breaks_after_every_space_run() {
    assert_eq!(starts(&block("x ( y ) z"), Some(1.0)), vec![0, 2, 4, 6, 8]);
    // Leading spaces and spaces at the end are not opportunities.
    assert_eq!(block("  a b  ").break_opportunities(), &[4]);
    // Pre-wrap allows wrapping after preserved indentation.
    assert_eq!(block_ws("a\n  b c", 10.0, WhiteSpace::PreWrap).break_opportunities(), &[4, 6]);
}

/// UAX #14 LB8a, LB11 and LB12. Chromium 159.0.8154.6 keeps each of these on one line in a box without width, and breaks "가나".
#[test]
fn no_line_breaks_beside_a_joiner_or_a_no_break_character() {
    for glue in ['\u{2060}', '\u{FEFF}', '\u{A0}', '\u{202F}', '\u{2011}', '\u{200D}'] {
        for (left, right) in [("가", "나"), ("a", "😀"), ("😀", "a"), ("中", "a"), ("a", "中")] {
            let text = format!("{left}{glue}{right}");
            assert_eq!(block(&text).break_opportunities(), &[] as &[usize], "{text:?}");
        }
    }
    assert_eq!(block("가나").break_opportunities(), &[1]);
}

#[test]
fn long_word_overflows_on_its_own_line() {
    let t = block("Supercalifragilisticexpialidocious word");
    let ls = t.lines(Some(50.0));
    assert_eq!(ls.iter().map(|l| l.start).collect::<Vec<_>>(), vec![0, 35]);
    assert_eq!(ls[0].width, 34.0 * 5.0);
    assert_eq!(t.min_content_width(), 170.0);
}

#[test]
fn white_space_modes() {
    assert_eq!(starts(&block_ws("one two three", 10.0, WhiteSpace::Nowrap), Some(10.0)), vec![0]);
    assert_eq!(starts(&block_ws("ab\ncd", 10.0, WhiteSpace::PreWrap), Some(1000.0)), vec![0, 3]);
    assert_eq!(starts(&block_ws("ab\ncd ef", 10.0, WhiteSpace::PreLine), Some(1.0)), vec![0, 3, 6]);
    assert_eq!(starts(&block("one two"), None), vec![0]);
    // pre: hard breaks only; min-content == max-content.
    let pre = block_ws("aaaa bb\ncc", 10.0, WhiteSpace::Pre);
    assert_eq!(starts(&pre, Some(1.0)), vec![0, 8]);
    assert_eq!(pre.min_content_width(), pre.measure(None).0);
}

#[test]
fn line_count_and_empty_text() {
    assert_eq!(block("").measure(None), (0.0, 0.0));
    assert_eq!(block("").min_content_width(), 0.0);
    // A trailing newline does not open a line.
    assert_eq!(block_ws("ab\n", 10.0, WhiteSpace::Pre).measure(None), (10.0, 12.0));
    assert_eq!(block_ws("\n", 10.0, WhiteSpace::Pre).measure(None), (0.0, 12.0));
    assert_eq!(block_ws("a\n\nb", 10.0, WhiteSpace::Pre).measure(None), (5.0, 36.0));
}

#[test]
fn trailing_whitespace_hangs_but_no_break_space_does_not() {
    assert_eq!(block("ab   ").measure(None).0, 10.0);
    assert_eq!(block("ab\u{3000}").measure(None).0, 20.0);
    assert_eq!(block("ab\u{00A0}").measure(None).0, 15.0);
    // Chromium hangs the ideographic separator at a finite width. It keeps other
    // Unicode spaces, including the figure and narrow non-breaking spaces.
    assert_eq!(block("ab\u{3000}").measure(Some(100.0)).0, 10.0);
    assert_eq!(block("ab\u{2002}\u{2007}\u{202F}").measure(Some(100.0)).0, 25.0);
    // Greedy fit ignores the hanging spaces of the candidate line.
    assert_eq!(starts(&block("aa bb cc"), Some(25.0)), vec![0, 6]);
}

#[test]
fn cjk_and_hyphen_opportunities() {
    // Hangul syllables break between characters (1em each); closing punctuation stays attached.
    let k = block("가나다。라");
    assert_eq!(k.break_opportunities(), &[1, 2, 4]);
    assert_eq!(starts(&k, Some(25.0)), vec![0, 2, 4]);
    assert_eq!(block("well-known").break_opportunities(), &[5]);
    assert_eq!(block("-x a-").break_opportunities(), &[1, 3]);
    assert_eq!(block("1-2 -3").break_opportunities(), &[2, 4]);
}

#[test]
fn surrogate_pairs_and_letter_spacing() {
    let s = TextStyle { letter_spacing: 2.0, ..style(10.0) };
    let t = TextLayout::new(Arc::new(FixedBackend), vec![TextRun::new("a😀b", s.clone())], BlockStyle { text: s, ..Default::default() });
    // a 5+2, emoji 10+2 on its first unit only, b 5+2.
    assert_eq!(t.measure(None).0, 26.0);
}

#[test]
fn mixed_runs_use_the_block_line_height() {
    let small = style(10.0);
    let big = style(30.0);
    let t = TextLayout::new(
        Arc::new(FixedBackend),
        vec![TextRun::new("ab ", small.clone()), TextRun::new("cd", big)],
        BlockStyle { text: small, ..Default::default() },
    );
    assert_eq!(t.measure(None), (45.0, 12.0));
    assert_eq!(starts(&t, Some(20.0)), vec![0, 3]);
    assert_eq!(t.measure(Some(20.0)), (30.0, 24.0));
}

#[test]
fn tabs_advance_to_tab_stops_from_the_line_start() {
    // Space 5px: tab stops every 40px.
    let t = block_ws("a\tb", 10.0, WhiteSpace::Pre);
    assert_eq!(t.measure(None).0, 45.0);
    let t = block_ws("aaaaaaaa\tb\nx\ty", 10.0, WhiteSpace::Pre);
    assert_eq!(t.lines(None).iter().map(|l| l.width).collect::<Vec<_>>(), vec![85.0, 45.0]);
    // A 39.5px prefix leaves less than half a space before the small run's 40px
    // stop, so the tab lands at 80px and "b" advances another 5px.
    let small = style(10.0);
    let t = TextLayout::new(
        Arc::new(FixedBackend),
        vec![TextRun::new("a", style(79.0)), TextRun::new("\tb", small)],
        BlockStyle { text: style(79.0), white_space: WhiteSpace::Pre, ..Default::default() },
    );
    assert_eq!(t.measure(None).0, 85.0);
}

#[test]
fn line_boxes_half_leading_and_alignment() {
    let s = style(10.0);
    let t = TextLayout::new(
        Arc::new(FixedBackend),
        vec![TextRun::new("aa bbbb", s.clone())],
        BlockStyle { text: s, line_height: LineHeight::Px(20.0), text_align: TextAlign::Center, ..Default::default() },
    );
    let b = t.line_boxes(30.0);
    assert_eq!(b.len(), 2);
    // half-leading (20 - (8 + 2)) / 2 = 5, ascent 8.
    assert_eq!((b[0].x, b[0].top, b[0].baseline, b[0].width), (10.0, 0.0, 13.0, 10.0));
    assert_eq!((b[1].x, b[1].top, b[1].baseline, b[1].width), (5.0, 20.0, 33.0, 20.0));
    let factor = BlockStyle { text: style(10.0), line_height: LineHeight::Factor(1.5), ..Default::default() };
    assert_eq!(line_height(&factor, &FixedBackend.font_metrics(&factor.text)), 15.0);
}

#[test]
fn single_line_width_ignores_letter_spacing() {
    let s = TextStyle { letter_spacing: 3.0, ..style(10.0) };
    assert_eq!(single_line_width(&FixedBackend, "ab ", &s), 15.0);
    assert_eq!(single_line_width(&FixedBackend, "", &s), 0.0);
}

#[test]
fn from_computed_style() {
    let mut cs = bake_css::ComputedStyle::default();
    cs.font_size = 13.0;
    cs.white_space = bake_css::CssWhiteSpace::PreWrap;
    cs.line_height = bake_css::CssLineHeight::Factor(2.0);
    cs.underline_in_effect = true;
    let b = BlockStyle::from(&cs);
    assert_eq!((b.text.font_size, b.white_space, b.line_height, b.text.underline), (13.0, WhiteSpace::PreWrap, LineHeight::Factor(2.0), true));
}

#[test]
fn text_system_installs_a_backend() {
    TextSystem::install(Arc::new(FixedBackend));
    let b = BlockStyle { text: style(10.0), ..Default::default() };
    assert_eq!(TextSystem::line_height(&b), 12.0);
    assert_eq!(TextSystem::width("abc", &b.text), 15.0);
    assert_eq!(TextSystem::layout(vec![TextRun::new("ab", b.text.clone())], b).measure(None), (10.0, 12.0));
}

/// Native line metrics are used only on ranges selected by the shared whitespace rules.
#[test]
fn backend_line_width_overrides_the_advance_sum() {
    struct Measuring;
    impl TextBackend for Measuring {
        fn font_metrics(&self, s: &TextStyle) -> FontMetrics {
            FixedBackend.font_metrics(s)
        }
        fn shape(&self, text: &[u16], runs: &[ShapeRun<'_>]) -> Shaped {
            Shaped { paragraph: Paragraph(Box::new(text.to_vec())), ..FixedBackend.shape(text, runs) }
        }
        fn line_width(&self, paragraph: &Paragraph, start: usize, end: usize) -> Option<LineWidth> {
            let text = paragraph.downcast_ref::<Vec<u16>>().unwrap();
            assert!(!text[start..end].contains(&0x09));
            // 7px per unit, even when the backend incorrectly reports the last as trailing.
            Some(LineWidth { typographic: 7.0 * (end - start) as f64, trailing_whitespace: 7.0 })
        }
        fn line_breaks(&self, text: &[u16]) -> Vec<usize> {
            FixedBackend.line_breaks(text)
        }
        fn draw(&self, _: &Paragraph, _: &[LineBox], _: (f64, f64), _: PaintTarget) {}
    }
    let s = style(10.0);
    let t = TextLayout::new(Arc::new(Measuring), vec![TextRun::new("aa bb", s.clone())], BlockStyle { text: s.clone(), ..Default::default() });
    assert_eq!(t.measure(None).0, 35.0);
    assert_eq!(starts(&t, Some(20.0)), vec![0, 3]);
    assert_eq!(single_line_width(&Measuring, "abc", &s), 21.0);
    let t = TextLayout::new(Arc::new(Measuring), vec![TextRun::new("a\tb\u{00a0}\t", s.clone())],
        BlockStyle { text: s, white_space: WhiteSpace::PreWrap, ..Default::default() });
    assert_eq!(t.line_width(0, 5), 54.0); // The fit width includes NBSP and hangs the last tab.
    assert_eq!(t.measure(Some(60.0)).0, 60.0);
    assert_eq!(t.measure(None).0, 80.0);
}

/// The fixed backend, counting how often its line breaker is asked.
struct CountingBreaks(std::sync::atomic::AtomicUsize);

impl TextBackend for CountingBreaks {
    fn font_metrics(&self, style: &TextStyle) -> FontMetrics {
        FixedBackend.font_metrics(style)
    }
    fn shape(&self, text: &[u16], runs: &[ShapeRun<'_>]) -> Shaped {
        FixedBackend.shape(text, runs)
    }
    fn line_breaks(&self, text: &[u16]) -> Vec<usize> {
        self.0.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        FixedBackend.line_breaks(text)
    }
    fn draw(&self, paragraph: &Paragraph, lines: &[LineBox], origin: (f64, f64), target: PaintTarget) {
        FixedBackend.draw(paragraph, lines, origin, target)
    }
}

/// Text whose lines fit its box (a label, a price) never runs the platform's line breaker; the
/// first line that has to be broken runs it, once per layout, and the lines are the ones the
/// opportunities give.
#[test]
fn break_opportunities_wait_for_a_line_that_does_not_fit() {
    let backend = Arc::new(CountingBreaks(Default::default()));
    let asked = || backend.0.load(std::sync::atomic::Ordering::Relaxed);
    let s = style(10.0);
    let layout = |text: &str, white_space, word_break| {
        TextLayout::new(
            backend.clone(),
            vec![TextRun::new(text, s.clone())],
            BlockStyle { text: s.clone(), white_space, word_break, ..Default::default() },
        )
    };
    let t = layout("one two three", WhiteSpace::Normal, WordBreak::Normal);
    let (full, line) = t.measure(None);
    assert_eq!(asked(), 0, "max-content never wraps");
    // Wide enough: one line, at the box's width and at any wider one, without the breaker.
    for w in [full, full + 0.5, 1000.0] {
        assert_eq!(t.measure(Some(w)), (full, line));
        assert_eq!(t.lines(Some(w)), t.lines(None));
    }
    assert_eq!(asked(), 0);
    // Too narrow: broken at the opportunities, found once.
    assert_eq!(starts(&t, Some(full - 1.0)), vec![0, 8]);
    assert_eq!(starts(&t, Some(1.0)), vec![0, 4, 8]);
    assert_eq!(asked(), 1);
    // The wide result still holds after the narrow ones (each width class keeps its own lines).
    assert_eq!(t.lines(Some(full)), t.lines(None));
    assert_eq!(asked(), 1);
    // Hard lines that all fit are kept; one that does not fit is broken.
    let pre = layout("ab\ncd ef gh\nij", WhiteSpace::PreWrap, WordBreak::Normal);
    let wide = pre.lines(Some(1000.0));
    assert_eq!(wide.iter().map(|l| (l.start, l.end)).collect::<Vec<_>>(), vec![(0, 3), (3, 12), (12, 14)]);
    assert_eq!(asked(), 1);
    assert_eq!(starts(&pre, Some(pre.lines(None)[1].width - 1.0)), vec![0, 3, 9, 12]);
    assert_eq!(asked(), 2);
    // `break-all` adds opportunities inside words to the breaker's.
    let all = layout("one two", WhiteSpace::Normal, WordBreak::BreakAll);
    assert_eq!(all.lines(Some(1000.0)).len(), 1);
    assert_eq!(asked(), 2);
    assert_eq!(starts(&all, Some(1.0)), vec![0, 1, 2, 4, 5, 6]);
    assert_eq!(asked(), 3);
    // The min-content width is the widest unbreakable piece: it needs the opportunities.
    let word = layout("one two", WhiteSpace::Normal, WordBreak::Normal);
    assert!(word.min_content_width() < word.measure(None).0);
    assert_eq!(asked(), 4);
    // A block that does not wrap has no opportunities and never asks.
    let nowrap = layout("one two", WhiteSpace::Nowrap, WordBreak::Normal);
    assert_eq!(nowrap.lines(Some(1.0)).len(), 1);
    assert!(nowrap.break_opportunities().is_empty());
    assert_eq!(asked(), 4);
}

#[test]
fn word_break_keep_all_min_content_and_overflow_wrap_modes() {
    let s = style(10.0);
    let make = |text: &str, word_break, overflow_wrap| {
        TextLayout::new(
            Arc::new(FixedBackend),
            vec![TextRun::new(text, s.clone())],
            BlockStyle { text: s.clone(), word_break, overflow_wrap, ..Default::default() },
        )
    };
    // FixedBackend gives wide CJK/Hangul chars 1em = 10px each.
    // "안녕하세요" (5 chars = 50px) + space + "세계" (2 chars = 20px).
    let normal = make("안녕하세요 세계", WordBreak::Normal, OverflowWrap::Normal);
    assert_eq!(normal.min_content_width(), 10.0);

    let keep_all = make("안녕하세요 세계", WordBreak::KeepAll, OverflowWrap::Normal);
    assert_eq!(keep_all.min_content_width(), 50.0);

    // `overflow-wrap: break-word` does not shrink min-content under `keep-all`.
    let keep_bw = make("안녕하세요 세계", WordBreak::KeepAll, OverflowWrap::BreakWord);
    assert_eq!(keep_bw.min_content_width(), 50.0);

    // `overflow-wrap: anywhere` overrides `keep-all` for min-content sizing.
    let keep_any = make("안녕하세요 세계", WordBreak::KeepAll, OverflowWrap::Anywhere);
    assert_eq!(keep_any.min_content_width(), 10.0);

    // Hyphens and spaces still provide break opportunities under `keep-all`.
    let hyphen = make("안녕-세계", WordBreak::KeepAll, OverflowWrap::Normal);
    assert_eq!(hyphen.min_content_width(), 25.0); // "안녕-" = 10 + 10 + 5 = 25px > "세계" (20px)
}
