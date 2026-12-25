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
//! the views, and what JavaScript and the layout dump read from the core. Floats are equal in all bits.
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

use bake_core::{doc::Doc, layout::host_node_id, node::Node, style_keys::HANDLER_PRESS};
use bake_host::{MockViewId, MockViewState, OwnedA11y, ResolvedA11y, Transform2D};
use screen_model::*;
use std::{
    collections::{BTreeMap, HashMap},
    panic::{AssertUnwindSafe, catch_unwind},
    ptr::null_mut,
};
use support::{MockDoc, mock_doc};

/// The first word of the lines that are read from the core, after all lines of the host.
const RECT: &str = "rect of item ";
/// An id in the host that belongs to no node of the page.
const UNKNOWN: &str = "an unknown node";

/// A document, and the node of each item of the page. A released node is null.
struct Screen {
    doc: Box<MockDoc>,
    nodes: Vec<*mut Node>,
}

impl Screen {
    unsafe fn new(page: &Page) -> Self {
        let mut doc = mock_doc();
        let nodes = vec![doc.root];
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
        screen.nodes.resize(page.items.len(), null_mut());
        for item in page.subtree(0).into_iter().skip(1) {
            screen.create(page, item);
            let parent = screen.nodes[page.items[item].parent];
            screen.doc.insert_node(parent, screen.nodes[item], null_mut());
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
        self.nodes[item] = self.doc.create_node(page.items[item].tag);
        for change in [Change::Text(item), Change::Class(item), Change::Style(item), Change::Label(item), Change::Press(item)] {
            self.apply(page, change);
        }
        for &(key, value, unit) in &page.items[item].numbers {
            self.doc.set_style(self.nodes[item], key, value, unit);
        }
    }

    unsafe fn apply(&mut self, page: &Page, change: Change) {
        match change {
            Change::Insert { item, parent, before, new } => {
                if new {
                    self.nodes.push(null_mut());
                    self.create(page, item);
                }
                let before = before.map_or(null_mut(), |b| self.nodes[b]);
                self.doc.insert_node(self.nodes[parent], self.nodes[item], before);
            }
            Change::Remove { item, keep } => {
                self.doc.remove_node(self.nodes[page.items[item].parent], self.nodes[item]);
                if !keep {
                    page.subtree(item).into_iter().for_each(|i| self.release(i));
                }
            }
            Change::Renew { old, item, parent, before } => {
                self.apply(page, Change::Remove { item: old, keep: false });
                self.apply(page, Change::Insert { item, parent, before, new: true });
            }
            Change::PutBack { item, parent } => self.doc.insert_node(self.nodes[parent], self.nodes[item], null_mut()),
            Change::Text(item) => {
                if let Some(text) = page.items[item].text {
                    self.doc.set_text(self.nodes[item], text);
                }
            }
            Change::Class(item) => self.doc.set_class_list(self.nodes[item], &page.items[item].class),
            Change::Style(item) => {
                let style = page.items[item].style;
                self.doc.set_attr(self.nodes[item], "style", (!style.is_empty()).then_some(style));
            }
            Change::Number(item, number) => {
                let (key, value, unit) = NUMBERS[number];
                self.doc.set_style(self.nodes[item], key, value, unit);
            }
            Change::Label(item) => self.doc.set_attr(self.nodes[item], "aria-label", page.items[item].label),
            Change::Press(item) => {
                let mask = if page.items[item].press { HANDLER_PRESS } else { 0 };
                self.doc.set_handlers(self.nodes[item], mask);
            }
            Change::Sheet(sheet) => self.doc.set_stylesheet(SHEETS[sheet].0, SHEETS[sheet].1),
            Change::Settings => self.settings(page),
        }
    }

    unsafe fn release(&mut self, item: usize) {
        Doc::release_node_async(std::mem::replace(&mut self.nodes[item], null_mut()));
    }

    /// One line for each value of each shown view, then what the core tells of each node.
    unsafe fn lines(&self, page: &Page) -> Vec<String> {
        let mut ids = HashMap::new();
        let mut views = BTreeMap::new();
        for (item, &node) in self.nodes.iter().enumerate().filter(|&(i, _)| page.items[i].live) {
            ids.insert(host_node_id((*node).layout_id).bits(), item);
            views.insert(MockViewId((*node).view as usize), item);
        }
        let mut lines = Vec::new();
        self.view_lines(MockViewId((*self.doc.root).view as usize), &ids, &views, &mut lines);
        for item in page.subtree(0) {
            lines.push(format!("{RECT}{item}: {:?}", self.doc.node_rect(self.nodes[item])));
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
        lines
    }

    fn view_lines(&self, id: MockViewId, ids: &HashMap<u64, usize>, views: &BTreeMap<MockViewId, usize>, out: &mut Vec<String>) {
        let name = views.get(&id).map_or("a view of no live node".into(), |item| format!("item {item}"));
        let MockViewState {
            kind, custom_type, children, frame, visual, transform, opacity_direct, text_runs, image, control,
            custom, sticky, scroll_to, list_config, list_scroll_to, handlers, a11y, focused, released, ..
        } = &self.doc.host.views[&id];
        // NEVER_SENT: each field whose first value a host has without being told, with that value.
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

/// A wrong answer that the check must reject.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Fault { Frame, Order, Color, OldPaint, Text, Handlers, StaysAfterRemoval, Leak, SkippedStep }

/// Changes what the host was told, or false when the screen has nothing to change.
unsafe fn plant(screen: &mut Screen, fault: Fault) -> bool {
    let root = MockViewId((*screen.doc.root).view as usize);
    let host = &mut screen.doc.host;
    let mut shown = vec![root];
    let mut at = 0;
    while at < shown.len() {
        shown.extend(&host.views[&shown[at]].children);
        at += 1;
    }
    let first = |fits: &dyn Fn(&MockViewState) -> bool| shown[1..].iter().copied().find(|id| fits(&host.views[id]));
    match fault {
        Fault::Frame => first(&|v| v.frame.is_some()).map(|id| host.views.get_mut(&id).unwrap().frame.as_mut().unwrap().x += 1. / 64.),
        Fault::Order => shown.iter().copied().find(|id| host.views[id].children.len() > 1).map(|id| host.views.get_mut(&id).unwrap().children.swap(0, 1)),
        // Word 24 is the color of the fill, the second item.
        Fault::Color => shown[1..].iter().find(|id| host.paint.contains_key(id)).map(|id| host.paint.get_mut(id).unwrap()[24] ^= 1),
        Fault::Text => first(&|v| v.text_runs.as_ref().is_some_and(|t| !t.runs.is_empty())).map(|id| host.views.get_mut(&id).unwrap().text_runs.as_mut().unwrap().runs[0].text.push('x')),
        Fault::Handlers => first(&|v| v.handlers.is_some()).map(|id| host.views.get_mut(&id).unwrap().handlers.as_mut().unwrap().1 ^= HANDLER_PRESS),
        Fault::StaysAfterRemoval => {
            let old = host.views.iter().find(|(_, v)| v.released).map(|(&id, _)| id);
            old.map(|id| host.views.get_mut(&root).unwrap().children.push(id))
        }
        Fault::Leak | Fault::SkippedStep | Fault::OldPaint => None,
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

/// The first difference after some commit, or what each step did.
unsafe fn run(history: &[Step], fault: Option<Fault>) -> Result<Seen, String> {
    let mut page = Page::new();
    let mut screen = Screen::new(&page);
    let (mut seen, mut last, mut steps) = (Seen::new(), Vec::new(), Vec::new());
    let (mut planted, mut commits) = (false, 0);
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
        let lines = screen.lines(&page);
        let expected = Screen::fresh(&page).lines(&page);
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
            let counts = seen.entry(name(step)).or_default();
            counts.0 += 1;
            counts.1 += u32::from(shown(&lines) != shown(&last));
        }
        (last, steps) = (lines, Vec::new());
    }
    while let Some(&item) = page.items[0].children.first() {
        page.items[0].children.remove(0);
        screen.doc.remove_node(screen.doc.root, screen.nodes[item]);
    }
    for item in 1..screen.nodes.len() {
        if fault != Some(Fault::Leak) || item != 1 {
            screen.release(item);
        }
    }
    screen.commit(&page);
    let (host, nodes) = (&screen.doc.host, screen.doc.live_nodes);
    let left = (host.views_created - host.views_released, nodes);
    let empty = mock_doc().live_nodes;
    if left != (0, empty) {
        return Err(format!("after everything is removed: {left:?} views and nodes are left, expected (0, {empty})"));
    }
    Ok(seen)
}

/// A panic in the core is a failure like any other.
fn check(history: &[Step], fault: Option<Fault>) -> Result<Seen, String> {
    catch_unwind(AssertUnwindSafe(|| unsafe { run(history, fault) })).unwrap_or_else(|panic| {
        let text = panic.downcast_ref::<String>().cloned();
        Err(format!("panic: {}", text.or(panic.downcast_ref::<&str>().map(|s| (*s).into())).unwrap_or_default()))
    })
}

/// Takes out halves, then smaller parts, then single steps, then makes the numbers of the steps small,
/// as long as it fails in the same way.
fn shrink(mut history: Vec<Step>, kind: &str) -> Vec<Step> {
    let fails = |history: &[Step]| check(history, None).is_err_and(|error| class(&error) == kind);
    let mut part = history.len().div_ceil(2);
    loop {
        let (mut at, before) = (0, history.len());
        while at < history.len() {
            let mut shorter = history.clone();
            shorter.drain(at..(at + part).min(shorter.len()));
            if fails(&shorter) { history = shorter } else { at += part }
        }
        if part == 1 && history.len() == before {
            break;
        }
        part = part.div_ceil(2);
    }
    for at in 0..history.len() {
        for field in 0..5 {
            for small in 0..8 {
                let mut simpler = history.clone();
                if simpler[at].set(field, small) && fails(&simpler) {
                    history = simpler;
                    break;
                }
            }
        }
    }
    history
}

/// What differs, without numbers: failures with the same words count as one class.
fn class(error: &str) -> String {
    let line = error.lines().last().unwrap().trim_start().trim_start_matches("expected ");
    line.split(": ").next().unwrap().chars().filter(|c| !c.is_ascii_digit()).collect()
}

fn random(seed: u64, commits: usize) -> Vec<Step> {
    let mut state = seed.wrapping_add(1).wrapping_mul(0x9e37_79b9_7f4a_7c15);
    let mut pick = |n: usize| {
        (state ^= state << 13, state ^= state >> 7, state ^= state << 17);
        (state >> 11) as usize % n
    };
    let mut history = Vec::new();
    for commit in 0..commits {
        let steps = if commit == 0 { 8 } else { [0, 1, 1, 1, 2, 4][pick(6)] };
        for _ in 0..steps {
            let (node, parent, at) = (pick(64), pick(64), pick(8));
            let kind = if commit == 0 { 0 } else { pick(32) };
            history.push(match kind {
                0..=5 => Step::Create { kind: pick(6), parent, at, class: pick(CLASSES.len()), text: pick(TEXTS.len()) },
                6..=9 => Step::Move { node, parent, at },
                10..=11 => Step::Remove { node, keep: pick(3) == 0 },
                12 => Step::Renew { node },
                13 => Step::PutBack { node, parent },
                14..=15 => Step::Text { node, text: pick(TEXTS.len()) },
                16..=21 => Step::Class { node, class: pick(CLASSES.len()), leaf: pick(2) == 0 },
                22..=24 => Step::Style { node, style: pick(STYLES.len()) },
                25..=26 => Step::Number { node, number: pick(NUMBERS.len()) },
                27 => Step::Label { node, label: pick(LABELS.len()) },
                28 => Step::Press { node, on: pick(2) == 0 },
                29 => Step::Sheet(pick(SHEETS.len())),
                30 => Step::Window(pick(WINDOWS.len())),
                _ => Step::Settings(pick(SETTINGS.len())),
            });
        }
        history.push(Step::Commit);
    }
    history
}

#[test]
fn a_changed_screen_shows_what_a_new_one_shows() {
    let given = std::env::var("RANDOM_SCREENS").ok();
    let numbers: Vec<u64> = given.iter().flat_map(|s| s.split(',')).map(|n| n.parse().expect("<first seed>,<histories>")).collect();
    let (first, count) = if let [first, count] = numbers[..] { (first, count) } else { (1, 60) };
    let (mut seen, mut failed) = (Seen::new(), BTreeMap::<String, Vec<u64>>::new());
    for seed in first..first + count {
        let history = random(seed, 30);
        match check(&history, None) {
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
        let short = shrink(random(seeds[0], 30), class);
        let error = check(&short, None).unwrap_err();
        println!("\n{} of {count} histories: {class}, first in {:?}", seeds.len(), &seeds[..seeds.len().min(5)]);
        println!("seed {}, as short as it gets:", seeds[0]);
        short.iter().for_each(|step| println!("    {step:?}"));
        println!("{error}");
    }
    assert!(failed.is_empty(), "{} classes of failures, see above", failed.len());
}

#[test]
fn wrong_answers_are_rejected() {
    use Fault::*;
    for (fault, expected) in [
        (Frame, " frame: "), (Order, " order: "), (Color, " paint item 1: "), (OldPaint, " paint item "), (Text, " text: "),
        (Handlers, " handlers: "), (StaysAfterRemoval, " order: "), (Leak, "after everything is removed: "),
        (SkippedStep, " frame: "),
    ] {
        let page = [
            Step::Create { kind: 0, parent: 0, at: 0, class: 0, text: 0 },
            Step::Create { kind: 2, parent: 1, at: 0, class: 0, text: 2 },
            Step::Create { kind: 0, parent: 1, at: 1, class: 0, text: 0 },
            Step::Press { node: 2, on: true },
            Step::Commit,
            Step::Class { node: 2, class: 6, leaf: false },
            Step::Remove { node: 1, keep: true },
        ];
        let history = if fault == StaysAfterRemoval { page.to_vec() } else { page[..6].to_vec() };
        assert_eq!(check(&history, None).err(), None, "{fault:?}: right without the fault");
        let error = check(&history, Some(fault)).expect_err(&format!("{fault:?} was accepted"));
        println!("{fault:?}: {error}");
        assert!(error.contains(expected), "{fault:?}: {error}");
    }
}
