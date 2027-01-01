//! How wide a container is for its `@container` conditions when it stands in other boxes. What is in the container does not
//! count for them, and what is beside it does (CSS Containment 3 §3.2).
#![allow(unsafe_op_in_unsafe_fn)]

mod support;

use bake_core::{node::Node, tags::Tag};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const CHROMIUM: &str = include_str!("fixtures/container-rooms-chromium.txt");
const WIDTHS: [u32; 4] = [1, 25, 100, 200];
const BOXES: [&str; 4] = ["block", "ib", "flex", "if"];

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

/// For how many of `WIDTHS` a container in `around` is at least that wide: after the first commit, and after two more.
unsafe fn counts(css: &str, around: &[&str], text: &str, container: &str) -> [usize; 2] {
    let mut doc = mock_doc();
    doc.set_stylesheet("page", css);
    let mut node = doc.root;
    for (i, kind) in around.iter().enumerate() {
        node = add(&mut doc, node, kind, if i == 1 { text } else { "" });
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
    let (mut all, mut wrong) = (0, Vec::new());
    for row in CHROMIUM.lines().filter(|line| !line.starts_with("//!")) {
        let [outer, middle, between, answers] = row.split(" | ").collect::<Vec<_>>()[..] else { panic!("{row}") };
        let around: Vec<&str> = [outer, middle, between].into_iter().filter(|kind| !kind.is_empty()).collect();
        for (text, answers) in ["", "ends "].into_iter().zip(answers.split(' ')) {
            for (container, answer) in BOXES.into_iter().zip(answers.bytes()) {
                for more in ["", "; display: none", "; display: inline-block"] {
                    let rules = WIDTHS.iter().enumerate().map(|(i, width)| {
                        format!(" @container (min-width: {width}px) {{ .p{i} {{ color: red{more} }} }}")
                    });
                    let css = format!("body {{ margin: 0 }} #root {{ display: flex; flex-direction: column }} {styles}{}", rules.collect::<String>());
                    let now = unsafe { counts(&css, &around, text, container) };
                    all += 1;
                    if now != [usize::from(answer - b'0'); 2] {
                        wrong.push(format!("{around:?} {text:?} {container}{more}: {now:?}, in Chromium {}", answer - b'0'));
                    }
                }
            }
        }
    }
    assert!(all > 6_000, "SETUP: {all} pages");
    assert!(wrong.is_empty(), "{} of {all} wrong: {:#?}", wrong.len(), &wrong[..wrong.len().min(60)]);
}
