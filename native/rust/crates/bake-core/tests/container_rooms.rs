//! How wide a container is for its `@container` conditions when it stands in other boxes. What is in the container does not
//! count for them, and what is beside it does (CSS Containment 3 §3.2).
#![allow(unsafe_op_in_unsafe_fn)]

mod support;

use bake_core::{node::Node, tags::Tag};
use std::{collections::BTreeMap, ptr::null_mut};
use support::{MockDoc, mock_doc};

const CHROMIUM: &str = include_str!("fixtures/container-rooms-chromium.txt");
const WIDTHS: [u32; 4] = [1, 25, 100, 200];
const BOXES: [&str; 4] = ["block", "ib", "flex", "if"];
/// What stands before the container in the second box: a text, or a box with a text.
const TEXTS: [&str; 9] = ["", "ends ", "ends ends ends ends ", "t:ends ends ends ends", "t clip:ends", "t edge:a b", "t half:ends", "t c:ends", "t flex:ends ends"];

unsafe fn add(doc: &mut MockDoc, parent: *mut Node, kind: &str, text: &str) -> *mut Node {
    let (tag, class) = kind.split_once(' ').unwrap_or((kind, ""));
    let node = doc.create_node(if tag == "v" { Tag::View } else { Tag::Text });
    doc.set_class_list(node, class);
    doc.insert_node(parent, node, null_mut());
    if !text.is_empty() {
        let run = doc.create_node(Tag::Text);
        doc.set_attr(run, "data-bake-text", Some(""));
        doc.set_text(run, text);
        doc.insert_node(node, run, null_mut());
    }
    node
}

/// The text stands in the box of `around` with a `*`. For how many of `WIDTHS` a container in `around` is at least that wide: after the first commit, and after two more.
unsafe fn counts(css: &str, around: &[&str], text: &str, container: &str) -> [usize; 2] {
    let mut doc = mock_doc();
    doc.set_stylesheet("page", css);
    let mut node = doc.root;
    for kind in around {
        let (kind, here) = kind.strip_suffix('*').map_or((*kind, false), |kind| (kind, true));
        let (beside, words) = text.split_once(':').unwrap_or(("", text));
        node = add(&mut doc, node, kind, if here && beside.is_empty() { words } else { "" });
        if here && !beside.is_empty() {
            add(&mut doc, node, beside, words);
        }
    }
    node = add(&mut doc, node, &format!("t c {container}"), "");
    let parts = [0, 1, 2, 3].map(|i| add(&mut doc, node, &format!("t p{i}"), "w"));
    [1, 2].map(|commits| {
        for _ in 0..commits {
            doc.set_stylesheet("page", css);
            doc.commit(320., 480.);
        }
        parts.iter().filter(|&&part| (*part).computed.inherited.color == 0xffff_0000).count()
    })
}

/// The answers stay when the rule also changes the boxes in the container.
#[test]
fn a_container_in_other_boxes_is_as_wide_as_in_chromium() {
    let styles = CHROMIUM.lines().nth(1).unwrap().trim_start_matches("//! ");
    let (mut all, mut limits, mut wrong, mut kinds) = (0, 0, Vec::new(), BTreeMap::new());
    for row in CHROMIUM.lines().filter(|line| !line.starts_with("//!")) {
        let [outer, middle, between, answers] = row.split(" | ").collect::<Vec<_>>()[..] else { panic!("{row}") };
        let starred = format!("{middle}*");
        let around: Vec<&str> = outer.split(" + ").chain([&starred[..], between]).filter(|kind| !kind.is_empty()).collect();
        for (text, answers) in TEXTS.into_iter().zip(answers.split(' ')) {
            for (container, answer) in BOXES.into_iter().zip(answers.bytes()) {
                for more in ["", "; display: none", "; display: inline-block"] {
                    let rules = WIDTHS.iter().enumerate().map(|(i, width)| {
                        format!(" @container (min-width: {width}px) {{ .p{i} {{ color: red{more} }} }}")
                    });
                    let css = format!("body {{ margin: 0 }} #root {{ display: flex; flex-direction: column }} {styles}{}", rules.collect::<String>());
                    let now = unsafe { counts(&css, &around, text, container) };
                    all += 1;
                    if now != [usize::from(answer - b'0'); 2] && middle == "t out block" && outer.contains('+') {
                        limits += 1;
                    } else if now != [usize::from(answer - b'0'); 2] {
                        *kinds.entry((outer, middle)).or_insert(0) += 1;
                        wrong.push(format!("{around:?} {text:?} {container}{more}: {now:?}, in Chromium {}", answer - b'0'));
                    }
                }
            }
        }
    }
    assert!(all > 30_000, "SETUP: {all} pages");
    assert_eq!(limits, 24, "the layout fits a box out of the flow to its parent, CSS to its containing block");
    assert!(wrong.is_empty(), "{} of {all} wrong, by the first two boxes: {kinds:#?}\n{:#?}", wrong.len(), &wrong[..wrong.len().min(60)]);
}

