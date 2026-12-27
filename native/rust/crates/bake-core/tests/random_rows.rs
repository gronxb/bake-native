//! Random lists (#1164): the law of `random_screens.rs` for a `List`, whose host binds rows to a few slots and
//! uses them again for other rows.
//!
//! For every sequence of changes to a list, after each commit every bound row shows what it shows in a new document with
//! the same rows bound at the same places, and an unbound slot shows in no hit test, layout dump or accessibility
//! frame. Authority: CSS computes style and layout from the current document, not from its past. Approved by Audit on
//! 2026-12-26.
//!
//! This law does not say that a result is right, only that the past does not matter.
//!
//! The test plays the host. Its recycler is a simple one of its own, not a copy of ours: from the offset, the heights of
//! the rows and the height of the list it binds slots, and it reports the size of the content, the offset and the place of each
//! slot. When the rows have heights of their own, it reads the height of a row after the commit that drew it, or later,
//! and counts with the height that the app expects until then. The app hears which row a slot has and draws it in the next commit, as the JavaScript of a list does. So a slot can
//! show the content of its last row for one commit, and the new document gets the content that the app gave last.
//!
//! Compared by the name of the row: every field that the mock host keeps of each shown view and its paint, what a grid of
//! points hits, the layout dump, the accessibility tree, and the boxes and the scroll range that JavaScript reads. The new
//! document has its slots in the order of the rows and no free ones.
//!
//! Limits, which only Audit may add to: the list runs down, without padding; no animated scroll;
//! which row keeps its place when others come or go, and where a scroll to a row stops; rules that count slots.
//! The lines "order" and "scroll" of the list's own view are left out. The offset and the scroll range are compared, as the
//! core tells them.
//!
//! Not looked at here, an open question: which of two rows that overlap lies on top. Every slot clips, and a point
//! that lies in two slots is left out: a row that grew reaches the next one until the host has read its height. On the web
//! the later row lies on top.
//!
//! `RANDOM_ROWS=<first seed>,<histories>` runs others, for example `RANDOM_ROWS=5000,1000`.
#![allow(unsafe_op_in_unsafe_fn)]

#[path = "support/marks.rs"]
mod marks;
#[path = "support/row_model.rs"]
mod row_model;
#[allow(dead_code, reason = "random_screens.rs uses the rest")]
#[path = "support/screen_model.rs"]
mod screen_model;
mod support;
#[path = "support/view_lines.rs"]
mod view_lines;

use bake_core::{
    a11y::AxNodeSnapshot,
    doc::Doc,
    layout::host_node_id,
    list_goal::Request,
    node::{Node, parse_list_scroll_index_attr},
    style_keys::{BAKE_LIST_FLAG_DYNAMIC_HEIGHT, HANDLER_PRESS, StyleKey, UNIT_POINT},
    tags::Tag,
};
use bake_host::{HostCall, MockViewId};
use row_model::*;
use std::{
    collections::{BTreeMap, HashMap},
    panic::{AssertUnwindSafe, catch_unwind},
    ptr::null_mut,
};
use support::{MockDoc, mock_doc};
use view_lines::view_lines;

/// The host binds rows this far outside the list too, in px.
const AROUND: f32 = 30.;
const FREE: &str = "a slot without a row";

/// Where the core tells what is on the screen. Each reads the slots in code of its own.
const VIEWS: &str = "views";
const HITS: &str = "hit test";
const DUMP: &str = "layout dump";
const A11Y: &str = "accessibility";
const RECTS: &str = "rects";
const SURFACES: [&str; 5] = [VIEWS, HITS, DUMP, A11Y, RECTS];

