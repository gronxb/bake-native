// Fixed inputs, no platform host. Check the work and output, never a wall-clock threshold.
use super::*;
use bake_host::MockHostConfig;
use std::hint::black_box;
use std::ptr::null_mut;
use std::time::{Duration, Instant};

fn median(label: &str, mut run: impl FnMut() -> Duration) {
    run(); // warm up
    let mut samples: [_; 7] = std::array::from_fn(|_| run());
    samples.sort_unstable();
    eprintln!("{label}: median {:?}/op", samples[3]);
}

fn row(count: usize) -> (Box<Doc<MockHostConfig>>, Vec<*mut Node>) {
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let mut children = Vec::with_capacity(count);
    for _ in 0..count {
        unsafe {
            let child = doc.create_baked_node(Tag::View);
            doc.insert_node(doc.root, child, null_mut());
            children.push(child);
        }
    }
    (doc, children)
}

fn measure_siblings(count: usize, source: usize, selector: &str) {
    let (mut doc, nodes) = row(count);
    let affected = if source == 0 {
        &nodes[1..]
    } else {
        &nodes[..source]
    };
    unsafe {
        doc.load_stylesheet(&format!("{selector} {{ opacity: 0.5 }}"));
        for &node in &nodes {
            doc.set_class_list(node, "item");
        }
        doc.commit(390.0, 844.0);
        let mut active = false;
        median(&format!("invalidate {selector} across {count} children"), || {
            active = !active;
            doc.set_class_list(nodes[source], if active { "active" } else { "" });
            // Exclude the CSS cascade, layout and output checks from invalidation time.
            let start = Instant::now();
            doc.invalidate_selectors();
            let elapsed = start.elapsed();
            assert!(affected.iter().all(|&n| (*n).dirty & DIRTY_STYLE != 0));
            doc.commit(390.0, 844.0);
            let opacity = if active { 0.5 } else { 1.0 };
            assert!(affected.iter().all(|&n| (*n).computed.opacity == opacity));
            elapsed
        });
    }
}

#[test]
fn following_siblings() {
    for count in [128, 512] {
        measure_siblings(count, 0, ".active ~ .item");
    }
}

#[test]
fn preceding_siblings() {
    measure_siblings(128, 127, ".item:has(~ .active)");
}

#[test]
fn sparse_update() {
    let (mut doc, nodes) = row(512);
    unsafe {
        let initial = doc.commit(390.0, 844.0);
        let mut visited = 0;
        let target = nodes[256];
        let mut width = 10.0;
        median("one width change in 512 children", || {
            width = 30.0 - width;
            doc.set_style(target, StyleKey::Width, width, UNIT_POINT);
            let start = Instant::now();
            let stats = doc.commit(390.0, 844.0);
            let elapsed = start.elapsed();
            assert_eq!((*target).applied.frame.unwrap().w, width as f32);
            visited = stats.nodes_visited;
            assert!(visited <= 2, "visited {visited}");
            doc.set_style(target, StyleKey::Width, width, UNIT_POINT);
            assert_eq!(doc.commit(390.0, 844.0).nodes_visited, 0);
            elapsed
        });
        eprintln!(
            "restyle visits: initial {}, changed {visited}, repeated 0",
            initial.nodes_visited
        );
    }
}

#[test]
fn balanced_heading() {
    let text = "one two three four five";
    let mut calls = 0;
    // A monospace width isolates line breaking from platform font measurement.
    let output = balance_text_lines(text, 19.0, 2, |line| {
        calls += 1;
        line.len() as f32
    });
    assert_eq!(output.as_deref(), Some("one two three\nfour five"));
    eprintln!("{calls} measurements/wrap");
    median("balance five words", || {
        let start = Instant::now();
        for _ in 0..128 {
            black_box(balance_text_lines(black_box(text), 19.0, 2, |line| {
                line.len() as f32
            }));
        }
        start.elapsed() / 128
    });
}

