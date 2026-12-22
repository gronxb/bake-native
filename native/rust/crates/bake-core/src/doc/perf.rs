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

/// Test only, for #477, never merge. One call takes too little time to compare two builds, so a sample
/// is one call in each of many equal documents, timed as one interval.
fn measure_siblings(count: usize, source: usize, selector: &str) {
    let documents = 32 * 1024 / count;
    let affected = if source == 0 { 1..count } else { 0..source };
    let mut docs: Vec<_> = (0..documents).map(|_| row(count)).collect();
    unsafe {
        for (doc, nodes) in &mut docs {
            doc.load_stylesheet(&format!("{selector} {{ opacity: 0.5 }}"));
            for &node in nodes.iter() {
                doc.set_class_list(node, "item");
            }
            doc.commit(390.0, 844.0);
        }
        let mut active = false;
        let mut sample = || {
            active = !active;
            for (doc, nodes) in &mut docs {
                doc.set_class_list(nodes[source], if active { "active" } else { "" });
            }
            // Exclude the CSS cascade, layout and output checks from invalidation time.
            let start = Instant::now();
            for (doc, _) in &mut docs {
                doc.invalidate_selectors();
            }
            let elapsed = start.elapsed();
            let opacity = if active { 0.5 } else { 1.0 };
            for (doc, nodes) in &mut docs {
                let affected = &nodes[affected.clone()];
                assert!(affected.iter().all(|&n| (*n).dirty & DIRTY_STYLE != 0));
                doc.commit(390.0, 844.0);
                assert!(affected.iter().all(|&n| (*n).computed.opacity == opacity));
            }
            elapsed
        };
        sample(); // warm up
        let mut samples: [_; 31] = std::array::from_fn(|_| sample());
        samples.sort_unstable();
        // `paired.mjs` reads the first value. The second one must be at least 100 µs.
        eprintln!(
            "invalidate {selector} across {count} children: median {}ns/op, sample {}us, {documents} calls",
            samples[15].as_nanos() as f64 / documents as f64,
            samples[15].as_nanos() as f64 / 1000.0,
        );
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
