//! Native text layout and host metrics against Chromium 159.
//!
//! The expected rects are Chromium's (`tests/e2e/parity5`, `chromium.json` of react-view-defaults,
//! react-shadcn and rn-parity-suite, font Bake Parity Sans). The measure callback returns the
//! advances Chromium laid those strings out with and the font's content area (rounded ascent +
//! rounded descent, as Blink and the hosts compute it), so the rects come out of the engine's
//! layout alone.

#![allow(unsafe_op_in_unsafe_fn)]

use std::ffi::c_void;

mod support;
use support::mock_doc;
use support::MockDoc as Doc;
use bake_core::layout::LayoutEngine;
use bake_core::node::Node;
use bake_core::style::Frame;
use bake_core::tags::Tag;

/// Bake Parity Sans: (text, font size, weight) → advance in Chromium. A string's advance is the
/// sum of its pieces when it is not listed.
const ADVANCES: &[(&str, f32, u16, f32)] = &[
    // Raw CoreText advances, before Blink rounds the runs in parity5's baseline row.
    ("Total", 12.0, 600, 27.650_39),
    ("$128", 32.0, 400, 71.0625),
    ("per month", 14.0, 400, 68.769_53),
    ("1", 15.0, 400, 8.328125),
    ("Label text that runs past its box", 20.0, 400, 288.46875),
    ("Enabled", 14.0, 400, 53.75),
    ("Weekly summary", 14.0, 500, 111.890625),
    ("accent", 14.0, 700, 42.984375),
    // "Outer bold " is 73.1875 in Chromium (the start of the nested <Text>).
    ("Outer bold ", 14.0, 700, 73.1875),
    ("Outer bold", 14.0, 700, 69.25),
    (" ", 14.0, 700, 3.9375),
    ("tail", 14.0, 700, 26.0),
    ("Nothing picked", 14.0, 400, 99.015625),
    ("x", 16.0, 400, 7.96875),
    ("x", 14.0, 400, 6.984375),
    // Wraps to two lines in a 40px box.
    ("xx xx xx", 16.0, 400, 79.8),
];

/// Content area (rounded ascent + rounded descent) of Bake Parity Sans in Chromium: the height of
/// an inline box's rect and of a line with `line-height: normal`.
fn content_area(font_size: f32) -> f32 {
    match font_size as u32 {
        14 => 20.0,
        15 => 21.0,
        16 => 24.0,
        20 => 29.0,
        _ => (font_size * 1.45).round(),
    }
}

fn advance(text: &str, font_size: f32, weight: u16) -> f32 {
    ADVANCES
        .iter()
        .find(|(t, fs, w, _)| *t == text && *fs == font_size && *w == weight)
        .map(|a| a.3)
        .unwrap_or_else(|| text.chars().count() as f32 * font_size * 0.6)
}

unsafe extern "C" fn measure(
    _ctx: *mut c_void,
    utf8: *const u8,
    len: usize,
    font_size: f32,
    weight: u16,
    _max_lines: u8,
    max_w: f32,
    out_w: *mut f32,
    out_h: *mut f32,
) {
    let text = std::str::from_utf8(std::slice::from_raw_parts(utf8, len)).unwrap();
    let w = advance(text, font_size, weight);
    let lines = if max_w.is_finite() && max_w > 0.0 && w > max_w { (w / max_w).ceil() } else { 1.0 };
    *out_w = if lines > 1.0 { max_w } else { w };
    *out_h = lines * content_area(font_size);
}

unsafe fn doc_with(css: &str) -> Box<Doc> {
    let mut doc = mock_doc();
    doc.hooks_mut().measure_text = Some(measure);
    doc.load_stylesheet(&format!(
        ":where(bake-container) {{ display:block; flex-direction:row; box-sizing:content-box }}
         :where(bake-text) {{ display:inline; flex-direction:row; box-sizing:content-box }} {css}"
    ));
    doc
}

unsafe fn el(doc: &mut Doc, parent: *mut Node, tag: Tag, class: &str) -> *mut Node {
    let n = doc.create_node(tag);
    if !class.is_empty() {
        doc.set_class_list(n, class);
    }
    doc.insert_node(parent, n, std::ptr::null_mut());
    n
}

/// A React text node (a `<span>` holding the string, as the reconciler creates it).
unsafe fn text(doc: &mut Doc, parent: *mut Node, tag: Tag, class: &str, s: &str) -> *mut Node {
    let n = el(doc, parent, tag, class);
    doc.set_text(n, s);
    n
}

/// `n`'s border box in the coordinates of `ancestor`'s border box.
unsafe fn rect_in(n: *mut Node, ancestor: *mut Node) -> [f32; 4] {
    let f: Frame = (*n).applied.frame.unwrap();
    let (mut x, mut y) = (f.x, f.y);
    let mut p = (*n).parent;
    while p != ancestor {
        let pf = (*p).applied.frame.unwrap();
        x += pf.x;
        y += pf.y;
        p = (*p).parent;
    }
    [x, y, f.w, f.h]
}

#[track_caller]
fn assert_rect(got: [f32; 4], chromium: [f32; 4]) {
    for i in 0..4 {
        assert!((got[i] - chromium[i]).abs() <= 1.0 / 64.0, "rect {got:?}, Chromium {chromium:?}");
    }
}

/// Norrow Orders: the two heading lines precede a 44px button. Rounding their
/// combined height to 42 moves the centered label from pixel 53 to 54.
#[test]
fn fractional_line_heights_place_the_next_button_like_chromium() {
    for dpr in [1.0, 2.0, 3.0] {
        unsafe {
            let mut doc = doc_with(
                "p { margin: 0 } .order { display: flex; flex-direction: column; line-height: 1.4 }
                 .title { font-size: 17px }
                 .detail { font-size: 13px }
                 .action { display: flex; align-items: center; height: 44px; font-size: 15px }
                 .fixed { font-size: 13px; line-height: 18.2px }
                 .total { font-size: 100px; line-height: 1.15 }",
            );
            doc.dpr = dpr;
            let root = doc.root;
            let order = el(&mut doc, root, Tag::View, "order");
            text(&mut doc, order, Tag::Text, "title", "Order #4821");
            text(&mut doc, order, Tag::Text, "detail", "3 items");
            let button = el(&mut doc, order, Tag::View, "action");
            let label = text(&mut doc, button, Tag::Text, "", "Track live");
            let fixed = text(&mut doc, order, Tag::Text, "fixed", "Past orders");
            let total = text(&mut doc, order, Tag::Text, "total", "$214");
            doc.commit(390.0, 844.0);
            let units = f64::from(dpr) * 64.0;
            let title_h = ((f64::from(17.0f32 * 1.4f32) * units).trunc() / units) as f32;
            let detail_h = ((f64::from(13.0f32 * 1.4f32) * units).trunc() / units) as f32;
            let expected_fixed = ((18.2f64 * units).round() / units) as f32;
            assert!((rect_in(label, order)[1] - (title_h + detail_h + 11.5)).abs() <= 1e-4);
            assert!((rect_in(fixed, order)[3] - expected_fixed).abs() <= 1e-4);
            assert_eq!(rect_in(total, order)[3], 115.0);
        }
    }
}

