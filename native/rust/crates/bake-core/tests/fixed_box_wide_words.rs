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
    // The digits alone would fit, but the minus stays with them.
    Case { name: "a number with a minus", style: BOX, text: "-123456", lines: &[("-123456", 0.)], scrolls: (42., 12.) },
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
    ("a line may break after the dash", BOX, "abcde–fghij"),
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

/// Tabs are as wide as `tab-size` says, also when a word makes the core break the lines. "a", the tab and "b" are 3 characters
/// of 6px with a stop at each second one, and with a stop at each eighth one "b" has no room beside them.
#[test]
fn a_tab_keeps_its_size_when_the_core_breaks_the_lines() {
    unsafe {
        let words = "a\tb\nextraordinary";
        let style = |of_box: &str, tab: u8| format!("{of_box}; white-space: pre-wrap; tab-size: {tab}");
        let end = |page: &Page| {
            let pieces = (*page.text).text_fragments().iter();
            pieces.filter(|piece| piece.line == 0).map(|piece| piece.frame.x + piece.frame.w).fold(0., f32::max)
        };
        for of_box in ["width: 40px; height: 36px", "width: 40px"] {
            let two = Page::new(&style(of_box, 2), words);
            assert_eq!((end(&two), two.lines().len()), (18., 2), "{of_box}: {:?}", two.lines());
            // Only the size of the tab changes.
            let mut page = Page::new(&style(of_box, 8), words);
            assert_ne!(page.lines(), two.lines(), "SETUP: {of_box}");
            let new = format!("display: block; flex-shrink: 0; font-size: 10px; line-height: 12px; {}", style(of_box, 2));
            page.doc.set_attr(page.text, "style", Some(&new));
            page.doc.commit(300., 100.);
            assert_eq!(page.lines(), two.lines(), "{of_box}");
        }
    }
}

/// The control: no word is wider than its box, so the core sends no pieces.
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

/// Who breaks the lines: the core where a word is wider than the box, with the same pieces as in a box whose height
/// comes from its text, and the host where every word fits.
#[test]
fn the_core_places_a_text_in_a_fixed_box_only_when_a_word_is_wider() {
    let mut wrong = Vec::new();
    unsafe {
        for case in CASES {
            let parts = case.style.split("; ").filter(|part| !part.starts_with("height"));
            let auto = parts.collect::<Vec<_>>().join("; ");
            let (fixed, by_text) = (Page::new(case.style, case.text).lines(), Page::new(&auto, case.text).lines());
            assert!(!by_text.is_empty(), "SETUP: {auto}");
            if fixed != by_text {
                wrong.push(format!("{}: {fixed:?}, not {by_text:?}", case.name));
            }
        }
        for (width, by_core) in [(78., false), (78. - 1. / 64., true), (77., true), (200., false)] {
            let lines = Page::new(&format!("width: {width}px; height: 12px"), LONG).lines();
            if lines.is_empty() == by_core {
                wrong.push(format!("{width}px: {lines:?}"));
            }
        }
    }
    assert!(wrong.is_empty(), "\n{}", wrong.join("\n"));
}

/// The price of a row in large text: 7 characters of 0.6 x 29.12px are 122.3px, in a box of 96 x 22px. Chromium
/// starts it at the left edge though it is aligned to the right, and one can scroll to its end. At 15px it fits.
#[test]
fn a_price_in_large_text_is_drawn_whole() {
    unsafe {
        let price = |more: &str| {
            let style = format!("width: 96px; height: 22px; line-height: normal; text-align: right; {more}");
            let page = Page::new(&style, "$121.42");
            let lines: Vec<_> = page.lines().into_iter().map(|(text, x, _)| (text, x)).collect();
            (lines, page.doc.node_scroll_metrics(page.scroller).0.0)
        };
        assert_eq!(price("font-size: 15px"), (vec![], 96.), "it fits, and the host draws it");
        let whole = vec![("$121.42".to_owned(), 0.)];
        let (lines, width) = price("font-size: 29.12px");
        assert_eq!(lines, whole);
        assert!((width - 122.3).abs() < 0.5, "{width}");
        assert_eq!(price("font-size: 29.12px; overflow: hidden"), (whole, 96.));
    }
}

/// A new text runs no layout when its word starts or stops to be too wide, as long as nobody can scroll to the
/// part that sticks out: the box hides it, or it ends inside the box around it that scrolls.
#[test]
fn a_word_that_starts_or_stops_to_be_too_wide_runs_no_layout_where_nobody_scrolls_to_it() {
    for (name, style, around) in [
        ("hidden", "width: 40px; height: 12px; overflow: hidden", "width: 20px; height: 10px"),
        ("inside", BOX, "width: 200px; height: 100px"),
    ] {
        unsafe {
            let mut page = Page::new(style, "a");
            page.doc.set_attr(page.scroller, "style", Some(&format!("overflow: scroll; flex-shrink: 0; {around}")));
            page.doc.commit(300., 100.);
            let layouts = page.doc.layout_runs;
            for (text, pieces) in [(LONG, 1), ("b", 0), ("incomprehensible", 1), (LONG, 1), ("c", 0)] {
                page.write(text);
                assert_eq!(page.lines().len(), pieces, "{name}: {text}");
            }
            assert_eq!(page.doc.layout_runs, layouts, "{name}");
        }
    }
}

/// A scroll container of 20 x 10px around the box: what sticks out changes how far it scrolls.
#[test]
fn a_new_text_runs_one_layout_when_what_sticks_out_changes_the_range() {
    unsafe {
        let mut page = Page::new(BOX, "a");
        let same = "extraordinari";
        assert_eq!(same.len(), LONG.len(), "SETUP");
        for (text, layouts) in [("b", 0), (LONG, 1), (same, 0), (LONG, 0), ("incomprehensible", 1), ("c", 1), ("d", 0)] {
            let before = page.doc.layout_runs;
            page.write(text);
            assert_eq!(page.doc.layout_runs - before, layouts, "{text}");
            let new = Page::new(BOX, text);
            let range = |page: &Page| page.doc.node_scroll_metrics(page.scroller);
            assert_eq!((page.lines(), range(&page)), (new.lines(), range(&new)), "{text}");
        }
    }
}
