//! How the lines of a narrow text break when its parent says so in its inline `style` (#532): whether a word may be cut
//! is inherited, with a class on the text and without one, and the text follows a new value.
//! The lines and widths are the ones of Chromium 159.0.8154.6 at device scale 1 and 3
//! (`docs/design/narrow-text/inline-parent.cjs`). Every character is 6px wide, as with 10px Courier New there.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;

use bake_core::node::Node;
use bake_core::style_keys::{StyleKey, UNIT_POINT, UNIT_UNSET};
use bake_core::tags::Tag;
use std::ffi::c_void;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const CHAR: f32 = 6.;
const LINE: f32 = 12.;
/// The parent is 6.2 characters wide, or as narrow as its text lets it be.
const CSS: &str = "
.parent { font-size: 10px; line-height: 12px; align-self: flex-start; }
.narrow { width: 37.2px; }
.least { width: min-content; }
.red { color: red; }
";

struct Rule {
    name: &'static str,
    /// The property and its number in the typed style.
    inline: Option<(StyleKey, f64)>,
    lines: &'static [&'static str],
    /// The min-content width in characters.
    least: f32,
}

const RULES: [Rule; 4] = [
    Rule { name: "nothing", inline: None, lines: &["ab", "extraordinary", "cd"], least: 13. },
    Rule {
        name: "overflow-wrap: anywhere",
        inline: Some((StyleKey::OverflowWrap, 2.)),
        lines: &["ab", "extrao", "rdinar", "y cd"],
        least: 1.,
    },
    Rule {
        name: "word-break: break-all",
        inline: Some((StyleKey::WordBreak, 1.)),
        lines: &["ab ext", "raordi", "nary c", "d"],
        least: 1.,
    },
    Rule {
        name: "white-space: nowrap",
        inline: Some((StyleKey::WhiteSpace, 1.)),
        lines: &["ab extraordinary cd"],
        least: 19.,
    },
];

/// The host's font. The break opportunities that the core adds for `break-all` have no width.
unsafe extern "C" fn measure(
    _: *mut c_void, text: *const u8, len: usize, _: f32, _: u16, max_lines: u8, max_w: f32, w: *mut f32, h: *mut f32,
) {
    let text = std::str::from_utf8_unchecked(std::slice::from_raw_parts(text, len));
    let width = text.chars().filter(|c| *c != '\u{200B}').count() as f32 * CHAR;
    let lines = if max_w.is_finite() { (width / max_w).ceil().max(1.) } else { 1. };
    *w = width.min(max_w);
    *h = LINE * if max_lines > 0 { lines.min(f32::from(max_lines)) } else { lines };
}

unsafe fn append(doc: &mut MockDoc, parent: *mut Node, tag: Tag, class: &str, text: &str) -> *mut Node {
    let node = doc.create_node(tag);
    if !class.is_empty() {
        doc.set_class_list(node, class);
    }
    if !text.is_empty() {
        doc.set_text(node, text);
    }
    doc.insert_node(parent, node, null_mut());
    node
}

/// A text in its parent. `spans`: a word goes over two texts inside, and the core breaks the lines with every rule.
struct Page {
    doc: Box<MockDoc>,
    parent: *mut Node,
    text: *mut Node,
    spans: bool,
}

unsafe fn page(width: &str, class: &str, spans: bool) -> Page {
    let mut doc = mock_doc();
    doc.load_stylesheet(CSS);
    doc.hooks_mut().measure_text = Some(measure);
    let root = doc.root;
    let parent = append(&mut doc, root, Tag::View, &format!("parent {width}"), "");
    let text = append(&mut doc, parent, Tag::Text, class, if spans { "" } else { "ab extraordinary cd" });
    if spans {
        for part in ["ab extra", "ordinary cd"] {
            append(&mut doc, text, Tag::Text, "", part);
        }
    }
    Page { doc, parent, text, spans }
}

impl Page {
    unsafe fn set(&mut self, rule: &Rule) {
        for key in [StyleKey::OverflowWrap, StyleKey::WordBreak, StyleKey::WhiteSpace] {
            match rule.inline {
                Some((own, value)) if own == key => self.doc.set_style(self.parent, key, value, UNIT_POINT),
                _ => self.doc.set_style(self.parent, key, 0., UNIT_UNSET),
            }
        }
        self.doc.commit(300., 200.);
    }

