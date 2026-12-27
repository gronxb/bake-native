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

/// Inline boxes in Chromium 159.0.8154.6, started with `--force-device-scale-factor`: the scale,
/// the edges from `getBoundingClientRect` in CSS px, and the edges of the drawn pixels.
const CHROMIUM: [(f64, Edges, Edges); 60] = [
    // A background.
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
    // A border of 1px and no background.
    (1., [32.546875, 22.1875, 82.59375, 41.1875], [33., 22., 83., 41.]),
    (1.25, [32.549999, 22.6, 82.200001, 41.800001], [41., 28., 103., 52.]),
    (1.5, [32.541668, 22.197918, 81.916668, 41.531252], [49., 33., 123., 62.]),
    (2., [32.539063, 22.195313, 82.578125, 42.195313], [65., 44., 165., 84.]),
    (2.625, [32.541668, 22.482143, 82.107143, 41.910715], [85., 59., 216., 110.]),
    (3., [32.541668, 22.197918, 82.583336, 41.864586], [98., 67., 248., 126.]),
    // A background with a radius of 4px, measured in the middle of each side.
    (1., [55.9375, 63.4375, 103.984375, 80.4375], [56., 63., 104., 80.]),
    (1.25, [55.950001, 63.650002, 104., 81.250002], [70., 80., 130., 102.]),
    (1.5, [55.947918, 63.114586, 103.989586, 81.114586], [84., 95., 156., 122.]),
    (2., [55.9375, 63.445313, 103.976563, 81.445313], [112., 127., 208., 163.]),
    (2.625, [55.940475, 63.494049, 103.982143, 81.398811], [147., 167., 273., 214.]),
    (3., [55.942711, 63.447918, 103.984379, 81.114586], [168., 190., 312., 243.]),
    // A background over two lines, a box in each.
    (1., [29.34375, 104.59375, 46.25, 121.59375], [29., 105., 46., 122.]),
    (1., [7.09375, 128.59375, 29.34375, 145.59375], [7., 129., 29., 146.]),
    (1.25, [29.35, 104.800003, 46.25, 122.400003], [37., 131., 58., 153.]),
    (1.25, [7.1, 128.800003, 29.35, 146.400003], [9., 161., 37., 183.]),
    (1.5, [29.34375, 104.260422, 46.25, 122.260422], [44., 156., 69., 183.]),
    (1.5, [7.09375, 128.260422, 29.34375, 146.260422], [11., 192., 44., 219.]),
    (2., [29.335938, 104.59375, 46.234375, 122.59375], [59., 209., 92., 245.]),
    (2., [7.09375, 128.59375, 29.335938, 146.59375], [14., 257., 59., 293.]),
    (2.625, [29.339287, 104.64286, 46.238096, 122.547623], [77., 275., 121., 322.]),
    (2.625, [7.095238, 128.642853, 29.339285, 146.547615], [19., 338., 77., 385.]),
    (3., [29.34375, 104.598961, 46.244793, 122.265629], [88., 314., 139., 367.]),
    (3., [7.098958, 128.598969, 29.343751, 146.265636], [21., 386., 88., 439.]),
    // A width or a height below one device pixel.
    (1., [74.140625, 187.109375, 74.734375, 187.796875], [74., 187., 75., 188.]),
    (1., [74.375, 207.90625, 74.671875, 217.296875], [74., 208., 75., 217.]),
    (1.25, [74.150002, 187.699997, 74.750002, 188.399997], [93., 235., 94., 236.]),
    (1.25, [74.375, 208.5, 74.675, 217.900001], [93., 261., 94., 272.]),
    (1.5, [74.145836, 187.427094, 74.739586, 188.12501], [111., 281., 112., 282.]),
    (1.5, [74.375, 208.229172, 74.666667, 217.625006], [112., 312., 113., 326.]),
    (2., [74.140625, 187.601563, 74.734375, 188.296875], [148., 375., 149., 377.]),
    (2., [74.367188, 208.398438, 74.664063, 217.796875], [149., 417., 150., 436.]),
    (2.625, [74.14286, 187.625, 74.738099, 188.321429], [195., 493., 196., 494.]),
    (2.625, [74.369049, 208.422623, 74.666668, 217.821432], [195., 547., 196., 572.]),
    (3., [74.140625, 187.432297, 74.739583, 188.130213], [222., 562., 224., 564.]),
    (3., [74.369797, 208.234375, 74.666672, 217.630209], [223., 625., 224., 653.]),
];

/// Where Chromium draws a box, in device pixels. The place of an edge is in steps of 1/64 pixel, and half a pixel goes
/// up. A side of more than 4 steps does not disappear: it is one pixel long.
fn drawn(exact: Edges, scale: f64) -> Edges {
    let steps = |css: f64| (css * scale * 64.).round();
    let [left, top, right, bottom] = exact.map(|edge| (steps(edge) / 64. + 0.5).floor());
    let end = |first: f64, last: f64, size: f64| if last == first && steps(size) > 4. { first + 1. } else { last };
    [left, top, end(left, right, exact[2] - exact[0]), end(top, bottom, exact[3] - exact[1])]
}

