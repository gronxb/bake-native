//! A view whose place among its siblings changes stays in its window. The host ends the running
//! gesture, the focus and the scrolling of a view that leaves it (`:active { transform }` under a
//! finger does that in the middle of a press).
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
    .faded { opacity: 0.5 }
    .front { z-index: 2; position: relative }
    .back { z-index: -1; position: relative }
    .on { position: relative }
    .context { position: relative; z-index: 0; width: 300px }";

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

unsafe fn page(parent: Option<Tag>, boxes: usize) -> (Box<Doc>, *mut Node, Vec<*mut Node>) {
    let mut doc = mock_doc();
    doc.load_stylesheet(CSS);
    let mut around = doc.root;
    if let Some(tag) = parent {
        around = div(&mut doc, around, tag, if tag == Tag::View { "context" } else { "" });
    }
    let nodes = (0..boxes).map(|_| div(&mut doc, around, Tag::View, "box")).collect();
    doc.commit(300., 400.);
    (doc, around, nodes)
}

const PARENTS: [Option<Tag>; 4] = [None, Some(Tag::View), Some(Tag::ScrollView), Some(Tag::Modal)];

#[test]
fn one_view_takes_its_place_with_one_move() {
    unsafe {
        for parent in PARENTS {
            for look in ["up", "faded", "front", "back"] {
                let (mut doc, around, nodes) = page(parent, 5);
                let what = format!("{look} in {parent:?}");
                doc.set_class_list(nodes[2], &format!("box {look}"));
                assert_eq!(commit(&mut doc), (1, 0), "{what}");
                assert_order(&doc, around, &what);
                doc.set_class_list(nodes[2], "box");
                assert_eq!(commit(&mut doc), (1, 0), "{what}, back");
                assert_order(&doc, around, &what);
            }
        }
    }
}

#[test]
fn a_commit_that_leaves_the_order_alone_moves_nothing() {
    unsafe {
        let (mut doc, _, nodes) = page(Some(Tag::ScrollView), 5);
        doc.set_class_list(nodes[2], "box up");
        commit(&mut doc);
        doc.set_class_list(nodes[2], "box up faded");
        assert_eq!(commit(&mut doc), (0, 0));
        assert_eq!(commit(&mut doc), (0, 0));
    }
}

/// `order` of a wrapper also places the positioned box that is painted by the wrapper's parent.
#[test]
fn a_box_painted_above_its_wrapper_follows_it_without_leaving() {
    unsafe {
        let (mut doc, around, nodes) = page(Some(Tag::View), 3);
        for &wrapper in &nodes[..2] {
            div(&mut doc, wrapper, Tag::View, "box on");
        }
        commit(&mut doc);
        assert_order(&doc, around, "at first");
        doc.load_stylesheet(&format!("{CSS} .later {{ order: 2 }}"));
        commit(&mut doc);
        doc.set_class_list(nodes[0], "box later");
        assert_eq!(commit(&mut doc).1, 0);
        assert_order(&doc, around, "after order");
    }
}

/// `z-index` in a plain wrapper lifts the box out of it, into another host view.
#[test]
fn a_box_lifted_into_another_parent_never_leaves_the_window() {
    unsafe {
        let (mut doc, around, nodes) = page(Some(Tag::View), 3);
        let inner = div(&mut doc, nodes[1], Tag::View, "box");
        commit(&mut doc);
        // No removal: UIKit and Android take a view over from another parent in the same window, so the
        // running gesture, focus and scrolling stay (`PressedLookTests`, `BakePaintPlaceTest`).
        for _ in 0..2 {
            doc.set_class_list(inner, "box front");
            assert_eq!(commit(&mut doc), (1, 0));
            assert_order(&doc, around, "lifted");
            assert_order(&doc, nodes[1], "left");
            doc.set_class_list(inner, "box");
            assert_eq!(commit(&mut doc), (1, 0));
            assert_order(&doc, around, "left");
            assert_order(&doc, nodes[1], "back");
        }
    }
}

/// The pressed look of a fixed button may change its `z-index`. The press goes on.
#[test]
fn a_fixed_box_takes_its_place_with_one_move() {
    unsafe {
        let (mut doc, around, nodes) = page(None, 3);
        doc.load_stylesheet(&format!("{CSS} .fixed {{ position: fixed }} .top {{ z-index: 3 }}"));
        doc.set_class_list(nodes[0], "box fixed");
        commit(&mut doc);
        for class in ["box fixed top", "box fixed"] {
            doc.set_class_list(nodes[1], "box fixed");
            commit(&mut doc);
            doc.set_class_list(nodes[0], class);
            assert_eq!(commit(&mut doc), (1, 0), "{class}");
            assert_order(&doc, around, class);
        }
    }
}

