//! A text is drawn with values that it takes from the boxes around it. Each way in which these can change reaches the
//! host, also in a commit that restyles the whole page, and the host gets no text that stays the same.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;

use bake_core::{node::Node, tags::Tag};
use bake_host::{Frame, HostCall, MockViewId, OwnedTextRuns};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const WORDS: &str = " some\t12 34.5 ";

/// Each value that a text takes from a box and that the host sees in `WORDS`.
const VALUES: &[&str] = &[
    "font-family: Mono",
    "font-family: Own, Mono",
    "font-synthesis: weight",
    "font-synthesis: none",
    "font-size: 20px",
    "font-weight: 700",
    "font-style: italic",
    "line-height: 30px",
    "letter-spacing: 2px",
    "color: red",
    "white-space: pre",
    "white-space: pre; tab-size: 3",
    "word-break: break-all",
    "text-transform: uppercase",
    "text-align: center",
    "text-decoration: underline",
    "direction: rtl",
    "display: flex",
    "display: grid",
    "display: block",
    "display: contents",
    "font-family: Mono; font-synthesis: none; display: flex",
];

/// `outer[0] > boxes[0]` and `outer[1] > boxes[1]`. Two texts stand in one of the boxes: one without an element of its
/// own, and one with.
#[derive(Clone, Debug, PartialEq)]
struct Page {
    sheets: Vec<String>,
    outer: [&'static str; 2],
    boxes: [&'static str; 2],
    style: Option<String>,
    /// The box with the texts.
    at: usize,
    /// Where the first box is.
    box_at: usize,
    state: &'static str,
    size: (f32, f32),
    safe_top: f32,
    rtl: bool,
    /// Only the text without an element.
    alone: bool,
}

struct Live {
    doc: Box<MockDoc>,
    outer: [*mut Node; 2],
    boxes: [*mut Node; 2],
    texts: Vec<*mut Node>,
}

fn plain(css: &[&str]) -> Page {
    Page {
        sheets: css.iter().map(|css| css.to_string()).collect(),
        outer: [""; 2],
        boxes: [""; 2],
        style: None,
        at: 0,
        box_at: 0,
        state: "",
        size: (320., 480.),
        safe_top: 0.,
        rtl: false,
        alone: false,
    }
}

unsafe fn set_state(live: &mut Live, state: &str) {
    let node = |name| if state == name { live.boxes[0] } else { null_mut() };
    let (hover, active, focus) = (node("hover"), node("active"), node("focus"));
    live.doc.input.set_hover(hover);
    live.doc.input.set_active(active);
    live.doc.focus_node(focus, false);
    live.doc.set_attr(live.boxes[0], "data-on", (state == "attribute").then_some(""));
}

unsafe fn open(page: &Page) -> Live {
    let mut doc = mock_doc();
    // No family at all, the initial one and each other one have letters of their own width.
    doc.styled_measure = Some(|_, families, text, size, _, _, _, width, _, _| {
        let letter = size
            * match families.first().map(String::as_str) {
                None => 0.6,
                Some("Mono") => 0.75,
                Some("Own") => 0.9,
                Some(_) => 0.5,
            };
        let all = text.chars().count() as f32 * letter;
        Some((all.min(width), (all / width).ceil().max(1.) * size * 1.25))
    });
    for (i, css) in page.sheets.iter().enumerate() {
        doc.set_stylesheet(&i.to_string(), css);
    }
    doc.set_environment(false, 1., page.rtl, "en");
    doc.set_root_insets(page.safe_top, 0., 0., 0.);
    let root = doc.root;
    let mut add = |parent, tag, class: &str| {
        let node = doc.create_node(tag);
        doc.set_class_list(node, class);
        doc.insert_node(parent, node, null_mut());
        node
    };
    let outer = page.outer.map(|class| add(root, Tag::View, class));
    let boxes = [add(outer[page.box_at], Tag::View, page.boxes[0]), add(outer[1], Tag::View, page.boxes[1])];
    let texts: Vec<_> = (0..if page.alone { 1 } else { 2 }).map(|_| add(boxes[page.at], Tag::Text, "")).collect();
    doc.set_attr(texts[0], "data-bake-text", Some(""));
    for &text in &texts {
        doc.set_text(text, WORDS);
    }
    if page.style.is_some() {
        doc.set_attr(boxes[0], "style", page.style.as_deref());
    }
    let mut live = Live { doc, outer, boxes, texts };
    set_state(&mut live, page.state);
    live.doc.commit(page.size.0, page.size.1);
    live
}

/// Makes `new` of a page that is `old`. `moves_first`: before the stylesheets.
unsafe fn change(live: &mut Live, old: &Page, new: &Page, moves_first: bool) {
    let moves = |live: &mut Live| {
        if old.box_at != new.box_at {
            // In front of the second box, where a new page has it.
            let before = if new.box_at == 1 { live.boxes[1] } else { null_mut() };
            live.doc.insert_node(live.outer[new.box_at], live.boxes[0], before);
        }
        if old.at != new.at {
            for &text in &live.texts {
                live.doc.insert_node(live.boxes[new.at], text, null_mut());
            }
        }
    };
    if moves_first {
        moves(live);
    }
    for i in 0..old.sheets.len().max(new.sheets.len()) {
        if old.sheets.get(i) != new.sheets.get(i) {
            live.doc.set_stylesheet(&i.to_string(), new.sheets.get(i).map_or("", String::as_str));
        }
    }
    if old.safe_top != new.safe_top {
        live.doc.set_root_insets(new.safe_top, 0., 0., 0.);
    }
    for i in 0..2 {
        if old.outer[i] != new.outer[i] {
            live.doc.set_class_list(live.outer[i], new.outer[i]);
        }
        if old.boxes[i] != new.boxes[i] {
            live.doc.set_class_list(live.boxes[i], new.boxes[i]);
        }
    }
    if old.style != new.style {
        live.doc.set_attr(live.boxes[0], "style", new.style.as_deref());
    }
    if old.state != new.state {
        set_state(live, new.state);
    }
    if old.rtl != new.rtl {
        live.doc.set_environment(false, 1., new.rtl, "en");
    }
    if !moves_first {
        moves(live);
    }
    live.doc.commit(new.size.0, new.size.1);
}

/// What the host has of a text: its box and its runs.
type Told = (Option<Frame>, OwnedTextRuns);

unsafe fn told(live: &Live) -> Vec<Told> {
    let all = live.texts.iter().map(|&text| {
        let view = &live.doc.host.views[&MockViewId((*text).view as usize)];
        (view.frame, view.text_runs.clone().expect("the host has the text"))
    });
    all.collect()
}

fn sent(live: &Live) -> usize {
    live.doc.host.calls.iter().filter(|call| matches!(call, HostCall::SetText { .. })).count()
}

/// From `old` to `new`, and back. A text is sent when the host sees another one, and only then. One that moved may be
/// sent in any case.
unsafe fn check(case: &str, old: &Page, new: &Page, wrong: &mut Vec<String>) {
    let pages = [old, new].map(|page| told(&open(page)));
    let moved = (old.at, old.box_at) != (new.at, new.box_at);
    for moves_first in [true, false] {
        let mut live = open(old);
        for (from, to) in [(0, 1), (1, 0), (0, 1)] {
            live.doc.host.calls.clear();
            change(&mut live, [old, new][from], [old, new][to], moves_first);
            let changed = (0..live.texts.len()).filter(|&i| pages[from][i].1 != pages[to][i].1).count();
            let (now, sent) = (told(&live), sent(&live));
            if now != pages[to] {
                let i = usize::from(now[0] == pages[to][0]);
                wrong.push(format!("{case}, to {to}, text {i}:\n  has {:?}\n  not {:?}", now[i], pages[to][i]));
            } else if sent < changed || (!moved && sent > changed) {
                wrong.push(format!("{case}, to {to}: {sent} sent, {changed} changed"));
            }
        }
    }
}

fn none_wrong(cases: usize, wrong: &[String]) {
    // The first one of each value and way.
    let mut first: Vec<&String> = Vec::new();
    for case in wrong {
        let name = |case: &String| case.split(", ").next().unwrap().to_owned();
        if first.iter().all(|known| name(known) != name(case)) {
            first.push(case);
        }
    }
    let list = first.iter().take(40).map(|case| case.as_str()).collect::<Vec<_>>().join("\n");
    assert!(wrong.is_empty(), "{} wrong in {cases} cases:\n{list}", wrong.len());
}

/// Each way in which a box around a text can get `value`.
fn ways(value: &str) -> Vec<(&'static str, Page, Page)> {
    let rule = |selector: &str| format!("{selector} {{ {value} }}");
    let base = ".other { color: black }";
    let media = |query: &str| format!("@media ({query}) {{ .t {{ {value} }} }}");
    let with = |css: &str, edit: fn(&mut Page)| {
        let old = plain(&[base, css]);
        let mut new = old.clone();
        edit(&mut new);
        (old, new)
    };
    let on_box = |css: &str, edit: fn(&mut Page)| {
        let (mut old, mut new) = with(css, edit);
        (old.boxes[0], new.boxes[0]) = ("t", "t");
        (old, new)
    };
    let list = [
        ("class of the box", with(&rule(".t"), |page| page.boxes[0] = "t")),
        ("class of a box around it", with(&rule(".t"), |page| page.outer[0] = "t")),
        ("rule with :hover", on_box(&rule(".t:hover"), |page| page.state = "hover")),
        ("rule with :active", on_box(&rule(".t:active"), |page| page.state = "active")),
        ("rule with :focus", on_box(&rule(".t:focus"), |page| page.state = "focus")),
        ("rule with an attribute", on_box(&rule(".t[data-on]"), |page| page.state = "attribute")),
        ("window width", on_box(&media("max-width: 300px"), |page| page.size.0 = 300.)),
        ("window height", on_box(&media("max-height: 400px"), |page| page.size.1 = 400.)),
    ];
    let mut list: Vec<_> = list.into_iter().map(|(name, (old, new))| (name, old, new)).collect();

    let css = [base, &rule(".t")];
    let mut old = plain(&css);
    old.boxes[1] = "t";
    list.push(("move to another box", old.clone(), Page { at: 1, ..old }));
    let mut old = plain(&css);
    old.outer[1] = "t";
    list.push(("move of the box", old.clone(), Page { box_at: 1, ..old.clone() }));
    list.push(("move to a box in another box", old.clone(), Page { at: 1, ..old }));

    let style = Some(value.to_owned());
    list.push(("style attribute", plain(&[base]), Page { style: style.clone(), ..plain(&[base]) }));
    list.push(("style attribute without a stylesheet", plain(&[]), Page { style: style.clone(), ..plain(&[]) }));
    let old = Page { style, ..plain(&[]) };
    list.push(("move without a stylesheet", old.clone(), Page { at: 1, ..old }));

    let mut old = plain(&[base]);
    old.boxes[0] = "t";
    list.push(("new stylesheet", old.clone(), Page { sheets: css.map(str::to_owned).to_vec(), ..old }));
    list
}

#[test]
fn a_text_follows_each_change_of_its_boxes() {
    let (mut wrong, mut cases) = (Vec::new(), 0);
    for value in VALUES {
        for (way, old, new) in ways(value) {
            // The whole page restyles in the same commit: the CSS comes again under a new key, or the
            // window or its safe area changes.
            let mut again = new.clone();
            if let Some(last) = again.sheets.last().cloned() {
                again.sheets.push(last);
            }
            let mut lower = new.clone();
            lower.size.1 += 10.;
            lower.sheets.extend((!new.sheets.is_empty()).then(|| ".v { max-height: 100vh }".to_owned()));
            let mut inset = new.clone();
            inset.safe_top = 20.;
            inset.sheets.extend((!new.sheets.is_empty()).then(|| ".v { padding-top: env(safe-area-inset-top) }".to_owned()));
            for (together, new) in [("alone", new), ("with the same CSS", again), ("with a window height", lower), ("with a safe area", inset)] {
                cases += 1;
                unsafe { check(&format!("{value}: {way}, {together}"), &old, &new, &mut wrong) };
            }
        }
    }
    none_wrong(cases, &wrong);
}

/// Nothing else on the page asks for a layout.
#[test]
fn a_text_alone_in_its_box_gets_the_size_of_its_new_font() {
    let (mut wrong, mut cases) = (Vec::new(), 0);
    for (way, old, new) in ways("font-family: Mono") {
        cases += 1;
        // The second box is as wide as its text.
        for css in ["", "* { align-items: flex-start }"] {
            let [old, new] = [&old, &new].map(|page| {
                let mut page = Page { alone: true, ..page.clone() };
                page.sheets.push(css.to_owned());
                page
            });
            unsafe { check(&format!("{way}, {css}"), &old, &new, &mut wrong) };
        }
    }
    none_wrong(cases, &wrong);
}

/// Without a style the host gets no family, and with any style the initial one.
#[test]
fn a_style_without_a_stylesheet_gives_the_text_a_family() {
    let mut wrong = Vec::new();
    let styles = ["padding: 4px", "display: inline-block", "opacity: 0.5", "font-family: Times"];
    for style in styles {
        for size in [(320., 480.), (320., 491.), (240., 480.)] {
            let new = Page { style: Some(style.to_owned()), size, ..plain(&[]) };
            unsafe { check(&format!("{style}, window {size:?}"), &plain(&[]), &new, &mut wrong) };
        }
    }
    none_wrong(styles.len() * 3, &wrong);
}

/// The restyle comes in a later commit than the change.
#[test]
fn a_text_stays_right_when_the_page_restyles_later() {
    let (mut wrong, mut cases) = (Vec::new(), 0);
    for value in VALUES {
        for (way, old, new) in ways(value) {
            let mut later = new.clone();
            later.size.1 -= 11.;
            unsafe {
                let mut live = open(&old);
                change(&mut live, &old, &new, false);
                live.doc.host.calls.clear();
                change(&mut live, &new, &later, false);
                cases += 1;
                if told(&live) != told(&open(&later)) || sent(&live) != 0 {
                    wrong.push(format!("{value}: {way}: {} sent", sent(&live)));
                }
            }
        }
    }
    none_wrong(cases, &wrong);
}

/// The direction of the page comes from the system. It sends every text, as another pixel ratio does.
#[test]
fn a_text_follows_the_direction_of_the_page() {
    for (way, old, new) in ways("font-family: Mono") {
        unsafe {
            let new = Page { rtl: true, ..new };
            let mut live = open(&old);
            for (from, to) in [(&old, &new), (&new, &old)] {
                change(&mut live, from, to, true);
                assert_eq!(told(&live), told(&open(to)), "{way}");
            }
        }
    }
}

/// A renderer fills a new box before it puts that on the page. Until then the box has no font at all.
#[test]
fn a_text_that_moves_to_a_new_box_with_the_same_font_sends_no_other_text() {
    let css = ".t { font-family: Mono; font-synthesis: none }";
    for css_first in [false, true] {
        unsafe {
            let mut page = plain(&[css]);
            page.outer = ["t"; 2];
            let mut live = open(&page);
            let before = told(&live);
            live.doc.host.calls.clear();
            if css_first {
                live.doc.set_stylesheet("again", css);
            }
            let (wrapper, text) = (live.doc.create_node(Tag::View), live.texts[0]);
            live.doc.insert_node(wrapper, text, null_mut());
            live.doc.insert_node(live.boxes[0], wrapper, live.texts[1]);
            live.doc.commit(page.size.0, page.size.1);
            assert_eq!(told(&live)[0].1, before[0].1);
            // An ordinary move sends the text that moved. With the page it is compared.
            assert_eq!(sent(&live), usize::from(!css_first), "the CSS first: {css_first}");
        }
    }
}

/// A text without an element of its own is a part of a line in a `Text`, and has a view of its own in a box.
#[test]
fn a_text_follows_its_font_out_of_a_line_and_back() {
    let css = ".t { font-family: Mono; font-synthesis: weight } .u { font-family: Own }";
    for whole_page in [false, true] {
        unsafe {
            let mut page = plain(&[css]);
            page.boxes = ["t", ""];
            let mut live = open(&page);
            let text = live.texts[0];
            let line = live.doc.create_node(Tag::Text);
            live.doc.set_class_list(line, "u");
            live.doc.insert_node(live.boxes[1], line, null_mut());
            live.doc.commit(page.size.0, page.size.1);
            for (round, parent, words, family, synthesis) in [
                (0, line, "in a line", "Own", 3),
                (1, live.boxes[1], "in a box", "Times", 3),
                (2, line, "in a line", "Own", 3),
                (3, live.boxes[0], "in a line", "Mono", 1),
            ] {
                live.doc.insert_node(parent, text, null_mut());
                live.doc.set_text(text, words);
                if whole_page {
                    live.doc.set_stylesheet(&format!("again {round}"), css);
                }
                live.doc.commit(page.size.0, page.size.1);
                let view = if parent == line { line } else { text };
                let runs = live.doc.host.views[&MockViewId((*view).view as usize)].text_runs.clone().unwrap().runs;
                let first = &runs[0];
                assert_eq!((first.text.trim(), first.font_family.as_str(), first.synthesis), (words, family, synthesis), "round {round}, the whole page: {whole_page}");
            }
        }
    }
}
