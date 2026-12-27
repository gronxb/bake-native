//! Where a word that is too wide for its line is cut before the "…" (#532), against Chromium.
//! `docs/design/narrow-text/cuts.mjs` measured `cut_words.tsv` and explains its lines. Chromium shapes the whole text once
//! and cuts it between two groups of glyphs, so the kerning beside the cut counts and no ligature is cut in two.
#![allow(unsafe_op_in_unsafe_fn)]
use bake_core::doc::{Doc, HostFontMetrics};
use bake_core::node::Node;
use bake_core::tags::Tag;
use bake_host::{MockHostConfig, MockViewId};
use std::cell::{Cell, RefCell};
use std::collections::HashMap;

const FONT: f32 = 15.;
const BOX: f32 = 280.;

#[derive(Default)]
struct Table {
    /// The advance in em of a character beside another one, or at the end of a text. `true`: tabular digits.
    pairs: HashMap<(bool, String), f64>,
    alone: HashMap<(bool, String), f64>,
    /// The texts with ligatures, marks and emoji, and the advance of each UTF-16 unit.
    texts: Vec<(String, Vec<f64>)>,
    rows: Vec<Rows>,
    cuts: Vec<Cuts>,
}

/// The UTF-16 units that stay of each address, in a box of 280px.
struct Rows {
    scale: f32,
    spacing: String,
    tabular: bool,
    kept: Vec<u32>,
}

/// The UTF-16 units that stay of one text, for each width of the box.
struct Cuts {
    text: usize,
    scale: f32,
    kept: Vec<(String, u32)>,
}

fn table() -> Table {
    let mut table = Table::default();
    for line in include_str!("cut_words.tsv").lines() {
        let fields: Vec<&str> = line.split('\t').collect();
        match fields[0] {
            "chromium" => {}
            "pair" | "pair-tabular" => {
                table.pairs.insert((fields[0] != "pair", fields[1].to_owned()), fields[2].parse().unwrap());
            }
            "alone" | "alone-tabular" => {
                table.alone.insert((fields[0] != "alone", fields[1].to_owned()), fields[2].parse().unwrap());
            }
            "text" => table.texts.push((fields[1].to_owned(), fields[2].split(' ').map(|em| em.parse().unwrap()).collect())),
            "rows" => table.rows.push(Rows {
                scale: fields[1].parse().unwrap(),
                spacing: fields[2].to_owned(),
                tabular: fields[3] == "tabular",
                kept: fields[4].split(' ').map(|n| n.parse().unwrap()).collect(),
            }),
            "cut" => table.cuts.push(Cuts {
                text: fields[1].parse().unwrap(),
                scale: fields[2].parse().unwrap(),
                kept: fields[3].split(' ').map(|cut| cut.split_once(':').unwrap()).map(|(w, n)| (w.to_owned(), n.parse().unwrap())).collect(),
            }),
            other => panic!("{other}"),
        }
    }
    table
}

thread_local! {
    static TABLE: Table = table();
    static SCALE: Cell<f32> = const { Cell::new(1.) };
    /// How much wider each character is than in the table: another font.
    static WIDER: Cell<f64> = const { Cell::new(1.) };
    /// The texts whose size and whose advances the host was asked for.
    static MEASURED: RefCell<Vec<String>> = const { RefCell::new(Vec::new()) };
    static ADVANCES: RefCell<Vec<String>> = const { RefCell::new(Vec::new()) };
}

/// The advance in em of each UTF-16 unit of `text`, as Chromium shapes it.
fn units(text: &str, tabular: bool) -> Vec<f64> {
    TABLE.with(|table| {
        if text == "…" {
            return vec![1.];
        }
        // A text of the table, or the start of one: a host would shape a start alone, but for these texts that is not known.
        if let Some((whole, units)) = table.texts.iter().find(|(whole, _)| whole.starts_with(text)) {
            return units[..text.encode_utf16().count().min(whole.encode_utf16().count())].to_vec();
        }
        let ends = text.char_indices().map(|(at, _)| at);
        ends.map(|at| {
            let rest = &text[at..];
            let pair: String = rest.chars().take(2).collect();
            let known = if pair.len() == 1 { table.alone.get(&(tabular, pair)) } else { table.pairs.get(&(tabular, pair)) };
            known.copied().unwrap_or(0.6)
        })
        .collect()
    })
}

/// Rounded up to a layout unit, as the hosts do.
fn width(text: &str, size: f32, tabular: bool) -> f32 {
    let scale = f64::from(SCALE.get());
    let width: f64 = units(text, tabular).iter().sum::<f64>() * f64::from(size) * WIDER.get();
    ((width * scale * 64. - 0.001).ceil() / (scale * 64.)) as f32
}

