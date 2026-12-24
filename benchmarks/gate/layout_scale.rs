//! Copied into native/rust/crates/bake-core/tests by build.sh. `doc.dpr` is right for main and 31b367050;
//! on a commit that has `Doc::set_device_scale` (#498), use that on this side for the timed line.
use bake_core::doc::{Doc, snap_edge};
use bake_core::layout::LayoutEngine;
use bake_core::node::Node;
use bake_core::style_keys::{StyleKey, UNIT_POINT};
use bake_core::tags::Tag;
use bake_host::MockHostConfig;
use std::ptr::null_mut;
use std::time::Instant;

/// Commits in one sample. `text_update`, `text_layout` and `scroll` need several for 100 us together: the clock moves in steps of
/// about 42 ns.
fn batch(case: &str) -> usize {
    match case {
        "text_update" => 1000,
        "text_layout" | "scroll" => 20,
        _ => 1,
    }
}

fn scene(scale: f32, mut seed: u32) -> (Box<Doc<MockHostConfig>>, Vec<*mut Node>) {
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.set_environment(false, scale, false, "en");
        doc.load_stylesheet(
            "body { margin: 0 } .scroll { width: 320px; height: 240px; overflow-y: scroll }
         .row { display: flex; flex-direction: row; flex-shrink: 0; gap: 2.25px }
         .cell { height: 16px; flex-shrink: 0 }",
        );
        let mut next = || {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            seed >> 16
        };
        let root = doc.root;
        let scroll = doc.create_baked_node(Tag::ScrollView);
        doc.set_class_list(scroll, "scroll");
        doc.insert_node(root, scroll, null_mut());
        let mut nodes = vec![root, scroll];
        for _ in 0..24 {
            let row = doc.create_baked_node(Tag::View);
            doc.set_class_list(row, "row");
            doc.set_style(row, StyleKey::PaddingLeft, (next() % 32) as f64 / 4.0, UNIT_POINT);
            doc.insert_node(scroll, row, null_mut());
            nodes.push(row);
            for _ in 0..(1 + next() % 4) {
                let cell = doc.create_baked_node(Tag::Text);
                doc.set_class_list(cell, "cell");
                doc.set_text(cell, "A");
                doc.set_style(cell, StyleKey::Width, 24.0 + (next() % 128) as f64 / 4.0, UNIT_POINT);
                doc.insert_node(row, cell, null_mut());
                nodes.push(cell);
            }
        }
        (doc, nodes)
    }
}

#[test]
fn seeded_fixed_length_trees_keep_every_frame_and_snapped_edge() {
    // Quarter-pixel dimensions are exact at every tested scale. The text boxes
    // have definite sizes, so no font metrics enter the reference geometry.
    for seed in 0..16 {
        let frames = |scale| unsafe {
            let (mut doc, nodes) = scene(scale, seed);
            doc.commit(390.0, 844.0);
            nodes.into_iter().map(|n| doc.layout.frame((*n).layout_id)).collect::<Vec<_>>()
        };
        let base = frames(1.0);
        for scale in [1.0, 1.5, 2.0, 2.625, 3.0, 4.0] {
            let scaled = frames(scale);
            for (i, (a, b)) in base.iter().zip(&scaled).enumerate() {
                let edges = |f: &bake_core::style::Frame| {
                    [f.x, f.y, f.x + f.w, f.y + f.h].map(|v| snap_edge(v, scale))
                };
                assert_eq!(edges(a), edges(b), "seed={seed} scale={scale} node={i}");
                assert_eq!(a, b, "seed={seed} scale={scale} node={i}");
            }
        }
    }
}

#[test]
#[ignore = "release commit timings, run serially on both revisions with --ignored --nocapture"]
fn commit_scenes() {
    unsafe {
        for scale in [1.0, 2.625, 3.0] {
            for case in ["first", "text_update", "text_layout", "padding", "scroll"] {
                let (mut doc, mut nodes) = scene(scale, 493);
                if case == "scroll" {
                    // Without a box that follows an anchor, a scroll gives the core nothing to do.
                    doc.set_stylesheet(
                        "anchor",
                        ".anchor { anchor-name: --a } .tip { position: fixed; top: anchor(--a bottom); left: 3px; width: 9px; height: 9px }");
                    doc.set_class_list(nodes[3], "cell anchor");
                    let (tip, root) = (doc.create_baked_node(Tag::View), doc.root);
                    doc.set_class_list(tip, "tip");
                    doc.insert_node(root, tip, null_mut());
                }
                if case == "text_layout" {
                    // A text without a width, in front of the other cells of its row: they move when it grows.
                    let text = doc.create_baked_node(Tag::Text);
                    doc.set_class_list(text, "cell");
                    doc.set_text(text, "A");
                    doc.insert_node(nodes[2], text, nodes[3]);
                    nodes[3] = text;
                }
                doc.commit(390.0, 844.0);
                let batch = batch(case);
                let unit = if case.starts_with("text") { "update" } else { "commit" };
                // Changes that did work, see above. In a batch each one must.
                let mut worked = 0;
                let mut width = doc.layout.frame((*nodes[3]).layout_id).w;
                let mut ns = Vec::new();
                let mut alt = false;
                for i in 0..1100 {
                    let mut change = |doc: &mut Box<Doc<MockHostConfig>>, nodes: &mut Vec<*mut Node>| {
                        alt = !alt;
                        doc.host.calls.clear();
                        match case {
                            "first" => (*doc, *nodes) = scene(scale, 493),
                            "text_update" => doc.set_text(nodes[3], if alt { "B" } else { "A" }),
                            "text_layout" => doc.set_text(nodes[3], if alt { "AAAA" } else { "A" }),
                            "padding" => doc.set_style(
                                nodes[2],
                                StyleKey::PaddingLeft,
                                if alt { 5.3 } else { 6.7 },
                                UNIT_POINT,
                            ),
                            _ => doc.set_scroll_offset(nodes[1], 0.0, if alt { 8.0 } else { 0.0 }),
                        }
                        // `set_text` writes a text in a box of fixed size to the host itself, so `text_update` is the
                        // change and its commit. In the other rows only what the commit writes is its work.
                        if case != "text_update" {
                            doc.host.calls.clear();
                        }
                    };
                    let commit = |doc: &mut Box<Doc<MockHostConfig>>| {
                        // Android sends the current scale on each commit.
                        doc.dpr = std::hint::black_box(scale);
                        std::hint::black_box(doc.commit(390.0, 844.0));
                    };
                    let elapsed = if batch == 1 {
                        change(&mut doc, &mut nodes);
                        let start = Instant::now();
                        commit(&mut doc);
                        start.elapsed()
                    } else {
                        let start = Instant::now();
                        for _ in 0..batch {
                            change(&mut doc, &mut nodes);
                            commit(&mut doc);
                            let before = std::mem::replace(&mut width, doc.layout.frame((*nodes[3]).layout_id).w);
                            worked += usize::from(!doc.host.calls.is_empty() && (case != "text_layout" || width != before));
                        }
                        start.elapsed()
                    };
                    if i >= 100 {
                        ns.push(elapsed.as_nanos() as f64 / batch as f64);
                    }
                }
                if batch > 1 && worked != 1100 * batch {
                    println!("{scale}x {case} ns/{unit} refused: {worked} of {} {unit}s did work", 1100 * batch);
                    continue;
                }
                ns.sort_by(f64::total_cmp);
                println!(
                    "{scale}x {case} ns/{unit} p50={:.1} p95={:.1} p99={:.1} sample={:.0}ns",
                    ns[500], ns[950], ns[990], ns[500] * batch as f64
                );
            }
        }
    }
}
