//! Random screens (#1164). `Doc::commit` updates in place, through dirty bits and caches, so a
//! forgotten update stays on the screen.
//!
//!     change(&mut doc); doc.commit(w, h)   // → the host shows what a new document shows
//!
//! For every sequence of changes to a document, after each commit the host shows what a new document
//! shows that gets only the final tree, styles, stylesheets and window size, in one commit.
//! Authority: CSS computes style and layout from the current document, not from its past (CSS Cascade,
//! CSS 2.2 visual formatting). Approved by Audit on 2026-12-25.
//!
//! This law does not say that a result is right, only that the past does not matter.
//!
//! The final tree is the test's own description (`screen_model.rs`), never read from the document.
//! Compared are every field that the mock host keeps of each shown view, its paint words, the order of
//! the views, the height of the page, what JavaScript and the layout dump read from the core (the box of every
//! node), and every line of each shown paragraph with its pieces. Floats are equal in all bits.
//! At the end everything is removed, and no view and no node may be left.
//!
//! Limits, which only Audit may add to: ids and the order of creation; views kept for hidden nodes.
//! No step yet scrolls, focuses, types, animates or writes through a `ViewRef`, and there is no List,
//! control or Modal. `NEVER_SENT` lists the values that a host has before it is told any.
//!
//! `RANDOM_SCREENS=<first seed>,<histories>` runs others, for example `RANDOM_SCREENS=5000,1000`.
#![allow(unsafe_op_in_unsafe_fn)]

#[path = "support/screen_model.rs"]
mod screen_model;
mod support;

use bake_core::{doc::Doc, layout::host_node_id, node::Node, style::Dim, style_keys::HANDLER_PRESS};
use bake_host::{HostNodeKind, MockViewId, MockViewState, OwnedA11y, ResolvedA11y, Transform2D};
use screen_model::*;
use std::{
    collections::{BTreeMap, HashMap},
    panic::{AssertUnwindSafe, catch_unwind},
    ptr::null_mut,
};
use support::{MockDoc, mock_doc};

/// The first word of the lines that are read from the core, after all lines of the host.
const RECT: &str = "rect of item ";
/// The first word of the lines with the pieces of a paragraph, after all others.
const PIECE: &str = "piece of item ";
/// An id in the host that belongs to no node of the page.
const UNKNOWN: &str = "an unknown node";

/// A document, and the node of each item of the page until the app releases it.
struct Screen {
    doc: Box<MockDoc>,
    nodes: BTreeMap<usize, *mut Node>,
}

impl Screen {
    unsafe fn new(page: &Page) -> Self {
        let mut doc = mock_doc();
        let nodes = [(0, doc.root)].into();
        for (key, css) in &page.sheets {
            doc.set_stylesheet(key, css);
        }
        let mut screen = Self { doc, nodes };
        screen.settings(page);
        screen
    }

    /// The page in one go.
    unsafe fn fresh(page: &Page) -> Self {
        let mut screen = Self::new(page);
        for item in page.subtree(0).into_iter().skip(1) {
            screen.create(page, item);
            let parent = screen.nodes[&page.items[&item].parent];
            screen.doc.insert_node(parent, screen.nodes[&item], null_mut());
        }
        screen.commit(page);
        screen
    }

    unsafe fn settings(&mut self, page: &Page) {
        let (dark, scale, rtl) = page.settings;
        self.doc.set_environment(dark, scale, rtl, "en-US");
    }

    unsafe fn commit(&mut self, page: &Page) {
        self.doc.commit(page.window.0, page.window.1);
    }

    unsafe fn create(&mut self, page: &Page, item: usize) {
        self.nodes.insert(item, self.doc.create_node(page.items[&item].tag()));
        for change in [Change::Text(item), Change::Class(item), Change::Style(item), Change::Label(item), Change::Press(item)] {
            self.apply(page, change);
        }
        for &(key, value, unit) in &page.items[&item].numbers {
            self.doc.set_style(self.nodes[&item], key, value, unit);
        }
    }

