//! A word that is wider than its box of fixed width AND height sticks out whole, as in any other box (#532).
//! Every character is 6px wide and every line 12px high, as with 10px Courier New in Chromium. The lines and their
//! starts are measured in Chromium 159.0.8154.6 at device scale 1 and 3, with `getClientRects` of each character.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::{node::Node, tags::Tag};
use std::ptr::null_mut;
use support::{mock_doc, MockDoc as Doc};

const LONG: &str = "extraordinary";
const BOX: &str = "width: 40px; height: 12px";

struct Case {
    name: &'static str,
    style: &'static str,
    text: &'static str,
    /// Each line and where it starts, from the left edge of the content box. Line n starts at n x 12px.
    lines: &'static [(&'static str, f32)],
    /// How wide and high a scroll container of 20 x 10px says its content is.
    scrolls: (f32, f32),
}

const CASES: &[Case] = &[
    Case { name: "one word", style: BOX, text: LONG, lines: &[(LONG, 0.)], scrolls: (78., 12.) },
    Case {
        name: "the second word is too wide", style: BOX, text: "a extraordinary",
        lines: &[("a", 0.), (LONG, 0.)], scrolls: (78., 24.),
    },
    Case {
        name: "the first word is too wide", style: BOX, text: "extraordinary a",
        lines: &[(LONG, 0.), ("a", 0.)], scrolls: (78., 24.),
    },
    Case {
        name: "the word in the middle is too wide", style: BOX, text: "a extraordinary b",
        lines: &[("a", 0.), (LONG, 0.), ("b", 0.)], scrolls: (78., 36.),
    },
    Case {
        name: "a height for all three lines", style: "width: 40px; height: 36px", text: "a extraordinary b",
        lines: &[("a", 0.), (LONG, 0.), ("b", 0.)], scrolls: (78., 36.),
    },
    // The line that fits is aligned; the one that does not fit starts at the start edge.
    Case {
        name: "center", style: "width: 40px; height: 12px; text-align: center", text: "a extraordinary",
        lines: &[("a", 17.), (LONG, 0.)], scrolls: (78., 24.),
    },
    Case {
        name: "right", style: "width: 40px; height: 12px; text-align: right", text: "a extraordinary",
        lines: &[("a", 34.), (LONG, 0.)], scrolls: (78., 24.),
    },
    Case {
        name: "right to left", style: "width: 40px; height: 12px; direction: rtl", text: "a extraordinary",
        lines: &[("a", 34.), (LONG, -38.)], scrolls: (40., 24.),
    },
    Case {
        name: "padding", style: "width: 50px; height: 22px; padding: 5px; box-sizing: border-box",
        text: "a extraordinary",
        lines: &[("a", 0.), (LONG, 0.)], scrolls: (83., 29.),
    },
    Case {
        name: "letter-spacing", style: "width: 34px; height: 12px; letter-spacing: 1px", text: "abcde",
        lines: &[("abcde", 0.)], scrolls: (35., 12.),
    },
];

/// These stay with the host: the core sends no pieces. Chromium draws them as the host does.
const BY_HOST: &[(&str, &str, &str)] = &[
    ("each word fits", BOX, "Mina Kim"),
    ("exactly as wide as its word", "width: 78px; height: 12px", LONG),
    ("the word may break", "width: 40px; height: 12px; overflow-wrap: anywhere", LONG),
    ("each character may break", "width: 40px; height: 12px; word-break: break-all", LONG),
    ("no line breaks", "width: 40px; height: 12px; white-space: nowrap", LONG),
];

struct Page { doc: Box<Doc>, scroller: *mut Node, text: *mut Node }

