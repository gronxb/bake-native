//! The box of the page: what `height`, `min-height`, `display: flex`, margins and padding on `html`, `body` and
//! `#root` do to the children of the root, beside Chromium (`fixtures/page-root-chromium.txt`, which names its
//! measurement).
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::baked::{encode_baked_from_doc, load_baked};
use bake_core::doc::KeyboardFrame;
use bake_core::node::Node;
use bake_core::tags::Tag;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const WINDOW: (f32, f32) = (280., 160.);
const FLEX_PAGE: &str = "html, body, #root { height: 100%; margin: 0 } #root { display: flex; flex-direction: column }";

struct Case {
    css: &'static str,
    kids: Vec<&'static str>,
    rects: Vec<[f32; 4]>,
    height: f32,
}

fn cases() -> Vec<Case> {
    let rect = |text: &str| -> [f32; 4] {
        let numbers: Vec<f32> = text.split(' ').map(|n| n.parse().unwrap()).collect();
        numbers.try_into().unwrap()
    };
    include_str!("fixtures/page-root-chromium.txt")
        .lines()
        .filter(|line| !line.is_empty() && !line.starts_with("//"))
        .map(|line| {
            let [css, kids, rects, height] = line.split(" | ").collect::<Vec<_>>()[..] else { panic!("{line}") };
            Case {
                css,
                kids: kids.split(" / ").collect(),
                rects: rects.split(" / ").map(rect).collect(),
                height: height.parse().unwrap(),
            }
        })
        .collect()
}

unsafe fn view(doc: &mut MockDoc, parent: *mut Node, style: &str) -> *mut Node {
    let node = doc.create_node(Tag::View);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(parent, node, null_mut());
    node
}

unsafe fn page(css: &str, kids: &[&str]) -> Box<MockDoc> {
    let mut doc = mock_doc();
    doc.load_stylesheet(css);
    let root = doc.root;
    for style in kids {
        view(&mut doc, root, style);
    }
    doc
}

unsafe fn rects(doc: &MockDoc) -> Vec<[f32; 4]> {
    let rect = |&node: &*mut Node| {
        let r = doc.node_rect(node);
        [r.x, r.y, r.w, r.h]
    };
    (*doc.root).children.iter().map(rect).collect()
}

fn same(a: &[[f32; 4]], b: &[[f32; 4]]) -> bool {
    a.len() == b.len() && a.iter().flatten().zip(b.iter().flatten()).all(|(a, b)| (a - b).abs() < 0.02)
}

/// The height the page scrolls over, as `scrollHeight` tells it: never less than the window.
unsafe fn scroll_height(doc: &MockDoc) -> f32 {
    doc.content_height().max(doc.viewport_h)
}

#[test]
fn the_children_of_the_page_have_the_boxes_of_chromium() {
    let cases = cases();
    let mut wrong = vec![];
    for case in &cases {
        let got = unsafe {
            let mut doc = page(case.css, &case.kids);
            doc.commit(WINDOW.0, WINDOW.1);
            rects(&doc)
        };
        if !same(&got, &case.rects) {
            wrong.push(format!("{} | {}\n    Chromium {:?}\n    core     {got:?}", case.css, case.kids.join(" / "), case.rects));
        }
    }
    assert!(wrong.is_empty(), "{} of {} pages differ:\n{}", wrong.len(), cases.len(), wrong.join("\n"));
}

#[test]
fn the_page_scrolls_as_far_as_in_chromium() {
    let cases = cases();
    let mut wrong = vec![];
    for case in &cases {
        let got = unsafe {
            let mut doc = page(case.css, &case.kids);
            doc.commit(WINDOW.0, WINDOW.1);
            scroll_height(&doc)
        };
        if (got - case.height).abs() >= 0.5 {
            wrong.push(format!("{} | {}: Chromium {}, core {got}", case.css, case.kids.join(" / "), case.height));
        }
    }
    assert!(wrong.is_empty(), "{} of {} pages differ:\n{}", wrong.len(), cases.len(), wrong.join("\n"));
}

/// A root inside a native screen: its own size counts, not the window's, and its place changes no box in it.
#[test]
fn a_small_root_away_from_the_corner_fills_itself() {
    unsafe {
        let mut doc = page(FLEX_PAGE, &["height: 30px", "flex: 1"]);
        doc.commit(200., 120.);
        let own = [[0., 0., 200., 30.], [0., 30., 200., 90.]];
        assert_eq!(rects(&doc), own);
        let in_window = doc.measure_in_window((&(*doc.root).children)[1], 40., 90.);
        assert_eq!([in_window.x, in_window.y, in_window.w, in_window.h], [40., 120., 200., 90.]);
    }
}

#[test]
fn the_page_follows_a_window_that_changes_its_size() {
    unsafe {
        let mut doc = page(FLEX_PAGE, &["height: 25%; flex-shrink: 0", "flex: 1"]);
        for (w, h) in [WINDOW, (160., 280.), (320., 100.), WINDOW] {
            doc.commit(w, h);
            assert_eq!(rects(&doc), [[0., 0., w, h / 4.], [0., h / 4., w, h * 0.75]], "{w} x {h}");
        }
    }
}

/// The keyboard takes 60px from a box that fills the page, and gives them back.
#[test]
fn a_box_that_fills_the_page_makes_room_for_the_keyboard() {
    unsafe {
        let mut doc = page(FLEX_PAGE, &["flex: 1"]);
        let around = (&(*doc.root).children)[0];
        let inner = view(&mut doc, around, "flex: 1");
        doc.bind_keyboard(around, 1, 0., 0.);
        doc.commit(WINDOW.0, WINDOW.1);
        for (phase, height) in [(0, 0.), (1, 60.), (0, 0.)] {
            let shown = phase != 0;
            doc.keyboard_frame(KeyboardFrame { height, target: height, phase, visible: shown, ..Default::default() });
            doc.commit(WINDOW.0, WINDOW.1);
            assert_eq!(rects(&doc), [[0., 0., 280., 160.]], "keyboard {height}");
            assert_eq!(doc.node_rect(inner).h, 160. - height as f32, "keyboard {height}");
        }
    }
}

/// The first screen comes from a `.baked` file, before any JavaScript. It has the boxes of the page that follows.
#[test]
fn the_first_screen_has_the_boxes_of_the_page() {
    let mut wrong = vec![];
    for case in cases() {
        unsafe {
            let source = page(case.css, &case.kids);
            let bytes = encode_baked_from_doc(&source, case.css, 0, 1, WINDOW.0, WINDOW.1);
            let mut doc = mock_doc();
            load_baked(&mut doc, &bytes, Some(1)).unwrap();
            doc.commit(WINDOW.0, WINDOW.1);
            if !same(&rects(&doc), &case.rects) || (scroll_height(&doc) - case.height).abs() >= 0.5 {
                wrong.push(format!("{} | {}", case.css, case.kids.join(" / ")));
            }
        }
    }
    assert!(wrong.is_empty(), "{} first screens differ:\n{}", wrong.len(), wrong.join("\n"));
}
