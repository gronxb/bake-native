//! CSS Overflow 3 §3: a box clips and scrolls only what it contains. A positioned box whose containing
//! block lies outside a clipping box is not cut by it, nor moved by its scrolling. The numbers are those
//! of Chromium 159 for the same boxes.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::a11y::build_a11y_snapshot;
use bake_core::custom_view::custom_view_type_id;
use bake_core::events::bounding_client_rect;
use bake_core::node::Node;
use bake_core::style_keys::StyleKey;
use bake_core::tags::Tag;
use bake_host::{HostCall, MockViewId};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const CSS: &str = "body { margin: 0 }
    .clip { width: 100px; height: 40px; overflow: hidden }
    .wide { width: 200px; height: 100px }
    .on { position: relative }
    .up { z-index: 1 }
    .zero { z-index: 0 }
    .block { display: block }
    .gone { visibility: hidden }
    .shown { visibility: visible }
    .moved { transform: translateY(1px) }
    .faded { opacity: 0.5 }
    .alone { isolation: isolate }
    .bar { position: absolute; top: 0; left: 0; right: 0; height: 16px }
    .tall { width: 100px; height: 200px; flex-shrink: 0 }
    .row { height: 20px; flex-shrink: 0 }
    .fifty { height: 50px; flex-shrink: 0 }
    .lead { height: 12px; flex-shrink: 0 }
    .auto { position: absolute; width: 30px; height: 16px }
    .panel { position: absolute; top: 0; left: 0; width: 50px; height: 300px }
    .stick { position: sticky; top: 0; height: 4px; flex-shrink: 0 }
    .page { height: 900px; flex-shrink: 0 }";

unsafe fn div(doc: &mut MockDoc, parent: *mut Node, tag: Tag, class: &str) -> *mut Node {
    let node = doc.create_node(tag);
    doc.set_class_list(node, class);
    doc.insert_node(parent, node, null_mut());
    node
}

unsafe fn page() -> Box<MockDoc> {
    let mut doc = mock_doc();
    doc.load_stylesheet(CSS);
    doc
}

/// `None` as the host parent is the root.
#[test]
fn a_box_is_clipped_only_between_it_and_its_containing_block() {
    unsafe {
        let cases: [(&[&str], &str, Option<usize>); 30] = [
            // Its containing block is the page, so no box here clips it.
            (&["clip"], "bar", None),
            (&["clip", "clip"], "bar", None),
            (&["clip"], "bar up", None),
            // What it carries goes with it.
            (&["clip", "bar"], "on up", None),
            // The clipping box contains it.
            (&["clip on"], "bar", Some(0)),
            (&["clip moved"], "bar", Some(0)),
            (&["clip"], "on up", Some(0)),
            // It leaves the inner box and stays in the outer one, which contains its containing block.
            (&["clip on wide", "clip"], "bar", Some(0)),
            (&["clip wide", "on wide", "clip"], "bar", Some(1)),
            (&["clip wide", "on wide", "clip"], "bar up", Some(0)),
            // Not as in Chromium: a stacking context that contains nothing still holds what is in it
            // (also for a `z-index` that a browser ignores, as in a block), and so does a button.
            // `docs/content/docs/reference/support.mdx` names each of these limits.
            (&["clip faded"], "bar", Some(0)),
            (&["clip alone"], "bar", Some(0)),
            (&["clip up"], "bar", Some(0)),
            (&["clip button"], "bar", Some(0)),
            // The same boxes between the clipping box and the child: it goes with them.
            (&["clip", "faded"], "bar", Some(1)),
            (&["clip", "alone"], "bar", Some(1)),
            (&["clip", "up"], "bar", Some(1)),
            (&["clip", "button"], "bar", Some(1)),
            (&["block", "clip up"], "bar", Some(1)),
            (&["clip native"], "bar", Some(0)),
            (&["clip", "native"], "bar", Some(1)),
            (&["clip", "native"], "bar up", Some(1)),
            // A button holds a child with `z-index: 0`, and none with another `z-index`.
            (&["clip button"], "bar zero", Some(0)),
            (&["clip", "button"], "bar zero", Some(1)),
            (&["clip button"], "bar up", None),
            (&["clip", "button"], "bar up", None),
            // A visible child stays in a hidden box, and in what is inside that box.
            (&["clip gone"], "bar shown", Some(0)),
            (&["clip", "gone"], "bar shown", Some(1)),
            (&["gone", "clip"], "bar shown", Some(1)),
            // The page leaves this one out, as the style types do not offer the value.
            (&["clip", "box-only"], "bar", Some(1)),
        ];
        for (around, class, parent) in cases {
            let mut doc = page();
            let mut chain = vec![doc.root];
            for class in around {
                let inside = chain[chain.len() - 1];
                let tag = if class.ends_with("native") { Tag::Custom } else { Tag::View };
                let clip = div(&mut doc, inside, tag, class);
                if class.ends_with("native") {
                    doc.set_custom_type(clip, custom_view_type_id("ShowsChildren"));
                }
                if *class == "box-only" {
                    doc.set_style(clip, StyleKey::PointerEvents, 3., 0);
                }
                if class.ends_with("button") {
                    doc.set_attr(clip, "role", Some("button"));
                }
                chain.push(clip);
            }
            let node = div(&mut doc, chain[chain.len() - 1], Tag::View, class);
            doc.commit(300., 400.);
            let what = format!("{class} in {around:?}");
            let child = MockViewId((*node).view as usize);
            let held: Vec<usize> = (0..chain.len())
                .filter(|&i| doc.host.views[&MockViewId((*chain[i]).view as usize)].children.contains(&child))
                .collect();
            assert_eq!(held, [parent.map_or(0, |i| i + 1)], "{what}");
        }
    }
}

