use super::LayoutEngine;
use crate::doc::Doc;
use crate::node::Node;
use crate::tags::Tag;
use bake_host::MockHostConfig;
use std::ptr::null_mut;

type TestDoc = Doc<MockHostConfig>;

unsafe fn committed(dpr: f32) -> (Box<TestDoc>, [*mut Node; 5]) {
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    doc.set_environment(false, dpr, false, "en");
    doc.load_stylesheet(
        "body { margin: 2.4px }
         .stack { display: flex; flex-direction: column; position: relative;
                  padding: 2.4px; gap: 2.4px; font-size: 12px; line-height: 1.4 }
         .label { margin-left: -2.4px }
         .next { position: relative; left: 2.4px; height: 20px }
         .badge { position: absolute; top: -2.4px; right: 2.4px; width: 10px; height: 10px }",
    );
    let root = doc.root;
    let mut add = |parent, tag, class: &str| {
        let node = doc.create_baked_node(tag);
        doc.set_class_list(node, class);
        doc.insert_node(parent, node, null_mut());
        node
    };
    let stack = add(root, Tag::View, "stack");
    let label = add(stack, Tag::Text, "label");
    let next = add(stack, Tag::View, "next");
    let badge = add(stack, Tag::View, "badge");
    doc.set_text(label, "Scale");
    doc.commit(390.0, 844.0);
    (doc, [root, stack, label, next, badge])
}

#[test]
fn changing_only_device_scale_matches_a_fresh_commit_on_every_node() {
    unsafe {
        let (mut doc, nodes) = committed(1.0);
        let original = nodes.map(|n| (doc.layout.frame((*n).layout_id), (*n).applied.frame));
        let (fresh, reference) = committed(1.5);
        let [_, stack, _, _, _] = nodes;
        let old_padding = doc.layout.tree.style((*stack).layout_id).unwrap().padding;

        assert!((*stack).applied.snapped_frame.is_some());
        assert!(doc.set_device_scale(1.5));
        assert!((*stack).applied.snapped_frame.is_none());
        let id = (*stack).layout_id;
        let geometry = |doc: &TestDoc| {
            (
                doc.layout.frame(id),
                doc.layout.content_insets(id),
                doc.layout.content_height(id),
                doc.layout.scroll_metrics(id),
                doc.layout.scrollable_size(id),
            )
        };
        let previous = geometry(&doc);
        let mut env = doc.layout.env;
        env.dpr = doc.dpr();
        doc.layout.set_env(env);
        assert_eq!(geometry(&doc), previous);
        // An intrinsic probe can lay out one subtree before the full pass.
        let unrelated = (*nodes[3]).layout_id;
        let old_frame = doc.layout.frame(unrelated);
        let label = (*nodes[2]).layout_id;
        let measured = doc.layout.intrinsic_width_and_insets(label, false, |_, _| (16.0, 16.0));
        assert_eq!(measured, (16.0, [0.0; 2]));
        assert_eq!(doc.layout.frame(unrelated), old_frame);
        assert_eq!(geometry(&doc), previous);
        doc.commit(390.0, 844.0);
        assert_ne!(old_padding, doc.layout.tree.style((*stack).layout_id).unwrap().padding);
        for (node, expected) in nodes.into_iter().zip(reference) {
            let id = (*node).layout_id;
            let other = (*expected).layout_id;
            let a = doc.layout.tree.style(id).unwrap();
            let b = fresh.layout.tree.style(other).unwrap();
            assert_eq!(a.padding, b.padding);
            assert_eq!(a.margin, b.margin);
            assert_eq!(a.gap, b.gap);
            assert_eq!(a.inset, b.inset);
            assert_eq!((*node).computed.inherited.line_height, (*expected).computed.inherited.line_height);
            assert_eq!(doc.layout.frame(id), fresh.layout.frame(other));
            assert_eq!((*node).applied.frame, (*expected).applied.frame);
            assert_eq!((*node).applied.snapped_frame, (*expected).applied.snapped_frame);
        }

        let runs = doc.layout_runs;
        assert!(!doc.set_device_scale(1.5));
        assert_eq!(doc.commit(390.0, 844.0).nodes_visited, 0);
        assert_eq!(doc.layout_runs, runs);
        assert!(doc.set_device_scale(1.0));
        doc.commit(390.0, 844.0);
        assert_eq!(nodes.map(|n| (doc.layout.frame((*n).layout_id), (*n).applied.frame)), original);
    }
}