/// A line for each value, under where it was read.
type Lines = Vec<(&'static str, String)>;

struct Slot {
    node: *mut Node,
    inner: *mut Node,
    words: *mut Node,
    more: Option<*mut Node>,
    /// What the app gave last.
    look: Look,
    /// The row that the host bound, and its place.
    row: Option<(usize, f32)>,
}

/// A document with a list between two texts.
struct Screen {
    doc: Box<MockDoc>,
    above: *mut Node,
    list: *mut Node,
    below: *mut Node,
    slots: Vec<Slot>,
}

impl Screen {
    unsafe fn new(page: &Page) -> Self {
        let mut doc = mock_doc();
        doc.set_stylesheet("rows", SHEET);
        let [above, below] = ["Above", "Below"].map(|text| {
            let node = doc.create_node(Tag::Text);
            doc.set_text(node, text);
            node
        });
        let list = doc.create_node(Tag::List);
        for node in [above, list, below] {
            let root = doc.root;
            doc.insert_node(root, node, null_mut());
        }
        let mut screen = Self { doc, above, list, below, slots: Vec::new() };
        screen.settle(page);
        screen
    }

    /// Everything of the page but the content of the rows.
    unsafe fn settle(&mut self, page: &Page) {
        let (dark, scale, rtl) = page.settings;
        self.doc.set_environment(dark, scale, rtl, "en-US");
        self.doc.set_class_list(self.list, if page.shown { "list" } else { "list gone" });
        self.doc.set_style(self.list, StyleKey::Height, page.list_height().into(), UNIT_POINT);
        self.doc.set_style(self.list, StyleKey::ListItemCount, page.rows.len() as f64, UNIT_POINT);
        self.doc.set_style(self.list, StyleKey::ListItemHeight, page.row_height().into(), UNIT_POINT);
        let flags = if page.own_heights { BAKE_LIST_FLAG_DYNAMIC_HEIGHT } else { 0 };
        self.doc.set_style(self.list, StyleKey::ListFlags, flags.into(), UNIT_POINT);
        for slot in self.slots.iter().filter(|_| !page.own_heights) {
            self.doc.set_style(slot.node, StyleKey::Height, page.row_height().into(), UNIT_POINT);
        }
    }

    unsafe fn add_slot(&mut self, page: &Page, look: Look, row: Option<(usize, f32)>) {
        let doc = &mut self.doc;
        let (node, inner, words) = (doc.create_node(Tag::View), doc.create_node(Tag::View), doc.create_node(Tag::Text));
        doc.set_class_list(node, "slot");
        if !page.own_heights { doc.set_style(node, StyleKey::Height, page.row_height().into(), UNIT_POINT) }
        doc.set_class_list(words, "word");
        doc.set_class_list(inner, CLASSES[look.class]);
        doc.set_text(words, WORDS[look.words]);
        doc.set_attr(inner, "aria-label", LABELS[look.label]);
        doc.set_handlers(inner, if look.press { HANDLER_PRESS } else { 0 });
        doc.insert_node(inner, words, null_mut());
        doc.insert_node(node, inner, null_mut());
        doc.insert_node(self.list, node, null_mut());
        self.slots.push(Slot { node, inner, words, more: None, look, row });
        self.draw_more(self.slots.len() - 1);
    }

    /// The second text of a row, which some rows have.
    unsafe fn draw_more(&mut self, at: usize) {
        let slot = &mut self.slots[at];
        match (slot.look.more, slot.more) {
            (true, None) => {
                let more = self.doc.create_node(Tag::Text);
                self.doc.set_text(more, "more");
                self.doc.insert_node(slot.inner, more, null_mut());
                slot.more = Some(more);
            }
            (false, Some(more)) => {
                self.doc.remove_node(slot.inner, more);
                Doc::release_node_async(more);
                slot.more = None;
            }
            _ => {}
        }
    }

    /// Another row in the same nodes: the app sends only what differs.
    unsafe fn draw(&mut self, at: usize, look: Look) {
        let old = std::mem::replace(&mut self.slots[at].look, look);
        let (inner, words) = (self.slots[at].inner, self.slots[at].words);
        if old.class != look.class { self.doc.set_class_list(inner, CLASSES[look.class]) }
        if old.words != look.words { self.doc.set_text(words, WORDS[look.words]) }
        if old.label != look.label { self.doc.set_attr(inner, "aria-label", LABELS[look.label]) }
        if old.press != look.press { self.doc.set_handlers(inner, if look.press { HANDLER_PRESS } else { 0 }) }
        self.draw_more(at);
    }

    unsafe fn commit(&mut self, page: &Page) {
        self.doc.commit(page.window.0, page.window.1);
    }

    /// The size of the content and the offset, as a host reports them.
    unsafe fn report(&mut self, (width, height): (f32, f32), offset: f32) {
        self.doc.set_list_content_size(self.list, width, height);
        self.doc.set_scroll_offset(self.list, 0., offset);
    }

    /// The document that has no past: the bound rows of `of` in their order, with the same reports.
    unsafe fn fresh(of: &Self, page: &Page, reported: Option<((f32, f32), f32)>) -> Self {
        let mut screen = Self::new(page);
        let mut bound: Vec<_> = of.slots.iter().filter(|_| page.shown).filter_map(|slot| Some((slot.row?, slot.look))).collect();
        bound.sort_by_key(|((row, _), _)| *row);
        for (row, look) in bound {
            screen.add_slot(page, look, Some(row));
        }
        screen.commit(page);
        if let Some((content, offset)) = reported {
            screen.report(content, offset);
        }
        for slot in &screen.slots {
            let (row, y) = slot.row.unwrap();
            screen.doc.set_list_slot_layout(slot.node, Some(row as u32), 0., y);
        }
        screen
    }

    /// Each node with the name that both documents give it.
    unsafe fn names(&self) -> Vec<(*mut Node, String)> {
        let mut names = vec![
            (self.doc.root, "the page".to_owned()), (self.above, "the text above".into()),
            (self.list, "the list".into()), (self.below, "the text below".into()),
        ];
        for slot in &self.slots {
            let row = slot.row.map_or(FREE.to_owned(), |(row, _)| format!("row {row}"));
            names.push((slot.node, row.clone()));
            names.push((slot.inner, format!("box of {row}")));
            names.push((slot.words, format!("words of {row}")));
            names.extend(slot.more.map(|more| (more, format!("more of {row}"))));
        }
        names
    }

    unsafe fn lines(&self, page: &Page) -> Lines {
        let names = self.names();
        let nodes: HashMap<*mut Node, &str> = names.iter().map(|(node, name)| (*node, name.as_str())).collect();
        let who = |node: *mut Node| if node.is_null() { "nothing" } else { nodes.get(&node).copied().unwrap_or("an unknown node") };
        let mut lines = Lines::new();

        let ids: HashMap<u64, &str> = names.iter().map(|(node, name)| (host_node_id((**node).layout_id).bits(), name.as_str())).collect();
        let views: BTreeMap<MockViewId, &str> = names.iter().map(|(node, name)| (MockViewId((**node).view as usize), name.as_str())).collect();
        // The host hides the view of a free slot by itself.
        let free: Vec<_> = self.slots.iter().filter(|slot| slot.row.is_none()).map(|slot| MockViewId((*slot.node).view as usize)).collect();
        let mut left = vec![MockViewId((*self.doc.root).view as usize)];
        let mut out = Vec::new();
        while let Some(id) = left.pop() {
            if free.contains(&id) { continue }
            view_lines(&self.doc.host, id, &|id| views.get(&id).map(|n| (*n).to_owned()), &|id| ids.get(&id).map(|n| (*n).to_owned()), &mut out);
            left.extend(&self.doc.host.views[&id].children);
        }
        // The slots stand in the order in which the host asked for them, and it scrolls by itself.
        out.retain(|line| !["the list order: ", "the list scroll, "].iter().any(|own| line.starts_with(own)));
        out.push(format!("page height: {:?}", self.doc.host.page_heights.last()));
        lines.extend(out.into_iter().map(|line| (VIEWS, line)));

        let (width, height) = page.window;
        let bound = self.slots.iter().filter(|slot| page.shown && slot.row.is_some());
        let boxes: Vec<_> = bound.map(|slot| self.doc.node_rect(slot.node)).collect();
        for x in [3., width / 2., width - 3.] {
            for y in (0_u16..).map(|n| 2.5 + f32::from(n) * 7.).take_while(|y| *y < height) {
                if boxes.iter().filter(|slot| y >= slot.y && y < slot.y + slot.h).count() > 1 { continue }
                lines.push((HITS, format!("({x}, {y}): {}", who(self.doc.hit_test(x, y)))));
            }
        }

        for (i, entry) in self.doc.layout_dump_json().split("{\"path\":").enumerate() {
            let number = |key: &str| -> Option<usize> {
                let rest = &entry[entry.find(key)? + key.len()..];
                Some(rest[..rest.find(',')?].parse::<i64>().ok()? as usize)
            };
            let Some(node) = number("\"node_ptr\":").filter(|_| i > 0) else {
                lines.push((DUMP, format!("start: {entry}")));
                continue;
            };
            // Without its path, which counts the slots, and without addresses.
            let mut line = entry[entry.find(",\"tag\":").unwrap()..].to_owned();
            for key in ["\"host_id\":", "\"node_ptr\":", "\"text_node_ptr\":"] {
                if let Some(at) = line.find(key).map(|at| at + key.len()) {
                    let end = line[at..].find(',').map_or(line.len(), |end| at + end);
                    line.replace_range(at..end, "_");
                }
            }
            lines.push((DUMP, format!("{}: {line}", who(node as *mut Node))));
        }

        if let Some(tree) = self.doc.a11y_snapshot() {
            flatten(tree, "page", &mut lines);
        }

        let mut read = vec![self.above, self.below];
        if page.shown {
            read.push(self.list);
            read.extend(self.slots.iter().filter(|slot| slot.row.is_some()).flat_map(|slot| [slot.node, slot.inner, slot.words]));
            lines.push((RECTS, format!("scroll range: {:?}", self.doc.node_scroll_metrics(self.list))));
            lines.push((RECTS, format!("scroll offset: {:?}", ((*self.list).scroll_x, (*self.list).scroll_y))));
        }
        lines.extend(read.into_iter().map(|node| (RECTS, format!("{}: {:?}", who(node), self.doc.node_rect(node)))));
        lines.sort();
        lines
    }
}

/// A line for each element, by its place in the tree, which has the rows in their order.
fn flatten(mut element: AxNodeSnapshot, path: &str, lines: &mut Lines) {
    let children = std::mem::take(&mut element.children);
    // It is made of the address of the node.
    element.node_key = 0;
    lines.push((A11Y, format!("{path}: {element:?}")));
    for (i, child) in children.into_iter().enumerate() {
        flatten(child, &format!("{path}/{i}"), lines);
    }
}

/// All surfaces that differ, and the first line of each side that the other one has not.
fn difference(shows: &Lines, expected: &Lines) -> Option<String> {
    if shows == expected {
        return None;
    }
    let of = |lines: &Lines, surface: &str| lines.iter().filter(|line| line.0 == surface).cloned().collect::<Vec<_>>();
    let differ: Vec<_> = SURFACES.into_iter().filter(|surface| of(shows, surface) != of(expected, surface)).collect();
    let first = |a: &Lines, b: &Lines| a.iter().find(|line| !b.contains(line)).map_or("nothing".into(), |line| format!("{}: {}", line.0, line.1));
    Some(format!("[{}]\n  shows    {}\n  expected {}", differ.join(", "), first(shows, expected), first(expected, shows)))
}

/// A wrong answer that the check must reject.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Fault {
    /// A slot keeps the content of its last row.
    OldContent,
    /// A slot whose row went keeps answering for it.
    StaysBound,
    /// A place is 1/64 px too low.
    Shifted,
}