/// Issue #381: end-to-end `Doc::commit` verification across integer & fractional scales
/// (`1`, `1.25`, `1.5`, `2`, `2.625`, `3`) for Blink's `ComputedFontSizeAsFixed()` ->
/// `MinimumValueForLength` line-height rule (`13.12px * 1.4`) and shared `1 / (64 * dpr)`
/// quantization on `margin`, `padding`, `gap`, and `inset` (positive and negative).
#[test]
fn layout_unit_font_size_line_height_and_box_edges_match_chromium_across_dpr() {
    for (dpr, lh_units, pos_edge_units, neg_edge_units) in [
        (1.0f32, 1176, 153, -153),
        (1.25f32, 1470, 192, -192),
        (1.5f32, 1764, 230, -230),
        (2.0f32, 2350, 307, -307),
        (2.625f32, 3085, 403, -403),
        (3.0f32, 3526, 460, -460),
    ] {
        unsafe {
            let mut doc = doc_with(
                "body { margin: 0 }
                 .stack { display: flex; flex-direction: column; padding-top: 0.15rem; row-gap: 2.4px; }
                 .lead { font-size: 13.12px; line-height: 1.4; margin-top: 2.4px; }
                 .neg { width: 20px; height: 20px; margin-left: -2.4px; }
                 .abs-wrap { position: relative; width: 100px; height: 100px; }
                 .abs-pos { position: absolute; width: 10px; height: 10px; left: 2.4px; top: -2.4px; }",
            );
            doc.set_environment(false, dpr, false, "en-US");
            let root = doc.root;
            let stack = el(&mut doc, root, Tag::View, "stack");
            let lead = text(&mut doc, stack, Tag::Text, "lead", "Starter");
            let neg = el(&mut doc, stack, Tag::View, "neg");
            let wrap = el(&mut doc, root, Tag::View, "abs-wrap");
            let abs_pos = el(&mut doc, wrap, Tag::View, "abs-pos");
            doc.commit(390.0, 844.0);

            let su = f64::from(dpr) * 64.0;
            let expected_lh = (f64::from(lh_units) / su) as f32;
            let expected_pos = (f64::from(pos_edge_units) / su) as f32;
            let expected_neg = (f64::from(neg_edge_units) / su) as f32;

            let lead_r = rect_in(lead, stack);
            assert_eq!(lead_r[3], expected_lh, "dpr={dpr} 13.12px * 1.4 line-height");
            assert!(
                (lead_r[1] - (expected_pos + expected_pos)).abs() <= 1e-4,
                "dpr={dpr} padding-top + margin-top: got {}, expected {}",
                lead_r[1],
                expected_pos + expected_pos
            );
            let neg_r = rect_in(neg, stack);
            assert_eq!(neg_r[0], expected_neg, "dpr={dpr} negative margin-left");
            assert!(
                (neg_r[1] - (lead_r[1] + expected_lh + expected_pos)).abs() <= 1e-4,
                "dpr={dpr} row-gap placement"
            );
            let abs_r = rect_in(abs_pos, wrap);
            assert_eq!(abs_r[0], expected_pos, "dpr={dpr} positive inset left");
            assert_eq!(abs_r[1], expected_neg, "dpr={dpr} negative inset top");
        }
    }
}

/// Issue #381: changing `dpr` at runtime (via `set_scale`, `set_environment`, or direct host
/// `doc.dpr = ...` mutation) re-quantizes every node's `line-height` and `margin`/`padding`/
/// `gap`/`inset` so all rects and frames equal a fresh document built at the target scale,
/// while unchanged steady-state commits remain a 0-node no-op.
#[test]
fn runtime_scale_change_requantizes_all_nodes_to_match_fresh_document() {
    const CSS: &str = "body { margin: 0 }
        .stack { display: flex; flex-direction: column; padding: 1.3px 0.15rem; row-gap: 2.4px; }
        .lead { font-size: 13.12px; line-height: 1.4; margin-top: 2.4px; margin-left: 1.3px; }
        .neg { width: 20px; height: 20px; margin-left: -1.3px; margin-top: 0.7px; }
        .abs-wrap { position: relative; width: 100px; height: 100px; padding-left: 0.7px; }
        .abs-pos { position: absolute; width: 10px; height: 10px; left: 1.3px; top: -2.4px; }";

    unsafe fn build_tree(doc: &mut Doc) -> [*mut Node; 5] {
        let root = doc.root;
        let stack = el(doc, root, Tag::View, "stack");
        let lead = text(doc, stack, Tag::Text, "lead", "Starter");
        let neg = el(doc, stack, Tag::View, "neg");
        let wrap = el(doc, root, Tag::View, "abs-wrap");
        let abs_pos = el(doc, wrap, Tag::View, "abs-pos");
        [stack, lead, neg, wrap, abs_pos]
    }

    unsafe fn snapshot(doc: &Doc, nodes: [*mut Node; 5]) -> Vec<([f32; 4], [f32; 4], f32)> {
        nodes
            .into_iter()
            .map(|n| {
                let f = doc.layout.frame((*n).layout_id);
                let a = (*n).applied_frame;
                (
                    [f.x, f.y, f.w, f.h],
                    [a.x, a.y, a.w, a.h],
                    (*n).computed.inherited.line_height,
                )
            })
            .collect()
    }

    unsafe {
        let mut live = doc_with(CSS);
        let live_nodes = build_tree(&mut live);
        live.commit(390.0, 844.0);
        let snap_1x = snapshot(&live, live_nodes);

        // Steady-state commit at unchanged scale visits 0 nodes.
        assert_eq!(live.commit(390.0, 844.0).nodes_visited, 0);

        // 1. Change scale 1.0 -> 1.5 via `set_scale`.
        live.set_scale(1.5);
        let stats_15 = live.commit(390.0, 844.0);
        assert!(stats_15.nodes_visited > 0);
        let snap_live_15 = snapshot(&live, live_nodes);
        assert_ne!(snap_live_15, snap_1x, "1.5x layout must differ from 1.0x");
        assert_eq!(live.commit(390.0, 844.0).nodes_visited, 0, "steady-state after 1.5x");

        let mut fresh_15 = doc_with(CSS);
        fresh_15.set_scale(1.5);
        let fresh_15_nodes = build_tree(&mut fresh_15);
        fresh_15.commit(390.0, 844.0);
        assert_eq!(snap_live_15, snapshot(&fresh_15, fresh_15_nodes));

        // 2. Direct host `doc.dpr = 1.25` mutation (as GPUI `set_viewport` does) at same viewport.
        live.dpr = 1.25;
        assert!(live.commit(390.0, 844.0).nodes_visited > 0);
        let snap_live_125 = snapshot(&live, live_nodes);
        assert_eq!(live.commit(390.0, 844.0).nodes_visited, 0, "steady-state after 1.25x");

        let mut fresh_125 = doc_with(CSS);
        fresh_125.dpr = 1.25;
        let fresh_125_nodes = build_tree(&mut fresh_125);
        fresh_125.commit(390.0, 844.0);
        assert_eq!(snap_live_125, snapshot(&fresh_125, fresh_125_nodes));

        // 3. Change scale to 2.625 via `set_environment`.
        live.set_environment(false, 2.625, false, "en-US");
        assert!(live.commit(390.0, 844.0).nodes_visited > 0);
        let snap_live_2625 = snapshot(&live, live_nodes);
        assert_eq!(live.commit(390.0, 844.0).nodes_visited, 0, "steady-state after 2.625x");

        let mut fresh_2625 = doc_with(CSS);
        fresh_2625.set_environment(false, 2.625, false, "en-US");
        let fresh_2625_nodes = build_tree(&mut fresh_2625);
        fresh_2625.commit(390.0, 844.0);
        assert_eq!(snap_live_2625, snapshot(&fresh_2625, fresh_2625_nodes));
    }
}

#[test]
fn view_raw_text_is_an_anonymous_flex_item_only_while_visible() {
    unsafe {
        let mut doc = mock_doc();
        doc.hooks_mut().measure_text = Some(measure);
        doc.load_stylesheet(".row { flex-direction: row; gap: 8px; font-size: 16px; } .box { width: 10px; height: 10px; }");
        let root = doc.root;
        let row = el(&mut doc, root, Tag::View, "row");
        let run = text(&mut doc, row, Tag::Text, "", " x ");
        doc.set_attr(run, "data-bake-text", Some("1"));
        let next = el(&mut doc, row, Tag::View, "box");
        for (content, x) in [(" x ", 15.96875), ("  ", 0.0), ("x", 15.96875)] {
            doc.set_text(run, content);
            doc.commit(320.0, 480.0);
            if x == 0.0 {
                assert_eq!(rect_in(run, row), [0.0; 4]);
            }
            assert_eq!(rect_in(next, row)[0], x, "content={content:?}");
        }
    }
}

