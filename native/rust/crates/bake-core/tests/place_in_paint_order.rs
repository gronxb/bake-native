//! `order` of a wrapper also places the boxes that are painted out of it. They follow in the same commit
//! and stay in their window: the host ends the gesture, the focus and the scrolling of a view that leaves.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::events::paint_children;
use bake_core::node::Node;
use bake_core::tags::Tag;
use bake_host::{HostCall, MockViewId};
use std::ptr::null_mut;
use support::{mock_doc, MockDoc as Doc};

const CSS: &str = "body { margin: 0 }
    .box { width: 100px; height: 40px }
    .up { transform: translateY(1px) }
    .front { z-index: 2; position: relative }
    .on { position: relative }
    .fixed { position: fixed }
    .out { position: absolute; top: 0; left: 0 }
    .column { display: flex; flex-direction: column }
    .block { display: block }
    .later { order: 2 }
    .context { position: relative; z-index: 0; width: 300px; display: flex; flex-direction: column }";

unsafe fn div(doc: &mut Doc, parent: *mut Node, tag: Tag, class: &str) -> *mut Node {
    let n = doc.create_node(tag);
    doc.set_class_list(n, class);
    doc.insert_node(parent, n, null_mut());
    n
}

/// What the host was asked to do with its tree in one commit: (insertions and moves, removals).
unsafe fn commit(doc: &mut Doc) -> (usize, usize) {
    doc.host.calls.clear();
    doc.commit(300., 400.);
    let count = |f: fn(&HostCall) -> bool| doc.host.calls.iter().filter(|c| f(c)).count();
    (count(|c| matches!(c, HostCall::InsertChild { .. })), count(|c| matches!(c, HostCall::RemoveChild { .. })))
}

unsafe fn assert_order(doc: &Doc, parent: *mut Node, what: &str) {
    let host: Vec<_> = doc.host.views[&MockViewId((*parent).view as usize)].children.iter().map(|c| c.0).collect();
    let core: Vec<_> = paint_children(parent, &doc.overlays).iter().map(|&n| (*n).view as usize).collect();
    assert_eq!(host, core, "{what}");
}

/// The host's children as positions in `nodes`.
unsafe fn places(doc: &Doc, parent: *mut Node, nodes: &[*mut Node]) -> Vec<usize> {
    doc.host.views[&MockViewId((*parent).view as usize)].children.iter()
        .map(|c| nodes.iter().position(|&n| (*n).view as usize == c.0).unwrap()).collect()
}

/// `boxes` boxes in a stacking context, which is a `tag`.
unsafe fn page(tag: Tag, boxes: usize) -> (Box<Doc>, *mut Node, Vec<*mut Node>) {
    let mut doc = mock_doc();
    doc.load_stylesheet(CSS);
    let root = doc.root;
    let around = div(&mut doc, root, tag, "context");
    let nodes = (0..boxes).map(|_| div(&mut doc, around, Tag::View, "box")).collect();
    doc.commit(300., 400.);
    (doc, around, nodes)
}

