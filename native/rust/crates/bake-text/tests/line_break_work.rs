//! How much a long text costs to break into lines. A backend that sums the advances, or shapes a part again, has work for
//! each letter in a question, so the letters in all questions are the cost. It has to grow with the text only.
use bake_text::inline::*;
use bake_text::*;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering::Relaxed};

/// Counts the questions about a width and the letters in them.
#[derive(Default)]
struct Counting {
    questions: AtomicUsize,
    letters: AtomicUsize,
}

impl Counting {
    fn count(&self, letters: usize) {
        self.questions.fetch_add(1, Relaxed);
        self.letters.fetch_add(letters, Relaxed);
    }
    fn of(&self, work: impl FnOnce()) -> (usize, usize) {
        self.questions.store(0, Relaxed);
        self.letters.store(0, Relaxed);
        work();
        (self.questions.load(Relaxed), self.letters.load(Relaxed))
    }
}

impl TextBackend for Counting {
    fn font_metrics(&self, style: &TextStyle) -> FontMetrics {
        FixedBackend.font_metrics(style)
    }
    fn shape(&self, text: &[u16], runs: &[ShapeRun<'_>]) -> Shaped {
        self.count(text.len());
        FixedBackend.shape(text, runs)
    }
    fn line_breaks(&self, text: &[u16]) -> Vec<usize> {
        FixedBackend.line_breaks(text)
    }
    fn line_width(&self, _: &Paragraph, start: usize, end: usize) -> Option<LineWidth> {
        self.count(end - start);
        None
    }
    fn draw(&self, _: &Paragraph, _: &[LineBox], _: (f64, f64), _: PaintTarget) {}
}

fn block(overflow_wrap: OverflowWrap) -> BlockStyle {
    BlockStyle { text: TextStyle { font_size: 14.0, ..Default::default() }, overflow_wrap, ..Default::default() }
}

/// Questions and letters for the lines of a [`TextLayout`] and of an [`InlineParagraph`].
fn work(text: &str, block: &BlockStyle, width: f64) -> [(usize, usize); 2] {
    let backend = Arc::new(Counting::default());
    let layout = TextLayout::new(backend.clone(), vec![TextRun::new(text, block.text.clone())], block.clone());
    let item = InlineItem::Text { text: text.into(), style: block.text.clone(), parent: None, nowrap: false };
    let paragraph = InlineParagraph::new(backend.clone(), vec![item], vec![], block.clone());
    [backend.of(|| drop(layout.lines(Some(width)))), backend.of(|| drop(paragraph.layout(Some(width), &[])))]
}

#[test]
fn a_long_text_is_linear_work() {
    let (wrap, cut) = (block(OverflowWrap::Normal), block(OverflowWrap::Anywhere));
    for (name, part, block) in [
        ("English", "hello big world ", &wrap),
        ("Korean", "안녕하세요 세계 ", &wrap),
        ("Korean without spaces", "안녕하세요", &wrap),
        ("flags", "🇰🇷🇯🇵", &wrap),
        ("one long word", "abcdefgh", &cut),
        ("words that are all too long", "abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyz ", &cut),
    ] {
        let length = part.encode_utf16().count();
        for width in [1.0, 100.0, 300.0] {
            let [small, large] = [12_000, 24_000].map(|units| work(&part.repeat(units / length), block, width));
            println!("{name}, {width} px: questions and letters {small:?}, twice the text {large:?}");
            for (small, large) in small.iter().zip(&large) {
                // The first pass of `lines` also measures the whole text once.
                assert!(large.0 <= small.0 * 9 / 4 && large.1 <= small.1 * 9 / 4, "{name}, {width} px: {small:?}, {large:?}");
            }
        }
    }
}

#[test]
fn a_short_text_asks_no_more_than_before() {
    let wrap = block(OverflowWrap::Normal);
    // [questions and letters of `TextLayout`, of `InlineParagraph`], as before there was a `Floor`.
    for (name, text, width, before) in [
        ("one word", "Save", 100.0, [(2, 8), (3, 12)]),
        ("two words", "Save now", 100.0, [(2, 16), (3, 24)]),
    ] {
        let found = work(text, &wrap, width);
        println!("{name}: {found:?}");
        for (found, before) in found.iter().zip(&before) {
            assert!(found.0 <= before.0 && found.1 <= before.1, "{name}: {found:?}, before {before:?}");
        }
    }
}

/// Each part of an emoji, both halves of a flag and each Arabic letter have an advance, and the line is narrower: an emoji or a
/// flag is one picture, and Arabic letters have short forms.
struct Joining;

impl Joining {
    fn is_indicator(text: &[u16], i: usize) -> bool {
        text[i] == 0xD83C && text.get(i + 1).is_some_and(|c| (0xDDE6..=0xDDFF).contains(c))
    }
    fn width(text: &[u16]) -> f64 {
        let (mut width, mut indicators) = (0.0, 0);
        for (i, &c) in text.iter().enumerate() {
            let second = Self::is_indicator(text, i) && indicators % 2 == 1;
            if Self::is_indicator(text, i) {
                indicators += 1;
            } else if !(0xDC00..0xE000).contains(&c) {
                indicators = 0;
            }
            let joined = i > 0 && text[i - 1] == 0x200D;
            width += match Self::advance(c) {
                _ if joined || second => 0.0,
                advance if (0x0620..0x0650).contains(&c) => advance * 0.3,
                advance => advance,
            };
        }
        width
    }
    fn advance(c: u16) -> f64 {
        match c {
            0xDC00..=0xDFFF | 0x200D | 0xFE0F => 0.0,
            0xD800..=0xDBFF => 22.0,
            0x0620..=0x064F => 9.0,
            0x20 => 4.0,
            _ => 7.0,
        }
    }
}

impl TextBackend for Joining {
    fn font_metrics(&self, style: &TextStyle) -> FontMetrics {
        FixedBackend.font_metrics(style)
    }
    fn shape(&self, text: &[u16], _: &[ShapeRun<'_>]) -> Shaped {
        Shaped { advances: text.iter().map(|&c| Self::advance(c)).collect(), paragraph: Paragraph(Box::new(text.to_vec())) }
    }
    fn line_breaks(&self, text: &[u16]) -> Vec<usize> {
        FixedBackend.line_breaks(text)
    }
    fn line_width(&self, paragraph: &Paragraph, start: usize, end: usize) -> Option<LineWidth> {
        let typographic = Self::width(&paragraph.downcast_ref::<Vec<u16>>()?[start..end]);
        Some(LineWidth { typographic, trailing_whitespace: 0.0 })
    }
    fn draw(&self, _: &Paragraph, _: &[LineBox], _: (f64, f64), _: PaintTarget) {}
}

/// The line ends by the rule: halve the soft breaks up to the end, then the letters of the first word.
fn plain_ends(layout: &TextLayout, width: f64, cut: bool) -> Vec<usize> {
    let text = layout.utf16();
    let last_fit = |places: &[usize], fits: &dyn Fn(usize) -> bool| {
        let (mut left, mut found) = (places, None);
        while !left.is_empty() {
            let (before, rest) = left.split_at(left.len() / 2);
            if fits(rest[0]) { (found, left) = (Some(rest[0]), &rest[1..]) } else { left = before }
        }
        found
    };
    let advances: Vec<f64> = text.iter().map(|&c| Joining::advance(c)).collect();
    let (mut ends, mut start) = (vec![], 0);
    while start < text.len() {
        let mut places: Vec<usize> = layout.break_opportunities().iter().copied().filter(|&i| i > start).collect();
        places.push(text.len());
        let end = last_fit(&places, &|end| line_fits(ceil_px(layout.line_width(start, end), 1.0), width, 1.0)).unwrap_or_else(|| {
            let letter = |&i: &usize| cut && !hangs(text[i]) && cluster_boundary(text, &advances, i);
            let letters: Vec<usize> = (start + 1..places[0]).filter(letter).collect();
            let fits = |end| line_fits(ceil_px(layout.cut_width(start, end), 1.0), width, 1.0);
            last_fit(&letters, &fits).or(letters.first().copied()).unwrap_or(places[0])
        });
        ends.push(end);
        start = end;
    }
    ends
}

#[test]
fn text_much_narrower_than_its_advances_has_the_lines_of_the_plain_search() {
    const PARTS: [&str; 10] = ["👩\u{200D}🚀", "👨\u{200D}👩\u{200D}👧\u{200D}👦", "🇰🇷", "🇯🇵", "👍🏽", "السلام", "الله", "a", "word", " "];
    let mut seed = 1731_u32;
    let mut below = |end: usize| {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        (seed >> 8) as usize % end
    };
    let mut lines = 0;
    for case in 0..200 {
        // Few kinds of parts make long runs of one kind.
        let kinds: Vec<&str> = (0..1 + below(4)).map(|_| PARTS[below(PARTS.len())]).collect();
        let text: String = (0..40 + below(220)).map(|_| kinds[below(kinds.len())]).collect();
        let cut = below(2) == 0;
        let block = block(if cut { OverflowWrap::Anywhere } else { OverflowWrap::Normal });
        let layout = TextLayout::new(Arc::new(Joining), vec![TextRun::new(text.as_str(), block.text.clone())], block.clone());
        let item = InlineItem::Text { text: text.clone(), style: block.text.clone(), parent: None, nowrap: false };
        let paragraph = InlineParagraph::with_levels(Arc::new(Joining), vec![item], vec![], block.clone(), None);
        for width in [1.0, 10.0, 23.0, 45.0, 67.0, 100.0 + below(200) as f64] {
            let plain = plain_ends(&layout, width, cut);
            lines += plain.len();
            let found: Vec<usize> = layout.lines(Some(width)).iter().map(|line| line.end).collect();
            assert_eq!(found, plain, "case {case}: {text:?} in {width}, cut {cut}");
            let found: Vec<usize> = paragraph.layout(Some(width), &[]).lines.iter().map(|line| line.end).collect();
            // Its question about a cut in a word is about the paragraph, which has the same widths here.
            assert_eq!(found, plain, "case {case}, inline: {text:?} in {width}, cut {cut}");
        }
    }
    println!("{lines} lines");
}

/// Lines from just over half of their advances to all of them, by where they start and end. No font is so uneven.
struct Uneven;

impl TextBackend for Uneven {
    fn font_metrics(&self, style: &TextStyle) -> FontMetrics {
        FixedBackend.font_metrics(style)
    }
    fn shape(&self, text: &[u16], _: &[ShapeRun<'_>]) -> Shaped {
        Shaped { advances: vec![7.0; text.len()], paragraph: Paragraph(Box::new(())) }
    }
    fn line_breaks(&self, text: &[u16]) -> Vec<usize> {
        FixedBackend.line_breaks(text)
    }
    fn line_width(&self, _: &Paragraph, start: usize, end: usize) -> Option<LineWidth> {
        let share = 0.52 + ((start * 7 + end * 13) % 31) as f64 / 65.0;
        Some(LineWidth { typographic: (end - start) as f64 * 7.0 * share, trailing_whitespace: 0.0 })
    }
    fn draw(&self, _: &Paragraph, _: &[LineBox], _: (f64, f64), _: PaintTarget) {}
}

#[test]
fn lines_half_as_wide_as_their_advances_are_those_of_the_plain_search() {
    let mut seed = 1731_u32;
    let mut below = |end: usize| {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        (seed >> 8) as usize % end
    };
    for case in 0..60 {
        // A long word and short ones after it: twice as many words are then not twice as wide.
        let text: String = (0..400).map(|_| format!("{} ", "a".repeat(if below(4) == 0 { 8 + below(12) } else { 1 + below(3) }))).collect();
        let block = block(OverflowWrap::Normal);
        let layout = TextLayout::new(Arc::new(Uneven), vec![TextRun::new(text.as_str(), block.text.clone())], block.clone());
        let item = InlineItem::Text { text: text.clone(), style: block.text.clone(), parent: None, nowrap: false };
        let paragraph = InlineParagraph::with_levels(Arc::new(Uneven), vec![item], vec![], block.clone(), None);
        for width in [40.0, 70.0 + below(60) as f64] {
            let plain = plain_ends(&layout, width, false);
            assert!(plain.len() > 100, "SETUP: {} lines are too few for the short way", plain.len());
            let found: Vec<usize> = layout.lines(Some(width)).iter().map(|line| line.end).collect();
            assert_eq!(found, plain, "case {case} in {width}");
            let found: Vec<usize> = paragraph.layout(Some(width), &[]).lines.iter().map(|line| line.end).collect();
            assert_eq!(found, plain, "case {case}, inline, in {width}");
        }
    }
}

/// A flag font that puts the whole flag on its second half. The text has no soft break.
struct LateFlags;

impl TextBackend for LateFlags {
    fn font_metrics(&self, style: &TextStyle) -> FontMetrics {
        FixedBackend.font_metrics(style)
    }
    fn shape(&self, text: &[u16], _: &[ShapeRun<'_>]) -> Shaped {
        let mut advances = vec![0.0; text.len()];
        // Half a flag at the end is a letter of its own.
        (0..text.len()).step_by(4).for_each(|i| advances[if i + 2 < text.len() { i + 2 } else { i }] = 22.0);
        Shaped { advances, paragraph: Paragraph(Box::new(())) }
    }
    fn line_breaks(&self, _: &[u16]) -> Vec<usize> {
        vec![]
    }
    fn draw(&self, _: &Paragraph, _: &[LineBox], _: (f64, f64), _: PaintTarget) {}
}

#[test]
fn flags_without_an_advance_on_their_first_half_are_cut_between_flags() {
    for (text, ends) in [("🇰🇷🇯🇵🇩🇪", [8, 12]), ("🇦🇩🇪🇩🇪", [8, 10])] {
        let wrap = block(OverflowWrap::Anywhere);
        let layout = TextLayout::new(Arc::new(LateFlags), vec![TextRun::new(text, wrap.text.clone())], wrap.clone());
        let found: Vec<usize> = layout.lines(Some(50.0)).iter().map(|line| line.end).collect();
        assert_eq!(found, ends, "{text}");
        let item = InlineItem::Text { text: text.into(), style: wrap.text.clone(), parent: None, nowrap: false };
        let paragraph = InlineParagraph::with_levels(Arc::new(LateFlags), vec![item], vec![], wrap, None);
        let found: Vec<usize> = paragraph.layout(Some(50.0), &[]).lines.iter().map(|line| line.end).collect();
        assert_eq!(found, ends, "{text}, inline");
    }
}

#[test]
fn an_ellipsis_comes_after_a_flag_without_an_advance_on_its_first_half() {
    for text in ["🇰🇷🇯🇵🇩🇪", "🇦🇩🇪🇩🇪"] {
        let nowrap = BlockStyle { white_space: WhiteSpace::Nowrap, ..block(OverflowWrap::Normal) };
        let layout = TextLayout::new(Arc::new(LateFlags), vec![TextRun::new(text, nowrap.text.clone())], nowrap);
        let found = layout.truncate(40.0, None, 10.0);
        assert_eq!(found, Some(vec![TruncPiece { start: 0, end: 4, ellipsis: true, newline: false }]), "{text}");
    }
}