    unsafe fn apply(&mut self, page: &Page, change: Change) {
        match change {
            Change::Insert { item, parent, before, new } => {
                if new {
                    self.create(page, item);
                }
                let before = before.map_or(null_mut(), |b| self.nodes[&b]);
                self.doc.insert_node(self.nodes[&parent], self.nodes[&item], before);
            }
            Change::Remove { item, keep } => {
                self.doc.remove_node(self.nodes[&page.items[&item].parent], self.nodes[&item]);
                if !keep {
                    page.subtree(item).into_iter().for_each(|i| self.release(i));
                }
            }
            Change::Renew { old, item, parent, before } => {
                self.apply(page, Change::Remove { item: old, keep: false });
                self.apply(page, Change::Insert { item, parent, before, new: true });
            }
            Change::PutBack { item, parent } => self.doc.insert_node(self.nodes[&parent], self.nodes[&item], null_mut()),
            Change::Text(item) => {
                if page.items[&item].kind == Kind::Text {
                    self.doc.set_text(self.nodes[&item], page.items[&item].text);
                }
            }
            Change::Class(item) => self.doc.set_class_list(self.nodes[&item], &page.items[&item].class),
            Change::Style(item) => {
                let style = page.items[&item].style;
                self.doc.set_attr(self.nodes[&item], "style", (!style.is_empty()).then_some(style));
            }
            Change::Number(item, number) => {
                let (key, value, unit) = NUMBERS[number];
                self.doc.set_style(self.nodes[&item], key, value, unit);
            }
            Change::Label(item) => self.doc.set_attr(self.nodes[&item], "aria-label", page.items[&item].label),
            Change::Press(item) => {
                let mask = if page.items[&item].press { HANDLER_PRESS } else { 0 };
                self.doc.set_handlers(self.nodes[&item], mask);
            }
            Change::Sheet(sheet) => self.doc.set_stylesheet(SHEETS[sheet].0, SHEETS[sheet].1),
            Change::FullPage => self.doc.set_stylesheet(FULL_PAGE.0, FULL_PAGE.1),
            Change::Settings => self.settings(page),
        }
    }

    unsafe fn release(&mut self, item: usize) {
        Doc::release_node_async(self.nodes.remove(&item).unwrap());
    }

    /// One line for each value of each shown view, then what the core tells of each node.
    unsafe fn lines(&self, page: &Page) -> Vec<String> {
        let mut ids = HashMap::new();
        let mut views = BTreeMap::new();
        for (&item, &node) in self.nodes.iter().filter(|(i, _)| page.items[i].live) {
            ids.insert(host_node_id((*node).layout_id).bits(), item);
            views.insert(MockViewId((*node).view as usize), item);
        }
        let mut lines = Vec::new();
        self.view_lines(MockViewId((*self.doc.root).view as usize), &ids, &views, &mut lines);
        lines.push(format!("page height: {:?}", self.doc.host.page_heights.last()));
        for item in page.subtree(0) {
            lines.push(format!("{RECT}{item}: {:?}", self.doc.node_rect(self.nodes[&item])));
        }
        // The dump has the addresses of views and nodes.
        for (i, line) in self.doc.layout_dump_json().split("{\"path\":").enumerate() {
            let mut line = line.to_owned();
            for key in ["\"host_id\":", "\"node_ptr\":", "\"text_node_ptr\":"] {
                if let Some(at) = line.find(key).map(|at| at + key.len()) {
                    let end = line[at..].find(',').map_or(line.len(), |end| at + end);
                    line.replace_range(at..end, "_");
                }
            }
            lines.push(format!("dump {i}: {line}"));
        }
        // A hidden paragraph keeps its old pieces, and nobody reads them. These lines come last, so that a
        // failure is still named after what the host shows.
        for id in shown(&self.doc) {
            let Some(item) = views.get(&id).filter(|item| page.items[*item].kind == Kind::Paragraph) else { continue };
            for f in (*self.nodes[item]).text_fragments() {
                lines.push(format!(
                    "{PIECE}{item}: line {}, run {}, {:?} at {}..{}, frame {:?}, baseline {:?}, {:?}, {:?}, rtl {}, sign {}",
                    f.line, f.run, f.text, f.utf16_start, f.utf16_end, f.frame, f.baseline, f.ascent, f.descent, f.rtl, f.is_ellipsis,
                ));
            }
        }
        lines
    }

