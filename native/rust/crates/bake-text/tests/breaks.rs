//! Where a line may break beside brackets, quotes, currency signs and other marks: what Chromium does with each text in a box
//! without width. `corpus/breaks.mjs` measured `corpus/breaks.json` and explains it.
use bake_text::inline::*;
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

/// The box of an inline block or an image in the text of a paragraph.
const BOX: char = '\u{FFFC}';

/// Where Chromium 159.0.8154.6 starts a line beside an `inline-block`, an `inline-flex` and an `<img>`, which all gave the same.
const BESIDE_A_BOX: &[(&str, &str, &[usize])] = &[
    ("letters", "a\u{FFFC}a", &[1, 2]),
    ("Hangul", "가\u{FFFC}가", &[1, 2]),
    ("digits", "1\u{FFFC}1", &[1, 2]),
    ("an open bracket before", "a(\u{FFFC}", &[2]),
    ("a close bracket after", "\u{FFFC})a", &[1]),
    ("brackets around", "가(\u{FFFC})가", &[1, 2, 3, 4]),
    ("a full stop after", "a\u{FFFC}.", &[1, 2]),
    ("a full stop before", "a.\u{FFFC}", &[2]),
    ("a no-break space before", "a\u{A0}\u{FFFC}", &[2]),
    ("a no-break space after", "\u{FFFC}\u{A0}a", &[1]),
    ("no-break spaces around", "a\u{A0}\u{FFFC}\u{A0}a", &[2, 3]),
    ("a word joiner after", "\u{FFFC}\u{2060}a", &[1]),
    ("a hyphen before", "a-\u{FFFC}", &[2]),
    ("two boxes", "\u{FFFC}\u{FFFC}", &[1]),
    ("three boxes", "\u{FFFC}\u{FFFC}\u{FFFC}", &[1, 2]),
    ("two boxes in a word", "a\u{FFFC}\u{FFFC}b", &[1, 2, 3]),
    ("a long word", "abcdefgh\u{FFFC}ijklmnopq", &[8, 9]),
];

fn found(text: &str) -> Vec<usize> {
    let block = BlockStyle { text: style(), ..Default::default() };
    TextLayout::new(Arc::new(FixedBackend), vec![TextRun::new(text, style())], block).break_opportunities().to_vec()
}

#[test]
fn a_line_breaks_beside_a_box_as_in_chromium() {
    let wrong: Vec<_> = BESIDE_A_BOX.iter().map(|&(what, text, want)| (what, found(text), want)).filter(|(_, found, want)| found != want).collect();
    assert!(wrong.is_empty(), "{wrong:?}");
}

