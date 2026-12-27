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
//! No step focuses, types, animates or writes through a `ViewRef`, and there is no List, control or Modal.
//!
//! With scrolling, the new document has in each scroller the offset of the model (`scroll_model.rs`): an offset
//! within the range of the box stays there and never passes a new end, one outside is the overscroll of the host, and
//! a box that is hidden, moved, or no scroller for a while keeps its own (CSSOM View, measured in Chromium 159).
//! A commit that moves a box sends one command, to a place inside the new range on both axes. So an overscroll ends too
//! when only the other axis is limited. A box whose offset is outside after the commit got no command.
//! A scrolled box that gets `overflow: hidden` looks like a scroller at its offset, marked for the host as held.
//! Limits: no scroll of the app moves a hidden box (Chromium does that), and none comes in the event that hides or shows it.
//! Limits: no animated scroll, and nothing changes after an app scroll in the same event. The shift of a sticky box is
//! not seen: the hosts compute it, the core only sends its limits.
//! `NEVER_SENT` lists the values that a host has before it is told any.
//!
//! `RANDOM_SCREENS=<first seed>,<histories>` runs others, for example `RANDOM_SCREENS=5000,1000`.
#![allow(unsafe_op_in_unsafe_fn)]

#[path = "support/hidden_model.rs"]
mod hidden_model;
#[path = "support/marks.rs"]
mod marks;
#[path = "support/screen_model.rs"]
mod screen_model;
#[path = "support/scroll_model.rs"]
mod scroll_model;
mod support;

