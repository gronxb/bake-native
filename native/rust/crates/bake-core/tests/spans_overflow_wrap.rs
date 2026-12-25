//! `overflow-wrap` for a text made of several texts, where the core breaks the lines: a word that is wider than its line is
//! cut, whether the value comes from the inline `style` of the parent, from a class or from the text itself.
//! The lines and widths are the ones of Chromium 159.0.8154.6 at device scale 1 and 3
//! (`docs/design/cut-words/spans.cjs`). Every character is 6px wide, as with 10px Courier New there.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;

use bake_core::node::Node;
use bake_core::style_keys::{StyleKey, UNIT_POINT, UNIT_UNSET};
use bake_core::tags::Tag;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const CHAR: f32 = 6.;
const LINE: f32 = 12.;
/// 6.2 characters.
const NARROW: f32 = 37.2;

struct Value {
    css: &'static str,
    /// Its number in the typed style.
    number: f64,
    lines: &'static [&'static str],
    /// The min-content width in characters.
    least: f32,
}

const VALUES: [Value; 3] = [
    Value { css: "normal", number: 0., lines: &["ab", "extraordinary", "cd"], least: 13. },
    Value { css: "break-word", number: 1., lines: &["ab", "extrao", "rdinar", "y cd"], least: 13. },
    Value { css: "anywhere", number: 2., lines: &["ab", "extrao", "rdinar", "y cd"], least: 1. },
];

/// Who has the value.
#[derive(Clone, Copy, Debug, PartialEq)]
enum From {
    ParentInline,
    ParentClass,
    TextClass,
    TextInline,
}
const FROM: [From; 4] = [From::ParentInline, From::ParentClass, From::TextClass, From::TextInline];

unsafe fn append(doc: &mut MockDoc, parent: *mut Node, tag: Tag, class: &str) -> *mut Node {
    let node = doc.create_node(tag);
    doc.set_class_list(node, class);
    doc.insert_node(parent, node, null_mut());
    node
}

/// "ab extraordinary cd", with a word over both texts.
unsafe fn spans(doc: &mut MockDoc, parent: *mut Node, class: &str) -> *mut Node {
    let node = append(doc, parent, Tag::Text, class);
    for part in ["ab extra", "ordinary cd"] {
        let span = append(doc, node, Tag::Text, "");
        doc.set_text(span, part);
    }
    node
}

unsafe fn document() -> Box<MockDoc> {
    let mut doc = mock_doc();
    doc.load_stylesheet(&format!(
        ".parent {{ font-size: 10px; line-height: 12px; align-self: flex-start }}
         .narrow {{ width: {NARROW}px }} .least {{ width: min-content }} .row {{ display: flex; flex-direction: row }}
         .chip {{ display: inline-block }}
         .normal {{ overflow-wrap: normal }} .break-word {{ overflow-wrap: break-word }} .anywhere {{ overflow-wrap: anywhere }}"
    ));
    doc
}

struct Page {
    doc: Box<MockDoc>,
    parent: *mut Node,
    text: *mut Node,
    width: &'static str,
}

impl Page {
    unsafe fn new(width: &'static str) -> Self {
        let mut doc = document();
        let root = doc.root;
        let parent = append(&mut doc, root, Tag::View, &format!("parent {width}"));
        let text = spans(&mut doc, parent, "");
        Self { doc, parent, text, width }
    }

    /// `None`: nobody says anything.
    unsafe fn set(&mut self, from: From, value: Option<&Value>) {
        let class = value.map_or("", |value| value.css);
        match from {
            From::ParentInline | From::TextInline => {
                let node = if from == From::ParentInline { self.parent } else { self.text };
                let (number, unit) = value.map_or((0., UNIT_UNSET), |value| (value.number, UNIT_POINT));
                self.doc.set_style(node, StyleKey::OverflowWrap, number, unit);
            }
            From::ParentClass => self.doc.set_class_list(self.parent, &format!("parent {} {class}", self.width)),
            From::TextClass => self.doc.set_class_list(self.text, class),
        }
        self.doc.commit(300., 200.);
    }

