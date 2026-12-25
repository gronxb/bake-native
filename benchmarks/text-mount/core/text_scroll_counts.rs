//! What a scroll of the text pages asks of the core and its host, beside a first mount (#532).
//! core.mjs puts this file into a checkout, the same one on every side. See ../README.md.
//!
//! The counts say whether the mount row can stand for scrolling. `time_of_a_visit` times the one thing they
//! cannot see: the core's visit of a text that did not change, in a commit with a layout.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::{
    node::Node,
    paint_effects::display::PaintList,
    style_keys::{StyleKey, UNIT_POINT},
    tags::Tag,
};
use bake_host::*;
use std::{cell::RefCell, collections::BTreeMap, ptr::null_mut, time::Instant};
use support::{MockDoc, mock_doc};

/// The two parity devices: Android and iOS.
const SCALES: [f32; 2] = [2.625, 3.];
const KINDS: [&str; 3] = ["wrapped", "fits", "address"];
/// The most measures one text may take, at its mount and when a slot is bound to it. `main` takes one for each kind, and #980 may
/// take one more. Only a host without a call for the characters may take five for `address`, which the core cuts.
fn limit(kind: &str, host: Host) -> usize {
    if kind == "address" && host == Host::Whole { 5 } else { 2 }
}

/// How a host tells widths. Each call is a measure like any other here.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Host {
    /// Only of a whole text: iOS before #980.
    Whole,
    /// Also of each character of a run in one call: Android.
    Runs,
    /// Also of each character of a word that is cut in one call: iOS with #980.
    Words,
}

/// core.mjs writes `false`, and takes the marked lines below out, on a side whose core has no such call.
const WORDS: bool = true;

fn hosts() -> Vec<(f32, Host)> {
    let hosts = [Host::Whole, Host::Runs, Host::Words].into_iter().filter(|&host| WORDS || host != Host::Words);
    hosts.flat_map(|host| SCALES.map(|dpr| (dpr, host))).collect()
}
thread_local! {
    static ADVANCES: RefCell<Vec<String>> = const { RefCell::new(Vec::new()) };
}

/// The rows of a page. More than any threshold of a mutation, and few enough to read.
const ROWS: usize = 12;

// The page's texts, as page/rows.ts writes them.
fn word(k: usize) -> String {
    let mut rest = (k * 7919) % 160_000;
    let mut text = String::new();
    for _ in 0..4 {
        let syllable = rest % 20;
        text.push(char::from(b"bdgkmnpsvz"[syllable / 2]));
        text.push(char::from(b"ae"[syllable % 2]));
        rest /= 20;
    }
    text + ["", "n", "ns"][k % 3]
}

fn text_of(kind: &str, row: usize) -> String {
    let words = |count: usize| (0..count).map(|i| word(row * 9 + i)).collect::<Vec<_>>();
    match kind {
        "address" => {
            let w = words(8);
            format!("R{row:04},{}.com/{}", w[0], w[1..].join("/"))
        }
        "wrapped" => format!("R{row:04} {}", words(4 + row % 6).join(" ")),
        _ => format!("R{row:04} {}", words(7).join(" ")),
    }
}

