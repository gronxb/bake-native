//! Rust commit path without JNI and Kotlin: the real `Doc`, Android bridge and batch encoder, with
//! a sink that drops the finished batch. It needs no app and no JVM, so it runs from `adb shell`.
//!
//!     cargo ndk -t arm64-v8a -P 28 build --release -p bake-host-android --example commit_bench
//!     commit_bench                          one run: `row  median ns/op  p95 ns/op  heap bytes/op`
//!     commit_bench compare base.txt head.txt
//!
//! To compare two builds, alternate single runs of each and append their output to one file per
//! build. `compare` pairs the n-th run of both files. For each row it prints the median of the
//! paired differences and its 95% range, from order statistics (no normal distribution assumed).
#![allow(unsafe_op_in_unsafe_fn)]

use bake_core::doc::Doc;
use bake_core::node::Node;
use bake_core::style::Transform2D as NodeTransform;
use bake_core::style_keys::{StyleKey, UNIT_POINT};
use bake_core::tags::Tag;
use bake_host::{HttpReq, ModuleCall, Size, TextMeasureReq, Transform2D};
use bakenative::batch::{AndroidFlushSink, AndroidHostBridge, AndroidViewId, PackedCommitBatch};
use std::alloc::{GlobalAlloc, Layout, System};
use std::hint::black_box;
use std::ptr::null_mut;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering::Relaxed};
use std::time::Instant;

const CHILDREN: usize = 512;
const VIEWPORT: (f32, f32) = (390.0, 844.0);
/// A sample is at least this many clock steps, so that one step is at most 1% of it.
const MIN_STEPS: f64 = 100.0;

/// Counts requested bytes, only while `COUNTING`: never inside a timed sample.
struct Counter;
static COUNTING: AtomicBool = AtomicBool::new(false);
static BYTES: AtomicU64 = AtomicU64::new(0);

// SAFETY: every call goes to the system allocator unchanged.
unsafe impl GlobalAlloc for Counter {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        if COUNTING.load(Relaxed) {
            BYTES.fetch_add(layout.size() as u64, Relaxed);
        }
        System.alloc(layout)
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        System.dealloc(ptr, layout)
    }
    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, size: usize) -> *mut u8 {
        if COUNTING.load(Relaxed) {
            BYTES.fetch_add(size as u64, Relaxed);
        }
        System.realloc(ptr, layout, size)
    }
}

#[global_allocator]
static ALLOCATOR: Counter = Counter;

/// Stores direct records like the JNI sink (one reused word buffer) and drops them at the flush.
#[derive(Default)]
struct DropSink {
    words: Vec<u32>,
    flushes: usize,
    empty_flushes: usize,
    direct_writes: usize,
}

impl AndroidFlushSink for DropSink {
    fn can_move_children(&self) -> bool {
        true
    }
    fn reserve_direct(&mut self, words: usize) -> Option<&mut [u32]> {
        let start = self.words.len();
        self.words.resize(start + words, 0);
        Some(&mut self.words[start..])
    }
    fn flush_batch(&mut self, batch: &PackedCommitBatch) {
        self.flushes += 1;
        self.empty_flushes += usize::from(self.words.is_empty() && batch.is_empty());
        black_box(self.words.as_slice());
        black_box(batch);
        self.words.clear();
    }
    fn set_transform_direct(&mut self, view: AndroidViewId, t: &Transform2D, ox: f32, oy: f32) {
        self.direct_writes += 1;
        black_box((view, t, ox, oy));
    }
    fn set_opacity_direct(&mut self, view: AndroidViewId, opacity: f32) {
        self.direct_writes += 1;
        black_box((view, opacity));
    }
    fn measure_text(&mut self, req: &TextMeasureReq) -> Size {
        black_box(req);
        Size {
            width: 40.0,
            height: 16.0,
        }
    }
    fn request_frame(&mut self) {}
    fn start_http(&mut self, _: &HttpReq) {}
    fn invoke_module(&mut self, _: &ModuleCall) {}
}

