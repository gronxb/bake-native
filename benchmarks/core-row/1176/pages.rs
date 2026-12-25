//! A list that stays and gets all its rows new, under `.row:first-child`. See rules.md.
use crate::{
    Page, median,
    support::{MockDoc, mock_doc},
};
use bake_core::{doc::Doc, node::Node, tags::Tag};
use std::{ptr::null_mut, time::Instant};

pub const PAGES: &[Page] = &[
    Page { name: "rows-1000", items: 1000, times: || unsafe { replace(1000, 2, 9) } },
    Page { name: "rows-100", items: 100, times: || unsafe { replace(100, 10, 61) } },
];

const YELLOW: u32 = 0xffffff00;

unsafe fn list(rule: &str) -> (Box<MockDoc>, *mut Node) {
    let mut doc = mock_doc();
    doc.load_stylesheet(&format!(".row {{ height: 14px }} {rule} {{ background-color: #ffff00 }}"));
    let list = doc.create_node(Tag::View);
    doc.insert_node(doc.root, list, null_mut());
    (doc, list)
}

unsafe fn rows(doc: &mut MockDoc, count: usize) -> Vec<*mut Node> {
    (0..count)
        .map(|_| {
            let row = doc.create_node(Tag::View);
            doc.set_class_list(row, "row");
            row
        })
        .collect()
}

/// The first row is yellow and no other one is.
unsafe fn check(rows: &[*mut Node]) {
    for (i, &row) in rows.iter().enumerate() {
        assert_eq!((*row).computed.background_color == YELLOW, i == 0, "WRONG STYLES: row {i} of {}", rows.len());
    }
}

/// From the first old row out to the end of the commit with the new ones.
unsafe fn replace(count: usize, warm: usize, times: usize) -> Vec<f64> {
    let (mut doc, list) = list(".row:first-child");
    let mut old = rows(&mut doc, count);
    old.iter().for_each(|&row| doc.insert_node(list, row, null_mut()));
    doc.commit(400., 800.);
    check(&old);
    let mut all = Vec::new();
    for n in 0..warm + times {
        let new = rows(&mut doc, count);
        println!("CLOCK on"); // COUNT ONLY
        let start = Instant::now();
        old.iter().for_each(|&row| doc.remove_node(list, row));
        new.iter().for_each(|&row| doc.insert_node(list, row, null_mut()));
        doc.commit(400., 800.);
        let took = start.elapsed();
        println!("CLOCK off"); // COUNT ONLY
        check(&new);
        if n >= warm {
            all.push(took.as_secs_f64() * 1e3);
        }
        // The old rows are freed outside the clock.
        old.into_iter().for_each(|row| Doc::release_node_async(row));
        doc.commit(400., 800.);
        old = new;
    }
    all
}

unsafe fn mount(rule: &str, count: usize) -> f64 {
    let (mut doc, list) = list(rule);
    rows(&mut doc, count).into_iter().for_each(|row| doc.insert_node(list, row, null_mut()));
    let start = Instant::now();
    doc.commit(400., 800.);
    start.elapsed().as_secs_f64() * 1e3
}

/// How the time of one mount grows with the rows. The first rule asks for no position: the control.
pub unsafe fn once() {
    for rule in [".other", ".row:first-child", ".row:nth-child(odd)"] {
        let [a, b, c] = [250, 500, 1000].map(|count| median((0..3).map(|_| mount(rule, count)).collect()));
        println!("SAY one mount, {rule}: 250 rows {a:.3} ms, 500 rows {b:.3} ms (x {:.1}), 1,000 rows {c:.3} ms (x {:.1})", b / a, c / b);
    }
}
