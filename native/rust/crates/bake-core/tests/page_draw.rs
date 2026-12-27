//! What the boxes of `html`, `body` and `#root` paint, beside Chromium (`fixtures/page-draw-chromium.txt`, which names
//! its measurement). The test paints flat rectangles itself, in the order of the core.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::baked::{encode_baked_from_doc, load_baked};
use bake_core::doc::KeyboardFrame;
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
        let parts: Vec<&str> = line.split(" | ").collect();
        let [name, css, kids, chromium @ ..] = &parts[..] else { panic!("{line}") };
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

/// A host that gets a view's layout ID with its paint finds the node by it, also the ones of the page itself.
#[test]
fn every_painted_node_is_found_by_its_layout_id() {
    unsafe fn look(doc: &MockDoc, parent: *const Node, found: &mut Vec<u64>) {
        for child in paint_children(parent, &doc.overlays) {
            let id = u64::from((*child).layout_id);
            assert_eq!(doc.painted_node(id), Some(child), "page {:?}", (*child).generated);
            found.push(id);
            look(doc, child, found);
        }
    }
    unsafe {
        let css = "body { margin: 10px } @media (min-width: 200px) {
            html { background: linear-gradient(#f00, #0f0) } body { background: #0a0 } #root { background: #fd0 } }";
        let mut doc = page(css, "width: 60px; height: 30px / z-index: -1; position: absolute");
        let (mut all, mut narrow, mut again) = (vec![], vec![], vec![]);
        look(&doc, doc.root, &mut all);
        assert_eq!((all.len(), boxes(&doc).len()), (5, 3));
        doc.commit(100., WINDOW.1 as f32);
        look(&doc, doc.root, &mut narrow);
        assert_eq!(narrow.len(), 2);
        // The layout keeps the boxes of a page that paints nothing. They have no node then.
        for &id in all.iter().filter(|id| !narrow.contains(id)) {
            assert_eq!(doc.painted_node(id), None);
        }
        doc.commit(WINDOW.0 as f32, WINDOW.1 as f32);
        look(&doc, doc.root, &mut again);
        assert_eq!(again, all);
    }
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

/// The boxes that the core made for the page: place in the window, and colour.
unsafe fn boxes(doc: &MockDoc) -> Vec<([f32; 4], u32)> {
    let generated = (*doc.root).children.iter().copied().filter(|&child| (*child).is_generated());
    let shown = |child: *mut Node| {
        let rect = doc.node_rect(child);
        ([rect.x, rect.y, rect.w, rect.h], (*child).computed.background_color)
    };
    generated.map(shown).collect()
}

/// The system's dark look and the width of the window both change which rules count.
#[test]
fn a_box_comes_and_goes_with_its_rule_and_leaves_no_view() {
    unsafe {
        let css = "body { margin: 10px } #root { height: 50px }
            @media (prefers-color-scheme: dark) { #root { background: #123456 } }
            @media (min-width: 300px) { #root { background: #654321 } }";
        let mut doc = page(css, "width: 60px; height: 30px");
        let views = |doc: &MockDoc| doc.host.views_created - doc.host.views_released;
        let (without, nodes) = (views(&doc), doc.live_nodes);
        for (dark, width, colour) in [
            (true, 200., Some(0xff12_3456)),
            (false, 200., None),
            (false, 300., Some(0xff65_4321)),
            (true, 300., Some(0xff65_4321)),
            (false, 200., None),
        ] {
            doc.set_environment(dark, 1., false, "en");
            doc.commit(width, WINDOW.1 as f32);
            let expected: Vec<_> = colour.map(|colour| ([10., 10., width - 20., 50.], colour)).into_iter().collect();
            assert_eq!(boxes(&doc), expected, "dark {dark}, width {width}");
            let more = expected.len() as i64;
            assert_eq!((views(&doc) as i64, doc.live_nodes as i64), (without as i64 + more, nodes as i64 + more));
        }
    }
}

/// The keyboard changes no box of the page. A safe area moves what the stylesheet places by it.
/// `height: 100%` follows the window's box, whose own style has a fixed height. A smaller space for the layout alone
/// would change nothing here.
#[test]
fn a_box_as_high_as_the_window_follows_the_safe_area_and_not_the_keyboard() {
    unsafe {
        let css = "html, body, #root { height: 100%; margin: 0 }
            #root { background: #fd0; margin-top: env(safe-area-inset-top) }";
        let mut doc = page(css, "flex: 1");
        let around = (&(*doc.root).children).iter().copied().find(|&child| !(*child).is_generated()).unwrap();
        doc.bind_keyboard(around, 1, 0., 0.);
        for (inset, keyboard) in [(0., 0.), (20., 0.), (20., 60.), (20., 0.), (0., 0.)] {
            doc.set_root_insets(inset, 0., 0., 0.);
            let visible = keyboard > 0.;
            let phase = visible.into();
            doc.keyboard_frame(KeyboardFrame { height: keyboard, target: keyboard, phase, visible, ..Default::default() });
            doc.commit(WINDOW.0 as f32, WINDOW.1 as f32);
            assert_eq!(boxes(&doc), [([0., inset, 200., 120.], 0xffff_dd00)], "inset {inset}, keyboard {keyboard}");
        }
    }
}

/// The box of `#root` has the paint that a view with the same rule has, so the hosts draw both alike.
#[test]
fn a_box_is_painted_like_a_view_with_the_same_rule() {
    unsafe {
        for rule in [
            "border-radius: 20px; background: #fd0",
            "border-radius: 20px 0 5px 0 / 10px; background: linear-gradient(#f00 50%, #0f0 50%)",
            "background: radial-gradient(#f00, #0f0)",
            "background: url(a.png) no-repeat",
            "box-shadow: 6px 8px 0 #888",
            "box-shadow: 0 0 0 5px #888",
            "outline: 3px solid #0aa; outline-offset: 2px",
            "border: 2px dashed #00f; border-top-color: #f00",
        ] {
            let mut doc = page(&format!("body {{ margin: 10px }} #root {{ height: 80px; {rule} }}"), "width: 60px; height: 30px");
            let view = doc.create_node(Tag::View);
            doc.set_attr(view, "style", Some(&format!("height: 80px; {rule}")));
            doc.insert_node(doc.root, view, null_mut());
            doc.commit(WINDOW.0 as f32, WINDOW.1 as f32);
            let own = (&(*doc.root).children)[0];
            assert!((*own).is_generated() && !(*view).is_generated(), "{rule}");
            let [mut a, b] = [own, view].map(|node| (*node).applied.visual.expect("a view that is painted"));
            // Only touches tell them apart: they pass through the box of the page.
            assert_eq!(a.border_curve ^ b.border_curve, 0x08, "{rule}");
            a.border_curve = b.border_curve;
            assert_eq!(a, b, "{rule}");
            let image = |node: *mut Node| (*node).css_computed.as_deref().unwrap().bg.clone();
            assert!(image(own) == image(view), "{rule}");
        }
    }
}

/// The box is the page's, not the app's: it scrolls with the page, and neither a finger nor a screen reader finds it.
#[test]
fn a_box_scrolls_with_the_page_and_nobody_else_sees_it() {
    unsafe {
        let mut doc = page("body { margin: 10px } #root { background: #fd0 }", "width: 60px; height: 30px / height: 400px");
        let root = doc.root;
        let first = (&(*root).children)[1];
        let height = doc.content_height();
        assert_eq!(boxes(&doc), [([10., 10., 180., 430.], 0xffff_dd00)]);
        doc.set_scroll_offset(root, 0., 50.);
        doc.commit(WINDOW.0 as f32, WINDOW.1 as f32);
        assert_eq!((boxes(&doc)[0].0, doc.node_rect(first).y), ([10., -40., 180., 430.], -40.));
        doc.set_scroll_offset(root, 0., 0.);
        assert!(doc.hit_test(150., 20.).is_null(), "beside the first child");
        assert_eq!(doc.hit_test(20., 20.), first);
        assert_eq!(bake_core::ffi_node_inspect::bake_node_first_child(root), first);
        let plain = page("body { margin: 10px }", "width: 60px; height: 30px / height: 400px");
        assert_eq!(height, plain.content_height());
        let nodes = |doc: &MockDoc| doc.layout_dump_json().matches("\"rect\"").count();
        assert_eq!(nodes(&doc), nodes(&plain));
        assert_eq!(doc.a11y_snapshot().unwrap().children.len(), 2);
    }
}

/// `order` moves the children of a flex container, and never one of them below the page.
#[test]
fn a_child_with_a_negative_order_is_painted_over_the_box() {
    unsafe {
        let css = "#root { display: flex; flex-direction: column; background: #fd0 }";
        let doc = page(css, "height: 30px; background: #00f / height: 20px; background: #f0f; order: -1");
        let painted: Vec<_> = paint_children(doc.root, &doc.overlays).into_iter().map(|node| (*node).computed.background_color).collect();
        assert_eq!(painted, [0xffff_dd00, 0xffff_00ff, 0xff00_00ff]);
    }
}

/// JavaScript that takes every child away leaves the page itself as it is.
#[test]
fn a_page_without_children_keeps_its_boxes() {
    unsafe {
        let mut doc = page("body { margin: 0 } #root { height: 50px; background: #fd0 }", "height: 30px");
        for _ in 0..2 {
            let root = doc.root;
            let nodes = doc.live_nodes;
            doc.clear_children(root);
            doc.commit(WINDOW.0 as f32, WINDOW.1 as f32);
            assert_eq!(boxes(&doc), [([0., 0., 200., 50.], 0xffff_dd00)]);
            assert!(doc.live_nodes <= nodes);
            let node = doc.create_node(Tag::View);
            doc.insert_node(root, node, null_mut());
            doc.commit(WINDOW.0 as f32, WINDOW.1 as f32);
            assert_eq!((boxes(&doc).len(), (*root).children.len()), (1, 2));
        }
    }
}

/// The first screen comes from a `.baked` file with its stylesheet. It has each box once.
#[test]
fn the_first_screen_has_the_boxes_once() {
    unsafe {
        let css = "html { border: 3px solid #333 } body { margin: 10px } #root { background: #fd0; padding: 5px }";
        let source = page(css, "width: 60px; height: 30px");
        let bytes = encode_baked_from_doc(&source, css, 0, 1, WINDOW.0 as f32, WINDOW.1 as f32);
        let mut doc = mock_doc();
        load_baked(&mut doc, &bytes, Some(1)).unwrap();
        doc.commit(WINDOW.0 as f32, WINDOW.1 as f32);
        assert_eq!(boxes(&doc), boxes(&source));
        assert_eq!(((*doc.root).children.len(), (*source.root).children.len()), (3, 3));
    }
}

/// The host paints the window and its bars in the colour of the page (#736). `#root` covers `body`, and a wrapper covers
/// both.
#[test]
fn the_colour_of_the_page_is_that_of_the_box_on_top() {
    unsafe {
        let full = "html, body, #root { height: 100%; margin: 0 }";
        for (css, kids, expected) in [
            ("#root { background: #fd0 }", "height: 10px", 0xffff_dd00),
            ("#root { background: #fd0 }", "height: 120px; flex-shrink: 0; background: #00f", 0xff00_00ff),
            ("html { background: linear-gradient(#f00, #0f0) } body { background: #0a0 } #root { background: #fd0 }", "height: 10px", 0xffff_dd00),
            ("html { background: linear-gradient(#f00, #0f0) } body { background: #0a0 }", "height: 10px", 0xff00_aa00),
            ("#root { background: #fd0; height: 20px }", "height: 10px", 0xffff_ffff),
        ] {
            assert_eq!(page(&format!("{full} {css}"), kids).page_background_argb(), expected, "{css}, {kids}");
        }
    }
}
