//! The time of the line break rule for 10,000 characters: the rule of `main` (a copy) beside this one, in one run.
//! cargo test --release -p bake-text --test breaks_time -- --nocapture
use bake_text::{FixedBackend, TextBackend};
use std::hint::black_box;
use std::time::Instant;

fn is_wide(c: u32) -> bool {
    matches!(c,
        0x1100..=0x115F | 0x2E80..=0x303E | 0x3041..=0x33FF | 0x3400..=0x4DBF | 0x4E00..=0x9FFF |
        0xA000..=0xA4CF | 0xAC00..=0xD7A3 | 0xF900..=0xFAFF | 0xFE30..=0xFE4F | 0xFF00..=0xFF60 |
        0xFFE0..=0xFFE6 | 0x1F000..=0x1FAFF | 0x20000..=0x3FFFD)
}

fn is_zero_width(c: u32) -> bool {
    matches!(c, 0x0300..=0x036F | 0x200B..=0x200D | 0xFE00..=0xFE0F | 0x1F3FB..=0x1F3FF | 0xE0100..=0xE01EF)
}

fn is_closing(c: u32) -> bool {
    matches!(c,
        0x3001 | 0x3002 | 0xFF0C | 0xFF0E | 0xFF09 | 0x300D | 0x300F | 0x3011 | 0x3009 | 0x300B |
        0xFF01 | 0xFF1F | 0xFF1A | 0xFF1B | 0x29 | 0x2C | 0x2E | 0x21 | 0x3F | 0x3A | 0x3B)
}

fn scalars(text: &[u16]) -> Vec<(usize, u32)> {
    let mut out = Vec::with_capacity(text.len());
    let mut i = 0;
    for r in char::decode_utf16(text.iter().copied()) {
        let c = r.map_or(0xFFFD, |c| c as u32);
        out.push((i, c));
        i += if c > 0xFFFF { 2 } else { 1 };
    }
    out
}

fn old_line_breaks(text: &[u16]) -> Vec<usize> {
    let cs = scalars(text);
    let mut out = Vec::new();
    for k in 1..cs.len() {
        let (at, c) = cs[k];
        let (_, p) = cs[k - 1];
        let after_hyphen = (p == 0x2D || p == 0x2010)
            && k >= 2
            && char::from_u32(cs[k - 2].1).is_some_and(|c| c.is_alphanumeric())
            && char::from_u32(c).is_some_and(|c| c.is_alphanumeric());
        let wide = (is_wide(p) || is_wide(c))
            && !is_closing(c)
            && !is_zero_width(c)
            && c != 0x20
            && p != 0x20
            && c != 0x2D
            && c != 0x2010;
        if after_hyphen || wide {
            out.push(at);
        }
    }
    out
}

fn text(words: &str) -> Vec<u16> {
    words.chars().cycle().take(10_000).collect::<String>().encode_utf16().collect()
}

/// The median of 401 runs, in microseconds.
fn time(text: &[u16], rule: impl Fn(&[u16]) -> Vec<usize>) -> f64 {
    let mut runs: Vec<f64> = (0..401)
        .map(|_| {
            let start = Instant::now();
            black_box(rule(black_box(text)));
            start.elapsed().as_secs_f64() * 1e6
        })
        .collect();
    runs.sort_by(f64::total_cmp);
    runs[200]
}

#[test]
fn time_of_ten_thousand_characters() {
    for (name, words) in [
        ("Korean", "오늘 서울 날씨는 맑고 바람이 조금 불며 가격(부가세 포함)은 변하지 않습니다. "),
        ("Korean in parts", "\u{1112}\u{1161}\u{11AB}\u{1100}\u{1173}\u{11AF} \u{1111}\u{1161}\u{110B}\u{1175}\u{11AF} "),
        ("Latin", "The weather in the city is clear today, and the price (tax included) does not change. "),
    ] {
        let text = text(words);
        // Each rule twice, in turn: the two values of one rule show the noise.
        let times = [0, 1].map(|_| (time(&text, old_line_breaks), time(&text, |text| FixedBackend.line_breaks(text))));
        for (old, new) in times {
            println!("{name}: main {old:.1} us, new {new:.1} us, {:.2}x", new / old);
        }
    }
}
