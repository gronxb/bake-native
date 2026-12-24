//! Chromium keeps every length as a whole number of 1/64 device pixels, and so does the core's layout.
//! Numbers named "Chromium" were read in Chromium 159.0.8154.6, started with
//! `--force-device-scale-factor=<scale>`.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::{node::Node, tags::Tag};
use bake_host::*;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const SCALES: [f32; 6] = [1., 1.5, 2., 2.625, 3., 3.5];

fn mock(dpr: f32) -> Box<MockDoc> {
    let mut doc = mock_doc();
    doc.dpr = dpr;
    unsafe { doc.load_stylesheet("body { margin: 0 }") };
    doc
}

unsafe fn add(doc: &mut MockDoc, parent: *mut Node, tag: Tag, style: &str) -> *mut Node {
    let node = doc.create_node(tag);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(parent, node, null_mut());
    node
}

unsafe fn text(doc: &mut MockDoc, parent: *mut Node, style: &str, value: &str) -> *mut Node {
    let node = add(doc, parent, Tag::Text, &format!("display: block; {style}"));
    doc.set_text(node, value);
    node
}

unsafe fn commit(doc: &mut MockDoc) {
    doc.commit(402., 2000.);
}

/// 1/64 device pixels.
fn units(css: f32, scale: f32) -> f64 {
    f64::from(css) * f64::from(scale) * 64.
}

/// The last line of the second card on the starter page. Chromium at 3: the page puts the picture at
/// 633 device px, and the baseline of "rendering." is at 2123.484375, drawn in row 2123. A picture that
/// follows an aspect ratio, two margins of 0.15rem and two titles with a `line-height` factor add up here.
#[test]
fn the_last_line_of_the_second_card_has_the_baseline_of_chromium() {
    unsafe {
        let mut doc = mock(3.);
        let root = doc.root;
        let page = add(
            &mut doc,
            root,
            Tag::View,
            "position: absolute; top: 211px; left: 24px; width: 354px; gap: 1.25rem",
        );
        let mark = add(&mut doc, page, Tag::Svg, "align-self: center; width: 5rem; height: auto");
        doc.set_intrinsic_size(mark, 84., 108.);
        text(&mut doc, page, "font-size: 3rem; line-height: 1.1", "octane");
        // Three lines of 32 px.
        add(&mut doc, page, Tag::View, "height: 96px");
        let links = add(&mut doc, page, Tag::View, "gap: 0.75rem");
        let mut body = null_mut();
        for (title, line) in [
            ("Quick start", "Scaffold an app, mount a component, and the .tsrx essentials."),
            ("Core APIs", "State, events, context, effects, async UI, and server rendering."),
        ] {
            let card = add(&mut doc, links, Tag::View, "padding: 1rem; border: 1px solid #000");
            text(&mut doc, card, "font-size: 0.95rem; line-height: 1.6", title);
            body = text(&mut doc, card, "margin-top: 0.15rem; font-size: 0.82rem; line-height: 1.4", line);
        }
        commit(&mut doc);

        let height = |node| units(doc.node_rect(node).h, 3.) / 64.;
        assert!((height(mark) - 308.5625).abs() < 1e-3, "picture: {}", height(mark));
        assert!((height(body) - 110.1875).abs() < 1e-3, "two lines: {}", height(body));

        // What a host draws: its snapped frames, the inset of the text, and the line, not rounded before the end.
        let mut top = 0.;
        let mut node = body;
        while node != root {
            top += f64::from(doc.host.views[&MockViewId((*node).view as usize)].frame.unwrap().y) * 3.;
            node = (*node).parent;
        }
        let runs = doc.host.views[&MockViewId((*body).view as usize)].text_runs.as_ref().unwrap();
        // Geist at 39.36 device px: ascent 40, descent 12, and one whole pixel of leading above them.
        let baseline = top + f64::from(runs.insets[0]) * 3. + 55.09375 + 1. + 40.;
        assert!((baseline - 2123.484375).abs() < 1e-3, "baseline {baseline}, Chromium 2123.484375");
    }
}