/// A box that stays inside the wrapper keeps its place in there, so only the wrapper moves, and with it a
/// list, which is painted out of it. Only a custom view owns the slots of its children, so what it paints
/// is removed and inserted.
#[test]
fn order_of_a_wrapper_moves_the_boxes_painted_out_of_it() {
    unsafe {
        for (outside, between, expected, expected_plain) in [
            (Tag::View, None, (3, 0), (1, 0)),
            (Tag::View, Some(Tag::List), (2, 0), (1, 0)),
            (Tag::View, Some(Tag::Custom), (1, 0), (1, 0)),
            (Tag::Custom, None, (3, 3), (1, 1)),
        ] {
            let (mut doc, around, nodes) = page(outside, 3);
            let mut inside = nodes[0];
            let mut owner = around;
            if let Some(tag) = between {
                owner = div(&mut doc, inside, tag, "box");
                inside = div(&mut doc, owner, Tag::View, "box");
                if tag == Tag::List {
                    owner = inside;
                    inside = div(&mut doc, inside, Tag::View, "box");
                }
            }
            let outer = div(&mut doc, inside, Tag::View, "box on");
            let inner = div(&mut doc, if between.is_none() { outer } else { inside }, Tag::View, "box front");
            commit(&mut doc);
            let what = format!("{between:?} in {outside:?}");
            let lifted = |n: *mut Node| doc.host.views[&MockViewId((*owner).view as usize)].children
                .contains(&MockViewId((*n).view as usize));
            assert!(lifted(outer) && lifted(inner), "{what}: both are painted by the owner");
            // What the mock records and `host_calls` does not count is the same in every commit. A wrapper
            // without such boxes shows it, so an uncounted removal cannot hide.
            let mut change = |node: *mut Node, class: &str| {
                doc.set_class_list(node, class);
                doc.host.calls.clear();
                let counted = doc.commit(300., 400.).host_calls as i64;
                let of = |f: fn(&HostCall) -> bool| doc.host.calls.iter().filter(|c| f(c)).count();
                let moves = (of(|c| matches!(c, HostCall::InsertChild { .. })), of(|c| matches!(c, HostCall::RemoveChild { .. })));
                (moves, doc.host.calls.len() as i64 - counted)
            };
            let (moves, uncounted) = change(nodes[0], "box later");
            let (plain, uncounted_plain) = change(nodes[1], "box later");
            assert_order(&doc, around, &what);
            assert_order(&doc, owner, &what);
            assert_eq!((moves, plain), (expected, expected_plain), "{what}");
            assert_eq!(uncounted, uncounted_plain, "{what}: `host_calls` counts every removal");
        }
    }
}

/// Both changes in one commit: the box is moved once, to its new parent.
#[test]
fn a_box_gets_another_parent_while_its_wrapper_gets_another_order() {
    unsafe {
        let (mut doc, around, nodes) = page(Tag::View, 3);
        let middle = div(&mut doc, nodes[0], Tag::View, "box");
        let inner = div(&mut doc, middle, Tag::View, "box front");
        let other = div(&mut doc, nodes[1], Tag::View, "box front");
        commit(&mut doc);
        let holds = |doc: &Doc, parent: *mut Node| doc.host.views[&MockViewId((*parent).view as usize)].children
            .contains(&MockViewId((*inner).view as usize));
        assert!(holds(&doc, around), "at first");
        for turn in 0..2 {
            for (wrapper, look, parent) in [("box later", "box up", middle), ("box", "box", around)] {
                doc.set_class_list(nodes[0], wrapper);
                doc.set_class_list(middle, look);
                let what = format!("{wrapper}, turn {turn}");
                assert_eq!(commit(&mut doc).1, 0, "{what}");
                assert!(holds(&doc, parent), "{what}");
                for parent in [around, nodes[0], middle] {
                    assert_order(&doc, parent, &what);
                }
                let moved = doc.host.calls.iter()
                    .filter(|c| matches!(c, HostCall::InsertChild { child, .. } if child.0 == (*inner).view as usize));
                assert_eq!(moved.count(), 1, "{what}");
            }
        }
        assert_eq!(places(&doc, around, &[nodes[0], nodes[1], nodes[2], inner, other]), [0, 1, 2, 3, 4]);
    }
}

/// `order` of a wrapper counts in the scroller, not only among the children of the root, which paints the
/// box. It means nothing in a block.
#[test]
fn order_of_a_wrapper_in_a_scroll_view_moves_its_fixed_box_in_the_root_at_once() {
    unsafe {
        for (scroller, wrapper, look, later) in [
            ("box column", "box", "box fixed", [0, 2, 1]),
            ("box column", "box", "box fixed front", [0, 2, 1]),
            ("box block", "box", "box fixed", [0, 1, 2]),
        ] {
            let mut doc = mock_doc();
            doc.load_stylesheet(CSS);
            let root = doc.root;
            let scroll = div(&mut doc, root, Tag::ScrollView, scroller);
            let wrappers = [(); 2].map(|_| div(&mut doc, scroll, Tag::View, wrapper));
            let fixed = wrappers.map(|w| div(&mut doc, w, Tag::View, look));
            commit(&mut doc);
            let nodes = [scroll, fixed[0], fixed[1]];
            assert_eq!(places(&doc, root, &nodes), [0, 1, 2]);
            for (order, places_now) in [("later", later), ("", [0, 1, 2])] {
                doc.set_class_list(wrappers[0], &format!("{wrapper} {order}"));
                let what = format!("{scroller}, {look}, {order}");
                assert_eq!(commit(&mut doc).1, 0, "{what}");
                assert_order(&doc, root, &what);
                assert_eq!(places(&doc, root, &nodes), places_now, "{what}");
            }
        }
    }
}