type Document = Box<Doc<AndroidHostBridge<DropSink>>>;

fn document() -> Document {
    Doc::new_with_host(
        AndroidHostBridge::new(DropSink::default()),
        AndroidViewId::ROOT,
    )
}

unsafe fn append(doc: &mut Document, kind: Tag) -> *mut Node {
    let node = doc.create_baked_node(kind);
    let root = doc.root;
    doc.insert_node(root, node, null_mut());
    node
}

unsafe fn commit(doc: &mut Document) {
    black_box(doc.commit(black_box(VIEWPORT.0), black_box(VIEWPORT.1)));
}

unsafe fn mounted() -> (Document, Vec<*mut Node>) {
    let mut doc = document();
    let nodes = (0..CHILDREN).map(|_| append(&mut doc, Tag::View)).collect();
    commit(&mut doc);
    (doc, nodes)
}

/// What one operation must do. Checked once per row, outside the timed part.
struct Expect {
    flushes: usize,
    direct_writes: usize,
    layout: bool,
}

struct Plan {
    /// Operations per sample, so that a sample is long enough for the clock.
    ops: usize,
    warmup: usize,
    samples: usize,
}

unsafe fn check(name: &str, doc: &mut Document, expect: Expect, mut op: impl FnMut(&mut Document)) {
    for _ in 0..2 {
        let layouts = doc.layout_runs;
        let (flushes, writes) = (doc.host.sink.flushes, doc.host.sink.direct_writes);
        op(doc);
        assert_eq!(
            doc.host.sink.flushes - flushes,
            expect.flushes,
            "{name}: flushes"
        );
        assert_eq!(doc.host.sink.empty_flushes, 0, "{name}: empty batch");
        assert_eq!(
            doc.host.sink.direct_writes - writes,
            expect.direct_writes,
            "{name}: direct writes"
        );
        assert_eq!(doc.layout_runs != layouts, expect.layout, "{name}: layout");
    }
}

/// The smallest clock step seen, in ns. Some clocks advance in steps of about 40 ns.
fn clock_step() -> f64 {
    let step = || {
        let start = Instant::now();
        loop {
            let passed = start.elapsed().as_nanos();
            if passed > 0 {
                return passed;
            }
        }
    };
    (0..1000).map(|_| step()).min().unwrap() as f64
}

fn run(name: &str, plan: Plan, step: f64, mut op: impl FnMut()) {
    let mut times = Vec::with_capacity(plan.samples);
    for _ in 0..plan.warmup * plan.ops {
        op();
    }
    for _ in 0..plan.samples {
        let start = Instant::now();
        for _ in 0..plan.ops {
            op();
        }
        times.push(start.elapsed().as_nanos() as f64 / plan.ops as f64);
    }
    // Bytes in a pass of their own, so that counting costs no measured time.
    let counted = 2 * plan.ops as u64;
    BYTES.store(0, Relaxed);
    COUNTING.store(true, Relaxed);
    for _ in 0..counted {
        op();
    }
    COUNTING.store(false, Relaxed);
    let bytes = BYTES.load(Relaxed) as f64 / counted as f64;
    times.sort_unstable_by(f64::total_cmp);
    let steps = median(&times) * plan.ops as f64 / step;
    assert!(
        steps >= MIN_STEPS,
        "{name}: a sample of {} operations is only {steps:.0} clock steps",
        plan.ops
    );
    let p95 = times[(times.len() * 95).div_ceil(100) - 1];
    println!("{name}\t{:.1}\t{p95:.1}\t{bytes:.1}", median(&times));
    eprintln!(
        "# {name}: {} operations and {steps:.0} clock steps per sample",
        plan.ops
    );
}

