//! The time of one measurement of a short counter text, new each time. Never for main.
#![cfg(windows)]
use bake_text::{BlockStyle, TextBackend, TextCache, TextRun, TextStyle};
use bake_text_windows::DirectWriteBackend;
use std::{path::PathBuf, sync::Arc, time::Instant};

const TEXTS: usize = 5_000;

#[test]
#[ignore = "a timed run"]
fn one_counter_text() {
    let font = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../../tests/e2e/parity5/fonts/BakeParitySans-Regular.ttf");
    let words: Vec<String> = (0..TEXTS * 10).map(|i| format!("{},{:03}", i / 1000 + 1, i % 1000)).collect();
    let us = |start: Instant| start.elapsed().as_nanos() as f64 / 1e3;
    for family in ["Bake Parity Sans", "Segoe UI"] {
        let style = TextStyle { font_family: Arc::new(vec![family.into()]), ..Default::default() };
        let block = BlockStyle { text: style.clone(), ..Default::default() };
        let measure = |cache: &TextCache, text: &str| {
            cache.get(vec![TextRun::new(text, style.clone())], block.clone()).measure(None).0
        };
        for _ in 0..3 {
            let backend = Arc::new(DirectWriteBackend::with_font_files(&[&font]).unwrap());
            assert_eq!(backend.resolved_family(&style), family);
            let cache = TextCache::new(backend.clone());
            let start = Instant::now();
            let line = backend.device_font_metrics(&style).normal_line_height;
            let first_line = us(start);
            let start = Instant::now();
            let width = measure(&cache, "0,000");
            println!("{family}: first line height {first_line:.0} us, first text {:.0} us", us(start));
            assert!(line > 0.0 && width > 0.0);
        }
        let backend = Arc::new(DirectWriteBackend::with_font_files(&[&font]).unwrap());
        let cache = TextCache::new(backend.clone());
        measure(&cache, "0,000");
        let mut sum = 0.0;
        for (round, words) in words.chunks(TEXTS).enumerate() {
            let known = round % 2 == 0;
            let start = Instant::now();
            for text in words {
                if !known {
                    sum += backend.device_font_metrics(&style).normal_line_height;
                }
                sum += measure(&cache, text);
            }
            let which = if known { "line height known" } else { "line height asked" };
            println!("{family}: {:.2} us per text, {which}", us(start) / TEXTS as f64);
        }
        assert!(sum > 0.0);
        assert_eq!(cache.stats().hits, 0, "each text is new");
    }
}