/// A text change marks every ancestor that is named by its text, so it walks up to the root.
#[test]
fn text_change_fifty_levels_deep() {
    for (place, buttons) in [("no button", 0..0), ("a button at the text", 49..50), ("a button at the root", 0..1)] {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        unsafe {
            let mut parent = doc.root;
            for level in 0..50 {
                let node = doc.create_node(Tag::View);
                if buttons.contains(&level) {
                    doc.set_attr(node, "role", Some("button"));
                }
                doc.insert_node(parent, node, null_mut());
                parent = node;
            }
            let text = doc.create_node(Tag::Text);
            doc.insert_node(parent, text, null_mut());
            doc.set_style(text, StyleKey::Width, 190.0, UNIT_POINT);
            doc.set_style(text, StyleKey::Height, 20.0, UNIT_POINT);
            doc.set_text(text, "held 0: none");
            doc.commit(390.0, 844.0);
            let values = ["held 1: 354 ms", "held 2: 355 ms"];
            let calls = 1 + buttons.len();
            median(&format!("text change 50 levels deep, {place}"), || {
                let mut elapsed = Duration::ZERO;
                for i in 0..2_000 {
                    doc.host.calls.clear();
                    let start = Instant::now();
                    doc.set_text(text, values[i & 1]);
                    doc.commit(390.0, 844.0);
                    elapsed += start.elapsed();
                    let sent = doc.host.calls.iter().filter(|c| !matches!(c, bake_host::HostCall::OnCommitEnd));
                    assert_eq!(sent.count(), calls, "{place}");
                }
                elapsed / 2_000
            });
        }
    }
}

/// The planted fault of the time row: waits until the time since `start` is 6 % longer.
fn slower(start: Instant) -> std::time::Duration {
    let until = start.elapsed().mul_f64(1.06);
    while start.elapsed() < until {
        std::hint::spin_loop();
    }
    start.elapsed()
}

/// React holds each node of a page until Hermes collects it, so the removal and the later drain are two commits.
#[test]
fn removing_a_page_of_1000_nodes() {
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.load_stylesheet(".row { background-color: #eef6ff } .label { font-size: 16px; font-family: One, Two }");
        for at_once in [true, false] {
            let mut removal = Vec::new();
            let mut both = Vec::new();
            for _ in 0..41 {
                let mut held = Vec::with_capacity(1000);
                for i in 0..500 {
                    let row = doc.create_node(Tag::View);
                    doc.set_class_list(row, "row");
                    doc.set_attr(row, "data-kind", Some("title"));
                    let label = doc.create_node(Tag::Text);
                    doc.set_class_list(label, "label");
                    doc.set_text(label, &format!("Row {i} of a page"));
                    doc.insert_node(row, label, null_mut());
                    doc.insert_node(doc.root, row, null_mut());
                    held.extend([row, label]);
                }
                doc.commit(390.0, 844.0);
                let start = Instant::now();
                if at_once {
                    doc.clear_children(doc.root);
                } else {
                    for row in held.iter().step_by(2) {
                        doc.remove_node(doc.root, *row);
                    }
                }
                doc.commit(390.0, 844.0);
                let removed = slower(start);
                // Hermes does this on its own thread.
                held.iter().for_each(|&n| Doc::release_node_async(n));
                let start = Instant::now();
                doc.commit(390.0, 844.0);
                both.push(removed + slower(start));
                removal.push(removed);
                assert_eq!(doc.live_nodes, 1);
                // The host's record of the page is not measured.
                doc.host = MockHostConfig::default();
            }
            // The first page fills the caches.
            for (what, samples) in [("removal", &mut removal), ("removal and drain", &mut both)] {
                samples.remove(0);
                samples.sort_unstable();
                eprintln!("{what} of 1000 nodes, at once {at_once}: median {:?}", samples[samples.len() / 2]);
            }
        }
    }
}
