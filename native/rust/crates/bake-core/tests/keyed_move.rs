//! `insert_node` on a mounted node is the DOM's `moveBefore`: the node keeps its view and the state
//! of that view. Under the same parent the host only gets a new order. Under another parent the view
//! is detached and attached in one commit, and gets its focus back at the end of it.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::{node::Node, tags::Tag};
use bake_host::{HostCall, MockViewId};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

unsafe fn child(doc: &mut MockDoc, parent: *mut Node, class: &str) -> *mut Node {
    let node = doc.create_node(Tag::View);
    doc.set_class_list(node, class);
    doc.insert_node(parent, node, null_mut());
    node
}

/// Two mounted boxes, `rows` rows in the first one, and no recorded calls.
unsafe fn page(css: &str, rows: usize) -> (Box<MockDoc>, [*mut Node; 2], Vec<*mut Node>) {
    let mut doc = mock_doc();
    doc.load_stylesheet(".row { width: 40px; height: 20px }");
    doc.load_stylesheet(css);
    let root = doc.root;
    let boxes = [child(&mut doc, root, "box"), child(&mut doc, root, "box")];
    let rows = (0..rows).map(|_| child(&mut doc, boxes[0], "row")).collect();
    doc.commit(320., 480.);
    doc.host.calls.clear();
    (doc, boxes, rows)
}

fn view(node: *mut Node) -> MockViewId {
    MockViewId(unsafe { (*node).view as usize })
}

/// The commit's insertions and removals, after checking the host order of `parent`.
unsafe fn commit(doc: &mut MockDoc, parent: *mut Node) -> (usize, usize) {
    doc.commit(320., 480.);
    let expected: Vec<_> = (*parent).children.iter().map(|&c| view(c)).collect();
    assert_eq!(doc.host.views[&view(parent)].children, expected);
    let count = |f: fn(&HostCall) -> bool| doc.host.calls.iter().filter(|c| f(c)).count();
    let result = (
        count(|c| matches!(c, HostCall::InsertChild { .. })),
        count(|c| matches!(c, HostCall::RemoveChild { .. })),
    );
    assert_eq!(count(|c| matches!(c, HostCall::CreateView { .. })), 0);
    doc.host.calls.clear();
    result
}

#[test]
fn one_moved_row_is_one_host_call_in_a_short_and_a_long_parent() {
    for len in [3, 1000] {
        unsafe {
            let (mut doc, [list, _], rows) = page("", len);
            let [first, middle, last] = [rows[0], rows[len / 2], rows[len - 1]];
            for (row, before) in [(last, first), (first, null_mut()), (middle, last), (first, middle)] {
                doc.insert_node(list, row, before);
                assert_eq!(commit(&mut doc, list), (1, 0), "{len} rows");
            }
        }
    }
}

#[test]
fn a_reversed_list_sends_each_row_at_most_once() {
    unsafe {
        let (mut doc, [list, _], rows) = page("", 1000);
        for &row in rows.iter().rev().skip(1) {
            doc.insert_node(list, row, null_mut());
        }
        assert_eq!(commit(&mut doc, list), (999, 0));
    }
}

#[test]
fn moves_mix_with_new_removed_and_hidden_rows() {
    unsafe {
        let (mut doc, [list, _], rows) = page(".hide { display: none }", 6);
        doc.insert_node(list, rows[4], rows[1]);
        doc.insert_node(list, rows[2], null_mut());
        doc.remove_node(list, rows[3]);
        let new = doc.create_node(Tag::View);
        doc.set_class_list(new, "row");
        doc.insert_node(list, new, rows[5]);
        doc.commit(320., 480.);
        let order = [rows[0], rows[4], rows[1], new, rows[5], rows[2]].map(view);
        assert_eq!(doc.host.views[&view(list)].children, order);
        // A row that is moved and hidden in one commit leaves the host, and comes back in place.
        doc.insert_node(list, rows[5], rows[0]);
        doc.set_class_list(rows[5], "row hide");
        doc.commit(320., 480.);
        assert!(!doc.host.views[&view(list)].children.contains(&view(rows[5])));
        doc.host.calls.clear();
        doc.set_class_list(rows[5], "row");
        assert_eq!(commit(&mut doc, list), (1, 0));
    }
}