    /// The texts that run out below a box of fixed width and height.
    unsafe fn running_out(&self, page: &Page) -> Vec<usize> {
        let runs_out = |&(&item, &node): &(&usize, &*mut Node)| {
            let style = &(*node).computed;
            page.items[&item].live
                && page.items[&item].kind == Kind::Text
                && matches!(style.width, Dim::Point(_) | Dim::Percent(_))
                && matches!(style.height, Dim::Point(_))
                && self.doc.node_scroll_metrics(node).1.1 > 0.
        };
        self.nodes.iter().filter(runs_out).map(|(&item, _)| item).collect()
    }

    /// Whether some paragraph has more than one line.
    unsafe fn wraps(&self, page: &Page) -> bool {
        self.nodes.iter().filter(|(i, _)| page.items[*i].live && page.items[*i].kind == Kind::Paragraph)
            .any(|(_, &node)| (*node).text_fragments().iter().any(|f| f.line > 0))
    }

    fn view_lines(&self, id: MockViewId, ids: &HashMap<u64, usize>, views: &BTreeMap<MockViewId, usize>, out: &mut Vec<String>) {
        let name = views.get(&id).map_or("a view of no live node".into(), |item| format!("item {item}"));
        let MockViewState {
            kind, custom_type, children, frame, visual, transform, opacity_direct, text_runs, image, control,
            custom, sticky, scroll_to, list_config, list_scroll_to, handlers, a11y, focused, released, ..
        } = &self.doc.host.views[&id];
        // NEVER_SENT: the first value of a field, which a host has without being told. It is the exact value:
        // no handler, the identity with any origin, a scroll view at (0, 0) that nothing scrolled, and
        // accessibility with every field at its default. A host that is told these later must clear the old ones.
        let who = |id: u64| ids.get(&id).map_or(UNKNOWN.into(), |item| format!("item {item}"));
        let handlers = handlers.filter(|h| h.1 != 0).map(|(node, mask)| (who(node.bits()), mask));
        let order: Vec<_> = children.iter().map(|c| views.get(c)).collect();
        // A line for each part, so that the first difference names it.
        let mut line = |what: &str, value: &dyn std::fmt::Debug| out.push(format!("{name} {what}: {value:?}"));
        line("kind", &(kind, custom_type));
        line("order", &order);
        line("frame", frame);
        line("visual", visual);
        line("transform", &transform.filter(|t| t.0 != Transform2D::default()));
        line("text", text_runs);
        line("image, control, custom", &(image, control, custom));
        line("sticky", sticky);
        line("list", &(list_config, list_scroll_to));
        let scroll_to = scroll_to.filter(|&to| to != (0., 0., false) || !matches!(kind, HostNodeKind::Root | HostNodeKind::ScrollView));
        line("scroll, focus, direct opacity", &(scroll_to, focused, opacity_direct));
        line("handlers", &handlers);
        line("accessibility", &a11y.as_ref().filter(|a| **a != unsafe { OwnedA11y::from_raw(&ResolvedA11y::default()) }));
        line("released", released);
        let span = self.doc.host.paint_spans.get(&id).copied().unwrap_or_default();
        if let Some(words) = self.doc.host.paint.get(&id) {
            let (items, stops) = words.split_at(span.count as usize * 16);
            for (i, item) in items.chunks(16).enumerate() {
                // Words 2 and 3 are the id of the node.
                let node = who(u64::from(item[2]) | (u64::from(item[3]) << 32));
                line(&format!("paint item {i}"), &format_args!("{node} {:x?} {:x?}", &item[..2], &item[4..]));
            }
            line("paint stops", &format_args!("{stops:x?}"));
        }
        line("paint size and flat", &span);
        for &child in children {
            self.view_lines(child, ids, views, out);
        }
    }
}

/// The views from the root on, each parent before its children.
unsafe fn shown(doc: &MockDoc) -> Vec<MockViewId> {
    let mut shown = vec![MockViewId((*doc.root).view as usize)];
    let mut at = 0;
    while at < shown.len() {
        shown.extend(&doc.host.views[&shown[at]].children);
        at += 1;
    }
    shown
}

/// A wrong answer that the check must reject.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Fault { Frame, Order, Color, OldPaint, OldLines, Text, Handlers, PageHeight, StaysAfterRemoval, Leak, SkippedStep }

