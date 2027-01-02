//! Another `display` changes which spaces a text draws, while no text of the app changes. The host must draw the words that
//! a page has which opens with that `display`, and get them only when they are other ones than before.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;

use bake_core::{node::Node, style_keys::StyleKey, tags::Tag};
use bake_host::{HostCall, MockViewId, OwnedTextRuns};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const CSS: &str = ".line { display: block } .icon { width: 10px; height: 10px }
    .in { display: inline-flex } .ib { display: inline-block } .fl { display: flex } .no { display: none }
    .show { display: none } @media (min-width: 400px) { .up, .show { display: inline-flex } }";
const INLINE_FLEX: f64 = 6.;

#[derive(Clone)]
struct El {
    tag: Tag,
    /// Empty: a text without an element of its own.
    class: &'static str,
    text: &'static str,
    kids: Vec<El>,
}

fn run(text: &'static str) -> El {
    El { tag: Tag::Text, class: "", text, kids: vec![] }
}

fn part(class: &'static str, kids: Vec<El>) -> El {
    El { tag: Tag::Text, class, text: "", kids }
}

fn leaf(class: &'static str, text: &'static str) -> El {
    El { tag: Tag::Text, class, text, kids: vec![] }
}

/// A box in the line gives each text in it a view of its own.
fn beside_an_icon(kids: Vec<El>) -> El {
    let icon = El { tag: Tag::View, class: "icon", text: "", kids: vec![] };
    part("line", std::iter::once(icon).chain(kids).collect())
}