unsafe fn measure() {
    let step = clock_step();
    eprintln!("# clock step: {step} ns");
    // 1. Every operation builds, commits and drops a new document.
    let mount = || {
        let (doc, nodes) = mounted();
        black_box(&nodes);
        doc
    };
    let doc = mount();
    assert!(doc.layout_runs > 0 && doc.host.sink.flushes == 1 && doc.host.sink.empty_flushes == 0);
    drop(doc);
    run(
        "mount-512",
        Plan {
            ops: 1,
            warmup: 5,
            samples: 40,
        },
        step,
        || drop(black_box(mount())),
    );

    // 2. One width among 512 children.
    let (mut doc, nodes) = mounted();
    let mut wide = false;
    let mut width = |doc: &mut Document| {
        wide = !wide;
        let value = if wide { 20.0 } else { 10.0 };
        doc.set_style(
            nodes[CHILDREN / 2],
            StyleKey::Width,
            black_box(value),
            UNIT_POINT,
        );
        commit(doc);
    };
    check(
        "width-1-of-512",
        &mut doc,
        Expect {
            flushes: 1,
            direct_writes: 0,
            layout: true,
        },
        &mut width,
    );
    run(
        "width-1-of-512",
        Plan {
            ops: 5,
            warmup: 40,
            samples: 400,
        },
        step,
        || width(&mut doc),
    );

    // 3. The opacity of all 512 children.
    let (mut doc, nodes) = mounted();
    let mut faded = false;
    let mut opacity = |doc: &mut Document| {
        faded = !faded;
        let value = if faded { 0.5 } else { 0.75 };
        for &node in &nodes {
            doc.set_style(node, StyleKey::Opacity, black_box(value), UNIT_POINT);
        }
        commit(doc);
    };
    check(
        "opacity-512",
        &mut doc,
        Expect {
            flushes: 1,
            direct_writes: 0,
            layout: false,
        },
        &mut opacity,
    );
    run(
        "opacity-512",
        Plan {
            ops: 1,
            warmup: 40,
            samples: 400,
        },
        step,
        || opacity(&mut doc),
    );

    // 4. The text of one absolutely positioned box with a fixed size.
    let mut doc = document();
    let label = append(&mut doc, Tag::Text);
    for (key, value) in [
        (StyleKey::Width, 100.0),
        (StyleKey::Height, 28.0),
        (StyleKey::Position, 4.0),
    ] {
        doc.set_style(label, key, value, UNIT_POINT);
    }
    doc.set_text(label, "initial");
    commit(&mut doc);
    let mut up = false;
    let mut text = |doc: &mut Document| {
        up = !up;
        doc.set_text(
            label,
            black_box(if up { "$ 64,120.55" } else { "$ 64,119.80" }),
        );
        commit(doc);
    };
    check(
        "text-fixed-box",
        &mut doc,
        Expect {
            flushes: 1,
            direct_writes: 0,
            layout: false,
        },
        &mut text,
    );
    run(
        "text-fixed-box",
        Plan {
            ops: 50,
            warmup: 40,
            samples: 400,
        },
        step,
        || text(&mut doc),
    );

    // 5. A direct transform write, without a commit.
    let (mut doc, nodes) = mounted();
    let mut x = 0.0;
    let mut transform = |doc: &mut Document| {
        x = if x == 8.0 { 16.0 } else { 8.0 };
        let t = NodeTransform {
            tx: black_box(x),
            ..Default::default()
        };
        assert!(doc.set_transform_direct(nodes[0], t));
    };
    check(
        "transform-direct",
        &mut doc,
        Expect {
            flushes: 0,
            direct_writes: 1,
            layout: false,
        },
        &mut transform,
    );
    run(
        "transform-direct",
        Plan {
            ops: 1000,
            warmup: 10,
            samples: 400,
        },
        step,
        || transform(&mut doc),
    );

    // 6. A scroll offset reported by the UI thread, with the node lookup of the JNI entry
    //    (nativeSetScrollOffset), next to 512 other nodes.
    let (mut doc, _) = mounted();
    let scroll = append(&mut doc, Tag::ScrollView);
    commit(&mut doc);
    let id = u64::from((*scroll).layout_id);
    let mut y = 0.0;
    let mut offset = |doc: &mut Document| {
        y = if y == 8.0 { 16.0 } else { 8.0 };
        let node = doc.node_by_id(black_box(id));
        assert!(!node.is_null());
        doc.set_scroll_offset(node, 0.0, black_box(y));
    };
    check(
        "scroll-offset",
        &mut doc,
        Expect {
            flushes: 0,
            direct_writes: 0,
            layout: false,
        },
        &mut offset,
    );
    assert_eq!((*scroll).scroll_y, 16.0);
    run(
        "scroll-offset",
        Plan {
            ops: 400,
            warmup: 10,
            samples: 400,
        },
        step,
        || offset(&mut doc),
    );
}