impl Page {
    unsafe fn new(style: &str, words: &str) -> Self {
        let mut doc = mock_doc();
        let root = doc.root;
        let scroller = doc.create_node(Tag::ScrollView);
        doc.insert_node(root, scroller, null_mut());
        doc.set_attr(scroller, "style", Some("overflow: scroll; width: 20px; height: 10px; flex-shrink: 0"));
        let text = doc.create_node(Tag::Text);
        doc.insert_node(scroller, text, null_mut());
        let style = format!("display: block; flex-shrink: 0; font-size: 10px; line-height: 12px; {style}");
        doc.set_attr(text, "style", Some(&style));
        doc.set_text(text, words);
        doc.commit(300., 100.);
        Self { doc, scroller, text }
    }

    unsafe fn write(&mut self, words: &str) {
        self.doc.set_text(self.text, words);
        self.doc.commit(300., 100.);
    }

    /// The text of each line that the core made, and where it starts.
    unsafe fn lines(&self) -> Vec<(String, f32, f32)> {
        let mut lines: Vec<(u32, String, f32, f32)> = Vec::new();
        for piece in (*self.text).text_fragments().iter().filter(|piece| !piece.text.trim().is_empty()) {
            match lines.last_mut() {
                Some((line, text, x, _)) if *line == piece.line => {
                    text.push_str(&piece.text);
                    *x = x.min(piece.frame.x);
                }
                _ => lines.push((piece.line, piece.text.clone(), piece.frame.x, piece.frame.y)),
            }
        }
        lines.into_iter().map(|(_, text, x, y)| (text.trim().to_owned(), x, y)).collect()
    }

    /// What is wrong with the lines of `case`, or with the size of the content in the scroll container.
    unsafe fn wrong(&self, case: &Case, scrolls: (f32, f32)) -> Option<String> {
        let lines = self.lines();
        let first = lines.first().map_or(0., |line| line.2);
        let same = lines.len() == case.lines.len()
            && lines.iter().zip(case.lines).enumerate().all(|(n, ((text, x, y), (want, at)))| {
                text == want && (x - at).abs() < 0.02 && (y - first - n as f32 * 12.).abs() < 0.02
            });
        let content = self.doc.node_scroll_metrics(self.scroller).0;
        let near = (content.0 - scrolls.0).abs() < 0.02 && (content.1 - scrolls.1).abs() < 0.02;
        (!same || !near)
            .then(|| format!("{}: {lines:?} in {content:?}, not {:?} in {scrolls:?}", case.name, case.lines))
    }
}

/// `overflow: hidden` breaks the same lines at the same places. It only cuts what is drawn outside, and gives the
/// scroll container nothing to scroll to.
#[test]
fn a_word_that_is_too_wide_is_not_cut() {
    let mut wrong = Vec::new();
    for case in CASES {
        unsafe {
            wrong.extend(Page::new(case.style, case.text).wrong(case, case.scrolls));
            let page = Page::new(&format!("{}; overflow: hidden", case.style), case.text);
            let frame = page.doc.node_rect(page.text);
            wrong.extend(page.wrong(case, (frame.w, frame.h)).map(|what| format!("hidden, {what}")));
        }
    }
    assert!(wrong.is_empty(), "{} of {}:\n{}", wrong.len(), 2 * CASES.len(), wrong.join("\n"));
}

/// The same after any text before it: one that fits, one that does not, and none.
#[test]
fn a_new_text_is_drawn_as_the_first_one() {
    let mut wrong = Vec::new();
    for case in CASES {
        for old in ["", "a", "incomprehensibilities b"] {
            unsafe {
                let mut page = Page::new(case.style, old);
                page.write(case.text);
                wrong.extend(page.wrong(case, case.scrolls).map(|what| format!("after {old:?}: {what}")));
            }
        }
    }
    assert!(wrong.is_empty(), "{} of {}:\n{}", wrong.len(), 3 * CASES.len(), wrong.join("\n"));
}

/// The control: it is green before the repair too.
#[test]
fn a_text_whose_words_fit_or_may_break_stays_with_the_host() {
    for (name, style, text) in BY_HOST {
        unsafe {
            assert!(Page::new(style, text).lines().is_empty(), "{name}");
            let mut page = Page::new(style, "a");
            page.write(text);
            assert!(page.lines().is_empty(), "{name}, as a new text");
        }
    }
}
