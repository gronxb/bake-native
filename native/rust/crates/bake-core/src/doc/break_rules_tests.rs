//! Where the core breaks a text, beside Chromium: the pieces that count for min-content and for a word that is wider than its
//! box, and the lines of `bake_text`. `break_rules_chromium.mjs` measured `break_rules_chromium.tsv`.
use super::text::min_content_tokens;
use bake_text::inline::{InlineItem, InlineParagraph};
use bake_text::{BlockStyle, FixedBackend, TextStyle, WordBreak};
use std::sync::Arc;

/// A Thai text breaks between its words, which needs a dictionary. The core has none.
const NEEDS_A_DICTIONARY: &str = "สวัสดีครับ";

fn joined<'a>(pieces: impl IntoIterator<Item = &'a str>) -> String {
    let clean = pieces.into_iter().map(|piece| piece.replace([' ', '\u{200B}'], ""));
    clean.filter(|piece| !piece.is_empty()).collect::<Vec<_>>().join(" | ")
}

fn lines(text: &str, word_break: WordBreak) -> String {
    let style = TextStyle { font_size: 10., ..Default::default() };
    let item = InlineItem::Text { text: text.into(), style: style.clone(), parent: None, nowrap: false };
    let block = BlockStyle { text: style, word_break, ..Default::default() };
    let laid_out = InlineParagraph::new(Arc::new(FixedBackend), vec![item], vec![], block).layout(Some(0.), &[]);
    let units: Vec<u16> = text.encode_utf16().collect();
    let starts: Vec<usize> = laid_out.lines.iter().map(|line| line.start).chain([units.len()]).collect();
    let pieces: Vec<String> = starts.windows(2).map(|at| String::from_utf16(&units[at[0]..at[1]]).unwrap()).collect();
    joined(pieces.iter().map(String::as_str))
}

#[test]
fn a_text_has_the_pieces_of_chromium() {
    let rows: Vec<Vec<&str>> = include_str!("break_rules_chromium.tsv")
        .lines()
        .filter(|line| !line.starts_with('#'))
        .map(|line| line.split('\t').collect())
        .collect();
    assert_eq!(rows.len(), 3 * 75, "SETUP: the texts");
    let mut wrong = Vec::new();
    for row in &rows {
        let [mode, text, chromium] = row[..] else { panic!("SETUP: a line of the table") };
        let word_break = match mode {
            "normal" => WordBreak::Normal,
            "keep-all" => WordBreak::KeepAll,
            "break-all" => WordBreak::BreakAll,
            _ => panic!("SETUP: {mode}"),
        };
        let pieces = joined(min_content_tokens(text, mode == "break-all", mode == "keep-all"));
        let lines = lines(text, word_break);
        let known = text == NEEDS_A_DICTIONARY && mode != "break-all";
        for (what, found) in [("pieces", pieces), ("lines", lines)] {
            if (found != chromium) != known {
                wrong.push(format!("{mode} {what} of {text:?}: {found}, in Chromium {chromium}"));
            }
        }
    }
    assert!(wrong.is_empty(), "{} of {}:\n{}", wrong.len(), 2 * rows.len(), wrong.join("\n"));
}
