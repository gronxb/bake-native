//! What is in a box moves with it when the host moves the box without a commit, so its view must hang on
//! the view of the box before that. A box that a transform moves is a stacking context, moved at the moment
//! or not (as with `will-change: transform`). A box whose motion stands in for layout or scrolling carries
//! what that will move. The ScrollView of a card in a `KeyboardStickyView` stayed behind.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::doc::KeyboardFrame;
use bake_core::events::paint_children;
use bake_core::node::Node;
use bake_core::style::Transform2D;
use bake_core::tags::Tag;
use bake_host::MockViewId;
use std::ptr::null_mut;
use support::{mock_doc, MockDoc as Doc};

/// The kinds of `data-bake-ime`. The last one is the content of a `KeyboardAwareScrollView`.
const KINDS: [(u8, &str); 6] =
    [(1, "padding"), (2, "height"), (3, "position"), (4, "sticky"), (5, "toolbar"), (6, "scroll")];
const SHOWN: u8 = 1;
const WILL_SHOW: u8 = 2;
const MOVE: u8 = 4;

const CSS: &str = "body { margin: 0 }
    .box { width: 100px; height: 40px }
    .on { position: relative }
    .out { position: absolute; top: 0; left: 0 }
    .fixed { position: fixed; top: 0; left: 0 }";

unsafe fn div(doc: &mut Doc, parent: *mut Node, tag: Tag, class: &str) -> *mut Node {
    let n = doc.create_node(tag);
    doc.set_class_list(n, class);
    doc.insert_node(parent, n, null_mut());
    n
}

fn keyboard(phase: u8, height: f64) -> KeyboardFrame {
    KeyboardFrame { height, phase, progress: height / 300., target: 300., visible: height > 0., ..Default::default() }
}

/// How far the host has moved the pixels of `node`: the translations of the views that hold it.
unsafe fn moved(doc: &Doc, node: *mut Node) -> f32 {
    let mut at = MockViewId((*node).view as usize);
    let mut y = 0.;
    loop {
        y += doc.host.views[&at].transform.map_or(0., |(t, ..)| t.ty);
        let Some((&up, _)) = doc.host.views.iter().find(|(_, v)| v.children.contains(&at)) else { return y };
        at = up;
    }
}

/// The page > bar > plain wrapper > positioned box, as in `KeyboardStickyView > View > ScrollView`.
unsafe fn page(inner: Tag, class: &str) -> (Box<Doc>, *mut Node, *mut Node) {
    let mut doc = mock_doc();
    doc.load_stylesheet(CSS);
    let root = doc.root;
    let page = div(&mut doc, root, Tag::View, "");
    let bar = div(&mut doc, page, Tag::View, "");
    let card = div(&mut doc, bar, Tag::View, "");
    let inner = div(&mut doc, card, inner, class);
    (doc, bar, inner)
}

#[test]
fn a_positioned_box_moves_with_the_box_that_follows_the_keyboard() {
    unsafe {
        for (kind, name) in KINDS {
            for (tag, class) in [(Tag::ScrollView, "box on"), (Tag::View, "box on"), (Tag::View, "box out"), (Tag::View, "box fixed")] {
                for late in [false, true] {
                    let what = format!("{name}, {tag:?} \"{class}\", bound after the first commit: {late}");
                    let (mut doc, bar, inner) = page(tag, class);
                    if late { doc.commit(300., 800.); }
                    doc.bind_keyboard(bar, kind, 0., 0.);
                    doc.commit(300., 800.);
                    assert_eq!(moved(&doc, inner), 0., "{what}: closed");
                    doc.keyboard_frame(keyboard(WILL_SHOW, 0.));
                    doc.keyboard_frame(keyboard(MOVE, 150.));
                    // Without a plan for the scrolling the content of a scroll view stays where it is.
                    let on_the_way = if kind == 6 { 0. } else { -150. };
                    // Padding and height move only what they lay out at the end, and the page contains these two.
                    let outside = matches!(kind, 1 | 2) && matches!(class, "box out" | "box fixed");
                    let expected = (on_the_way, if outside { 0. } else { on_the_way });
                    assert_eq!((moved(&doc, bar), moved(&doc, inner)), expected, "{what}: on the way");
                    doc.keyboard_frame(keyboard(SHOWN, 300.));
                    let open = if matches!(kind, 1 | 2 | 6) { 0. } else { -300. };
                    assert_eq!((moved(&doc, bar), moved(&doc, inner)), (open, open), "{what}: open");
                }
            }
        }
    }
}