/// Five small pages from random ones. The container that the last box asks is an item of a grid without width. Chromium gives
/// it the width of the word beside it, so the rule applies.
#[test]
fn a_container_beside_a_word_in_a_grid_without_width_is_as_wide_as_the_word() {
    let css = ".c { container-type: inline-size } .flex { display: flex } .grid { display: grid } .ib { display: inline-block } .narrow { width: 60px } @container (min-width: 1px) { .p { color: red } }";
    for (page, around) in [
        (830310, &[("t flex", "one two three four"), ("t c grid", " ends"), ("t c flex", "")][..]),
        (831383, &[("t ib", ""), ("t c grid", "ends "), ("t c grid", "")]),
        (849521, &[("t flex narrow", ""), ("t c grid", "\nwords\n"), ("t c flex", "")]),
        (849967, &[("t c flex narrow", ""), ("t c grid", "ends "), ("t c grid", " some words ")]),
        (852706, &[("t flex", ""), ("t c grid", "ends "), ("t c", "")]),
    ] {
        unsafe {
            let mut doc = mock_doc();
            doc.set_stylesheet("page", css);
            let mut node = doc.root;
            for (kind, text) in around.iter().chain(&[("t p", "words")]) {
                node = add(&mut doc, node, kind, text);
            }
            doc.commit(320., 480.);
            assert_eq!((*node).computed.inherited.color, 0xffff_0000, "{page}: {around:?}");
        }
    }
}

/// To measure a text is a call to the host. The layout alone measures four for each of these grids, whenever it runs on a
/// page that is too long for its cache. The widths beside the containers stay known.
#[test]
fn a_change_of_a_color_the_height_or_the_stylesheets_measures_no_text_for_the_containers() {
    let css = "#root { display: block } .grid { display: grid; grid-template-columns: auto auto } .c { container-type: inline-size } @container (min-width: 1px) { .p { color: red } }";
    for grids in [300, 3_000] {
        unsafe {
            let mut doc = mock_doc();
            doc.set_stylesheet("page", css);
            let (root, mut parts) = (doc.root, Vec::new());
            for i in 0..grids {
                let grid = add(&mut doc, root, "v grid", &format!("words {i} beside"));
                let container = add(&mut doc, grid, "v c", "");
                parts.push(add(&mut doc, container, "t p", "w"));
            }
            let mut measured = |change: &dyn Fn(&mut MockDoc), high: f32| {
                doc.host.calls.clear();
                change(&mut doc);
                doc.commit(320., high);
                doc.host.calls.iter().filter(|call| format!("{call:?}").starts_with("MeasureText")).count()
            };
            let first = measured(&|_| (), 480.);
            let after = [measured(&|doc| doc.set_class_list(parts[9], "p q"), 480.), measured(&|_| (), 400.), measured(&|doc| doc.set_stylesheet("more", ".q { color: blue }"), 400.)];
            assert!(grids == 3_000 || first <= 4 * grids + 5, "the first screen of a short page: {first}");
            let layout = if grids == 300 { [0, 0, 1_203] } else { [0, 12_000, 12_003] };
            assert!(after.iter().zip(layout).all(|(all, layout)| *all <= layout), "{grids}: {after:?}, the layout alone {layout:?}");
        }
    }
}
