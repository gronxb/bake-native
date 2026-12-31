//! A word that is wider than its box of fixed width and height (#532, #1164). A new text there runs no layout, so nobody
//! measures its words: the host breaks the lines, and the first text of a box looks like any later one. Only in a box
//! without a width does the core break them. Every character is 6 px wide and every line 12 px high.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::{node::Node, tags::Tag};
use std::ptr::null_mut;
use support::{mock_doc, MockDoc as Doc};

const LONG: &str = "a extraordinary b";
const HIDDEN: &str = "width: 0; height: 12px; overflow: hidden";
const BOXES: [&str; 6] = [
    "width: 40px; height: 12px",
    "width: 100%; height: 12px",
    "width: 40px; height: 12px; -webkit-line-clamp: 1",
    "width: 40px; height: 12px; overflow: hidden",
    "width: 0; height: 12px",
    HIDDEN,
];

struct Page { doc: Box<Doc>, list: *mut Node, text: *mut Node }

unsafe fn node(doc: &mut Doc, parent: *mut Node, tag: Tag, style: &str) -> *mut Node {
    let n = doc.create_node(tag);
    doc.insert_node(parent, n, null_mut());
    doc.set_attr(n, "style", Some(style));
    n
}

fn style(of_box: &str) -> String {
    format!("display: block; font-size: 10px; line-height: 12px; flex-shrink: 0; {of_box}")
}

impl Page {
    /// A list 40 px wide and 30 px high that scrolls both ways, and the text in it.
    unsafe fn new(of_box: &str, words: &str) -> Self {
        let mut doc = mock_doc();
        let root = doc.root;
        let list = node(&mut doc, root, Tag::ScrollView, "overflow: scroll; width: 40px; height: 30px; flex-shrink: 0");
        let text = node(&mut doc, list, Tag::Text, &style(of_box));
        doc.set_text(text, words);
        doc.commit(300., 100.);
        Self { doc, list, text }
    }

    unsafe fn write(&mut self, words: &str) {
        self.doc.set_text(self.text, words);
        self.doc.commit(300., 100.);
    }

    /// The pieces that the core made, where they start, and how far the list scrolls.
    unsafe fn seen(&self) -> (Vec<(f32, f32, f32)>, (f32, f32)) {
        let pieces = (*self.text).text_fragments().iter().map(|piece| (piece.frame.x, piece.frame.y, piece.frame.w)).collect();
        (pieces, self.doc.node_scroll_metrics(self.list).1)
    }
}

/// The text before has a word that is too wide too, or none, or is empty.
#[test]
fn a_new_text_looks_and_scrolls_as_in_a_new_document() {
    let mut wrong = Vec::new();
    for of_box in BOXES {
        for old in ["", "a", "a b c d e f g h", "incomprehensible", LONG] {
            for new in ["", "b", "a b c d", "incomprehensibilities", LONG] {
                unsafe {
                    let mut page = Page::new(of_box, old);
                    // The second one is written after the first one was asked for its room.
                    page.write("b a");
                    page.write(new);
                    let (seen, want) = (page.seen(), Page::new(of_box, new).seen());
                    if seen != want {
                        wrong.push(format!("{of_box}: {old:?}, then {new:?}: {seen:?}, not {want:?}"));
                    }
                }
            }
        }
    }
    assert!(wrong.is_empty(), "\n{}", wrong.join("\n"));
}

#[test]
fn only_without_a_width_does_the_core_break_the_lines() {
    unsafe {
        for of_box in BOXES {
            let pieces = Page::new(of_box, LONG).seen().0.len();
            assert_eq!(pieces, if of_box.starts_with("width: 0") { 3 } else { 0 }, "{of_box}");
        }
        // The control: the height comes from the text, so a layout measures each new one.
        assert!(!Page::new("width: 40px", LONG).seen().0.is_empty());
    }
}

#[test]
fn a_box_whose_height_becomes_fixed_gives_its_lines_to_the_host() {
    unsafe {
        for (of_box, by_core) in [("width: 40px; height: 12px", false), ("width: 0; height: 12px", true)] {
            let auto = of_box.split(';').next().unwrap();
            let mut page = Page::new(auto, LONG);
            assert!(!page.seen().0.is_empty(), "SETUP: {auto}");
            for (style_of, core) in [(of_box, by_core), (auto, true), (of_box, by_core)] {
                page.doc.set_attr(page.text, "style", Some(&style(style_of)));
                page.doc.commit(300., 100.);
                assert_eq!(page.seen(), Page::new(style_of, LONG).seen(), "{style_of}");
                assert_eq!(!page.seen().0.is_empty(), core, "{style_of}");
            }
        }
    }
}

/// A price in a panel that is closed to a width of 0 runs no layout either, as long as it is as wide as before.
#[test]
fn a_price_in_a_box_without_width_runs_no_layout() {
    unsafe {
        for of_box in ["width: 0; height: 12px", HIDDEN] {
            let mut page = Page::new(of_box, "$100.00");
            let layouts = page.doc.layout_runs;
            for cents in 1..100 {
                let price = format!("$100.{cents:02}");
                page.write(&price);
                assert_eq!(page.seen(), Page::new(of_box, &price).seen(), "{of_box}: {price}");
            }
            assert_eq!(page.doc.layout_runs, layouts, "{of_box}");
        }
    }
}
