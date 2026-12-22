//! Repeated rows for the #498 comparison. `benchmarks/commit-rows.mjs` builds and runs them.
//! This file is byte-identical on both revisions. Edits and checks stay outside the clock.
use super::*;
use bake_host::HostCall;

const SCENES: usize = 64;
const SAMPLES: usize = 31;
/// 16,384 commits per sample.
const IDLE_ROUNDS: usize = 256;
/// 1,024 commits per sample.
const COLOR_ROUNDS: usize = 16;
const BALANCE_CALLS: usize = 512;
const MIN_SAMPLE: Duration = Duration::from_micros(100);

/// The base has no scale setter: its hosts write the field. Where `DocCore` has an inherent
/// `set_device_scale`, method lookup takes that one and this impl is unused.
#[allow(dead_code)]
trait BaseDeviceScale {
    unsafe fn set_device_scale(&mut self, dpr: f32) -> bool;
}
impl BaseDeviceScale for DocCore {
    unsafe fn set_device_scale(&mut self, dpr: f32) -> bool {
        self.dpr = dpr;
        false
    }
}

struct Scene {
    doc: Box<Doc<MockHostConfig>>,
    scroll: *mut Node,
    cell: *mut Node,
    layouts: u64,
}

/// The tree of `commit_scenes` in `tests/layout_scale.rs`, with the same seed.
fn scene(scale: f32) -> Scene {
    unsafe {
        let mut seed = 493_u32;
        let mut next = || {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            seed >> 16
        };
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.set_environment(false, scale, false, "en");
        doc.load_stylesheet(
            "body { margin: 0 } .scroll { width: 320px; height: 240px; overflow-y: scroll }
         .row { display: flex; flex-direction: row; flex-shrink: 0; gap: 2.25px }
         .cell { height: 16px; flex-shrink: 0 }",
        );
        let root = doc.root;
        let scroll = doc.create_baked_node(Tag::ScrollView);
        doc.set_class_list(scroll, "scroll");
        doc.insert_node(root, scroll, null_mut());
        let mut first_cell = null_mut();
        for _ in 0..24 {
            let row = doc.create_baked_node(Tag::View);
            doc.set_class_list(row, "row");
            doc.set_style(
                row,
                StyleKey::PaddingLeft,
                (next() % 32) as f64 / 4.0,
                UNIT_POINT,
            );
            doc.insert_node(scroll, row, null_mut());
            for _ in 0..(1 + next() % 4) {
                let cell = doc.create_baked_node(Tag::Text);
                doc.set_class_list(cell, "cell");
                doc.set_text(cell, "A");
                doc.set_style(
                    cell,
                    StyleKey::Width,
                    24.0 + (next() % 128) as f64 / 4.0,
                    UNIT_POINT,
                );
                doc.insert_node(row, cell, null_mut());
                if first_cell.is_null() {
                    first_cell = cell;
                }
            }
        }
        doc.commit(390.0, 844.0);
        assert_eq!(
            doc.commit(390.0, 844.0).nodes_visited,
            0,
            "the mounted scene must be clean"
        );
        let layouts = doc.layout_runs;
        Scene {
            doc,
            scroll,
            cell: first_cell,
            layouts,
        }
    }
}

/// Prints one row: median, p95 and maximum in nanoseconds per repetition.
fn report(row: &str, repetitions: usize, mut sample: impl FnMut() -> Duration) {
    sample(); // warm up
    let mut samples: [_; SAMPLES] = std::array::from_fn(|_| sample());
    samples.sort_unstable();
    assert!(
        samples[0] >= MIN_SAMPLE,
        "{row}: a sample took only {:?}",
        samples[0]
    );
    let ns = |i: usize| samples[i].as_nanos() as f64 / repetitions as f64;
    println!(
        "BENCH\t{row}\t{:.3}\t{:.3}\t{:.3}",
        ns(SAMPLES / 2),
        ns(SAMPLES * 95 / 100),
        ns(SAMPLES - 1)
    );
    eprintln!("{row}: shortest sample {:?}", samples[0]);
}

