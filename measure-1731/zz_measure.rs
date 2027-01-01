//! Scratch: time, questions and lines of the line breakers, for a comparison of two versions.
use bake_text::inline::*;
use bake_text::*;
use std::io::Write;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering::Relaxed};
use std::time::Instant;

static ASKED: AtomicUsize = AtomicUsize::new(0);
static UNITS: AtomicUsize = AtomicUsize::new(0);
static SHAPED: AtomicUsize = AtomicUsize::new(0);
static CALLS: AtomicUsize = AtomicUsize::new(0);
static BREAKS: AtomicU64 = AtomicU64::new(0);

/// Advances of many sizes, with kerning. `ratio`: what it answers for a line, as a part of the sum (0: it does not answer).
struct Font { ratio: f64 }
struct P(Vec<f64>);
fn advance(c: u16, size: f64) -> f64 {
    let c = c as u32;
    size * match c {
        0x20 => 0.27, 0x09 | 0x0A => 0.0, 0xAD | 0x200B..=0x200D | 0xFE0F | 0xDC00..=0xDFFF => 0.0, 0x300..=0x36F => 0.0,
        0xD800..=0xDBFF => 1.2, 0x1100..=0x11FF => 0.4, 0x3000..=0xD7FF => 0.92,
        _ => 0.25 + f64::from(c.wrapping_mul(2654435761) >> 24) / 512.0,
    }
}
impl TextBackend for Font {
    fn font_metrics(&self, s: &TextStyle) -> FontMetrics { FixedBackend.font_metrics(s) }
    fn shape(&self, text: &[u16], runs: &[ShapeRun<'_>]) -> Shaped {
        SHAPED.fetch_add(text.len(), Relaxed);
        CALLS.fetch_add(1, Relaxed);
        let mut a = vec![0.0; text.len()];
        for r in runs { for i in r.range.clone() {
            let w = advance(text[i], r.style.font_size);
            let kern = if i + 1 < r.range.end && (text[i] ^ text[i + 1]) % 7 == 3 { -0.05 * r.style.font_size } else { 0.0 };
            a[i] = if w == 0.0 { 0.0 } else { w + kern + r.style.letter_spacing };
        } }
        Shaped { advances: a.clone(), paragraph: Paragraph(Box::new(P(a))) }
    }
    fn line_width(&self, p: &Paragraph, s: usize, e: usize) -> Option<LineWidth> {
        ASKED.fetch_add(1, Relaxed);
        UNITS.fetch_add(e - s, Relaxed);
        if self.ratio == 0.0 { return None; }
        let sum: f64 = p.downcast_ref::<P>().unwrap().0[s..e].iter().sum();
        let r = self.ratio + (1.0 - self.ratio) * (((s * 31 + e * 17) % 97) as f64 / 97.0);
        Some(LineWidth { typographic: if sum > 0.0 { sum * r } else { sum }, trailing_whitespace: 0.0 })
    }
    fn line_breaks(&self, text: &[u16]) -> Vec<usize> { BREAKS.fetch_add(1, Relaxed); FixedBackend.line_breaks(text) }
    fn draw(&self, _: &Paragraph, _: &[LineBox], _: (f64, f64), _: PaintTarget) {}
}
struct Rng(u32);
impl Rng {
    fn next(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x6d2b79f5);
        let mut t = self.0;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        f64::from(t ^ (t >> 14)) / 4294967296.0
    }
    fn int(&mut self, a: usize, b: usize) -> usize { a + (self.next() * (b - a + 1) as f64) as usize }
    fn of<T: Clone>(&mut self, all: &[T]) -> T { let i = self.int(0, all.len() - 1); all[i].clone() }
}
fn reset() { ASKED.store(0, Relaxed); UNITS.store(0, Relaxed); SHAPED.store(0, Relaxed); CALLS.store(0, Relaxed); }
fn seen() -> (usize, usize, usize) { (ASKED.load(Relaxed), UNITS.load(Relaxed), SHAPED.load(Relaxed)) }
fn time(mut f: impl FnMut()) -> f64 {
    f();
    let mut t: Vec<f64> = (0..7).map(|_| { let n = Instant::now(); f(); n.elapsed().as_secs_f64() * 1e6 }).collect();
    t.sort_by(f64::total_cmp);
    t[3]
}
fn style() -> TextStyle { TextStyle { font_size: 14.0, ..Default::default() } }
fn sample(korean: bool, n: usize) -> String {
    let mut r = Rng(5);
    let mut s = String::new();
    let mut units = 0;
    while units < n {
        let len = if korean { r.int(2, 5) } else { r.int(2, 9) };
        for _ in 0..len { s.push(if korean { char::from_u32(0xAC00 + r.int(0, 11000) as u32).unwrap() } else { (b'a' + r.int(0, 25) as u8) as char }); units += 1; }
        s.push(' ');
        units += 1;
    }
    s.chars().take(n).collect()
}
fn plain(text: &str, block: BlockStyle, ratio: f64) -> TextLayout {
    TextLayout::new(Arc::new(Font { ratio }), vec![TextRun::new(text, block.text.clone())], block)
}
fn inline(text: &str, block: BlockStyle) -> InlineParagraph {
    let item = InlineItem::Text { text: text.into(), style: block.text.clone(), parent: None, nowrap: false };
    InlineParagraph::with_levels(Arc::new(Font { ratio: 0.0 }), vec![item], vec![], block, None)
}
fn row(name: &str, width: f64, text: &str, block: &BlockStyle) {
    let t = plain(text, block.clone(), 0.0);
    t.break_opportunities();
    let p = inline(text, block.clone());
    reset();
    let lines = t.lines(Some(width)).len();
    let (aq, au, ash) = seen();
    let calls = CALLS.load(Relaxed);
    reset();
    let il = p.layout(Some(width), &[]).lines.len();
    let (bq, bu, _) = seen();
    let (ta, tb) = (time(|| drop(t.lines(Some(width)))), time(|| drop(p.layout(Some(width), &[]))));
    println!("ROW {name:22} {width:5} lines {lines:5} {il:5} | layout.rs {ta:10.1} us, asked {aq:6}, units {au:9}, shape calls {calls:5}, shaped {ash:8} | inline.rs {tb:10.1} us, asked {bq:6}, units {bu:9}");
}

