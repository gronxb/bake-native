//! Review probe: lines of texts with flags on DirectWrite with an app font, added as `text_measure::install_with_faces` adds it.
#![cfg(windows)]
use bake_text::inline::{InlineItem, InlineParagraph};
use bake_text::*;
use bake_text_windows::DirectWriteBackend;
use std::path::{Path, PathBuf};
use std::sync::Arc;

fn half(t: &[u16], i: usize) -> bool {
    i + 1 < t.len() && t[i] == 0xD83C && (0xDDE6..=0xDDFF).contains(&t[i + 1])
}

/// The rule that this program was built with. The label of each row comes from it, not from the name of a folder.
const LETTERS: &str = include_str!("../../bake-text/src/letters.rs");
fn built_from() -> &'static str {
    let has = |part: &str| LETTERS.contains(part);
    match (has("between_others"), has("if !letters_apart(prev, cur, between_flags) {"), has("return between_flags();")) {
        (true, false, false) => "repair",
        (false, true, false) => "old-head",
        (false, false, true) => "parent",
        found => panic!("{found:?}"),
    }
}

/// Where a flag starts right after another one.
fn between(t: &[u16]) -> Vec<usize> {
    let (mut run, mut i, mut out) = (0, 0, vec![]);
    while i < t.len() {
        if half(t, i) {
            if run > 0 && run % 2 == 0 {
                out.push(i);
            }
            run += 1;
            i += 2;
        } else {
            run = 0;
            i += 1;
        }
    }
    out
}

