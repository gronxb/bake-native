//! `overflow-wrap` in a paragraph of several texts: a word that is wider than its line is cut, also where it goes over two
//! texts. The lines and the min-content widths are the ones of Chromium 159.0.8154.6 at device scale 1 and 3
//! (`docs/design/cut-words/spans.cjs`). Widths are in characters.
use std::sync::{
    Arc,
    atomic::{AtomicUsize, Ordering::Relaxed},
};

use bake_text::inline::*;
use bake_text::*;

const CHAR: f64 = 5.0;

struct Case {
    name: &'static str,
    wrap: OverflowWrap,
    /// As in the script: `[ab]` is a span, `[1ch:ab]` one with a padding, `[nowrap:ab]` one that does not wrap, and `#` an
    /// atomic box of one character.
    text: &'static str,
    width: f64,
    lines: &'static [&'static str],
    least: f64,
    /// What else the block says.
    block: fn(&mut BlockStyle),
}

const fn case(
    name: &'static str, wrap: OverflowWrap, text: &'static str, lines: &'static [&'static str], least: f64,
) -> Case {
    Case { name, wrap, text, width: 6.2, lines, least, block: |_| {} }
}

use OverflowWrap::{Anywhere, BreakWord, Normal};

const SPANS: &str = "ab [extra][ordinary] cd";

const CASES: &[Case] = &[
    case("anywhere", Anywhere, SPANS, &["ab", "extrao", "rdinar", "y cd"], 1.0),
    case("break-word", BreakWord, SPANS, &["ab", "extrao", "rdinar", "y cd"], 13.0),
    case("normal", Normal, SPANS, &["ab", "extraordinary", "cd"], 13.0),
    Case { width: 0.0, ..case("anywhere, no width", Anywhere, "[ab][cd] e", &["a", "b", "c", "d", "e"], 1.0) },
    Case { width: 0.0, ..case("break-word, no width", BreakWord, "[ab][cd] e", &["a", "b", "c", "d", "e"], 4.0) },
    // A break between words comes first: a word that fits on a line of its own is not cut.
    case("a word that fits moves down", Anywhere, "abcd [ef][gh] ij", &["abcd", "efgh", "ij"], 1.0),
    case("a word after a short one", Anywhere, "a [bcdef][ghijk]", &["a", "bcdefg", "hijk"], 1.0),
    case("a break after a hyphen first", Anywhere, "ab-[cdef][gh]", &["ab-", "cdefgh"], 1.0),
    case("padding", Anywhere, "ab[1ch:extraordinary]cd", &["abext", "raordi", "naryc", "d"], 2.0),
    // Beside a text that does not wrap, but not inside it.
    case("nowrap", Anywhere, "abc[nowrap:defghijkl]mnopqrstu", &["abc", "defghijkl", "mnopqr", "stu"], 9.0),
    case("a short nowrap", Anywhere, "abcd[nowrap:efgh]ijklmnop", &["abcd", "efghij", "klmnop"], 4.0),
    Case {
        block: |block| block.text.letter_spacing = CHAR / 2.0,
        ..case("letter-spacing", Anywhere, SPANS, &["ab", "extr", "aord", "inar", "y cd"], 1.5)
    },
    // Four syllables fit here as in Chromium. They are two characters wide in this font.
    Case {
        width: 8.2,
        block: |block| block.word_break = WordBreak::KeepAll,
        ..case("keep-all", Anywhere, "[한국][사람들이]", &["한국사람", "들이"], 2.0)
    },
    Case {
        block: |block| block.word_break = WordBreak::BreakAll,
        ..case("break-all", Anywhere, SPANS, &["ab ext", "raordi", "nary c", "d"], 1.0)
    },
    Case {
        width: 2.2,
        ..case("marks", Anywhere, "[e\u{301}e\u{301}][e\u{301}e\u{301}e\u{301}]", &["e\u{301}e\u{301}", "e\u{301}e\u{301}", "e\u{301}"], 1.0)
    },
    Case { width: 1.2, ..case("a mark in the next span", Anywhere, "[ae][\u{301}bc]", &["a", "e\u{301}", "b", "c"], 1.0) },
    case("an atomic box", Anywhere, "abcdefgh # [ijkl]mnopq", &["abcdef", "gh", "ijklmn", "opq"], 1.0),
    case("an atomic box between letters", Anywhere, "abcdefgh#[ijkl]mnopq", &["abcdef", "gh", "ijklmn", "opq"], 1.0),
    case("a forced break", Anywhere, "[abcdefgh]<br>[ij]", &["abcdef", "gh", "ij"], 1.0),
    Case {
        block: |block| block.white_space = WhiteSpace::PreWrap,
        ..case("pre-wrap", Anywhere, "[abcdef\n][gh]", &["abcdef", "gh"], 1.0)
    },
    Case {
        block: |block| block.white_space = WhiteSpace::Nowrap,
        ..case("a block that does not wrap", Anywhere, SPANS, &["ab extraordinary cd"], 19.0)
    },
    Case { block: |block| block.rtl = true, ..case("right to left", Anywhere, "[שלוםעו][לםטוב]", &["שלוםעו", "לםטוב"], 1.0) },
];

const ATOMIC: AtomicMetrics = AtomicMetrics { width: CHAR, height: CHAR, baseline: CHAR };

fn paragraph(text: &str, wrap: OverflowWrap, rest: fn(&mut BlockStyle)) -> InlineParagraph {
    paragraph_with(Arc::new(FixedBackend), text, wrap, rest)
}