#[test]
fn a_times() {
    set_caching(false);
    let block = BlockStyle { text: style(), ..Default::default() };
    let cut = BlockStyle { overflow_wrap: OverflowWrap::Anywhere, ..block.clone() };
    for (name, text) in [("label", "Save"), ("label two words", "Save now"), ("short paragraph", &*sample(false, 120)), ("short Korean", &*sample(true, 60)), ("paragraph", &*sample(false, 600)), ("paragraph 1200", &*sample(false, 1200)), ("Korean 300", &*sample(true, 300)), ("Korean 600", &*sample(true, 600))] {
        for w in [100.0, 300.0] { row(name, w, text, &block); }
    }
    for korean in [false, true] { for n in [2000, 5000, 10000, 20000] { for w in [100.0, 300.0] {
        row(&format!("{} {n}", if korean { "Korean" } else { "English" }), w, &sample(korean, n), &block);
    } } }
    for n in [2000, 5000, 10000, 20000] { row(&format!("one word, cut {n}"), 100.0, &"abcdefghij".repeat(n / 10), &cut); }
    for n in [2000, 5000, 10000, 20000] { row(&format!("lines of pre-wrap {n}"), 300.0, &"some words here\n".repeat(n / 16), &BlockStyle { white_space: WhiteSpace::PreWrap, ..block.clone() }); }
    for n in [500, 1000, 2000, 4000] { let t = "🇰🇷".repeat(n); row(&format!("flags {n}"), 100.0, &t, &block); row(&format!("flags, cut {n}"), 1.0, &t, &cut);
        let u: Vec<u16> = t.encode_utf16().collect();
        println!("ROW flags {n}: breaks.rs {:.1} us", time(|| drop(FixedBackend.line_breaks(&u)))); }
}

const LETTERS: [&str; 30] = ["a", "b", "V", "x", "word", "fi", "i", " ", " ", " ", "  ", "-", "/", "\u{AD}", "가", "한글", "\u{1112}\u{1161}\u{11AB}", "漢", "\u{3000}", "🇰🇷", "🇯🇵", "👩‍🚀", "e\u{301}", "\u{200B}", "(", ")", ",", "123", "\t", "\n"];