#[derive(Clone, Copy)]
enum Do {
    Class(&'static str),
    Style(f64),
    /// The `style` attribute. `None`: it goes.
    Inline(Option<&'static str>),
    Sheet(&'static str),
    Width(f32),
}

struct Page {
    doc: Box<MockDoc>,
    changed: *mut Node,
    width: f32,
}

impl Page {
    unsafe fn new(css: &str, line: &El) -> Page {
        unsafe fn add(doc: &mut MockDoc, parent: *mut Node, el: &El, changed: &mut *mut Node) {
            let node = doc.create_node(el.tag);
            if el.class.is_empty() {
                doc.set_attr(node, "data-bake-text", Some(""));
            } else {
                doc.set_class_list(node, el.class);
            }
            if el.class == "x" {
                *changed = node;
            }
            if !el.text.is_empty() {
                doc.set_text(node, el.text);
            }
            doc.insert_node(parent, node, null_mut());
            for kid in &el.kids {
                add(doc, node, kid, changed);
            }
        }
        let mut doc = mock_doc();
        doc.set_stylesheet("page", css);
        let (root, mut changed) = (doc.root, null_mut());
        add(&mut doc, root, line, &mut changed);
        Page { doc, changed, width: 320. }
    }

    unsafe fn change(&mut self, steps: &[Do]) {
        for &step in steps {
            match step {
                Do::Class(class) => self.doc.set_class_list(self.changed, class),
                Do::Style(display) => self.doc.set_style(self.changed, StyleKey::Display, display, 0),
                Do::Inline(style) => self.doc.set_attr(self.changed, "style", style),
                Do::Sheet(css) => self.doc.set_stylesheet("more", css),
                Do::Width(width) => self.width = width,
            }
        }
        self.doc.host.calls.clear();
        self.doc.commit(self.width, 480.);
    }

    fn texts_sent(&self) -> usize {
        self.doc.host.calls.iter().filter(|call| matches!(call, HostCall::SetText { .. })).count()
    }

    /// The runs of each text on the page, in the order of the tree.
    unsafe fn shown(&self) -> Vec<OwnedTextRuns> {
        unsafe fn walk(doc: &MockDoc, node: *mut Node, out: &mut Vec<OwnedTextRuns>) {
            let n = &*node;
            if !n.is_root && !n.view_attached {
                return;
            }
            let view = doc.host.views.get(&MockViewId(n.view as usize));
            if n.kind == Tag::Text && let Some(runs) = view.and_then(|view| view.text_runs.clone()) {
                out.push(runs);
            }
            for &child in &n.children {
                walk(doc, child, out);
            }
        }
        let mut out = vec![];
        walk(&self.doc, self.doc.root, &mut out);
        out
    }
}

fn words(shown: &[OwnedTextRuns]) -> Vec<Vec<&str>> {
    shown.iter().map(|text| text.runs.iter().map(|run| run.text.as_ref()).collect()).collect()
}

fn shapes() -> Vec<(&'static str, String, El)> {
    let generated = |which: &str, words: &str| {
        let rules = ["x", "in", "ib", "fl", "up", "show"].map(|class| format!(".{class}::{which} {{ content: '{words}' }}"));
        format!("{CSS} {}", rules.join(" "))
    };
    let badge = || part("x", vec![run("New"), part("more", vec![run(" item")])]);
    vec![
        ("a part with a space, beside an icon", CSS.into(), beside_an_icon(vec![badge()])),
        ("a part with a space, in a line", CSS.into(), part("line", vec![run("see "), badge()])),
        ("::after with a space, beside an icon", generated("after", " end"), beside_an_icon(vec![leaf("x", "New")])),
        ("::after with a space, in a line", generated("after", " end"), part("line", vec![run("see "), leaf("x", "New")])),
        ("::before with a space, beside an icon", generated("before", "No. "), beside_an_icon(vec![leaf("x", "12")])),
        (
            "two parts and a space between",
            CSS.into(),
            beside_an_icon(vec![part("x", vec![part("a", vec![run("one")]), run(" "), part("b", vec![run("two")])])]),
        ),
        (
            "a part that ends in a space",
            CSS.into(),
            beside_an_icon(vec![part("x", vec![part("a", vec![run("one ")]), run("two")])]),
        ),
        ("a part with spaces at both ends, beside an icon", CSS.into(), beside_an_icon(vec![part("x", vec![run(" New ")])])),
    ]
}

/// How the `display` changes: what is there before the first commit, and the change after it.
fn ways() -> Vec<(&'static str, Vec<Do>, Vec<Do>)> {
    use Do::*;
    vec![
        ("a style", vec![], vec![Style(INLINE_FLEX)]),
        ("a style on an inline-block", vec![Class("ib")], vec![Style(INLINE_FLEX)]),
        ("a class", vec![], vec![Class("in")]),
        ("a class, from an inline-block", vec![Class("ib")], vec![Class("in")]),
        ("a class, to an inline-block", vec![Class("in")], vec![Class("ib")]),
        ("a class goes", vec![Class("in")], vec![Class("x")]),
        ("a class, to flex", vec![], vec![Class("fl")]),
        ("a class, from flex", vec![Class("fl")], vec![Class("in")]),
        ("a class shows it", vec![Class("no")], vec![Class("in")]),
        ("a media query", vec![Class("up")], vec![Width(500.)]),
        ("a media query, and back", vec![Class("up"), Width(500.)], vec![Width(320.)]),
        ("a media query shows it", vec![Class("show")], vec![Width(500.)]),
        ("a stylesheet", vec![], vec![Sheet(".x { display: inline-flex }")]),
        ("a stylesheet on an inline-block", vec![Class("ib")], vec![Sheet(".ib { display: inline-flex }")]),
        ("a stylesheet goes", vec![Sheet(".x { display: inline-flex }")], vec![Sheet("")]),
        ("a stylesheet on an inline-block goes", vec![Class("ib"), Sheet(".ib { display: inline-flex }")], vec![Sheet("")]),
        ("a style attribute", vec![], vec![Inline(Some("display: inline-flex"))]),
        ("a style attribute goes", vec![Inline(Some("display: inline-flex"))], vec![Inline(None)]),
        ("a style attribute on an inline-block", vec![Class("ib")], vec![Inline(Some("display: inline-flex"))]),
        ("a style attribute on an inline-block goes", vec![Class("ib"), Inline(Some("display: inline-flex"))], vec![Inline(None)]),
    ]
}

#[test]
fn the_host_draws_the_words_of_a_page_that_opens_so() {
    let (mut wrong, mut other_words) = (vec![], 0);
    for (shape, css, line) in shapes() {
        for (way, first, then) in ways() {
            unsafe {
                let mut live = Page::new(&css, &line);
                live.change(&first);
                let before = live.shown();
                live.change(&then);
                let mut new = Page::new(&css, &line);
                new.change(&[first, then].concat());
                let (now, new) = (live.shown(), new.shown());
                other_words += usize::from(words(&before) != words(&now));
                if now != new {
                    wrong.push(format!("{shape}, {way}: host {:?}, new page {:?}", words(&now), words(&new)));
                }
            }
        }
    }
    assert!(other_words > 20, "SETUP: {other_words} changes gave other words");
    assert!(wrong.is_empty(), "{} are wrong:\n{}", wrong.len(), wrong.join("\n"));
}

/// The text of a badge is drawn the same as an inline box, an inline-block and an inline-flex box when no space is at an edge.
#[test]
fn another_display_with_the_same_words_sends_no_text() {
    let badge = beside_an_icon(vec![part("x", vec![part("a", vec![run("New")]), part("b", vec![run("item")])])]);
    unsafe {
        let mut page = Page::new(CSS, &badge);
        page.change(&[Do::Class("up")]);
        let before = page.shown();
        for width in [500., 320., 500.] {
            page.change(&[Do::Width(width)]);
            assert_eq!(words(&page.shown()), words(&before));
            assert_eq!(page.texts_sent(), 0, "at {width}");
        }
    }
}

/// The part had a view of its own until the last empty part beside it got words. Since then the line draws it, and an
/// animation of its color must reach the line.
#[test]
fn a_part_that_had_its_own_view_animates_in_its_line() {
    unsafe {
        let css = "@keyframes ink { from { color: red } to { color: blue } } .on { animation: ink 100ms linear forwards }";
        let line = part("line", vec![leaf("x", "words"), part("outer", vec![part("empty", vec![])])]);
        let mut page = Page::new(css, &line);
        page.change(&[]);
        let empty = (&(*(&(*(*page.changed).parent).children)[1]).children)[0];
        assert!((*page.changed).view_attached, "SETUP: the part has its own view");
        page.doc.set_text(empty, "more");
        page.change(&[]);
        assert!(!(*page.changed).view_attached && !(*page.changed).view.is_null(), "SETUP: the line draws the part now");

        page.change(&[Do::Class("on")]);
        for time in [0., 50., 100., 200.] {
            page.doc.tick_motion_and_flush(time);
            let drawn = page.shown()[0].runs[0].argb;
            assert_eq!(drawn, (*page.changed).computed.inherited.color, "at {time} ms");
        }
        assert_eq!(page.shown()[0].runs[0].argb, 0xff00_00ff, "the last color stays");
    }
}

/// A box that comes into the line gives each part a view of its own, and the line draws the parts again when it goes. Each
/// time an animation runs: the one from before goes on, or a new one starts.
#[test]
fn an_animation_reaches_the_one_that_draws_the_part_now() {
    unsafe {
        let css = "@keyframes ink { from { color: red } to { color: blue } } .icon { width: 10px; height: 10px }
            .on { animation: ink 1000ms linear infinite } .again { animation: ink 800ms linear infinite }";
        for restarts in [false, true] {
            let mut page = Page::new(css, &part("line", vec![leaf("x", "words"), leaf("", "more")]));
            page.change(&[Do::Class("on")]);
            let line = (*page.changed).parent;
            let (mut time, mut icon, mut colors) = (0., null_mut(), vec![]);
            for round in 0..5 {
                let own_view = round % 2 == 1;
                if own_view {
                    icon = page.doc.create_node(Tag::View);
                    page.doc.set_class_list(icon, "icon");
                    page.doc.insert_node(line, icon, null_mut());
                } else if round > 0 {
                    page.doc.remove_node(line, icon);
                }
                page.change(if !restarts { &[] } else if own_view { &[Do::Class("again")] } else { &[Do::Class("on")] });
                assert_eq!((*page.changed).view_attached, own_view, "SETUP: who draws the part in round {round}");
                for frame in 0..4 {
                    time += 70.;
                    page.doc.tick_motion_and_flush(time);
                    let shown = page.shown();
                    assert_eq!(words(&shown)[0][0], "words");
                    let color = (*page.changed).computed.inherited.color;
                    assert_eq!(shown[0].runs[0].argb, color, "restarts {restarts}, round {round}, frame {frame}");
                    colors.push(color);
                }
            }
            colors.dedup();
            assert!(colors.len() > 12, "SETUP: the color moves: {colors:x?}");
        }
    }
}

/// The parts of an inline box or an inline-block move out of it and the box goes. Tools read the page before the next commit.
#[test]
fn the_page_is_read_after_the_box_around_a_part_went() {
    for class in ["in", "ib"] {
        unsafe {
            let line = part("line", vec![run("see "), part("x", vec![part("a", vec![run("one")])])]);
            let mut page = Page::new(CSS, &line);
            page.change(&[Do::Class(class)]);
            let text = (*page.changed).parent;
            let moved = (&(*page.changed).children)[0];
            let lines = |page: &Page| page.doc.layout_dump_json().matches("\"lines\":1").count();
            let before = lines(&page);
            page.doc.insert_node(text, moved, null_mut());
            page.doc.remove_node(text, page.changed);
            // Nothing is placed again yet, so nothing has more lines than before.
            assert!((1..=before).contains(&lines(&page)), "{class}: {} lines, {before} before", lines(&page));
            page.change(&[]);
            assert_eq!(words(&page.shown()), [["see ", "one"]]);
            let mut new = Page::new(CSS, &part("line", vec![run("see "), part("a", vec![run("one")])]));
            new.change(&[]);
            assert_eq!(lines(&page), lines(&new), "{class}");
        }
    }
}

/// The core breaks the lines of a text in a box without a width, and its host those of a wider one. The host draws no line
/// for a break at the end, so it gets the text without it.
#[test]
fn a_break_at_the_end_goes_when_the_box_has_room() {
    let css = ".narrow { width: 0 } .wide { width: 80px } .line { white-space: pre-wrap }";
    for text in ["\n", "ab\n"] {
        unsafe {
            let open = |class: &str| {
                let mut doc = mock_doc();
                doc.set_stylesheet("page", css);
                let (root, holder, line) = (doc.root, doc.create_node(Tag::View), doc.create_node(Tag::Text));
                doc.set_class_list(holder, class);
                doc.set_class_list(line, "line");
                doc.set_text(line, text);
                doc.insert_node(root, holder, null_mut());
                doc.insert_node(holder, line, null_mut());
                doc.commit(320., 480.);
                Page { doc, changed: holder, width: 320. }
            };
            let mut page = open("narrow");
            for class in ["wide", "narrow", "wide"] {
                page.change(&[Do::Class(class)]);
                assert_eq!(page.shown(), open(class).shown(), "{text:?} in the {class} box");
            }
        }
    }
}

/// A flex box makes its text an item, and the spaces at the ends of an item go. `nowrap` only stops the line from breaking.
#[test]
fn an_item_has_no_space_at_its_ends_with_nowrap_too() {
    for white_space in ["normal", "nowrap"] {
        for display in ["flex", "inline-flex"] {
            unsafe {
                let css = format!("{CSS} .line {{ white-space: {white_space} }} .in, .fl {{ display: {display} }}");
                let mut page = Page::new(&css, &part("line", vec![part("x", vec![run("  two  ")])]));
                for class in ["in", "x", "fl"] {
                    page.change(&[Do::Class(class)]);
                    let mut new = Page::new(&css, &part("line", vec![part("x", vec![run("  two  ")])]));
                    new.change(&[Do::Class(class)]);
                    assert_eq!(page.shown(), new.shown(), "{class}, {white_space}, {display}");
                    if class != "x" {
                        let shown = page.shown();
                        assert!(words(&shown).iter().flatten().any(|text| text.trim() == "two"), "SETUP: {:?}", words(&shown));
                        assert!(words(&shown).iter().flatten().all(|text| *text == text.trim()), "{white_space}, {display}: {:?}", words(&shown));
                    }
                }
            }
        }
    }
}

/// The host draws a line without words as one empty text, so it has the font of the line.
#[test]
fn a_line_that_loses_its_last_words_is_one_empty_text() {
    unsafe {
        let mut page = Page::new(CSS, &part("line", vec![part("x", vec![run("words")]), part("more", vec![run(" here")])]));
        page.change(&[]);
        assert_eq!(words(&page.shown()), [["words", " here"]], "SETUP");
        let line = (*page.changed).parent;
        for part in (*line).children.clone() {
            page.doc.set_text((&(*part).children)[0], "");
        }
        page.change(&[]);
        assert!((&(*line).children).iter().all(|&part| !(*part).view_attached), "SETUP: it is still a line of parts");
        assert_eq!(words(&page.shown()), [[""]]);
        assert_eq!(page.texts_sent(), 1);
        page.change(&[]);
        assert_eq!(page.texts_sent(), 0);
    }
}

/// An animation holds one color while a transition of the same property runs under it. The core works on the color in each
/// frame, and the host hears of a frame only when another color comes out of it.
#[test]
fn a_frame_that_ends_with_the_same_color_sends_no_text() {
    let css = "@keyframes hold { from { color: red } to { color: red } } .p { color: black; transition: color 1000ms linear }
        .blue { color: blue } .hold { animation: hold 5000ms linear forwards }";
    for (class, moves) in [("p blue", true), ("p blue hold", false)] {
        unsafe {
            let mut page = Page::new(css, &leaf("x", "words"));
            page.change(&[Do::Class(if moves { "p" } else { "p hold" })]);
            page.doc.tick_motion_and_flush(0.);
            page.change(&[Do::Class(class)]);
            page.doc.tick_motion_and_flush(10.);
            let mut sent = 0;
            for frame in 2..40 {
                let before = page.shown()[0].runs[0].argb;
                page.doc.host.calls.clear();
                page.doc.tick_motion_and_flush(frame as f64 * 20.);
                let now = page.shown()[0].runs[0].argb;
                assert_eq!(now, (*page.changed).computed.inherited.color, "{class}, frame {frame}");
                assert_eq!(page.texts_sent(), usize::from(before != now), "{class}, frame {frame}: {before:x} to {now:x}");
                sent += page.texts_sent();
            }
            assert_eq!(sent > 20, moves, "SETUP: {class} sent {sent}");
        }
    }
}

/// The words of a hidden text wait. A frame that moves its color, or that gives it the color it had, does not lose them.
#[test]
fn a_hidden_text_with_a_running_color_comes_back_with_its_new_words() {
    let css = "@keyframes ink { from { color: red } to { color: blue } } .off .on { display: none }
        .on { color: red; animation: ink 100ms linear infinite alternate }";
    for frames in 0..5 {
        unsafe {
            let mut page = Page::new(css, &part("line", vec![]));
            let holder = page.doc.create_node(Tag::View);
            let text = page.doc.create_node(Tag::Text);
            page.doc.set_class_list(text, "on");
            page.doc.set_text(text, "old");
            page.doc.insert_node(holder, text, null_mut());
            let root = page.doc.root;
            page.doc.insert_node(root, holder, null_mut());
            page.change(&[]);
            page.doc.tick_motion_and_flush(0.);
            page.doc.set_class_list(holder, "off");
            page.change(&[]);
            page.doc.set_text(text, "new");
            page.change(&[]);
            for frame in 0..frames {
                page.doc.tick_motion_and_flush(50. * (frame + 1) as f64);
            }
            page.doc.set_class_list(holder, "");
            page.change(&[]);
            assert!(words(&page.shown()).contains(&vec!["new"]), "after {frames} frames: {:?}", words(&page.shown()));
        }
    }
}