/// tests/rn-parity-suite: `<Text>Outer bold{' '}<Text>accent</Text>{' '}tail</Text>`. Chromium:
/// one line 20 tall; "accent" starts after "Outer bold " (73.19).
#[test]
fn nested_rn_text_is_one_line() {
    unsafe {
        let mut doc = doc_with("body { margin: 0 } .outer { font-size: 14px; font-weight: 700; } .accent { color: #2563eb; }");
        let root = doc.root;
        let card = el(&mut doc, root, Tag::View, "");
        let outer = el(&mut doc, card, Tag::Text, "outer");
        text(&mut doc, outer, Tag::Text, "", "Outer bold");
        text(&mut doc, outer, Tag::Text, "", " ");
        let accent = text(&mut doc, outer, Tag::Text, "accent", "accent");
        text(&mut doc, outer, Tag::Text, "", " ");
        let tail = text(&mut doc, outer, Tag::Text, "", "tail");
        doc.commit(1280.0, 800.0);
        let o = rect_in(outer, card);
        assert_rect([o[0], o[1], o[2], o[3]], [0.0, 0.0, 1280.0, 20.0]);
        assert_rect(rect_in(accent, outer), [73.1875, 0.0, 42.984375, 20.0]);
        let t = rect_in(tail, outer);
        assert_rect([t[0], t[1], 0.0, t[3]], [73.1875 + 42.984375 + 3.9375, 0.0, 0.0, 20.0]);
    }
}

/// The line count the layout dump reports (compared with Chromium's) is the text's, not the box's.
/// examples/react-shadcn Avatar fallback: `<span class="flex size-full items-center
/// justify-center">CN</span>` in a 32px avatar, 14px / 20px. Chromium: one line in a 32px box.
#[test]
fn a_centered_short_text_in_a_tall_box_is_one_line() {
    unsafe {
        let mut doc = doc_with(
            ".avatar { display: flex; width: 32px; height: 32px; } \
             .fallback { display: flex; width: 100%; height: 100%; align-items: center; justify-content: center; font-size: 14px; line-height: 20px; }",
        );
        let root = doc.root;
        let avatar = el(&mut doc, root, Tag::Text, "avatar");
        let fallback = text(&mut doc, avatar, Tag::Text, "fallback", "CN");
        doc.commit(400.0, 400.0);
        assert_rect(rect_in(fallback, avatar), [0.0, 0.0, 32.0, 32.0]);
        let dump = doc.layout_dump_json();
        let at = dump.find("\"text\":\"CN\"").expect("CN in the dump");
        let node = &dump[at..at + dump[at..].find('}').unwrap()];
        assert!(node.contains("\"lines\":1"), "{node}");
    }
}

/// The text of a flex container is its anonymous flex item: `justify-content` and `align-items`
/// place it in the content box, as Chromium does (CSS Flexbox §4). examples/react-shadcn Avatar
/// fallback `<span class="flex size-full items-center justify-center">CN</span>` in a 32px avatar:
/// "CN" (16.8 wide, one 20px line) is centred, 7.6 from each side and 6 from the top and bottom.
/// Before, the hosts got no insets and drew it at the content box's start.
#[test]
fn the_text_of_a_flex_container_is_placed_by_its_alignment() {
    unsafe {
        let css = ".box { display: flex; width: 32px; height: 32px; padding: 2px; font-size: 14px; line-height: 20px; } \
                   .center { align-items: center; justify-content: center; } \
                   .end { align-items: flex-end; justify-content: flex-end; } \
                   .col { flex-direction: column; align-items: center; justify-content: flex-end; } \
                   .rev { flex-direction: row-reverse; } \
                   .between { justify-content: space-between; } \
                   .around { justify-content: space-around; align-items: stretch; }";
        let mut doc = doc_with(css);
        let root = doc.root;
        let cases: [(&str, [f32; 4]); 7] = [
            // [top, right, bottom, left] insets of the text in the box: padding + the item's offset.
            ("box center", [8.0, 9.6, 8.0, 9.6]),
            ("box end", [14.0, 2.0, 2.0, 17.2]),
            ("box col", [14.0, 9.6, 2.0, 9.6]),
            // `align-items: stretch` stretches the item, and its line sits at the item's top.
            ("box rev", [2.0, 2.0, 14.0, 17.2]),
            ("box between", [2.0, 17.2, 14.0, 2.0]),
            ("box around", [2.0, 9.6, 14.0, 9.6]),
            ("box", [2.0, 17.2, 14.0, 2.0]),
        ];
        let nodes: Vec<_> = cases.iter().map(|(c, _)| text(&mut doc, root, Tag::Text, c, "CN")).collect();
        doc.commit(400.0, 400.0);
        for ((class, want), n) in cases.iter().zip(nodes) {
            let m = (*n).applied.text_meta.expect("text applied");
            let got = [m.inset_top, m.inset_right, m.inset_bottom, m.inset_left];
            for i in 0..4 {
                assert!((got[i] - want[i]).abs() <= 1.0 / 64.0, ".{class}: insets {got:?}, Chromium {want:?}");
            }
        }
    }
}

/// The line count comes from the laid-out width, not the pixel-snapped rect: examples/react-shadcn
/// Select's `<p class="text-sm">Nothing picked</p>` in an `items-start` column is 99.015625 wide
/// (its text), snapped to 99. Chromium: one line.
#[test]
fn a_shrink_to_fit_text_snapped_narrower_is_one_line() {
    unsafe {
        let mut doc = doc_with(
            ".col { display: flex; flex-direction: column; align-items: flex-start; } \
             .p { margin: 0; font-size: 14px; line-height: 20px; }",
        );
        let root = doc.root;
        let col = el(&mut doc, root, Tag::View, "col");
        let p = text(&mut doc, col, Tag::Text, "p", "Nothing picked");
        doc.commit(390.0, 400.0);
        assert_rect(rect_in(p, col), [0.0, 0.0, 99.015625, 20.0]);
        let dump = doc.layout_dump_json();
        let at = dump.find("\"text\":\"Nothing picked\"").expect("in the dump");
        let node = &dump[at..at + dump[at..].find('}').unwrap()];
        assert!(node.contains("\"lines\":1"), "{node}");
    }
}

#[test]
fn a_fixed_height_button_counts_wrapped_lines_at_its_content_width() {
    unsafe {
        let mut doc = doc_with(
            "bake-container { box-sizing: border-box; height: 72px; padding: 4px 10px; font-size: 15px; } \
             .narrow { width: 130px; } .wide { width: 160px; }",
        );
        let root = doc.root;
        let button = text(&mut doc, root, Tag::View, "narrow", "Two line label");
        for (class, lines) in [("narrow", 2), ("wide", 1), ("narrow", 2)] {
            doc.set_class_list(button, class);
            doc.commit(390.0, 400.0);
            let dump = doc.layout_dump_json();
            let node = dump.split_once("\"text\":\"Two line label\"").unwrap().1.split('}').next().unwrap();
            assert!(node.contains(&format!("\"lines\":{lines}")), "{class}: {node}");
        }
    }
}

