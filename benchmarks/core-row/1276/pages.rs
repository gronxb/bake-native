//! A list with 1,000 rows, each with a text in it. See rules.md.
use crate::{
    Page, median,
    support::{MockDoc, mock_doc},
};
use bake_core::{
    doc::Doc,
    node::Node,
    style_keys::{StyleKey, UNIT_POINT},
    tags::Tag,
};
use std::{ptr::null_mut, time::Instant};

const COUNT: usize = 1000;

pub const PAGES: &[Page] = &[
    Page { name: "new-1000", items: COUNT, times: || unsafe { new_rows(2, 60) } },
    Page { name: "color-1000", items: COUNT, times: || unsafe { color(4, 60) } },
    Page { name: "own-1000", items: COUNT, times: || unsafe { own(4, 80) } },
    Page { name: "inline-1000", items: COUNT, times: || unsafe { pointer_events(true, 4, 40) } },
    Page { name: "class-1000", items: COUNT, times: || unsafe { pointer_events(false, 4, 40) } },
];

const RED: u32 = 0xffff0000;
const BLUE: u32 = 0xff0000ff;
const SHEET: &str = ".list { color: #ff0000 } .blue { color: #0000ff } .none { pointer-events: none } .row { height: 14px }";

type Row = (*mut Node, *mut Node);

struct List {
    doc: Box<MockDoc>,
    list: *mut Node,
    /// Each row and the text in it.
    rows: Vec<Row>,
}

impl List {
    /// With its rows, and committed once.
    unsafe fn new() -> Self {
        let mut doc = mock_doc();
        doc.load_stylesheet(SHEET);
        let list = doc.create_node(Tag::View);
        doc.set_class_list(list, "list");
        doc.insert_node(doc.root, list, null_mut());
        let mut all = Self { doc, list, rows: Vec::new() };
        all.rows = all.make();
        for &(row, _) in &all.rows {
            all.doc.insert_node(list, row, null_mut());
        }
        all.doc.commit(400., 20_000.);
        all.check(RED);
        all
    }

    /// New rows that are in no list yet.
    unsafe fn make(&mut self) -> Vec<Row> {
        (0..COUNT)
            .map(|_| {
                let row = self.doc.create_node(Tag::View);
                self.doc.set_class_list(row, "row");
                let text = self.doc.create_node(Tag::Text);
                self.doc.set_text(text, "Type");
                self.doc.insert_node(row, text, null_mut());
                (row, text)
            })
            .collect()
    }

    /// Every row and every text has the color of the list.
    unsafe fn check(&self, color: u32) {
        for (i, &(row, text)) in self.rows.iter().enumerate() {
            for node in [row, text] {
                assert_eq!((*node).computed.inherited.color, color, "WRONG STYLES: row {i}");
            }
        }
    }

    /// The ms from the first line of `change` out to the end of the commit. What the host noted is dropped before.
    unsafe fn timed(&mut self, change: impl FnOnce(&mut Self)) -> f64 {
        self.doc.host.calls.clear();
        let start = Instant::now();
        change(self);
        self.doc.commit(400., 20_000.);
        start.elapsed().as_secs_f64() * 1e3
    }
}

/// All rows out and as many new ones in.
unsafe fn new_rows(warm: usize, times: usize) -> Vec<f64> {
    let mut all = List::new();
    (0..warm + times)
        .map(|_| {
            let new = all.make();
            let ms = all.timed(|all| {
                all.rows.iter().for_each(|&(row, _)| all.doc.remove_node(all.list, row));
                new.iter().for_each(|&(row, _)| all.doc.insert_node(all.list, row, null_mut()));
            });
            let old = std::mem::replace(&mut all.rows, new);
            all.check(RED);
            // The old rows are freed outside the clock.
            for (row, text) in old {
                Doc::release_node_async(text);
                Doc::release_node_async(row);
            }
            all.doc.commit(400., 20_000.);
            ms
        })
        .skip(warm)
        .collect()
}

/// The list gets another color from a class, and every row and text inherits it.
unsafe fn color(warm: usize, times: usize) -> Vec<f64> {
    let mut all = List::new();
    (0..warm + times)
        .map(|n| {
            let (class, color) = if n % 2 == 0 { ("list blue", BLUE) } else { ("list", RED) };
            let ms = all.timed(|all| all.doc.set_class_list(all.list, class));
            all.check(color);
            ms
        })
        .skip(warm)
        .collect()
}

/// Every row has inline values that are not inherited, and gets another one of them.
unsafe fn own(warm: usize, times: usize) -> Vec<f64> {
    let mut all = List::new();
    for i in 0..COUNT {
        all.doc.set_style(all.rows[i].0, StyleKey::Width, 200., UNIT_POINT);
    }
    all.doc.commit(400., 20_000.);
    (0..warm + times)
        .map(|n| {
            let opacity = if n % 2 == 0 { 0.5 } else { 0.75 };
            let ms = all.timed(|all| {
                all.rows.iter().for_each(|&(row, _)| all.doc.set_style(row, StyleKey::Opacity, opacity, UNIT_POINT));
            });
            for (i, &(row, _)) in all.rows.iter().enumerate() {
                assert_eq!((*row).computed.opacity, opacity as f32, "WRONG STYLES: row {i}");
            }
            all.check(RED);
            ms
        })
        .skip(warm)
        .collect()
}

/// The list gets `pointer-events: none` and gives it up again, inline or from a class. On `main` the inline one stops at the list.
unsafe fn pointer_events(inline: bool, warm: usize, times: usize) -> Vec<f64> {
    let mut all = List::new();
    (0..warm + times)
        .map(|n| {
            let none = u8::from(n % 2 == 0);
            let ms = all.timed(|all| {
                if inline {
                    all.doc.set_style(all.list, StyleKey::PointerEvents, f64::from(none), UNIT_POINT);
                } else {
                    all.doc.set_class_list(all.list, if none == 1 { "list none" } else { "list" });
                }
            });
            assert_eq!((*all.list).computed.inherited.pointer_events, none, "WRONG STYLES: the list");
            let first = (*all.rows[0].0).computed.inherited.pointer_events;
            assert!(inline || first == none, "WRONG STYLES: the rows");
            for (i, &(row, _)) in all.rows.iter().enumerate() {
                assert_eq!((*row).computed.inherited.pointer_events, first, "WRONG STYLES: row {i}");
            }
            ms
        })
        .skip(warm)
        .collect()
}

/// No count decides here.
pub unsafe fn count() {}

/// One change with more and more rows is no question of this row. Only what `main` does with the inline value is said.
pub unsafe fn once() {
    let mut all = List::new();
    all.doc.set_style(all.list, StyleKey::PointerEvents, 1., UNIT_POINT);
    all.doc.commit(400., 20_000.);
    let reached = all.rows.iter().filter(|&&(row, _)| (*row).computed.inherited.pointer_events == 1).count();
    println!("SAY main: an inline pointer-events of the list reaches {reached} of {COUNT} rows (0 by the tests of #1276)");
    let one = median((0..5).map(|n| all.timed(|all| all.doc.set_style(all.list, StyleKey::Opacity, 0.5 + 0.1 * f64::from(n), UNIT_POINT))).collect());
    println!("SAY main: a new opacity of the list alone takes {one:.3} ms");
}
