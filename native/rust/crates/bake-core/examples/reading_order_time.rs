//! How long one accessibility tree and one Tab order take on a page of 1,000 views without a list.
//! Prints `{ "<case>": microseconds }`, the median of many calls. `reading-order-time.mjs` compares
//! the programs of two commits.
#![allow(unsafe_op_in_unsafe_fn)]

use bake_core::events::collect_focus_order;
use bake_core::{node::Node, tags::Tag};
use std::hint::black_box;
use std::ptr::null_mut;
use std::time::Instant;

#[path = "../tests/support/mod.rs"]
mod support;
use support::{MockDoc, mock_doc};

const WARM_UP: usize = 50;
const CALLS: usize = 400;

unsafe fn view(doc: &mut MockDoc, parent: *mut Node, attrs: usize) -> *mut Node {
    let node = doc.create_node(Tag::View);
    for i in 0..attrs {
        doc.set_attr(node, &format!("data-app-{i}"), Some("value"));
    }
    doc.insert_node(parent, node, null_mut());
    node
}

/// 10 sections with 9 rows of 10 cells: 1,000 views. The first cell of each row takes the focus.
unsafe fn page(attrs: usize) -> Box<MockDoc> {
    let mut doc = mock_doc();
    let root = doc.root;
    let mut views = 0;
    for _ in 0..10 {
        let section = view(&mut doc, root, attrs);
        views += 1;
        for _ in 0..9 {
            let row = view(&mut doc, section, attrs);
            views += 1;
            for cell in 0..10 {
                let node = view(&mut doc, row, attrs);
                views += 1;
                if cell == 0 {
                    doc.set_attr(node, "role", Some("button"));
                    doc.set_attr(node, "tabindex", Some("0"));
                    doc.set_attr(node, "aria-label", Some("Open"));
                }
            }
        }
    }
    assert_eq!(views, 1000);
    doc.commit(390., 844.);
    assert_eq!(collect_focus_order(doc.root).len(), 90);
    assert!(doc.a11y_snapshot().is_some());
    doc
}

fn median(mut call: impl FnMut()) -> f64 {
    let mut times: Vec<f64> = (0..WARM_UP + CALLS)
        .map(|_| {
            let start = Instant::now();
            call();
            start.elapsed().as_secs_f64() * 1e6
        })
        .skip(WARM_UP)
        .collect();
    times.sort_by(f64::total_cmp);
    times[CALLS / 2]
}

fn main() {
    let mut out = Vec::new();
    for attrs in [0, 4] {
        unsafe {
            let doc = page(attrs);
            let tree = median(|| drop(black_box(doc.a11y_snapshot())));
            let tab = median(|| drop(black_box(collect_focus_order(black_box(doc.root)))));
            out.push(format!("\"tree, {attrs} attributes a view\": {tree:.2}"));
            out.push(format!("\"tab, {attrs} attributes a view\": {tab:.2}"));
        }
    }
    println!("{{ {} }}", out.join(", "));
}