/// The layout dump has the elements the web dump has (tests/e2e/parity5/web.ts): a `<Text>` is an
/// element (a span on the web) at its own path, a string child (a text run, `data-bake-text`) is a
/// DOM text node with no path, and an element with element children has no text of its own.
/// rn-parity-suite `<View><Text>Flex 1 item</Text></View>` and `<Text>Outer {<Text>accent</Text>}</Text>`.
#[test]
fn the_layout_dump_has_the_elements_the_web_has() {
    unsafe {
        let mut doc = doc_with("");
        let root = doc.root;
        let view = el(&mut doc, root, Tag::View, "");
        text(&mut doc, view, Tag::Text, "", "Flex 1 item");
        let outer = el(&mut doc, root, Tag::Text, "");
        let run = |doc: &mut Doc, parent: *mut Node, s: &str| {
            let r = doc.create_node(Tag::Text);
            doc.set_attr(r, "data-bake-text", Some("1"));
            doc.set_text(r, s);
            doc.insert_node(parent, r, std::ptr::null_mut());
        };
        run(&mut doc, outer, "Outer ");
        text(&mut doc, outer, Tag::Text, "", "accent");
        run(&mut doc, outer, " tail");
        let words = el(&mut doc, root, Tag::View, "");
        run(&mut doc, words, "just a string");
        doc.commit(390.0, 400.0);

        let dump = doc.layout_dump_json();
        let node = |path: &str| -> String {
            let key = format!("\"path\":\"{path}\",");
            let at = dump.find(&key).unwrap_or_else(|| panic!("no {path} in {dump}"));
            dump[at..at + dump[at..].find('}').unwrap()].to_owned()
        };
        assert!(node("0").contains("\"text\":\"\""), "{}", node("0"));
        assert!(node("0/0").contains("\"tag\":\"bake-text\"") && node("0/0").contains("\"text\":\"Flex 1 item\""));
        assert!(node("1").contains("\"text\":\"\""), "{}", node("1"));
        assert!(node("1/0").contains("\"text\":\"accent\""), "{}", node("1/0"));
        assert!(!dump.contains("\"path\":\"1/1\""), "a text run has no path: {dump}");
        assert!(node("2").contains("\"text\":\"just a string\""), "{}", node("2"));
        assert!(!dump.contains("\"path\":\"2/0\""), "{dump}");
    }
}

/// An HTML element whose only children are `data-bake-text` string runs (the shape React builds
/// when spreading props, e.g. shadcn `<div {...props}>Notifications</div>` in CardTitle /
/// CardDescription) folds those runs into its own text in `layout_dump_json`. Its role must be
/// `"text"` (matching `<div>` with direct `set_text`) and its `"lines"` count must be reported,
/// so parity5 compares its glyph pixels with textAA rather than demanding bit-exact box pixels.
#[test]
fn html_element_with_only_text_run_children_dumps_as_text_role() {
    unsafe {
        let mut doc = doc_with(".title { font-size: 16px; line-height: 22px; }");
        let root = doc.root;
        let div = el(&mut doc, root, Tag::View, "title");
        let run = doc.create_node(Tag::Text);
        doc.set_attr(run, "data-bake-text", Some("1"));
        doc.set_text(run, "Notifications");
        doc.insert_node(div, run, std::ptr::null_mut());
        doc.commit(390.0, 400.0);

        let dump = doc.layout_dump_json();
        let at = dump.find("\"path\":\"0\",").expect("div at path 0");
        let node = &dump[at..at + dump[at..].find('}').unwrap()];
        assert!(node.contains("\"tag\":\"bake-container\""), "{node}");
        assert!(node.contains("\"role\":\"text\""), "expected role=text, got {node}");
        assert!(node.contains("\"text\":\"Notifications\""), "{node}");
        assert!(node.contains("\"lines\":1"), "expected lines=1, got {node}");
    }
}

/// tests/rn-parity-suite as React builds it on native: the RN styles are the elements' own `style`
/// (not classes), the strings are text runs (`data-bake-text`), and primitives.css gives a Text
/// its defaults. Chromium: the runs and the nested `<Text>` inherit `font-weight: 700`, so
/// "accent" starts at 73.1875 and is painted bold.
#[test]
fn nested_rn_text_inherits_the_outer_inline_style() {
    unsafe {
        let mut doc = doc_with(
            ":where(bake-text:not(bake-text bake-text), .bake-text) { display: block; font-size: 0.875rem; white-space: pre-wrap; }",
        );
        let root = doc.root;
        let card = el(&mut doc, root, Tag::View, "");
        let outer = el(&mut doc, card, Tag::Text, "");
        doc.set_style(outer, bake_core::style_keys::StyleKey::FontSize, 14.0, bake_core::style_keys::UNIT_POINT);
        doc.set_style(outer, bake_core::style_keys::StyleKey::FontWeight, 700.0, bake_core::style_keys::UNIT_POINT);
        let run = |doc: &mut Doc, s: &str| {
            let r = doc.create_node(Tag::Text);
            doc.set_attr(r, "data-bake-text", Some("1"));
            doc.set_text(r, s);
            doc.insert_node(outer, r, std::ptr::null_mut());
            r
        };
        let lead = run(&mut doc, "Outer bold ");
        let accent = text(&mut doc, outer, Tag::Text, "", "accent");
        doc.set_style(accent, bake_core::style_keys::StyleKey::Color, f64::from(0x2563ebffu32), bake_core::style_keys::UNIT_POINT);
        run(&mut doc, " tail");
        doc.commit(1280.0, 800.0);
        assert_eq!((*lead).computed.inherited.font_weight, 700);
        assert_eq!((*accent).computed.inherited.font_weight, 700);
        assert_rect(rect_in(accent, outer), [73.1875, 0.0, 42.984375, 20.0]);
    }
}

/// tests/e2e/parity5 app-a11y: `<input class="a11y-field">` under the app's
/// `input { border: 1px solid; padding: 4px 8px; font-size: .875em; line-height: normal }` is 30
/// tall in Chromium: its content box is one line of its font (20 at 14px), not 1.25em (18).
#[test]
fn a_text_input_is_one_line_of_its_font_tall() {
    unsafe {
        let mut doc = doc_with(
            "input { border: 1px solid #7f7f7f52; padding: 4px 8px; font-size: 14px; line-height: normal; width: 240px; }",
        );
        let root = doc.root;
        let input = doc.create_node(Tag::TextInput);
        doc.insert_node(root, input, std::ptr::null_mut());
        doc.commit(390.0, 844.0);
        let f = (*input).applied.frame.unwrap();
        assert_eq!(f.h, 1.0 + 4.0 + content_area(14.0) + 4.0 + 1.0);
    }
}

/// Bake Parity Sans as bake-text lays it out on Windows (DirectWrite, Blink's rounding): rounded
/// ascent and descent; no line gap, so `line-height: normal` is their sum (the content area).
fn parity_metrics(font_size: f32) -> (f32, f32) {
    match font_size as u32 {
        12 => (14.0, 3.0),
        13 => (15.0, 4.0),
        14 => (16.0, 4.0),
        15 => (17.0, 4.0),
        16 => (19.0, 5.0),
        20 => (23.0, 6.0),
        _ => panic!("no metrics for {font_size}px"),
    }
}

unsafe extern "C" fn font_metrics(
    _ctx: *mut c_void,
    font_size: f32,
    _weight: u16,
    out_ascent: *mut f32,
    out_descent: *mut f32,
    out_normal: *mut f32,
) -> u8 {
    let (a, d) = parity_metrics(font_size);
    *out_ascent = a;
    *out_descent = d;
    *out_normal = a + d;
    1
}

unsafe fn doc_with_metrics(css: &str) -> Box<Doc> {
    let mut doc = mock_doc();
    doc.hooks_mut().measure_text = Some(measure);
    doc.hooks_mut().font_metrics = Some(font_metrics);
    doc.load_stylesheet(&format!(
        ":where(bake-container) {{ display:block; flex-direction:row; box-sizing:content-box }}
         :where(bake-text) {{ display:inline; flex-direction:row; box-sizing:content-box }} {css}"
    ));
    doc
}