/// `margin-left` and `width` in a box 300 px wide. Chromium gives the same number for both.
#[test]
fn sums_with_a_percentage_are_cut_as_a_whole() {
    let rows = [
        ("calc(100% - 2.4px)", [19046., 28569., 38092., 49996., 57139., 66662.]),
        ("calc(100% + 2.4px)", [19353., 29030., 38707., 50803., 58060., 67737.]),
        ("calc(50% + 0.35px)", [9622., 14433., 19244., 25258., 28867., 33678.]),
        ("min(100%, 77.7px)", [4972., 7459., 9945., 13053., 14918., 17404.]),
        ("clamp(1px, 33.3%, 90px)", [5760., 8640., 11520., 15120., 17280., 20160.]),
    ];
    for (length, expected) in rows {
        for (scale, expected) in SCALES.into_iter().zip(expected) {
            unsafe {
                let mut doc = mock(scale);
                let root = doc.root;
                let outer = add(&mut doc, root, Tag::View, "display: block; width: 300px");
                let margin = add(&mut doc, outer, Tag::View, &format!("height: 1px; margin-left: {length}"));
                let width = add(&mut doc, outer, Tag::View, &format!("height: 1px; width: {length}"));
                commit(&mut doc);
                let got = [doc.node_rect(margin).x, doc.node_rect(width).w].map(|v| units(v, scale));
                for got in got {
                    assert!((got - expected).abs() < 0.02, "{length} at {scale}: {got}, Chromium {expected}");
                }
            }
        }
    }
}

/// The fixed part of a sum with a percentage has 29 bits with its sign, in 1/1024 device px, so the last one is
/// 262143.984375 px in whole units. A longer one ends there and never wraps to the other sign. Chromium ends as well, but
/// at its largest `LayoutUnit`, 2^25 device px less one unit: `margin-left: calc(40000000px + 1%)` in a box 0 px wide
/// is at 33554432 at 1 and at 2, read in `f32`, and 16777215 px at 2 still is at 33554430.
#[test]
fn the_fixed_part_of_a_sum_ends_at_its_limit_and_does_not_wrap() {
    const LAST: f32 = 262_143.984_375;
    let resolve = |px, fraction, basis| {
        taffy::resolve_length_percentage_calc(taffy::length_percentage_calc(px, fraction), basis)
    };
    for (px, expected) in [
        (262_143., 262_143.),
        (262_143.968_75, 262_143.968_75),
        (LAST, LAST),
        (262_144., LAST),
        (262_144.03, LAST),
        (300_000., LAST),
        // The first length that would come back as 0, had it wrapped.
        (524_288., LAST),
        (33_554_429., LAST),
        (f32::MAX, LAST),
        (f32::INFINITY, LAST),
    ] {
        for (px, expected) in [(px, expected), (-px, -expected)] {
            assert_eq!(resolve(px, 0.5, 0.), expected, "{px} px");
        }
    }
    // The percentage is added after the end of the fixed part.
    assert_eq!(resolve(-300_000., 0.5, 524_288.), 262_144. - LAST);

    for (scale, css, device) in [
        (1., 262_143., 262_143.),
        (1., 262_144., LAST),
        (1., 300_000., LAST),
        (2., 131_071., 262_142.),
        (2., 131_072., LAST),
        (2., 200_000., LAST),
    ] {
        for (css, device) in [(css, device), (-css, -device)] {
            unsafe {
                let mut doc = mock(scale);
                let root = doc.root;
                let outer = add(&mut doc, root, Tag::View, "display: block; width: 0");
                let style = format!("width: 0; height: 1px; margin-left: calc({css}px + 1%)");
                let node = add(&mut doc, outer, Tag::View, &style);
                commit(&mut doc);
                assert_eq!(doc.node_rect(node).x * scale, device, "{css}px at {scale}");
            }
        }
    }
}

