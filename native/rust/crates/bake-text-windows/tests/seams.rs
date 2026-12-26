//! DirectWrite shapes each run apart, so "A" and a red "V" lose their kerning. The backend says so, and the kerning a
//! caller adds makes the text as wide as in one color. Chromium 159.0.8154.6 (Arial at 44px, 26 December 2026): "AV" is
//! 55.44px wide, 55.45px with a red "V" and 58.70px without kerning.
#![cfg(windows)]

use std::sync::Arc;

use bake_text::inline::{InlineItem, InlineParagraph};
use bake_text::{BlockStyle, ShapeRun, TextBackend, TextStyle};
use bake_text_windows::DirectWriteBackend;

fn arial(red: f64) -> TextStyle {
    let mut style = TextStyle { font_family: Arc::new(vec!["Arial".into()]), font_size: 44., ..Default::default() };
    style.color.r = red;
    style
}

/// The width of `texts`, each in a run and a color of its own.
fn shaped(backend: &DirectWriteBackend, texts: &[&str]) -> f64 {
    let units: Vec<u16> = texts.concat().encode_utf16().collect();
    let styles: Vec<TextStyle> = (0..texts.len()).map(|i| arial(i as f64)).collect();
    let mut start = 0;
    let runs: Vec<ShapeRun<'_>> = texts
        .iter()
        .zip(&styles)
        .map(|(text, style)| {
            let end = start + text.encode_utf16().count();
            let run = ShapeRun { range: start..end, style };
            start = end;
            run
        })
        .collect();
    backend.shape(&units, &runs).advances.iter().sum()
}

#[test]
fn a_red_letter_keeps_its_kerning() {
    let backend = Arc::new(DirectWriteBackend::new().expect("DirectWrite"));
    let (whole, apart) = (shaped(&backend, &["AV"]), shaped(&backend, &["A", "V"]));
    assert!((whole - 55.44).abs() < 0.1, "SETUP: \"AV\" in one run: {whole}");
    assert!((apart - 58.70).abs() < 0.1, "SETUP: two runs are shaped apart: {apart}");

    let item = |text: &str, red: f64| InlineItem::Text { text: text.into(), style: arial(red), parent: None, nowrap: false };
    let items = vec![item("A", 0.), item("V", 1.)];
    let seams: Vec<_> = InlineParagraph::seams(&*backend, &items, &[], None).map(|seam| (seam.at, seam.letters)).collect();
    assert_eq!(seams, [(1, ["A", "V"])], "the backend leaves the kerning to its caller");
    let block = BlockStyle { text: arial(0.), ..Default::default() };
    let kerning = shaped(&backend, &["AV"]) - shaped(&backend, &["A"]) - shaped(&backend, &["V"]);
    let layout = InlineParagraph::new(backend, items, vec![], block).with_kerning(vec![(1, kerning)]).layout(None, &[]);
    assert!((layout.width - 55.45).abs() < 0.1, "the paragraph: {}", layout.width);
    assert!((layout.fragments[1].x - (whole - layout.fragments[1].width)).abs() < 0.1, "\"V\": {:?}", layout.fragments[1]);
}
