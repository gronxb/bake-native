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
            let [small, large] = [4000, 8000].map(|units| work(&part.repeat(units / length), block, width));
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
