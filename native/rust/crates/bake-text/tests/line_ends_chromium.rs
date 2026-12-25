//! The lines of 6,000 paragraphs against Chromium's, on screens with 1, 2, 2.625 and 3 device px per CSS px.
//!
//! The texts are those of the bench page of #1008, 15 px in a box of 280 px. `corpus/bench-lines.json` has Geist's advances
//! and kerning for their letters (1/1000 em) and, for each text, the words after which Chromium 159.0.8154.6 on Windows
//! ends a line (one hexadecimal digit each), with the scale set by `--force-device-scale-factor`.

use std::collections::HashMap;
use std::sync::Arc;

use bake_text::inline::{InlineItem, InlineParagraph};
use bake_text::*;
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Fixture {
    advances: HashMap<char, f64>,
    kerning: HashMap<String, f64>,
    line_ends: Vec<String>,
}

/// Shapes with the advances of the fixture.
struct Geist {
    advances: [f64; 128],
    kerning: HashMap<(u16, u16), f64>,
}

impl TextBackend for Geist {
    fn font_metrics(&self, style: &TextStyle) -> FontMetrics {
        FontMetrics { space_advance: self.advances[usize::from(b' ')] * style.font_size, ..FixedBackend.font_metrics(style) }
    }

    fn shape(&self, text: &[u16], runs: &[ShapeRun<'_>]) -> Shaped {
        let mut advances = vec![0.0; text.len()];
        for run in runs {
            for i in run.range.clone() {
                let kerning = text.get(i + 1).and_then(|next| self.kerning.get(&(text[i], *next)));
                advances[i] = (self.advances[usize::from(text[i])] + kerning.unwrap_or(&0.0)) * run.style.font_size;
            }
        }
        Shaped { advances, paragraph: Paragraph::none() }
    }

    fn line_breaks(&self, text: &[u16]) -> Vec<usize> {
        FixedBackend.line_breaks(text)
    }

    fn draw(&self, _: &Paragraph, _: &[LineBox], _: (f64, f64), _: PaintTarget) {}
}

/// Word `k` of the bench page.
fn word(k: usize) -> String {
    let mut rest = k * 7919 % 160_000;
    let mut text = String::new();
    for _ in 0..4 {
        text.push(char::from(b"bdgkmnpsvz"[rest % 20 / 2]));
        text.push(char::from(b"ae"[rest % 2]));
        rest /= 20;
    }
    text + ["", "n", "ns"][k % 3]
}

/// Text `row` of the bench page: its name and 4 to 9 words.
fn bench_text(row: usize) -> String {
    (0..4 + row % 6).fold(format!("R{row:04}"), |text, i| text + " " + &word(row * 9 + i))
}

/// The words after which a line of the core ends, for text nodes `nodes`.
fn line_ends(backend: &Arc<Geist>, nodes: &[&str], scale: f64) -> String {
    let style = || TextStyle { font_size: 15.0, scale, ..Default::default() };
    let items = nodes
        .iter()
        .map(|text| InlineItem::Text { text: text.to_string(), style: style(), parent: None, nowrap: false })
        .collect();
    let text = nodes.concat();
    InlineParagraph::new(backend.clone(), items, Vec::new(), BlockStyle { text: style(), ..Default::default() })
        .layout(Some(280.0), &[])
        .lines
        .iter()
        .map(|line| format!("{:x}", text[..line.end].split_whitespace().count()))
        .collect()
}

#[test]
fn a_paragraph_has_the_lines_of_chromium_at_the_scale_of_the_screen() {
    let fixture: Fixture = serde_json::from_str(include_str!("../corpus/bench-lines.json")).unwrap();
    let mut advances = [0.0; 128];
    for (letter, advance) in fixture.advances {
        advances[letter as usize] = advance / 1000.0;
    }
    let pair = |letters: &str| {
        let mut units = letters.encode_utf16();
        (units.next().unwrap(), units.next().unwrap())
    };
    let kerning = fixture.kerning.iter().map(|(letters, k)| (pair(letters), k / 1000.0)).collect();
    let backend = Arc::new(Geist { advances, kerning });
    let one_node: Vec<&str> = fixture.line_ends.iter().flat_map(|line| line.split(' ')).collect();
    assert_eq!(one_node.len(), 6000);

    // With its first word in a node of its own, a line has two widths to round up. In Chromium only these texts then have
    // other lines than with one node. At 2.625 the lines are those of the rule, not of Chromium: it adds up other advances
    // there, narrower than the font's, and ends the lines of the first five texts as with one node.
    let at_2: [(usize, &str); 4] = [(1237, "36"), (1903, "36"), (2215, "36"), (3677, "369a")];
    let two_nodes: [(f64, usize, Vec<(usize, &str)>); 4] = [
        (1.0, 16_529, vec![(2136, "35")]),
        (2.0, 16_530, [&at_2[..], &[(2136, "35")]].concat()),
        (2.625, 16_530, [&at_2[..], &[(289, "36")]].concat()),
        (3.0, 16_530, [&at_2[..], &[(289, "36"), (2136, "35")]].concat()),
    ];

    let mut wrong = vec![];
    for (scale, count_of_two, changed) in two_nodes {
        let mut counts = [0, 0];
        for (row, one) in (100..).zip(&one_node) {
            let text = bench_text(row);
            let first = text.find(' ').unwrap() + 1;
            let two = changed.iter().find(|(changed, _)| *changed == row).map_or(*one, |(_, ends)| *ends);
            for (nodes, expected) in [(vec![&text[..]], *one), (vec![&text[..first], &text[first..]], two)] {
                let seen = line_ends(&backend, &nodes, scale);
                counts[nodes.len() - 1] += seen.len();
                if seen != expected {
                    wrong.push(format!("R{row} in {} nodes at {scale}: {seen}, not {expected}", nodes.len()));
                }
            }
        }
        if counts != [16_529, count_of_two] {
            wrong.push(format!("lines at {scale}: {counts:?}, not {:?}", [16_529, count_of_two]));
        }
    }
    assert!(wrong.is_empty(), "{} wrong:\n{}", wrong.len(), wrong.join("\n"));
}
