//! `text-align` in both directions: `left` and `right` name a side, `start` and `end` follow the direction (#521).
//!
//! The sides are where Chromium 159.0.8154.6 draws the ink in a 200px box. Latin and Hebrew letters, a text, a
//! paragraph with an inline box, an `input` and a `textarea` all give this table. So does a value from a parent,
//! also from one that reads the other way: what is inherited is the word, not the side. A field takes the word of its
//! parent only with `text-align: inherit`. Else the style sheet of the browser gives it `start`.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;

use bake_core::doc::{Doc, HostCallbacks};
use bake_core::node::Node;
use bake_core::style::AppliedTextMeta;
use bake_core::style_keys::{StyleKey, UNIT_POINT, UNIT_UNSET};
use bake_core::tags::{Tag, VIEW_KIND_TEXTAREA};
use bake_host::{HostCall, MockViewId};
use std::{ffi::c_void, ptr::null_mut};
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
    row("start", 0.25, [Left, Right]),
    row("center", 1., [Center, Center]),
    row("right", 2.5, [Right, Right]),
    row("end", 2.25, [Right, Left]),
    Row { justify: true, ..row("justify", 3., [Left, Right]) },
    row("left", 0.5, [Left, Left]),
];
const START: &Row = &ROWS[0];
const DIRECTIONS: [&str; 2] = ["ltr", "rtl"];

const KINDS: [&str; 3] = ["text", "paragraph with an inline box", "field"];
const CSS: &str = "body { margin: 0 } .ltr { direction: ltr } .rtl { direction: rtl } .p { width: 200px } .i { width: 200px }
    .b { display: inline-block; width: 10px; height: 10px } .lines { display: inline-block; white-space: pre }
    .start { text-align: start } .center { text-align: center } .right { text-align: right } .end { text-align: end }
    .justify { text-align: justify } .left { text-align: left } .inherit { text-align: inherit } .unset { text-align: unset }
    .match { text-align: match-parent }";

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
    page_with(CSS, 400., parent_class, own_class)
}