/// The content of a `KeyboardAwareScrollView` moves on the way as the scrolling will at the end: with all
/// that the scroll view contains, and with nothing else.
#[test]
fn the_content_of_a_scroll_view_carries_what_the_scroll_view_scrolls() {
    unsafe {
        for (scroller, inner, held) in [
            ("position:static", "position:relative", true),
            ("position:static", "position:absolute;top:500px", false),
            ("position:static", "position:fixed;top:500px", false),
            ("position:relative", "position:relative", true),
            ("position:relative", "position:absolute;top:500px", true),
            ("position:relative", "position:fixed;top:500px", false),
        ] {
            let what = format!("\"{inner}\" in a scroll view with \"{scroller}\"");
            let mut doc = mock_doc();
            let root = doc.root;
            let scroll = div(&mut doc, root, Tag::ScrollView, "");
            let content = div(&mut doc, scroll, Tag::View, "");
            let card = div(&mut doc, content, Tag::View, "");
            let child = div(&mut doc, card, Tag::View, "");
            doc.set_attr(scroll, "style", Some(&format!("{scroller};height:800px")));
            doc.set_attr(content, "style", Some("height:2000px;flex-shrink:0"));
            doc.set_attr(child, "style", Some(&format!("{inner};width:100px;height:40px")));
            doc.bind_keyboard(content, 6, 0., 0.);
            doc.commit(300., 800.);
            doc.keyboard_frame(keyboard(WILL_SHOW, 0.));
            doc.bind_keyboard(scroll, 7, 0., 200.); // the plan: scroll by 200 px
            doc.keyboard_frame(keyboard(MOVE, 150.));
            assert_eq!((moved(&doc, content), moved(&doc, child)), (-100., if held { -100. } else { 0. }), "{what}");
        }
    }
}

/// The host's tree does not change while the keyboard moves: a view that changes its parent loses the
/// focus and its scrolling.
#[test]
fn no_view_changes_its_parent_when_the_keyboard_opens() {
    unsafe {
        for (kind, name) in KINDS {
            let (mut doc, bar, _) = page(Tag::ScrollView, "box on");
            doc.bind_keyboard(bar, kind, 0., 0.);
            doc.commit(300., 800.);
            let tree = |doc: &Doc| doc.host.views.iter().map(|(id, v)| (*id, v.children.clone())).collect::<Vec<_>>();
            let closed = tree(&doc);
            for frame in [keyboard(WILL_SHOW, 0.), keyboard(MOVE, 150.), keyboard(SHOWN, 300.)] {
                doc.keyboard_frame(frame);
                assert_eq!(tree(&doc), closed, "{name}, phase {}", frame.phase);
            }
            doc.commit(300., 800.);
            assert_eq!(tree(&doc), closed, "{name}, after a commit");
        }
    }
}

#[test]
fn a_box_is_released_when_its_binding_ends() {
    unsafe {
        let (mut doc, bar, inner) = page(Tag::ScrollView, "box on");
        doc.commit(300., 800.);
        let holder = |doc: &Doc| [bar, (*bar).parent].map(|n| paint_children(n, &doc.overlays).contains(&inner));
        let unbound = holder(&doc);
        assert!(!unbound[0], "a plain wrapper does not hold it");
        doc.bind_keyboard(bar, 4, 0., 0.);
        doc.commit(300., 800.);
        assert_eq!(holder(&doc), [true, false], "bound");
        doc.bind_keyboard(bar, 0, 0., 0.);
        doc.commit(300., 800.);
        assert_eq!(holder(&doc), unbound, "as before the binding");
    }
}

