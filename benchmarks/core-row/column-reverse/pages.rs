//! Scroll boxes, none with `column-reverse`. See rules.md.
use crate::{
    Page,
    support::{MockDoc, mock_doc},
};
use bake_core::{
    node::Node,
    style_keys::{StyleKey, UNIT_POINT},
    tags::Tag,
};
use std::{hint::black_box, ptr::null_mut, time::Instant};

const ROWS: usize = 1000;
const BOXES: usize = 300;
/// Of the page `scrolls`: so many boxes, and so many reports for each in one change.
const SCROLLED: usize = 100;
const REPORTS: usize = 100;

pub const PAGES: &[Page] = &[
    Page { name: "frames-1000", items: ROWS, times: || unsafe { rows("", 4, 120).ms } },
    Page { name: "rtl-1000", items: ROWS, times: || unsafe { rows("rtl", 4, 120).ms } },
    Page { name: "boxes-300", items: BOXES, times: || unsafe { boxes(4, 120).ms } },
    Page { name: "scrolls", items: SCROLLED * REPORTS, times: || unsafe { scrolls(4, 120).ms } },
];

/// The programs that count have the counter of row.mjs here: placed boxes, new limits of a scroll box, reads of an offset.
const REACHED: fn() -> [u64; 3] = || [0; 3];
/// The same for the allocator: bytes and calls.
const ALLOCATED: fn() -> [u64; 2] = || [0; 2];

/// The changes after the warm-up: the ms of each, and what each reached, allocated and told the host.
struct Changes {
    ms: Vec<f64>,
    counted: Vec<[u64; 6]>,
}

const SHEET: &str = ".list { height: 400px; overflow: scroll; flex-shrink: 0 } .wide { width: 400px } .narrow { width: 200px }
.rtl { direction: rtl } .row { height: 20px; flex-shrink: 0 } .long { width: 600px; height: 20px; flex-shrink: 0 }
.box { height: 100px; overflow: scroll; flex-shrink: 0 } .content { height: 300px; flex-shrink: 0 }";

unsafe fn add(doc: &mut MockDoc, parent: *mut Node, tag: Tag, class: &str) -> *mut Node {
    let node = doc.create_node(tag);
    doc.set_class_list(node, class);
    doc.insert_node(parent, node, null_mut());
    node
}

unsafe fn page() -> Box<MockDoc> {
    let mut doc = mock_doc();
    doc.load_stylesheet(SHEET);
    doc
}

/// The ms of `change`. What the host noted is dropped before.
unsafe fn timed(doc: &mut MockDoc, change: impl FnOnce(&mut MockDoc)) -> (f64, [u64; 6]) {
    doc.host.calls.clear();
    doc.host.scroll_ranges.clear();
    doc.host.page_heights.clear();
    let (reached, allocated) = (REACHED(), ALLOCATED());
    let start = Instant::now();
    change(doc);
    let ms = start.elapsed().as_secs_f64() * 1e3;
    let (bytes, calls) = (ALLOCATED()[0] - allocated[0], ALLOCATED()[1] - allocated[1]);
    let [placed, limits, reads] = [0, 1, 2].map(|at| REACHED()[at] - reached[at]);
    let host = doc.host.calls.len() + doc.host.scroll_ranges.len() + doc.host.page_heights.len();
    (ms, [placed, limits, reads, bytes, calls, host as u64])
}

/// The rows of one scroll box get another width from it. With `rtl` one more row is 600px wide, so the content starts at its right end and
/// each row is moved right by what lies left of the box.
unsafe fn rows(direction: &str, warm: usize, times: usize) -> Changes {
    let mut doc = page();
    let root = doc.root;
    let list = add(&mut doc, root, Tag::ScrollView, &format!("list wide {direction}"));
    if direction == "rtl" {
        add(&mut doc, list, Tag::View, "long");
    }
    let rows: Vec<*mut Node> = (0..ROWS).map(|_| add(&mut doc, list, Tag::View, "row")).collect();
    doc.commit(400., 60_000.);
    let (ms, counted) = (0..warm + times)
        .map(|n| {
            let (width, w) = if n % 2 == 0 { ("narrow", 200.) } else { ("wide", 400.) };
            let class = format!("list {width} {direction}");
            let found = timed(&mut doc, |doc| {
                doc.set_class_list(list, &class);
                doc.commit(400., 60_000.);
            });
            let x = if direction == "rtl" { 600. - w } else { 0. };
            for (i, &row) in rows.iter().enumerate() {
                let frame = (*row).applied.frame.unwrap();
                assert_eq!((frame.x, frame.w), (x, w), "WRONG FRAMES: change {n}, row {i}");
            }
            found
        })
        .skip(warm)
        .unzip();
    Changes { ms, counted }
}