#[test]
fn b_dump() {
    let mut out = std::io::BufWriter::new(std::fs::File::create(std::env::var("DUMP").expect("DUMP")).unwrap());
    let cases: usize = std::env::var("CASES").map_or(20000, |c| c.parse().unwrap());
    let mut r = Rng(1731);
    let spaces = [WhiteSpace::Normal, WhiteSpace::Nowrap, WhiteSpace::Pre, WhiteSpace::PreWrap, WhiteSpace::PreLine, WhiteSpace::BreakSpaces];
    let (mut wrong_reuse, mut wrong_sums, mut passes) = (0, 0, 0);
    for case in 0..cases {
        let length = if r.next() < 0.4 { r.int(1, 8) } else { r.int(8, 260) };
        let spacing = if r.next() < 0.3 { r.of(&[-9.0, -3.0, -0.5, 1.0, 5.0]) } else { 0.0 };
        let size = r.of(&[10.0, 14.0, 23.0]);
        let scale = r.of(&[1.0, 2.0, 2.625]);
        let st = TextStyle { font_size: size, letter_spacing: spacing, scale, ..Default::default() };
        let block = BlockStyle { text: st.clone(), white_space: if r.next() < 0.5 { WhiteSpace::Normal } else { r.of(&spaces) },
            overflow_wrap: r.of(&[OverflowWrap::Normal, OverflowWrap::BreakWord, OverflowWrap::Anywhere]),
            word_break: if r.next() < 0.7 { WordBreak::Normal } else { r.of(&[WordBreak::BreakAll, WordBreak::KeepAll]) }, ..Default::default() };
        let newlines = matches!(block.white_space, WhiteSpace::Pre | WhiteSpace::PreWrap | WhiteSpace::PreLine | WhiteSpace::BreakSpaces);
        // Few kinds of pieces in a text make long words and long runs.
        let kinds: Vec<&str> = (0..r.int(1, 12)).map(|_| r.of(&LETTERS)).filter(|k| newlines || *k != "\n").collect();
        let kinds = if kinds.is_empty() { vec!["a", " "] } else { kinds };
        let piece = |r: &mut Rng, n: usize| (0..n).map(|_| r.of(&kinds)).collect::<String>();
        let widths = [0.0, 0.5, r.int(1, 30) as f64, r.int(30, 150) as f64 + 0.3, r.int(150, 600) as f64, 1e5];
        // TextLayout
        let ratio = r.of(&[0.0, 0.0, 1.0, 0.8, 0.55]);
        let mut runs = vec![];
        for _ in 0..r.int(1, 4) { let n = length / 2; runs.push(TextRun::new(piece(&mut r, n.max(1)), TextStyle { font_size: if r.next() < 0.3 { 31.0 } else { size }, ..st.clone() })); }
        set_caching(false);
        let t = TextLayout::new(Arc::new(Font { ratio }), runs.clone(), block.clone());
        write!(out, "T{case} ratio{ratio} ls{spacing}").unwrap();
        for w in widths.iter().map(|&w| Some(w)).chain([None]) {
            reset();
            let lines = t.lines(w);
            let (q, _, _) = seen();
            let s = CALLS.load(Relaxed);
            write!(out, " |{w:?} q{q} s{s}").unwrap();
            for l in &lines { write!(out, " {}-{}:{}", l.start, l.end, l.width.to_bits()).unwrap(); }
        }
        write!(out, " |min {} ", t.min_content_width().to_bits()).unwrap();
        // The lines that are used again must be the lines of a new pass.
        set_caching(true);
        let kept = TextLayout::new(Arc::new(Font { ratio }), runs, block.clone());
        let before = counters().line_breaks;
        let from = r.int(5, 400);
        let tries: Vec<f64> = (0..40).map(|i| (from + i) as f64).chain((0..10).map(|_| r.next() * 500.0)).collect();
        let mut got = vec![];
        for &w in &tries { got.push(kept.cached_lines(Some(w))); }
        let p = counters().line_breaks - before;
        passes += p;
        set_caching(false);
        let wrong = tries.iter().zip(&got).filter(|&(w, g)| t.lines(Some(*w)) != g.to_vec()).count();
        wrong_reuse += wrong;
        if ratio == 0.0 || ratio == 1.0 { wrong_sums += wrong; }
        writeln!(out, "|passes{p}|wrong{wrong}").unwrap();

        // InlineParagraph
        let mut items = vec![];
        let mut boxes: Vec<InlineBox> = vec![];
        let mut open: Vec<usize> = vec![];
        let mut atomics = vec![];
        let (mut at, mut seams) = (0, vec![]);
        let negative = r.next() < 0.5;
        let edge = |r: &mut Rng| if negative && r.next() < 0.5 { -r.next() * 60.0 } else { (r.next() * 30.0).floor() };
        for _ in 0..r.int(1, 14) {
            let parent = open.last().copied();
            match r.int(0, 9) {
                0 | 1 => { let margin = [edge(&mut r), edge(&mut r)];
                    boxes.push(InlineBox { parent, style: st.clone(), line_height: LineHeight::Normal, vertical_align: VerticalAlign::Baseline, shaped_apart: false, rtl: false, margin, border: [0.0; 2], padding: [0.0; 2], block_edges: [0.0; 2] });
                    open.push(boxes.len() - 1); items.push(InlineItem::Open(boxes.len() - 1)); }
                2 | 3 if !open.is_empty() => items.push(InlineItem::Close(open.pop().unwrap())),
                4 => { let around = r.next() < 0.8; items.push(InlineItem::Atomic { parent, vertical_align: VerticalAlign::Baseline, breaks: [around, true] });
                    atomics.push(AtomicMetrics { width: edge(&mut r) * 2.0, height: 10.0, baseline: 8.0 }); at += 1; }
                5 if r.next() < 0.4 => { items.push(InlineItem::Break { parent }); at += 1; }
                _ => { let n = length / 3; let text = piece(&mut r, n.max(1)); if at > 0 && r.next() < 0.5 { seams.push((at, (r.next() - 0.7) * 6.0)); }
                    at += text.encode_utf16().count(); let nowrap = r.next() < 0.15; items.push(InlineItem::Text { text, style: st.clone(), parent, nowrap }); }
            }
        }
        while let Some(b) = open.pop() { items.push(InlineItem::Close(b)); }
        let p = InlineParagraph::with_levels(Arc::new(Font { ratio: 0.0 }), items, boxes, block, None).with_kerning(seams);
        write!(out, "I{case} neg{negative} ls{spacing}").unwrap();
        for w in widths.iter().map(|&w| Some(w)).chain([None]) {
            reset();
            let l = p.layout(w, &atomics);
            let (q, _, _) = seen();
            write!(out, " |{w:?} q{q} s0").unwrap();
            for l in &l.lines { write!(out, " {}-{}:{}", l.start, l.end, l.width.to_bits()).unwrap(); }
        }
        writeln!(out, " |min {} {}", p.intrinsic_width(true, &atomics).to_bits(), p.intrinsic_width(false, &atomics).to_bits()).unwrap();
    }
    println!("DUMP {cases} cases, used again but wrong {wrong_reuse}, of these with the sum of the advances {wrong_sums}, passes {passes}");
}