#[test]
fn client_rect_matches_chromium_at_fractional_device_scales() {
    // Chromium 159 getBoundingClientRect().width, 100px parent, forced and
    // context DPR matched. Each case differs by one f32 ULP under division.
    for (dpr, percent, device_width, css_bits) in [
        (2.625, 10.1, 26.5, 0x4121_8619),
        (1.25, 10.4, 13.0, 0x4126_6667),
        (1.5, 10.4, 15.59375, 0x4126_5556),
        (3.0, 10.1, 30.296875, 0x4121_9556),
    ] {
        unsafe {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            doc.set_device_scale(dpr);
            doc.load_stylesheet(&format!(
                "body {{ margin: 0 }} .box {{ width: {percent}%; height: 10px }}"
            ));
            let root = doc.root;
            let node = doc.create_node(Tag::View);
            doc.set_class_list(node, "box");
            doc.insert_node(root, node, null_mut());
            doc.commit(100.0, 100.0);
            let raw = doc.layout.tree.layout((*node).layout_id).unwrap();
            assert_eq!(raw.size.width, device_width, "{dpr}x");
            assert_eq!(doc.measure_in_window(node, 0.0, 0.0).w, f32::from_bits(css_bits), "{dpr}x");
            assert_eq!(doc.node_rect(node).w.to_bits(), (device_width / dpr).to_bits());
        }
    }
}

#[test]
fn client_reads_match_applied_frames_at_one_and_two_times_scale() {
    for dpr in [1.0, 2.0] {
        unsafe {
            let (doc, nodes) = committed(dpr);
            for node in nodes {
                let bits = |f: crate::style::Frame| [f.x, f.y, f.w, f.h].map(f32::to_bits);
                assert_eq!(bits(doc.client_rect(node)), bits(doc.node_rect(node)));
                assert_eq!(bits(doc.node_layout_frame(node)), bits((*node).applied.frame.unwrap()));
            }
        }
    }
}

#[test]
fn client_reads_compose_device_offsets_without_changing_host_frames() {
    use bake_host::{HostCall, NativeHostConfig};

    // Reproduce the three distinct Chromium values in seven Pixel 9 readings
    // from react-view-defaults and app-inline. Heights are 61 and 2410 device
    // pixels. The row and its field both start after a 1815.5px spacer.
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.set_device_scale(2.625);
        doc.load_stylesheet(
            "body { margin: 0 }
             .stack { display: block; height: 1000px; overflow-y: auto }
             .moved { transform: translateY(16px) }
             .spacer { height: 69.162% }
             .row { height: 2.324% }
             .field { height: 100% }
             .demo { height: 91.81% }",
        );
        let root = doc.root;
        let mut add = |parent, class: &str| {
            let node = doc.create_node(Tag::View);
            doc.set_class_list(node, class);
            doc.insert_node(parent, node, null_mut());
            node
        };
        let stack = add(root, "stack");
        add(stack, "spacer");
        let row = add(stack, "row");
        let field = add(row, "field");
        let demo = add(stack, "demo");
        doc.commit(400.0, 1000.0);

        // The exact applied frame and the snapped set_frame call must retain
        // the division and edge subtraction used before the JS conversion.
        let host = doc.layout.frame((*row).layout_id);
        assert_eq!(host.y.to_bits(), 0x442c_e79e);
        assert_eq!(host.h.to_bits(), 0x41b9_e79e);
        assert_eq!((*row).applied.frame, Some(host));
        assert_eq!(doc.node_rect(demo).h.to_bits(), 0x4465_8618);
        let id = MockHostConfig::view_from_raw((*row).view);
        let emitted = doc.host.calls.iter().find_map(|call| match call {
            HostCall::SetFrame { view, frame } if *view == id => Some(*frame),
            _ => None,
        }).unwrap();
        let edges = [0.0, 1816.0 / 2.625, 400.0, 1877.0 / 2.625 - 1816.0 / 2.625];
        assert_eq!([emitted.x, emitted.y, emitted.w, emitted.h].map(f32::to_bits), edges.map(f32::to_bits));

        let y = f32::from_bits(0x442c_e79f);
        let h = f32::from_bits(0x41b9_e79f);
        let tall = f32::from_bits(0x4465_8619);
        for offset in [0.0, 8.0] {
            if offset != 0.0 {
                doc.set_class_list(stack, "stack moved");
                doc.commit(400.0, 1000.0);
                doc.set_scroll_offset(stack, 0.0, 8.0);
            }
            let dump: serde_json::Value = serde_json::from_str(&doc.layout_dump_json()).unwrap();
            let component = |index: usize, axis: usize| {
                dump["nodes"][index]["rect"][axis].as_f64().unwrap() as f32
            };
            for (node, index) in [(row, 2), (field, 3)] {
                let local = doc.client_rect(node);
                let window = doc.measure_in_window(node, 24.0, 72.0);
                assert_eq!((local.y, local.h), (y + offset, h));
                assert_eq!((window.x, window.y, window.h), (24.0, local.y + 72.0, h));
                assert_eq!((component(index, 1), component(index, 3)), (local.y, h));
            }
            assert_eq!(doc.node_layout_frame(row).y, y);
            assert_eq!(doc.node_layout_frame(field).y, 0.0);
            assert_eq!(doc.node_layout_frame(field).h, h);
            assert_eq!(doc.client_rect(demo).h, tall);
            assert_eq!(component(4, 3), tall);
            assert_eq!((*row).applied.frame, Some(host));
        }
    }
}

