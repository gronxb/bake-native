//! Where the two rules of the core break a text, beside Chromium: `min_content_tokens` (min-content, and whether a word is
//! wider than its box) and the line breaker of `bake_text`. It prints every text and names the rule that is different.
//! `break_rules_chromium.mjs` measured `break_rules_chromium.tsv`.
use super::text::min_content_tokens;
use bake_text::inline::{InlineItem, InlineParagraph};
use bake_text::{BlockStyle, FixedBackend, TextStyle, WordBreak};
use std::sync::Arc;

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
fn the_two_rules_beside_chromium() {
    let rows: Vec<Vec<&str>> = include_str!("break_rules_chromium.tsv")
        .lines()
        .filter(|line| !line.starts_with('#'))
        .map(|line| line.split('\t').collect())
        .collect();
    assert_eq!(rows.len(), 3 * 75, "SETUP: the texts");
    // How many texts of each mode differ: min-content, line breaker.
    let mut found = [(0, 0); 3];
    for row in &rows {
        let [mode, text, chromium] = row[..] else { panic!("SETUP: a line of the table") };
        let (at, word_break) = match mode {
            "normal" => (0, WordBreak::Normal),
            "keep-all" => (1, WordBreak::KeepAll),
            "break-all" => (2, WordBreak::BreakAll),
            _ => panic!("SETUP: {mode}"),
        };
        let min_content = joined(min_content_tokens(text, at == 2, at == 1));
        let breaker = lines(text, word_break);
        found[at].0 += usize::from(min_content != chromium);
        found[at].1 += usize::from(breaker != chromium);
        let differ = match (min_content != chromium, breaker != chromium) {
            (false, false) => "same",
            (true, false) => "MIN-CONTENT",
            (false, true) => "BREAKER",
            (true, true) => "BOTH",
        };
        println!("{differ}\t{mode}\t{text}\tChromium: {chromium}\tmin-content: {min_content}\tline breaker: {breaker}");
    }
    println!("different of 75, (min-content, line breaker): normal {:?}, keep-all {:?}, break-all {:?}", found[0], found[1], found[2]);
    // The one text of the line breaker is Thai, which needs a dictionary. For `break-all` only the printed lines count.
    assert_eq!(found[..2], [(28, 1), (21, 1)], "normal and keep-all");
}