/// Every round edits all scenes, times one loop of commits over them, then checks each scene.
fn commits(
    row: &str,
    scale: f32,
    rounds: usize,
    edit: impl Fn(&mut Scene, bool),
    check: impl Fn(&Scene, bool),
    expected_visits: impl Fn(u64) -> bool,
) {
    let mut scenes: Vec<_> = (0..SCENES).map(|_| scene(scale)).collect();
    let mut changed = false;
    report(row, SCENES * rounds, || {
        let mut total = Duration::ZERO;
        for _ in 0..rounds {
            changed = !changed;
            for scene in &mut scenes {
                scene.doc.host.calls.clear();
                edit(scene, changed);
            }
            let mut visited = 0_u64;
            let start = Instant::now();
            for scene in &mut scenes {
                // Android sends the current scale on each commit.
                unsafe {
                    black_box(scene.doc.set_device_scale(black_box(scale)));
                    visited += u64::from(black_box(scene.doc.commit(390.0, 844.0)).nodes_visited);
                }
            }
            total += start.elapsed();
            assert!(expected_visits(visited), "{row}: visited {visited} nodes");
            for scene in &scenes {
                assert_eq!(scene.doc.layout_runs, scene.layouts, "{row}: a layout ran");
                check(scene, changed);
            }
        }
        total
    });
}

#[test]
#[ignore = "release timings, run by benchmarks/commit-rows.mjs"]
fn rows() {
    println!();
    for (scale, name) in [(1.0, "1x"), (2.625, "2.625x"), (3.0, "3x")] {
        // The boxes have a fixed size, so set_text writes to the host at once. What remains for
        // the clock is a commit with nothing to do.
        commits(
            &format!("text-{name}"),
            scale,
            IDLE_ROUNDS,
            |s, changed| unsafe {
                s.doc.set_text(s.cell, if changed { "B" } else { "A" });
                assert!(
                    matches!(s.doc.host.calls[..], [HostCall::SetText { .. }]),
                    "{:?}",
                    s.doc.host.calls
                );
                s.doc.host.calls.clear();
            },
            |s, _| assert!(s.doc.host.calls.is_empty(), "{:?}", s.doc.host.calls),
            |visited| visited == 0,
        );
        // The host scrolled already. This also ends in a commit with nothing to do.
        commits(
            &format!("scroll-{name}"),
            scale,
            IDLE_ROUNDS,
            |s, changed| unsafe {
                s.doc
                    .set_scroll_offset(s.scroll, 0.0, if changed { 8.0 } else { 0.0 })
            },
            |s, changed| {
                assert_eq!(
                    unsafe { (*s.scroll).scroll_y },
                    if changed { 8.0 } else { 0.0 }
                );
                assert!(s.doc.host.calls.is_empty(), "{:?}", s.doc.host.calls);
            },
            |visited| visited == 0,
        );
    }
    // A commit that passes `layout.set_env` on the head but needs no layout.
    commits(
        "color-2.625x",
        2.625,
        COLOR_ROUNDS,
        |s, changed| unsafe {
            let color = if changed {
                0xff11_2233_u32
            } else {
                0xff44_5566
            };
            s.doc
                .set_style(s.cell, StyleKey::Color, f64::from(color), UNIT_POINT);
            assert!(
                s.doc.host.calls.is_empty(),
                "the commit must publish the colour"
            );
        },
        |s, changed| {
            let [HostCall::SetText { runs, .. }, HostCall::OnCommitEnd] = &s.doc.host.calls[..]
            else {
                panic!("expected exactly one publish: {:?}", s.doc.host.calls);
            };
            assert_eq!(
                runs.runs[0].argb,
                if changed { 0xff11_2233 } else { 0xff44_5566 }
            );
        },
        |visited| visited >= SCENES as u64,
    );

    let text = "one two three four five";
    let wrap = || balance_text_lines(black_box(text), 19.0, 2, |line| line.len() as f32);
    assert_eq!(wrap().as_deref(), Some("one two three\nfour five"));
    report("balance-five-words", BALANCE_CALLS, || {
        let start = Instant::now();
        for _ in 0..BALANCE_CALLS {
            black_box(wrap());
        }
        start.elapsed()
    });
}