fn paragraph_with(
    backend: Arc<dyn TextBackend>, text: &str, wrap: OverflowWrap, rest: fn(&mut BlockStyle),
) -> InlineParagraph {
    let mut block = BlockStyle { text: TextStyle { font_size: 10.0, ..Default::default() }, overflow_wrap: wrap, ..Default::default() };
    rest(&mut block);
    let (mut items, mut boxes) = (Vec::new(), Vec::new());
    let push = |items: &mut Vec<InlineItem>, text: &str, parent: Option<usize>, nowrap: bool| {
        if !text.is_empty() {
            items.push(InlineItem::Text { text: text.to_owned(), style: block.text.clone(), parent, nowrap });
        }
    };
    let whole = !block.white_space.wraps();
    let mut rest = text;
    while let Some(at) = rest.find(['[', '#', '<']) {
        push(&mut items, &rest[..at], None, whole);
        rest = &rest[at..];
        if let Some(after) = rest.strip_prefix('#') {
            items.push(InlineItem::Atomic { parent: None, vertical_align: VerticalAlign::Baseline, nowrap: false });
            rest = after;
        } else if let Some(after) = rest.strip_prefix("<br>") {
            items.push(InlineItem::Break { parent: None });
            rest = after;
        } else {
            let (span, after) = rest[1..].split_once(']').unwrap();
            let (how, inside) = span.split_once(':').unwrap_or(("", span));
            let index = boxes.len();
            boxes.push(InlineBox {
                parent: None,
                style: block.text.clone(),
                line_height: LineHeight::Normal,
                vertical_align: VerticalAlign::Baseline,
                shaped_apart: false,
                rtl: block.rtl,
                margin: [0.0; 2],
                border: [0.0; 2],
                padding: [if how == "1ch" { CHAR } else { 0.0 }; 2],
                block_edges: [0.0; 2],
            });
            items.push(InlineItem::Open(index));
            push(&mut items, inside, Some(index), whole || how == "nowrap");
            items.push(InlineItem::Close(index));
            rest = after;
        }
    }
    push(&mut items, rest, None, whole);
    InlineParagraph::new(backend, items, boxes, block)
}

fn lines(paragraph: &InlineParagraph, width: f64) -> Vec<String> {
    let units = paragraph.utf16();
    let layout = paragraph.layout(Some(width), &[ATOMIC]);
    let text = |line: &InlineLine| String::from_utf16(&units[line.start..line.end]).unwrap().replace('\u{FFFC}', "");
    layout.lines.iter().map(|line| text(line).trim().to_owned()).collect()
}

#[test]
fn a_word_over_several_texts_is_cut_where_chromium_cuts_it() {
    let mut wrong = Vec::new();
    for case in CASES {
        let paragraph = paragraph(case.text, case.wrap, case.block);
        let (found, least) = (lines(&paragraph, case.width * CHAR), paragraph.intrinsic_width(true, &[ATOMIC]) / CHAR);
        if found != case.lines {
            wrong.push(format!("{}: {found:?}, not {:?}", case.name, case.lines));
        }
        if (least - case.least).abs() > 0.01 {
            wrong.push(format!("{}: min-content {least}, not {}", case.name, case.least));
        }
    }
    assert!(wrong.is_empty(), "{} wrong:\n{}", wrong.len(), wrong.join("\n"));
}

/// Nothing to cut: the search for a line ends.
#[test]
fn a_paragraph_without_text_has_no_line_to_cut() {
    for text in ["", "[][]", "[1ch:]"] {
        for wrap in [Normal, BreakWord, Anywhere] {
            for width in [0.0, 3.0] {
                assert_eq!(lines(&paragraph(text, wrap, |_| {}), width), [""; 0], "{text:?}, {wrap:?} in {width}px");
            }
        }
    }
}

/// The fixed backend, counting how often it shapes.
#[derive(Default)]
struct CountingShapes(AtomicUsize);

impl TextBackend for CountingShapes {
    fn font_metrics(&self, style: &TextStyle) -> FontMetrics {
        FixedBackend.font_metrics(style)
    }
    fn shape(&self, text: &[u16], runs: &[ShapeRun<'_>]) -> Shaped {
        self.0.fetch_add(1, Relaxed);
        FixedBackend.shape(text, runs)
    }
    fn line_breaks(&self, text: &[u16]) -> Vec<usize> {
        FixedBackend.line_breaks(text)
    }
    fn draw(&self, paragraph: &Paragraph, lines: &[LineBox], origin: (f64, f64), target: PaintTarget) {
        FixedBackend.draw(paragraph, lines, origin, target)
    }
}

/// A paragraph is shaped once, however often and wherever its words are cut.
#[test]
fn a_cut_shapes_nothing_again() {
    for case in CASES {
        for wrap in [Normal, BreakWord, Anywhere] {
            let backend = Arc::new(CountingShapes::default());
            let paragraph = paragraph_with(backend.clone(), case.text, wrap, case.block);
            let check = |step: &str| assert_eq!(backend.0.load(Relaxed), 1, "{}, {wrap:?}: shaped after {step}", case.name);
            check("new");
            for width in [0.0, 1.2, 2.2, 6.2, 8.2, 40.0] {
                paragraph.layout(Some(width * CHAR), &[ATOMIC]);
                check(&format!("a layout {width} characters wide"));
            }
            paragraph.layout(None, &[ATOMIC]);
            check("a layout without a width");
            paragraph.layout_min_content(&[ATOMIC]);
            check("layout_min_content");
            for min_content in [true, false] {
                paragraph.intrinsic_width(min_content, &[ATOMIC]);
                check("intrinsic_width");
            }
        }
    }
}