/// Changes what the host was told, or false when the screen has nothing to change.
unsafe fn plant(screen: &mut Screen, fault: Fault) -> bool {
    let shown = shown(&screen.doc);
    let root = shown[0];
    let host = &mut screen.doc.host;
    let first = |fits: &dyn Fn(&MockViewState) -> bool| shown[1..].iter().copied().find(|id| fits(&host.views[id]));
    match fault {
        Fault::Frame => first(&|v| v.frame.is_some()).map(|id| host.views.get_mut(&id).unwrap().frame.as_mut().unwrap().x += 1. / 64.),
        Fault::Order => shown.iter().copied().find(|id| host.views[id].children.len() > 1).map(|id| host.views.get_mut(&id).unwrap().children.swap(0, 1)),
        // Word 24 is the color of the fill, the second item.
        Fault::Color => shown[1..].iter().find(|id| host.paint.contains_key(id)).map(|id| host.paint.get_mut(id).unwrap()[24] ^= 1),
        Fault::Text => first(&|v| v.text_runs.as_ref().is_some_and(|t| !t.runs.is_empty())).map(|id| host.views.get_mut(&id).unwrap().text_runs.as_mut().unwrap().runs[0].text.push('x')),
        Fault::Handlers => first(&|v| v.handlers.is_some()).map(|id| host.views.get_mut(&id).unwrap().handlers.as_mut().unwrap().1 ^= HANDLER_PRESS),
        Fault::PageHeight => host.page_heights.last_mut().map(|height| *height += 1. / 64.),
        Fault::StaysAfterRemoval => {
            let old = host.views.iter().find(|(_, v)| v.released).map(|(&id, _)| id);
            old.map(|id| host.views.get_mut(&root).unwrap().children.push(id))
        }
        Fault::Leak | Fault::SkippedStep | Fault::OldPaint | Fault::OldLines => None,
    }
    .is_some()
}

/// How often a step was alone in its commit, and how often the screen was another one after it.
type Seen = BTreeMap<String, (u32, u32)>;

/// The name of a step in the report, for the ones with a value also that value.
fn name(step: Step) -> String {
    match step {
        Step::Class { class, leaf, .. } => format!("class {:?}{}", CLASSES[class], if leaf { " leaf" } else { "" }),
        Step::Style { style, .. } => format!("style {:?}", STYLES[style]),
        Step::Number { number, .. } => format!("number {:?}", NUMBERS[number]),
        Step::Sheet(sheet) => format!("sheet {:?}", SHEETS[sheet]),
        _ => format!("{step:?}").split([' ', '(']).next().unwrap().to_owned(),
    }
}

/// Which side of the window changed.
fn changed_side(before: (f32, f32), now: (f32, f32)) -> &'static str {
    match (before.0 == now.0, before.1 == now.1) {
        (true, true) => " as before",
        (true, false) => " height only",
        (false, true) => " width only",
        (false, false) => " both sides",
    }
}

