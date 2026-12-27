//! Windows: the core asks for many words at once, one on each line (`widest_word.rs` in bake-core). The answer may not be
//! narrower than one of the words alone, or a word that is too wide would count as one that fits.
//! A file of its own, without a `BakeDesktopHost`: every test of a process shares the installed engine.
#![cfg(windows)]

use bake_host_gpui::text_measure::{install, measure};

/// Arabic, Hebrew, Thai, Hindi, emoji, marks and mixed ones. Each has a character whose width the core does not know.
const WORDS: [&str; 26] = [
    "سلام", "مُحَمَّد", "لا", "الله", "ﷺ", "﷽", "كـتـاب", "مستشفيات", "שָׁלוֹם", "ישראל", "צ", "สวัสดีครับ", "ที่", "น้ำ", "क्षत्रिय", "हिन्दी",
    "र्", "سلام😀", "👨‍👩‍👧שלום", "ب\u{301}", "e\u{301}ก", "abcب", "AVAVAVש", "10\u{A0}km", "(سلام)", "١٢٣٤",
];

/// What the core adds to a joined answer: one step of its rounding.
fn narrower(joined: &str, family: Option<&str>, size: f32, weight: u16) -> Option<String> {
    let step = bake_text::layout_unit(bake_text::TextSystem::device_scale()) as f32;
    let width = |text: &str, lines| measure(text, family, size, weight, lines, f32::INFINITY).unwrap().0;
    let alone = joined.split('\n').map(|word| width(word, 1)).fold(0., f32::max);
    let together = width(joined, 0);
    (together + step < alone).then(|| format!("{joined:?} {family:?} {size}px {weight}: {together}, alone {alone}"))
}

#[test]
fn words_asked_together_are_as_wide_as_alone() {
    install(None);
    let mut wrong = Vec::new();
    for family in [None, Some("Segoe UI"), Some("Arial"), Some("No Such Family")] {
        for (size, weight) in [(15., 400), (13.3, 400), (22., 700)] {
            wrong.extend(narrower(&WORDS.join("\n"), family, size, weight));
            // Each word after and before each other one: a neighbour may not change it.
            for (first, second) in WORDS.iter().flat_map(|first| WORDS.iter().map(move |second| (first, second))) {
                wrong.extend(narrower(&format!("{first}\n{second}"), family, size, weight));
            }
        }
    }
    assert!(wrong.is_empty(), "{} are narrower:\n{}", wrong.len(), wrong.join("\n"));
    // The check sees a word that is missing from the joined text.
    let width = |text| measure(text, None, 15., 400, 0, f32::INFINITY).unwrap().0;
    assert!(width("لا\nצ") + 1. < width("مستشفيات"));
}