use bake_core::{doc::Doc, layout::host_node_id, node::{DIRTY_SUBTREE, Node}, style::Dim, style_keys::{HANDLER_PRESS, HOST_SCROLL_HELD}};
use bake_host::{HostCall, HostNodeKind, MockViewId, MockViewState, OwnedA11y, ResolvedA11y, Transform2D};
use screen_model::*;
use scroll_model::{HIDDEN, OVERSCROLL_ENDS, Offsets, is_inside, reversed, scrollers, settled, with_scrollers, with_scrolls};
use std::{
    collections::{BTreeMap, BTreeSet, HashMap, HashSet},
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

    unsafe fn offset(&self, item: usize) -> (f32, f32) {
        ((*self.nodes[&item]).scroll_x, (*self.nodes[&item]).scroll_y)
    }

    /// The host has scrolled its view, and reports it.
    unsafe fn host_scrolls(&mut self, item: usize, (x, y): (f32, f32)) {
        let node = self.nodes[&item];
        self.doc.host.views.get_mut(&MockViewId((*node).view as usize)).unwrap().scroll_to = Some((x, y, false));
        self.doc.set_scroll_offset(node, x, y);
    }

    /// A command that the document did not mean to send.
    unsafe fn command(&mut self, item: usize, (x, y): (f32, f32)) {
        let view = MockViewId((*self.nodes[&item]).view as usize);
        self.doc.host.calls.push(HostCall::SetScrollTo { view, x, y, animated: false });
    }

    /// The scroll commands that the host got since its call `heard`.
    unsafe fn told(&self, page: &Page, heard: usize) -> Vec<(usize, (f32, f32))> {
        let shown = self.nodes.iter().filter(|(i, _)| page.items[i].live).map(|(&item, &node)| (MockViewId((*node).view as usize), item));
        let shown: BTreeMap<_, _> = shown.collect();
        self.doc.host.calls[heard..].iter().filter_map(|call| match call {
            HostCall::SetScrollTo { view, x, y, .. } => Some((*shown.get(view)?, (*x, *y))),
            _ => None,
        }).collect()
    }

    /// The scroll range of each scroller that the host shows.
    unsafe fn ranges(&self, page: &Page) -> BTreeMap<usize, (f32, f32)> {
        let shown: HashSet<_> = shown(&self.doc).into_iter().collect();
        let mut ranges = BTreeMap::new();
        for (&item, &node) in self.nodes.iter().filter(|(i, _)| page.items[i].live) {
            let id = MockViewId((*node).view as usize);
            let mut range = self.doc.node_scroll_metrics(node).1;
            if item == 0 {
                range.1 = (self.doc.host.page_heights.last().copied().unwrap_or(0.) - page.window.1).max(0.);
            } else if !shown.contains(&id) || self.doc.host.views[&id].kind != HostNodeKind::ScrollView {
                continue;
            }
            // A range can be -0, and an offset is not.
            ranges.insert(item, (range.0 + 0., range.1 + 0.));
        }
        ranges
    }

    /// The boxes on the screen that the host has to hold where they are.
    unsafe fn held(&self, page: &Page) -> BTreeSet<usize> {
        let shown: HashSet<_> = shown(&self.doc).into_iter().collect();
        self.nodes.iter().filter(|(i, _)| page.items[i].live).filter(|(_, node)| {
            let id = MockViewId((***node).view as usize);
            shown.contains(&id) && self.doc.host.views[&id].handlers.is_some_and(|h| h.1 & HOST_SCROLL_HELD != 0)
        }).map(|(&item, _)| item).collect()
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
        // What is held is compared on its own, see `Screen::held`.
        let handlers = handlers.map(|(node, mask)| (node, mask & !HOST_SCROLL_HELD)).filter(|h| h.1 != 0).map(|(node, mask)| (who(node.bits()), mask));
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
        // -0 is the same place as 0.
        let scroll_to = scroll_to.map(|(x, y, animated)| (x + 0., y + 0., animated)).filter(|&to| to != (0., 0., false) || !matches!(kind, HostNodeKind::Root | HostNodeKind::ScrollView));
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
enum Fault { Frame, Order, Color, OldPaint, OldLines, Text, Handlers, PageHeight, StaysAfterRemoval, Leak, SkippedStep, PastTheEnd, OverscrollEnds, OldOffsetInHost, OffsetLost, CommandPastTheEnd, CommandInAnOverscroll, FreeToScroll, LostMark }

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
        Fault::FreeToScroll => first(&|v| v.handlers.is_some_and(|h| h.1 & HOST_SCROLL_HELD != 0))
            .map(|id| host.views.get_mut(&id).unwrap().handlers.as_mut().unwrap().1 ^= HOST_SCROLL_HELD),
        _ => None,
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
        Step::Scroll { app, .. } => format!("scroll by the {}", if app { "app" } else { "user" }),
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
    let mut offsets = Offsets::new();
    let (mut ran_out, mut any, mut written) = (Vec::new(), false, false);
    for step in settled(history) {
        if let Step::Scroll { node, app, x, y } = step {
            if let Some(to) = offsets.place(node, app, x, y).filter(|_| page.items[&node].live) {
                if app {
                    let to = offsets.for_the_app(node, to);
                    screen.doc.scroll_to(screen.nodes[&node], to.0, to.1, false);
                    offsets.ask(node, to);
                } else {
                    screen.host_scrolls(node, to);
                    offsets.moved(node, to);
                }
            }
            steps.push(step);
            continue;
        }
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
        let before = screen.nodes.contains_key(&2).then(|| screen.offset(2));
        let heard = screen.doc.host.calls.len();
        screen.commit(&page);
        if let Some(old) = old {
            (screen.doc.host.paint, screen.doc.host.paint_spans) = old;
        }
        commits += 1;
        if fault == Some(Fault::LostMark) {
            let item = *screen.nodes.keys().last().unwrap();
            (*screen.nodes[&item]).dirty |= DIRTY_SUBTREE;
        }
        let lost = marks::unreachable_marks(screen.doc.root);
        if !lost.is_empty() {
            return Err(format!("after commit {commits}\n  shows    marks: {lost:?}\n  expected marks: none that the next commit cannot reach"));
        }
        if let Some(fault) = fault.filter(|_| !planted) {
            planted = plant(&mut screen, fault);
        }
        if let Some(from) = before.filter(|_| commits > 2) {
            // The scroller is item 2, and its content ends at about 80.
            match fault {
                Some(Fault::PastTheEnd) => screen.host_scrolls(2, from),
                Some(Fault::OverscrollEnds) => screen.host_scrolls(2, (from.0, 80.)),
                Some(Fault::OffsetLost) => screen.host_scrolls(2, (0., 0.)),
                Some(Fault::CommandPastTheEnd) => screen.command(2, (0., -30.)),
                Some(Fault::CommandInAnOverscroll) => screen.command(2, (0., 0.)),
                Some(Fault::OldOffsetInHost) => {
                    let now = screen.offset(2);
                    screen.host_scrolls(2, from);
                    screen.doc.set_scroll_offset(screen.nodes[&2], now.0, now.1);
                }
                _ => {}
            }
        }
        let mut lines = screen.lines(&page);
        // A box of the new width around the lines of the old one, as if a cached box had kept them.
        if fault == Some(Fault::OldLines) && commits > 1 {
            lines.retain(|line| !line.starts_with(PIECE));
            lines.extend(last.iter().filter(|line| line.starts_with(PIECE)).cloned());
        }
        // A hidden box at an offset has to look like a scroller there, and only the mark for the host tells them apart.
        let marked = screen.held(&page);
        let may = offsets.may_hold(&page, &marked);
        let mut fresh = Screen::fresh(&with_scrollers(&page, &may));
        let ranges = fresh.ranges(&page);
        let told = screen.told(&page, heard);
        for &(item, to) in &told {
            // Each host makes another place of one that is past an end, so the document would not know where the box is.
            if let Some(&range) = ranges.get(&item).filter(|&&range| !is_inside(to, range)) {
                return Err(format!("after commit {commits}\n  shows    a command to {to:?}\n  expected one inside {range:?}"));
            }
        }
        offsets.commit(&page, &ranges, |item| screen.offset(item));
        // An offset that was outside before the commit and still is one belongs to the host, which ends it by itself.
        for (item, to) in told {
            let at = offsets.get(item);
            if ranges.get(&item).is_some_and(|&range| !is_inside(at, range)) {
                return Err(format!("after commit {commits}\n  shows    a command to {to:?}\n  expected none, for the host holds {at:?}"));
            }
        }
        let held = offsets.held(&may, &marked);
        if held != may { fresh = Screen::fresh(&with_scrollers(&page, &held)) }
        let on_screen: BTreeSet<_> = held.into_iter().filter(|item| ranges.contains_key(item)).collect();
        if marked != on_screen {
            return Err(format!("after commit {commits}\n  shows    held boxes: {marked:?}\n  expected held boxes: {on_screen:?}"));
        }
        for &item in ranges.keys().filter(|item| offsets.get(**item) != fresh.offset(**item)).collect::<Vec<_>>() {
            fresh.host_scrolls(item, offsets.get(item));
        }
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
    // The rarest state counts once in a history, so the law can ask for that many histories.
    seen.extend(offsets.seen.into_iter().map(|(what, n)| (what.to_owned(), (n, if what == OVERSCROLL_ENDS { 1 } else { n }))));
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

/// The same law for what changes in a hidden box. It must show nothing until the box comes back, and then all of it.
#[test]
fn a_screen_with_boxes_that_hide_and_show_shows_what_a_new_one_shows() {
    let (first, count) = asked();
    let (seen, failed) = try_all(first, count, |seed| hidden_model::hidden(seed, 8));
    let mut red = Vec::new();
    if !failed.is_empty() { red.push(format!("see above: {failed:?}")) }
    for wanted in ["class", "style"] {
        let changed: u32 = seen.iter().filter(|(name, _)| name.starts_with(wanted)).map(|(_, n)| n.1).sum();
        if count >= 60 && changed < 60 { red.push(format!("{wanted}: only {changed} times")) }
    }
    assert_eq!(red, [""; 0]);
}

/// The law with scrolling, on pages made for it and on the random ones.
#[test]
fn a_scrolled_screen_shows_what_a_new_one_shows_at_the_offsets_of_the_model() {
    const WANTED: [&str; 13] = [
        "scroll by the app", "scroll by the user", "Move", "class", "style", "Window",
        "an offset limited", "an offset kept away from the screen", "an offset back on the screen",
        "a hidden box at its offset", "a turn of a scrolled one", "a right-to-left box at an offset",
        OVERSCROLL_ENDS,
    ];
    let (first, count) = asked();
    println!("\npages with scrollers:");
    let (seen, made) = try_all(first, count, |seed| scrollers(seed, 30));
    println!("\nrandom pages:");
    let (_, mixed) = try_all(first, count, |seed| with_scrolls(seed, random(seed, 30)));
    let mut red = Vec::new();
    if !made.is_empty() { red.push(format!("pages with scrollers, see above: {made:?}")) }
    if !mixed.is_empty() { red.push(format!("random pages, see above: {mixed:?}")) }
    for wanted in WANTED {
        let changed: u32 = seen.iter().filter(|(name, _)| name.starts_with(wanted)).map(|(_, n)| n.1).sum();
        if count >= 60 && changed < 5 { red.push(format!("{wanted}: only {changed} times")) }
    }
    assert_eq!(red, [""; 0]);
}

/// The same law with boxes whose content starts at the lower end (`column-reverse`), which turn around too.
#[test]
fn a_scrolled_screen_with_reversed_boxes_shows_what_a_new_one_shows() {
    const WANTED: [&str; 4] =
        ["scroll by the app", "scroll by the user", "a reversed box at an offset", "a turn of a scrolled one, up or down"];
    let (first, count) = asked();
    let (seen, failed) = try_all(first, count, |seed| reversed(seed, 30));
    let mut red = Vec::new();
    if !failed.is_empty() { red.push(format!("see above: {failed:?}")) }
    for wanted in WANTED {
        let changed: u32 = seen.iter().filter(|(name, _)| name.starts_with(wanted)).map(|(_, n)| n.1).sum();
        if count >= 60 && changed < 5 { red.push(format!("{wanted}: only {changed} times")) }
    }
    assert_eq!(red, [""; 0]);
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

const LAST_BIT: &str = "item  frame, x";

/// Histories out of the first 2,000 of each kind that fail for a known reason (#1160), by class. Remove a line when its
/// repair lands: a listed seed that no longer fails in this way is red, so the list cannot outlive the fault.
const KNOWN: [(u64, &str); 4] = [
    // The place of a box differs in the last bit of its number.
    (77, LAST_BIT), (404, LAST_BIT), (1668, LAST_BIT), (1839, LAST_BIT),
];

/// A seed names one history on every target. The sum (FNV-1a) was calculated outside Rust, by the same generator written in
/// JavaScript with 64-bit numbers.
#[test]
fn a_seed_gives_the_same_history_on_every_target() {
    let text = format!("{:?}", scrollers(705, 30));
    let sum = text.bytes().fold(0xcbf2_9ce4_8422_2325_u64, |sum, byte| (sum ^ u64::from(byte)).wrapping_mul(0x100_0000_01b3));
    assert_eq!(sum, 0x9fa2_fcec_c366_aa9e, "{text}");
}

/// The seeds of `known` that do not fail as listed.
fn repaired(known: &[(u64, &'static str)], history: impl Fn(u64) -> Vec<Step>) -> Vec<String> {
    let fails_as = |seed| check(&history(seed), None).map_or_else(|error| class(&error), |_| "nothing".into());
    let now = known.iter().map(|&(seed, listed)| (seed, listed, fails_as(seed)));
    now.filter(|(_, listed, now)| now != listed).map(|(seed, listed, now)| format!("seed {seed}: listed {listed:?}, now {now:?}")).collect()
}

#[test]
fn the_known_failures_still_fail() {
    assert_eq!(repaired(&KNOWN, |seed| random(seed, 30)), [""; 0], "random pages");
    assert_eq!(repaired(&KNOWN, |seed| with_scrolls(seed, random(seed, 30))), [""; 0], "random pages that scroll");
    // The first history fails nowhere, so a line for it has to be told.
    assert_eq!(repaired(&[(1, LAST_BIT)], |seed| random(seed, 30)).len(), 1, "a seed that does not fail");
}

/// The two histories that found what another scale of the screen left behind: an inline box and the end of a scroll box.
#[test]
fn nothing_of_an_old_scale_stays() {
    for (what, history) in [("random page 1005", random(1005, 30)), ("page with scrollers 705", scrollers(705, 30))] {
        if let Err(error) = check(&history, None) {
            panic!("{what}: {error}");
        }
    }
}

/// Histories of the wide runs on pages that turn right-to-left. 568: a `ScrollView` whose style says nothing of `overflow`.
/// 507: it is held past its end while all its content goes. 647 and 1755: it is hidden while it is held. 1138: its child is
/// stretched, but its padding is wider than the box.
#[test]
fn the_pages_that_turn_of_the_wide_runs() {
    let red: Vec<_> = [
        ("random page 568", random(568, 30)),
        ("random page that scrolls 1138", with_scrolls(1138, random(1138, 30))),
        ("page with scrollers 507", scrollers(507, 30)),
        ("page with scrollers 647", scrollers(647, 30)),
        ("page with scrollers 1755", scrollers(1755, 30)),
    ]
    .into_iter()
    .filter_map(|(what, history)| check(&history, None).err().map(|error| format!("{what}: {error}")))
    .collect();
    assert!(red.is_empty(), "{}", red.join("\n"));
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
    const SCROLL: &str = "item 2 scroll, focus, direct opacity: ";
    for (fault, expected) in [
        (Frame, " frame: "), (Order, " order: "), (Color, " paint item 1: "), (OldPaint, " paint item "), (Text, " text: "),
        (Handlers, " handlers: "), (StaysAfterRemoval, " order: "), (Leak, "after everything is removed: "),
        (SkippedStep, " frame: "), (PageHeight, "page height: "), (OldLines, PIECE),
        (PastTheEnd, SCROLL), (OverscrollEnds, SCROLL), (OldOffsetInHost, SCROLL), (OffsetLost, SCROLL),
        (CommandPastTheEnd, "expected one inside "), (CommandInAnOverscroll, "expected none, for the host holds "),
        (FreeToScroll, "held boxes: {}"), (LostMark, "expected marks: "),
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
        // Its end is at 300, then at about 80. The user stands before it or past it.
        let scrolled = |y| [
            Step::Create { id: 2, kind: Kind::Scroll, parent: 0, at: 0, class: 0, text: 0 },
            Step::Style { node: 2, style: 26 },
            Step::Create { id: 3, kind: Kind::View, parent: 2, at: 0, class: 0, text: 0 },
            Step::Style { node: 3, style: 30 },
            Step::Commit,
            Step::Scroll { node: 2, app: false, x: 1, y },
            Step::Commit,
            Step::Style { node: 3, style: 31 },
        ];
        let history = match fault {
            PastTheEnd | OldOffsetInHost | OffsetLost | CommandPastTheEnd => scrolled(2).to_vec(),
            OverscrollEnds | CommandInAnOverscroll => scrolled(5).to_vec(),
            FreeToScroll => {
                let mut history = scrolled(2).to_vec();
                history[0] = Step::Create { id: 2, kind: Kind::View, parent: 0, at: 0, class: 0, text: 0 };
                *history.last_mut().unwrap() = Step::Style { node: 2, style: HIDDEN };
                history
            }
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