    /// The lines the core placed. None of a text whose lines the host breaks.
    unsafe fn placed(&self) -> Vec<String> {
        let mut lines: Vec<(u32, String)> = Vec::new();
        for piece in (*self.text).text_fragments().iter().filter(|piece| !piece.text.is_empty()) {
            match lines.last_mut() {
                Some((line, text)) if *line == piece.line => text.push_str(&piece.text),
                _ => lines.push((piece.line, piece.text.clone())),
            }
        }
        lines.into_iter().map(|(_, text)| text.trim().to_owned()).filter(|text| !text.is_empty()).collect()
    }

    /// What differs from Chromium in the narrow parent.
    unsafe fn wrong_lines(&self, rule: &Rule) -> Option<String> {
        let height = self.doc.node_rect(self.text).h;
        // A host cuts words and keeps a text on one line itself, so it has to get the text without lines.
        let expected = if self.spans || rule.inline.is_none() { rule.lines } else { &[] };
        let placed = self.placed();
        (height != rule.lines.len() as f32 * LINE || placed != expected)
            .then(|| format!("{height}px high with the lines {placed:?}, not {} lines and {expected:?}", rule.lines.len()))
    }

    /// What differs from Chromium in the parent that is as narrow as its text.
    unsafe fn wrong_width(&self, rule: &Rule) -> Option<String> {
        let (width, expected) = (self.doc.node_rect(self.parent).w, rule.least * CHAR);
        ((width - expected).abs() > 0.02).then(|| format!("min-content {width}px, not {expected}px"))
    }
}

/// Runs `steps` in both parents, for a text with a class and without one, plain and in spans.
unsafe fn check(steps: &[&Rule], wrong: &mut Vec<String>) {
    for class in ["", "red"] {
        for spans in [false, true] {
            let (mut narrow, mut least) = (page("narrow", class, spans), page("least", class, spans));
            let mut done = Vec::new();
            for rule in steps {
                done.push(rule.name);
                narrow.set(rule);
                least.set(rule);
                for fault in [narrow.wrong_lines(rule), least.wrong_width(rule)].into_iter().flatten() {
                    wrong.push(format!("class {class:?}, spans {spans}, {}: {fault}", done.join(" -> ")));
                }
            }
        }
    }
}

#[test]
fn a_narrow_text_breaks_as_the_inline_style_of_its_parent_says() {
    let mut wrong = Vec::new();
    for rule in &RULES {
        unsafe { check(&[rule], &mut wrong) };
    }
    assert!(wrong.is_empty(), "{} wrong:\n{}", wrong.len(), wrong.join("\n"));
}

/// Each rule after each other one, and back.
#[test]
fn a_narrow_text_follows_a_new_inline_value_of_its_parent() {
    let mut wrong = Vec::new();
    for from in &RULES {
        for to in RULES.iter().filter(|to| to.name != from.name) {
            unsafe { check(&[from, to, from], &mut wrong) };
        }
    }
    assert!(wrong.is_empty(), "{} wrong:\n{}", wrong.len(), wrong.join("\n"));
}

/// A text with the line of each node in `marked`, in a paragraph that is as narrow as it can be.
struct Mixed {
    doc: Box<MockDoc>,
    text: *mut Node,
    marked: Vec<*mut Node>,
}

const MIXED_CSS: &str = "
.parent { font-size: 10px; line-height: 12px; align-self: flex-start; width: 1px; }
.w { white-space: normal; }
.n { white-space: nowrap; }
.box { display: inline-block; width: 10px; height: 10px; }
.cut { width: 37.2px; overflow-wrap: anywhere; }
";

impl Mixed {
    unsafe fn new(class: &str) -> Self {
        let mut doc = mock_doc();
        doc.load_stylesheet(MIXED_CSS);
        doc.hooks_mut().measure_text = Some(measure);
        let root = doc.root;
        let parent = append(&mut doc, root, Tag::View, &format!("parent {class}"), "");
        let text = append(&mut doc, parent, Tag::Text, "", "");
        Mixed { doc, text, marked: Vec::new() }
    }