/// How often something happened: each kind of step that changed the screen, and the states below.
type Seen = BTreeMap<String, u32>;

const REUSED: &str = "a slot got another row";
const LEFT: &str = "a slot lost its row where it still was in view";
const GREW: &str = "the list got more slots";
const LIMITED: &str = "a shorter content moved the offset";
const APP_MOVED: &str = "a scroll of the app moved the list";
const STATES: [&str; 5] = [REUSED, LEFT, GREW, LIMITED, APP_MOVED];
const MEASURED: &str = "a row had another height than the list counted with";
const LATE: &str = "the host read a new height in a later commit";
/// Only when the rows have heights of their own.
const OWN_STATES: [&str; 2] = [MEASURED, LATE];

/// An app with a list, and the host that shows it.
struct Run {
    page: Page,
    screen: Screen,
    /// The page as the host got it in the last commit.
    host: Page,
    offset: f32,
    /// The size of the content and the offset of the last report.
    reported: Option<((f32, f32), f32)>,
    /// The heights that the host has read, by the key of the row.
    heights: HashMap<usize, f32>,
    /// The next commit reads no heights. Then the rows whose new height was not read.
    late: bool,
    unread: Vec<usize>,
    /// How many slots the host still needs.
    missing: usize,
    layouts: usize,
    /// The calls that the host has handled.
    heard: usize,
    /// The number of the last scroll to a row, of the app and of the host.
    asked: u32,
    done: u32,
    /// The host tells only the row of a slot, not its place.
    by_row: bool,
    fault: Option<Fault>,
    seen: Seen,
}

