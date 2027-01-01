//! `text-align` in both directions: `left` and `right` name a side, `start` and `end` follow the direction (#521).
//!
//! The sides are where Chromium 159.0.8154.6 draws the ink in a 200px box. Latin and Hebrew letters, a text, a
//! paragraph with an inline box, an `input` and a `textarea` all give this table. So does a value from a parent,
//! also from one that reads the other way: what is inherited is the word, not the side. A field takes the word of its
//! parent only with `text-align: inherit`. Else the style sheet of the browser gives it `start`.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;

use bake_core::node::Node;
use bake_core::style_keys::{StyleKey, UNIT_POINT, UNIT_UNSET};
use bake_core::tags::Tag;
use bake_host::MockViewId;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Side {
    Left,
    Center,
    Right,
}
use Side::{Center, Left, Right};

struct Row {
    word: &'static str,
    /// What `inline-style-contract.js` sends for the word in a style object.
    number: f64,
    /// The side with `direction: ltr` and with `rtl`. `justify` fills all lines but the last, which is this one.
    sides: [Side; 2],
    justify: bool,
}

const fn row(word: &'static str, number: f64, sides: [Side; 2]) -> Row {
    Row { word, number, sides, justify: false }
}

const ROWS: [Row; 6] = [
    row("start", 0., [Left, Right]),
    row("center", 1., [Center, Center]),
    row("right", 2.5, [Right, Right]),
    row("end", 2.25, [Right, Left]),
    Row { justify: true, ..row("justify", 3., [Left, Right]) },
    row("left", 4., [Left, Left]),
];
const START: &Row = &ROWS[0];
const DIRECTIONS: [&str; 2] = ["ltr", "rtl"];

const KINDS: [&str; 3] = ["text", "paragraph with an inline box", "field"];
const CSS: &str = "body { margin: 0 } .ltr { direction: ltr } .rtl { direction: rtl } .p { width: 200px } .i { width: 200px }
    .b { display: inline-block; width: 10px; height: 10px }
    .start { text-align: start } .center { text-align: center } .right { text-align: right } .end { text-align: end }
    .justify { text-align: justify } .left { text-align: left } .inherit { text-align: inherit }";

struct Page {
    doc: Box<MockDoc>,
    parent: *mut Node,
    /// The text, the paragraph and the field.
    kids: [*mut Node; 3],
    /// The two parts of the paragraph.
    word: *mut Node,
    inline_box: *mut Node,
}

unsafe fn page(parent_class: &str, own_class: &str) -> Page {
    let mut doc = mock_doc();
    doc.load_stylesheet(CSS);
    let add = |doc: &mut MockDoc, parent: *mut Node, tag: Tag, class: &str| {
        let node = doc.create_node(tag);
        doc.set_class_list(node, class);
        doc.insert_node(parent, node, null_mut());
        node
    };
    let root = doc.root;
    let parent = add(&mut doc, root, Tag::View, &format!("p {parent_class}"));
    let kids = [Tag::Text, Tag::Text, Tag::TextInput].map(|tag| add(&mut doc, parent, tag, &format!("i {own_class}")));
    doc.set_text(kids[0], "words");
    let word = add(&mut doc, kids[1], Tag::Text, "");
    doc.set_text(word, "words");
    let inline_box = add(&mut doc, kids[1], Tag::Text, "b");
    doc.set_text(inline_box, "x");
    doc.commit(400., 400.);
    Page { doc, parent, kids, word, inline_box }
}

/// The kids that the host aligns. The core itself places the parts of a paragraph with an inline box.
const ALIGNED_BY_THE_HOST: [usize; 2] = [0, 2];

/// The two numbers that the host gets for a text.
unsafe fn sent(page: &Page, kid: usize) -> (u8, u8) {
    let view = &page.doc.host.views[&MockViewId((*page.kids[kid]).view as usize)];
    let runs = view.text_runs.as_ref().unwrap_or_else(|| panic!("no text for the {}", KINDS[kid]));
    (runs.text_align, runs.direction)
}

/// The one rule of all hosts: 0 is the start of the direction and 2 its end. All else stands at the start.
fn side_of(text_align: u8, direction: u8) -> Side {
    match (text_align, direction) {
        (1, _) => Center,
        (2, 0) => Right,
        (2, _) => Left,
        (_, 0) => Left,
        _ => Right,
    }
}