#[test]
fn order_counts_in_every_flex_box_between_a_box_and_the_one_that_paints_it() {
    unsafe {
        for look in ["box on", "box front"] {
            let (mut doc, around, nodes) = page(Tag::View, 2);
            doc.set_class_list(nodes[0], "box column");
            let wrappers = [(); 2].map(|_| div(&mut doc, nodes[0], Tag::View, "box column"));
            // Two boxes in each wrapper, each in its own flex item.
            let items = [0, 0, 1, 1].map(|w: usize| div(&mut doc, wrappers[w], Tag::View, "box"));
            let boxes = items.map(|item| div(&mut doc, item, Tag::View, look));
            commit(&mut doc);
            for turn in 0..2 {
                for (wrapper, item, expected) in [
                    ("later", "", [2, 3, 0, 1]),
                    ("later", "later", [2, 3, 1, 0]),
                    ("", "later", [1, 0, 2, 3]),
                    ("", "", [0, 1, 2, 3]),
                ] {
                    doc.set_class_list(wrappers[0], &format!("box column {wrapper}"));
                    doc.set_class_list(items[0], &format!("box {item}"));
                    let what = format!("{look}, wrapper {wrapper}, item {item}, turn {turn}");
                    assert_eq!(commit(&mut doc).1, 0, "{what}");
                    assert_order(&doc, around, &what);
                    let all: Vec<_> = nodes.iter().chain(&boxes).copied().collect();
                    let got: Vec<_> = places(&doc, around, &all).into_iter().filter(|&i| i >= 2).map(|i| i - 2).collect();
                    assert_eq!(got, expected, "{what}");
                }
            }
        }
    }
}

/// A box out of the flow is painted as with `order: 0` (CSS Flexbox 1 §5.4.1).
#[test]
fn order_of_a_positioned_wrapper_that_is_out_of_the_flow_changes_nothing() {
    unsafe {
        let (mut doc, around, _) = page(Tag::View, 0);
        let wrappers = [(); 2].map(|_| div(&mut doc, around, Tag::View, "box out"));
        for wrapper in wrappers { div(&mut doc, wrapper, Tag::View, "box out"); }
        commit(&mut doc);
        for class in ["box out later", "box out"] {
            doc.set_class_list(wrappers[0], class);
            commit(&mut doc);
            assert_eq!(places(&doc, around, &wrappers), [0, 1], "{class}");
        }
    }
}

/// The last box that loses its `order` puts the layout back in document order, as the paint order.
#[test]
fn the_layout_goes_back_when_no_box_has_an_order_any_more() {
    unsafe {
        let one = [("box later", "box", [80., 0., 40.]), ("box", "box", [0., 40., 80.])];
        // Two boxes have an `order` and go back one after the other.
        let two = [
            ("box later", "box later", [40., 80., 0.]),
            ("box", "box later", [0., 80., 40.]),
            ("box", "box", [0., 40., 80.]),
        ];
        for steps in [&one[..], &two[..]] {
            let (mut doc, _, nodes) = page(Tag::View, 3);
            for turn in 0..2 {
                for (first, second, tops) in steps {
                    doc.set_class_list(nodes[0], first);
                    doc.set_class_list(nodes[1], second);
                    doc.commit(300., 400.);
                    let got = [0, 1, 2].map(|i| doc.node_rect(nodes[i]).y);
                    assert_eq!(got, *tops, "{first}, {second}, turn {turn}");
                }
            }
        }
    }
}

#[test]
fn the_layout_goes_back_when_a_media_query_with_an_order_ends() {
    unsafe {
        let (mut doc, _, nodes) = page(Tag::View, 3);
        doc.load_stylesheet("@media (min-width: 350px) { .wide { order: 2 } }");
        doc.set_class_list(nodes[0], "box wide");
        for (width, tops) in [(400., [80., 0., 40.]), (300., [0., 40., 80.]), (400., [80., 0., 40.]), (300., [0., 40., 80.])] {
            doc.commit(width, 400.);
            let got = [0, 1, 2].map(|i| doc.node_rect(nodes[i]).y);
            assert_eq!(got, tops, "{width}");
        }
    }
}