impl Run {
    unsafe fn new(host: Host, fault: Option<Fault>) -> Self {
        let page = Page::new(host == Host::OwnHeights);
        let screen = Screen::new(&page);
        let missing = ((page.list_height() + AROUND) / page.row_height()).ceil() as usize;
        Self {
            host: page.clone(), page, screen, offset: 0., reported: None, heights: HashMap::new(), late: false,
            unread: Vec::new(), missing, layouts: 0, heard: 0, asked: 0, done: 0,
            by_row: host == Host::ByRow, fault, seen: Seen::new(),
        }
    }

    /// The top of each row of the host, and the end of the last one.
    fn tops(&self) -> Vec<f32> {
        let expected = self.host.row_height();
        if !self.host.own_heights {
            return (0..=self.host.rows.len()).map(|row| row as f32 * expected).collect();
        }
        let mut tops = vec![0.];
        for row in &self.host.rows {
            tops.push(tops[tops.len() - 1] + self.heights.get(&row.key).copied().unwrap_or(expected));
        }
        tops
    }

    /// The largest offset of the list, as the host knows it.
    fn end_of_list(&self) -> f32 {
        (self.tops()[self.host.rows.len()] - self.host.list_height()).max(0.)
    }

    /// The host reads the heights of the rows that the last commit drew.
    unsafe fn measure(&mut self) {
        let late = std::mem::take(&mut self.late);
        for at in 0..self.screen.slots.len() {
            let slot = &self.screen.slots[at];
            let Some(row) = slot.row.and_then(|(row, _)| self.host.rows.get(row)).copied() else { continue };
            // A slot that was bound after the last commit still shows another row.
            if slot.look != row.look { continue }
            let height = self.screen.doc.node_layout_frame(slot.node).h;
            let known = self.heights.get(&row.key).copied().unwrap_or(self.host.row_height());
            if late {
                if height != known { self.unread.push(row.key) }
                continue;
            }
            self.heights.insert(row.key, height);
            if height != known {
                self.saw(MEASURED);
                if self.unread.contains(&row.key) { self.saw(LATE) }
            }
        }
        if !late { self.unread.clear() }
    }