#[test]
fn a_scroll_container_reorders_and_a_list_binds_its_slots_again() {
    unsafe {
        for (tag, removals) in [(Tag::ScrollView, 0), (Tag::List, 1)] {
            let mut doc = mock_doc();
            let parent = doc.create_node(tag);
            doc.insert_node(doc.root, parent, null_mut());
            let rows = [(); 3].map(|_| child(&mut doc, parent, ""));
            doc.commit(320., 480.);
            doc.host.calls.clear();
            doc.insert_node(parent, rows[2], rows[0]);
            assert_eq!(commit(&mut doc, parent), (1, removals), "{tag:?}");
        }
    }
}

#[test]
fn views_lifted_out_of_a_moved_row_move_with_it() {
    unsafe {
        let (mut doc, [list, _], rows) = page(".up { position: relative; z-index: 1 }", 3);
        let up = [rows[0], rows[2]].map(|row| child(&mut doc, row, "up"));
        doc.commit(320., 480.);
        let host = (*up[0]).applied.lifted.expect("the child is lifted").0;
        let order = |doc: &MockDoc| {
            let children = &doc.host.views[&view(host)].children;
            up.map(|node| children.iter().position(|&c| c == view(node)).unwrap())
        };
        assert!(order(&doc)[0] < order(&doc)[1]);
        doc.host.calls.clear();
        doc.insert_node(list, rows[0], null_mut());
        doc.commit(320., 480.);
        assert!(order(&doc)[0] > order(&doc)[1]);
        assert!(!doc.host.calls.iter().any(|c| matches!(c, HostCall::RemoveChild { .. })));
    }
}

#[test]
fn the_focused_view_keeps_its_focus_under_the_same_and_another_parent() {
    unsafe {
        let (mut doc, [list, other], rows) = page("", 3);
        let field = child(&mut doc, rows[2], "row");
        doc.set_attr(field, "tabindex", Some("0"));
        doc.commit(320., 480.);
        doc.focus_node(field, false);
        doc.commit(320., 480.);
        let focus = |doc: &mut MockDoc| {
            doc.commit(320., 480.);
            let calls = std::mem::take(&mut doc.host.calls);
            assert_eq!(doc.input.focused, field);
            let at = |f: &dyn Fn(&HostCall) -> bool| calls.iter().rposition(f);
            let set: Vec<_> = calls
                .iter()
                .filter_map(|c| match c {
                    HostCall::SetFocus { view, focused } => Some((*view, *focused)),
                    _ => None,
                })
                .collect();
            let after = at(&|c| matches!(c, HostCall::SetFocus { .. }))
                > at(&|c| matches!(c, HostCall::InsertChild { .. }));
            (set, after)
        };
        doc.host.calls.clear();
        // The node stays connected: one insertion, no removal, and no call to the field at all, so
        // the platform keeps its focus, selection and keyboard.
        doc.insert_node(list, rows[2], rows[0]);
        assert_eq!(commit(&mut doc, list), (1, 0));
        assert_eq!(doc.input.focused, field);
        doc.insert_node(list, rows[2], null_mut());
        doc.commit(320., 480.);
        let touched = |c: &HostCall| format!("{c:?}").contains(&format!("{:?}", view(field)));
        assert!(!doc.host.calls.iter().any(touched), "{:?}", doc.host.calls);
        assert_eq!(focus(&mut doc).0, [], "the same parent leaves the focus alone");
        doc.insert_node(other, rows[2], null_mut());
        assert_eq!(focus(&mut doc), (vec![(view(field), true)], true));
        doc.insert_node(list, rows[1], null_mut());
        doc.insert_node(other, rows[1], null_mut());
        assert_eq!(focus(&mut doc).0, [], "another row does not touch the focus");
    }
}