/// An `<img>` of 101x67 px in a flex box 300 px wide with `align-items: flex-start`, in Chromium. The natural width
/// is rounded (17452.8 units at 2.7 are 17453, seen with a ratio of 1/2). The height comes from it and then the
/// width from that height, so at 2.55 the picture is one unit narrower. In a row the height follows once more.
#[test]
fn a_picture_has_the_natural_size_of_chromium() {
    const COLUMN: &str = "flex-direction: column";
    const ROW: &str = "flex-direction: row";
    let rows: [(&str, &str, [[f64; 2]; 4]); 6] = [
        (COLUMN, "", [[6464., 4288.], [12928., 8576.], [16482., 10934.], [17451., 11577.]]),
        (ROW, "", [[6464., 4288.], [12928., 8576.], [16482., 10933.], [17451., 11576.]]),
        (COLUMN, "aspect-ratio: 3/1", [[6462., 2154.], [12927., 4309.], [16482., 5494.], [17451., 5817.]]),
        (ROW, "aspect-ratio: 3/1", [[6462., 2154.], [12927., 4309.], [16482., 5494.], [17451., 5817.]]),
        (COLUMN, "aspect-ratio: 1/2", [[6464., 12928.], [12928., 25856.], [16483., 32966.], [17453., 34906.]]),
        (ROW, "aspect-ratio: 1/2", [[6464., 12928.], [12928., 25856.], [16483., 32966.], [17453., 34906.]]),
    ];
    let mut wrong = Vec::new();
    for (direction, style, expected) in rows {
        for (scale, expected) in [1., 2., 2.55, 2.7].into_iter().zip(expected) {
            unsafe {
                let mut doc = mock(scale);
                let root = doc.root;
                let outer = format!("display: flex; align-items: flex-start; width: 300px; {direction}");
                let outer = add(&mut doc, root, Tag::View, &outer);
                let picture = add(&mut doc, outer, Tag::Image, &format!("display: block; {style}"));
                doc.set_intrinsic_size(picture, 101., 67.);
                commit(&mut doc);
                let rect = doc.node_rect(picture);
                let got = [rect.w, rect.h].map(|v| units(v, scale));
                if got.iter().zip(expected).any(|(got, expected)| (got - expected).abs() >= 0.02) {
                    wrong.push(format!("{direction}; {style} at {scale}: {got:?}, Chromium {expected:?}"));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

/// With `auto`, the ratio beside it counts only until the picture is known: then the natural one does. An `<svg>` with
/// a `viewBox` knows its ratio from the start. Before: `<img>` whose file has not come. In 1/64 device px.
#[test]
fn an_auto_aspect_ratio_gives_way_to_the_natural_one_as_in_chromium() {
    const WIDE: &str = "width: 200px; aspect-ratio: auto 3/1";
    let after = [[6464., 4288.], [12928., 8576.], [17451., 11577.]];
    let after_in_a_row = [[6464., 4288.], [12928., 8576.], [17451., 11576.]];
    let written = [[12800., 4266.], [25600., 8533.], [34560., 11520.]];
    let natural = [[12800., 8491.], [25600., 16982.], [34560., 22925.]];
    let rows: [(&str, Tag, &str, Option<[[f64; 2]; 3]>, [[f64; 2]; 3]); 7] = [
        ("column", Tag::Image, "aspect-ratio: auto 3/1", Some([[0.; 2]; 3]), after),
        ("row", Tag::Image, "aspect-ratio: auto 3/1", Some([[0.; 2]; 3]), after_in_a_row),
        ("column", Tag::Image, WIDE, Some(written), natural),
        ("row", Tag::Image, WIDE, Some(written), natural),
        ("column", Tag::Image, "width: 200px; aspect-ratio: 3/1", Some(written), written),
        ("column", Tag::Svg, WIDE, None, natural),
        ("row", Tag::Svg, WIDE, None, natural),
    ];
    let mut wrong = Vec::new();
    for (direction, tag, style, before, after) in rows {
        for (i, scale) in [1., 2., 2.7].into_iter().enumerate() {
            unsafe {
                let mut doc = mock(scale);
                let root = doc.root;
                let outer = format!("display: flex; align-items: flex-start; width: 300px; flex-direction: {direction}");
                let outer = add(&mut doc, root, Tag::View, &outer);
                let picture = add(&mut doc, outer, tag, &format!("display: block; {style}"));
                let mut check = |doc: &mut MockDoc, state: &str, expected: [f64; 2]| {
                    commit(doc);
                    let rect = doc.node_rect(picture);
                    let got = [rect.w, rect.h].map(|v| units(v, scale));
                    if got.iter().zip(expected).any(|(got, expected)| (got - expected).abs() >= 0.02) {
                        wrong.push(format!("{tag:?} in a {direction}; {style} at {scale}, {state}: {got:?}, Chromium {expected:?}"));
                    }
                };
                if let Some(before) = before {
                    check(&mut doc, "before", before[i]);
                }
                doc.set_intrinsic_size(picture, 101., 67.);
                check(&mut doc, "after", after[i]);
            }
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

/// `<input type=checkbox>` is 13x13 px, `<input type=range>` 129x16 px and `<video>` 300x150 px, in Chromium. These
/// are cut: at 2.3333 a video is 44799.36 x 22399.68 units.
#[test]
fn a_control_and_a_video_have_the_natural_size_of_chromium() {
    let rows: [(Tag, &str, [[f64; 2]; 4]); 3] = [
        (Tag::TextInput, "checkbox", [[832., 832.], [1664., 1664.], [1941., 1941.], [2121., 2121.]]),
        (Tag::Slider, "range", [[8256., 1024.], [16512., 2048.], [19263., 2389.], [21052., 2611.]]),
        (Tag::Custom, "video", [[19200., 9600.], [38400., 19200.], [44799., 22399.], [48960., 24480.]]),
    ];
    for (tag, kind, expected) in rows {
        for (scale, expected) in [1., 2., 2.3333, 2.55].into_iter().zip(expected) {
            unsafe {
                let mut doc = mock(scale);
                let root = doc.root;
                let outer = add(&mut doc, root, Tag::View, "align-items: flex-start; width: 400px");
                let control = if tag == Tag::Custom {
                    let video = doc.create_custom_node(bake_core::custom_view::CUSTOM_TYPE_VIDEO);
                    doc.insert_node(outer, video, null_mut());
                    video
                } else {
                    let control = add(&mut doc, outer, tag, "margin: 0");
                    doc.set_attr(control, "type", Some(kind));
                    control
                };
                commit(&mut doc);
                let rect = doc.node_rect(control);
                for (got, expected) in [rect.w, rect.h].map(|v| units(v, scale)).into_iter().zip(expected) {
                    assert!((got - expected).abs() < 0.02, "{kind} at {scale}: {got}, Chromium {expected}");
                }
            }
        }
    }
}

#[test]
fn javascript_reads_whole_lengths_without_noise() {
    for scale in SCALES {
        unsafe {
            let mut doc = mock(scale);
            let root = doc.root;
            let outer = add(
                &mut doc,
                root,
                Tag::ScrollView,
                "position: absolute; left: 7px; top: 13px; width: 100px; height: 50px; overflow: auto",
            );
            let inner = add(&mut doc, outer, Tag::View, "flex-shrink: 0; width: 230px; height: 170px");
            commit(&mut doc);
            let rect = |node| {
                let f = doc.node_rect(node);
                [f.x, f.y, f.w, f.h]
            };
            assert_eq!(rect(outer), [7., 13., 100., 50.], "at {scale}");
            assert_eq!(rect(inner), [7., 13., 230., 170.], "at {scale}");
            assert_eq!(doc.node_layout_frame(outer).w, 100., "at {scale}");
            assert_eq!(doc.node_scroll_metrics(outer), ((230., 170.), (130., 120.)), "at {scale}");
        }
    }
}

/// Boxes that do not end on whole device pixels, with text, shares and percentages. The border of the first row is
/// cut to whole device pixels before the layout, so its width in CSS pixels depends on the scale.
unsafe fn page(doc: &mut MockDoc) -> Vec<*mut Node> {
    let root = doc.root;
    let outer = add(doc, root, Tag::View, "padding: 3.3px 7.7px; gap: 1.1px");
    let mut nodes = vec![outer];
    for i in 0..12 {
        let border = if i == 0 { "border: 1.5px solid" } else { "" };
        let style = format!("flex-direction: row; gap: 0.7px; padding: 0.35px 2.4px; {border}");
        let row = add(doc, outer, Tag::View, &style);
        let label = text(doc, row, &format!("font-size: {}px; line-height: 1.37", 11.3 + i as f32 * 0.9), "Label");
        let share = add(doc, row, Tag::View, "flex: 1; height: 33.3%; margin: 0.15rem");
        let badge = text(doc, row, "position: absolute; left: 3.3px; top: 1.7px; font-size: 9.7px", "12");
        nodes.extend([row, label, share, badge]);
    }
    nodes
}

unsafe fn frames(doc: &MockDoc, nodes: &[*mut Node]) -> Vec<[u32; 4]> {
    nodes
        .iter()
        .map(|&node| {
            let f = doc.node_layout_frame(node);
            [f.x, f.y, f.w, f.h].map(f32::to_bits)
        })
        .collect()
}

/// The calls that give a host a box or a text again.
fn sent(doc: &MockDoc) -> Vec<&HostCall> {
    let moved = |c: &&HostCall| {
        matches!(c, HostCall::SetFrame { .. } | HostCall::SetText { .. } | HostCall::SetTextInsets { .. })
    };
    doc.host.calls.iter().filter(moved).collect()
}

#[test]
fn a_layout_that_changes_nothing_moves_no_box() {
    for scale in SCALES {
        unsafe {
            let mut doc = mock(scale);
            let nodes = page(&mut doc);
            commit(&mut doc);
            let before = frames(&doc, &nodes);
            doc.host.calls.clear();
            commit(&mut doc);
            assert!(doc.host.calls.is_empty(), "a clean commit at {scale}: {:?}", doc.host.calls);

            // Every measurement and every layout again.
            let runs = doc.layout_runs;
            doc.invalidate_font_metrics();
            commit(&mut doc);
            assert!(doc.layout_runs > runs);
            assert_eq!(frames(&doc, &nodes), before, "at {scale}");
            let frames_sent = sent(&doc).into_iter().filter(|c| matches!(c, HostCall::SetFrame { .. })).count();
            assert_eq!(frames_sent, 0, "at {scale}");
        }
    }
}

/// A text in an absolute box gets its new width without a layout. The next layout must agree to the bit.
#[test]
fn the_width_without_a_layout_is_the_width_of_the_next_one() {
    for scale in SCALES {
        for padding in 0..40 {
            unsafe {
                let mut doc = mock(scale);
                let root = doc.root;
                let style = format!("position: absolute; left: 3px; top: 5px; padding: {}px", padding as f32 * 0.37);
                let node = text(&mut doc, root, &style, "12");
                commit(&mut doc);
                let runs = doc.layout_runs;
                doc.set_text(node, "3456");
                commit(&mut doc);
                assert_eq!(doc.layout_runs, runs, "a layout for {style} at {scale}");
                let short = frames(&doc, &[node]);
                doc.host.calls.clear();
                doc.invalidate_font_metrics();
                commit(&mut doc);
                assert!(doc.layout_runs > runs);
                assert_eq!(frames(&doc, &[node]), short, "{style} at {scale}");
                assert!(!sent(&doc).iter().any(|c| matches!(c, HostCall::SetFrame { .. })), "{style} at {scale}");
            }
        }
    }
}

/// The width that a text asked for comes back to its measurer with the same bits.
#[test]
fn a_text_in_a_box_of_its_own_width_stays_on_one_line() {
    for scale in SCALES {
        for step in 0..60 {
            unsafe {
                let mut doc = mock(scale);
                let root = doc.root;
                let style = format!("width: max-content; padding: 0 {}px", step as f32 * 0.31);
                let outer = add(&mut doc, root, Tag::View, &format!("position: absolute; left: 1.3px; {style}"));
                let size = 10. + step as f32 * 0.23;
                let node = text(&mut doc, outer, &format!("font-size: {size}px; line-height: 20px"), "two words");
                let flex = text(&mut doc, outer, &format!("display: flex; font-size: {size}px; line-height: 20px"), "two words");
                commit(&mut doc);
                for node in [node, flex] {
                    assert_eq!(doc.node_rect(node).h, 20., "{style}, {size}px at {scale}");
                    let limits = doc.host.calls.iter().filter_map(|c| match c {
                        HostCall::MeasureText { req, result } if req.max_width.is_finite() && req.max_width > 0. => {
                            Some((req.max_width, result.height))
                        }
                        _ => None,
                    });
                    let one = doc.host.calls.iter().find_map(|c| match c {
                        HostCall::MeasureText { req, result } if !req.max_width.is_finite() => Some(result.height),
                        _ => None,
                    });
                    for (width, height) in limits {
                        assert_eq!(Some(height), one, "at most {width} px: {style}, {size}px at {scale}");
                    }
                }
            }
        }
    }
}

/// In CSS pixels `f32` does not hold every unit at 1.5, 2.625, 3 and 3.5, so an edge summed from a child can
/// have other bits than the edge of its parent. A host sees neither: both land on the same device pixel, also
/// at the end of a page of 16,000 px.
#[test]
fn the_edge_of_the_last_child_is_the_edge_of_its_parent() {
    for scale in SCALES {
        unsafe {
            let mut doc = mock(scale);
            let root = doc.root;
            let mut pairs = Vec::new();
            let outer = add(&mut doc, root, Tag::View, "position: absolute; left: 0; top: 0.35px; width: 300px");
            for i in 0..200 {
                let mut parent = add(&mut doc, outer, Tag::View, "");
                for _ in 0..4 {
                    add(&mut doc, parent, Tag::View, &format!("height: {}px", 1.3 + i as f32 * 0.17));
                    let child = add(&mut doc, parent, Tag::View, "");
                    pairs.push((parent, child));
                    parent = child;
                }
                add(&mut doc, parent, Tag::View, &format!("height: {}px", 2.9 + i as f32 * 0.07));
            }
            commit(&mut doc);
            let view = |node: *mut Node| doc.host.views[&MockViewId((*node).view as usize)].frame.unwrap();
            for (i, &(parent, child)) in pairs.iter().enumerate() {
                let (p, c) = (doc.node_rect(parent), doc.node_rect(child));
                let [bottom, own] = [p, c].map(|f| units(f.y, scale) + units(f.h, scale));
                assert!((bottom - own).abs() < 0.5, "pair {i} at {scale}: {bottom} and {own}");
                let [height, end] = [view(parent).h, view(child).y + view(child).h].map(|v| (v * scale).round());
                assert_eq!(height, end, "pair {i} at {scale}: device pixels");
            }
        }
    }
}

/// A window goes to another screen, or the display size of Android changes. The desktop host writes `dpr` alone.
#[test]
fn a_new_scale_gives_the_layout_of_a_new_document() {
    for (from, to) in [(1., 1.5), (2., 3.), (3., 2.625), (2.625, 3.5)] {
        for environment in [true, false] {
            unsafe {
                let mut fresh = mock(to);
                let expected = page(&mut fresh);
                commit(&mut fresh);

                let mut doc = mock(from);
                let nodes = page(&mut doc);
                commit(&mut doc);
                assert_ne!(frames(&doc, &nodes), frames(&fresh, &expected), "{from} and {to} are too alike");
                if environment {
                    doc.set_environment(false, to, false, "en");
                } else {
                    doc.dpr = to;
                }
                commit(&mut doc);
                assert_eq!(frames(&doc, &nodes), frames(&fresh, &expected), "{from} to {to}");
            }
        }
    }
}