/// An element whose only child is a `data-bake-text` text run (as React creates for
/// `<CardTitle>Notifications</CardTitle>` or `<CardDescription>51 components...</CardDescription>`)
/// folds that run's text onto itself in `layout_dump_json`, so its role must be `"text"` (just like
/// a leaf element with direct `node.text`), while an empty box or a container with element children
/// stays `"box"`.
#[test]
fn text_run_leaf_element_has_text_role_in_layout_dump() {
    unsafe {
        let mut doc = doc_with(".title { font-size: 16px; line-height: 22px; }");
        let root = doc.root;
        let card = el(&mut doc, root, Tag::View, "");
        let title = el(&mut doc, card, Tag::View, "title");
        let run = doc.create_node(Tag::Text);
        doc.set_attr(run, "data-bake-text", Some("1"));
        doc.set_text(run, "Notifications");
        doc.insert_node(title, run, std::ptr::null_mut());
        let empty = el(&mut doc, card, Tag::View, "");
        let _ = empty;

        doc.commit(390.0, 844.0);
        let dump = doc.layout_dump_json();
        let at = dump.find("\"text\":\"Notifications\"").expect("title text in dump");
        let start = dump[..at].rfind('{').unwrap();
        let end = at + dump[at..].find('}').unwrap() + 1;
        let title_json = &dump[start..end];
        assert!(
            title_json.contains("\"role\":\"text\""),
            "expected text-run leaf div to have role \"text\", got: {title_json}"
        );
        // Parent card has element children, so it stays a box.
        assert!(
            dump.contains("\"path\":\"0\",\"tag\":\"bake-container\",\"role\":\"box\""),
            "expected container div to stay role \"box\", got: {dump}"
        );
        // Empty sibling div has no text, so it stays a box.
        assert!(
            dump.contains("\"path\":\"0/1\",\"tag\":\"bake-container\",\"role\":\"box\""),
            "expected empty div to stay role \"box\", got: {dump}"
        );
    }
}

/// Blink's `SnapBorderWidth` (`StyleBuilderConverter::ConvertLineWidth`): positive border widths
/// floor to whole device pixels, clamping sub-1px values up to 1 device pixel (`1 / dpr`).
/// Probed against Chromium 159 (`--force-device-scale-factor`):
/// - `0.5px` @1x -> `1px`, @2x -> `0.5px`, @2.625x -> `1/2.625` (`0.38095px`), @3x -> `1/3` (`0.33333px`).
/// - `1.5px` @1x -> `1px`, @2x -> `1.5px`, @3x -> `4/3` (`1.33333px`).
/// This ensures `StyleSheet.hairlineWidth` baked at 2x (`0.5px`) snaps to `1 / dpr` at 1x, 2x,
/// 2.625x, and 3x, eliminating snapshot-vs-hydrated flicker across every DPI.
#[test]
fn sub_device_pixel_border_snaps_to_one_device_px() {
    for (dpr, raw_bw, want_h) in [
        (1.0f32, 0.5f32, 1.0f32),
        (1.0, 1.0, 1.0),
        (1.0, 1.5, 1.0),
        (2.0, 0.5, 0.5),
        (2.0, 0.25, 0.5),
        (2.0, 1.5, 1.5),
        (2.625, 0.5, 1.0 / 2.625),
        (3.0, 0.5, 1.0 / 3.0),
        (3.0, 1.0 / 3.0, 1.0 / 3.0),
        (3.0, 1.5, 4.0 / 3.0),
        (3.0, 1.0, 1.0),
    ] {
        unsafe {
            let mut doc = doc_with("");
            doc.set_environment(false, dpr, false, "en");
            let root = doc.root;
            let line = el(&mut doc, root, Tag::View, "");
            doc.set_style(line, bake_core::style_keys::StyleKey::BorderBottomWidth, raw_bw as f64, 0);
            doc.set_style(line, bake_core::style_keys::StyleKey::BorderBottomColor, 0xFFCBD5E1u32 as f64, 0);
            doc.commit(390.0, 844.0);
            let f = (*line).applied.frame.expect("frame");
            assert!(
                (f.h - want_h).abs() <= 1.0 / 64.0 && ((*line).computed.border_width_bottom - want_h).abs() <= 1.0 / 64.0,
                "@{dpr}x raw_bw={raw_bw}: got frame.h={} computed.border_width_bottom={}, want {want_h}",
                f.h,
                (*line).computed.border_width_bottom,
            );
        }
    }
}

/// An empty `<span class="flex items-center justify-center">` (e.g. Radix DropdownMenuRadioItem's
/// unchecked ItemIndicator wrapper) has zero height on Chromium (0x0 flex container with no items),
/// NOT a 1-line text height.
#[test]
fn empty_flex_span_lays_out_as_zero_height() {
    unsafe {
        let mut doc = doc_with(
            ".row { position: relative; display: flex; align-items: center; height: 28px; width: 200px; font-size: 14px; line-height: 20px; } \
             .ind { position: absolute; right: 8px; display: flex; align-items: center; justify-content: center; }",
        );
        let root = doc.root;
        let row = el(&mut doc, root, Tag::View, "row");
        let ind = el(&mut doc, row, Tag::Text, "ind");
        doc.commit(390.0, 400.0);
        assert_rect(rect_in(ind, row), [192.0, 14.0, 0.0, 0.0]);
    }
}

/// When an element has both an explicit CSS `border` and a zero-blur spread `box-shadow` ring
/// (e.g. Tailwind `border focus-visible:ring-3 focus-visible:ring-ring/50` on `<Input>`),
/// `bake-core` preserves the outer ring in `computed.ring_width` / `computed.ring_color`
/// alongside the border instead of discarding it.
#[test]
fn explicit_border_and_spread_ring_both_preserved() {
    unsafe {
        let mut doc = doc_with(
            ".field { width: 170px; height: 32px; border: 1px solid #a1a1a1; box-shadow: 0 0 0 3px rgba(161, 161, 161, 0.5); }",
        );
        let root = doc.root;
        let field = el(&mut doc, root, Tag::TextInput, "field");
        doc.commit(390.0, 400.0);
        assert_eq!((*field).computed.border_width_top, 1.0);
        assert_eq!((*field).computed.ring_width, 3.0);
        assert!((((*field).computed.ring_color >> 24) & 0xFF) > 100);
    }
}

/// A flex/grid container with both a direct text run and element children (e.g. a Radix
/// DropdownMenuItem `<div class="flex">Profile<span>Shift+P</span></div>`) dumps its
/// anonymous text run at `{path}/#0` with `role: "text"` (without shifting element sibling
/// indices) so parity5 matches `w.ownText` against the native text run for textAA.
#[test]
fn mixed_flex_container_emits_anonymous_text_run_in_layout_dump() {
    unsafe {
        let mut doc = doc_with(
            ".item { display: flex; align-items: center; width: 216px; height: 28px; font-size: 14px; }
             .kbd { margin-left: auto; font-size: 12px; }",
        );
        let root = doc.root;
        let item = el(&mut doc, root, Tag::View, "item");
        let run = doc.create_node(Tag::Text);
        doc.set_attr(run, "data-bake-text", Some("1"));
        doc.set_text(run, "Profile");
        doc.insert_node(item, run, std::ptr::null_mut());
        let kbd = el(&mut doc, item, Tag::Text, "kbd");
        doc.set_text(kbd, "Shift+P");
        doc.commit(390.0, 400.0);

        let dump = doc.layout_dump_json();
        let node = |path: &str| -> String {
            let key = format!("\"path\":\"{path}\",");
            let at = dump.find(&key).unwrap_or_else(|| panic!("no {path} in {dump}"));
            dump[at..at + dump[at..].find('}').unwrap()].to_owned()
        };
        assert!(node("0").contains("\"role\":\"box\""), "{}", node("0"));
        assert!(node("0/0").contains("\"text\":\"Shift+P\""), "{}", node("0/0"));
        assert!(node("0/#0").contains("\"role\":\"text\""), "{}", node("0/#0"));
        assert!(node("0/#0").contains("\"text\":\"Profile\""), "{}", node("0/#0"));
    }
}