/// `advances`: the host tells the width of each character of a text in one call.
fn document(scale: f32, css: &str, advances: bool) -> Box<Doc<MockHostConfig>> {
    SCALE.set(scale);
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    doc.dpr = scale;
    doc.styled_measure = Some(|_, _, text, size, _, _, _, max_width, _, numeric| {
        MEASURED.with_borrow_mut(|asked| asked.push(text.to_owned()));
        Some((width(text, size, numeric != 0).min(max_width), 20.))
    });
    doc.styled_font_metrics = Some(|_, _, _, _, _| {
        Some(HostFontMetrics { ascent: 15., descent: 5., normal_line_height: 20., ..HostFontMetrics::default() })
    });
    if advances {
        doc.run_advances = Some(|_, text, size, _, _, _, numeric| {
            ADVANCES.with_borrow_mut(|asked| asked.push(text.to_owned()));
            Some(units(text, numeric != 0).iter().map(|em| (em * f64::from(size) * WIDER.get()) as f32).collect())
        });
    }
    let sheet = format!(
        "body {{ margin: 0 }} .text {{ font-family: Probe; font-size: {FONT}px; line-height: 20px; }}
        .cut {{ overflow: hidden; -webkit-line-clamp: 1; text-overflow: ellipsis; }} .all {{ {css} }}"
    );
    unsafe { doc.load_stylesheet(&sheet) };
    doc
}

unsafe fn add(doc: &mut Doc<MockHostConfig>, width: &str, text: &str) -> *mut Node {
    let node = doc.create_node(Tag::Text);
    doc.set_class_list(node, "text cut all");
    doc.set_attr(node, "style", Some(&format!("width: {width}px")));
    doc.set_text(node, text);
    doc.insert_node(doc.root, node, std::ptr::null_mut());
    node
}

/// What stays of a text, and where its "…" starts.
unsafe fn cut(node: *mut Node) -> (String, f32) {
    match (*node).text_fragments() {
        [kept, dots] if dots.is_ellipsis && !kept.is_ellipsis => (kept.text.clone(), dots.frame.x),
        pieces => panic!("not a cut word: {} pieces", pieces.len()),
    }
}

// The addresses of `benchmarks/text-mount`, as `cuts.mjs` writes them.
fn address(row: usize) -> String {
    let word = |k: usize| {
        let mut rest = (k * 7919) % 160_000;
        let mut text = String::new();
        for _ in 0..4 {
            text.push(char::from(b"bdgkmnpsvz"[rest % 20 / 2]));
            text.push(char::from(b"ae"[rest % 2]));
            rest /= 20;
        }
        text + ["", "n", "ns"][k % 3]
    };
    let words: Vec<String> = (0..8).map(|i| word(row * 9 + i)).collect();
    format!("R{row:04},{}.com/{}", words[0], words[1..].join("/"))
}

#[test]
fn an_address_is_cut_where_chromium_cuts_it() {
    let (mut wrong, mut misplaced) = (Vec::new(), Vec::new());
    let mut cases = 0;
    let settings = TABLE.with(|t| t.rows.iter().map(|r| (r.scale, r.spacing.clone(), r.tabular, r.kept.clone())).collect::<Vec<_>>());
    for (scale, spacing, tabular, kept) in settings {
        let digits = if tabular { "tabular-nums" } else { "normal" };
        let mut doc = document(scale, &format!("letter-spacing: {spacing}px; font-variant-numeric: {digits}"), true);
        let spacing: f64 = spacing.parse().unwrap();
        unsafe {
            let nodes: Vec<_> = (0..kept.len()).map(|row| add(&mut doc, "280", &address(row))).collect();
            doc.commit(390., 844.);
            for (row, (node, want)) in nodes.into_iter().zip(kept).enumerate() {
                let (text, x) = cut(node);
                cases += 1;
                if text.len() != want as usize {
                    wrong.push(format!("{scale}x, {spacing}px, {digits}, row {row}: {} letters, not {want}", text.len()));
                    continue;
                }
                // The "…" follows the last letter, at the next layout unit. Its kerning with the first hidden letter counts.
                let all = units(&address(row), tabular);
                let end: f64 = all[..text.len()].iter().map(|em| em * f64::from(FONT) + spacing).sum();
                let past = f64::from(x) - end;
                let unit = 1. / 64. / f64::from(scale);
                if !(-0.001..=unit + 0.001).contains(&past) || x + FONT > BOX + 0.001 {
                    misplaced.push(format!("{scale}x, {spacing}px, {digits}, row {row}: {past}px after the text, at {x}"));
                }
            }
        }
    }
    assert_eq!(cases, 6000, "SETUP: the table");
    let first = |list: &[String]| list.iter().take(100).cloned().collect::<Vec<_>>().join("\n");
    assert!(
        wrong.is_empty() && misplaced.is_empty(),
        "{} of {cases} cuts are not Chromium's:\n{}\n{} of the others have the … in another place:\n{}",
        wrong.len(), first(&wrong), misplaced.len(), first(&misplaced[..misplaced.len().min(10)]),
    );
}

