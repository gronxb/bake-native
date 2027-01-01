//! The search for the end of a line (`bake-text`, `line_search.rs`) asks no questions about lines that are far too wide. It
//! takes a line to be at least half as wide as its advances (`advance_share`: in joined emoji only the first part counts, and
//! a letter that changes with its neighbours counts half), and all that is negative in them. This holds DirectWrite to it.
#![cfg(windows)]

use std::sync::Arc;

use bake_text::{ShapeRun, TextBackend, TextStyle, advance_share, cluster_boundary};
use bake_text_windows::DirectWriteBackend;

/// The search allows 4 px more.
const MARGIN: f64 = 4.0;

const TEXTS: [(&str, &str); 9] = [
    ("kerning pairs", "AVAVAVTo Ty. WAVE, LTLT Yo \"AV\" P.A.T.A.V.A."),
    ("ligatures", "office affluent fjord first ffi fi fl ffl waffle"),
    ("Arabic", "السلام عليكم ورحمة الله لا إله محمد الكتاب"),
    ("Arabic with marks", "بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ"),
    ("Hebrew and digits", "שלום עולם 12,345 שלום"),
    ("emoji sequences", "👩‍🚀👨‍👩‍👧‍👦🇰🇷🇯🇵👍🏽❤️🏳️‍🌈1️⃣ab👩‍🚀"),
    ("Hindi and Thai", "क्षत्रिय हिन्दी स्त्री สวัสดีครับ กำลัง"),
    ("Korean", "안녕하세요, 세계 여러분! 「한글」"),
    ("soft hyphens", "extra\u{AD}ordi\u{AD}nary hyphen\u{AD}ation"),
];

#[test]
fn a_line_is_clearly_wider_than_half_of_the_advances_that_count() {
    let backend = DirectWriteBackend::new().unwrap();
    let mut smallest = (f64::INFINITY, String::new());
    for family in ["Segoe UI", "Times New Roman", "Calibri"] {
        for letter_spacing in [0.0, -0.5, -3.0] {
            for (name, text) in TEXTS {
                let style = TextStyle { font_family: Arc::new(vec![family.into()]), letter_spacing, ..Default::default() };
                let text: Vec<u16> = text.encode_utf16().collect();
                let shape = |from: usize, to: usize| backend.shape(&text[from..to], &[ShapeRun { range: 0..to - from, style: &style }]);
                let whole = shape(0, text.len());
                let counted: Vec<f64> =
                    whole.advances.iter().enumerate().map(|(i, &a)| if a > 0.0 { a * advance_share(&text, i) } else { a }).collect();
                let ends: Vec<usize> =
                    (0..=text.len()).filter(|&i| i == 0 || i == text.len() || cluster_boundary(&text, &whole.advances, i)).collect();
                for (at, &start) in ends.iter().enumerate() {
                    for &end in &ends[at + 1..] {
                        let counted = &counted[start..end];
                        let least: f64 = counted.iter().map(|&a| if a > 0.0 { a / 2.0 } else { a }).sum();
                        let sum: f64 = counted.iter().sum();
                        // A line that is cut in a word is shaped again. `LineWidthMode::TextLayout` asks for the other one.
                        let cut: f64 = shape(start, end).advances.iter().sum();
                        let line = backend.text_layout_width(&whole.paragraph, start, end).unwrap().typographic;
                        for (kind, width) in [("shaped again", cut), ("text layout", line)] {
                            let what = || format!("{name}, {family}, letter-spacing {letter_spacing}, {start}..{end}, {kind}: {width} of {sum}");
                            assert!(width > least - MARGIN, "{}", what());
                            // In a few letters one of them counts too much. The search looks at lines wider than the box only.
                            if sum >= 40.0 && width / sum < smallest.0 {
                                smallest = (width / sum, what());
                            }
                        }
                    }
                }
            }
        }
    }
    println!("The narrowest line, as a part of the advances that count: {:.3} ({})", smallest.0, smallest.1);
    assert!(smallest.0 > 0.6, "{:.3} ({})", smallest.0, smallest.1);
}