/// The first difference after some commit, or what each step did.
unsafe fn run(history: &[Step], fault: Option<Fault>) -> Result<Seen, String> {
    let mut page = Page::new();
    let mut screen = Screen::new(&page);
    let (mut seen, mut last, mut steps) = (Seen::new(), Vec::<String>::new(), Vec::new());
    let (mut planted, mut commits, mut window) = (false, 0, page.window);
    let (mut ran_out, mut any, mut written) = (Vec::new(), false, false);
    for &step in history.iter().chain([&Step::Commit]) {
        if step != Step::Commit {
            let change = page.change(step);
            if fault == Some(Fault::SkippedStep) && !planted && commits > 0 && matches!(step, Step::Class { class: 6, .. }) {
                planted = true;
            } else if let Some(change) = change {
                screen.apply(&page, change);
            }
            steps.push(step);
            continue;
        }
        // The new properties without the new paint, as if the core had sent a span without items.
        let old = (fault == Some(Fault::OldPaint) && commits > 0)
            .then(|| (screen.doc.host.paint.clone(), screen.doc.host.paint_spans.clone()));
        screen.commit(&page);
        if let Some(old) = old {
            (screen.doc.host.paint, screen.doc.host.paint_spans) = old;
        }
        commits += 1;
        if let Some(fault) = fault.filter(|_| !planted) {
            planted = plant(&mut screen, fault);
        }
        let mut lines = screen.lines(&page);
        // A box of the new width around the lines of the old one, as if a cached box had kept them.
        if fault == Some(Fault::OldLines) && commits > 1 {
            lines.retain(|line| !line.starts_with(PIECE));
            lines.extend(last.iter().filter(|line| line.starts_with(PIECE)).cloned());
        }
        let fresh = Screen::fresh(&page);
        let expected = fresh.lines(&page);
        let run_out = fresh.running_out(&page);
        any |= !run_out.is_empty();
        written |= steps.iter().any(|step| matches!(step, Step::Text { node, .. } if ran_out.contains(node) || run_out.contains(node)));
        ran_out = run_out;
        if lines != expected {
            let at = lines.iter().zip(&expected).position(|(a, b)| a != b).unwrap_or(lines.len().min(expected.len()));
            let line = |lines: &[String]| lines.get(at).cloned().unwrap_or("nothing".into());
            return Err(format!("after commit {commits}\n  shows    {}\n  expected {}", line(&lines), line(&expected)));
        }
        if let Some(line) = lines.iter().find(|line| line.contains(UNKNOWN)) {
            return Err(format!("after commit {commits}: {line}"));
        }
        if let [step] = steps[..] {
            let shown = |lines: &[String]| lines.iter().take_while(|l| !l.starts_with(RECT)).cloned().collect::<Vec<_>>();
            let mut what = name(step);
            if let Step::Window(_) = step {
                what += changed_side(window, page.window);
                if screen.wraps(&page) { what += ", a paragraph wraps" }
            }
            let counts = seen.entry(what).or_default();
            counts.0 += 1;
            counts.1 += u32::from(shown(&lines) != shown(&last));
        }
        (last, steps, window) = (lines, Vec::new(), page.window);
    }
    for item in &page.items[&0].children {
        screen.doc.remove_node(screen.doc.root, screen.nodes[item]);
    }
    let held: Vec<_> = screen.nodes.keys().copied().skip(if fault == Some(Fault::Leak) { 2 } else { 1 }).collect();
    held.into_iter().for_each(|item| screen.release(item));
    screen.commit(&page);
    let (host, nodes) = (&screen.doc.host, screen.doc.live_nodes);
    let left = (host.views_created - host.views_released, nodes);
    let empty = mock_doc().live_nodes;
    if left != (0, empty) {
        return Err(format!("after everything is removed: {left:?} views and nodes are left, expected (0, {empty})"));
    }
    if any {
        seen.insert(RUNS_OUT.into(), (1, u32::from(written)));
    }
    Ok(seen)
}

/// Counts histories: some text runs out of a box of fixed size, and such a text gets other words.
const RUNS_OUT: &str = "(histories) a text that runs out of its fixed box got other words";

/// A panic in the core is a failure like any other.
fn check(history: &[Step], fault: Option<Fault>) -> Result<Seen, String> {
    catch_unwind(AssertUnwindSafe(|| unsafe { run(history, fault) })).unwrap_or_else(|panic| {
        let text = panic.downcast_ref::<String>().cloned();
        Err(format!("panic: {}", text.or(panic.downcast_ref::<&str>().map(|s| (*s).into())).unwrap_or_default()))
    })
}

/// Takes out halves, then smaller parts, then single steps, then puts less into each step, again and
/// again as long as it gets smaller and fails in the same way.
fn shrink(mut history: Vec<Step>, kind: &str) -> Vec<Step> {
    let fails = |history: &[Step]| check(history, None).is_err_and(|error| class(&error) == kind);
    let mut part = history.len();
    loop {
        let before = history.clone();
        part = part.div_ceil(2);
        let mut at = 0;
        while at < history.len() {
            let mut shorter = history.clone();
            shorter.drain(at..(at + part).min(shorter.len()));
            if fails(&shorter) { history = shorter } else { at += part }
        }
        for at in 0..if part == 1 { history.len() } else { 0 } {
            // Each one starts from the step as it is by now, so that two of them can both stay.
            for nth in 0..history[at].simpler().len() {
                let Some(&step) = history[at].simpler().get(nth) else { break };
                let mut simpler = history.clone();
                simpler[at] = step;
                if step != history[at] && fails(&simpler) { history = simpler }
            }
        }
        if part == 1 && history == before {
            return history;
        }
    }
}