fn median(sorted: &[f64]) -> f64 {
    let mid = sorted.len() / 2;
    if sorted.len() % 2 == 1 {
        sorted[mid]
    } else {
        (sorted[mid - 1] + sorted[mid]) / 2.0
    }
}

/// The 1-based ranks of a range that holds the true median with at least 95% confidence:
/// the largest k with P(Binomial(n, 1/2) < k) <= 2.5%, and its mirror. `None` below six pairs.
fn median_range(n: usize) -> Option<(usize, usize)> {
    let mut term = 0.5f64.powi(n as i32);
    let (mut below, mut k) = (0.0, 0);
    while below + term <= 0.025 {
        below += term;
        term *= (n - k) as f64 / (k + 1) as f64;
        k += 1;
    }
    (k > 0).then(|| (k, n + 1 - k))
}

/// Row names in the order of the first run, each with its medians in run order.
fn rows(text: &str) -> Vec<(&str, Vec<f64>)> {
    let mut rows: Vec<(&str, Vec<f64>)> = Vec::new();
    for line in text.lines().filter(|line| !line.trim().is_empty()) {
        let mut cells = line.split('\t');
        let name = cells.next().unwrap();
        let value = cells
            .next()
            .and_then(|v| v.parse().ok())
            .unwrap_or_else(|| panic!("not a result row: {line}"));
        match rows.iter_mut().find(|(row, _)| *row == name) {
            Some((_, values)) => values.push(value),
            None => rows.push((name, vec![value])),
        }
    }
    rows
}

fn compare(base: &str, head: &str) {
    let (base, head) = (rows(base), rows(head));
    let names = |rows: &[(&str, Vec<f64>)]| {
        rows.iter()
            .map(|(name, _)| name.to_string())
            .collect::<Vec<_>>()
    };
    assert_eq!(names(&base), names(&head), "different rows");
    println!("row\tpairs\tbase ns/op\thead ns/op\tmedian difference\t95% range");
    for ((name, base), (_, head)) in base.iter().zip(&head) {
        assert_eq!(base.len(), head.len(), "{name}: unpaired runs");
        let sorted = |mut values: Vec<f64>| {
            values.sort_unstable_by(f64::total_cmp);
            values
        };
        let percent = sorted(
            base.iter()
                .zip(head)
                .map(|(b, h)| (h / b - 1.0) * 100.0)
                .collect(),
        );
        let (low, high) =
            median_range(percent.len()).expect("a 95% range needs at least six pairs");
        println!(
            "{name}\t{}\t{:.1}\t{:.1}\t{:+.2}%\t{:+.2}% to {:+.2}%",
            percent.len(),
            median(&sorted(base.clone())),
            median(&sorted(head.clone())),
            median(&percent),
            percent[low - 1],
            percent[high - 1],
        );
    }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.iter().map(String::as_str).collect::<Vec<_>>()[..] {
        // SAFETY: each document is used by this thread only, and its nodes live as long as it does.
        [] => unsafe { measure() },
        ["compare", base, head] => {
            // n = 30: P(X < 10) = 2.14% and P(X < 11) = 4.94%, so ranks 10 and 21.
            assert_eq!(median_range(30), Some((10, 21)));
            let read = |path: &str| {
                std::fs::read_to_string(path).unwrap_or_else(|e| panic!("{path}: {e}"))
            };
            compare(&read(base), &read(head));
        }
        _ => {
            eprintln!("usage: commit_bench [compare <base.txt> <head.txt>]");
            std::process::exit(2);
        }
    }
}