#[test]
fn a_moved_row_continues_its_transition_and_its_animation() {
    // The row that stays gets a new class at the same time. A restyle shows the value without the running
    // @keyframes until the next frame, with or without a move.
    const CSS: &str = "
        .restyled { color: red }
        @keyframes fade { from { opacity: 0 } to { opacity: 1 } }
        .fade { animation: fade 200ms linear forwards }
        .slow { transition: opacity 200ms linear; opacity: 1 }
        .dim { opacity: 0 }";
    unsafe {
        // Started at 0 ms, linear, 200 ms long. A restart by the move at 100 ms gives another value at 150.
        for (class, at_150) in [("fade", 0.75), ("slow dim", 0.25)] {
            for same_parent in [true, false] {
                let run = |moved: bool| {
                    let (mut doc, [list, other], rows) = page(CSS, 3);
                    let row = rows[2];
                    doc.set_class_list(row, "row slow");
                    doc.commit(320., 480.);
                    doc.set_class_list(row, &format!("row {class}"));
                    doc.commit(320., 480.);
                    let mut seen = vec![];
                    for now in [0., 100., 150., 250., 300.] {
                        doc.tick_motion_and_flush(now);
                        if now == 100. && moved {
                            let (parent, before) = if same_parent { (list, rows[0]) } else { (other, null_mut()) };
                            doc.insert_node(parent, row, before);
                        } else if now == 100. {
                            doc.set_class_list(row, &format!("row {class} restyled"));
                        }
                        doc.commit(320., 480.);
                        seen.push((*row).computed.opacity);
                    }
                    seen
                };
                let moved = run(true);
                assert!((moved[2] - at_150).abs() < 1e-3, "{class}, same parent: {same_parent}: {moved:?}");
                assert_eq!(moved, run(false), "{class}, same parent: {same_parent}");
            }
        }
    }
}

#[test]
fn a_new_z_index_alone_moves_one_fixed_sibling_of_the_root() {
    unsafe {
        let mut doc = mock_doc();
        let css = ".scrim, .high, .low, .middle { position: fixed; top: 0; left: 0; width: 160px; height: 80px }
            .high { z-index: 3 } .low { z-index: 1 }
            .z0 { z-index: 0 } .z2 { z-index: 2 } .z4 { z-index: 4 }";
        doc.load_stylesheet(css);
        let root = doc.root;
        let [scrim, high, low, middle] =
            ["scrim", "high", "low", "middle"].map(|class| child(&mut doc, root, class));
        for (class, order) in [
            ("middle z2", [scrim, low, middle, high]),
            ("middle z4", [scrim, low, high, middle]),
            ("middle z0", [scrim, middle, low, high]),
        ] {
            doc.set_class_list(middle, class);
            doc.commit(320., 480.);
            assert_eq!(doc.host.views[&view(root)].children, order.map(view), "{class}");
            if class != "middle z2" {
                let count = |f: fn(&HostCall) -> bool| doc.host.calls.iter().filter(|c| f(c)).count();
                assert_eq!(count(|c| matches!(c, HostCall::InsertChild { .. })), 1);
                assert_eq!(count(|c| matches!(c, HostCall::RemoveChild { .. })), 0);
            }
            doc.host.calls.clear();
        }
    }
}

const STATES: &str = ".row { width: 40px; height: 20px } .hide { display: none }
    .up { position: relative; z-index: 1 } .fixed { position: fixed; z-index: 2 }";

/// The host tree under the root, as the place of each node in `nodes`.
fn shown(doc: &MockDoc, nodes: &[*mut Node]) -> String {
    fn list(doc: &MockDoc, nodes: &[*mut Node], id: MockViewId, out: &mut String) {
        for &child in &doc.host.views[&id].children {
            let at = nodes.iter().position(|&n| view(n) == child).unwrap();
            out.push_str(&format!("{at}("));
            list(doc, nodes, child, out);
            out.push(')');
        }
    }
    let mut out = String::new();
    list(doc, nodes, view(doc.root), &mut out);
    out
}