/// CSS Flexbox §4 / CSS Text §4.1.2: an anonymous text run inside a flex container collapses
/// leading/trailing collapsible whitespace (e.g. `<button>{children}{' '}<svg/></button>`), and a
/// whitespace-only text run is not rendered as a flex item (no phantom width or gap).
#[test]
fn flex_text_run_trims_trailing_space_and_skips_whitespace_only() {
    unsafe {
        let mut doc = doc_with(
            ".btn { display: inline-flex; align-items: center; gap: 4px; padding: 0 10px; font-size: 14px; } \
             .ico { width: 12px; height: 12px; }",
        );
        let root = doc.root;
        // Reference button without trailing space
        let btn_clean = el(&mut doc, root, Tag::View, "btn");
        let t_clean = el(&mut doc, btn_clean, Tag::Text, "");
        doc.set_attr(t_clean, "data-bake-text", Some("1"));
        doc.set_text(t_clean, "Getting started");
        let _i_clean = el(&mut doc, btn_clean, Tag::View, "ico");

        // Button with trailing space on text run + whitespace-only text run sibling
        let btn_ws = el(&mut doc, root, Tag::View, "btn");
        let t_ws = el(&mut doc, btn_ws, Tag::Text, "");
        doc.set_attr(t_ws, "data-bake-text", Some("1"));
        doc.set_text(t_ws, "Getting started ");
        let t_only = el(&mut doc, btn_ws, Tag::Text, "");
        doc.set_attr(t_only, "data-bake-text", Some("1"));
        doc.set_text(t_only, "   ");
        let _i_ws = el(&mut doc, btn_ws, Tag::View, "ico");

        doc.commit(390.0, 844.0);
        let f_clean = (*btn_clean).applied.frame.expect("clean frame");
        let f_ws = (*btn_ws).applied.frame.expect("ws frame");
        assert!(
            (f_ws.w - f_clean.w).abs() < 0.01,
            "trailing/whitespace-only text runs inside inline-flex must match clean width: ws={} clean={}",
            f_ws.w,
            f_clean.w
        );
    }
}

/// `layout_dump_json` line counts must apply `letter-spacing` (negative tracking fits on 1 line)
/// and report 0 visible lines for `overflow: hidden` `.sr-only` boxes shorter than half a line.
#[test]
fn layout_dump_line_count_accounts_for_letter_spacing_and_sr_only_clip() {
    unsafe {
        let mut doc = doc_with(
            ".tight { display: inline-block; font-size: 14px; line-height: 20px; letter-spacing: -0.025em; } \
             .sr { display: block; width: 1px; height: 1px; overflow: hidden; font-size: 14px; line-height: 20px; }",
        );
        let root = doc.root;
        let tight = el(&mut doc, root, Tag::View, "tight");
        doc.set_text(tight, "No Projects Yet");
        let sr = el(&mut doc, root, Tag::Text, "sr");
        doc.set_text(sr, "More pages");
        doc.commit(390.0, 844.0);
        let dump = doc.layout_dump_json();
        assert!(
            dump.contains("\"text\":\"No Projects Yet\"") && !dump.contains("\"text\":\"No Projects Yet\",\"host_id\":2,\"inWindow\":true,\"color\":\"#000000ff\",\"background\":\"#00000000\",\"fontSize\":14,\"fontWeight\":400,\"lineHeight\":\"20px\",\"lines\":2"),
            "negative letter-spacing text must not report lines:2 when laid out on 1 line: {dump}"
        );
        // Parse exact line counts from dump
        let tight_pos = dump.find("\"text\":\"No Projects Yet\"").expect("tight node");
        let tight_seg = &dump[tight_pos..dump.len().min(tight_pos + 300)];
        assert!(tight_seg.contains("\"lines\":1"), "expected tight lines:1, got: {tight_seg}");
        let sr_pos = dump.find("\"text\":\"More pages\"").expect("sr node");
        let sr_seg = &dump[sr_pos..dump.len().min(sr_pos + 300)];
        assert!(sr_seg.contains("\"lines\":0"), "expected sr-only lines:0, got: {sr_seg}");
    }
}

/// CSS Flexbox §8.3: `align-items: center` on a flex text box is unsafe alignment — when the text
/// line height exceeds the content height (e.g. shadcn `<Badge>` `h-5 py-0.5 border` with 14px
/// content box and 16px line-height), Chromium centers the text into the padding/border box
/// (`inset_top = 2px`, `inset_bottom = 2px`), not clamped to `padding + border = 3px`.
#[test]
fn flex_text_center_overflows_content_into_padding_like_chromium() {
    unsafe {
        let mut doc = doc_with(
            ".badge { display: inline-flex; box-sizing: border-box; height: 20px; border: 1px solid #000; \
             padding: 2px 8px; align-items: center; justify-content: center; font-size: 12px; line-height: 16px; }",
        );
        let root = doc.root;
        let badge = text(&mut doc, root, Tag::Text, "badge", "Default");
        doc.commit(390.0, 844.0);
        let m = (*badge).applied.text_meta.expect("text applied");
        assert!(
            (m.inset_top - 2.0).abs() <= 1.0 / 64.0 && (m.inset_bottom - 2.0).abs() <= 1.0 / 64.0,
            "expected badge text centered at inset_top=2, inset_bottom=2 (Chromium unsafe center), got top={} bottom={}",
            m.inset_top,
            m.inset_bottom
        );
    }
}

#[test]
fn flex_last_baseline_aligns_a_single_line_with_the_last_wrapped_line() {
    unsafe {
        let mut doc = doc_with_metrics(
            "body { margin: 0 }
             .row { display: flex; font-size: 16px; line-height: 24px; align-items: baseline }
             .last { align-items: last baseline }
             .each > bake-text { align-self: last baseline }
             .wrap { width: 52px }",
        );
        let root = doc.root;
        let row = el(&mut doc, root, Tag::View, "row");
        let wrap = text(&mut doc, row, Tag::Text, "wrap", "aaaa aaaa");
        let label = text(&mut doc, row, Tag::Text, "label", "bb");
        for (class, offset) in [("row", 0.0), ("row last", 24.0), ("row each", 24.0), ("row", 0.0)] {
            doc.set_class_list(row, class);
            doc.commit(390.0, 844.0);
            let lines = (*wrap).applied.frame.unwrap();
            let single = (*label).applied.frame.unwrap();
            assert_eq!(lines.h, 48.0);
            assert_eq!(single.y - lines.y, offset, "{class}");
        }
    }
}

#[test]
fn flex_text_advances_round_each_run_before_placing_the_next_item() {
    unsafe {
        let mut doc = doc_with(
            "body { margin: 0 }
             .row { display: flex; gap: 8px }
             .chip { padding: 0 7px; font-size: 12px; font-weight: 600 }
             .amount { font-size: 32px }
             .unit { font-size: 14px }",
        );
        let root = doc.root;
        let row = el(&mut doc, root, Tag::View, "row");
        text(&mut doc, row, Tag::Text, "chip", "Total");
        text(&mut doc, row, Tag::Text, "amount", "$128");
        let unit = text(&mut doc, row, Tag::Text, "unit", "per month");
        let badge = el(&mut doc, row, Tag::View, "");
        for (scale, width, x) in [(1.0, 68.78125, 205.5), (2.0, 68.7734375, 205.4921875)] {
            doc.set_environment(false, scale, false, "en");
            doc.commit(390.0, 844.0);
            assert_eq!(rect_in(badge, row)[0], x, "badge at {scale}x");
            assert_eq!(rect_in(unit, row)[2], width);
        }
    }
}

/// A stretched flex-column text block with horizontal padding (e.g. `inbox` `.msg-preview`
/// `padding-left: 16px` inside a `display: flex; flex-direction: column` item) wraps against its
/// content box (`width - padding_left`), not its outer border box.
#[test]
fn padded_text_block_in_flex_column_wraps_at_content_width() {
    unsafe {
        let mut doc = doc_with_metrics(
            "body { margin: 0 }
             .col { display: flex; flex-direction: column; width: 100px }
             .p { padding-left: 20px; font-size: 14px; line-height: 20px }",
        );
        let root = doc.root;
        let col = el(&mut doc, root, Tag::View, "col");
        // In FixedBackend metrics (14px -> ~7px/char): 13 chars (~91px) fits in 100px (1 line)
        // but overflows the 80px content box (2 lines = 40px).
        let p = text(&mut doc, col, Tag::Text, "p", "alpha beta gm");
        doc.commit(390.0, 844.0);
        let r = rect_in(p, col);
        assert_eq!(r[2], 100.0, "border-box width stays stretched to 100px");
        assert_eq!(r[3], 40.0, "must wrap to 2 lines (40px) inside 80px content width, got {r:?}");
    }
}