/// The side on which the core itself put the line that holds the inline box.
unsafe fn placed_side(page: &Page) -> Side {
    let paragraph = page.doc.node_rect(page.kids[1]);
    let inline_box = page.doc.node_rect(page.inline_box);
    let (before, after) = (inline_box.x - paragraph.x, paragraph.x + paragraph.w - inline_box.x - inline_box.w);
    // The line is the word and the box, in an order that the direction decides.
    let word = page.doc.node_rect(page.word);
    assert!(word.w > 1. && inline_box.w > 1., "SETUP: the word is {}px and the box {}px wide", word.w, inline_box.w);
    let line = word.w + inline_box.w;
    let word_first = word.x < inline_box.x;
    let (before, after) = if word_first { (before - (line - 10.), after) } else { (before, after - (line - 10.)) };
    if before.abs() < 1. {
        Left
    } else if after.abs() < 1. {
        Right
    } else {
        assert!((before - after).abs() < 1., "{before} before the line and {after} after it");
        Center
    }
}

/// `row`: the word of the text and the paragraph. `field`: the word of the field.
unsafe fn check(page: &Page, row: &Row, field: &Row, direction: usize, how: &str, wrong: &mut Vec<String>) {
    let want = row.sides[direction];
    for (kid, kind) in KINDS.iter().enumerate() {
        let row = if kid == 2 { field } else { row };
        let want = row.sides[direction];
        if ALIGNED_BY_THE_HOST.contains(&kid) {
            let (text_align, sent_direction) = sent(page, kid);
            let got = side_of(text_align, sent_direction);
            if got != want || usize::from(sent_direction) != direction || (text_align == 3) != row.justify {
                wrong.push(format!("{how}, {kind}, {} {}: Chromium {want:?}, host {got:?} ({text_align})", DIRECTIONS[direction], row.word));
            }
        }
        // What a host reads that draws a field or a preview without the direction.
        let side = (*page.kids[kid]).computed.inherited.text_align;
        let own = match side { 1 => Center, 2 => Right, 3 => want, _ => Left };
        if own != want {
            wrong.push(format!("{how}, {kind}, {} {}: Chromium {want:?}, core {own:?}", DIRECTIONS[direction], row.word));
        }
    }
    let placed = placed_side(page);
    if placed != want {
        wrong.push(format!("{how}, inline box, {} {}: Chromium {want:?}, core {placed:?}", DIRECTIONS[direction], row.word));
    }
}

fn report(wrong: &[String], of: usize) {
    assert!(wrong.is_empty(), "{} of {of} checks differ:\n{}", wrong.len(), wrong.join("\n"));
}

/// From a class, a style object and a parent, which reads the same way or the other.
#[test]
fn each_word_stands_on_the_side_of_chromium() {
    let (mut wrong, mut pages) = (vec![], 0);
    for row in &ROWS {
        for (d, direction) in DIRECTIONS.into_iter().enumerate() {
            let other = DIRECTIONS[1 - d];
            unsafe {
                let ways = [
                    ("class", page("", &format!("{direction} {}", row.word)), row),
                    ("class of the parent", page(&format!("{direction} {}", row.word), ""), START),
                    ("class of a parent that reads the other way", page(&format!("{other} {}", row.word), direction), START),
                    ("inherit", page(&format!("{direction} {}", row.word), "inherit"), row),
                    ("inherit from a parent that reads the other way", page(&format!("{other} {}", row.word), &format!("{direction} inherit")), row),
                ];
                for (how, page, field) in &ways {
                    check(page, row, field, d, how, &mut wrong);
                }
                // With the number of a style object.
                for (how, parent_class, own_class, on_parent) in [
                    ("style", "", direction, false),
                    ("style of the parent", direction, "", true),
                    ("style of a parent that reads the other way", other, direction, true),
                ] {
                    let mut page = page(parent_class, own_class);
                    let nodes = if on_parent { vec![page.parent] } else { page.kids.to_vec() };
                    for node in nodes {
                        page.doc.set_style(node, StyleKey::TextAlign, row.number, UNIT_POINT);
                    }
                    page.doc.commit(400., 400.);
                    check(&page, row, if on_parent { START } else { row }, d, how, &mut wrong);
                }
                pages += 8;
            }
        }
    }
    report(&wrong, pages * 6);
}