/// The smallest text whose lines are wrong when they are used again.
#[test]
fn c_reuse() {
    let mut r = Rng(3);
    let (mut best, mut kinds): (Option<(usize, String)>, std::collections::BTreeMap<String, usize>) = (None, Default::default());
    for case in 0..60000 {
        let spacing = r.of(&[0.0, 0.0, -0.5, -3.0, -9.0, 1.0, 5.0]);
        let st = TextStyle { font_size: 10.0, letter_spacing: spacing, ..Default::default() };
        let white_space = r.of(&[WhiteSpace::Normal, WhiteSpace::PreWrap, WhiteSpace::PreLine, WhiteSpace::BreakSpaces]);
        let block = BlockStyle { text: st.clone(), white_space, overflow_wrap: r.of(&[OverflowWrap::Normal, OverflowWrap::Anywhere]), word_break: r.of(&[WordBreak::Normal, WordBreak::BreakAll]), ..Default::default() };
        let text: String = (0..r.int(1, 7)).map(|_| r.of(&["a", "b", "V", " ", "-", "\u{3000}", "\t", "\n", "가"])).collect();
        set_caching(true);
        let make = || TextLayout::new(Arc::new(FixedBackend), vec![TextRun::new(text.clone(), st.clone())], block.clone());
        let widths: Vec<f64> = (0..4).map(|_| r.int(0, 50) as f64 / 2.0).collect();
        let kept = make();
        for (i, &w) in widths.iter().enumerate() {
            let used = kept.cached_lines(Some(w)).to_vec();
            set_caching(false);
            let fresh = make().lines(Some(w));
            set_caching(true);
            if used == fresh { continue; }
            *kinds.entry(format!("letter-spacing {spacing}, {white_space:?}, ends differ {}", used.iter().map(|l| l.end).ne(fresh.iter().map(|l| l.end)))).or_default() += 1;
            // The widths before it that matter.
            let alone = make();
            let first = alone.cached_lines(Some(w)).to_vec() != fresh;
            let size = text.chars().count() * 10 + if first { 0 } else { i };
            if best.as_ref().is_none_or(|b| size < b.0) {
                best = Some((size, format!("case {case}: {text:?}, {block:?}, font size 10, FixedBackend, widths {:?}, max-content measured {:?}\n  used again {used:?}\n  new pass   {fresh:?}", if first { &widths[i..=i] } else { &widths[..=i] }, make().measure(None))));
            }
            break;
        }
    }
    println!("REUSE {kinds:#?}");
    println!("REUSE smallest {}", best.map_or("none".into(), |b| b.1));
}