/// A document that is built at once with the given parents, child orders and classes.
unsafe fn built(parents: &[Vec<usize>], classes: &[&str]) -> (Box<MockDoc>, Vec<*mut Node>) {
    let mut doc = mock_doc();
    doc.load_stylesheet(STATES);
    let nodes: Vec<_> = classes
        .iter()
        .map(|class| {
            let node = doc.create_node(Tag::View);
            doc.set_class_list(node, class);
            node
        })
        .collect();
    for (parent, children) in parents.iter().enumerate() {
        let parent = if parent == 0 { doc.root } else { nodes[parent - 1] };
        for &child in children {
            doc.insert_node(parent, nodes[child], null_mut());
        }
    }
    doc.commit(320., 480.);
    (doc, nodes)
}

#[test]
fn a_child_that_moves_while_it_is_hidden_or_lifted_is_shown_at_its_new_place() {
    // Node 0 is the box, with the rows 1 to 3. `parents[n + 1]` are the children of node n.
    let page = |rows: Vec<usize>| vec![vec![0], rows];
    for (before, during, after) in [
        ("row hide", "row hide", "row"),
        ("row", "row hide", "row"),
        ("row up", "row up", "row"),
        ("row", "row up", "row"),
        ("row up", "row hide", "row up"),
        ("row fixed", "row fixed", "row"),
    ] {
        for hide_box in [false, true] {
            unsafe {
                let (mut doc, nodes) = built(&page(vec![1, 2, 3]), &["box", "row", "row", before]);
                doc.set_class_list(nodes[0], if hide_box { "hide" } else { "box" });
                doc.commit(320., 480.);
                doc.insert_node(nodes[0], nodes[3], nodes[1]);
                doc.set_class_list(nodes[3], during);
                doc.commit(320., 480.);
                doc.set_class_list(nodes[3], after);
                doc.set_class_list(nodes[0], "box");
                doc.commit(320., 480.);
                let (model, expected) = built(&page(vec![3, 1, 2]), &["box", "row", "row", after]);
                assert_eq!(
                    shown(&doc, &nodes),
                    shown(&model, &expected),
                    "{before} > {during} > {after}, box hidden: {hide_box}"
                );
                // Later moves start from a right order.
                doc.insert_node(nodes[0], nodes[2], nodes[3]);
                doc.commit(320., 480.);
                let (model, expected) = built(&page(vec![2, 3, 1]), &["box", "row", "row", after]);
                assert_eq!(shown(&doc, &nodes), shown(&model, &expected));
            }
        }
    }
}

#[test]
fn random_moves_and_states_give_the_host_tree_of_a_document_built_at_once() {
    for seed in 1..=200u32 {
        let mut state = seed.wrapping_mul(2654435761);
        let mut pick = |n: usize| {
            state = (state ^ (state >> 15)).wrapping_mul(1597334677).wrapping_add(12345);
            (state >> 8) as usize % n
        };
        // Nodes 0 and 1 are boxes, 2 to 6 rows, 7 and 8 children of the rows 2 and 3.
        let mut parents = vec![vec![]; 10];
        parents[0] = vec![0, 1];
        parents[1] = vec![2, 3, 4, 5, 6];
        parents[3] = vec![7];
        parents[4] = vec![8];
        let mut classes = vec!["row"; 9];
        unsafe {
            let (mut doc, nodes) = built(&parents, &classes);
            for step in 0..40 {
                for _ in 0..=pick(3) {
                    if pick(2) == 0 {
                        let node = pick(9);
                        classes[node] = ["row", "row hide", "row up", "row fixed"][pick(4)];
                        doc.set_class_list(nodes[node], classes[node]);
                        continue;
                    }
                    let node = 2 + pick(7);
                    let to = if node < 7 { 1 + pick(2) } else { 1 + pick(7) };
                    parents.iter_mut().for_each(|list| list.retain(|&n| n != node));
                    let at = pick(parents[to].len() + 1);
                    let before = parents[to].get(at).map_or(null_mut(), |&n| nodes[n]);
                    parents[to].insert(at, node);
                    doc.insert_node(nodes[to - 1], nodes[node], before);
                }
                doc.commit(320., 480.);
                let (model, expected) = built(&parents, &classes);
                assert_eq!(shown(&doc, &nodes), shown(&model, &expected), "seed {seed}, step {step}");
            }
        }
    }
}