/// Chromium breaks on both sides of a box for each letter and mark of the table.
#[test]
fn no_character_holds_a_box() {
    let table: Table = serde_json::from_str(include_str!("../corpus/breaks.json")).unwrap();
    let mut wrong = Vec::new();
    for c in table.letters.iter().chain(&table.marks) {
        for letter in ["", "a", "가"] {
            let text = format!("{letter}{c}{BOX}{c}{letter}");
            let at = text.encode_utf16().position(|unit| unit == BOX as u16).unwrap();
            let found = found(&text);
            if !found.contains(&at) || !found.contains(&(at + 1)) {
                wrong.push((text, found));
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong:?}");
}

/// What Chromium 159 does with `white-space` in `<O><L>aa</L><S>[box]</S><R>cc</R></O>`, each of them `normal` (w), `nowrap`
/// (n) or without a span (-). O is w, then n. The others go through "-wn", R fastest: a row for each O and L. The `white-space`
/// of the box itself changes nothing. 1: a line breaks between the first two, 2: between the next two, 3: both.
const NOWRAP_MIX: &str = "333333333 333333333 333333333 000222000 111333111 000222000";
/// The same for `<O><X>[box]</X><Y>[box]</Y></O>`.
const TWO_BOXES: &str = "111111111 000111000";
/// The same for a space at the edge: 1 for a break in `<O><X>aa </X><Y>[box]</Y></O>`, 2 in `<O><X>[box]</X><Y> aa</Y></O>`.
const SPACE_BESIDE: &str = "333333220 020333020";

fn span(parent: Option<usize>) -> InlineBox {
    InlineBox {
        parent,
        style: style(),
        line_height: LineHeight::Normal,
        vertical_align: VerticalAlign::Baseline,
        shaped_apart: false,
        rtl: false,
        margin: [0.0; 2],
        border: [0.0; 2],
        padding: [0.0; 2],
        block_edges: [0.0; 2],
    }
}

/// Between which of the `parts` a narrow line breaks. A part is its span and its text, and `outer` is the span around all.
fn mixed(outer: char, parts: &[(char, &str)]) -> u32 {
    let (mut items, mut boxes, mut nowrap) = (vec![InlineItem::Open(0)], vec![span(None)], vec![outer == 'n']);
    let (mut text, mut starts) = (String::new(), Vec::new());
    for &(rule, part) in parts {
        let parent = if rule == '-' { 0 } else { boxes.len() };
        if rule != '-' {
            items.push(InlineItem::Open(parent));
            boxes.push(span(Some(0)));
            nowrap.push(rule == 'n');
        }
        items.push(if part == "\u{FFFC}" {
            InlineItem::Atomic { parent: Some(parent), vertical_align: VerticalAlign::Baseline, breaks: [true; 2] }
        } else {
            InlineItem::Text { text: part.into(), style: style(), parent: Some(parent), nowrap: nowrap[parent] }
        });
        if rule != '-' {
            items.push(InlineItem::Close(parent));
        }
        starts.push(text.chars().count() + usize::from(part.starts_with(' ')));
        text.push_str(part);
    }
    items.push(InlineItem::Close(0));
    InlineItem::mark_breaks(&mut items, |b| boxes[b].parent, |b| b.is_none_or(|b| !nowrap[b]));
    let atoms = vec![AtomicMetrics { width: 10.0, height: 10.0, ..Default::default() }; text.matches(BOX).count()];
    let paragraph = InlineParagraph::new(Arc::new(FixedBackend), items, boxes, BlockStyle { text: style(), ..Default::default() });
    let lines = paragraph.layout(Some(0.0), &atoms).lines;
    let breaks = |from: usize, to: usize| lines.iter().any(|line| from < line.start && line.start <= to);
    starts.windows(2).enumerate().map(|(i, pair)| u32::from(breaks(pair[0], pair[1])) << i).sum()
}

#[test]
fn nowrap_holds_a_box_where_chromium_holds_it() {
    let digits = |table: &'static str| table.chars().filter_map(|c| c.to_digit(4));
    let (mut mix, mut two, mut space) = (digits(NOWRAP_MIX), digits(TWO_BOXES), digits(SPACE_BESIDE));
    let mut wrong = Vec::new();
    let mut check = |what: String, found: u32, want: Option<u32>| {
        if Some(found) != want {
            wrong.push(format!("{what}: {found}, not {want:?}"));
        }
    };
    for o in "wn".chars() {
        for x in "-wn".chars() {
            for y in "-wn".chars() {
                for z in "-wn".chars() {
                    check(format!("{o}{x}{y}{z}"), mixed(o, &[(x, "aa"), (y, "\u{FFFC}"), (z, "cc")]), mix.next());
                }
                check(format!("{o}{x}{y}, two boxes"), mixed(o, &[(x, "\u{FFFC}"), (y, "\u{FFFC}")]), two.next());
                let found = mixed(o, &[(x, "aa "), (y, "\u{FFFC}")]) + 2 * mixed(o, &[(x, "\u{FFFC}"), (y, " aa")]);
                check(format!("{o}{x}{y}, a space"), found, space.next());
            }
        }
    }
    assert!(wrong.is_empty(), "{} wrong:\n{}", wrong.len(), wrong.join("\n"));
}
