//! What the boxes of `html`, `body` and `#root` paint, beside Chromium (`fixtures/page-draw-chromium.txt`, which names
//! its measurement). The test paints flat rectangles itself, in the order of the core.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::events::paint_children;
use bake_core::node::Node;
use bake_core::tags::Tag;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const WINDOW: (usize, usize) = (200, 120);

struct Picture(Vec<u32>);

impl Picture {
    fn fill(&mut self, [x, y, w, h]: [f32; 4], argb: u32) {
        if argb >> 24 == 0 {
            return;
        }
        let edge = |at: f32, end: usize| (at.round().max(0.) as usize).min(end);
        for row in edge(y, WINDOW.1)..edge(y + h, WINDOW.1) {
            for column in edge(x, WINDOW.0)..edge(x + w, WINDOW.0) {
                self.0[row * WINDOW.0 + column] = argb & 0xff_ffff;
            }
        }
    }

    /// `colour@first pixel` for each run of one colour.
    fn runs(&self, line: impl Iterator<Item = (usize, usize)>) -> String {
        let mut runs: Vec<(u32, usize)> = vec![];
        for (at, (x, y)) in line.enumerate() {
            let colour = self.0[y * WINDOW.0 + x];
            if runs.last().is_none_or(|run| run.0 != colour) {
                runs.push((colour, at));
            }
        }
        runs.iter().map(|(colour, at)| format!("{colour:06x}@{at}")).collect::<Vec<_>>().join(" ")
    }
}

unsafe fn paint(doc: &MockDoc, node: *const Node, picture: &mut Picture) {
    for child in paint_children(node, &doc.overlays) {
        if (*child).computed.is_hidden() {
            continue;
        }
        let (rect, style) = (doc.node_rect(child), &(*child).computed);
        let (x, y, w, h) = (rect.x, rect.y, rect.w, rect.h);
        picture.fill([x, y, w, h], style.background_color);
        let (top, bottom) = (style.border_width_top, style.border_width_bottom);
        let (left, right) = (style.border_width_left, style.border_width_right);
        picture.fill([x, y, left, h], style.border_color_left);
        picture.fill([x + w - right, y, right, h], style.border_color_right);
        picture.fill([x, y, w, top], style.border_color_top);
        picture.fill([x, y + h - bottom, w, bottom], style.border_color_bottom);
        paint(doc, child, picture);
    }
}

unsafe fn page(css: &str, kids: &str) -> Box<MockDoc> {
    let mut doc = mock_doc();
    doc.load_stylesheet(css);
    let root = doc.root;
    for style in kids.split(" / ") {
        let node = doc.create_node(Tag::View);
        doc.set_attr(node, "style", Some(style));
        doc.insert_node(root, node, null_mut());
    }
    doc.commit(WINDOW.0 as f32, WINDOW.1 as f32);
    doc
}

#[test]
fn the_boxes_of_the_page_paint_what_chromium_paints() {
    let mut wrong = vec![];
    let mut pages = 0;
    for line in include_str!("fixtures/page-draw-chromium.txt").lines().filter(|line| !line.starts_with("//")) {
        let [name, css, kids, chromium @ ..] = &line.split(" | ").collect::<Vec<_>>()[..] else { panic!("{line}") };
        pages += 1;
        let picture = unsafe {
            let doc = page(css, kids);
            let mut picture = Picture(vec![doc.page_background_argb() & 0xff_ffff; WINDOW.0 * WINDOW.1]);
            paint(&doc, doc.root, &mut picture);
            picture
        };
        let column = |x| picture.runs((0..WINDOW.1).map(move |y| (x, y)));
        let row = |y| picture.runs((0..WINDOW.0).map(move |x| (x, y)));
        let core = [column(30), column(190), row(11), row(45)];
        if core != chromium {
            wrong.push(format!("{name}: {css}\n    Chromium {chromium:?}\n    core     {core:?}"));
        }
    }
    assert!(wrong.is_empty(), "{} of {pages} pages differ:\n{}", wrong.len(), wrong.join("\n"));
}

/// Chromium's `getComputedStyle` and `children` know no such box, and a page without a rule that paints has none.
#[test]
fn a_page_that_paints_nothing_of_its_own_has_no_box_more() {
    unsafe {
        let kid = "width: 60px; height: 30px";
        for css in ["body { margin: 10px }", "body { background: #fd0 }", "html, body, #root { height: 100% }"] {
            let doc = page(css, kid);
            assert_eq!((*doc.root).children.len(), 1, "{css}");
        }
        let doc = page("#root { background: #fd0 }", kid);
        assert_eq!((*doc.root).children.len(), 2);
        assert_eq!((*doc.root).children.iter().filter(|&&child| !(*child).is_generated()).count(), 1);
    }
}