    fn saw(&mut self, what: &str) {
        *self.seen.entry(what.to_owned()).or_default() += 1;
    }

    unsafe fn step(&mut self, step: Step) {
        self.page.change(step);
        match step {
            Step::UserScroll(place) => {
                // Nobody scrolls a list before it is on the screen.
                if self.reported.is_some() && self.host.shown {
                    let end = self.end_of_list();
                    self.offset = offset_at(place, end).min(end);
                    self.layout();
                }
            }
            Step::AppScroll(place) => {
                self.screen.doc.scroll_to(self.screen.list, 0., offset_at(place, self.page.end()), false);
                // With nothing to commit the list moves at once.
                if self.reported.is_some() && self.host.shown && self.hear() {
                    self.layout();
                }
            }
            Step::ToRow(place) => {
                self.asked += 1;
                let row = if place + 1 == PLACES { "end".to_owned() } else { (self.page.rows.len() * place / 7).to_string() };
                self.screen.doc.set_attr(self.screen.list, "data-bake-scroll-index", Some(&format!("{}:{row}:0", self.asked)));
            }
            Step::Late => self.late = true,
            _ => self.screen.settle(&self.page),
        }
    }

    /// The app draws the rows that the host asked for, then commits, and the host lays out its list.
    unsafe fn commit(&mut self) -> Result<Lines, String> {
        let first = self.reported.is_none() && self.screen.slots.is_empty();
        for at in 0..self.screen.slots.len() {
            let Some(&Row { look, .. }) = self.screen.slots[at].row.and_then(|(row, _)| self.page.rows.get(row)) else { continue };
            if self.fault == Some(Fault::OldContent) && self.screen.slots[at].look != look {
                self.fault = None;
                self.screen.slots[at].look = look;
            } else {
                self.screen.draw(at, look);
            }
        }
        for _ in 0..std::mem::take(&mut self.missing) {
            let at = self.screen.slots.len();
            // Before the host tells a row, slot `i` shows row `i`.
            let Some(&Row { look, .. }) = self.page.rows.get(at).or(self.page.rows.first()) else { break };
            let row = (first && at < self.page.rows.len()).then_some((at, at as f32 * self.page.row_height()));
            if first && row.is_none() { break }
            self.screen.add_slot(&self.page, look, row);
            if !first { self.saw(GREW) }
        }
        self.screen.commit(&self.page);
        let lost = marks::unreachable_marks(self.screen.doc.root);
        if !lost.is_empty() { return Err(format!("[marks]\n  shows    {lost:?}\n  expected none that the next commit cannot reach")) }
        if first && self.page.shown {
            self.check()?;
        }
        self.host = self.page.clone();
        if self.host.shown {
            if self.host.own_heights { self.measure() }
            self.hear();
            if let Some((seq, to, _)) = parse_list_scroll_index_attr(self.screen.list).filter(|to| to.0 > self.done) {
                self.done = seq;
                let to = match to {
                    Request::Row(row) => self.tops().get(row as usize).copied().unwrap_or(f32::MAX),
                    Request::End | Request::Offset => f32::MAX,
                };
                self.app_moves(to);
            }
            self.layout();
        }
        self.check()
    }

