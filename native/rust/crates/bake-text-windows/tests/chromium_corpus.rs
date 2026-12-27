//! The Chromium corpus on DirectWrite: line starts and counts exact, block height exact,
//! maximum line width within 0.25 CSS px (the same bar as the CoreText runner).
//!
//! `cargo test -p bake-text-windows --test chromium_corpus -- --nocapture` prints the per-case
//! table and every mismatch.
#![cfg(windows)]

use std::path::PathBuf;
use std::sync::Arc;

use bake_text::{BlockStyle, LineHeight, OverflowWrap, ShapeRun, TextAlign, TextBackend, TextLayout, TextRun, TextStyle, WhiteSpace, WordBreak};
use bake_text_windows::{DirectWriteBackend, LineWidthMode};
use serde::Deserialize;

#[derive(Deserialize)]
struct Corpus {
    font: String,
    cases: Vec<Sample>,
}

#[derive(Deserialize)]
struct Sample {
    id: String,
    text: Option<String>,
    runs: Option<Vec<Run>>,
    style: Style,
    expected: Vec<Expectation>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Style {
    font_size: f64,
    line_height: f64,
    letter_spacing: Option<f64>,
    white_space: Option<String>,
    text_align: Option<String>,
    underline: Option<bool>,
    /// Line breaking.
    word_break: Option<String>,
    overflow_wrap: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Run {
    text: String,
    font_size: Option<f64>,
    letter_spacing: Option<f64>,
    underline: Option<bool>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Expectation {
    width: Option<f64>,
    line_starts: Vec<usize>,
    line_count: usize,
    size: [f64; 2],
}

const TOLERANCE: f64 = 0.25;

fn corpus_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../bake-text/corpus")
}

fn corpus() -> Corpus {
    serde_json::from_str(&std::fs::read_to_string(corpus_dir().join("chromium.json")).unwrap()).unwrap()
}

pub fn backend(mode: LineWidthMode) -> Arc<DirectWriteBackend> {
    let font = corpus_dir().join("fonts/BakeCorpusSans-Regular.ttf");
    Arc::new(DirectWriteBackend::with_font_files(&[font]).unwrap().with_line_width_mode(mode))
}

fn layout(backend: Arc<DirectWriteBackend>, font: &str, sample: &Sample) -> TextLayout {
    let style = TextStyle {
        font_family: Arc::new(vec![font.to_string()]),
        font_size: sample.style.font_size,
        letter_spacing: sample.style.letter_spacing.unwrap_or_default(),
        underline: sample.style.underline.unwrap_or_default(),
        ..Default::default()
    };
    let white_space = match sample.style.white_space.as_deref().unwrap_or("normal") {
        "normal" => WhiteSpace::Normal,
        "nowrap" => WhiteSpace::Nowrap,
        "pre" => WhiteSpace::Pre,
        "pre-wrap" => WhiteSpace::PreWrap,
        "pre-line" => WhiteSpace::PreLine,
        "break-spaces" => WhiteSpace::BreakSpaces,
        mode => panic!("unknown white-space {mode}"),
    };
    let text_align = match sample.style.text_align.as_deref().unwrap_or("start") {
        "start" => TextAlign::Start,
        "left" => TextAlign::Left,
        "center" => TextAlign::Center,
        "right" => TextAlign::Right,
        "end" => TextAlign::End,
        "justify" => TextAlign::Justify,
        align => panic!("unknown text-align {align}"),
    };
    let runs = match &sample.runs {
        Some(runs) => runs
            .iter()
            .map(|run| {
                TextRun::new(
                    run.text.clone(),
                    TextStyle {
                        font_size: run.font_size.unwrap_or(style.font_size),
                        letter_spacing: run.letter_spacing.unwrap_or(style.letter_spacing),
                        underline: run.underline.unwrap_or(style.underline),
                        ..style.clone()
                    },
                )
            })
            .collect(),
        None => vec![TextRun::new(sample.text.clone().unwrap(), style.clone())],
    };
    TextLayout::new(
        backend,
        runs,
        BlockStyle {
            text: style,
            white_space,
            text_align,
            line_height: LineHeight::Px(sample.style.line_height),
            word_break: match sample.style.word_break.as_deref() {
                Some("break-all") => WordBreak::BreakAll,
                Some("keep-all") => WordBreak::KeepAll,
                _ => WordBreak::Normal,
            },
            overflow_wrap: match (sample.style.word_break.as_deref(), sample.style.overflow_wrap.as_deref()) {
                (Some("break-word"), _) | (_, Some("anywhere")) => OverflowWrap::Anywhere,
                (_, Some("break-word")) => OverflowWrap::BreakWord,
                _ => OverflowWrap::Normal,
            },
            rtl: false,
            ..Default::default()
        },
    )
}

struct Report {
    checks: usize,
    break_failures: Vec<String>,
    metric_failures: Vec<String>,
    max_delta: f64,
    table: Vec<String>,
}

fn run(mode: LineWidthMode) -> Report {
    let corpus = corpus();
    let backend = backend(mode);
    let mut report = Report { checks: 0, break_failures: vec![], metric_failures: vec![], max_delta: 0.0, table: vec![] };
    for sample in &corpus.cases {
        let t = layout(backend.clone(), &corpus.font, sample);
        let (mut starts_ok, mut heights_ok, mut widths_ok, mut case_delta) = (0, 0, 0, 0.0f64);
        for expected in &sample.expected {
            let context = format!("{} width={}", sample.id, expected.width.map_or("max-content".into(), |w| w.to_string()));
            let starts: Vec<usize> = t.lines(expected.width).iter().map(|l| l.start).collect();
            if starts == expected.line_starts && starts.len() == expected.line_count {
                starts_ok += 1;
            } else {
                report.break_failures.push(format!("{context}: Chromium {:?} DirectWrite {:?}", expected.line_starts, starts));
            }
            let (w, h) = t.measure(expected.width);
            let delta = (w - expected.size[0]).abs();
            case_delta = case_delta.max(delta);
            report.max_delta = report.max_delta.max(delta);
            if h == expected.size[1] {
                heights_ok += 1;
            }
            if delta <= TOLERANCE {
                widths_ok += 1;
            }
            if delta > TOLERANCE || h != expected.size[1] {
                report.metric_failures.push(format!("{context}: Chromium {:?} DirectWrite [{w}, {h}] (?w {delta:.6})", expected.size));
            }
            report.checks += 1;
        }
        let n = sample.expected.len();
        report.table.push(format!("| {} | {starts_ok}/{n} | {heights_ok}/{n} | {widths_ok}/{n} | {case_delta:.6} |", sample.id));
    }
    assert_eq!(backend.fallback_runs(), 0, "every corpus glyph must come from the bundled face");
    report
}

fn print(name: &str, r: &Report) {
    println!(
        "{name}: {} checks, {} break differences, {} metric differences, max width delta {} px",
        r.checks,
        r.break_failures.len(),
        r.metric_failures.len(),
        r.max_delta
    );
    println!("| case | starts+count | height | width 짹{TOLERANCE} | max ?w px |\n| --- | --- | --- | --- | --- |");
    for row in &r.table {
        println!("{row}");
    }
    for m in &r.break_failures {
        println!("BREAK {m}");
    }
    for m in &r.metric_failures {
        println!("METRIC {m}");
    }
}

#[test]
fn bundled_face_resolves_from_the_custom_collection() {
    let corpus = corpus();
    let b = backend(LineWidthMode::AdvanceSum);
    let style = TextStyle { font_family: Arc::new(vec![corpus.font.clone()]), ..Default::default() };
    assert_eq!(b.resolved_family(&style), corpus.font);
}

#[test]
fn matches_chromium() {
    let r = run(LineWidthMode::AdvanceSum);
    print("DirectWrite (advance sums)", &r);
    assert!(r.break_failures.is_empty(), "{} break differences", r.break_failures.len());
    assert!(r.metric_failures.is_empty(), "{} metric differences", r.metric_failures.len());
}

/// The same corpus with `line_width` answered by `IDWriteTextLayout` (informational).
#[test]
fn matches_chromium_with_text_layout_widths() {
    let r = run(LineWidthMode::TextLayout);
    print("DirectWrite (IDWriteTextLayout line_width)", &r);
}

/// Does DirectWrite's own layout width (`IDWriteTextLayout`, reshaping the range on its own)
/// equal the sum of the paragraph's shaped advances? Checks the tab-free pieces of every line
/// at every corpus width, with and without their trailing whitespace.
#[test]
fn text_layout_width_vs_advance_sum() {
    let corpus = corpus();
    let backend = backend(LineWidthMode::AdvanceSum);
    let (mut ranges, mut max, mut worst) = (0usize, 0.0f64, String::new());
    let mut over = Vec::new();
    for sample in &corpus.cases {
        let t = layout(backend.clone(), &corpus.font, sample);
        let text = t.utf16();
        let mut runs = Vec::new();
        let mut at = 0;
        for run in t.runs() {
            let n = run.text.encode_utf16().count();
            if n > 0 {
                runs.push(ShapeRun { range: at..at + n, style: &run.style });
            }
            at += n;
        }
        let shaped = backend.shape(text, &runs);
        let mut seen = std::collections::HashSet::new();
        for expected in &sample.expected {
            for line in t.lines(expected.width) {
                let content_end = text[..line.end].iter().rposition(|&c| c != 0x0A).map_or(line.start, |p| p + 1).max(line.start);
                let mut from = line.start;
                for k in line.start..=content_end {
                    if k < content_end && text[k] != 0x09 {
                        continue;
                    }
                    let mut pieces = vec![(from, k)];
                    let trimmed = (from..k).rev().find(|&i| !matches!(text[i], 0x20 | 0x3000)).map_or(from, |i| i + 1);
                    if trimmed != k && trimmed > from {
                        pieces.push((from, trimmed));
                    }
                    for (a, b) in pieces {
                        if a >= b || !seen.insert((a, b)) {
                            continue;
                        }
                        let sum: f64 = shaped.advances[a..b].iter().sum();
                        let w = backend.text_layout_width(&shaped.paragraph, a, b).unwrap().typographic;
                        let d = (w - sum).abs();
                        ranges += 1;
                        if d > max {
                            max = d;
                            worst = format!("{} [{a}, {b})", sample.id);
                        }
                        if d > 1e-3 {
                            over.push(format!("{} [{a}, {b}) {:?}: layout {w} sum {sum} Δ {d:.6}", sample.id, String::from_utf16_lossy(&text[a..b])));
                        }
                    }
                    from = k + 1;
                }
            }
        }
    }
    println!("IDWriteTextLayout vs advance sum: {ranges} distinct ranges, max |Δ| {max} px ({worst}); {} over 0.001 px", over.len());
    for o in &over {
        println!("LAYOUT {o}");
    }
}