#[test]
fn percentage_edges_follow_chromium_at_fractional_device_scales() {
    // Chromium 159, 101 CSS px parent. Taffy truncates the percentage result
    // to 1/64 of its input unit before the usual host edge snap.
    for (scale, pct, device_units, old_edge, new_edge) in
        [(1.5, 2.31, 223.0, 4.0, 3.0), (2.625, 0.57, 96.0, 1.0, 2.0), (3.0, 0.17, 32.0, 0.0, 1.0)]
    {
        let width = |dpr| unsafe {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            doc.set_environment(false, dpr, false, "en");
            doc.load_stylesheet(&format!("body {{ margin: 0 }} .box {{ width: {pct}%; height: 1px }}"));
            let node = doc.create_baked_node(Tag::View);
            doc.set_class_list(node, "box");
            let root = doc.root;
            doc.insert_node(root, node, null_mut());
            doc.commit(101.0, 101.0);
            doc.layout.frame((*node).layout_id).w
        };
        let snapped = |w| (crate::doc::snap_edge(w, scale) * scale).round();
        assert_eq!(snapped(width(1.0)), old_edge);
        let actual = width(scale);
        assert_eq!(actual, device_units / 64.0 / scale);
        assert_eq!(snapped(actual), new_edge);
    }
}

#[test]
fn alternating_windows_resolve_math_grid_tracks_and_ratios_in_their_own_scale() {
    unsafe {
        let window = |dpr| {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            doc.set_environment(false, dpr, false, "en");
            doc.load_stylesheet(
                "body { margin: 0 }
                 .grid { display: grid; grid-template-columns: repeat(2, 24px) minmax(0, 1fr); gap: 4px }
                 .cell { width: min(80px, 50%); aspect-ratio: 2; align-self: start }
                 .mixed { width: calc(50% + 3px); height: 12px }",
            );
            let grid = doc.create_baked_node(Tag::View);
            doc.set_class_list(grid, "grid");
            let root = doc.root;
            doc.insert_node(root, grid, null_mut());
            let cells = ["cell", "mixed", "cell"].map(|class| {
                let n = doc.create_baked_node(Tag::View);
                doc.set_class_list(n, class);
                doc.insert_node(grid, n, null_mut());
                (*n).layout_id
            });
            (doc, cells)
        };
        let mut a = window(1.5);
        let mut b = window(2.625);
        for w in [256.0, 176.0, 256.0] {
            for (doc, cells) in [&mut a, &mut b] {
                doc.commit(w, 400.0);
                let [first, middle, last] = (*cells).map(|id| doc.layout.frame(id));
                assert_eq!((first.w, first.h), (12.0, 6.0));
                assert_eq!((middle.x, middle.w), (28.0, 15.0));
                let width = ((w - 56.0) / 2.0).min(80.0);
                assert_eq!((last.x, last.w, last.h), (56.0, width, width / 2.0));
            }
        }
    }
}