/// The orange bar of `tests/rn-parity-suite`: 16 px high, over the whole page.
#[test]
fn a_box_that_no_box_clips_takes_the_touch_outside_its_parent() {
    unsafe {
        for (class, over_the_page) in [("clip", true), ("clip on", false)] {
            let mut doc = page();
            let root = doc.root;
            let clip = div(&mut doc, root, Tag::View, class);
            let bar = div(&mut doc, clip, Tag::View, "bar");
            doc.commit(300., 400.);
            assert_eq!(doc.hit_test(50., 8.), bar, "{class}");
            assert_eq!(doc.hit_test(200., 8.) == bar, over_the_page, "{class}");
        }
    }
}

/// A closed strip shows nothing of its child (0 of 800 px in Chromium 159), so a press there reaches what is behind it:
/// `elementFromPoint` gives the same node in every row. The renderers write `overflow: scroll` on a `ScrollView`.
#[test]
fn an_empty_box_that_clips_gives_no_touch_to_its_child() {
    unsafe {
        for (tag, class, reaches) in [
            (Tag::View, "flat", true),
            (Tag::View, "thin", true),
            (Tag::View, "flat hidden", false),
            (Tag::View, "thin hidden", false),
            (Tag::ScrollView, "flat scroll", false),
        ] {
            let mut doc = page();
            doc.load_stylesheet(
                ".behind { width: 200px; height: 80px; flex-shrink: 0; margin-bottom: -80px }
                .flat { width: 60px; height: 0 } .thin { width: 0; height: 60px } .hidden { overflow: hidden }
                .scroll { overflow: scroll }
                .child { width: 40px; height: 20px; flex-shrink: 0 }",
            );
            let root = doc.root;
            let behind = div(&mut doc, root, Tag::View, "behind");
            let strip = div(&mut doc, root, tag, class);
            let child = div(&mut doc, strip, Tag::View, "child");
            doc.commit(300., 400.);
            let hit = doc.hit_test(10., 10.);
            let name = [(child, "child"), (behind, "behind"), (strip, "strip"), (root, "root")]
                .iter()
                .find(|(node, _)| *node == hit)
                .map_or("another node", |(_, name)| *name);
            assert_eq!(name, if reaches { "child" } else { "behind" }, "{tag:?} {class}");
        }
    }
}

#[test]
fn a_scroller_that_does_not_contain_a_box_does_not_move_it() {
    unsafe {
        for (class, y) in [("clip", 0.), ("clip on", -30.)] {
            let mut doc = page();
            let root = doc.root;
            let scroll = div(&mut doc, root, Tag::ScrollView, class);
            let bar = div(&mut doc, scroll, Tag::View, "bar");
            div(&mut doc, scroll, Tag::View, "tall");
            doc.commit(300., 400.);
            doc.set_scroll_offset(scroll, 0., 30.);
            doc.commit(300., 400.);
            assert_eq!(bounding_client_rect(bar).y, y, "{class}");
        }
    }
}

/// The `y` of the box that `path` leads to, in the layout dump and in the accessibility tree.
unsafe fn dumped_and_read(doc: &MockDoc, path: [usize; 3]) -> [f32; 2] {
    let dump: serde_json::Value = serde_json::from_str(&doc.layout_dump_json()).unwrap();
    let wanted = path.map(|i| i.to_string()).join("/");
    let nodes = dump["nodes"].as_array().unwrap();
    let node = nodes.iter().find(|n| n["path"] == wanted.as_str()).expect("the box is in the dump");
    let snapshot = build_a11y_snapshot(doc.root, 0., 0., null_mut()).unwrap();
    let read = path.iter().fold(&snapshot, |at, &i| &at.children[i]);
    [node["rect"][1].as_f64().unwrap() as f32, read.frame.y]
}

