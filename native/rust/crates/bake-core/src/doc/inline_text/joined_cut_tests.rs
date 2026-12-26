//! `overflow-wrap` on a word of joined letters with a color inside, wider than its line. The core measures it as one text
//! and cuts it between two letters. `JoinedWordCutTest.kt` and `JoinedWordCutTests.swift` ask where the hosts cut it.
//! The lines are those of Chromium 159.0.8154.6 (`docs/design/cut-words/joined.cjs`), the same with and without the color.
use super::tests::decoded_paint;
use super::*;
use bake_host::{MockHostConfig, NativeHostConfig};

/// "محمحجحمسحمبحمح" in three parts. The second one has another color.
const PARTS: [&str; 3] =
    ["\u{645}\u{62D}\u{645}\u{62D}", "\u{62C}\u{62D}\u{645}\u{633}\u{62D}", "\u{645}\u{628}\u{62D}\u{645}\u{62D}"];
/// The width of each letter in the whole word, in Bake Parity Arabic at 40px.
const LETTERS: [f32; 14] = [
    21.005, 25.484, 23.125, 25.484, 25.484, 25.484, 23.125, 34.005, 25.484, 23.125, 13.724, 25.484, 23.125, 25.964,
];

/// A part of the word that does not start it has other widths, so parts that are measured apart are cut elsewhere.
unsafe fn joined(
    _ctx: *mut std::ffi::c_void, _families: &[String], text: &str, size: f32, _weight: u16, _italic: bool,
    _word_break: u8, _letter_spacing: f32, _white_space: u8, _font_variant_numeric: u8,
) -> Option<(f32, f32)> {
    let letters = text.chars().count();
    let whole = PARTS.concat().starts_with(text);
    Some((if whole { LETTERS[..letters].iter().sum() } else { letters as f32 * 40. }, size * 1.25))
}

#[test]
fn a_joined_word_with_a_color_is_cut_as_in_chromium() {
    const CASES: &[(&str, u32, &[usize])] = &[
        ("anywhere", 100, &[4, 3, 4, 3]),
        ("break-word", 100, &[4, 3, 4, 3]),
        ("anywhere", 120, &[4, 4, 5, 1]),
        ("break-word", 120, &[4, 4, 5, 1]),
        ("normal", 100, &[14]),
    ];
    for &(wrap, width, want) in CASES {
        unsafe {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            doc.styled_measure = Some(joined);
            doc.load_stylesheet(&format!(
                ".p {{ width: {width}px; font-size: 40px; line-height: 60px; overflow-wrap: {wrap} }} .color {{ color: #cc0000 }}"
            ));
            let p = doc.create_node(Tag::Text);
            doc.set_class_list(p, "p");
            doc.insert_node(doc.root, p, std::ptr::null_mut());
            for (i, text) in PARTS.iter().enumerate() {
                let part = doc.create_node(Tag::Text);
                doc.set_class_list(part, if i == 1 { "color" } else { "" });
                doc.set_text(part, text);
                doc.insert_node(p, part, std::ptr::null_mut());
            }
            doc.commit(300., 600.);
            assert!((*p).inline_items == 0 || decoded_paint(&doc, p).inline_texts.is_empty(), "SETUP: the host has no pieces");
            let lines = &(*p).paragraph.as_ref().unwrap().layout.lines;
            let letters: Vec<usize> = lines.iter().map(|line| line.end - line.start).collect();
            assert_eq!(letters, want, "{wrap}, {width}px");
            let height = doc.host.views[&MockHostConfig::view_from_raw((*p).view)].frame.unwrap().h;
            assert_eq!(height, want.len() as f32 * 60., "{wrap}, {width}px: the box");
        }
    }
}