#[test]
fn kerning_ligatures_marks_and_emoji_are_cut_where_chromium_cuts_them() {
    let mut wrong = Vec::new();
    let mut cases = 0;
    let (texts, cuts) = TABLE.with(|t| {
        let texts: Vec<String> = t.texts.iter().map(|(text, _)| text.clone()).collect();
        (texts, t.cuts.iter().map(|c| (c.text, c.scale, c.kept.clone())).collect::<Vec<_>>())
    });
    for (n, scale, kept) in cuts {
        let mut doc = document(scale, "", true);
        unsafe {
            let nodes: Vec<_> = kept.iter().map(|(width, _)| add(&mut doc, width, &texts[n])).collect();
            doc.commit(390., 844.);
            for (node, (width, want)) in nodes.into_iter().zip(kept) {
                let text = cut(node).0;
                cases += 1;
                if text.encode_utf16().count() != want as usize {
                    wrong.push(format!("{:?} in {width}px at {scale}x: {text:?}, not {want} units", texts[n]));
                }
            }
        }
    }
    assert!(cases > 1000, "SETUP: the table has {cases}");
    assert!(wrong.is_empty(), "{} of {cases} cuts are not Chromium's:\n{}", wrong.len(), wrong.join("\n"));
}

/// Asks once more after `change`: the sizes and the advances the host was asked for.
unsafe fn asks(doc: &mut Doc<MockHostConfig>, change: impl FnOnce(&mut Doc<MockHostConfig>)) -> (Vec<String>, Vec<String>) {
    MEASURED.take();
    ADVANCES.take();
    change(doc);
    doc.commit(390., 844.);
    (MEASURED.take(), ADVANCES.take())
}

/// The color of each run that the host has, and its lines: 1 is an underline, 2 a line through.
unsafe fn drawn(doc: &Doc<MockHostConfig>, node: *mut Node) -> Vec<(u32, u8)> {
    let view = &doc.host.views[&MockViewId((*node).view as usize)];
    view.text_runs.as_ref().unwrap().runs.iter().map(|run| (run.argb, run.text_decoration)).collect()
}

const RED: u32 = 0xffff_0000;
const GREEN: u32 = 0xff00_8000;
const BLUE: u32 = 0xff00_00ff;

/// One size and one call for the advances cut a word, at its mount and when a row of a list gets another text. The widths
/// are not kept, only the cut: another width of the box asks once more, and nothing else does.
#[test]
fn a_cut_word_asks_for_its_advances_once() {
    unsafe {
        let mut doc = document(3., "", true);
        let node = add(&mut doc, "280", &address(0));
        doc.commit(390., 844.);
        let (first, second) = (address(1), address(2));
        let once = |text: &String| (vec![text.clone()], vec![text.clone()]);

        assert_eq!(asks(&mut doc, |doc| { doc.set_text(node, &first); }), once(&first), "another text");
        let mut mounted = node;
        assert_eq!(asks(&mut doc, |doc| mounted = add(doc, "280", &second)), once(&second), "a mount");

        let none = (vec![], vec![]);
        assert_eq!(asks(&mut doc, |_| {}), none, "a commit without a change");
        let style = |css: &'static str| move |doc: &mut Doc<MockHostConfig>| { doc.set_attr(node, "style", Some(css)); };
        assert_eq!(asks(&mut doc, style("width: 280px; color: red")), none, "another color");
        assert_eq!(drawn(&doc, node), [(RED, 0); 2], "the word and its …");
        assert_eq!(asks(&mut doc, style("width: 280px; color: blue")), none, "and another one");
        assert_eq!(drawn(&doc, node), [(BLUE, 0); 2], "the word and its …");
        let before = cut(node);
        assert_eq!(asks(&mut doc, style("width: 200px; color: red")), (vec![], vec![first.clone()]), "a narrower box");
        assert!(cut(node).0.len() < before.0.len());
        // Wide enough for the whole word: the host draws it.
        assert_eq!(asks(&mut doc, style("width: 2000px; color: red")), none, "a box that has room for it");
        assert!((*node).text_fragments().is_empty());
        assert_eq!(asks(&mut doc, style("width: 280px; color: red")), (vec![], vec![first]), "and back");
        assert_eq!(cut(node), before);
        assert_eq!(asks(&mut doc, style("width: 280px; color: blue")), none, "another color after that");
        assert_eq!(cut(node), before);
    }
}