#[test]
fn wrapping_constraints_are_logical_and_baselines_are_in_device_pixels() {
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        let text = doc.create_baked_node(Tag::Text);
        let root = doc.root;
        doc.insert_node(root, text, null_mut());
        doc.set_text(text, "wrap me");
        let id = (*text).layout_id;
        let mut env = super::LayoutEnv { dpr: 2.625, ..Default::default() };
        env.styled_font_metrics = Some(|_, _, _, _, _| {
            Some(crate::doc::HostFontMetrics { ascent: 12.0, descent: 4.0, normal_line_height: 16.0 })
        });
        doc.layout.set_env(env);
        let mut style = (*text).computed;
        style.width = crate::style::Dim::Point(88.0);
        style.box_sizing = 1;
        style.padding_left = crate::style::Dim::Point(8.0);
        style.padding_top = crate::style::Dim::Point(4.0);
        (*text).computed.inherited.line_height = 16.0;
        doc.layout.set_style(id, &style, None, false, false, 200.0, 200.0);
        let mut seen = Vec::new();
        doc.layout.compute(id, 200.0, 200.0, |_, width| {
            seen.push(width);
            (80.0, 32.0)
        });
        assert!(seen.contains(&super::MeasureWidth::Definite(80.0)), "{seen:?}");
        assert_eq!(doc.layout.frame(id).h, 36.0);
        let mut out = taffy::LayoutOutput::DEFAULT;
        out.size = doc.layout.tree.layout(id).unwrap().size;
        super::apply_leaf_baselines(text, None, doc.layout.tree.style(id).unwrap(), env, &mut out);
        assert_eq!(out.baselines.first, Some(16.0 * env.dpr));
        assert_eq!(out.baselines.last, Some(32.0 * env.dpr));
    }
}

#[test]
fn rtl_overflow_and_scroll_ranges_stay_logical() {
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.set_environment(false, 2.625, false, "en");
        doc.load_stylesheet(
            "html { direction: rtl } body { margin: 0 }
             .app { width: 100% } .wide { display: flex; width: 1000px; height: 40px }
             .scroll { display: block; width: 240px; height: 100px; overflow-y: auto }
             .tall { height: 300px }",
        );
        let root = doc.root;
        let mut add = |parent, class: &str| {
            let n = doc.create_baked_node(Tag::View);
            doc.set_class_list(n, class);
            doc.insert_node(parent, n, null_mut());
            n
        };
        let app = add(root, "app");
        add(app, "wide");
        let scroll = add(app, "scroll");
        add(scroll, "tall");
        doc.commit(400.0, 800.0);
        assert_eq!(doc.root_rtl_shift, 600.0);
        let id = (*scroll).layout_id;
        assert_eq!(doc.layout.scroll_metrics(id), ((240.0, 300.0), (0.0, 200.0)));
        assert_eq!(doc.layout.scrollable_size(id), (240.0, 300.0));
        assert_eq!(doc.layout.content_height(id), 300.0);
    }
}

#[test]
fn max_content_text_survives_the_final_constraint_with_and_without_row_spacing() {
    use crate::doc::HostCallbacks;
    use std::ffi::c_void;

    // Model a fractional GPUI advance with strict single-line fitting. The first
    // word encodes the width, so the same text always has the same metrics.
    fn measure(text: &str, limit: f32) -> (f32, f32) {
        let width = text.split_whitespace().next().and_then(|s| s.parse::<f32>().ok()).unwrap_or(8.0);
        (width.min(limit), if width > limit { 32.0 } else { 16.0 })
    }
    unsafe extern "C" fn plain(
        _: *mut c_void,
        p: *const u8,
        len: usize,
        _: f32,
        _: u16,
        _: u8,
        limit: f32,
        w: *mut f32,
        h: *mut f32,
    ) {
        unsafe {
            let text = std::str::from_utf8_unchecked(std::slice::from_raw_parts(p, len));
            (*w, *h) = measure(text, limit);
        }
    }

    unsafe {
        for dpr in [1.0, 1.25, 1.5, 2.0, 2.625, 3.0, 3.5, 4.0] {
            for kind in ["plain", "styled", "inline", "fallback"] {
                let mut callbacks = HostCallbacks::default();
                if kind != "fallback" {
                    callbacks.measure_text = Some(plain);
                }
                let mut doc = Doc::new(callbacks, null_mut());
                if kind == "styled" {
                    doc.styled_measure =
                        Some(|_, _, text, _, _, _, _, limit, _, _| Some(measure(text, limit)));
                }
                doc.set_device_scale(dpr);
                doc.load_stylesheet(
                    "body { margin: 0 }
                     .stack { display: flex; flex-direction: column; align-items: flex-start }
                     .row { display: flex; flex-direction: row; padding: 4px; gap: 6px }
                     .marker { width: 8px; height: 8px }
                     .label { font-size: 16px; font-family: Probe; line-height: 16px }
                     .narrow { width: 36px } .nowrap { white-space: nowrap }",
                );
                let root = doc.root;
                let mut add = |parent, tag, class: &str| {
                    let n = doc.create_baked_node(tag);
                    doc.insert_node(parent, n, null_mut());
                    doc.set_class_list(n, class);
                    n
                };
                let stack = add(root, Tag::View, "stack");
                let row = add(stack, Tag::View, "row");
                add(row, Tag::View, "marker");
                let labels = [stack, row].map(|p| add(p, Tag::Text, "label"));
                let runs = labels.map(|n| if kind == "inline" { add(n, Tag::Text, "label") } else { n });
                let narrow = add(root, Tag::View, "stack narrow");
                let label = add(narrow, Tag::Text, "label nowrap");
                let run = if kind == "inline" { add(label, Tag::Text, "label nowrap") } else { label };
                doc.set_text(run, "62.103905");
                doc.commit(8192.0, 400.0);
                let frame = doc.layout.frame((*label).layout_id);
                let advance: f32 = match kind {
                    "fallback" => 9.0 * (16.0 * 0.6),
                    "inline" => 62.109375, // bake-text first rounds up to 1/64 CSS px.
                    _ => 62.103_905,
                };
                // Search the representable grid independently of the production multiplication.
                // For example, 6912/80 already equals the f32 fallback advance 86.4.
                let expected = (0..)
                    .map(|steps| steps as f32 / (64.0 * dpr))
                    .find(|width| *width >= advance)
                    .unwrap();
                assert_eq!(frame.w, expected, "{kind} {dpr} {frame:?}");
                assert_eq!(frame.h, 16.0, "{kind} {dpr} {frame:?}");

                let mut seed = 493u32;
                for i in 0..64 {
                    seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                    let raw = match i {
                        0 => 203.286_47,
                        1 => 62.103_905,
                        _ => 20.0 + (seed as f32 / u32::MAX as f32) * 4000.0,
                    };
                    let value = format!("{raw} {}", "text ".repeat((seed % 8) as usize + 1).trim_end());
                    let expected = if kind == "fallback" { value.len() as f32 * (16.0 * 0.6) } else { raw };
                    for n in runs {
                        doc.set_text(n, &value);
                    }
                    doc.commit(8192.0, 400.0);
                    for n in labels {
                        let frame = doc.layout.frame((*n).layout_id);
                        assert!(frame.w >= expected, "{kind} {dpr} {expected} {frame:?}");
                        assert_eq!(frame.h, 16.0, "{kind} {dpr} {value} {frame:?}");
                        if kind == "inline" {
                            assert_eq!((*n).paragraph.as_ref().unwrap().layout.lines.len(), 1);
                        }
                    }
                }
            }
        }
    }
}

