//! Chromium draws an inline box between whole device pixels: each edge is rounded on its own, from its exact
//! place in the page. A host that draws in the snapped frame of the paragraph has to get the box, and the text
//! in it, from the snapped corner of that frame.
#![allow(unsafe_op_in_unsafe_fn)]

#[path = "support/mono.rs"]
mod mono;
mod support;

use bake_core::{
    node::Node,
    paint_effects::display::{BoxPaint, PaintList},
    tags::Tag,
};
use bake_host::{HostCall, MockViewId};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const SCALES: [f32; 6] = [1., 1.25, 1.5, 2., 2.625, 3.];
/// Android's parity device.
const ANDROID: f32 = 2.625;

/// `[left, top, right, bottom]`
type Edges = [f64; 4];

/// The backgrounds of inline boxes in Chromium 159.0.8154.6, started with `--force-device-scale-factor`: the scale,
/// the edges from `getBoundingClientRect` in CSS px, and the edges of the drawn pixels.
const CHROMIUM: [(f64, Edges, Edges); 24] = [
    (1., [32.546875, 23.1875, 80.59375, 40.1875], [33., 23., 81., 40.]),
    (1., [55.9375, 63.4375, 103.984375, 80.4375], [56., 63., 104., 80.]),
    (1., [29.34375, 104.59375, 77.390625, 121.59375], [29., 105., 77., 122.]),
    (1., [74.140625, 147.796875, 122.1875, 164.796875], [74., 148., 122., 165.]),
    (1.25, [32.549999, 23.4, 80.599998, 41.], [41., 29., 101., 51.]),
    (1.25, [55.950001, 63.650002, 104., 81.250002], [70., 80., 130., 102.]),
    (1.25, [29.35, 104.800003, 77.4, 122.400003], [37., 131., 97., 153.]),
    (1.25, [74.150002, 148., 122.200001, 165.6], [93., 185., 153., 207.]),
    (1.5, [32.541668, 22.864584, 80.583336, 40.864584], [49., 34., 121., 61.]),
    (1.5, [55.947918, 63.114586, 103.989586, 81.114586], [84., 95., 156., 122.]),
    (1.5, [29.34375, 104.260422, 77.385418, 122.260422], [44., 156., 116., 183.]),
    (1.5, [74.145836, 147.458344, 122.187504, 165.458344], [111., 221., 183., 248.]),
    (2., [32.539063, 23.195313, 80.578125, 41.195313], [65., 46., 161., 82.]),
    (2., [55.9375, 63.445313, 103.976563, 81.445313], [112., 127., 208., 163.]),
    (2., [29.335938, 104.59375, 77.375, 122.59375], [59., 209., 155., 245.]),
    (2., [74.140625, 147.796875, 122.179688, 165.796875], [148., 296., 244., 332.]),
    (2.625, [32.541668, 23.244047, 80.583336, 41.148809], [85., 61., 212., 108.]),
    (2.625, [55.940475, 63.494049, 103.982143, 81.398811], [147., 167., 273., 214.]),
    (2.625, [29.339287, 104.64286, 77.380955, 122.547623], [77., 275., 203., 322.]),
    (2.625, [74.14286, 147.845245, 122.184528, 165.750008], [195., 388., 321., 435.]),
    (3., [32.541668, 23.197918, 80.583336, 40.864586], [98., 70., 242., 123.]),
    (3., [55.942711, 63.447918, 103.984379, 81.114586], [168., 190., 312., 243.]),
    (3., [29.34375, 104.598961, 77.385418, 122.265629], [88., 314., 232., 367.]),
    (3., [74.140625, 147.796875, 122.182293, 165.463543], [222., 443., 367., 496.]),
];

/// Where Chromium draws an edge, in device pixels: its place is in steps of 1/64 pixel, and half a pixel goes up.
fn drawn_edge(css: f64, scale: f64) -> f64 {
    ((css * scale * 64.).round() / 64. + 0.5).floor()
}

#[test]
fn the_rule_of_these_tests_is_chromiums() {
    for (scale, exact, drawn) in CHROMIUM {
        assert_eq!(exact.map(|edge| drawn_edge(edge, scale)), drawn, "{exact:?} at {scale}");
    }
}

