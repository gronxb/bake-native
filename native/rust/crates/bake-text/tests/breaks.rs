//! Where a line may break beside brackets, quotes, currency signs and other marks: what Chromium does with each text in a box
//! without width, for each `word-break`. `corpus/breaks.mjs` measured `corpus/breaks.json` and explains it.
use bake_text::inline::{InlineItem, InlineParagraph};
use bake_text::*;
use serde::Deserialize;
use std::collections::HashMap;
use std::sync::Arc;

#[derive(Deserialize)]
struct Table {
    letters: Vec<String>,
    marks: Vec<String>,
    groups: Vec<Vec<String>>,
    texts: Vec<String>,
    breaks: HashMap<String, Places>,
}

#[derive(Deserialize)]
struct Places {
    single: Vec<String>,
    pairs: Vec<String>,
    groups: Vec<String>,
    texts: Vec<Vec<usize>>,
}

const MODES: [(&str, WordBreak); 3] =
    [("normal", WordBreak::Normal), ("keep-all", WordBreak::KeepAll), ("break-all", WordBreak::BreakAll)];

/// The texts that `break-all` breaks elsewhere, because no rule for pairs of classes says them: Chromium asks a table of its
/// own for two ASCII signs, takes a Thai vowel sign that stands after another script for a letter, and keeps "-é" whole.
const KNOWN: [&str; 28] = [
    "가)$가", "가]$가", "가}$가", "가!%가", "가!$가", "가/(가", "가/[가", "가/{가", "가/$가", "가%%가", "가%$가", "가$%가",
    "a\u{E31}가", "a\u{E31}a", "a\u{E31}(", "a\u{E31}.", "1\u{E31}가", "1\u{E31}a", "1\u{E31}(", "1\u{E31}.",
    "(\u{E31}a", "(\u{E31}(", ")\u{E31}가", ")\u{E31}a", ")\u{E31}(", ")\u{E31}.", "-\u{E31}a", "a-é",
];

/// Every text of the table with the UTF-16 offsets where its lines start.
fn cases(mode: &str) -> Vec<(String, Vec<usize>)> {
    let table: Table = serde_json::from_str(include_str!("../corpus/breaks.json")).unwrap();
    let starts = |text: &str, bits: char| -> Vec<usize> {
        let bits = bits.to_digit(8).unwrap();
        let mut at = 0;
        let offsets = text.chars().map(|c| {
            at += c.len_utf16();
            at
        });
        offsets.enumerate().filter(|(i, _)| bits & (1 << i) != 0).map(|(_, offset)| offset).collect()
    };
    let places = &table.breaks[mode];
    let mut cases: Vec<_> = table.texts.iter().cloned().zip(places.texts.iter().cloned()).collect();
    assert_eq!(table.texts.len(), places.texts.len(), "SETUP: the texts");
    for (mark, (single, pairs)) in table.marks.iter().zip(places.single.iter().zip(&places.pairs)) {
        let mut digits = single.chars();
        for left in &table.letters {
            for right in &table.letters {
                let text = format!("{left}{mark}{right}");
                cases.push((text.clone(), starts(&text, digits.next().unwrap())));
            }
        }
        for (second, bits) in table.marks.iter().zip(pairs.chars()) {
            let text = format!("가{mark}{second}가");
            cases.push((text.clone(), starts(&text, bits)));
        }
    }
    for (lists, digits) in table.groups.iter().zip(&places.groups) {
        let mut texts = vec![String::new()];
        for list in lists {
            texts = texts.iter().flat_map(|text| list.chars().map(move |c| format!("{text}{c}"))).collect();
        }
        assert_eq!(texts.len(), digits.len(), "SETUP: a group");
        cases.extend(texts.into_iter().zip(digits.chars()).map(|(text, bits)| (text.clone(), starts(&text, bits))));
    }
    cases
}

fn check(found: impl Fn(&str, WordBreak) -> Vec<usize>) {
    let mut failed = String::new();
    for (mode, word_break) in MODES {
        let cases = cases(mode);
        assert!(cases.len() > 13_000, "SETUP: {} texts", cases.len());
        let mut known = 0;
        let wrong: Vec<String> = cases
            .iter()
            .filter_map(|(text, want)| {
                let found = found(text, word_break);
                let is_known = mode == "break-all" && KNOWN.contains(&text.as_str());
                known += usize::from(is_known);
                // A known text that breaks as in Chromium leaves the list.
                ((found != *want) != is_known).then(|| format!("{text:?} breaks at {found:?}, in Chromium at {want:?}"))
            })
            .collect();
        assert_eq!(known, if mode == "break-all" { KNOWN.len() } else { 0 }, "SETUP: {mode}: the known texts");
        println!("{mode}: {} of {} texts are not as expected", wrong.len(), cases.len());
        if !wrong.is_empty() {
            failed += &format!("{mode}: {} of {}:\n{}\n", wrong.len(), cases.len(), wrong[..wrong.len().min(60)].join("\n"));
        }
    }
    assert!(failed.is_empty(), "{failed}");
}

fn style() -> TextStyle {
    TextStyle { font_size: 10.0, ..Default::default() }
}

#[test]
fn a_plain_text_breaks_where_chromium_breaks_it() {
    check(|text, word_break| {
        let block = BlockStyle { text: style(), word_break, ..Default::default() };
        TextLayout::new(Arc::new(FixedBackend), vec![TextRun::new(text, style())], block).break_opportunities().to_vec()
    });
}

/// The same table for a paragraph with inline boxes.
#[test]
fn a_paragraph_breaks_where_chromium_breaks_it() {
    check(|text, word_break| {
        let item = InlineItem::Text { text: text.into(), style: style(), parent: None, nowrap: false };
        let block = BlockStyle { text: style(), word_break, ..Default::default() };
        let paragraph = InlineParagraph::new(Arc::new(FixedBackend), vec![item], vec![], block);
        paragraph.layout(Some(0.0), &[]).lines.iter().skip(1).map(|line| line.start).collect()
    });
}