/// The page's own rules (page/App.tsrx).
const CSS: &str = "
body { margin: 0 }
.page { width: 100%; height: 90vh; background: #ffffff; }
.row { padding: 4px 12px; box-sizing: border-box; }
.text { line-height: 20px; color: #111111; }
.cut { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 1; overflow: hidden; text-overflow: ellipsis; }";

/// The row's place in a List (null in a page without one), the row and its text.
#[derive(Clone, Copy)]
struct Row {
    slot: *mut Node,
    row: *mut Node,
    text: *mut Node,
}

struct Page {
    doc: Box<MockDoc>,
    kind: &'static str,
    list: bool,
    /// The parent of the rows.
    rows: *mut Node,
    /// Beside the rows: its height changes only to make the core lay out the page.
    beside: *mut Node,
    mounted: Vec<(usize, Row)>,
}

impl Page {
    /// A page without rows, committed once. `list`: the page for scrolling, otherwise the one for the first mount.
    unsafe fn open(kind: &'static str, dpr: f32, list: bool, host: Host) -> Self {
        let mut doc = mock_doc();
        doc.dpr = dpr;
        if host == Host::Runs {
            doc.run_advances = Some(|_, text, size, _, _, _, _| {
                ADVANCES.with_borrow_mut(|asked| asked.push(text.to_owned()));
                // As wide as a character of the mock host. Every text of a page is ASCII.
                Some(vec![size * 0.6; text.len()])
            });
        }
        // <words>
        if host == Host::Words {
            doc.word_advances = Some(|_, _, text, size, _, _, _| {
                ADVANCES.with_borrow_mut(|asked| asked.push(text.to_owned()));
                Some(vec![size * 0.6; text.len()])
            });
        }
        // </words>
        doc.load_stylesheet(CSS);
        let root = doc.root;
        let page = doc.create_node(Tag::View);
        doc.insert_node(root, page, null_mut());
        let mut rows = page;
        if list {
            doc.set_class_list(page, "page");
            rows = doc.create_node(Tag::List);
            doc.set_attr(rows, "style", Some("flex: 1"));
            doc.set_style(rows, StyleKey::ListItemCount, 500., UNIT_POINT);
            doc.set_style(rows, StyleKey::ListItemHeight, f64::from(Self::height(kind)), UNIT_POINT);
            doc.insert_node(page, rows, null_mut());
        }
        let beside = doc.create_node(Tag::View);
        doc.set_style(beside, StyleKey::Height, 1., UNIT_POINT);
        doc.insert_node(root, beside, null_mut());
        let mut page = Self { doc, kind, list, rows, beside, mounted: Vec::new() };
        page.commit();
        page
    }

    fn height(kind: &str) -> u8 {
        if kind == "wrapped" { 96 } else { 48 }
    }

    /// Commits, and gives the calls the host got.
    unsafe fn commit(&mut self) -> Vec<HostCall> {
        self.doc.host.calls.clear();
        ADVANCES.take();
        self.commit_more()
    }

    /// Commits, and gives the calls since the last `clear`.
    unsafe fn commit_more(&mut self) -> Vec<HostCall> {
        self.doc.commit(390., 844.);
        let mut calls = std::mem::take(&mut self.doc.host.calls);
        calls.extend(ADVANCES.take().iter().map(|text| {
            let req = TextMeasureReq { text_ptr: text.as_ptr(), text_len: text.len(), ..Default::default() };
            HostCall::MeasureText { req: OwnedTextMeasureReq::from_raw(&req), result: Size::new(0., 0.) }
        }));
        calls
    }

    /// Adds rows without a commit.
    unsafe fn add(&mut self, rows: impl IntoIterator<Item = usize>) {
        let height = Self::height(self.kind);
        for n in rows {
            let mut parent = self.rows;
            let mut slot = null_mut();
            if self.list {
                slot = self.doc.create_node(Tag::View);
                self.doc.set_attr(slot, "style", Some(&format!("width: 100%; height: {height}px")));
                self.doc.insert_node(parent, slot, null_mut());
                self.doc.set_list_slot_row(slot, Some(n as u32));
                parent = slot;
            }
            let row = self.doc.create_node(Tag::View);
            self.doc.set_class_list(row, "row");
            self.doc.set_attr(row, "style", Some(&format!("height: {height}px")));
            self.doc.insert_node(parent, row, null_mut());
            let text = self.doc.create_node(Tag::Text);
            self.doc.set_class_list(text, if self.kind == "wrapped" { "text" } else { "text cut" });
            self.doc.set_attr(text, "style", Some("width: 280px; font-size: 15px"));
            self.doc.set_text(text, &text_of(self.kind, n));
            self.doc.insert_node(row, text, null_mut());
            self.mounted.push((n, Row { slot, row, text }));
        }
    }

    /// The pieces of text that the core sent for a row: 0 when its host lays the text out.
    unsafe fn pieces(&self, row: Row) -> usize {
        let paint = self.doc.host.paint.get(&view(row.text));
        paint
            .and_then(|words| PaintList::borrow((*row.text).paint_span, words))
            .and_then(|list| list.box_paint())
            .map_or(0, |paint| paint.inline_texts.len())
    }

    /// The rows are those of the page: the height of each text says how many lines it has.
    unsafe fn check(&self) {
        for &(n, row) in &self.mounted {
            let height = self.doc.node_rect(row.text).h;
            let lines = if self.kind == "wrapped" { 40.0..=80.0 } else { 20.0..=20.0 };
            assert!(lines.contains(&height), "{} row {n} is {height} px high", self.kind);
        }
    }
}

unsafe fn view(node: *mut Node) -> MockViewId {
    MockViewId((*node).view as usize)
}

type Kinds = BTreeMap<String, usize>;

/// The calls of one commit, by what they are for.
#[derive(Debug, Default, PartialEq)]
struct Calls {
    /// The row that is asked for: its view and its text.
    writes: Kinds,
    /// Its place in the List.
    slot: Kinds,
    /// Measures of its text or of a part of it. No other row has one of its words.
    measures: usize,
    /// Everything else: the other rows, the List, the commit itself.
    rest: Kinds,
    /// Measures of no row: "Ag", "W" and "…". The core keeps their size.
    shared: usize,
    /// Measures of the text of another row, or of a part of it.
    others: usize,
}

impl Calls {
    fn total(&self) -> usize {
        self.writes.values().sum::<usize>() + self.measures
    }
}

/// The view a call is about. A child that is put into its parent is about the child.
fn subject(call: &HostCall) -> Option<MockViewId> {
    use HostCall::*;
    Some(match call {
        CreateView { returned, .. } => *returned,
        InsertChild { child, .. } | RemoveChild { child, .. } => *child,
        ReleaseView { view }
        | SetFrame { view, .. }
        | SetVisual { view, .. }
        | SetTransform { view, .. }
        | SetText { view, .. }
        | SetTextInsets { view, .. }
        | SetImage { view, .. }
        | SetControl { view, .. }
        | SetCustom { view, .. }
        | SetSticky { view, .. }
        | SetScrollTo { view, .. }
        | SetTransformDirect { view, .. }
        | SetOpacityDirect { view, .. }
        | SetListConfig { view, .. }
        | ListScrollTo { view, .. }
        | SetHandlers { view, .. }
        | SetA11y { view, .. }
        | SetFocus { view, .. } => *view,
        OnCommitEnd | MeasureText { .. } | RequestFrame | StartHttp { .. } | InvokeModule { .. } => return None,
    })
}

fn name(call: &HostCall) -> String {
    let said = format!("{call:?}");
    said[..said.find([' ', '{']).unwrap_or(said.len())].to_owned()
}

unsafe fn calls_for(calls: &[HostCall], row: Row, text: &str) -> Calls {
    let own = [view(row.row), view(row.text)];
    let slot = (!row.slot.is_null()).then(|| view(row.slot));
    let mut found = Calls::default();
    for call in calls {
        if let HostCall::MeasureText { req, .. } = call {
            *(match &*req.text {
                "Ag" | "W" | "…" => &mut found.shared,
                own if text.contains(own) => &mut found.measures,
                _ => &mut found.others,
            }) += 1;
            continue;
        }
        let of = subject(call);
        let kinds = match of {
            Some(id) if own.contains(&id) => &mut found.writes,
            Some(id) if slot == Some(id) => &mut found.slot,
            _ => &mut found.rest,
        };
        *kinds.entry(name(call)).or_default() += 1;
    }
    found
}

/// No call is about a row that was there before.
unsafe fn others_rest(calls: &[HostCall], page: &Page, except: usize) {
    for &(n, row) in &page.mounted {
        if n == except {
            continue;
        }
        let views: Vec<_> = [row.slot, row.row, row.text].into_iter().filter(|n| !n.is_null()).map(|n| view(n)).collect();
        let about: Vec<_> = calls.iter().filter(|c| subject(c).is_some_and(|id| views.contains(&id))).collect();
        assert!(about.is_empty(), "{}: row {n} did not change, but the host got {about:?}", page.kind);
    }
}

/// Count 1. The mount row divides the time of a full page by its rows. That is the cost of a row that comes alone only
/// when it needs the same calls, and no other call.
#[test]
fn a_row_mounted_alone_has_the_calls_of_a_row_in_a_full_page() {
    unsafe {
        for (dpr, host) in hosts() {
            for kind in KINDS {
                let last = ROWS - 1;
                let text = text_of(kind, last);
                let full = |list| {
                    let mut page = Page::open(kind, dpr, list, host);
                    page.add(0..ROWS);
                    let calls = page.commit();
                    page.check();
                    calls_for(&calls, page.mounted[last].1, &text)
                };
                let (first_mount, full_list) = (full(false), full(true));

                // After the other rows, so the sizes that all rows share are known.
                let mut page = Page::open(kind, dpr, true, host);
                page.add(0..last);
                page.commit();
                page.add([last]);
                let calls = page.commit();
                others_rest(&calls, &page, last);
                let after = calls_for(&calls, page.mounted[last].1, &text);

                // As the first row, with an empty word cache.
                let mut page = Page::open(kind, dpr, true, host);
                page.add([last]);
                let calls = page.commit();
                let fresh = calls_for(&calls, page.mounted[0].1, &text);

                println!(
                    "COUNT mount {kind} {dpr} host={host:?}: writes={} measures={} shared={} pieces={} {:?}",
                    after.writes.values().sum::<usize>(), after.measures, fresh.shared, page.pieces(page.mounted[0].1), after.writes,
                );
                assert!(after.measures > 0 && after.writes.contains_key("SetText"), "{kind}: {after:?}");
                assert!(after.measures <= limit(kind, host), "{kind} {dpr} host={host:?}: {} measures, not {}", after.measures, limit(kind, host));
                for (what, other) in [("in the first mount", &first_mount), ("in a full List", &full_list), ("as the first row", &fresh)] {
                    assert_eq!((&after.writes, after.measures), (&other.writes, other.measures), "{kind} {dpr}: alone and {what}");
                }
                for (what, other) in [("in a full List", &full_list), ("as the first row", &fresh)] {
                    assert_eq!(after.slot, other.slot, "{kind} {dpr}: the slot, alone and {what}");
                }
                // The full List also has the slots and rows beside this one in `rest`: what is not about a view of a row is left.
                assert_eq!(after.rest, fresh.rest, "{kind} {dpr}: the commit after others and as the first row");
                assert_eq!(after.rest, Kinds::from([("OnCommitEnd".to_owned(), 1)]), "{kind} {dpr}: an added row and nothing else");
                assert_eq!((after.others, fresh.others), (0, 0), "{kind} {dpr}: no text of another row is measured");
                assert!(full_list.others >= last, "{kind} {dpr}: a full List measures its other rows too");
                assert_eq!(after.shared, 0, "{kind} {dpr}: the shared sizes are known");
                assert_eq!(fresh.shared, full_list.shared, "{kind} {dpr}: the shared sizes are asked for once");
            }
        }
    }
}

/// What a scroll does on a device: a slot that has left the screen gets the text of another row. The two counts are
/// printed, and the higher one goes into the limit.
#[test]
fn a_slot_bound_to_another_row_leaves_the_others_alone() {
    unsafe {
        for (dpr, host) in hosts() {
            for kind in KINDS {
                // All six lengths of `wrapped`.
                for next in 20..26 {
                    let text = text_of(kind, next);
                    let mut alone = Page::open(kind, dpr, true, host);
                    alone.add([next]);
                    let calls = alone.commit();
                    let mount = calls_for(&calls, alone.mounted[0].1, &text);

                    let mut page = Page::open(kind, dpr, true, host);
                    page.add(0..ROWS);
                    page.commit();
                    let slot = page.mounted[0].1;
                    page.doc.host.calls.clear();
                    page.doc.set_text(slot.text, &text);
                    page.doc.set_list_slot_row(slot.slot, Some(next as u32));
                    let calls = page.commit_more();
                    page.mounted[0].0 = next;
                    page.check();
                    others_rest(&calls, &page, next);
                    let bind = calls_for(&calls, slot, &text);
                    println!(
                        "COUNT bind {kind} {dpr} host={host:?} row {next}: bind={} mount={} measures={} of {} pieces={} {:?} rest={:?}",
                        bind.total(), mount.total(), bind.measures, mount.measures, page.pieces(slot), bind.writes, bind.rest,
                    );
                    assert!(bind.writes.contains_key("SetText"), "{kind} {dpr}: the new text is sent");
                    for (when, measures) in [("bind", bind.measures), ("mount", mount.measures)] {
                        assert!(measures <= limit(kind, host), "{when} {kind} {dpr} host={host:?} row {next}: {measures} measures, not {}", limit(kind, host));
                    }
                    assert_eq!(page.pieces(slot), alone.pieces(alone.mounted[0].1), "{kind} {dpr}: drawn as a new row");
                }
            }
        }
    }
}

/// Count 2 and the core's visit: a scroll step that brings no row asks and writes nothing, and visits no node.
#[test]
fn a_scroll_step_without_a_new_row_does_nothing() {
    unsafe {
        for dpr in SCALES {
            for kind in KINDS {
                let mut page = Page::open(kind, dpr, true, Host::Whole);
                page.add(0..ROWS);
                page.commit();
                let list = page.rows;
                for step in 1..=10 {
                    page.doc.host.calls.clear();
                    page.doc.set_scroll_offset(list, 0., step as f32 * 3.3);
                    let stats = page.doc.commit(390., 844.);
                    let calls = &page.doc.host.calls;
                    assert!(calls.is_empty(), "{kind} {dpr}: step {step} made {calls:?}");
                    assert_eq!((stats.nodes_visited, stats.host_calls), (0, 0), "{kind} {dpr}: step {step}");
                    assert_eq!(stats.layout_ms, 0., "{kind} {dpr}: step {step}");
                }
            }
        }
    }
}

/// `core.mjs reach` runs it twice: red without the planted measure, and green with it. The measure is planted where #980 looks at the
/// words of a text, so this says that the code that is new runs once for every text of the first mount, which is what the rows time.
#[test]
#[ignore = "only with the planted measure of core.mjs"]
fn the_planted_measure_is_asked_once_for_each_text() {
    println!(); // the test's name can stand in front of the first line
    unsafe {
        let mut wrong = 0;
        for (dpr, host) in hosts() {
            for kind in KINDS {
                let mut page = Page::open(kind, dpr, false, host);
                page.add(0..ROWS);
                let calls = page.commit();
                let mut asked: Vec<_> = calls
                    .iter()
                    .filter_map(|call| if let HostCall::MeasureText { req, .. } = call { req.text.strip_prefix("planted ") } else { None })
                    .collect();
                asked.sort_unstable();
                let all: Vec<_> = (0..ROWS).map(|row| text_of(kind, row)).collect();
                println!("PLANTED {kind} {dpr} host={host:?}: {} of {ROWS}", asked.len());
                wrong += usize::from(asked != all);
            }
        }
        assert_eq!(wrong, 0);
    }
}

/// ns for one commit that lays out the page and changes no text.
unsafe fn relayout(page: &mut Page, times: u32) -> f64 {
    let beside = page.beside;
    let start = Instant::now();
    for i in 0..times {
        page.doc.set_style(beside, StyleKey::Height, f64::from(1 + i % 2), UNIT_POINT);
        page.doc.commit(390., 844.);
        page.doc.host.calls.clear();
    }
    start.elapsed().as_nanos() as f64 / f64::from(times)
}

/// Prints "text-<kind>-visit visitNs=<ns> stepNs=<ns>". visitNs: what one more row in the List adds to a commit that lays out
/// the page but not this row: the visit of its slot, its view and its text. stepNs: that commit with 20 rows.
/// Run it in a release build, alone: core.mjs build, then run.py core-visit.
#[test]
#[ignore = "a time, not a check"]
fn time_of_a_visit() {
    const FEW: usize = 10;
    const MANY: usize = 50;
    println!();
    unsafe {
        for kind in KINDS {
            let mut pages = [FEW, MANY, 20].map(|rows| {
                let mut page = Page::open(kind, 2.625, true, Host::Whole);
                page.add(0..rows);
                page.commit();
                page.check();
                // Nothing but the box beside the rows gets a call: the texts are visited and stay as they are.
                page.doc.set_style(page.beside, StyleKey::Height, 3., UNIT_POINT);
                let calls = page.commit();
                others_rest(&calls, &page, usize::MAX);
                assert!(!calls.iter().any(|c| matches!(c, HostCall::MeasureText { .. })), "{kind}: a text was measured again");
                relayout(&mut page, 200);
                page
            });
            // In turns, so a slower moment of the machine reaches all three.
            let mut samples: Vec<[f64; 3]> =
                (0..41).map(|_| pages.each_mut().map(|page| relayout(page, 200))).collect();
            let mut median = |of: &dyn Fn(&[f64; 3]) -> f64| {
                samples.sort_by(|a, b| of(a).total_cmp(&of(b)));
                of(&samples[samples.len() / 2])
            };
            let visit = median(&|s| (s[1] - s[0]) / (MANY - FEW) as f64);
            let step = median(&|s| s[2]);
            println!("text-{kind}-visit visitNs={visit:.2} stepNs={step:.1}");
        }
    }
}
