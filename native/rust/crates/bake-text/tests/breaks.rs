//! Where a line may break beside brackets, quotes, currency signs and other marks: what Chromium does with each text in a box
//! without width. `corpus/breaks.mjs` measured `corpus/breaks.json` and explains it.
use bake_text::inline::{InlineItem, InlineParagraph};
use bake_text::*;
use serde::Deserialize;
use std::sync::Arc;

#[derive(Deserialize)]
struct Table {
    letters: Vec<String>,
    marks: Vec<String>,
    single: Vec<String>,
    pairs: Vec<String>,
    groups: Vec<(Vec<String>, String)>,
    texts: Vec<(String, Vec<usize>)>,
}

/// Every text of the table with the UTF-16 offsets where its lines start.
fn cases() -> Vec<(String, Vec<usize>)> {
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
    let mut cases = table.texts;
    for (mark, (single, pairs)) in table.marks.iter().zip(table.single.iter().zip(&table.pairs)) {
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
    for (lists, digits) in &table.groups {
        let mut texts = vec![String::new()];
        for list in lists {
            texts = texts.iter().flat_map(|text| list.chars().map(move |c| format!("{text}{c}"))).collect();
        }
        assert_eq!(texts.len(), digits.len(), "SETUP: a group");
        cases.extend(texts.into_iter().zip(digits.chars()).map(|(text, bits)| (text.clone(), starts(&text, bits))));
    }
    cases
}

fn check(found: impl Fn(&str) -> Vec<usize>) {
    let cases = cases();
    assert!(cases.len() > 9000, "SETUP: {} texts", cases.len());
    let wrong: Vec<String> = cases
        .iter()
        .filter_map(|(text, want)| {
            let found = found(text);
            (found != *want).then(|| format!("{text:?} breaks at {found:?}, not at {want:?}"))
        })
        .collect();
    let first: Vec<_> = wrong.iter().take(60).cloned().collect();
    assert!(wrong.is_empty(), "{} of {} texts do not break as in Chromium:\n{}", wrong.len(), cases.len(), first.join("\n"));
}

fn style() -> TextStyle {
    TextStyle { font_size: 10.0, ..Default::default() }
}

#[test]
fn a_plain_text_breaks_where_chromium_breaks_it() {
    check(|text| {
        let block = BlockStyle { text: style(), ..Default::default() };
        TextLayout::new(Arc::new(FixedBackend), vec![TextRun::new(text, style())], block).break_opportunities().to_vec()
    });
}

/// The same table for a paragraph with inline boxes.
#[test]
fn a_paragraph_breaks_where_chromium_breaks_it() {
    check(|text| {
        let item = InlineItem::Text { text: text.into(), style: style(), parent: None, nowrap: false };
        let block = BlockStyle { text: style(), ..Default::default() };
        let paragraph = InlineParagraph::new(Arc::new(FixedBackend), vec![item], vec![], block);
        paragraph.layout(Some(0.0), &[]).lines.iter().skip(1).map(|line| line.start).collect()
    });
}
