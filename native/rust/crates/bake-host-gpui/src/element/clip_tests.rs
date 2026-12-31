//! A clip and a box on the same edges end on the same device pixel, the one of Chromium.

use std::collections::HashMap;

use bake_core::doc::Doc;
use bake_core::style::Frame;
use bake_core::tags::Tag;
use gpui::{Bounds, Pixels, Point, point, px, size};

use super::super::geometry::snapped_box;
use super::clip_mask;
use crate::backdrop::BackdropCanvas;
use crate::native_host::GpuiNativeHost;
use crate::scene::{PaintRecord, build_scene_frame};

/// Device pixels `[left, top, right, bottom]`, the last two not included.
type Shown = [i32; 4];

/// The device pixels the GPU shows of a rectangle: those with their center inside. A center on an edge is
/// left to the rounding of the vertex positions, so an edge there is no promise and counts as cut.
fn shown(bounds: Bounds<Pixels>, scale: f32) -> Shown {
    const NOISE: f32 = 1.0 / 64.0;
    let edge = |v: Pixels| f32::from(v) * scale - 0.5;
    let end = bounds.bottom_right();
    let first = |v| (edge(v) + NOISE).ceil() as i32;
    let last = |v| (edge(v) - NOISE).ceil() as i32;
    [first(bounds.origin.x), first(bounds.origin.y), last(end.x), last(end.y)]
}

fn intersect(a: Shown, b: Shown) -> Shown {
    [a[0].max(b[0]), a[1].max(b[1]), a[2].min(b[2]), a[3].min(b[3])]
}

struct Case {
    title: String,
    scale: f32,
    name: String,
    part: f32,
    clip: Shown,
    child: Shown,
}

/// The lines of `tests/e2e/parity5/clip-edge-probe.ts`: `scale name part: clip x..x y..y child x..x y..y`.
fn cases() -> Vec<Case> {
    let shown = |x: &str, y: &str| {
        let [[left, right], [top, bottom]] = [x, y].map(|span| {
            let (from, to) = span.split_once("..").unwrap();
            [from, to].map(|v| v.parse::<i32>().unwrap())
        });
        [left, top, right, bottom]
    };
    include_str!("clip_edge_chromium.txt")
        .lines()
        .map(|line| {
            let words: Vec<_> = line.split_whitespace().collect();
            let [scale, name, part, "clip", x, y, "child", child_x, child_y] = words[..] else {
                panic!("{line}")
            };
            Case {
                title: line.into(),
                scale: scale.parse().unwrap(),
                name: name.into(),
                part: part.trim_end_matches(':').parse().unwrap(),
                clip: shown(x, y),
                child: shown(child_x, child_y),
            }
        })
        .collect()
}

const LARGE: u32 = 0xFF00_FF00;
const SAME: u32 = 0xFFFF_0000;