#[test]
fn clipping_div_propagates_text_overflow_ellipsis_and_clamps_nowrap_text_run() {
    unsafe {
        let mut doc = doc_with_metrics(
            "body { margin: 0 }
             .title { width: 100px; font-size: 15px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }",
        );
        let root = doc.root;
        let div = el(&mut doc, root, Tag::View, "title");
        let run = text(&mut doc, div, Tag::Text, "", "A product name that is far too long for its card");
        doc.set_attr(run, "data-bake-text", Some("1"));

        doc.commit(390.0, 844.0);
        assert_eq!((*run).computed.text_overflow, 1, "text run must receive parent text-overflow: ellipsis");
        let r = (*run).applied.frame.expect("run frame");
        assert!(
            (r.w - 100.0).abs() <= 0.5,
            "nowrap ellipsis text run must be clamped to clipping parent width (100px), got {:?}",
            r
        );
    }
}

#[test]
fn explicit_width_and_block_or_flex_and_blockified_children_preserve_sizing() {
    unsafe {
        let mut doc = doc_with_metrics(
            "body { margin: 0 }
             .box { width: 300px }
             .ifx-w { display: inline-flex; width: 120px }
             .iblk-w { display: inline-block; width: 140px }
             .blk { display: block }
             .flx { display: flex }
             .col { display: flex; flex-direction: column; width: 300px }
             .grd { display: grid; grid-template-columns: 1fr; width: 300px }
             .ifx { display: inline-flex }",
        );
        let root = doc.root;

        // Explicit widths on inline-flex / inline-block inside block container
        let b1 = el(&mut doc, root, Tag::View, "box");
        let ifx_w = el(&mut doc, b1, Tag::Text, "ifx-w");
        let i1 = el(&mut doc, ifx_w, Tag::Image, "");
        doc.set_attr(i1, "width", Some("20"));
        doc.set_attr(i1, "height", Some("20"));

        let b2 = el(&mut doc, root, Tag::View, "box");
        let iblk_w = el(&mut doc, b2, Tag::View, "iblk-w");
        let i2 = el(&mut doc, iblk_w, Tag::Image, "");
        doc.set_attr(i2, "width", Some("20"));
        doc.set_attr(i2, "height", Some("20"));

        // Plain block & flex still stretch to 300px
        let b3 = el(&mut doc, root, Tag::View, "box");
        let blk = el(&mut doc, b3, Tag::View, "blk");
        let i3 = el(&mut doc, blk, Tag::Image, "");
        doc.set_attr(i3, "width", Some("20"));
        doc.set_attr(i3, "height", Some("20"));
        let flx = el(&mut doc, b3, Tag::View, "flx");
        let i4 = el(&mut doc, flx, Tag::Image, "");
        doc.set_attr(i4, "width", Some("20"));
        doc.set_attr(i4, "height", Some("20"));

        // Blockification: inline-flex inside flex-column or grid still stretches to 300px
        let col = el(&mut doc, root, Tag::View, "col");
        let col_ifx = el(&mut doc, col, Tag::Text, "ifx");
        let i5 = el(&mut doc, col_ifx, Tag::Image, "");
        doc.set_attr(i5, "width", Some("20"));
        doc.set_attr(i5, "height", Some("20"));

        let grd = el(&mut doc, root, Tag::View, "grd");
        let grd_ifx = el(&mut doc, grd, Tag::Text, "ifx");
        let i6 = el(&mut doc, grd_ifx, Tag::Image, "");
        doc.set_attr(i6, "width", Some("20"));
        doc.set_attr(i6, "height", Some("20"));

        doc.commit(390.0, 844.0);

        assert!((rect_in(ifx_w, b1)[2] - 120.0).abs() < 0.5, "explicit width inline-flex: {:?}", rect_in(ifx_w, b1));
        assert!((rect_in(iblk_w, b2)[2] - 140.0).abs() < 0.5, "explicit width inline-block: {:?}", rect_in(iblk_w, b2));
        assert!((rect_in(blk, b3)[2] - 300.0).abs() < 0.5, "block must fill parent: {:?}", rect_in(blk, b3));
        assert!((rect_in(flx, b3)[2] - 300.0).abs() < 0.5, "flex must fill parent: {:?}", rect_in(flx, b3));
        assert!((rect_in(col_ifx, col)[2] - 300.0).abs() < 0.5, "blockified inline-flex in flex column must stretch: {:?}", rect_in(col_ifx, col));
        assert!((rect_in(grd_ifx, grd)[2] - 300.0).abs() < 0.5, "blockified inline-flex in grid must stretch: {:?}", rect_in(grd_ifx, grd));
    }
}

#[test]
fn text_line_through_applies_to_leaves_and_nested_runs() {
    unsafe {
        let mut doc = doc_with(
            ".strike { text-decoration: line-through }",
        );
        let root = doc.root;
        let p = el(&mut doc, root, Tag::Text, "");
        let s_node = text(&mut doc, p, Tag::Text, "", "$10");
        doc.set_attr(s_node, "style", Some("text-decoration:line-through"));
        let strike_node = text(&mut doc, p, Tag::Text, "strike", "$20");
        let del_node = text(&mut doc, p, Tag::Text, "", "$30");
        doc.set_style(del_node, bake_core::style_keys::StyleKey::TextDecoration, 2.0, 0);

        // Both the anonymous run and nested Text inherit the decoration.
        let mixed_p = el(&mut doc, root, Tag::Text, "");
        let mixed_s = el(&mut doc, mixed_p, Tag::Text, "strike");
        let mixed_run = text(&mut doc, mixed_s, Tag::Text, "", "old ");
        doc.set_attr(mixed_run, "data-bake-text", Some("1"));
        let mixed_b = text(&mut doc, mixed_s, Tag::Text, "", "price");

        doc.commit(390.0, 844.0);

        for node in [s_node, strike_node, del_node] {
            assert_eq!((*node).computed.text_decoration & 2, 2);
            assert_eq!((*node).computed.display, bake_core::tags::DISPLAY_INLINE);
            assert_eq!(bake_core::a11y::AxRole::from_node(&*node), bake_core::a11y::AxRole::Text);
        }

        assert_eq!((*mixed_s).computed.text_decoration & 2, 2);
        assert_eq!(
            (*mixed_run).computed.text_decoration & 2,
            2,
            "anonymous text run inside <s> must inherit line-through"
        );
        assert_eq!(
            (*mixed_b).computed.text_decoration & 2,
            2,
            "nested <b> inside <s> must inherit line-through"
        );
        assert_eq!(
            bake_core::a11y::AxRole::from_node(&*mixed_s),
            bake_core::a11y::AxRole::Generic,
            "container <s> with children must have Generic accessibility role"
        );

    }
}