/// The other boxes that move without a commit.
#[test]
fn every_other_box_that_the_host_moves_holds_its_content() {
    unsafe {
        for mover in ["ViewRef", "sticky", "transform"] {
            let (mut doc, bar, inner) = page(Tag::ScrollView, "box on");
            match mover {
                "ViewRef" => { doc.set_transform_direct(bar, Transform2D::default()); }
                "sticky" => { doc.set_attr(bar, "style", Some("position:sticky;top:0")); }
                _ => { doc.set_attr(bar, "style", Some("transform:translateY(0px)")); }
            }
            doc.commit(300., 800.);
            // The first write waits for a commit, which hangs the content on the box. The next ones do not.
            if !doc.set_transform_direct(bar, Transform2D { ty: -10., ..Default::default() }) { doc.commit(300., 800.); }
            assert!(doc.set_transform_direct(bar, Transform2D { ty: -30., ..Default::default() }), "{mover}: no commit");
            assert_eq!((moved(&doc, bar), moved(&doc, inner)), (-30., -30.), "{mover}");
        }
    }
}

/// CSS 2.2 Appendix E: a stacking context of level zero is painted after the boxes in the flow, and a press
/// finds it first. The order is the same before and after the keyboard moves it.
#[test]
fn a_box_that_follows_the_keyboard_is_painted_after_the_flow() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(CSS);
        let root = doc.root;
        let bar = div(&mut doc, root, Tag::View, "box");
        let text = div(&mut doc, root, Tag::View, "box");
        doc.bind_keyboard(bar, 4, 0., 0.);
        doc.commit(300., 800.);
        let expected = [text, bar].map(|n| MockViewId((*n).view as usize));
        for (phase, height) in [(0, 0.), (SHOWN, 300.)] {
            doc.keyboard_frame(keyboard(phase, height));
            doc.commit(300., 800.);
            assert_eq!(paint_children(root, &doc.overlays), [text, bar], "phase {phase}: the core's order");
            let host = &doc.host.views[&MockViewId((*root).view as usize)].children;
            assert_eq!(host, &expected, "phase {phase}: the host's order");
        }
    }
}

/// The limit of a motion that stands in for padding or height: the box moves as a whole on the way, with the
/// absolute boxes that it contains itself. Real padding does not move those, and the end puts them back.
#[test]
fn an_absolute_box_of_the_box_with_padding_goes_along_and_ends_where_layout_puts_it() {
    unsafe {
        // The page is 800 px high. Its height shrinks to 500, its padding leaves its box as it is.
        for (kind, place, end) in [
            (1, "top:0", 0.), (1, "bottom:0", 760.),
            (2, "top:0", 0.), (2, "bottom:0", 460.),
        ] {
            let what = format!("{}, {place}", KINDS[kind as usize - 1].1);
            let mut doc = mock_doc();
            let root = doc.root;
            let avoiding = div(&mut doc, root, Tag::View, "");
            let child = div(&mut doc, avoiding, Tag::View, "");
            doc.set_attr(avoiding, "style", Some("position:relative;height:800px;flex-shrink:0"));
            doc.set_attr(child, "style", Some(&format!("position:absolute;width:100px;height:40px;{place}")));
            doc.bind_keyboard(avoiding, kind, 0., 0.);
            doc.commit(300., 800.);
            let closed = doc.node_rect(child).y;
            assert_eq!(closed, if place == "top:0" { 0. } else { 760. }, "{what}: closed");
            doc.keyboard_frame(keyboard(WILL_SHOW, 0.));
            doc.keyboard_frame(keyboard(MOVE, 150.));
            assert_eq!((moved(&doc, avoiding), moved(&doc, child)), (-150., -150.), "{what}: on the way");
            doc.keyboard_frame(keyboard(SHOWN, 300.));
            assert_eq!((moved(&doc, child), doc.node_rect(child).y), (0., end), "{what}: open");
        }
    }
}
