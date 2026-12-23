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
    doc.host.moves_children = true;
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

/// A host that cannot move children still gets a removal and an insertion.
#[test]
fn a_host_without_moves_reattaches() {
    unsafe {
        let (mut doc, around, nodes) = page(None, 5);
        doc.host.moves_children = false;
        doc.set_class_list(nodes[2], "box up");
        assert_eq!(commit(&mut doc), (1, 1));
        assert_order(&doc, around, "reattached");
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

/// `z-index` in a plain wrapper lifts the box out of it. Another parent is a removal and an insertion.
#[test]
fn another_parent_is_no_move() {
    unsafe {
        let (mut doc, around, nodes) = page(Some(Tag::View), 3);
        let inner = div(&mut doc, nodes[1], Tag::View, "box");
        commit(&mut doc);
        doc.set_class_list(inner, "box front");
        assert_eq!(commit(&mut doc), (1, 1));
        assert_order(&doc, around, "lifted");
        assert_order(&doc, nodes[1], "left");
        doc.set_class_list(inner, "box");
        assert_eq!(commit(&mut doc), (1, 1));
        assert_order(&doc, around, "left");
        assert_order(&doc, nodes[1], "back");
    }
}

/// A fixed box may be in a layer of the host, which is another parent as well.
#[test]
fn a_fixed_box_is_no_move() {
    unsafe {
        let (mut doc, around, nodes) = page(None, 3);
        doc.load_stylesheet(&format!("{CSS} .fixed {{ position: fixed }} .top {{ z-index: 3 }}"));
        doc.set_class_list(nodes[0], "box fixed");
        commit(&mut doc);
        doc.set_class_list(nodes[0], "box fixed top");
        assert_eq!(commit(&mut doc), (1, 1));
        assert_order(&doc, around, "fixed");
    }
}

/// Also when the box is fixed only before or only after the commit.
#[test]
fn a_box_that_becomes_fixed_or_stops_is_no_move() {
    unsafe {
        let (mut doc, around, nodes) = page(None, 3);
        doc.load_stylesheet(&format!("{CSS} .fixed {{ position: fixed }}"));
        for class in ["box fixed", "box", "box fixed", "box front", "box fixed", "box on"] {
            doc.set_class_list(nodes[0], class);
            let (inserted, removed) = commit(&mut doc);
            assert_eq!(inserted, removed, "{class}");
            assert_order(&doc, around, class);
        }
        // From fixed to relative the place was the same, so nothing was asked. The next change is a move.
        doc.set_class_list(nodes[0], "box front");
        assert_eq!(commit(&mut doc), (1, 0));
        doc.set_class_list(nodes[0], "box fixed");
        assert_eq!(commit(&mut doc), (1, 1));
        doc.set_class_list(nodes[0], "box");
        assert_eq!(commit(&mut doc), (1, 1));
        assert_order(&doc, around, "static");
    }
}

/// An overlay leaves and enters the host's layer when it opens and closes. While it is open, a change
/// of the stack below it takes nothing out of a host that moves: a field in it keeps its focus. A host
/// that does not move takes it out and puts it back. Both end in the same order.
#[test]
fn an_open_overlay_stays_when_the_one_below_closes() {
    unsafe {
        for parent in [None, Some(Tag::View), Some(Tag::ScrollView)] {
            for moves in [true, false] {
                let (mut doc, around, nodes) = page(parent, 3);
                doc.host.moves_children = moves;
                let what = format!("{parent:?}, moves: {moves}");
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
                assert_eq!(out, !moves, "{what}: the open overlay was taken out");
            }
        }
    }
}

/// The host's children as positions in `nodes`.
unsafe fn places(doc: &Doc, parent: *mut Node, nodes: &[*mut Node]) -> Vec<usize> {
    doc.host.views[&MockViewId((*parent).view as usize)].children.iter()
        .map(|c| nodes.iter().position(|&n| (*n).view as usize == c.0).unwrap()).collect()
}

/// Random looks, new boxes, gone ones and a lifted one, several in one commit, on a host that moves and on one that
/// removes and inserts. Both end in the order the core paints and hits in, and the first host never
/// removes a box that stays.
#[test]
fn moves_end_in_the_same_order_as_removals_and_insertions() {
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
                let mut docs = [page(parent, boxes), page(parent, boxes)];
                docs[1].0.host.moves_children = false;
                // A box in a wrapper that never changes is painted, and moves, among the others.
                for (doc, around, nodes) in &mut docs {
                    let wrapper = div(doc, *around, Tag::View, "box");
                    nodes.push(div(doc, wrapper, Tag::View, "box front"));
                    nodes.push(wrapper);
                    commit(doc);
                }
                for step in 0..12 {
                    let looks: Vec<_> = (0..next(5)).map(|_| {
                        (next(boxes), ["", "up", "faded", "front", "back", "up front"][next(6)])
                    }).collect();
                    let new = (next(3) == 0).then(|| (next(boxes), ["box", "box up", "box back"][next(3)]));
                    let lifted = (next(4) == 0).then(|| ["front", "back", "front up"][next(3)]);
                    // The last box that was put in goes again.
                    let gone = next(3) == 0 && docs[0].2.len() > boxes + 2;
                    let mut removed = [0; 2];
                    for (i, (doc, around, nodes)) in docs.iter_mut().enumerate() {
                        for &(at, look) in &looks {
                            doc.set_class_list(nodes[at], &format!("box {look}"));
                        }
                        if let Some((before, class)) = new {
                            let n = doc.create_node(Tag::View);
                            doc.set_class_list(n, class);
                            doc.insert_node(*around, n, nodes[before]);
                            nodes.push(n);
                        }
                        if let Some(look) = lifted {
                            doc.set_class_list(nodes[boxes], &format!("box {look}"));
                        }
                        if gone {
                            let n = nodes.remove(boxes + 2);
                            doc.remove_node(*around, n);
                        }
                        removed[i] = commit(doc).1;
                        assert_order(doc, *around, &format!("step {step} in {parent:?}, host {i}"));
                    }
                    assert_eq!(removed[0], 0, "step {step} in {parent:?}");
                    let [a, b] = [&docs[0], &docs[1]].map(|(doc, around, nodes)| places(doc, *around, nodes));
                    assert_eq!(a, b, "step {step} in {parent:?}");
                    several += usize::from(removed[1] > 1 && 2 * removed[1] <= a.len());
                    with_new += usize::from(removed[1] > 0 && new.is_some());
                    with_gone += usize::from(removed[1] > 0 && gone);
                    with_lifted += usize::from(removed[1] > 1 && lifted.is_some());
                }
            }
        }
    }
    let reached = [several, with_new, with_gone, with_lifted];
    assert!(reached.iter().all(|&n| n > 50), "several moves, a new box, a gone one, a lifted one: {reached:?}");
}