/// Without a stylesheet the core resolves the style object alone.
#[test]
fn a_style_object_alone_gives_the_same_sides() {
    let (mut wrong, mut checks) = (vec![], 0);
    for row in &ROWS {
        for d in 0..2 {
            for parent_d in [d, 1 - d] {
                unsafe {
                    let mut doc = mock_doc();
                    let (parent, kid) = (doc.create_node(Tag::View), doc.create_node(Tag::Text));
                    doc.set_style(parent, StyleKey::TextAlign, row.number, UNIT_POINT);
                    doc.set_style(parent, StyleKey::Direction, parent_d as f64, UNIT_POINT);
                    doc.set_style(kid, StyleKey::Direction, d as f64, UNIT_POINT);
                    doc.set_text(kid, "words");
                    let root = doc.root;
                    doc.insert_node(root, parent, null_mut());
                    doc.insert_node(parent, kid, null_mut());
                    doc.commit(400., 400.);
                    let runs = doc.host.views[&MockViewId((*kid).view as usize)].text_runs.as_ref().unwrap();
                    let got = side_of(runs.text_align, runs.direction);
                    checks += 1;
                    if got != row.sides[d] {
                        wrong.push(format!("{} {}: Chromium {:?}, host {got:?}", DIRECTIONS[d], row.word, row.sides[d]));
                    }
                }
            }
        }
    }
    report(&wrong, checks);
}

/// Only the direction changes while the app runs, of the text or of its parent, and back.
#[test]
fn a_new_direction_moves_the_text() {
    let (mut wrong, mut pages) = (vec![], 0);
    for row in &ROWS {
        for own in [false, true] {
            for typed in [false, true] {
                unsafe {
                    let mut page = page(row.word, "");
                    for d in [1, 0, 1] {
                        let nodes = if own { page.kids.to_vec() } else { vec![page.parent] };
                        for node in nodes {
                            if typed {
                                page.doc.set_style(node, StyleKey::Direction, d as f64, UNIT_POINT);
                            } else {
                                let base = if own { "i".to_owned() } else { format!("p {}", row.word) };
                                page.doc.set_class_list(node, &format!("{base} {}", DIRECTIONS[d]));
                            }
                        }
                        page.doc.commit(400., 400.);
                        check(&page, row, START, d, if own { "own direction" } else { "direction of the parent" }, &mut wrong);
                        pages += 1;
                    }
                }
            }
        }
    }
    report(&wrong, pages * 6);
}

/// `left` and `start` are one side in a parent that reads left to right, and two in its child that does not.
#[test]
fn a_new_word_of_the_parent_moves_a_child_that_reads_the_other_way() {
    let mut wrong = vec![];
    for (d, direction) in DIRECTIONS.into_iter().enumerate() {
        unsafe {
            let mut page = page(DIRECTIONS[1 - d], direction);
            for word in ["left", "start", "right", "end", "left", "end", "right", "start"] {
                let row = ROWS.iter().find(|row| row.word == word).unwrap();
                page.doc.set_style(page.parent, StyleKey::TextAlign, row.number, UNIT_POINT);
                page.doc.commit(400., 400.);
                check(&page, row, START, d, "new word of the parent", &mut wrong);
            }
        }
    }
    report(&wrong, 2 * 8 * 6);
}

/// `end` of the stylesheet is `end`, also below a parent with the 2 of older JavaScript.
#[test]
fn a_declared_end_is_no_word_of_an_older_bundle() {
    unsafe {
        let mut page = page("rtl", "end");
        page.doc.set_style(page.parent, StyleKey::TextAlign, 2., UNIT_POINT);
        page.doc.commit(400., 400.);
        assert_eq!(sent(&page, 0), (2, 1));
        assert_eq!(placed_side(&page), Left);
        assert_eq!((*page.kids[0]).computed.inherited.text_align, 0);
    }
}

/// A style object that takes its word back leaves the word of the stylesheet.
#[test]
fn a_word_that_is_taken_back_leaves_the_one_below() {
    unsafe {
        let mut page = page("rtl", "end");
        for (number, unit, want) in [(4., UNIT_POINT, Left), (2.5, UNIT_POINT, Right), (0., UNIT_UNSET, Left), (0., UNIT_POINT, Right)] {
            page.doc.set_style(page.kids[0], StyleKey::TextAlign, number, unit);
            page.doc.commit(400., 400.);
            let (text_align, direction) = sent(&page, 0);
            assert_eq!(side_of(text_align, direction), want, "{number} {unit}");
        }
    }
}