    /// Whether the list got a scroll of the app. The last one counts.
    unsafe fn hear(&mut self) -> bool {
        let list = MockViewId((*self.screen.list).view as usize);
        let calls = &self.screen.doc.host.calls;
        let to = calls[self.heard..].iter().rev().find_map(|call| match call {
            HostCall::SetScrollTo { view, y, .. } if *view == list => Some(*y),
            _ => None,
        });
        self.heard = calls.len();
        if let Some(to) = to { self.app_moves(to) }
        to.is_some()
    }

    fn app_moves(&mut self, to: f32) {
        let to = to.clamp(0., self.end_of_list());
        if to != self.offset { self.saw(APP_MOVED) }
        self.offset = to;
    }

    /// The host binds the rows in view to slots, and reports everything in one go.
    unsafe fn layout(&mut self) {
        let (tops, port, count) = (self.tops(), self.host.list_height(), self.host.rows.len());
        if self.offset > self.end_of_list() {
            self.offset = self.end_of_list();
            self.saw(LIMITED);
        }
        let (top, bottom) = (self.offset, self.offset + port);
        let near = |&row: &usize| tops[row] < bottom + AROUND && tops[row + 1] > top - AROUND;
        let wanted: Vec<_> = (0..count).filter(near).collect();
        let old: Vec<_> = self.screen.slots.iter().map(|slot| slot.row).collect();
        let boxes: Vec<_> = self.screen.slots.iter().map(|slot| self.screen.doc.node_layout_frame(slot.node).h).collect();
        for slot in &mut self.screen.slots {
            slot.row = slot.row.filter(|(row, _)| wanted.contains(row)).map(|(row, _)| (row, tops[row]));
        }
        let mut free: Vec<_> = (0..old.len()).filter(|&at| self.screen.slots[at].row.is_none()).collect();
        // Each time another slot comes first.
        self.layouts += 1;
        if !free.is_empty() {
            let turn = self.layouts % free.len();
            free.rotate_left(turn);
        }
        self.missing = 0;
        for row in wanted {
            if self.screen.slots.iter().any(|slot| slot.row.is_some_and(|bound| bound.0 == row)) { continue }
            let Some(at) = free.pop() else {
                self.missing += 1;
                continue;
            };
            self.screen.slots[at].row = Some((row, tops[row]));
            if old[at].is_some() { self.saw(REUSED) }
        }
        let content = (self.host.window.0, tops[count].max(port));
        self.reported = Some((content, self.offset));
        self.screen.report(content, self.offset);
        for (at, old) in old.into_iter().enumerate() {
            let (node, row) = (self.screen.slots[at].node, self.screen.slots[at].row);
            let Some((row, y)) = row else {
                if old.is_some_and(|(_, y)| y < bottom && y + boxes[at] > top) {
                    self.saw(LEFT);
                    if self.fault == Some(Fault::StaysBound) {
                        self.fault = None;
                        continue;
                    }
                }
                self.screen.doc.set_list_slot_layout(node, None, 0., 0.);
                continue;
            };
            if self.fault == Some(Fault::Shifted) {
                self.fault = None;
                self.screen.doc.set_list_slot_layout(node, Some(row as u32), 0., y + 1. / 64.);
            } else if self.by_row {
                self.screen.doc.set_list_slot_row(node, Some(row as u32));
            } else {
                self.screen.doc.set_list_slot_layout(node, Some(row as u32), 0., y);
            }
        }
    }

    unsafe fn check(&self) -> Result<Lines, String> {
        let shows = self.screen.lines(&self.page);
        let expected = Screen::fresh(&self.screen, &self.page, self.reported).lines(&self.page);
        difference(&shows, &expected).map_or(Ok(shows), Err)
    }