/// The content of each scroll box gets longer or shorter. The user is 50px down, and stays there.
unsafe fn boxes(warm: usize, times: usize) -> Changes {
    let mut doc = page();
    let root = doc.root;
    let boxes: Vec<[*mut Node; 2]> = (0..BOXES)
        .map(|_| {
            let scroll = add(&mut doc, root, Tag::ScrollView, "box");
            [scroll, add(&mut doc, scroll, Tag::View, "content")]
        })
        .collect();
    doc.commit(400., 60_000.);
    for &[scroll, _] in &boxes {
        doc.set_scroll_offset(scroll, 0., 50.);
    }
    let (ms, counted) = (0..warm + times)
        .map(|n| {
            let height = if n % 2 == 0 { 200. } else { 300. };
            let found = timed(&mut doc, |doc| {
                for &[_, content] in &boxes {
                    doc.set_style(content, StyleKey::Height, height, UNIT_POINT);
                }
                doc.commit(400., 60_000.);
            });
            for (i, &[scroll, _]) in boxes.iter().enumerate() {
                let got = (doc.node_scroll_metrics(scroll).1, doc.scroll_offset(scroll));
                assert_eq!(got, ((0., height as f32 - 100.), (0., 50.)), "WRONG RANGE: change {n}, box {i}");
            }
            found
        })
        .skip(warm)
        .unzip();
    Changes { ms, counted }
}

/// The host reports an offset and the app reads it. No commit, as while a finger scrolls. The boxes are eight views deep.
unsafe fn scrolls(warm: usize, times: usize) -> Changes {
    let mut doc = page();
    let mut parent = doc.root;
    for _ in 0..8 {
        parent = add(&mut doc, parent, Tag::View, "");
    }
    let boxes: Vec<*mut Node> = (0..SCROLLED)
        .map(|_| {
            let scroll = add(&mut doc, parent, Tag::ScrollView, "box");
            add(&mut doc, scroll, Tag::View, "content");
            scroll
        })
        .collect();
    doc.commit(400., 60_000.);
    let (ms, counted) = (0..warm + times)
        .map(|n| {
            let mut read = (0f64, 0f64);
            let found = timed(&mut doc, |doc| {
                for report in 0..REPORTS {
                    for &scroll in &boxes {
                        doc.set_scroll_offset(scroll, 0., black_box(report as f32));
                        let (left, top) = doc.scroll_offset(scroll);
                        read = (read.0 + left as f64, read.1 + top as f64);
                    }
                }
            });
            let sum = SCROLLED * REPORTS * (REPORTS - 1) / 2;
            assert_eq!(read, (0., sum as f64), "WRONG OFFSETS: change {n}");
            found
        })
        .skip(warm)
        .unzip();
    Changes { ms, counted }
}

/// How often one change reaches the measured code, what it allocates and what it tells the host. The first has the name of the page.
pub unsafe fn count() {
    let say = |page: &str, Changes { counted, .. }: Changes, main: usize, least: usize| {
        assert!(counted.iter().all(|one| one[main] >= least as u64), "NOT REACHED: {page} {counted:?}");
        for (at, name) in ["placed", "limits", "reads", "bytes", "allocations", "host-calls"].into_iter().enumerate() {
            let all = || counted.iter().map(|one| one[at]);
            let page = if at == main { page.to_string() } else { format!("{page}/{name}") };
            println!("COUNT {page} {} {}", all().max().unwrap(), all().min().unwrap());
        }
    };
    say("frames-1000", rows("", 4, 6), 0, ROWS);
    say("rtl-1000", rows("rtl", 4, 6), 0, ROWS);
    say("boxes-300", boxes(4, 6), 1, BOXES);
    say("scrolls", scrolls(4, 6), 2, SCROLLED * REPORTS);
}

/// Nothing to say about `main` alone.
pub unsafe fn once() {}