#[test]
fn the_rule_of_these_tests_is_chromiums() {
    for (scale, exact, chromium) in CHROMIUM {
        assert_eq!(drawn(exact, scale), chromium, "{exact:?} at {scale}");
    }
}

unsafe fn mock(scale: f32) -> Box<MockDoc> {
    let mut doc = mock_doc();
    mono::install(&mut doc);
    doc.dpr = scale;
    doc.load_stylesheet(
        "body { margin: 0 }
         .line { display: block; font: 16px/24px FixtureMono; width: 200px; flex-shrink: 0 }",
    );
    doc
}

unsafe fn add(doc: &mut MockDoc, parent: *mut Node, tag: Tag, style: &str) -> *mut Node {
    let node = doc.create_node(tag);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(parent, node, null_mut());
    node
}

const BACKGROUND: (&str, &str) = ("background-color: #00f; padding: 1.3px 2.7px", "cdefgh");

/// A paragraph with a text and an inline box, and the box.
unsafe fn paragraph(doc: &mut MockDoc, parent: *mut Node, style: &str) -> (*mut Node, *mut Node) {
    paragraph_with(doc, parent, style, BACKGROUND)
}

unsafe fn paragraph_with(
    doc: &mut MockDoc,
    parent: *mut Node,
    style: &str,
    (box_style, text): (&str, &str),
) -> (*mut Node, *mut Node) {
    let line = add(doc, parent, Tag::Text, style);
    doc.set_class_list(line, "line");
    let lead = add(doc, line, Tag::Text, "");
    doc.set_text(lead, "ab ");
    let boxed = add(doc, line, Tag::Text, box_style);
    if !text.is_empty() {
        doc.set_text(boxed, text);
    }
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

/// The box of a paragraph, as `(what the host draws, what Chromium draws)`, in device pixels. Of a box over two lines
/// it is the area around both parts: the parts follow the same rule, so the outer edges are the rounded ones.
unsafe fn edges(doc: &MockDoc, line: *mut Node, boxed: *mut Node) -> (Edges, Edges) {
    let scale = f64::from(doc.dpr);
    let (exact, snapped) = corners(doc, line);
    let mut host = [f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY];
    for part in paint(doc, line).inline_boxes {
        let [x, y, w, h] = part.xywh.map(f64::from);
        let part = [snapped[0] + x, snapped[1] + y, snapped[0] + x + w, snapped[1] + y + h].map(|v| v * scale);
        host = [host[0].min(part[0]), host[1].min(part[1]), host[2].max(part[2]), host[3].max(part[3])];
    }
    let own = (*boxed).applied.frame.unwrap();
    let [x, y, w, h] = [own.x, own.y, own.w, own.h].map(f64::from);
    let place = [exact[0] + x, exact[1] + y, exact[0] + x + w, exact[1] + y + h];
    (host, drawn(place, scale))
}

/// Where the host draws each piece of text, as `[x, baseline]` in CSS px of the page: from the corner of its view, with
/// the insets it has now.
unsafe fn text_places(doc: &MockDoc, line: *mut Node) -> Vec<[f64; 2]> {
    let (_, snapped) = corners(doc, line);
    let [top, _, _, left] = doc.host.views[&view(line)].text_runs.as_ref().unwrap().insets.map(f64::from);
    let texts = paint(doc, line).inline_texts;
    texts.iter().map(|t| [snapped[0] + left + f64::from(t.xywh[0]), snapped[1] + top + f64::from(t.baseline)]).collect()
}

/// Whether two places are the same one for the engine, which keeps places in steps of 1/64 device pixel.
fn same_place(got: [f64; 2], expected: [f64; 2], scale: f32) -> bool {
    got.iter().zip(expected).all(|(g, e)| (g - e).abs() * f64::from(scale) <= 1.5 / 64.)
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

/// `(name, width of the paragraph, the box, its parts)`
const KINDS: [(&str, f32, (&str, &str), usize); 6] = [
    ("background", 200., BACKGROUND, 1),
    ("border only", 200., ("border: 1px solid #00f", "cdefgh"), 1),
    ("radius", 200., ("background-color: #00f; border-radius: 4px", "cdefgh"), 1),
    ("two lines", 70., ("background-color: #00f", "cd efg"), 2),
    (
        "a width below one pixel",
        200.,
        ("display: inline-block; width: 0.3px; height: 9.4px; background-color: #00f", ""),
        1,
    ),
    (
        "a size below one pixel",
        200.,
        ("display: inline-block; width: 0.6px; height: 0.7px; background-color: #00f", ""),
        1,
    ),
];

#[test]
fn an_inline_box_is_drawn_between_whole_device_pixels() {
    let mut wrong = Vec::new();
    for scale in SCALES {
        for (left, top) in PLACES {
            for (kind, width, boxed, parts) in KINDS {
                unsafe {
                    let mut doc = mock(scale);
                    let root = doc.root;
                    let style = format!("position: absolute; left: {left}px; top: {top}px; width: {width}px");
                    let (line, boxed) = paragraph_with(&mut doc, root, &style, boxed);
                    commit(&mut doc);
                    assert_eq!(paint(&doc, line).inline_boxes.len(), parts, "{kind}");
                    let (host, chromium) = edges(&doc, line, boxed);
                    if !near(&host, &chromium) {
                        wrong.push(format!("{kind}, {left}, {top} at {scale}: drawn {host:.3?}, Chromium {chromium:?}"));
                    }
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
                let (exact, _) = corners(&doc, line);
                let (texts, own) = (text_places(&doc, line), text_places(&doc, reference));
                assert_eq!((texts.len(), own.len()), (2, 2));
                for (host, own) in texts.into_iter().zip(own) {
                    let expected = [exact[0] + own[0], exact[1] + own[1]];
                    if !same_place(host, expected, scale) {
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

/// Every other text gets its new insets after such a move and nothing else, also a paragraph that the host draws in
/// pieces: the pieces are counted from its content box.
#[test]
fn a_paragraph_without_inline_boxes_gets_no_paint_when_it_moves() {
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
        let inline = (*runs).children.iter().all(|run| (**run).view.is_null());
        let items = paint(&doc, runs);
        assert!(inline && items.inline_boxes.is_empty(), "SETUP: one paragraph, without a box");
        assert_eq!(items.inline_texts.len(), 2, "SETUP: the host has its pieces");
        let from_corner = |doc: &MockDoc| {
            let (exact, _) = corners(doc, runs);
            text_places(doc, runs).into_iter().map(move |at| [at[0] - exact[0], at[1] - exact[1]]).collect::<Vec<_>>()
        };
        let before = from_corner(&doc);

        doc.host.calls.clear();
        doc.set_attr(above, "style", Some("height: 156px"));
        commit(&mut doc);
        for line in [plain, runs] {
            assert_eq!(sent(&doc, line), (0, 0));
            let insets = |call: &&HostCall| matches!(call, HostCall::SetTextInsets { view: id, .. } if *id == view(line));
            assert_eq!(doc.host.calls.iter().filter(insets).count(), 1);
        }
        let (exact, snapped) = corners(&doc, runs);
        assert!(!same_place(snapped, exact, ANDROID), "SETUP: the view is not at the exact place");
        for (now, before) in from_corner(&doc).into_iter().zip(before) {
            assert!(same_place(now, before, ANDROID), "from the exact corner: now {now:.3?}, before {before:.3?}");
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

/// The screen gets another scale, and nothing else changes. Here every place stays the same number in CSS px, and only the
/// pixels differ: letters of 48 px and a padding of 0.25 px are whole layout steps at each of these scales, and the ascent
/// of 80 px, the descent of 24 px and the line are whole device pixels. In the other tests the numbers change too, and
/// then the paint is sent anyway.
#[test]
fn an_inline_box_gets_the_device_pixels_of_a_new_scale() {
    const EXACT: &str = "width: 600px; height: 120px; font: 80px/120px FixtureMono";
    const PADDED: (&str, &str) = ("background-color: #00f; padding: 0 0.25px", "cdefgh");
    let (mut wrong, mut same_numbers) = (Vec::new(), 0);
    for from in SCALES {
        for to in SCALES.into_iter().filter(|&to| to != from) {
            for (left, top) in [(0, 0), (8, 16)] {
                unsafe {
                    let mut doc = mock(from);
                    let root = doc.root;
                    let style = format!("position: absolute; left: {left}px; top: {top}px; {EXACT}");
                    let (line, boxed) = paragraph_with(&mut doc, root, &style, PADDED);
                    commit(&mut doc);
                    let (host, chromium) = edges(&doc, line, boxed);
                    assert!(near(&host, &chromium), "SETUP: right at {from}: drawn {host:.3?}, Chromium {chromium:?}");
                    let place = (*boxed).applied.frame;
                    doc.set_environment(false, to, false, "en-US");
                    commit(&mut doc);
                    same_numbers += usize::from((*boxed).applied.frame == place);
                    let (host, chromium) = edges(&doc, line, boxed);
                    if !near(&host, &chromium) {
                        wrong.push(format!("{left}, {top}, {from} to {to}: drawn {host:.3?}, Chromium {chromium:?}"));
                    }
                }
            }
        }
    }
    assert_eq!(same_numbers, 60, "SETUP: the place in CSS px is the same number at both scales");
    assert!(wrong.is_empty(), "{} of 60:\n{}", wrong.len(), wrong.join("\n"));
}