    /// Everything goes. No view and no node may be left.
    unsafe fn end(&mut self) -> Result<(), String> {
        let (page, screen) = (&self.page, &mut self.screen);
        for node in [screen.above, screen.list, screen.below] {
            let root = screen.doc.root;
            screen.doc.remove_node(root, node);
        }
        for (node, _) in screen.names().into_iter().skip(1) {
            Doc::release_node_async(node);
        }
        screen.commit(page);
        let left = (screen.doc.host.views_created - screen.doc.host.views_released, screen.doc.live_nodes);
        let empty = mock_doc().live_nodes;
        if left == (0, empty) { Ok(()) } else { Err(format!("[end]\n  shows    {left:?} views and nodes\n  expected (0, {empty})")) }
    }
}

/// The heights of the rows, and what the host tells of a slot.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Host {
    /// One height. It tells the row and its place.
    ByPlace,
    /// One height. It tells only the row.
    ByRow,
    /// Each row has the height of its content.
    OwnHeights,
}

/// The first difference after some commit, or what the history did.
unsafe fn run(history: &[Step], host: Host, fault: Option<Fault>) -> Result<Seen, String> {
    let mut run = Run::new(host, fault);
    let (mut steps, mut last, mut commits) = (Vec::new(), Lines::new(), 0);
    for &step in history {
        if step != Step::Commit {
            run.step(step);
            if step != Step::Late { steps.push(step) }
            continue;
        }
        commits += 1;
        let lines = run.commit().map_err(|error| format!("after commit {commits}: {error}"))?;
        if let [step] = steps[..] && lines != last {
            run.saw(&step.kind());
        }
        (steps, last) = (Vec::new(), lines);
    }
    run.end()?;
    Ok(run.seen)
}

/// A panic in the core is a failure like any other.
fn check(history: &[Step], host: Host, fault: Option<Fault>) -> Result<Seen, String> {
    catch_unwind(AssertUnwindSafe(|| unsafe { run(history, host, fault) })).unwrap_or_else(|panic| {
        let text = panic.downcast_ref::<String>().cloned();
        Err(format!("[panic]\n  shows    {}", text.or(panic.downcast_ref::<&str>().map(|s| (*s).into())).unwrap_or_default()))
    })
}

/// The surfaces and the value that differ, without numbers: failures with the same words count as one class.
fn class(error: &str) -> String {
    let surfaces = error.find('[').map_or("", |at| error[at..].lines().next().unwrap());
    let shows = error.lines().nth(1).unwrap_or_default().trim_start_matches("  shows    ");
    let value = shows.split(": ").take(2).collect::<Vec<_>>().join(": ");
    format!("{surfaces} {value}").chars().filter(|c| !c.is_ascii_digit()).collect()
}

/// Takes out halves, then smaller parts, then single steps, as long as it fails in the same way.
fn shrink(mut history: Vec<Step>, host: Host, kind: &str) -> Vec<Step> {
    let mut part = history.len();
    loop {
        let before = history.len();
        part = part.div_ceil(2);
        let mut at = 0;
        while at < history.len() {
            let mut shorter = history.clone();
            shorter.drain(at..(at + part).min(shorter.len()));
            if check(&shorter, host, None).is_err_and(|error| class(&error) == kind) { history = shorter } else { at += part }
        }
        if part <= 1 && history.len() == before {
            return history;
        }
    }
}

/// What was tried too rarely to prove anything: in 60 histories each kind of step has to change the screen 5 times, and each
/// state has to come up 5 times.
fn too_rare(seen: &Seen, states: &[&str], histories: u64) -> Vec<String> {
    let times = |what: &str| seen.get(what).copied().unwrap_or(0);
    let rare = KINDS.iter().chain(states).filter(|what| histories >= 60 && times(what) < 5);
    rare.map(|what| format!("{what}: only {} times", times(what))).collect()
}

/// The first seed and the number of histories.
fn asked() -> (u64, u64) {
    let given = std::env::var("RANDOM_ROWS").ok();
    let numbers: Vec<u64> = given.iter().flat_map(|s| s.split(',')).map(|n| n.parse().expect("<first seed>,<histories>")).collect();
    if let [first, count] = numbers[..] { (first, count) } else { (1, 1000) }
}