unsafe fn mock(scale: f32) -> Box<MockDoc> {
    let mut doc = mock_doc();
    mono::install(&mut doc);
    doc.dpr = scale;
    doc.load_stylesheet(
        "body { margin: 0 }
         .line { display: block; font: 16px/24px FixtureMono; width: 200px; flex-shrink: 0 }
         .box { background-color: #00f; padding: 1.3px 2.7px }",
    );
    doc
}

unsafe fn add(doc: &mut MockDoc, parent: *mut Node, tag: Tag, style: &str) -> *mut Node {
    let node = doc.create_node(tag);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(parent, node, null_mut());
    node
}

/// A paragraph with a text and an inline box, and the box.
unsafe fn paragraph(doc: &mut MockDoc, parent: *mut Node, style: &str) -> (*mut Node, *mut Node) {
    let line = add(doc, parent, Tag::Text, style);
    doc.set_class_list(line, "line");
    let lead = add(doc, line, Tag::Text, "");
    doc.set_text(lead, "ab ");
    let boxed = add(doc, line, Tag::Text, "");
    doc.set_class_list(boxed, "box");
    doc.set_text(boxed, "cdefgh");
    (line, boxed)
}

unsafe fn commit(doc: &mut MockDoc) {
    doc.commit(400., 900.);
}

fn view(node: *mut Node) -> MockViewId {
    MockViewId(unsafe { (*node).view as usize })
}

unsafe fn paint(doc: &MockDoc, line: *mut Node) -> BoxPaint {
    PaintList::borrow((*line).paint_span, &doc.host.paint[&view(line)]).unwrap().box_paint().unwrap()
}

/// The place of `line` in the page, not scrolled, in CSS px: the exact one, and the one of the host's view.
unsafe fn corners(doc: &MockDoc, line: *mut Node) -> ([f64; 2], [f64; 2]) {
    let (mut exact, mut snapped) = ([0.; 2], [0.; 2]);
    let mut node = line;
    while node != doc.root {
        let (own, host) = ((*node).applied.frame.unwrap(), doc.host.views[&view(node)].frame.unwrap());
        exact = [exact[0] + f64::from(own.x), exact[1] + f64::from(own.y)];
        snapped = [snapped[0] + f64::from(host.x), snapped[1] + f64::from(host.y)];
        node = (*node).parent;
    }
    (exact, snapped)
}

/// The box of a paragraph, as `(what the host draws, what Chromium draws)`, in device pixels.
unsafe fn edges(doc: &MockDoc, line: *mut Node, boxed: *mut Node) -> (Edges, Edges) {
    let scale = f64::from(doc.dpr);
    let (exact, snapped) = corners(doc, line);
    let boxes = paint(doc, line).inline_boxes;
    assert_eq!(boxes.len(), 1);
    let [x, y, w, h] = boxes[0].xywh.map(f64::from);
    let host = [snapped[0] + x, snapped[1] + y, snapped[0] + x + w, snapped[1] + y + h].map(|v| v * scale);
    let own = (*boxed).applied.frame.unwrap();
    let [x, y, w, h] = [own.x, own.y, own.w, own.h].map(f64::from);
    let place = [exact[0] + x, exact[1] + y, exact[0] + x + w, exact[1] + y + h];
    (host, place.map(|edge| drawn_edge(edge, scale)))
}

fn near(got: &[f64], expected: &[f64]) -> bool {
    got.iter().zip(expected).all(|(g, e)| (g - e).abs() < 0.01)
}

/// What the host got for `line` since the last `clear`: its paint, and its text.
fn sent(doc: &MockDoc, line: *mut Node) -> (usize, usize) {
    let id = view(line);
    let count = |f: &dyn Fn(&HostCall) -> bool| doc.host.calls.iter().filter(|call| f(call)).count();
    (
        count(&|call| matches!(call, HostCall::SetVisual { view, .. } if *view == id)),
        count(&|call| matches!(call, HostCall::SetText { view, .. } if *view == id)),
    )
}

const PLACES: [(f32, f32); 5] = [(0., 0.), (10.3, 20.2), (33.7, 60.45), (7.1, 101.6), (51.9, 144.8)];

#[test]
fn an_inline_box_is_drawn_between_whole_device_pixels() {
    let mut wrong = Vec::new();
    for scale in SCALES {
        for (left, top) in PLACES {
            unsafe {
                let mut doc = mock(scale);
                let root = doc.root;
                let (line, boxed) =
                    paragraph(&mut doc, root, &format!("position: absolute; left: {left}px; top: {top}px"));
                commit(&mut doc);
                let (host, chromium) = edges(&doc, line, boxed);
                if !near(&host, &chromium) {
                    wrong.push(format!("{left}, {top} at {scale}: drawn {host:.3?}, Chromium {chromium:?}"));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

/// The text is not rounded. In a paragraph on whole pixels its place needs no correction, so that one is the reference.
#[test]
fn the_text_of_a_paragraph_with_an_inline_box_starts_from_the_exact_corner() {
    let mut wrong = Vec::new();
    for scale in SCALES {
        for (left, top) in PLACES {
            unsafe {
                let mut doc = mock(scale);
                let root = doc.root;
                let (reference, _) = paragraph(&mut doc, root, "position: absolute; left: 0; top: 0");
                let (line, _) =
                    paragraph(&mut doc, root, &format!("position: absolute; left: {left}px; top: {top}px"));
                commit(&mut doc);
                let (exact, snapped) = corners(&doc, line);
                let (texts, own) = (paint(&doc, line).inline_texts, paint(&doc, reference).inline_texts);
                assert_eq!((texts.len(), own.len()), (2, 2));
                for (text, own) in texts.iter().zip(&own) {
                    let place = |corner: [f64; 2], x: f32, baseline: f32| {
                        [corner[0] + f64::from(x), corner[1] + f64::from(baseline)].map(|v| v * f64::from(scale))
                    };
                    let host = place(snapped, text.xywh[0], text.baseline);
                    let expected = place(exact, own.xywh[0], own.baseline);
                    // The engine keeps places in steps of 1/64 device pixel.
                    if !host.iter().zip(expected).all(|(h, e)| (h - e).abs() <= 1.5 / 64.) {
                        wrong.push(format!("{left}, {top} at {scale}: drawn {host:.3?}, exact {expected:.3?}"));
                    }
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

/// Something above the paragraph grows. Its own layout does not change.
#[test]
fn a_move_by_a_fraction_of_a_pixel_sends_the_paint_once_and_a_move_by_whole_pixels_nothing() {
    unsafe {
        let mut doc = mock(ANDROID);
        let root = doc.root;
        let column = add(&mut doc, root, Tag::View, "width: 400px");
        let above = add(&mut doc, column, Tag::View, "height: 112px");
        let (line, boxed) = paragraph(&mut doc, column, "");
        commit(&mut doc);

        // 8 CSS px are 21 device pixels.
        doc.host.calls.clear();
        doc.set_attr(above, "style", Some("height: 120px"));
        commit(&mut doc);
        assert!(doc.host.calls.iter().any(|call| matches!(call, HostCall::SetFrame { .. })), "the view moved");
        assert_eq!(sent(&doc, line), (0, 0), "from 294 to 315 device pixels");

        doc.host.calls.clear();
        doc.set_attr(above, "style", Some("height: 156px"));
        commit(&mut doc);
        let (host, chromium) = edges(&doc, line, boxed);
        assert!(near(&host, &chromium), "at 409.5: drawn {host:.3?}, Chromium {chromium:?}");
        assert_eq!(sent(&doc, line), (1, 0), "from 315 to 409.5 device pixels: the paint, and not the text");

        doc.host.calls.clear();
        commit(&mut doc);
        assert_eq!(sent(&doc, line), (0, 0), "a commit in which nothing moves");
    }
}

/// Every other text gets its new insets after such a move, as before, and nothing else.
#[test]
fn a_paragraph_without_inline_items_gets_no_paint_when_it_moves() {
    unsafe {
        let mut doc = mock(ANDROID);
        let root = doc.root;
        let column = add(&mut doc, root, Tag::View, "width: 400px");
        let above = add(&mut doc, column, Tag::View, "height: 112px");
        let plain = add(&mut doc, column, Tag::Text, "");
        doc.set_class_list(plain, "line");
        doc.set_text(plain, "abc");
        let runs = add(&mut doc, column, Tag::Text, "");
        doc.set_class_list(runs, "line");
        for part in ["ab ", "cd"] {
            let run = add(&mut doc, runs, Tag::Text, "display: inline");
            doc.set_text(run, part);
        }
        commit(&mut doc);
        assert!((*runs).paragraph.is_some() && paint(&doc, runs).inline_texts.is_empty());

        doc.host.calls.clear();
        doc.set_attr(above, "style", Some("height: 156px"));
        commit(&mut doc);
        for line in [plain, runs] {
            assert_eq!(sent(&doc, line), (0, 0));
            let insets = |call: &&HostCall| matches!(call, HostCall::SetTextInsets { view: id, .. } if *id == view(line));
            assert_eq!(doc.host.calls.iter().filter(insets).count(), 1);
        }
    }
}

/// Chromium rounds the offset of a scroller to whole device pixels: at 2.625 a `scrollTop` of 10.2 becomes 10.2857,
/// 27 device pixels. So the edges are those of the place that is not scrolled, and scrolling sends nothing.
#[test]
fn an_inline_box_in_a_scroller_keeps_its_edges_while_it_scrolls() {
    for scale in SCALES {
        unsafe {
            let mut doc = mock(scale);
            let root = doc.root;
            let scroll = add(
                &mut doc,
                root,
                Tag::ScrollView,
                "position: absolute; left: 10.3px; top: 20.4px; width: 300px; height: 150px; overflow: auto",
            );
            add(&mut doc, scroll, Tag::View, "height: 60.3px; flex-shrink: 0");
            let (line, boxed) = paragraph(&mut doc, scroll, "");
            let below = add(&mut doc, scroll, Tag::View, "height: 900px; flex-shrink: 0");
            commit(&mut doc);
            let check = |doc: &MockDoc, what: &str| {
                let (host, chromium) = edges(doc, line, boxed);
                assert!(near(&host, &chromium), "{what} at {scale}: drawn {host:.3?}, Chromium {chromium:?}");
            };
            check(&doc, "not scrolled");

            doc.host.calls.clear();
            (*scroll).scroll_y = (10.2 * scale).round() / scale;
            // A layout, so that the commit walks every node.
            doc.set_attr(below, "style", Some("height: 901px; flex-shrink: 0"));
            commit(&mut doc);
            check(&doc, "scrolled");
            assert_eq!(sent(&doc, line), (0, 0), "scrolling at {scale}");
        }
    }
}