    /// `inside` with a span of this `white-space` around it: "w", "n", or "-" for none.
    unsafe fn span(&mut self, parent: *mut Node, rule: char) -> *mut Node {
        if rule == '-' { parent } else { append(&mut self.doc, parent, Tag::Text, rule.encode_utf8(&mut [0; 4]), "") }
    }

    unsafe fn mark(&mut self, parent: *mut Node, class: &str, text: &str) {
        let node = append(&mut self.doc, parent, Tag::Text, class, text);
        self.marked.push(node);
    }

    /// The line that `node` ends on. One that starts with a space can start on the line before.
    unsafe fn line(&self, node: *mut Node) -> f32 {
        let (rect, text) = (self.doc.node_rect(node), self.doc.node_rect(self.text));
        ((rect.y + rect.h - text.y) / LINE).ceil() - 1.
    }

    /// 1: a line breaks between the first two, 2: between the next two, 3: both.
    unsafe fn breaks(&mut self) -> u32 {
        self.doc.commit(300., 200.);
        let lines: Vec<f32> = self.marked.iter().map(|&node| self.line(node)).collect();
        lines.windows(2).enumerate().map(|(i, pair)| u32::from(pair[1] > pair[0]) << i).sum()
    }
}

/// Chromium 159: `white-space` in `<O><L>aa</L>[box with B]<R>cc</R></O>`, each of them `normal` (w), `nowrap` (n) or without
/// a span (-). O is w, then n. The others go through "-wn", R fastest: a row for each O and L. `bake-text/tests/breaks.rs` has
/// the cases with a span around the box.
const NOWRAP_MIX: [&str; 6] = ["333333333", "333333333", "333333333", "000000000", "111111111", "000000000"];

#[test]
fn a_box_breaks_from_a_nowrap_text_where_chromium_breaks_it() {
    let mut wrong = Vec::new();
    let mut expected = NOWRAP_MIX.iter().flat_map(|row| row.chars());
    for o in "wn".chars() {
        for l in "-wn".chars() {
            for b in "-wn".chars() {
                for r in "-wn".chars() {
                    let found = unsafe {
                        let mut page = Mixed::new("");
                        let outer = page.span(page.text, o);
                        let left = page.span(outer, l);
                        page.mark(left, "", "aa");
                        page.mark(outer, &format!("box {b}"), "");
                        let right = page.span(outer, r);
                        page.mark(right, "", "cc");
                        page.breaks()
                    };
                    let expected = expected.next().unwrap();
                    if Some(found) != expected.to_digit(4) {
                        wrong.push(format!("{o}{l}{b}{r}: {found}, not {expected}"));
                    }
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{} wrong:\n{}", wrong.len(), wrong.join("\n"));
}

/// A `nowrap` text that starts with a space: Chromium breaks before it when the box stands in a text that wraps.
#[test]
fn a_nowrap_text_with_a_space_first_leaves_the_line_of_a_box() {
    for (outer, expected) in [('w', 1), ('n', 0)] {
        unsafe {
            let mut page = Mixed::new("");
            let outer_span = page.span(page.text, outer);
            page.mark(outer_span, "box", "");
            let text = page.span(outer_span, 'n');
            page.mark(text, "", " aa");
            assert_eq!(page.breaks(), expected, "in {outer}");
        }
    }
}

/// The example of the report: Chromium 159 gives abcdef / gh / ijklmn / opq, with the box after "gh".
#[test]
fn a_long_word_beside_a_box_is_cut_as_in_chromium() {
    unsafe {
        let mut page = Mixed::new("cut");
        let text = page.text;
        page.mark(text, "", "abcdefgh");
        page.mark(text, "box", "");
        page.mark(text, "", "ijklmnopq");
        page.doc.commit(300., 200.);
        let mut lines: Vec<(u32, String)> = Vec::new();
        for piece in (*text).text_fragments() {
            match lines.last_mut() {
                Some((line, text)) if *line == piece.line => text.push_str(&piece.text),
                _ => lines.push((piece.line, piece.text.clone())),
            }
        }
        let lines: Vec<&str> = lines.iter().map(|(_, text)| text.as_str()).collect();
        assert_eq!(lines, ["abcdef", "gh", "ijklmn", "opq"]);
        assert_eq!(page.line(page.marked[1]), 1.);
    }
}
