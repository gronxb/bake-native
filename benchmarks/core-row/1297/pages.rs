//! The first commit of a new list with 1,000 rows, under three rules. See rules.md.
use crate::{
    Page,
    support::{MockDoc, mock_doc},
};
use bake_core::{node::Node, tags::Tag};
use std::{ptr::null_mut, time::Instant};

const COUNT: usize = 1000;

const PLAIN: Rule = Rule { selector: ".other", matches: |_| false };
const FIRST: Rule = Rule { selector: ".row:first-child", matches: |i| i == 0 };
const ODD: Rule = Rule { selector: ".row:nth-child(odd)", matches: |i| i % 2 == 0 };

// `plain-1000` is the first one, so that the same work goes before it on both sides.
pub const PAGES: &[Page] = &[
    Page { name: "plain-1000", items: COUNT, times: || unsafe { times(&PLAIN, 10, 80) } },
    Page { name: "first-1000", items: COUNT, times: || unsafe { times(&FIRST, 2, 9) } },
    Page { name: "odd-1000", items: COUNT, times: || unsafe { times(&ODD, 2, 9) } },
];

const YELLOW: u32 = 0xffffff00;
/// The steps so far. Only a program that counts has a number here: `countPatch` in row.mjs replaces this line.
const STEPS: fn() -> u64 = || 0;

struct Rule {
    selector: &'static str,
    /// Which rows, from 0, it makes yellow.
    matches: fn(usize) -> bool,
}

/// A new document with the rows in it, not committed yet.
unsafe fn list(rule: &Rule) -> (Box<MockDoc>, Vec<*mut Node>) {
    let mut doc = mock_doc();
    doc.load_stylesheet(&format!(".row {{ height: 14px }} {} {{ background-color: #ffff00 }}", rule.selector));
    let list = doc.create_node(Tag::View);
    doc.insert_node(doc.root, list, null_mut());
    let rows = (0..COUNT)
        .map(|_| {
            let row = doc.create_node(Tag::View);
            doc.set_class_list(row, "row");
            doc.insert_node(list, row, null_mut());
            row
        })
        .collect();
    (doc, rows)
}

/// The ms and the steps of one first commit. The document is made before the clock starts and freed after it stopped.
unsafe fn mount(rule: &Rule) -> (f64, u64) {
    let (mut doc, rows) = list(rule);
    let steps = STEPS();
    let start = Instant::now();
    doc.commit(400., 800.);
    let took = start.elapsed();
    let steps = STEPS() - steps;
    for (i, &row) in rows.iter().enumerate() {
        let yellow = (*row).computed.background_color == YELLOW;
        assert_eq!(yellow, (rule.matches)(i), "WRONG STYLES: row {i} under {}", rule.selector);
    }
    (took.as_secs_f64() * 1e3, steps)
}

unsafe fn times(rule: &Rule, warm: usize, times: usize) -> Vec<f64> {
    (0..warm + times).map(|_| mount(rule).0).skip(warm).collect()
}

/// No time: the most and the fewest steps in one of 3 mounts.
pub unsafe fn count() {
    for (name, rule) in [("first-1000", &FIRST), ("odd-1000", &ODD)] {
        let steps = [(); 3].map(|_| mount(rule).1);
        println!("COUNT {name} {} {}", steps.iter().max().unwrap(), steps.iter().min().unwrap());
    }
}

/// Nothing to say about `main` alone.
pub unsafe fn once() {}