/// The records of the two children in the clip of the probe's page: one larger than the clip, one of its size.
fn records(case: &Case) -> [PaintRecord; 2] {
    let css = |device: f32| device / case.scale;
    let more = match case.name.as_str() {
        "border" => "border: 1px solid #0000ff; box-sizing: content-box;".into(),
        "round" => format!("border-radius: {}px;", css(4.0)),
        _ => String::new(),
    };
    let sheet = format!(
        ".clip {{ position: absolute; overflow: hidden; left: {at}px; top: {at}px; width: {size}px; height: {size}px; {more} }}
         .outer {{ position: absolute; overflow: hidden; left: 0; top: 0; width: {outer}px; height: {outer}px; }}
         .scroller {{ position: absolute; left: 0; top: 0; right: 0; bottom: 0; }}
         .long {{ position: relative; width: 200px; height: 200px; }}
         .large {{ position: absolute; left: -9px; top: -9px; right: -9px; bottom: -9px; background-color: #00ff00; }}
         .same {{ position: absolute; left: 0; top: 0; right: 0; bottom: 0; background-color: #ff0000; border: 1px solid #ff0000; }}",
        at = css(12.0 + case.part),
        size = css(20.0 + case.part),
        outer = css(28.5),
    );
    let mut doc = Doc::new_with_host(GpuiNativeHost::new(), GpuiNativeHost::ROOT_ID);
    unsafe {
        doc.set_environment(false, case.scale, false, "en");
        doc.load_stylesheet(&sheet);
        let page = doc.root;
        let mut add = |parent, tag, class: &str| {
            let node = doc.create_node(tag);
            doc.set_class_list(node, class);
            doc.insert_node(parent, node, std::ptr::null_mut());
            node
        };
        let mut scroller = None;
        let parent = match case.name.as_str() {
            "nested" => add(page, Tag::View, "outer"),
            "scrolled" => {
                let node = add(page, Tag::ScrollView, "scroller");
                scroller = Some(node);
                add(node, Tag::View, "long")
            }
            _ => page,
        };
        let clip = add(parent, Tag::View, "clip");
        add(clip, Tag::View, "large");
        add(clip, Tag::View, "same");
        doc.commit(80.0, 80.0);
        if let Some(node) = scroller {
            doc.set_scroll_offset(node, css(3.0), css(3.0));
        }
        let records = build_scene_frame(&doc, &HashMap::new()).records;
        [LARGE, SAME].map(|color| records.iter().find(|r| r.bg_argb == color).expect(&case.title).clone())
    }
}

fn at(origin: Point<Pixels>, frame: Frame) -> Bounds<Pixels> {
    Bounds {
        origin: origin + point(px(frame.x), px(frame.y)),
        size: size(px(frame.w), px(frame.h)),
    }
}

/// What the window shows of the two children of a case, with the root at `origin`.
fn drawn(case: &Case, origin: Point<Pixels>) -> [Shown; 2] {
    records(case).map(|record| {
        let mask = clip_mask(record.clip_rect.expect(&case.title), origin, case.scale);
        intersect(
            shown(snapped_box(at(origin, record.world_aabb()), case.scale), case.scale),
            shown(mask.bounds, case.scale),
        )
    })
}

fn all_pass(failed: Vec<String>, count: usize) {
    assert!(failed.is_empty(), "{} of {count}:\n{}", failed.len(), failed.join("\n"));
}

#[test]
fn a_clip_shows_the_device_pixels_of_chromium() {
    let cases = cases();
    assert_eq!(cases.len(), 120);
    let failed = cases.iter().filter_map(|case| {
        let got = drawn(case, Point::default());
        (got != [case.clip, case.child]).then(|| format!("{}, here {got:?}", case.title))
    });
    all_pass(failed.collect(), cases.len());
}

/// An embedded root may start on a part of a device pixel. A box that fills its clip still loses no edge.
#[test]
fn a_box_that_fills_its_clip_keeps_its_edges_in_a_moved_root() {
    let cases: Vec<_> = cases().into_iter().filter(|case| case.name != "nested").collect();
    let failed = cases.iter().flat_map(|case| {
        [0.25, 0.5, 0.75].into_iter().filter_map(move |part| {
            let origin = point(px((7.0 + part) / case.scale), px((40.0 + part) / case.scale));
            let [_, same] = records(case);
            let whole = shown(snapped_box(at(origin, same.world_aabb()), case.scale), case.scale);
            let got = drawn(case, origin);
            (got != [whole; 2]).then(|| format!("{} moved by {part}, box {whole:?}, here {got:?}", case.title))
        })
    });
    all_pass(failed.collect(), cases.len() * 3);
}

/// The copy of the page behind a `backdrop-filter` cuts where the page does.
#[test]
fn a_clip_behind_a_blur_cuts_on_the_same_pixels() {
    let cases = cases();
    let failed = cases.iter().filter_map(|case| {
        let canvas = BackdropCanvas::new(0, 0, 60, 60, 0);
        let [large, _] = records(case);
        let got = canvas.intersect_scissor(large.clip_rect, case.scale);
        (got != Some(case.clip)).then(|| format!("{}, here {got:?}", case.title))
    });
    all_pass(failed.collect(), cases.len());
}