#[test]
fn inline_text_decoration_overrides_and_propagates_across_css_and_zero_css_descendants() {
    use bake_core::style_keys::{StyleKey, UNIT_POINT};
    use bake_core::tags::DISPLAY_INLINE_BLOCK;

    unsafe {
        // 1. CSS-enabled doc: `<s style="text-decoration: none">plain</s>` clears stylesheet line-through.
        let mut doc = doc_with(".strike { text-decoration:line-through; }");
        let root = doc.root;
        let p = el(&mut doc, root, Tag::Text, "");

        let css_clear = text(&mut doc, p, Tag::Text, "strike", "plain");
        doc.set_attr(css_clear, "style", Some("text-decoration: none"));

        // 2. CSS-enabled doc: numeric `StyleKey::TextDecoration = 0` on `<s>` clears both
        //    anonymous `#text` run and nested `<span>` descendant.
        let num_clear_s = el(&mut doc, p, Tag::Text, "strike");
        doc.set_style(num_clear_s, StyleKey::TextDecoration, 0.0, UNIT_POINT);
        let num_clear_run = text(&mut doc, num_clear_s, Tag::Text, "", "outer ");
        doc.set_attr(num_clear_run, "data-bake-text", Some("1"));
        let num_clear_span = text(&mut doc, num_clear_s, Tag::Text, "", "inner");

        // 3. CSS-enabled doc: numeric `StyleKey::TextDecoration = 2` on `<span>` propagates
        //    to both anonymous `#text` run and nested `<b>` descendant.
        let num_strike_span = el(&mut doc, p, Tag::Text, "");
        doc.set_style(num_strike_span, StyleKey::TextDecoration, 2.0, UNIT_POINT);
        let num_strike_run = text(&mut doc, num_strike_span, Tag::Text, "", "outer ");
        doc.set_attr(num_strike_run, "data-bake-text", Some("1"));
        let num_strike_b = text(&mut doc, num_strike_span, Tag::Text, "", "inner");

        doc.commit(390.0, 844.0);

        assert_eq!((*css_clear).computed.text_decoration, 0);
        assert_eq!((*num_clear_s).computed.text_decoration, 0);
        assert_eq!(
            (*num_clear_run).computed.text_decoration,
            0,
            "anonymous text run under <s style={{textDecoration: 'none'}}> must clear line-through"
        );
        assert_eq!(
            (*num_clear_span).computed.text_decoration,
            0,
            "nested <span> under <s style={{textDecoration: 'none'}}> must not inherit stylesheet line-through"
        );
        assert_eq!((*num_strike_span).computed.text_decoration & 2, 2);
        assert_eq!(
            (*num_strike_run).computed.text_decoration & 2,
            2,
            "anonymous text run under <span style={{textDecoration: 'line-through'}}> must inherit line-through"
        );
        assert_eq!(
            (*num_strike_b).computed.text_decoration & 2,
            2,
            "nested <b> under <span style={{textDecoration: 'line-through'}}> must inherit line-through"
        );

        // 4. Zero-CSS fast path (`!use_css`):
        //    - `<s>outer <span>inner</span></s>` propagates `2` to both run and `<span>`
        //    - `<s style={{ textDecoration: 'none' }}>outer <span>inner</span></s>` stays `0`
        //    - `<s><span style={{ display: 'inline-block' }}>atomic</span></s>` does not propagate
        let mut plain = mock_doc();
        let plain_root = plain.root;

        let s_plain = el(&mut plain, plain_root, Tag::Text, "");
        plain.set_style(s_plain, StyleKey::TextDecoration, 2.0, UNIT_POINT);
        let run_plain = text(&mut plain, s_plain, Tag::Text, "", "outer ");
        plain.set_attr(run_plain, "data-bake-text", Some("1"));
        let span_plain = text(&mut plain, s_plain, Tag::Text, "", "inner");

        let s_cleared = el(&mut plain, plain_root, Tag::Text, "");
        plain.set_style(s_cleared, StyleKey::TextDecoration, 0.0, UNIT_POINT);
        let run_cleared = text(&mut plain, s_cleared, Tag::Text, "", "outer ");
        plain.set_attr(run_cleared, "data-bake-text", Some("1"));
        let span_cleared = text(&mut plain, s_cleared, Tag::Text, "", "inner");

        let s_atomic = el(&mut plain, plain_root, Tag::Text, "");
        plain.set_style(s_atomic, StyleKey::TextDecoration, 2.0, UNIT_POINT);
        let span_atomic = text(&mut plain, s_atomic, Tag::Text, "", "atomic");
        plain.set_style(
            span_atomic,
            StyleKey::Display,
            f64::from(DISPLAY_INLINE_BLOCK),
            UNIT_POINT,
        );

        plain.commit(390.0, 844.0);

        assert_eq!((*s_plain).computed.text_decoration & 2, 2);
        assert_eq!((*run_plain).computed.text_decoration & 2, 2);
        assert_eq!(
            (*span_plain).computed.text_decoration & 2,
            2,
            "zero-CSS <s> must propagate line-through to nested <span>"
        );
        assert_eq!((*s_cleared).computed.text_decoration, 0);
        assert_eq!((*run_cleared).computed.text_decoration, 0);
        assert_eq!(
            (*span_cleared).computed.text_decoration,
            0,
            "zero-CSS <s style={{textDecoration: 'none'}}> must keep nested <span> at 0"
        );
        assert_eq!(
            (*span_atomic).computed.text_decoration,
            0,
            "zero-CSS atomic inline-block child must not inherit line-through from <s>"
        );
    }
}

/// Line font queries
/// must consult `Doc::styled_font_metrics` with the node's inherited CSS `font-family` list before
/// falling back to unstyled `DocHooks::font_metrics`.
#[test]
fn styled_font_metrics_drive_line_font_and_baseline() {
    use bake_core::doc::HostFontMetrics;

    unsafe extern "C" fn segoe_fallback_metrics(
        _ctx: *mut std::ffi::c_void,
        font_size: f32,
        _weight: u16,
        asc: *mut f32,
        desc: *mut f32,
        normal: *mut f32,
    ) -> u8 {
        if (font_size - 14.0).abs() < 0.5 {
            // Windows Segoe UI 14px: ascent=15, descent=4 -> in line-height 20px, baseline=15, below=5.
            *asc = 15.0;
            *desc = 4.0;
            *normal = 19.0;
        } else {
            *asc = (font_size * 0.9).round();
            *desc = (font_size * 0.25).round();
            *normal = *asc + *desc;
        }
        1
    }

    unsafe fn times_styled_metrics(
        _ctx: *mut std::ffi::c_void,
        families: &[String],
        font_size: f32,
        _weight: u16,
        _italic: bool,
    ) -> Option<HostFontMetrics> {
        if families.iter().any(|f| f.eq_ignore_ascii_case("Times")) {
            if (font_size - 14.0).abs() < 0.5 {
                // Windows Times New Roman 14px: ascent=12, descent=3 -> in line-height 20px, baseline=14, below=6.
                return Some(HostFontMetrics {
                    ascent: 12.0,
                    descent: 3.0,
                    normal_line_height: 15.0,
                });
            }
            if (font_size - 16.0).abs() < 0.5 {
                return Some(HostFontMetrics {
                    ascent: 14.0,
                    descent: 4.0,
                    normal_line_height: 18.0,
                });
            }
        }
        None
    }

    unsafe {
        let mut doc = mock_doc();
        doc.hooks_mut().measure_text = Some(measure);
        doc.hooks_mut().font_metrics = Some(segoe_fallback_metrics);
        doc.styled_font_metrics = Some(times_styled_metrics);
        doc.set_stylesheet(
            "test",
            "body, p { margin: 0 }
             .line { font-size: 14px; line-height: 20px }
             .fallback { font-family: UnknownFallback; font-size: 14px; line-height: 20px }",
        );

        let root = doc.root;
        let p_times = el(&mut doc, root, Tag::Text, "line");
        let p_fallback = el(&mut doc, root, Tag::Text, "fallback");
        doc.commit(390.0, 844.0);

        let (tm, tl) = doc.line_font(p_times).expect("times line_font");
        assert_eq!((tm.ascent, tm.descent, tl), (12.0, 3.0, 20.0));
        assert_eq!(tm.baseline_in(tl, 1.0), 14.0);

        let (fm, fl) = doc.line_font(p_fallback).expect("fallback line_font");
        assert_eq!((fm.ascent, fm.descent, fl), (15.0, 4.0, 20.0));
        assert_eq!(fm.baseline_in(fl, 1.0), 15.0);
    }
}