/// What differs first, without numbers: failures with the same words count as one class.
fn class(error: &str) -> String {
    let mut lines = error.lines().rev();
    let (expected, shows) = (lines.next().unwrap(), lines.next().unwrap_or_default());
    let (expected, shows) = (expected.trim_start_matches("  expected "), shows.trim_start_matches("  shows    "));
    let same = expected.chars().zip(shows.chars()).take_while(|(a, b)| a == b).map(|(a, _)| a).collect::<String>();
    let field = same.rsplit_once(':').and_then(|(before, _)| before.rsplit(' ').next()).unwrap_or_default();
    let part = expected.split(": ").next().unwrap();
    format!("{part}, {field}").chars().filter(|c| !c.is_ascii_digit()).collect()
}

/// The kinds of step, as `name` starts.
const KINDS: [&str; 13] = [
    "Create", "Move", "Remove", "Renew", "Text", "class", "style", "number", "Label", "Press", "sheet", "Window", "Settings",
];

/// Every step that `name` tells apart by its value.
fn values() -> Vec<String> {
    let classes = (0..CLASSES.len()).flat_map(|class| [false, true].map(|leaf| Step::Class { node: 0, class, leaf }));
    let styles = (0..RANDOM_STYLES).map(|style| Step::Style { node: 0, style });
    let numbers = (0..NUMBERS.len()).map(|number| Step::Number { node: 0, number });
    classes.chain(styles).chain(numbers).chain((0..SHEETS.len()).map(Step::Sheet)).map(name).collect()
}

/// What was tried too rarely to prove anything. The usual run has 60 histories, and each kind of step has to
/// change the screen 5 times in it. In 1,000 histories each of the `values` has to change it once, also one
/// that was never drawn.
fn too_rare(seen: &Seen, histories: u64) -> Vec<String> {
    let mut rare = Vec::new();
    if histories >= 60 {
        for kind in KINDS {
            let changed: u32 = seen.iter().filter(|(name, _)| name.split(' ').next() == Some(kind)).map(|(_, n)| n.1).sum();
            if changed < 5 { rare.push(format!("{kind} changed the screen {changed} times")) }
        }
        // The document refuses this one, so it never changes the screen.
        let refused = seen.get("PutBack").map_or(0, |n| n.0);
        if refused < 5 { rare.push(format!("PutBack was tried {refused} times")) }
    }
    if histories >= 1000 {
        let never = values().into_iter().filter(|name| seen.get(name).is_none_or(|n| n.1 == 0));
        rare.extend(never.map(|name| format!("{name} never changed the screen")));
    }
    rare
}

/// The seeds that failed, by class.
type Failed = BTreeMap<String, Vec<u64>>;

/// Everything that is wrong with a run, so that a failure never hides that too little was tried.
fn problems(seen: &Seen, failed: &Failed, histories: u64) -> Vec<String> {
    let mut all = Vec::new();
    if !failed.is_empty() {
        let mut seeds: Vec<_> = failed.values().flatten().collect();
        seeds.sort();
        all.push(format!("{} of {histories} histories fail in {} classes, see above: seeds {seeds:?}", seeds.len(), failed.len()));
    }
    all.extend(too_rare(seen, histories));
    all
}

/// Half of the histories of `fixed_text` have to reach what they are for.
fn too_few_run_out(seen: &Seen, histories: u64) -> Option<String> {
    let written = seen.get(RUNS_OUT).map_or(0, |n| n.1);
    (u64::from(written) * 2 < histories).then(|| format!("{written} of {histories} {RUNS_OUT}"))
}

#[test]
fn a_run_with_too_few_texts_that_run_out_is_rejected() {
    let seen = |written| Seen::from([(RUNS_OUT.into(), (60, written))]);
    assert_eq!(too_few_run_out(&seen(30), 60), None);
    // A text that runs out and never gets other words shows nothing.
    for less in [seen(29), seen(0), Seen::new()] {
        assert!(too_few_run_out(&less, 60).is_some(), "{less:?}");
    }
}

#[test]
fn a_run_that_tries_too_little_is_rejected() {
    let full: Seen = KINDS.iter().map(|kind| (kind.to_string(), (9, 5))).chain([("PutBack".into(), (5, 0))]).collect();
    assert_eq!(too_rare(&full, 60), [""; 0]);
    for name in full.keys() {
        let mut less = full.clone();
        *less.get_mut(name).unwrap() = (4, 4);
        assert_eq!(too_rare(&less, 60).len(), 1, "{name}");
        assert_eq!(too_rare(&less, 59).len(), 0, "{name}");
    }
    let mut full = full;
    full.extend(values().into_iter().map(|name| (name, (9, 1))));
    assert_eq!(too_rare(&full, 1000), [""; 0]);
    for name in values() {
        let (mut unchanged, mut undrawn) = (full.clone(), full.clone());
        unchanged.insert(name.clone(), (9, 0));
        undrawn.remove(&name);
        for less in [unchanged, undrawn] {
            assert_eq!(too_rare(&less, 999), [""; 0], "{name}");
            assert_eq!(too_rare(&less, 1000), [format!("{name} never changed the screen")]);
        }
    }
}