/// A host that keeps fixed boxes in a layer takes the box there and back itself (`PaintPlaceInLayerTests`).
#[test]
fn a_box_that_becomes_fixed_or_stops_never_leaves_the_window() {
    unsafe {
        let (mut doc, around, nodes) = page(None, 3);
        doc.load_stylesheet(&format!("{CSS} .fixed {{ position: fixed }}"));
        let steps = [
            ("box fixed", 1), ("box", 1), ("box fixed", 1), ("box front", 1), ("box fixed", 1),
            // The place in the paint order is the same.
            ("box on", 0), ("box fixed", 0), ("box on", 0),
            ("box front", 1), ("box fixed", 1), ("box", 1),
        ];
        let mut got = vec![];
        for (class, _) in steps {
            doc.set_class_list(nodes[0], class);
            got.push((class, commit(&mut doc)));
            assert_order(&doc, around, class);
        }
        assert_eq!(got, steps.map(|(class, moves)| (class, (moves, 0))));
    }
}

/// `order` of a wrapper places everything that is painted out of it: a box, and a box out of that box.
/// Only a custom view owns the slots of its children, so a box painted out of a wrapper in there is
/// removed and inserted. The row of a list keeps its own order.
#[test]
fn order_of_a_wrapper_moves_the_boxes_painted_out_of_it() {
    unsafe {
        for (between, expected) in [(None, (3, 0)), (Some(Tag::List), (2, 0)), (Some(Tag::Custom), (2, 1))] {
            let (mut doc, around, nodes) = page(Some(Tag::View), 3);
            doc.load_stylesheet(&format!("{CSS} .later {{ order: 2 }}"));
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
            let what = format!("{between:?}");
            let lifted = |n: *mut Node| doc.host.views[&MockViewId((*owner).view as usize)].children
                .contains(&MockViewId((*n).view as usize));
            assert!(lifted(outer) && lifted(inner), "{what}: both are painted by the owner");
            doc.set_class_list(nodes[0], "box later");
            doc.host.calls.clear();
            let stats = doc.commit(300., 400.);
            let of = |f: fn(&HostCall) -> bool| doc.host.calls.iter().filter(|c| f(c)).count();
            let got = (of(|c| matches!(c, HostCall::InsertChild { .. })), of(|c| matches!(c, HostCall::RemoveChild { .. })));
            println!("{what}: {got:?}, host_calls {} of {} {:?}", stats.host_calls, doc.host.calls.len(), doc.host.calls);
            assert_order(&doc, around, &what);
            assert_order(&doc, owner, &what);
            assert_eq!(got, expected, "{what}");
        }
    }
}

/// The wrapper gets another `order` while the box painted out of it gets another host view, in one commit.
#[test]
fn a_box_gets_another_parent_while_its_wrapper_gets_another_order() {
    unsafe {
        let (mut doc, around, nodes) = page(Some(Tag::View), 3);
        doc.load_stylesheet(&format!("{CSS} .later {{ order: 2 }}"));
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

/// A fixed box in a scroll view is painted by the root, over everything between. Its new place is in the
/// same commit as the new `order` of its wrapper.
#[test]
fn order_of_a_wrapper_in_a_scroll_view_moves_its_fixed_box_in_the_root_at_once() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(&format!("{CSS} .fixed {{ position: fixed }} .later {{ order: 2 }}"));
        let root = doc.root;
        let scroll = div(&mut doc, root, Tag::ScrollView, "box");
        let wrappers = [(); 2].map(|_| div(&mut doc, scroll, Tag::View, "box"));
        let fixed = wrappers.map(|w| div(&mut doc, w, Tag::View, "box fixed"));
        commit(&mut doc);
        let nodes = [scroll, fixed[0], fixed[1]];
        assert_eq!(places(&doc, root, &nodes), [0, 1, 2]);
        for (class, order) in [("box later", [0, 2, 1]), ("box", [0, 1, 2])] {
            doc.set_class_list(wrappers[0], class);
            assert_eq!(commit(&mut doc).1, 0, "{class}");
            assert_order(&doc, root, class);
            assert_eq!(places(&doc, root, &nodes), order, "{class}");
        }
    }
}

/// An overlay leaves and enters the host's layer when it opens and closes. While it is open, a change
/// of the stack below it does not take it out: a field in it keeps its focus.
#[test]
fn an_open_overlay_stays_when_the_one_below_closes() {
    unsafe {
        for parent in [None, Some(Tag::View), Some(Tag::ScrollView)] {
            let (mut doc, around, nodes) = page(parent, 3);
            let what = format!("{parent:?}");
            doc.show_modal(nodes[0]);
            doc.show_modal(nodes[1]);
            commit(&mut doc);
            assert_order(&doc, around, &format!("{what}, both open"));
            doc.hide_overlay(nodes[0]);
            doc.host.calls.clear();
            doc.commit(300., 400.);
            assert_order(&doc, around, &format!("{what}, one open"));
            assert_eq!(places(&doc, around, &nodes), [0, 2, 1], "{what}");
            let upper = MockViewId((*nodes[1]).view as usize);
            let out = doc.host.calls.iter()
                .any(|c| matches!(c, HostCall::RemoveChild { child, .. } if *child == upper));
            assert!(!out, "{what}: the open overlay was taken out");
        }
    }
}