/// Runs the histories and prints what they did, and the shortest history of each class of failure. Returns what is wrong.
fn try_all(states: &[&str], host: impl Fn(u64) -> Host + Sync) -> Vec<String> {
    let (first, count) = asked();
    let history = |seed: u64| random(seed, 30, host(seed) == Host::OwnHeights);
    let threads = std::thread::available_parallelism().map_or(1, |n| n.get().min(8)) as u64;
    let one = |thread: u64| (first + thread..first + count).step_by(threads as usize).map(|seed| (seed, check(&history(seed), host(seed), None))).collect::<Vec<_>>();
    let one = &one;
    let results: Vec<_> = std::thread::scope(|scope| {
        let all: Vec<_> = (0..threads).map(|thread| scope.spawn(move || one(thread))).collect();
        all.into_iter().flat_map(|thread| thread.join().unwrap()).collect()
    });
    assert_eq!(results.len() as u64, count, "every seed ran");
    let (mut seen, mut failed) = (Seen::new(), BTreeMap::<String, Vec<u64>>::new());
    for (seed, result) in results {
        match result {
            Ok(one) => one.into_iter().for_each(|(what, n)| *seen.entry(what).or_default() += n),
            Err(error) => failed.entry(class(&error)).or_default().push(seed),
        }
    }
    println!("{count} histories ran, from seed {first}");
    seen.iter().for_each(|(what, n)| println!("{n:5} times: {what}"));
    let mut red = too_rare(&seen, states, count);
    for (class, seeds) in &mut failed {
        seeds.sort();
        let seed = seeds[0];
        let short = shrink(history(seed), host(seed), class);
        println!("\n{} of {count} histories: {class}, in {seeds:?}\nseed {seed}, as short as it gets:", seeds.len());
        short.iter().for_each(|step| println!("    {step:?}"));
        println!("{}", check(&short, host(seed), None).unwrap_err());
        red.push(format!("{class}: seeds {seeds:?}, see above"));
    }
    red
}

/// Every fourth history has a host that tells only the rows.
#[test]
fn the_rows_of_a_changed_list_show_what_they_show_in_a_new_one() {
    assert_eq!(try_all(&STATES, |seed| if seed % 4 == 0 { Host::ByRow } else { Host::ByPlace }), [""; 0]);
}

/// The same law for rows as high as their content, whose heights the host reads in the commit that draws them or later.
#[test]
fn rows_with_heights_of_their_own_show_what_they_show_in_a_new_list() {
    assert_eq!(try_all(&[&STATES[..], &OWN_STATES].concat(), |_| Host::OwnHeights), [""; 0]);
}

#[test]
fn a_run_that_tries_too_little_is_rejected() {
    let states = [&STATES[..], &OWN_STATES].concat();
    let full: Seen = KINDS.iter().chain(&states).map(|what| ((*what).to_owned(), 5)).collect();
    assert_eq!(too_rare(&full, &states, 60), [""; 0]);
    for &what in KINDS.iter().chain(&states) {
        let (mut less, mut never) = (full.clone(), full.clone());
        less.insert(what.into(), 4);
        never.remove(what);
        assert_eq!(too_rare(&less, &states, 60), [format!("{what}: only 4 times")]);
        assert_eq!(too_rare(&never, &states, 60), [format!("{what}: only 0 times")]);
    }
}

/// Each fault has to show on every surface that it belongs to: one that others catch says nothing about it.
#[test]
fn wrong_answers_are_rejected() {
    use Step::{Commit, Count, UserScroll};
    let end = UserScroll(7);
    for (fault, history, surfaces) in [
        (Fault::OldContent, vec![Commit, end, Commit], vec![VIEWS, DUMP, A11Y]),
        // Only row 0 stays, and nothing comes to the places of the others.
        (Fault::StaysBound, vec![Commit, Count(1), Commit], vec![HITS, DUMP, A11Y]),
        (Fault::Shifted, vec![Commit], vec![DUMP, A11Y, RECTS]),
    ] {
        for host in [Host::ByPlace, Host::OwnHeights] {
            let what = format!("{fault:?}, {host:?}");
            assert_eq!(check(&history, host, None).err(), None, "{what}: right without the fault");
            let error = check(&history, host, Some(fault)).expect_err(&format!("{what} was accepted"));
            println!("{what}: {error}");
            let differ = error.lines().next().unwrap();
            for surface in &surfaces {
                assert!(differ.contains(surface), "{what} does not show in {surface}: {error}");
            }
        }
    }
}