#[test]
fn a_failure_does_not_hide_that_too_little_was_tried() {
    let mut seen: Seen = KINDS.iter().map(|kind| (kind.to_string(), (9, 5))).chain([("PutBack".into(), (5, 0))]).collect();
    let failed: Failed = [("a".into(), vec![404, 651]), ("b".into(), vec![77])].into();
    let failure = "3 of 60 histories fail in 2 classes, see above: seeds [77, 404, 651]";
    assert_eq!(problems(&seen, &Failed::new(), 60), [""; 0]);
    assert_eq!(problems(&seen, &failed, 60), [failure]);
    seen.insert("Move".into(), (9, 4));
    assert_eq!(problems(&seen, &failed, 60), [failure, "Move changed the screen 4 times"]);
}

/// Runs the histories of `count` seeds and prints what they did, and the shortest history of each class of failure.
fn try_all(first: u64, count: u64, history: impl Fn(u64) -> Vec<Step> + Sync) -> (Seen, Failed) {
    let history = &history;
    let (mut seen, mut failed) = (Seen::new(), Failed::new());
    let threads = std::thread::available_parallelism().map_or(1, |n| n.get().min(8)) as u64;
    let one = |thread| (first + thread..first + count).step_by(threads as usize).map(move |seed| (seed, check(&history(seed), None)));
    let mut results: Vec<_> = std::thread::scope(|scope| {
        let all: Vec<_> = (0..threads).map(|thread| scope.spawn(move || one(thread).collect::<Vec<_>>())).collect();
        all.into_iter().flat_map(|thread| thread.join().unwrap()).collect()
    });
    results.sort_by_key(|(seed, _)| *seed);
    for (seed, result) in results {
        match result {
            Ok(one) => one.into_iter().for_each(|(name, (alone, changed))| {
                let all = seen.entry(name).or_default();
                *all = (all.0 + alone, all.1 + changed);
            }),
            Err(error) => failed.entry(class(&error)).or_default().push(seed),
        }
    }
    for (name, (alone, changed)) in &seen {
        println!("{changed:5} of {alone:5} changed the screen: {name}");
    }
    for (class, seeds) in &failed {
        let short = shrink(history(seeds[0]), class);
        let error = check(&short, None).unwrap_err();
        println!("\n{} of {count} histories: {class}, in {:?}", seeds.len(), &seeds[..seeds.len().min(60)]);
        println!("seed {}, as short as it gets:", seeds[0]);
        short.iter().for_each(|step| println!("    {step:?}"));
        println!("{error}");
    }
    (seen, failed)
}

/// The first seed and the number of histories.
fn asked() -> (u64, u64) {
    let given = std::env::var("RANDOM_SCREENS").ok();
    let numbers: Vec<u64> = given.iter().flat_map(|s| s.split(',')).map(|n| n.parse().expect("<first seed>,<histories>")).collect();
    if let [first, count] = numbers[..] { (first, count) } else { (1, 60) }
}

#[test]
fn a_changed_screen_shows_what_a_new_one_shows() {
    let (first, count) = asked();
    let (seen, failed) = try_all(first, count, |seed| random(seed, 30));
    assert_eq!(problems(&seen, &failed, count), [""; 0]);
}

/// The same law in a page with a height of its own, which counts only what ends below the window.
#[test]
fn a_changed_screen_in_a_page_as_high_as_the_window_shows_what_a_new_one_shows() {
    let (first, count) = asked();
    let (seen, failed) = try_all(first, count, |seed| [vec![Step::FullPage], random(seed, 30)].concat());
    assert_eq!(problems(&seen, &failed, count), [""; 0]);
}

