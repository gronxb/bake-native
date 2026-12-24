//! Time of one commit that lays out 1,000 boxes, and of one that lays out nothing (#579). Not in the PR.
//! A commit without a layout is shorter than a step of the clock allows, so 1,000 of them are timed together.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, style_keys::HANDLER_LAYOUT, tags::Tag};
use std::{hint::black_box, ptr::null_mut, time::Instant};
use support::{MockDoc, mock_doc};

unsafe fn view(doc: &mut MockDoc, parent: *mut Node, style: &str) -> *mut Node {
    let node = doc.create_node(Tag::View);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(parent, node, null_mut());
    node
}

/// 100 rows of 9 boxes. The median time of `COMMITS` commits, in ns.
unsafe fn row(name: &str, listeners: usize, resize: bool) {
    const COMMITS: usize = 400;
    let batch: u128 = if resize { 1 } else { 1000 };
    let mut doc = mock_doc();
    let root = doc.root;
    let mut seen = 0;
    for _ in 0..100 {
        let row = view(&mut doc, root, "flex-direction: row; height: 20px");
        for _ in 0..9 {
            let cell = view(&mut doc, row, "flex: 1");
            if seen < listeners {
                doc.set_handlers(cell, HANDLER_LAYOUT);
            }
            seen += 1;
        }
    }
    doc.commit(400., 2000.);
    let mut times = Vec::with_capacity(COMMITS);
    for i in 0..COMMITS + 40 {
        let width = if resize && i % 2 == 0 { 390. } else { 400. };
        let from = Instant::now();
        for _ in 0..batch {
            black_box(doc.commit(width, 2000.));
        }
        if i >= 40 {
            times.push(from.elapsed().as_nanos() as f64 / batch as f64);
        }
    }
    times.sort_by(f64::total_cmp);
    println!("BENCH {name} {:.3}", times[COMMITS / 2]);
}

#[test]
#[ignore]
fn bench() {
    unsafe {
        row("no-listener", 0, true);
        row("one-listener", 1, true);
        row("all-listeners", 900, true);
        row("nothing-changed", 0, false);
    }
}
