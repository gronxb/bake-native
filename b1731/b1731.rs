//! b1731 <case> <reps>: runs it. b1731 time <case>: ns per run, the least of many.
use bake_text::inline::*;
use bake_text::*;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering::Relaxed};
static ASKED: [AtomicUsize; 2] = [AtomicUsize::new(0), AtomicUsize::new(0)];
/// Counts the questions about a width and the letters in them.
struct Counting;
impl TextBackend for Counting {
    fn font_metrics(&self, style: &TextStyle) -> FontMetrics { FixedBackend.font_metrics(style) }
    fn shape(&self, text: &[u16], runs: &[ShapeRun<'_>]) -> Shaped { FixedBackend.shape(text, runs) }
    fn line_breaks(&self, text: &[u16]) -> Vec<usize> { FixedBackend.line_breaks(text) }
    fn line_width(&self, _: &Paragraph, start: usize, end: usize) -> Option<LineWidth> {
        ASKED[0].fetch_add(1, Relaxed);
        ASKED[1].fetch_add(end - start, Relaxed);
        None
    }
    fn draw(&self, _: &Paragraph, _: &[LineBox], _: (f64, f64), _: PaintTarget) {}
}
fn block() -> BlockStyle { BlockStyle { text: TextStyle { font_size: 14.0, ..Default::default() }, ..Default::default() } }
fn text(kind: &str, n: usize) -> String {
    let part = match kind {
        "en" => "The quick brown fox jumps over the lazy dog and runs home. ",
        "ar" => "السلام عليكم ورحمة الله وبركاته هذا نص طويل للقياس ",
        _ => "안녕하세요 세계 이것은 긴 글의 줄바꿈 측정입니다 ",
    };
    part.chars().cycle().take(n).collect()
}
fn main() {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let ask = a[0] == "ask";
    let backend: Arc<dyn TextBackend> = if ask { Arc::new(Counting) } else { Arc::new(FixedBackend) };
    let (time, case, reps) = if ask || a[0] == "time" { (true, &a[1], 0) } else { (false, &a[0], a[1].parse::<u64>().unwrap()) };
    let f: Vec<&str> = case.split('-').collect();
    set_caching(false);
    // api-kind-letters-width
    let (api, kind, n, width) = (f[0], f[1], f[2].parse::<usize>().unwrap(), f[3].parse::<f64>().unwrap());
    let (text, mut block) = (if kind == "feeds" { "a line\n".repeat(n / 7) } else if kind == "word" { "Save".into() } else { text(kind, n) }, block());
    if kind == "feeds" { block.white_space = WhiteSpace::PreWrap; }
    let run: Box<dyn Fn()> = match api {
        "text" => {
            let l = TextLayout::new(backend, vec![TextRun::new(text.as_str(), block.text.clone())], block.clone());
            Box::new(move || drop(std::hint::black_box(l.lines(Some(width)))))
        }
        "inline" => {
            let item = InlineItem::Text { text: text.clone(), style: block.text.clone(), parent: None, nowrap: false };
            let p = InlineParagraph::new(backend, vec![item], vec![], block.clone());
            Box::new(move || drop(std::hint::black_box(p.layout(Some(width), &[]))))
        }
        _ => Box::new(move || {
            let w = |t: &str| t.len() as f32 * 3.0;
            std::hint::black_box(bake_core::doc::fit_piece(&text, w(&text), width as f32, 0.02, false, false, w));
        }),
    };
    if ask { ASKED.iter().for_each(|n| n.store(0, Relaxed)); run(); println!("{} {}", ASKED[0].load(Relaxed), ASKED[1].load(Relaxed)); return }
    run();
    if !time { for _ in 0..reps { run() } return }
    let once = std::time::Instant::now(); run();
    let per = (2_000_000 / once.elapsed().as_nanos().max(20)).max(1);
    let mut least = f64::INFINITY;
    for _ in 0..12 { let t = std::time::Instant::now(); for _ in 0..per { run() } least = least.min(t.elapsed().as_nanos() as f64 / per as f64); }
    println!("{least:.1}");
}