/// A font that loads, or another default font, changes no text and no box. The kept cut is of the old font.
#[test]
fn a_new_font_cuts_the_word_again() {
    unsafe {
        let text = address(1);
        let fresh = |wider| {
            WIDER.set(wider);
            let mut doc = document(3., "", true);
            let node = add(&mut doc, "280", &text);
            doc.commit(390., 844.);
            (doc, node)
        };
        let wide = {
            let (_doc, node) = fresh(1.25);
            cut(node)
        };
        let (mut doc, node) = fresh(1.);
        let narrow = cut(node);
        assert!(wide.0.len() < narrow.0.len(), "SETUP: the other font cuts elsewhere");

        for (wider, want) in [(1.25, &wide), (1., &narrow)] {
            WIDER.set(wider);
            let (_, advances) = asks(&mut doc, |doc| doc.invalidate_font_metrics());
            assert_eq!(advances, [text.clone()], "{wider}: one call for the new font");
            assert_eq!(cut(node), *want, "{wider}");
        }
    }
}

/// A new color of a text with inline boxes: its colors and lines are painted, they are no part of what is shaped. The host
/// still gets each new one.
#[test]
fn a_new_color_shapes_no_paragraph_again() {
    unsafe {
        let mut doc = document(3., "", true);
        let paragraph = doc.create_node(Tag::Text);
        doc.set_class_list(paragraph, "text");
        doc.set_attr(paragraph, "style", Some("width: 280px"));
        doc.insert_node(doc.root, paragraph, std::ptr::null_mut());
        let [_, span] = ["one ", "two"].map(|text| {
            let child = doc.create_node(Tag::Text);
            doc.set_text(child, text);
            doc.insert_node(paragraph, child, std::ptr::null_mut());
            child
        });
        let (_, shaped) = asks(&mut doc, |_| {});
        // Behind "two" is the pair where the two texts meet, " t", and each of its letters: they tell its kerning.
        assert_eq!(shaped, ["one ", "two t t"], "SETUP: the host shapes the runs");

        for (node, css, runs) in [
            (paragraph, "width: 280px; color: red", [(RED, 0), (RED, 0)]),
            (paragraph, "width: 280px; color: blue; text-decoration: underline", [(BLUE, 1), (BLUE, 1)]),
            (span, "color: green", [(BLUE, 1), (GREEN, 1)]),
            (span, "text-decoration: line-through", [(BLUE, 1), (BLUE, 3)]),
        ] {
            let asked = asks(&mut doc, |doc| { doc.set_attr(node, "style", Some(css)); });
            assert_eq!(asked, (vec![], vec![]), "{css}");
            assert_eq!(drawn(&doc, paragraph), runs, "{css}");
        }
        let (_, shaped) = asks(&mut doc, |doc| { doc.set_attr(span, "style", Some("font-weight: 700")); });
        assert_eq!(shaped, ["one ", "two"], "another font");
    }
}

/// A word that is not cut needs no advances. Text from right to left, and a text of several words, take probes as before.
#[test]
fn only_a_cut_word_from_left_to_right_asks_for_its_advances() {
    unsafe {
        let word = address(3);
        for (css, text) in [
            ("text-overflow: clip", word.clone()),
            ("direction: rtl", word.clone()),
            ("width: 5000px", word.clone()),
        ] {
            let mut doc = document(3., css, true);
            let mut node = std::ptr::null_mut();
            let width = if css.starts_with("width") { "5000" } else { "280" };
            let (measured, advances) = asks(&mut doc, |doc| node = add(doc, width, &text));
            assert_eq!(advances, Vec::<String>::new(), "{css}");
            assert_eq!(measured.iter().filter(|asked| **asked == text).count(), 1, "{css}");
            let probes = measured.iter().filter(|asked| asked.len() > 2 && asked.len() < text.len()).count();
            assert_eq!(probes > 0, css == "direction: rtl", "{css}: {measured:?}");
        }
        // A host without the call: probes, and a cut that a whole letter could still move by its kerning.
        let mut doc = document(3., "", false);
        let mut node = std::ptr::null_mut();
        let (measured, _) = asks(&mut doc, |doc| node = add(doc, "280", &word));
        assert!((2..=5).contains(&measured.iter().filter(|asked| asked.len() > 3).count()), "{measured:?}");
        assert!(cut(node).0.len().abs_diff(TABLE.with(|t| t.rows[8].kept[3]) as usize) <= 1);
    }
}
