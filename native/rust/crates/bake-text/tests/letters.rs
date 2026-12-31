//! Where one letter ends (`cluster_boundary`), against the file of Unicode 17.0.0. Chromium 159.0.8154.6 has the same
//! 2,619 marks: `Intl.Segmenter` was asked for "a" and each code point.

use bake_text::{BlockStyle, FixedBackend, TextLayout, TextRun, WordBreak, cluster_boundary};
use std::sync::Arc;

const FACTS: &str = include_str!("../unicode/GraphemeBreakProperty-17.0.0.txt");

#[test]
fn break_all_pairs_indicators_from_each_run_start() {
    let style = BlockStyle { word_break: WordBreak::BreakAll, ..Default::default() };
    for (text, expected) in [
        ("🇰🇷🇯🇵🇦", &[4, 8][..]),
        ("🇦🇧🇨x🇩🇪🇫🇬", &[4, 6, 7, 11]),
        ("🇦🇧🇨🇩🇪🇫", &[4, 8]),
    ] {
        let runs = vec![TextRun::new(text, Default::default())];
        let layout = TextLayout::new(Arc::new(FixedBackend), runs, style.clone());
        assert_eq!(layout.break_opportunities(), expected, "{text}");
    }
}

fn utf16(text: &str) -> Vec<u16> {
    text.encode_utf16().collect()
}

/// The parts of `text` between the boundaries.
fn letters(text: &str) -> Vec<&str> {
    let units = utf16(text);
    let (mut out, mut start, mut at) = (Vec::new(), 0, 0);
    for (byte, c) in text.char_indices() {
        if cluster_boundary(&units, &[], at) {
            out.push(&text[start..byte]);
            start = byte;
        }
        at += c.len_utf16();
    }
    out.push(&text[start..]);
    out
}

#[test]
fn a_letter_keeps_its_vowel_signs_and_marks() {
    for (name, text, expected) in [
        ("Tamil", "கிகி", vec!["கி", "கி"]),
        ("Thai with sara am", "กำกำ", vec!["กำ", "กำ"]),
        ("Thai with sara i", "กิกิ", vec!["กิ", "กิ"]),
        ("Telugu", "కికి", vec!["కి", "కి"]),
        ("Kannada", "ಕಿಕಿ", vec!["ಕಿ", "ಕಿ"]),
        ("Brahmi, beyond U+FFFF", "\u{11013}\u{1103A}\u{11013}\u{1103A}", vec!["\u{11013}\u{1103A}", "\u{11013}\u{1103A}"]),
        ("Hangul in parts", "\u{1112}\u{1161}\u{11AB}\u{1100}\u{1173}\u{11AF}", vec!["\u{1112}\u{1161}\u{11AB}", "\u{1100}\u{1173}\u{11AF}"]),
    ] {
        assert_eq!(letters(text), expected, "{name}");
    }
}

/// They have a place among the marks of their script, but are letters.
#[test]
fn an_avagraha_and_a_khanda_ta_are_letters() {
    for text in ["\u{0915}\u{093D}", "\u{0995}\u{09BD}", "\u{0995}\u{09CE}"] {
        assert_eq!(letters(text).len(), 2, "{text}");
    }
}

#[test]
fn every_code_point_is_a_mark_or_not_as_unicode_says() {
    let mut mark = vec![false; 0x11_0000];
    for line in FACTS.lines() {
        let Some((codes, rest)) = line.split_once(';') else { continue };
        if !matches!(rest.split_whitespace().next(), Some("Extend" | "SpacingMark" | "ZWJ")) {
            continue;
        }
        let (first, last) = codes.trim().split_once("..").unwrap_or((codes.trim(), codes.trim()));
        let code = |hex| usize::from_str_radix(hex, 16).expect("a code point");
        mark[code(first)..=code(last)].fill(true);
    }
    assert_eq!(mark.iter().filter(|&&mark| mark).count(), 2619, "SETUP: the marks in the file");
    // They belong to the Hangul letter before them. Here they do after any letter.
    mark[0x1160..=0x11FF].fill(true);
    mark[0xD7B0..=0xD7FF].fill(true);

    let wrong: Vec<String> = ('\u{80}'..=char::MAX)
        .filter(|&c| cluster_boundary(&utf16(&format!("a{c}")), &[], 1) == mark[c as usize])
        .map(|c| format!("{:04X}", c as u32))
        .collect();
    assert!(wrong.is_empty(), "{} code points: {}", wrong.len(), wrong.join(" "));
}

/// Chromium 159.0.8154.6, in a box of 1 px: the UTF-16 offsets where its lines start. A mark has no say: the letter that it
/// stands on decides.
#[test]
fn word_break_looks_at_the_letter_under_the_marks() {
    let breaks = |text: &str, word_break| {
        let runs = vec![TextRun::new(text, Default::default())];
        TextLayout::new(Arc::new(FixedBackend), runs, BlockStyle { word_break, ..Default::default() }).break_opportunities().to_vec()
    };
    let rows: [(&str, &[usize], &[usize]); 18] = [
        ("கிX", &[2], &[]),
        ("கிகி", &[2], &[]),
        ("కిక", &[2], &[]),
        ("e\u{301}e\u{301}", &[2], &[]),
        ("e\u{301}X", &[2], &[]),
        ("e\u{301}-a", &[2, 3], &[3]),
        ("1\u{301}a", &[2], &[]),
        ("a\u{200C}a", &[2], &[]),
        ("か\u{3099}か", &[2], &[]),
        ("漢\u{301}漢", &[2], &[]),
        ("\u{FF76}\u{FF9E}가", &[2], &[]),
        ("கி가", &[2], &[]),
        // Two Hangul syllables, written in their parts.
        ("\u{1112}\u{1161}\u{11AB}\u{1100}\u{1173}", &[3], &[]),
        ("x.\u{301}漢", &[3], &[3]),
        // These hold on to the letter behind them, also with a mark.
        ("(\u{301}a", &[], &[]),
        ("\u{A0}\u{301}a", &[], &[]),
        ("“\u{301}a", &[], &[]),
        ("a\u{2060}\u{301}a", &[], &[]),
    ];
    let mut wrong = Vec::new();
    for (text, break_all, keep_all) in rows {
        for (word_break, expected) in [(WordBreak::BreakAll, break_all), (WordBreak::KeepAll, keep_all)] {
            let found = breaks(text, word_break);
            if found != expected {
                wrong.push(format!("{text:?} {word_break:?}: {found:?}, Chromium {expected:?}"));
            }
        }
    }
    assert!(wrong.is_empty(), "{} are wrong:\n{}", wrong.len(), wrong.join("\n"));
}