#[test]
fn density_change_replays_direct_geometry_and_preserves_running_transitions() {
    use crate::style::Transform2D;
    use bake_host::HostCall;

    unsafe fn scene(scale: f32) -> (Box<TestDoc>, *mut Node, *mut Node) {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.set_device_scale(scale);
        doc.load_stylesheet(
            ".plain, .tile { width: 80px; height: 24px; background-color: red }
             .tile { transform: translateX(0px);
                      transition: transform 200ms linear }
             .tile.move { transform: translateX(20px) }",
        );
        let root = doc.root;
        let direct = doc.create_node(Tag::View);
        let moving = doc.create_node(Tag::View);
        for node in [direct, moving] {
            doc.set_class_list(node, if node == moving { "tile" } else { "plain" });
            doc.insert_node(root, node, null_mut());
        }
        doc.commit(390.0, 844.0);
        doc.set_transform_direct(direct, Transform2D { tx: 7.5, ty: -2.25, ..Transform2D::IDENTITY });
        doc.set_opacity_direct(direct, 0.625);
        doc.set_class_list(moving, "tile move");
        doc.commit(390.0, 844.0);
        doc.tick_motion_and_flush(1000.0);
        doc.tick_motion_and_flush(1100.0);
        (doc, direct, moving)
    }

    unsafe {
        let (mut doc, direct, moving) = scene(1.0);
        let (mut fresh, target, animated) = scene(2.625);
        assert!(((*moving).computed.transform.tx - 10.0).abs() < 0.01);
        doc.host.calls.clear();
        doc.set_device_scale(2.625);
        doc.commit(390.0, 844.0);
        assert!(doc.host.calls.iter().any(|call| matches!(
            call, HostCall::SetTransform { transform, .. } if transform.tx == 7.5 && transform.ty == -2.25
        )));
        assert_eq!((*direct).computed.opacity, 0.625);
        assert_eq!((*direct).applied.transform, (*target).applied.transform);
        assert_eq!((*moving).applied.transform, (*animated).applied.transform);
        doc.tick_motion_and_flush(1200.0);
        fresh.tick_motion_and_flush(1200.0);
        assert_eq!((*moving).computed.transform.tx, 20.0);
        assert_eq!((*moving).applied.transform, (*animated).applied.transform);
    }
}