/// The host's children as positions in `nodes`.
unsafe fn places(doc: &Doc, parent: *mut Node, nodes: &[*mut Node]) -> Vec<usize> {
    doc.host.views[&MockViewId((*parent).view as usize)].children.iter()
        .map(|c| nodes.iter().position(|&n| (*n).view as usize == c.0).unwrap()).collect()
}

/// Random looks, new boxes, gone ones and a lifted one, several in one commit. The host ends in the order the
/// core paints and hits in, which is the order of a page built at once in that state, and a box that stays is
/// never removed.
#[test]
fn moves_end_in_the_order_of_a_page_built_at_once() {
    let mut seed = 0x711u64;
    let mut next = |n: usize| {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        (seed % n as u64) as usize
    };
    // Commits with several changed places among more unchanged ones, and with something else as well.
    let (mut several, mut with_new, mut with_gone, mut with_lifted) = (0, 0, 0, 0);
    unsafe {
        for parent in PARENTS {
            for _ in 0..60 {
                let boxes = 3 + next(10);
                let (mut doc, around, mut nodes) = page(parent, boxes);
                // A box in a wrapper that never changes is painted, and moves, among the others.
                let wrapper = div(&mut doc, around, Tag::View, "box");
                nodes.push(div(&mut doc, wrapper, Tag::View, "box front"));
                nodes.push(wrapper);
                let mut classes = vec!["box".to_string(); boxes + 2];
                classes[boxes] = "box front".into();
                commit(&mut doc);
                for step in 0..12 {
                    let looks: Vec<_> = (0..next(5)).map(|_| {
                        (next(boxes), ["", "up", "faded", "front", "back", "up front"][next(6)])
                    }).collect();
                    let new = (next(3) == 0).then(|| (next(boxes), ["box", "box up", "box back"][next(3)]));
                    let lifted = (next(4) == 0).then(|| ["front", "back", "front up"][next(3)]);
                    // The last box that was put in goes again.
                    let gone = next(3) == 0 && nodes.len() > boxes + 2;
                    for &(at, look) in &looks {
                        classes[at] = format!("box {look}");
                        doc.set_class_list(nodes[at], &classes[at]);
                    }
                    if let Some((before, class)) = new {
                        let n = doc.create_node(Tag::View);
                        doc.set_class_list(n, class);
                        doc.insert_node(around, n, nodes[before]);
                        nodes.push(n);
                        classes.push(class.into());
                    }
                    if let Some(look) = lifted {
                        classes[boxes] = format!("box {look}");
                        doc.set_class_list(nodes[boxes], &classes[boxes]);
                    }
                    if gone {
                        classes.remove(boxes + 2);
                        let n = nodes.remove(boxes + 2);
                        doc.remove_node(around, n);
                    }
                    let (inserted, removed) = commit(&mut doc);
                    let what = format!("step {step} in {parent:?}");
                    assert_order(&doc, around, &what);
                    assert_eq!(removed, 0, "{what}");
                    let shown = places(&doc, around, &nodes);
                    assert_eq!(shown, built_at_once(parent, around, &nodes, &classes, boxes), "{what}");
                    several += usize::from(inserted > 1 && 2 * inserted <= shown.len());
                    with_new += usize::from(inserted > 1 && new.is_some());
                    with_gone += usize::from(inserted > 0 && gone);
                    with_lifted += usize::from(inserted > 1 && lifted.is_some());
                }
            }
        }
    }
    let reached = [several, with_new, with_gone, with_lifted];
    assert!(reached.iter().all(|&n| n > 50), "several moves, a new box, a gone one, a lifted one: {reached:?}");
}

/// The places in a new page with the same boxes in the same tree. The box at `lifted` is in the wrapper after it.
unsafe fn built_at_once(
    parent: Option<Tag>, around: *mut Node, nodes: &[*mut Node], classes: &[String], lifted: usize,
) -> Vec<usize> {
    let (mut fresh, target, _) = page(parent, 0);
    let mut copies = vec![null_mut(); nodes.len()];
    for &child in &(*around).children {
        let at = nodes.iter().position(|&n| n == child).unwrap();
        copies[at] = div(&mut fresh, target, Tag::View, &classes[at]);
        if at == lifted + 1 {
            copies[lifted] = div(&mut fresh, copies[at], Tag::View, &classes[lifted]);
        }
    }
    fresh.commit(300., 400.);
    places(&fresh, target, &copies)
}