/// The same law for a text that runs out of a box of fixed size, in both kinds of page. The other histories hardly ever
/// have one.
#[test]
fn other_words_in_a_box_of_fixed_size_show_what_a_new_screen_shows() {
    let (first, count) = asked();
    let mut red = Vec::new();
    for (page, start) in [("grows", vec![]), ("is as high as the window", vec![Step::FullPage])] {
        println!("\nin a page that {page}:");
        let (seen, failed) = try_all(first, count, |seed| [start.clone(), fixed_text(seed, 12)].concat());
        if !failed.is_empty() {
            red.push(format!("in a page that {page}, see above: {failed:?}"));
        }
        red.extend(too_few_run_out(&seen, count).map(|few| format!("in a page that {page}: {few}")));
    }
    assert_eq!(red, [""; 0]);
}

/// The same law for a paragraph whose room changes, most often only in its height. Always the same 60 seeds.
#[test]
fn a_paragraph_in_another_room_shows_what_a_new_one_shows() {
    let mut red = Vec::new();
    for row in [true, false] {
        let around = if row { "row" } else { "column" };
        println!("\nin a {around}:");
        let (seen, failed) = try_all(1, 60, |seed| paragraph(seed, 30, row));
        if !failed.is_empty() {
            red.push(format!("in a {around}, see above: {failed:?}"));
        }
        for side in ["height", "width"] {
            let changed = seen.get(&format!("Window {side} only, a paragraph wraps")).map_or(0, |n| n.1);
            if changed < 60 {
                red.push(format!("in a {around}: a new {side} alone changed only {changed} screens with a paragraph that wraps"));
            }
        }
    }
    assert_eq!(red, [""; 0]);
}

/// Not every paragraph sends its pieces to the host. Other lines have to be another answer all the same.
#[test]
fn the_pieces_of_a_plain_paragraph_are_compared() {
    let pieces = |window| unsafe {
        let mut page = Page::new();
        for (id, kind, parent) in [(1, Kind::Paragraph, 0), (2, Kind::Text, 1), (3, Kind::Text, 1)] {
            page.change(Step::Create { id, kind, parent, at: 9, class: 0, text: 3 });
        }
        page.change(Step::Window(window));
        let screen = Screen::fresh(&page);
        assert!(screen.wraps(&page));
        screen.lines(&page).into_iter().filter(|line| line.starts_with(PIECE)).collect::<Vec<_>>()
    };
    let (wide, narrow) = (pieces(0), pieces(5));
    assert!(wide.len() > 1 && wide != narrow, "{wide:#?}\n{narrow:#?}");
}

#[test]
fn wrong_answers_are_rejected() {
    use Fault::*;
    for (fault, expected) in [
        (Frame, " frame: "), (Order, " order: "), (Color, " paint item 1: "), (OldPaint, " paint item "), (Text, " text: "),
        (Handlers, " handlers: "), (StaysAfterRemoval, " order: "), (Leak, "after everything is removed: "),
        (SkippedStep, " frame: "), (PageHeight, "page height: "), (OldLines, PIECE),
    ] {
        let page = [
            Step::Create { id: 1, kind: Kind::View, parent: 0, at: 0, class: 0, text: 0 },
            Step::Create { id: 2, kind: Kind::Text, parent: 1, at: 0, class: 0, text: 2 },
            Step::Create { id: 3, kind: Kind::View, parent: 1, at: 1, class: 0, text: 0 },
            Step::Press { node: 3, on: true },
            Step::Commit,
            Step::Class { node: 3, class: 6, leaf: false },
            Step::Remove { node: 2, keep: true },
        ];
        let paragraph = [
            Step::Create { id: 1, kind: Kind::Paragraph, parent: 0, at: 0, class: 0, text: 0 },
            Step::Create { id: 2, kind: Kind::Text, parent: 1, at: 0, class: 0, text: 3 },
            Step::Create { id: 3, kind: Kind::Text, parent: 1, at: 1, class: 0, text: 3 },
            Step::Commit,
            Step::Window(5),
        ];
        let history = match fault {
            StaysAfterRemoval => page.to_vec(),
            OldLines => paragraph.to_vec(),
            _ => page[..6].to_vec(),
        };
        assert_eq!(check(&history, None).err(), None, "{fault:?}: right without the fault");
        let error = check(&history, Some(fault)).expect_err(&format!("{fault:?} was accepted"));
        println!("{fault:?}: {error}");
        assert!(error.contains(expected), "{fault:?}: {error}");
    }
}