    unsafe fn lines(&self) -> Vec<String> {
        let mut lines: Vec<(u32, String)> = Vec::new();
        for piece in (*self.text).text_fragments() {
            match lines.last_mut() {
                Some((line, text)) if *line == piece.line => text.push_str(&piece.text),
                _ => lines.push((piece.line, piece.text.clone())),
            }
        }
        lines.into_iter().map(|(_, text)| text.trim().to_owned()).filter(|text| !text.is_empty()).collect()
    }
}

/// Sets each value after the one before, in a narrow parent and in one that is as narrow as its text.
unsafe fn check(from: From, steps: &[Option<&Value>], wrong: &mut Vec<String>) {
    let (mut narrow, mut least) = (Page::new("narrow"), Page::new("least"));
    let mut done = Vec::new();
    for &step in steps {
        done.push(step.map_or("nothing", |value| value.css));
        narrow.set(from, step);
        least.set(from, step);
        let expected = step.unwrap_or(&VALUES[0]);
        let (lines, height) = (narrow.lines(), narrow.doc.node_rect(narrow.text).h);
        if lines != expected.lines || height != expected.lines.len() as f32 * LINE {
            wrong.push(format!("{from:?}, {}: {lines:?}, {height}px high, not {:?}", done.join(" -> "), expected.lines));
        }
        let (width, expected) = (least.doc.node_rect(least.parent).w, expected.least * CHAR);
        if (width - expected).abs() > 0.02 {
            wrong.push(format!("{from:?}, {}: min-content {width}px, not {expected}px", done.join(" -> ")));
        }
    }
}

#[test]
fn a_word_over_two_texts_is_cut_whoever_has_the_value() {
    let mut wrong = Vec::new();
    for from in FROM {
        for value in &VALUES {
            unsafe { check(from, &[Some(value)], &mut wrong) };
        }
    }
    assert!(wrong.is_empty(), "{} wrong:\n{}", wrong.len(), wrong.join("\n"));
}

/// Each value after each other one, and back. "Nothing" is one of them.
#[test]
fn the_lines_follow_a_new_value() {
    let mut wrong = Vec::new();
    let all = [None, Some(&VALUES[0]), Some(&VALUES[1]), Some(&VALUES[2])];
    for who in FROM {
        for (i, &from) in all.iter().enumerate() {
            for (_, &to) in all.iter().enumerate().filter(|(j, _)| *j != i) {
                unsafe { check(who, &[from, to, from], &mut wrong) };
            }
        }
    }
    assert!(wrong.is_empty(), "{} wrong:\n{}", wrong.len(), wrong.join("\n"));
}

/// Only `anywhere` lets a flex item and an inline-block be narrower than the word. The other two values leave both
/// 13 characters wide, and there no word has to be cut.
#[test]
fn a_flex_item_and_an_inline_block_are_as_narrow_as_the_value_lets_them_be() {
    let mut wrong = Vec::new();
    for value in &VALUES {
        let (width, height) = if value.css == "anywhere" { (NARROW, 4. * LINE) } else { (13. * CHAR, 3. * LINE) };
        for kind in ["flex item", "inline-block"] {
            let frame = unsafe {
                let mut doc = document();
                let root = doc.root;
                let class = format!("parent narrow {}", value.css);
                let node = if kind == "flex item" {
                    let row = append(&mut doc, root, Tag::View, &format!("{class} row"));
                    spans(&mut doc, row, "")
                } else {
                    let text = append(&mut doc, root, Tag::Text, &class);
                    spans(&mut doc, text, "chip")
                };
                doc.commit(300., 200.);
                doc.node_layout_frame(node)
            };
            if (frame.w - width).abs() > 0.02 || frame.h != height {
                wrong.push(format!("{kind}, {}: {} x {}px, not {width} x {height}px", value.css, frame.w, frame.h));
            }
        }
    }
    assert!(wrong.is_empty(), "{} wrong:\n{}", wrong.len(), wrong.join("\n"));
}