/// An update from before the new numbers can run in a new app. Its 0 to 3 keep the sides they had, also 2, which it
/// sends for `right` and for `end`: a host gets the same number for a text, and a paragraph that the core places has 2
/// on the right. Of the field it is the side that macOS and Windows read.
#[test]
fn the_numbers_of_an_older_bundle_keep_their_sides() {
    for (direction, start) in [(0u8, Left), (1, Right)] {
        for number in 0..4u8 {
            for on_parent in [false, true] {
                unsafe {
                    let mut page = page(DIRECTIONS[usize::from(direction)], "");
                    let nodes = if on_parent { vec![page.parent] } else { page.kids.to_vec() };
                    for node in nodes {
                        page.doc.set_style(node, StyleKey::TextAlign, f64::from(number), UNIT_POINT);
                    }
                    page.doc.commit(400., 400.);
                    let case = format!("{number}, {}, on the parent: {on_parent}", DIRECTIONS[usize::from(direction)]);
                    assert_eq!(sent(&page, 0), (number, direction), "text, {case}");
                    assert_eq!(placed_side(&page), [start, Center, Right, start][usize::from(number)], "paragraph, {case}");
                    if number == 2 && !on_parent {
                        assert_eq!((*page.kids[2]).computed.inherited.text_align, 2, "field, {case}");
                    }
                }
            }
        }
    }
}

/// The number for a field says that 2 came from older JavaScript: iOS and Android have put it on different sides.
#[test]
fn a_field_hears_of_the_right_or_end_of_an_older_bundle() {
    for (direction, number, want) in [(0, 2., 2), (1, 2., 4), (0, 2.25, 2), (1, 2.25, 2), (0, 2.5, 2), (1, 2.5, 0)] {
        unsafe {
            let mut page = page(DIRECTIONS[direction], "");
            page.doc.set_style(page.kids[2], StyleKey::TextAlign, number, UNIT_POINT);
            page.doc.commit(400., 400.);
            assert_eq!(sent(&page, 2), (want, direction as u8), "{number}, {}", DIRECTIONS[direction]);
        }
    }
}

/// The core places a paragraph with an inline box itself: without a word, with a word of the style object over one of
/// the stylesheet, and with the numbers of an older bundle that name one word.
#[test]
fn a_paragraph_with_an_inline_box_takes_its_side_from_all_its_styles() {
    for (d, start) in [Left, Right].into_iter().enumerate() {
        let direction = DIRECTIONS[d];
        unsafe {
            assert_eq!(placed_side(&page(direction, "")), start, "no word, {direction}");
            assert_eq!(placed_side(&page("", &format!("{direction} justify"))), start, "justify of the stylesheet, {direction}");
            for below in ["", "left", "right", "center"] {
                for (number, want) in [(0., start), (1., Center), (3., start)] {
                    let mut page = page(direction, below);
                    page.doc.set_style(page.kids[1], StyleKey::TextAlign, number, UNIT_POINT);
                    page.doc.commit(400., 400.);
                    assert_eq!(placed_side(&page), want, "{number} over {below:?}, {direction}");
                }
            }
        }
    }
}

/// Apps in the stores get the new numbers with an update of their JavaScript. Their core cuts a number with `as u8`.
/// It reads 1, 2 and 3 as now, and all else as 0: no word may stand on a worse side there than with the old numbers.
#[test]
fn an_older_core_reads_the_new_numbers_as_the_old_ones() {
    let contract = include_str!("../../../../../packages/core/src/signal/inline-style-contract.js");
    let table = contract.split("textAlign: nullMap({").nth(1).and_then(|rest| rest.split("})").next()).expect("the table");
    let numbers: Vec<(&str, f64)> = table
        .split(',')
        .map(str::trim)
        .filter(|entry| !entry.is_empty())
        .map(|entry| entry.split_once(": ").map(|(word, number)| (word, number.parse().unwrap())).expect(entry))
        .collect();
    let old = [("auto", 0), ("left", 0), ("start", 0), ("center", 1), ("right", 2), ("end", 2), ("justify", 3)];
    assert_eq!(numbers.len(), old.len());
    for (word, before) in old {
        let number = numbers.iter().find(|(name, _)| *name == word).unwrap_or_else(|| panic!("{word} is not in the table")).1;
        let read = match number as u8 { n @ 1..=3 => n, _ => 0 };
        assert_eq!(read, before, "{word} is {number}");
        if let Some(row) = ROWS.iter().find(|row| row.word == word) {
            assert_eq!(row.number.to_bits(), number.to_bits(), "{word}");
        }
    }
}