/// With every inset `auto` a box starts where it would be in the flow. The scroller's content gives
/// that place, its scrolling does not. The second value is with a scroller that contains the box.
#[test]
fn a_box_at_its_place_in_the_flow_stays_there_when_a_scroller_does_not_contain_it() {
    unsafe {
        for (class, scrolled) in [("clip", 24.), ("clip on", -6.)] {
            let mut doc = page();
            let root = doc.root;
            div(&mut doc, root, Tag::View, "lead");
            let scroll = div(&mut doc, root, Tag::ScrollView, class);
            div(&mut doc, scroll, Tag::View, "lead");
            let row = div(&mut doc, scroll, Tag::View, "row");
            let node = div(&mut doc, row, Tag::View, "auto");
            div(&mut doc, scroll, Tag::View, "tall");
            doc.commit(300., 400.);
            assert_eq!(bounding_client_rect(node).y, 24., "{class}");
            doc.set_scroll_offset(scroll, 0., 30.);
            assert_eq!(bounding_client_rect(node).y, scrolled, "{class}, scrolled");
            assert_eq!(dumped_and_read(&doc, [1, 1, 0]), [scrolled; 2], "{class}, scrolled");
            assert_eq!(doc.hit_test(10., 30.) == node, class == "clip", "{class}, scrolled");
            // Another layout does not put the offset in.
            doc.set_class_list(scroll, &format!("{class} wide"));
            doc.commit(300., 400.);
            assert_eq!(bounding_client_rect(node).y, scrolled, "{class}, wider");
        }
    }
}

#[test]
fn a_scroller_takes_a_box_in_and_lets_it_go_with_its_view_and_focus() {
    unsafe {
        let mut doc = page();
        let root = doc.root;
        div(&mut doc, root, Tag::View, "lead");
        let scroll = div(&mut doc, root, Tag::ScrollView, "clip");
        div(&mut doc, scroll, Tag::View, "lead");
        let row = div(&mut doc, scroll, Tag::View, "row");
        let node = div(&mut doc, row, Tag::View, "auto");
        div(&mut doc, scroll, Tag::View, "tall");
        doc.set_attr(node, "tabindex", Some("0"));
        doc.commit(300., 400.);
        doc.focus_node(node, false);
        doc.set_scroll_offset(scroll, 0., 30.);
        let view = MockViewId((*node).view as usize);
        for (class, y, parent) in [("clip on", -6., scroll), ("clip", 24., root), ("clip on", -6., scroll)] {
            doc.host.calls.clear();
            doc.set_class_list(scroll, class);
            doc.commit(300., 400.);
            assert_eq!(MockViewId((*node).view as usize), view, "{class}: the same view");
            assert_eq!(bounding_client_rect(node).y, y, "{class}");
            let holders: Vec<_> = doc.host.views.iter()
                .filter(|(_, state)| state.children.contains(&view)).map(|(&id, _)| id).collect();
            assert_eq!(holders, [MockViewId((*parent).view as usize)], "{class}: one host parent");
            // One insertion moves it. A removal would end its focus.
            let calls = &doc.host.calls;
            let inserts = calls.iter().filter(|c| matches!(c, HostCall::InsertChild { child, .. } if *child == view));
            assert_eq!(inserts.count(), 1, "{class}: {calls:?}");
            assert!(!calls.iter().any(|c| matches!(c, HostCall::RemoveChild { .. })), "{class}: {calls:?}");
            assert!(!calls.iter().any(|c| matches!(c, HostCall::SetFocus { .. })), "{class}: {calls:?}");
            assert_eq!(doc.input.focused, node, "{class}");
        }
    }
}

/// The nearest scroll container that contains the box around a sticky one moves it: here the page.
#[test]
fn a_sticky_box_follows_the_scroller_that_contains_the_box_around_it() {
    unsafe {
        let mut doc = page();
        let root = doc.root;
        div(&mut doc, root, Tag::View, "lead");
        let scroll = div(&mut doc, root, Tag::ScrollView, "clip");
        let panel = div(&mut doc, scroll, Tag::View, "panel");
        div(&mut doc, panel, Tag::View, "lead");
        let stick = div(&mut doc, panel, Tag::View, "stick");
        div(&mut doc, scroll, Tag::View, "tall");
        div(&mut doc, root, Tag::View, "page");
        doc.commit(300., 400.);
        let constraint = (*stick).applied.sticky.expect("a sticky constraint");
        assert_eq!((constraint.flow_y, constraint.limit_y), (12., 0.));
        for (inner, page, y) in [(0., 0., 12.), (30., 0., 12.), (30., 20., 0.)] {
            doc.set_scroll_offset(scroll, 0., inner);
            doc.set_scroll_offset(root, 0., page);
            assert_eq!(bounding_client_rect(stick).y, y, "scrolled by {inner}, the page by {page}");
        }
    }
}

/// A box that a scroller does not contain gives it nothing to scroll.
#[test]
fn a_box_that_a_scroller_does_not_contain_adds_nothing_to_its_content() {
    unsafe {
        for (class, height) in [("clip", 50.), ("clip on", 300.)] {
            let mut doc = page();
            let root = doc.root;
            let scroll = div(&mut doc, root, Tag::ScrollView, class);
            div(&mut doc, scroll, Tag::View, "panel");
            div(&mut doc, scroll, Tag::View, "fifty");
            doc.commit(300., 400.);
            assert_eq!(doc.node_scroll_metrics(scroll).0.1, height, "{class}");
        }
    }
}