/// The control: DirectWrite, but the flag before has the advance of each flag that follows another one.
struct Zeroed(Arc<DirectWriteBackend>);
impl TextBackend for Zeroed {
    fn font_metrics(&self, style: &TextStyle) -> FontMetrics {
        self.0.font_metrics(style)
    }
    fn kerns_over_seams(&self) -> bool {
        self.0.kerns_over_seams()
    }
    fn shape(&self, text: &[u16], runs: &[ShapeRun<'_>]) -> Shaped {
        self.shape_directed(text, runs, false)
    }
    fn shape_directed(&self, text: &[u16], runs: &[ShapeRun<'_>], rtl: bool) -> Shaped {
        let mut shaped = self.0.shape_directed(text, runs, rtl);
        for i in between(text) {
            let moved = std::mem::take(&mut shaped.advances[i]);
            shaped.advances[i - 4] += moved;
        }
        shaped
    }
    fn line_width(&self, p: &Paragraph, start: usize, end: usize) -> Option<LineWidth> {
        self.0.line_width(p, start, end)
    }
    fn line_breaks(&self, text: &[u16]) -> Vec<usize> {
        self.0.line_breaks(text)
    }
    fn draw(&self, p: &Paragraph, lines: &[LineBox], origin: (f64, f64), target: PaintTarget) {
        self.0.draw(p, lines, origin, target);
    }
}

#[test]
fn flag_cuts() {
    let tree = built_from();
    let sum = LETTERS.bytes().fold(0xcbf29ce484222325u64, |h, b| (h ^ b as u64).wrapping_mul(0x100000001b3));
    println!("\nBUILT\t{tree}\tletters.rs {} bytes, fnv {sum:016x}", LETTERS.len());
    let var = |name: &str| std::env::var(name).unwrap();
    let texts: Vec<String> = serde_json::from_str(&std::fs::read_to_string(var("TEXTS")).unwrap()).unwrap();
    // A bundle as `bake build` writes it: `fonts/`, and the `@font-face` bodies of its manifest.
    let bundle = PathBuf::from(var("BUNDLE"));
    let file = var("FONT_FILE");
    let css = format!(r#"font-family: "Flags"; src: url("fonts/{file}") format("truetype");"#);
    let set = FontFaceSet::from_manifest_css(&[css], Path::new(&bundle));
    assert_eq!(set.faces().len(), 1, "the rule parses");
    let files = vec![bundle.join("fonts").join(&file)];
    let ways: [(&str, Vec<PathBuf>, FontFaceSet, Vec<String>); 3] = [
        ("bundle-file", files.clone(), FontFaceSet::default(), vec!["Noto Color Emoji".into()]),
        ("font-face", files.clone(), set.clone(), vec!["Flags".into()]),
        ("font-face-second", files, set, vec!["Segoe UI".into(), "Flags".into()]),
    ];
    for (way, files, set, families) in ways {
        let real = match DirectWriteBackend::with_fonts(&files, set) {
            Ok(backend) => Arc::new(backend),
            Err(error) => {
                println!("SUM\t{tree}\t{way}\tDirectWrite does not take the file: {error}");
                continue;
            }
        };
        let backends: [(&str, Arc<dyn TextBackend>); 2] = [("real", real.clone()), ("control", Arc::new(Zeroed(real.clone())))];
        for (kind, backend) in backends {
            let (mut places, mut zero, mut soft_there) = (0, 0, 0);
            for (k, text) in texts.iter().enumerate() {
                let style = TextStyle { font_family: Arc::new(families.clone()), font_size: 16.0, ..Default::default() };
                let units: Vec<u16> = text.encode_utf16().collect();
                let shaped = backend.shape(&units, &[ShapeRun { range: 0..units.len(), style: &style }]);
                let soft = backend.line_breaks(&units);
                let at = between(&units);
                let none: Vec<usize> = at.iter().copied().filter(|&i| shaped.advances[i] == 0.0).collect();
                places += at.len();
                zero += none.len();
                soft_there += at.iter().filter(|i| soft.contains(i)).count();
                if kind == "real" {
                    println!("SHAPE\t{tree}\t{way}\t{k}\t{text:?}\tflags after flags {at:?}\twithout advance {none:?}\tdrawn with {:?}\tadvances {:?}", real.drawn_families(&shaped.paragraph), shaped.advances);
                }
                for (mode, word_break, overflow_wrap) in [
                    ("normal", WordBreak::Normal, OverflowWrap::Normal),
                    ("anywhere", WordBreak::Normal, OverflowWrap::Anywhere),
                    ("break-word", WordBreak::Normal, OverflowWrap::BreakWord),
                    ("break-all", WordBreak::BreakAll, OverflowWrap::Normal),
                ] {
                    let block = BlockStyle {
                        text: style.clone(),
                        line_height: LineHeight::Normal,
                        white_space: WhiteSpace::Normal,
                        text_align: TextAlign::Start,
                        word_break,
                        overflow_wrap,
                        rtl: false,
                    };
                    let layout = TextLayout::new(backend.clone(), vec![TextRun::new(text.as_str(), style.clone())], block.clone());
                    let item = InlineItem::Text { text: text.clone(), style: style.clone(), parent: None, nowrap: false };
                    let inline = InlineParagraph::with_levels(backend.clone(), vec![item], vec![], block, None);
                    println!("ROW\t{tree}\t{kind}\t{way}\t{k}\t{mode}\tmin\tblock\t{:?}\t", layout.min_content_width());
                    println!("ROW\t{tree}\t{kind}\t{way}\t{k}\t{mode}\tmin\tinline\t{:?}\t", inline.intrinsic_width(true, &[]));
                    for width in [0.0, 0.5, 10.0, 17.0, 20.0, 24.0, 30.0, 36.0, 45.0, 56.0, 65.0, 97.0] {
                        let lines = layout.lines(Some(width));
                        let starts: Vec<String> = lines.iter().map(|l| l.start.to_string()).collect();
                        println!("ROW\t{tree}\t{kind}\t{way}\t{k}\t{mode}\t{width}\tblock\t{}\t{lines:?}", starts.join(" "));
                        let found = inline.layout(Some(width), &[]);
                        let starts: Vec<String> = found.lines.iter().map(|l| l.start.to_string()).collect();
                        println!("ROW\t{tree}\t{kind}\t{way}\t{k}\t{mode}\t{width}\tinline\t{}\t{:?}", starts.join(" "), found.lines);
                    }
                }
            }
            let style = TextStyle { font_family: Arc::new(families.clone()), ..Default::default() };
            println!("SUM\t{tree}\t{kind}\t{way}\tfound under {:?}, runs with a system fallback font {}", real.resolved_family(&style), real.fallback_runs());
            println!("SUM\t{tree}\t{kind}\t{way}\tflags after flags {places}, first half without an advance {zero}, with a soft break {soft_there}");
        }
    }
}
