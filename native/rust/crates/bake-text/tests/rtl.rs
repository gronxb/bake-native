//! Right-to-left paragraphs (`BlockStyle::rtl`): the backend shapes them with that base
//! direction, `start` / `end` alignment flips, a line too long for the box overflows on the
//! left, and the drawn range leaves out the white space that hangs (at the line's `x`).

use std::sync::{Arc, Mutex};

use bake_text::*;

/// [`FixedBackend`] that records the base direction it shaped with and the lines it drew.
#[derive(Default)]
struct Recording {
    shaped_rtl: Mutex<Vec<bool>>,
    drawn: Mutex<Vec<LineBox>>,
}

impl TextBackend for Recording {
    fn font_metrics(&self, style: &TextStyle) -> FontMetrics {
        FixedBackend.font_metrics(style)
    }
    fn shape(&self, text: &[u16], runs: &[ShapeRun<'_>]) -> Shaped {
        self.shape_directed(text, runs, false)
    }
    fn shape_directed(&self, text: &[u16], runs: &[ShapeRun<'_>], rtl: bool) -> Shaped {
        self.shaped_rtl.lock().unwrap().push(rtl);
        FixedBackend.shape(text, runs)
    }
    fn line_breaks(&self, text: &[u16]) -> Vec<usize> {
        FixedBackend.line_breaks(text)
    }
    fn draw(&self, _: &Paragraph, lines: &[LineBox], _: (f64, f64), _: PaintTarget) {
        self.drawn.lock().unwrap().extend_from_slice(lines);
    }
}

fn layout(backend: &Arc<Recording>, text: &str, align: TextAlign, rtl: bool) -> TextLayout {
    let style = TextStyle { font_size: 10.0, ..Default::default() };
    let block = BlockStyle { text: style.clone(), text_align: align, rtl, ..Default::default() };
    TextLayout::new(backend.clone(), vec![TextRun::new(text, style)], block)
}

#[test]
fn shapes_with_the_base_direction() {
    let b = Arc::new(Recording::default());
    layout(&b, "abc", TextAlign::Start, true);
    layout(&b, "abc", TextAlign::Start, false);
    assert_eq!(*b.shaped_rtl.lock().unwrap(), vec![true, false]);
}

#[test]
fn a_paint_variant_is_shaped_with_the_base_direction_too() {
    // The paragraph a host draws with another paint (TextCache) is shaped again: rtl as well.
    let b = Arc::new(Recording::default());
    let style = TextStyle { font_size: 10.0, ..Default::default() };
    let block = BlockStyle { text: style.clone(), rtl: true, ..Default::default() };
    let cache = TextCache::new(b.clone());
    let red = TextStyle { color: bake_css::Rgba { r: 1.0, g: 0.0, b: 0.0, a: 1.0 }, ..style.clone() };
    let first = cache.get(vec![TextRun::new("4 + 5", style)], block.clone());
    let painted = cache.get(vec![TextRun::new("4 + 5", red)], block);
    assert!(first.key().same_shaping(painted.key()));
    let _ = painted.paragraph();
    assert_eq!(*b.shaped_rtl.lock().unwrap(), vec![true, true]);
}

#[test]
fn start_and_end_follow_the_direction() {
    let b = Arc::new(Recording::default());
    // "abcd": 4 × 5 px.
    let x = |align, rtl| layout(&b, "abcd", align, rtl).line_boxes(100.0)[0].x;
    assert_eq!(x(TextAlign::Start, true), 80.0);
    assert_eq!(x(TextAlign::Justify, true), 80.0);
    assert_eq!(x(TextAlign::End, true), 0.0);
    assert_eq!(x(TextAlign::Left, true), 0.0);
    assert_eq!(x(TextAlign::Right, true), 80.0);
    assert_eq!(x(TextAlign::Center, true), 40.0);
    assert_eq!(x(TextAlign::Start, false), 0.0);
    assert_eq!(x(TextAlign::End, false), 80.0);
    // Too long for the box (no wrap opportunity): start-aligned, overflowing on the left.
    let t = layout(&b, "abcdefghijkl", TextAlign::Left, true);
    assert_eq!(t.line_boxes(40.0)[0].x, -20.0);
}

#[test]
fn hanging_white_space_is_not_drawn() {
    let b = Arc::new(Recording::default());
    // Lines "ab " and "cd": the first one's space hangs (5 px); the backend draws "ab" at x.
    let t = layout(&b, "ab cd", TextAlign::Start, true);
    let lines = t.line_boxes(12.0);
    assert_eq!(lines.len(), 2);
    assert_eq!((lines[0].x, lines[0].width), (2.0, 10.0));
    t.draw((0.0, 0.0, 12.0, 100.0), PaintTarget(std::ptr::null_mut()));
    let drawn = b.drawn.lock().unwrap().clone();
    assert_eq!(drawn.len(), 2);
    assert_eq!((drawn[0].start, drawn[0].end, drawn[0].x), (0, 2, 2.0));
    assert_eq!((drawn[1].start, drawn[1].end, drawn[1].x), (3, 5, 2.0));
}

#[test]
fn preserved_trailing_white_space_stays_on_the_left_of_the_glyphs() {
    // `white-space: pre` (inline fragments): "ab " is 15 px wide, its space on the left in rtl.
    let b = Arc::new(Recording::default());
    let style = TextStyle { font_size: 10.0, ..Default::default() };
    let block = BlockStyle { text: style.clone(), white_space: WhiteSpace::Pre, rtl: true, ..Default::default() };
    let t = TextLayout::new(b.clone(), vec![TextRun::new("ab ", style)], block);
    let lines = t.line_boxes(15.0);
    assert_eq!((lines[0].x, lines[0].width), (0.0, 15.0));
    t.draw((0.0, 0.0, 15.0, 100.0), PaintTarget(std::ptr::null_mut()));
    let drawn = b.drawn.lock().unwrap().clone();
    assert_eq!((drawn[0].start, drawn[0].end, drawn[0].x), (0, 2, 5.0));
}

mod inline {
    use std::sync::Arc;

    use bake_text::inline::*;
    use bake_text::*;

    fn style() -> TextStyle {
        TextStyle { font_size: 10.0, ..Default::default() }
    }

    fn text(t: &str, parent: Option<usize>) -> InlineItem {
        InlineItem::Text { text: t.into(), style: style(), parent, nowrap: false }
    }

    fn paragraph(items: Vec<InlineItem>, boxes: Vec<InlineBox>, rtl: bool) -> InlineParagraph {
        let block = BlockStyle { text: style(), rtl, ..Default::default() };
        InlineParagraph::new(Arc::new(FixedBackend), items, boxes, block)
    }

    fn span() -> InlineBox {
        InlineBox {
            parent: None,
            style: style(),
            line_height: LineHeight::Normal,
            vertical_align: VerticalAlign::Baseline,
            shaped_apart: false,
            rtl: true,
            margin: [2.0, 0.0],
            border: [0.0, 0.0],
            padding: [0.0, 0.0],
            block_edges: [0.0, 0.0],
        }
    }

    /// (text, x, width) of each fragment, left to right.
    fn pieces(p: &InlineParagraph, l: &InlineLayout) -> Vec<(String, f64, f64)> {
        let mut v: Vec<_> = l.fragments.iter().map(|f| (p.fragment_text(f), f.x, f.width)).collect();
        v.sort_by(|a, b| a.1.total_cmp(&b.1));
        v
    }

    #[test]
    fn left_to_right_text_in_an_rtl_paragraph_keeps_its_order_at_the_right() {
        // "abc " then "def" in a span: one left-to-right run (level 2), right-aligned.
        let p = paragraph(vec![text("abc ", None), InlineItem::Open(0), text("def", Some(0)), InlineItem::Close(0)], vec![span()], true);
        let l = p.layout(Some(100.0), &[]);
        // 7 × 5 px + the span's 2 px start margin.
        assert_eq!(l.lines[0].x, 100.0 - 37.0);
        assert_eq!(pieces(&p, &l), vec![("abc ".into(), 63.0, 20.0), ("def".into(), 83.0, 15.0)]);
        // The start margin of a right-to-left span is on its right, also around left-to-right text. Measured in Chromium
        // 159.0.8154.6 for `אב <span>..</span> הו` in a right-to-left and in a left-to-right paragraph, with border, padding
        // and margin of 2 px on the left and 10 px on the right, and "RTL", "גד", "12", "גד ab" and "ab גד" in the span: 30
        // rows. In the 24 with one box the left edge is at the left end of the span and the right edge at the right end. In
        // the 6 with mixed text in a left-to-right paragraph Chromium makes two boxes. This test is the row right-to-left,
        // margin, "RTL"; `the_left_edge_of_a_span_is_on_its_left_in_every_direction` in bake-core has all 24.
        assert_eq!((l.boxes[0].x, l.boxes[0].width), (83.0, 15.0));
    }

    /// The boxes and texts of a paragraph in reading order: `(box, line, left, right)`, `(text, line, left, right)`.
    type Row<T> = Vec<(T, usize, f64, f64)>;

    /// Lays out `items` 100 px wide, in boxes with a left edge of 2 px and a right edge of 10 px. `margin`: the edge is a
    /// margin, else a border.
    fn edged(rtl: bool, own_rtl: bool, margin: bool, items: Vec<InlineItem>, parents: &[Option<usize>]) -> (Row<usize>, Row<String>) {
        let pair = if own_rtl { [10.0, 2.0] } else { [2.0, 10.0] };
        let (margin, border) = if margin { (pair, [0.0; 2]) } else { ([0.0; 2], pair) };
        let boxes = parents.iter().map(|&parent| InlineBox { parent, rtl: own_rtl, margin, border, ..span() }).collect();
        let block = BlockStyle { text: style(), rtl, white_space: WhiteSpace::PreLine, ..Default::default() };
        let p = InlineParagraph::new(Arc::new(FixedBackend), items, boxes, block);
        let l = p.layout(Some(100.0), &[]);
        let mut boxes: Row<usize> = l.boxes.iter().map(|b| (b.inline_box, b.line, b.x, b.x + b.width)).collect();
        boxes.sort_by_key(|b| (b.0, b.1));
        (boxes, l.fragments.iter().map(|f| (p.fragment_text(f).trim().to_owned(), f.line, f.x, f.x + f.width)).collect())
    }

    /// As Chromium 159.0.8154.6 places `אב <span>..</span> זח` with a line break in the span: each edge is there once, the
    /// left one at the left end and the right one at the right end.
    #[test]
    fn a_span_over_two_lines_has_each_edge_once_at_its_own_end() {
        for (rtl, inner, first, second) in [
            (true, "ab\ncd", (65.0, 85.0), (88.0, 100.0)),
            (true, "גד\nהו", (65.0, 85.0), (88.0, 100.0)),
            (false, "ab\ncd", (15.0, 27.0), (0.0, 20.0)),
            (false, "גד\nהו", (0.0, 12.0), (15.0, 35.0)),
        ] {
            let items = || vec![text("אב ", None), InlineItem::Open(0), text(inner, Some(0)), InlineItem::Close(0), text(" זח", None)];
            let (boxes, _) = edged(rtl, rtl, false, items(), &[None]);
            assert_eq!(boxes, [(0, 0, first.0, first.1), (0, 1, second.0, second.1)], "border, rtl {rtl}, {inner:?}");
            // A margin is outside the box, so the box is as wide as its text.
            let (boxes, texts) = edged(rtl, rtl, true, items(), &[None]);
            let (one, two) = inner.split_once('\n').unwrap();
            for (line, word) in [(0, one), (1, two)] {
                let t = texts.iter().find(|t| t.0 == word && t.1 == line).unwrap();
                assert_eq!((boxes[line].2, boxes[line].3), (t.2, t.3), "margin, rtl {rtl}, {inner:?}");
            }
        }
    }

    /// The same for a span in a span.
    #[test]
    fn the_edges_of_nested_spans_are_around_all_their_content() {
        use InlineItem::{Close, Open};
        let around = |mut inner: Vec<InlineItem>| {
            inner.insert(0, text("אב ", None));
            inner.push(text(" זח", None));
            inner
        };
        let nested = [None, Some(0)];
        let items = around(vec![Open(0), Open(1), text("ab", Some(1)), Close(1), text("גד", Some(0)), Close(0)]);
        assert_eq!(edged(true, true, false, items, &nested).0, [(0, 0, 41.0, 85.0), (1, 0, 53.0, 75.0)], "text after the inner span");
        let items = around(vec![Open(0), text("גד", Some(0)), Open(1), Close(1), Close(0)]);
        assert_eq!(edged(true, true, false, items, &nested).0, [(0, 0, 51.0, 85.0), (1, 0, 53.0, 65.0)], "an empty inner span");
    }

    /// As Chromium 159.0.8154.6 places `xy <span style="direction: rtl">..</span> zw`: the span starts at its right end, so
    /// the first of two lines has the right edge.
    #[test]
    fn a_right_to_left_span_between_left_to_right_text_keeps_its_left_edge() {
        for (inner, want) in [
            ("ab", vec![(0, 0, 15.0, 37.0)]),
            ("גד", vec![(0, 0, 15.0, 37.0)]),
            ("ab\ncd", vec![(0, 0, 15.0, 35.0), (0, 1, 0.0, 12.0)]),
        ] {
            let items = vec![text("xy ", None), InlineItem::Open(0), text(inner, Some(0)), InlineItem::Close(0), text(" zw", None)];
            let (boxes, texts) = edged(false, true, false, items, &[None]);
            assert_eq!(boxes, want, "{inner:?}");
            let left_of = |word: &str| texts.iter().find(|t| t.0 == word).unwrap().2;
            assert_eq!(left_of(inner.split('\n').next().unwrap()), if want.len() == 1 { 17.0 } else { 15.0 }, "{inner:?}");
            assert_eq!(left_of("zw"), want[want.len() - 1].3, "{inner:?}");
        }
    }

    /// `direction` on the span itself does not move its edges.
    #[test]
    fn a_left_to_right_span_in_a_right_to_left_paragraph_keeps_its_left_edge() {
        for inner in ["ab", "גד"] {
            let items = vec![text("אב ", None), InlineItem::Open(0), text(inner, Some(0)), InlineItem::Close(0), text(" זח", None)];
            let (boxes, texts) = edged(true, false, false, items, &[None]);
            let t = texts.iter().find(|t| t.0 == inner).unwrap();
            assert_eq!(boxes, [(0, 0, t.2 - 2.0, t.3 + 10.0)], "{inner}");
        }
    }

    #[test]
    fn right_to_left_runs_and_atomic_inlines_are_reordered() {
        // Hebrew, an atomic inline, Hebrew: one right-to-left run (the atomic inline is a
        // neutral U+FFFC between strong rtl text), drawn right to left.
        let items = vec![text("אב ", None), InlineItem::Atomic { parent: None, vertical_align: VerticalAlign::Baseline, breaks: [true; 2] }, text(" גד", None)];
        let p = paragraph(items, vec![], true);
        let l = p.layout(Some(100.0), &[AtomicMetrics { width: 30.0, height: 10.0, baseline: 8.0 }]);
        // 6 × 5 px + 30 px = 60 px, right-aligned at 40.
        assert_eq!(pieces(&p, &l), vec![(" גד".into(), 40.0, 15.0), ("אב ".into(), 85.0, 15.0)]);
        assert_eq!(l.atomics[0].0, 55.0);
    }

    /// `{condition ? 'x' : ''}` between two texts.
    #[test]
    fn an_empty_text_does_not_change_the_order() {
        for (rtl, parts) in [(true, ["אב", "גד", ""]), (false, ["ab ", "גד", "הו"])] {
            let items = |with: bool| {
                let mut out = Vec::new();
                for part in parts {
                    out.push(text(part, None));
                    if with {
                        out.push(text("", None));
                    }
                }
                out
            };
            let row = |with: bool| {
                let p = paragraph(items(with), vec![], rtl);
                let l = p.layout(None, &[]);
                pieces(&p, &l).into_iter().filter(|(text, ..)| !text.is_empty()).collect::<Vec<_>>()
            };
            assert_eq!(row(true), row(false), "rtl {rtl}");
        }
    }

    #[test]
    fn an_ltr_paragraph_with_hebrew_reorders_only_the_hebrew_run() {
        // "ab " + "גד הו" (one rtl run) + " cd": the Hebrew words swap places.
        let items = vec![text("ab ", None), text("גד", None), text(" ", None), text("הו", None), text(" cd", None)];
        let p = paragraph(items, vec![], false);
        let l = p.layout(Some(100.0), &[]);
        assert_eq!(
            pieces(&p, &l),
            vec![("ab ".into(), 0.0, 15.0), ("הו".into(), 15.0, 10.0), (" ".into(), 25.0, 5.0), ("גד".into(), 30.0, 10.0), (" cd".into(), 40.0, 15.0)]
        );
    }

    #[test]
    fn every_piece_has_the_direction_of_its_own_text() {
        for (rtl, want) in [(true, [("ab", false), (" ", true), ("אב ", true), ("12", false)]),
                            (false, [("ab", false), (" ", false), ("אב ", true), ("12", false)])] {
            let items = vec![text("ab", None), text(" ", None), text("אב 12", None)];
            let p = paragraph(items, vec![], rtl);
            let l = p.layout(Some(100.0), &[]);
            // In reading order.
            let got: Vec<_> = l.fragments.iter().map(|f| (p.fragment_text(f), f.rtl)).collect();
            assert_eq!(got, want.map(|(t, r)| (t.to_owned(), r)), "rtl {rtl}");
        }
    }

    #[test]
    fn only_a_right_to_left_piece_gives_off_its_trailing_space() {
        let p = paragraph(vec![text("אב  ", None), text("ab ", None), text(" ", None), text("גד", None)], vec![], true);
        let l = p.layout(Some(100.0), &[]);
        let split: Vec<_> = l.fragments.iter().filter_map(|f| p.split_trailing_space(f).map(|s| (f, s))).collect();
        assert_eq!(split.len(), 1);
        let (whole, (word, space)) = split[0];
        assert_eq!((p.fragment_text(&word), p.fragment_text(&space)), ("אב".into(), "  ".into()));
        assert_eq!((space.x, space.width), (whole.x, 10.0));
        assert_eq!((word.x, word.width), (whole.x + 10.0, 10.0));
        assert_eq!((word.item_offset, space.item_offset), (0, 2));
    }

    #[test]
    fn ltr_paragraphs_without_rtl_text_are_unchanged() {
        let p = paragraph(vec![text("abc ", None), text("def", None)], vec![], false);
        let l = p.layout(Some(100.0), &[]);
        assert_eq!(pieces(&p, &l), vec![("abc ".into(), 0.0, 20.0), ("def".into(), 20.0, 15.0)]);
    }
}