unsafe fn page_with(css: &str, width: f32, parent_class: &str, own_class: &str) -> Page {
    let mut doc = mock_doc();
    doc.load_stylesheet(css);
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
    doc.commit(width, 400.);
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

/// What the host draws for the paragraph: the pieces and their places.
unsafe fn drawn(page: &Page) -> Vec<u32> {
    page.doc.host.paint[&MockViewId((*page.kids[1]).view as usize)].clone()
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
            if got != want || usize::from(sent_direction) != direction || (text_align == 3) != (row.justify && kid != 2) {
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

/// A field without a word is `start`, whatever its parent says, also where no stylesheet is.
#[test]
fn a_field_alone_takes_no_word_of_its_parent() {
    let mut wrong = vec![];
    let older = [0., 1., 2., 3.].map(|number| ("number of older JavaScript", number));
    let words: Vec<(&str, f64)> = ROWS.iter().map(|row| (row.word, row.number)).chain(older).collect();
    for &(word, number) in &words {
        for (d, side) in [0u8, 2].into_iter().enumerate() {
            unsafe {
                let mut doc = mock_doc();
                let (parent, field) = (doc.create_node(Tag::View), doc.create_node(Tag::TextInput));
                doc.set_style(parent, StyleKey::TextAlign, number, UNIT_POINT);
                doc.set_style(parent, StyleKey::Direction, d as f64, UNIT_POINT);
                let root = doc.root;
                doc.insert_node(root, parent, null_mut());
                doc.insert_node(parent, field, null_mut());
                doc.commit(400., 400.);
                let runs = doc.host.views[&MockViewId((*field).view as usize)].text_runs.as_ref().unwrap();
                let got = (runs.text_align, (*field).computed.inherited.text_align);
                if got != (0, side) {
                    wrong.push(format!("{} below {word} {number}: {got:?}", DIRECTIONS[d]));
                }
            }
        }
    }
    report(&wrong, words.len() * 2);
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
        for (number, unit, want) in [(0.5, UNIT_POINT, Left), (2.5, UNIT_POINT, Right), (0., UNIT_UNSET, Left), (0.25, UNIT_POINT, Right)] {
            page.doc.set_style(page.kids[0], StyleKey::TextAlign, number, unit);
            page.doc.commit(400., 400.);
            let (text_align, direction) = sent(&page, 0);
            assert_eq!(side_of(text_align, direction), want, "{number} {unit}");
        }
    }
}

/// An update from before the new numbers can run in a new app. It sends 0 for `left` and `start`, and 2 for `right` and
/// `end`. In rtl these are two sides, so each place keeps the one it had: a text stands at the start or the end, a
/// paragraph that the core places has 2 on the right. Of a field the core has the side that macOS and Windows read,
/// and its own number for iOS and Android, which have put it on different sides.
#[test]
fn the_numbers_of_an_older_bundle_keep_their_sides() {
    for (direction, start, field) in [(0u8, Left, [0, 1, 2, 0]), (1, Right, [5, 1, 4, 0])] {
        for number in 0..4u8 {
            for from in ["the element", "the parent", "the parent, with inherit", "the parent, with unset"] {
                let inherits = from.contains("with");
                unsafe {
                    let own = from.split("with ").nth(1).unwrap_or("");
                    let mut page = page(DIRECTIONS[usize::from(direction)], own);
                    let nodes = if from == "the element" { page.kids.to_vec() } else { vec![page.parent] };
                    for node in nodes {
                        page.doc.set_style(node, StyleKey::TextAlign, f64::from(number), UNIT_POINT);
                    }
                    page.doc.commit(400., 400.);
                    let case = format!("{number} of {from}, {}", DIRECTIONS[usize::from(direction)]);
                    assert_eq!(sent(&page, 0), (number, direction), "text, {case}");
                    assert_eq!(placed_side(&page), [start, Center, Right, start][usize::from(number)], "paragraph, {case}");
                    if inherits || from == "the element" {
                        assert_eq!(sent(&page, 2), (field[usize::from(number)], direction), "field, {case}");
                        assert_eq!((*page.kids[2]).computed.inherited.text_align, number, "side of the field, {case}");
                    }
                }
            }
        }
    }
}

/// The core places a paragraph with an inline box itself: without a word, and with a number of an older bundle over a
/// word of the stylesheet. In rtl its 0 can be `left` or `start`, and stays on the left where the stylesheet put it.
#[test]
fn a_paragraph_with_an_inline_box_takes_its_side_from_all_its_styles() {
    for (d, start) in [Left, Right].into_iter().enumerate() {
        let direction = DIRECTIONS[d];
        unsafe {
            assert_eq!(placed_side(&page(direction, "")), start, "no word, {direction}");
            assert_eq!(placed_side(&page("", &format!("{direction} justify"))), start, "justify of the stylesheet, {direction}");
            for below in ["", "start", "left", "right", "end", "center", "justify"] {
                let zero = if matches!(below, "left" | "end") { Left } else { start };
                for (number, want) in [(0., zero), (0.25, start), (0.5, Left), (1., Center), (2., Right), (3., start)] {
                    let mut page = page(direction, below);
                    page.doc.set_style(page.kids[1], StyleKey::TextAlign, number, UNIT_POINT);
                    page.doc.commit(400., 400.);
                    assert_eq!(placed_side(&page), want, "{number} over {below:?}, {direction}");
                }
            }
        }
    }
}

/// A word that moves no text sends none. In ltr `left` and `start` are one side, and in rtl `right` and `start`. (A new
/// class of its own sends a text again, whatever it says.)
#[test]
fn a_word_on_the_same_side_sends_no_text() {
    for (direction, same) in [("ltr", ["left", "start"]), ("ltr", ["right", "end"]), ("rtl", ["right", "start"]), ("rtl", ["left", "end"])] {
        for (by_class, on_parent) in [(false, true), (false, false), (true, true)] {
            unsafe {
                let mut page = page(direction, "");
                let mut nodes = page.kids.to_vec();
                for _ in 0..8 {
                    let text = page.doc.create_node(Tag::Text);
                    page.doc.set_text(text, "words");
                    page.doc.insert_node(page.parent, text, null_mut());
                    nodes.push(text);
                }
                if on_parent {
                    nodes = vec![page.parent];
                }
                let mut texts = |word: &str| {
                    for &node in &nodes {
                        if by_class {
                            page.doc.set_class_list(node, &format!("p {direction} {word}"));
                        } else {
                            let number = ROWS.iter().find(|row| row.word == word).unwrap().number;
                            page.doc.set_style(node, StyleKey::TextAlign, number, UNIT_POINT);
                        }
                    }
                    page.doc.host.calls.clear();
                    page.doc.commit(400., 400.);
                    page.doc.host.calls.iter().filter(|call| matches!(call, HostCall::SetText { .. })).count()
                };
                texts("center");
                assert!(texts(same[0]) >= 9, "SETUP: a new side sends the texts");
                for word in [same[1], same[0], same[1]] {
                    assert_eq!(texts(word), 0, "{word}, {direction}, by a class: {by_class}, on the parent: {on_parent}");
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

/// `match-parent` below an older 0 or 2 makes a side of it, and the child keeps the number: each place has always given it
/// its own side, which a `left` or a `right` of today would not (#1729).
#[test]
fn match_parent_keeps_a_number_of_an_older_bundle() {
    // Of the parent in rtl, and what a text, a paragraph and a field of a child in rtl have then.
    for (number, text, paragraph, field) in [(0., 2, Right, 4), (2., 0, Left, 5)] {
        for below in ["rtl match", "rtl match-above"] {
            unsafe {
                let mut page = page("rtl", below);
                if below == "rtl match-above" {
                    // The word goes through an element that has it from `match-parent`.
                    let between = page.doc.create_node(Tag::View);
                    page.doc.set_class_list(between, "match");
                    page.doc.insert_node(page.parent, between, null_mut());
                    for kid in page.kids {
                        page.doc.insert_node(between, kid, null_mut());
                        page.doc.set_class_list(kid, "i rtl inherit");
                    }
                }
                page.doc.set_style(page.parent, StyleKey::TextAlign, number, UNIT_POINT);
                page.doc.commit(400., 400.);
                assert_eq!(sent(&page, 0), (text, 1), "text, {number}, {below}");
                assert_eq!(placed_side(&page), paragraph, "paragraph, {number}, {below}");
                assert_eq!(sent(&page, 2), (field, 1), "field, {number}, {below}");
            }
        }
    }
}

/// The same below a parent that reads left to right. `match-parent` makes the right side of both words there, but an rtl child
/// has always stood on the other one, and an older bundle moves nothing.
#[test]
fn match_parent_in_ltr_keeps_a_number_of_an_older_bundle() {
    for (number, text, field) in [(0., 0, 5), (2., 2, 4)] {
        unsafe {
            let mut page = page("ltr", "rtl match");
            page.doc.set_style(page.parent, StyleKey::TextAlign, number, UNIT_POINT);
            page.doc.commit(400., 400.);
            assert_eq!(sent(&page, 0), (text, 1), "text, {number}");
            assert_eq!(sent(&page, 2), (field, 1), "field, {number}");
        }
    }
}

/// A field that reads left to right below such a parent has followed the language of the device on iOS and Android. It gets the
/// numbers that say so, and a text the ones it always had.
#[test]
fn match_parent_keeps_the_old_number_for_a_field_that_reads_left_to_right() {
    for (number, text, field) in [(0., 2, 4), (2., 0, 5)] {
        for through_another in [false, true] {
            unsafe {
                let mut page = page("rtl", "ltr match");
                if through_another {
                    let between = page.doc.create_node(Tag::View);
                    page.doc.set_class_list(between, "ltr match");
                    page.doc.insert_node(page.parent, between, null_mut());
                    for kid in page.kids {
                        page.doc.insert_node(between, kid, null_mut());
                        page.doc.set_class_list(kid, "i inherit");
                    }
                }
                page.doc.set_style(page.parent, StyleKey::TextAlign, number, UNIT_POINT);
                page.doc.commit(400., 400.);
                assert_eq!(sent(&page, 0), (text, 0), "text, {number}, {through_another}");
                assert_eq!(sent(&page, 2), (field, 0), "field, {number}, {through_another}");
            }
        }
    }
}

/// A style object that has another word for the side on which all stands makes no call at all: nothing is there to commit.
#[test]
fn another_word_for_the_same_side_makes_no_call() {
    for (direction, words) in [("ltr", [0.5, 0.25, 0.5]), ("ltr", [2.5, 2.25, 2.5]), ("rtl", [2.5, 0.25, 2.5]), ("rtl", [0.5, 2.25, 0.5])] {
        for on_parent in [false, true] {
            unsafe {
                let mut page = page(direction, "");
                let nodes = if on_parent { vec![page.parent] } else { page.kids.to_vec() };
                for (at, word) in words.into_iter().enumerate() {
                    for &node in &nodes {
                        page.doc.set_style(node, StyleKey::TextAlign, word, UNIT_POINT);
                    }
                    page.doc.host.calls.clear();
                    page.doc.commit(400., 400.);
                    let calls = page.doc.host.calls.len();
                    assert!(at == 0 || calls == 0, "{calls} calls for {word} in {direction}, on the parent: {on_parent}");
                }
            }
        }
    }
}

/// A word moves nothing either where what reads the other way has a word of its own, and where no text is.
#[test]
fn a_word_that_reaches_no_text_makes_no_call() {
    // The direction and the class of the parent, the class of its children, and a word that is another side for some box.
    for (parent, kids, from, to) in [
        ("ltr", "rtl left", 0.5, 0.25),
        ("ltr", "rtl center", 2.5, 2.25),
        // `match-parent` takes the side of the parent, which is the same.
        ("ltr", "rtl match", 0.5, 0.25),
        ("rtl", "ltr match", 2.5, 0.25),
        ("rtl", "ltr end", 0.5, 0.25),
    ] {
        unsafe {
            let mut page = page(parent, kids);
            // A text that takes no word of its parent can hold one that reads the other way.
            let inner = page.doc.create_node(Tag::View);
            page.doc.set_class_list(inner, &format!("{parent} rtl"));
            page.doc.insert_node(page.parent, inner, null_mut());
            page.doc.set_style(page.parent, StyleKey::TextAlign, from, UNIT_POINT);
            page.doc.commit(400., 400.);
            let before = (sent(&page, 0), sent(&page, 2), drawn(&page));
            page.doc.host.calls.clear();
            page.doc.set_style(page.parent, StyleKey::TextAlign, to, UNIT_POINT);
            page.doc.commit(400., 400.);
            assert_eq!(page.doc.host.calls.len(), 0, "{kids} in {parent}, {from} to {to}");
            page.doc.replace_stylesheet(&format!("{CSS} .other {{ color: red }}"));
            page.doc.commit(400., 400.);
            assert_eq!((sent(&page, 0), sent(&page, 2), drawn(&page)), before, "{kids} in {parent}, {from} to {to}, later");
        }
    }
}

/// The same without a stylesheet: a field takes no word of its parent, nor does what has one in its style object.
#[test]
fn a_style_object_alone_that_reaches_no_text_makes_no_call() {
    for (tag, own) in [(Tag::TextInput, None), (Tag::TextInput, Some(1.)), (Tag::Text, Some(2.5)), (Tag::Text, Some(2.))] {
        unsafe {
            let mut doc = mock_doc();
            let (root, parent, kid) = (doc.root, doc.create_node(Tag::View), doc.create_node(tag));
            if tag == Tag::Text {
                doc.set_text(kid, "words");
            }
            doc.set_style(parent, StyleKey::TextAlign, 0.5, UNIT_POINT);
            doc.set_style(kid, StyleKey::Direction, 1., UNIT_POINT);
            if let Some(own) = own {
                doc.set_style(kid, StyleKey::TextAlign, own, UNIT_POINT);
            }
            doc.insert_node(root, parent, null_mut());
            doc.insert_node(parent, kid, null_mut());
            doc.commit(400., 400.);
            doc.host.calls.clear();
            for word in [0.25, 0.5] {
                doc.set_style(parent, StyleKey::TextAlign, word, UNIT_POINT);
                doc.commit(400., 400.);
                assert_eq!(doc.host.calls.len(), 0, "{tag:?} with {own:?}, {word}");
            }
        }
    }
}

/// `match-parent` below a box that gets another side takes that side, also where the word alone would leave it.
#[test]
fn match_parent_follows_a_box_that_gets_another_side() {
    for (kids, from, to, want) in [("ltr match", 0.5, 0.25, (2, 0)), ("rtl match", 0.5, 0.25, (0, 1)), ("ltr match", 2.25, 2.5, (2, 0))] {
        unsafe {
            let mut page = page("rtl", kids);
            for word in [from, to] {
                page.doc.set_style(page.parent, StyleKey::TextAlign, word, UNIT_POINT);
                page.doc.commit(400., 400.);
            }
            assert_eq!(sent(&page, 0), want, "{kids}, {from} to {to}");
        }
    }
}

/// A text in a box that got its side without a call stands there from the start.
#[test]
fn a_text_that_comes_into_an_empty_box_finds_the_word() {
    unsafe {
        let mut page = page("rtl", "");
        let empty = page.doc.create_node(Tag::View);
        let root = page.doc.root;
        page.doc.set_class_list(empty, "rtl");
        page.doc.set_style(empty, StyleKey::TextAlign, 0.25, UNIT_POINT);
        page.doc.insert_node(root, empty, null_mut());
        page.doc.commit(400., 400.);
        page.doc.host.calls.clear();
        page.doc.set_style(empty, StyleKey::TextAlign, 0.5, UNIT_POINT);
        page.doc.commit(400., 400.);
        assert_eq!(page.doc.host.calls.len(), 0);
        let text = page.doc.create_node(Tag::Text);
        page.doc.set_text(text, "words");
        page.doc.insert_node(empty, text, null_mut());
        page.doc.commit(400., 400.);
        page.kids[0] = text;
        assert_eq!(sent(&page, 0), (2, 1), "left");
    }
}

/// The word that made no call counts as soon as something reads the other way, as in a page that had it from the start.
#[test]
fn a_word_that_made_no_call_counts_later() {
    type Later = unsafe fn(&mut Page);
    let changes: [(&str, Later); 6] = [
        ("the parent reads the other way", |page| unsafe { page.doc.set_class_list(page.parent, "p rtl") }),
        ("the parent reads the other way by its style", |page| unsafe {
            page.doc.set_style(page.parent, StyleKey::Direction, 1., UNIT_POINT);
        }),
        ("the children read the other way", |page| unsafe {
            for kid in page.kids {
                page.doc.set_class_list(kid, "i rtl inherit");
            }
        }),
        ("a child comes that reads the other way", |page| unsafe {
            let text = page.doc.create_node(Tag::Text);
            page.doc.set_text(text, "words");
            page.doc.set_class_list(text, "i rtl");
            page.doc.insert_node(page.parent, text, null_mut());
            page.kids[0] = text;
        }),
        ("a child goes away and comes back the other way", |page| unsafe {
            let (root, text) = (page.doc.root, page.kids[0]);
            page.doc.insert_node(root, text, null_mut());
            page.doc.commit(400., 400.);
            page.doc.set_class_list(text, "i rtl");
            page.doc.insert_node(page.parent, text, null_mut());
        }),
        ("a stylesheet turns all", |page| unsafe { page.doc.replace_stylesheet(&format!("{CSS} .p {{ direction: rtl }}")) }),
    ];
    for (what, later) in changes {
        for (from, to) in [(0.25, 0.5), (0.5, 0.25), (2.25, 2.5), (2.5, 2.25)] {
            unsafe {
                let with = |words: &[f64]| {
                    let mut page = page("ltr", "");
                    for &word in words {
                        page.doc.set_style(page.parent, StyleKey::TextAlign, word, UNIT_POINT);
                        page.doc.commit(400., 400.);
                    }
                    later(&mut page);
                    page.doc.commit(400., 400.);
                    (sent(&page, 0), sent(&page, 2), drawn(&page), (*page.kids[0]).computed.inherited.text_align)
                };
                let (held, new, before) = (with(&[from, to]), with(&[to]), with(&[from]));
                assert_ne!(new.3, before.3, "SETUP: the two words are two sides now, {what}, {from} to {to}");
                assert_eq!(held, new, "{what}, {from} to {to}");
            }
        }
    }
}

/// A container query restyles from its container on, which has the word of an element above it.
#[test]
fn a_new_word_above_a_container_counts_in_its_query() {
    const QUERY: &str = ".c { container-type: inline-size } @container (min-width: 300px) { .i { direction: rtl } }";
    for (from, to, want) in [(0.25, 0.5, 2), (0.5, 0.25, 0), (2.25, 2.5, 0), (2.5, 2.25, 2)] {
        unsafe {
            let mut page = page_with(&format!("{CSS} {QUERY}"), 400., "ltr", "");
            let (container, text) = (page.doc.create_node(Tag::View), page.doc.create_node(Tag::Text));
            page.doc.set_class_list(container, "c");
            page.doc.set_style(container, StyleKey::Width, 200., UNIT_POINT);
            page.doc.set_class_list(text, "i");
            page.doc.set_text(text, "words");
            page.doc.insert_node(container, text, null_mut());
            page.doc.insert_node(page.parent, container, null_mut());
            page.kids[0] = text;
            for word in [from, to] {
                page.doc.set_style(page.parent, StyleKey::TextAlign, word, UNIT_POINT);
                page.doc.commit(400., 400.);
            }
            assert_eq!(sent(&page, 0).1, 0, "SETUP: no query yet");
            page.doc.set_style(container, StyleKey::Width, 320., UNIT_POINT);
            page.doc.commit(400., 400.);
            assert_eq!(sent(&page, 0), (want, 1), "{from} to {to}");
        }
    }
}

/// The same where the container gets another width from a box beside it, so no style above it is new.
#[test]
fn a_new_word_above_a_container_counts_when_a_box_beside_it_changes() {
    const QUERY: &str = ".row { display: flex; flex-direction: row; width: 400px } .grow { flex-grow: 1 }
        .c { container-type: inline-size } @container (min-width: 300px) { .i { direction: rtl } }";
    for (from, to, want) in [(0.25, 0.5, 2), (0.5, 0.25, 0), (2.25, 2.5, 0), (2.5, 2.25, 2)] {
        unsafe {
            let mut page = page_with(&format!("{CSS} {QUERY}"), 400., "ltr", "");
            let [row, beside, between, container] = [("row", page.parent), ("", null_mut()), ("grow", null_mut()), ("c", null_mut())].map(|(class, parent)| {
                let node = page.doc.create_node(Tag::View);
                page.doc.set_class_list(node, class);
                if !parent.is_null() {
                    page.doc.insert_node(parent, node, null_mut());
                }
                node
            });
            let text = page.doc.create_node(Tag::Text);
            page.doc.set_class_list(text, "i");
            page.doc.set_text(text, "words");
            for (parent, node) in [(row, beside), (row, between), (between, container), (container, text)] {
                page.doc.insert_node(parent, node, null_mut());
            }
            page.kids[0] = text;
            page.doc.set_style(beside, StyleKey::Width, 200., UNIT_POINT);
            for word in [from, to] {
                page.doc.set_style(between, StyleKey::TextAlign, word, UNIT_POINT);
                page.doc.commit(400., 400.);
            }
            assert_eq!(sent(&page, 0).1, 0, "SETUP: no query yet");
            page.doc.set_style(beside, StyleKey::Width, 50., UNIT_POINT);
            page.doc.commit(400., 400.);
            assert_eq!(sent(&page, 0), (want, 1), "{from} to {to}");
        }
    }
}

/// A word below which something reads the other way is no other word for the same side: it moves that at once.
#[test]
fn a_word_moves_what_reads_the_other_way_below() {
    unsafe {
        let mut page = page("ltr", "");
        page.doc.set_style(page.parent, StyleKey::TextAlign, 0.5, UNIT_POINT);
        // Two levels down.
        let (between, deep) = (page.doc.create_node(Tag::View), page.doc.create_node(Tag::Text));
        page.doc.set_text(deep, "words");
        page.doc.set_class_list(deep, "i rtl");
        page.doc.insert_node(between, deep, null_mut());
        page.doc.insert_node(page.parent, between, null_mut());
        page.doc.commit(400., 400.);
        page.kids[0] = deep;
        assert_eq!(sent(&page, 0), (2, 1), "left");
        page.doc.set_style(page.parent, StyleKey::TextAlign, 0.25, UNIT_POINT);
        page.doc.commit(400., 400.);
        assert_eq!(sent(&page, 0), (0, 1), "start");
    }
}

/// An `<input>` has one line, and `justify` puts that at the start: to take it back sends nothing new.
#[test]
fn justify_of_an_input_is_its_start() {
    for direction in DIRECTIONS {
        unsafe {
            let mut page = page(direction, "");
            page.doc.set_style(page.kids[2], StyleKey::TextAlign, 3., UNIT_POINT);
            page.doc.commit(400., 400.);
            assert_eq!(sent(&page, 2).0, 0, "{direction}");
            page.doc.set_style(page.kids[2], StyleKey::TextAlign, 0., UNIT_UNSET);
            page.doc.host.calls.clear();
            page.doc.commit(400., 400.);
            let texts = page.doc.host.calls.iter().filter(|call| matches!(call, HostCall::SetText { .. })).count();
            assert_eq!(texts, 0, "{direction}");
        }
    }
}

/// A textarea is a field too.
#[test]
fn a_textarea_gets_the_number_of_a_field() {
    for (number, want) in [(0., 5), (2., 4), (0.25, 0), (0.5, 2)] {
        unsafe {
            let mut page = page("rtl", "");
            let area = page.doc.create_node(Tag::TextInput);
            page.doc.set_attr(area, "multiline", Some("true"));
            page.doc.insert_node(page.parent, area, null_mut());
            page.doc.set_style(area, StyleKey::TextAlign, number, UNIT_POINT);
            page.doc.commit(400., 400.);
            assert_eq!((*area).effective_view_kind(), VIEW_KIND_TEXTAREA, "SETUP");
            page.kids[0] = area;
            assert_eq!(sent(&page, 0), (want, 1), "{number}");
        }
    }
}

/// Below an older 0 only the stylesheet says where a paragraph stands, so a new class moves it, in the same commit. Also one
/// of the parent, whose word it takes.
#[test]
fn a_new_class_below_an_older_0_moves_a_paragraph() {
    // Which of the two has the 0, and which gets the class.
    for (zero_of_parent, class_of_parent) in [(false, false), (false, true), (true, true)] {
        unsafe {
            let mut page = page("rtl left", "");
            let node = |of_parent: bool| if of_parent { page.parent } else { page.kids[1] };
            let (zero, classed) = (node(zero_of_parent), node(class_of_parent));
            let class = |word: &str| if class_of_parent { format!("p rtl {word}") } else { format!("i {word}") };
            page.doc.set_style(zero, StyleKey::TextAlign, 0., UNIT_POINT);
            for (word, want) in [("left", Left), ("start", Right), ("left", Left)] {
                page.doc.set_class_list(classed, &class(word));
                page.doc.commit(400., 400.);
                // A paragraph that takes the 0 from its parent stands at the start: a style object is no `left` to a child.
                let want = if zero_of_parent { Right } else { want };
                assert_eq!(placed_side(&page), want, "{word}, the 0 of the parent: {zero_of_parent}, its class: {class_of_parent}");
            }
        }
    }
}

/// A commit in which no text moves and no host gets another number sends no text, whatever the side in the core does.
#[test]
fn a_change_that_moves_no_text_sends_none() {
    struct Case {
        what: &'static str,
        kid: &'static str,
        from: f64,
        to: Option<f64>,
    }
    let case = |what, kid, from, to| Case { what, kid, from, to };
    for Case { what, kid, from, to } in [
        case("an older 0 over the start of today", "", 0.25, Some(0.)),
        case("an older 0 is taken back", "", 0., None),
        case("the parent loses `left`, the child reads the other way", "ltr start", 0.5, None),
        case("the parent loses an older 2, the child reads the other way", "ltr start", 2., None),
        case("the parent loses `left`, the child has a word of its own", "left", 0.5, None),
        case("the parent goes from `end` to `right`, the child is centred", "center", 2.25, Some(2.5)),
    ] {
        unsafe {
            let mut page = page("rtl", kid);
            page.doc.set_style(page.parent, StyleKey::TextAlign, from, UNIT_POINT);
            page.doc.commit(400., 400.);
            let before = (sent(&page, 0), placed_side(&page), sent(&page, 2));
            page.doc.host.calls.clear();
            let (value, unit) = to.map_or((0., UNIT_UNSET), |to| (to, UNIT_POINT));
            page.doc.set_style(page.parent, StyleKey::TextAlign, value, unit);
            page.doc.commit(400., 400.);
            assert_eq!((sent(&page, 0), placed_side(&page), sent(&page, 2)), before, "SETUP: {what}");
            let texts = page.doc.host.calls.iter().filter(|call| matches!(call, HostCall::SetText { .. })).count();
            assert_eq!(texts, 0, "{what}");
        }
    }
}

/// A text in a line stands where its paragraph puts the line. Its own word and direction put nothing anywhere, so a new
/// word sends the paragraph only when that moves itself.
#[test]
fn a_word_of_a_text_in_a_line_sends_nothing() {
    unsafe fn calls(page: &mut Page) -> (usize, usize) {
        page.doc.host.calls.clear();
        page.doc.commit(400., 400.);
        let texts = page.doc.host.calls.iter().filter(|call| matches!(call, HostCall::SetText { .. })).count();
        (texts, page.doc.host.calls.len())
    }
    unsafe {
        // The word stands in an rtl text in an ltr line: `left` and `start` are two sides there and one in the paragraph.
        let mut of_parent = page("ltr", "");
        of_parent.doc.set_class_list(of_parent.word, "rtl");
        of_parent.doc.set_style(of_parent.parent, StyleKey::TextAlign, 0.5, UNIT_POINT);
        of_parent.doc.commit(400., 400.);
        of_parent.doc.set_style(of_parent.parent, StyleKey::TextAlign, 0.25, UNIT_POINT);
        assert_eq!(calls(&mut of_parent).0, 0, "of the parent");

        let mut own = page("ltr", "");
        own.doc.set_style(own.word, StyleKey::TextAlign, 2.5, UNIT_POINT);
        assert_eq!(calls(&mut own).0, 0, "its own");

        // An older 0 below a class: the stylesheet has another word then, and the side is the same.
        let mut older = page("ltr left", "");
        older.doc.set_style(older.parent, StyleKey::TextAlign, 0., UNIT_POINT);
        assert_eq!(calls(&mut older).0, 0, "an older 0 over a class");

        // The same change, for a box with a short and a long line. The core does not align the text of a box in a line
        // (Chromium does), so nothing moves here either.
        let with = |number| {
            let mut page = page("ltr", "");
            page.doc.set_class_list(page.inline_box, "lines rtl");
            page.doc.set_text(page.inline_box, "x\nwords");
            page.doc.set_style(page.parent, StyleKey::TextAlign, number, UNIT_POINT);
            page.doc.commit(400., 400.);
            page
        };
        let (mut in_box, new) = (with(0.5), with(0.25));
        in_box.doc.set_style(in_box.parent, StyleKey::TextAlign, 0.25, UNIT_POINT);
        assert_eq!(calls(&mut in_box).0, 0, "a box in the line");
        assert_eq!(drawn(&in_box), drawn(&new), "as in a new page");
    }
}

/// The same where the text in the line is restyled, by a word of the parent or a direction, also inside another text. The paragraph itself stays where it is.
#[test]
fn a_restyled_text_in_a_line_sends_nothing() {
    for (how, inside_another) in [("taken back", false), ("taken back", true), ("late", false), ("late", true)] {
        unsafe {
            let mut page = page("ltr", "");
            let mut part = page.word;
            if inside_another {
                part = page.doc.create_node(Tag::Text);
                page.doc.set_text(part, "more");
                page.doc.insert_node(page.word, part, null_mut());
            }
            page.doc.set_class_list(part, "rtl");
            page.doc.set_style(page.parent, StyleKey::TextAlign, 0.5, UNIT_POINT);
            page.doc.commit(400., 400.);
            let before = drawn(&page);
            page.doc.host.calls.clear();
            match how {
                "taken back" => page.doc.set_style(page.parent, StyleKey::TextAlign, 0., UNIT_UNSET),
                _ => {
                    page.doc.set_style(part, StyleKey::TextAlign, 2.5, UNIT_POINT);
                    page.doc.commit(400., 400.);
                    assert_eq!(page.doc.host.calls.len(), 0, "its own word, inside another: {inside_another}");
                    page.doc.set_attr(page.parent, "dir", Some("ltr"));
                }
            }
            page.doc.commit(400., 400.);
            let paragraph = MockViewId((*page.kids[1]).view as usize);
            let to_it = page.doc.host.calls.iter().filter(|call| matches!(call, HostCall::SetText { view, .. } if *view == paragraph)).count();
            assert_eq!(to_it, 0, "{how}, inside another: {inside_another}");
            assert_eq!(drawn(&page), before, "{how}, inside another: {inside_another}");
        }
    }
}

/// A paragraph with an older 0 of its own in rtl asks its stylesheet, which follows the parent. So a new number of the parent
/// moves it in the same commit.
#[test]
fn an_older_number_of_the_parent_moves_a_paragraph_with_an_older_0() {
    unsafe fn built(number: f64) -> Page {
        let mut page = page("ltr", "rtl");
        page.doc.set_style(page.kids[1], StyleKey::TextAlign, 0., UNIT_POINT);
        page.doc.set_style(page.parent, StyleKey::TextAlign, number, UNIT_POINT);
        page
    }
    for (from, to, side) in [(0., 2., Left), (2., 0., Right)] {
        unsafe {
            let (mut page, mut new) = (built(from), built(to));
            // No other text takes the number.
            for page in [&mut page, &mut new] {
                page.doc.set_style(page.kids[0], StyleKey::TextAlign, 1., UNIT_POINT);
                page.doc.commit(400., 400.);
            }
            page.doc.set_style(page.parent, StyleKey::TextAlign, to, UNIT_POINT);
            page.doc.commit(400., 400.);
            assert_eq!(placed_side(&page), side, "{from} to {to}");
            assert_eq!(drawn(&page), drawn(&new), "{from} to {to}, as in a new page");
        }
    }
}

/// A `.baked` file of an older build has older numbers, and a number of today on the same side is another one for the host.
#[test]
fn a_new_left_after_an_older_0_moves_a_text() {
    for (older, today, before, after) in [(0., 0.5, 0, 2), (2., 2.5, 2, 0)] {
        unsafe {
            let mut page = page("rtl", "");
            page.doc.set_style(page.parent, StyleKey::TextAlign, older, UNIT_POINT);
            page.doc.commit(400., 400.);
            assert_eq!(sent(&page, 0), (before, 1), "{older}");
            page.doc.set_style(page.parent, StyleKey::TextAlign, today, UNIT_POINT);
            page.doc.commit(400., 400.);
            assert_eq!(sent(&page, 0), (after, 1), "{older} to {today}");
        }
    }
}

/// The number of a paragraph that the core has placed says where the line stands. So another number for the same side sends
/// nothing, and the host still gets the side.
#[test]
fn an_older_2_over_a_right_of_the_stylesheet_sends_no_paragraph() {
    unsafe {
        let mut page = page("rtl right", "");
        page.doc.host.calls.clear();
        let before = (sent(&page, 1), drawn(&page));
        assert_eq!(side_of(before.0.0, before.0.1), Right, "SETUP");
        page.doc.set_style(page.kids[1], StyleKey::TextAlign, 2., UNIT_POINT);
        page.doc.commit(400., 400.);
        assert_eq!((sent(&page, 1), drawn(&page)), before);
        let texts = page.doc.host.calls.iter().filter(|call| matches!(call, HostCall::SetText { .. })).count();
        assert_eq!(texts, 0);
        for (number, want) in [(0.5, Left), (1., Center), (0.25, Right), (2.25, Left), (2.5, Right)] {
            page.doc.set_style(page.kids[1], StyleKey::TextAlign, number, UNIT_POINT);
            page.doc.commit(400., 400.);
            let (text_align, direction) = sent(&page, 1);
            assert_eq!((side_of(text_align, direction), placed_side(&page)), (want, want), "{number}");
        }
    }
}

/// The host draws a paragraph with a box in it from the pieces that the core placed. When its line goes to another side
/// the host gets the new places. A text that the host places is sent, for its number is new.
#[test]
fn a_paragraph_that_goes_to_another_side_sends_its_places() {
    for (direction, from, to) in
        [("rtl", 0.5, 0.25), ("rtl", 0.25, 0.5), ("rtl", 2.5, 2.25), ("ltr", 0.25, 2.5), ("ltr", 1., 2.25), ("rtl", 3., 1.)]
    {
        unsafe {
            let with = |number| {
                let mut page = page(direction, "");
                page.doc.set_style(page.parent, StyleKey::TextAlign, number, UNIT_POINT);
                page.doc.commit(400., 400.);
                page
            };
            let (mut page, new) = (with(from), with(to));
            let what = format!("{direction}, from {from} to {to}");
            let before = (placed_side(&page), drawn(&page));
            page.doc.host.calls.clear();
            page.doc.set_style(page.parent, StyleKey::TextAlign, to, UNIT_POINT);
            page.doc.commit(400., 400.);
            let sent_to = |kid: usize| {
                let of_kid = MockViewId((*page.kids[kid]).view as usize);
                page.doc.host.calls.iter().filter(|call| matches!(call, HostCall::SetText { view, .. } if *view == of_kid)).count()
            };
            assert_eq!(sent_to(0), 1, "{what}");
            assert!(placed_side(&page) != before.0 && drawn(&page) != before.1, "SETUP: the line moves, {what}");
            assert_eq!((placed_side(&page), drawn(&page)), (placed_side(&new), drawn(&new)), "as in a new page, {what}");
        }
    }
}

/// A change of the whole page sends only the texts that changed for the host. A text whose direction alone is new is one,
/// also when it was hidden in between: the host has what it has in a new page.
#[test]
fn a_new_direction_of_the_whole_page_reaches_every_text() {
    const OTHER: &str = ".ltr { direction: rtl } .rtl { direction: ltr }";
    const HIDDEN: &str = ".i { display: none }";
    let after = format!("{CSS} {OTHER}");
    let wide = format!("{CSS} @media (min-width: 600px) {{ {OTHER} }}");
    for direction in DIRECTIONS {
        for own in ["", "left", "right", "end", "center", "justify"] {
            for how in ["a stylesheet", "a stylesheet while hidden", "a media query"] {
                unsafe {
                    let by_width = how == "a media query";
                    let (css, width) = if by_width { (wide.as_str(), 700.) } else { (after.as_str(), 400.) };
                    let mut page = page_with(if by_width { &wide } else { CSS }, 400., direction, own);
                    let before = sent(&page, 0);
                    if how == "a stylesheet while hidden" {
                        page.doc.replace_stylesheet(&format!("{after} {HIDDEN}"));
                        page.doc.commit(400., 400.);
                    }
                    if !by_width {
                        page.doc.replace_stylesheet(css);
                    }
                    page.doc.commit(width, 400.);
                    let new = page_with(css, width, direction, own);
                    let all = |page: &Page| (sent(page, 0), sent(page, 1), sent(page, 2), placed_side(page));
                    assert_ne!(sent(&page, 0), before, "SETUP: {how}, {direction} {own:?}");
                    assert_eq!(all(&page), all(&new), "{how}, {direction} {own:?}");
                }
            }
        }
    }
}

/// A host behind the frozen C table gets no pieces and places the lines of a paragraph itself, so it needs the number.
#[test]
fn a_host_that_gets_no_pieces_gets_the_number_of_a_paragraph() {
    type Sent = Vec<(usize, u8)>;
    unsafe extern "C" fn create_view(ctx: *mut c_void, _kind: u32) -> *mut c_void {
        let (views, _) = &mut *ctx.cast::<(usize, Sent)>();
        *views += 1;
        std::ptr::without_provenance_mut(*views)
    }
    unsafe extern "C" fn set_text(ctx: *mut c_void, view: *mut c_void, _: *const u8, _: usize, meta: *const AppliedTextMeta) {
        (*ctx.cast::<(usize, Sent)>()).1.push((view.addr(), (*meta).text_align));
    }
    // An older bundle sends 0 and 2, which this host has always got as they are, whatever the stylesheet says.
    let classes = [("center", 1), ("right", 0), ("left", 2), ("end", 2), ("start", 0)].map(|(word, want)| (word, None, want));
    for (word, number, want) in classes.into_iter().chain([("right", Some(2.), 2), ("left", Some(0.), 0)]) {
        let mut host: (usize, Sent) = Default::default();
        unsafe {
            let table = HostCallbacks {
                ctx: (&raw mut host).cast(),
                create_view: Some(create_view),
                set_text: Some(set_text),
                ..Default::default()
            };
            let mut doc = Doc::new(table, std::ptr::dangling_mut());
            doc.load_stylesheet(CSS);
            let root = doc.root;
            let paragraph = doc.create_node(Tag::Text);
            doc.set_class_list(paragraph, &format!("i rtl {word}"));
            if let Some(number) = number {
                doc.set_style(paragraph, StyleKey::TextAlign, number, UNIT_POINT);
            }
            doc.insert_node(root, paragraph, null_mut());
            for (class, text) in [("", "words"), ("b", "x")] {
                let part = doc.create_node(Tag::Text);
                doc.set_class_list(part, class);
                doc.set_text(part, text);
                doc.insert_node(paragraph, part, null_mut());
            }
            doc.commit(400., 400.);
            let view = (*paragraph).view.addr();
            drop(doc);
            let of_paragraph: Vec<u8> = host.1.iter().filter(|sent| sent.0 == view).map(|sent| sent.1).collect();
            assert_eq!(of_paragraph, [want], "{word} {number:?}");
        }
    }
}

/// Two texts that meet inside a word of a joined script: the host gets the text whole, without pieces, and places its lines
/// itself. So it needs the number, and that of an older bundle as it is.
#[test]
fn a_paragraph_without_pieces_keeps_the_number_of_an_older_bundle() {
    for (word, number, want) in [("right", 2., 2), ("left", 0., 0), ("left", 2.5, 0), ("right", 0.5, 2)] {
        unsafe {
            let mut doc = mock_doc();
            doc.load_stylesheet(CSS);
            let root = doc.root;
            let paragraph = doc.create_node(Tag::Text);
            doc.set_class_list(paragraph, &format!("i rtl {word}"));
            doc.set_style(paragraph, StyleKey::TextAlign, number, UNIT_POINT);
            doc.insert_node(root, paragraph, null_mut());
            for text in ["\u{645}", "\u{62D}\u{645}\u{62F}"] {
                let part = doc.create_node(Tag::Text);
                doc.set_text(part, text);
                doc.insert_node(paragraph, part, null_mut());
            }
            doc.commit(400., 400.);
            let view = MockViewId((*paragraph).view as usize);
            assert!(doc.host.paint.get(&view).is_none_or(|pieces| pieces.is_empty()), "SETUP: no pieces");
            assert_eq!(doc.host.views[&view].text_runs.as_ref().unwrap().text_align, want, "{word} {number}");
        }
    }
}

/// A text with `display: flex` is no paragraph: each text in it has a box of its own, where the host places it.
#[test]
fn a_text_in_a_flex_text_is_no_part_of_a_paragraph() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(&format!("{CSS} .flex {{ display: flex }}"));
        let (root, outer, inner) = (doc.root, doc.create_node(Tag::Text), doc.create_node(Tag::Text));
        doc.set_class_list(outer, "p rtl flex");
        doc.insert_node(root, outer, null_mut());
        doc.set_class_list(inner, "i");
        doc.set_text(inner, "words");
        doc.insert_node(outer, inner, null_mut());
        for (number, want) in [(0.25, Right), (0.5, Left), (2.5, Right), (2.25, Left)] {
            doc.set_style(inner, StyleKey::TextAlign, number, UNIT_POINT);
            doc.commit(400., 400.);
            let runs = doc.host.views[&MockViewId((*inner).view as usize)].text_runs.as_ref().unwrap();
            assert_eq!(side_of(runs.text_align, runs.direction), want, "{number}");
        }
    }
}
