//! The margin that goes through the upper edge of a box with a height of its own moves that box down (CSS 2.2 §8.3.1). The box
//! around it, as high as its content, is higher by it. All numbers are of Chromium 159.0.8154.6 in a window of 280 x 160.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::events::bounding_client_rect;
use bake_core::node::Node;
use bake_core::tags::Tag;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};
use taffy::prelude::*;
use taffy::style::Position;

unsafe fn add(doc: &mut MockDoc, parent: *mut Node, style: &str) -> *mut Node {
    let node = doc.create_node(Tag::View);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(parent, node, null_mut());
    node
}

/// The height of the outer box, and where the one in it lies.
#[test]
fn a_margin_that_goes_through_a_box_with_a_height_makes_the_box_around_it_higher() {
    let wrong: Vec<String> = [
        ("display: block; position: absolute; top: 0; width: 100px", "display: block; height: 50px", "20px", [70., 20.]),
        ("display: block; position: absolute; top: 0; width: 100px", "display: block; height: 50px", "-20px", [30., -20.]),
        ("display: block; position: absolute; top: 0; width: 100px", "display: block; height: 50px; margin-top: 30px", "20px", [80., 30.]),
        ("display: block; position: absolute; top: 0; width: 100px", "display: block; height: 50px; margin-top: 10px", "20px", [70., 20.]),
        ("display: block; position: absolute; top: 0; width: 100px", "display: block; height: 50px; padding-top: 1px", "20px", [50., 0.]),
        ("display: block; position: absolute; top: 0; width: 100px", "display: block; height: 50px; border-top: 1px solid", "20px", [50., 0.]),
        ("display: block; position: absolute; top: 0; width: 100px", "display: block; height: 50px; overflow: hidden", "20px", [50., 0.]),
        ("display: block; position: absolute; top: 0; width: 100px", "height: 50px", "20px", [50., 0.]),
        ("display: block; position: absolute; top: 0; width: 100px", "display: block; height: 50px; margin-bottom: 15px", "20px", [85., 20.]),
        ("display: block; position: absolute; top: 0; width: 100px; padding-top: 1px", "display: block; height: 50px", "20px", [71., 21.]),
        ("display: block; position: fixed; top: 0", "display: block; height: 50px", "20px", [70., 20.]),
        ("display: block; flex-shrink: 0", "display: block; height: 50px", "20px", [50., 20.]),
        ("display: block; position: absolute; top: 0; width: 100px", "display: block; height: 0", "20px", [20., 20.]),
        ("display: block; position: absolute; top: 0; width: 100px", "display: block; ", "20px", [30., 20.]),
        ("display: block; position: absolute; top: 0; width: 100px", "display: block; min-height: 50px", "20px", [70., 20.]),
    ]
    .into_iter()
    .filter_map(|(outer, inner, margin, want)| unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet("body { margin: 0 }");
        let root = doc.root;
        let outer_node = add(&mut doc, root, outer);
        let inner_node = add(&mut doc, outer_node, inner);
        add(&mut doc, inner_node, &format!("height: 10px; width: 10px; margin-top: {margin}"));
        doc.commit(280., 160.);
        let got = [bounding_client_rect(outer_node).h, bounding_client_rect(inner_node).y];
        (got != want).then(|| format!("{outer} > {inner} > margin {margin}: {got:?}, not {want:?}"))
    })
    .collect();
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// A margin does not go through the lower edge of a box whose height comes from its ratio: the height of the outer box, and where
/// the one with the ratio lies and how high it is.
#[test]
fn the_last_margin_stays_in_a_box_with_a_ratio() {
    let wrong: Vec<String> = [
        ("aspect-ratio: 3", "margin-bottom: 18px", [0., 0., 0.]),
        ("aspect-ratio: 3", "margin-bottom: -18px; height: 30px", [30., 0., 30.]),
        ("aspect-ratio: 3", "margin-top: 18px", [18., 18., 0.]),
        ("aspect-ratio: 3", "height: 10px; margin-bottom: 18px", [10., 0., 10.]),
        ("aspect-ratio: 3; width: 60px", "height: 10px; margin-bottom: 18px", [20., 0., 20.]),
        ("aspect-ratio: 3; width: 60px", "height: 40px; margin-bottom: 18px", [40., 0., 40.]),
        ("aspect-ratio: 3; width: 60px", "height: 10px; margin-top: 18px", [38., 18., 20.]),
        ("", "height: 10px; margin-bottom: 18px", [28., 0., 10.]),
        ("min-height: 30px", "height: 10px; margin-bottom: 18px", [30., 0., 30.]),
        ("aspect-ratio: 3; height: 30px", "height: 10px; margin-bottom: 18px", [30., 0., 30.]),
        ("aspect-ratio: 3; margin-bottom: 5px", "height: 10px; margin-bottom: 18px", [15., 0., 10.]),
    ]
    .into_iter()
    .filter_map(|(inner, child, want)| unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet("body { margin: 0 }");
        let root = doc.root;
        let outer = add(&mut doc, root, "display: block; position: absolute");
        let inner_node = add(&mut doc, outer, &format!("display: block; {inner}"));
        add(&mut doc, inner_node, child);
        doc.commit(280., 160.);
        let rect = bounding_client_rect(inner_node);
        let got = [bounding_client_rect(outer).h, rect.y, rect.h];
        (got != want).then(|| format!("{inner} > {child}: {got:?}, not {want:?}"))
    })
    .collect();
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// The margins of a box without a height go through it, and through the next one, also while the box around them is measured.
#[test]
fn margins_go_through_boxes_without_a_height() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet("body { margin: 0 }");
        let root = doc.root;
        let outer = add(&mut doc, root, "display: block; position: absolute; width: 120px");
        let first = add(&mut doc, outer, "display: block; margin-top: 6px; height: 0");
        add(&mut doc, first, "display: none");
        let second = add(&mut doc, outer, "display: block; height: 0");
        add(&mut doc, second, "margin-top: 6px");
        doc.commit(280., 160.);
        assert_eq!([bounding_client_rect(outer).h, bounding_client_rect(second).y], [6., 6.]);
    }
}

/// A box that changes is read again: its margin goes through from then on, and no longer.
#[test]
fn a_margin_that_comes_and_goes_moves_the_box_each_time() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet("body { margin: 0 }");
        let root = doc.root;
        let outer = add(&mut doc, root, "display: block; position: absolute; top: 0; width: 100px");
        let blocks: Vec<_> = (0..3).scan(outer, |parent, _| {
            *parent = add(&mut doc, *parent, "display: block; height: 50px");
            Some(*parent)
        }).collect();
        let last = add(&mut doc, blocks[2], "height: 10px; width: 10px");
        doc.commit(280., 160.);
        let places = || [bounding_client_rect(outer).h, bounding_client_rect(blocks[0]).y];
        assert_eq!(places(), [50., 0.]);
        for (style, want) in [("margin-top: 20px", [70., 20.]), ("", [50., 0.]), ("margin-top: 20px; display: none", [50., 0.]), ("margin-top: 20px", [70., 20.])] {
            doc.set_attr(last, "style", Some(&format!("height: 10px; width: 10px; {style}")));
            doc.commit(280., 160.);
            assert_eq!(places(), want, "{style}");
        }
        doc.set_attr(blocks[1], "style", Some("display: block; height: 50px; padding-top: 1px"));
        doc.commit(280., 160.);
        assert_eq!(places(), [50., 0.], "a padding keeps it in");
        let added = doc.create_node(Tag::View);
        doc.set_attr(added, "style", Some("height: 10px; margin-top: 30px"));
        doc.insert_node(blocks[0], added, blocks[1]);
        doc.commit(280., 160.);
        assert_eq!(places(), [80., 30.], "a new first box");
        doc.remove_node(blocks[0], added);
        doc.commit(280., 160.);
        assert_eq!(places(), [50., 0.], "and without it");
    }
}

/// However many boxes without a margin come before it.
#[test]
fn a_margin_after_many_empty_boxes_goes_through_too() {
    for (count, nested) in [(0, false), (1, false), (30, false), (31, false), (32, false), (33, false), (100, false), (31, true), (32, true), (33, true)] {
        unsafe {
            let mut doc = mock_doc();
            doc.load_stylesheet("body { margin: 0 }");
            let root = doc.root;
            let outer = add(&mut doc, root, "display: block; position: absolute; top: 0; width: 100px");
            let inner = add(&mut doc, outer, "display: block; height: 50px");
            let mut parent = inner;
            for _ in 0..count {
                let empty = add(&mut doc, parent, "display: block");
                parent = if nested { empty } else { parent };
            }
            add(&mut doc, parent, "height: 10px; width: 10px; margin-top: 20px");
            doc.commit(280., 160.);
            let got = [bounding_client_rect(outer).h, bounding_client_rect(inner).y];
            assert_eq!(got, [70., 20.], "{count} boxes before it, nested: {nested}");
        }
    }
}

/// The boxes that are computed for blocks in each other, all with a height of their own.
fn computed(depth: usize, margin: f32) -> u64 {
    let mut tree: TaffyTree<()> = TaffyTree::new();
    let margin = Rect { top: LengthPercentageAuto::length(margin), ..Rect::zero() };
    let style = Style { display: Display::Block, size: Size { width: auto(), height: length(50.) }, margin, ..Default::default() };
    let mut inner = tree.new_leaf(style.clone()).unwrap();
    for _ in 1..depth {
        inner = tree.new_with_children(style.clone(), &[inner]).unwrap();
    }
    let placed = Style { display: Display::Block, position: Position::Absolute, ..Default::default() };
    let outer = tree.new_with_children(placed, &[inner]).unwrap();
    let root = tree.new_with_children(Style::default(), &[outer]).unwrap();
    tree.compute_layout(root, Size { width: length(280.), height: length(160.) }).unwrap();
    tree.counters.computed
}

/// Each box is asked a fixed number of times, however deep it lies.
#[test]
fn margins_that_go_through_do_not_multiply_the_work() {
    for margin in [0., 20.] {
        let [ten, twenty, forty] = [10, 20, 40].map(|depth| computed(depth, margin));
        assert_eq!(forty - twenty, 2 * (twenty - ten), "margin {margin}: {ten}, {twenty}, {forty}");
    }
}

/// A margin that changes while a box around it is hidden counts when that box is shown again.
#[test]
fn a_margin_that_changes_in_a_hidden_box_counts_when_it_is_shown() {
    const OWN: &str = "display: block; height: 50px";
    for deep in 1..5 {
        unsafe {
            let mut doc = mock_doc();
            doc.load_stylesheet("body { margin: 0 }");
            let root = doc.root;
            let outer = add(&mut doc, root, "display: block; position: absolute; top: 0; width: 100px");
            let hidden = add(&mut doc, outer, OWN);
            let around = (1..deep).fold(hidden, |parent, _| add(&mut doc, parent, OWN));
            // No block, so that nothing is known of it but by the blocks around it.
            let inner = add(&mut doc, around, "height: 10px");
            doc.commit(280., 160.);
            assert_eq!(bounding_client_rect(outer).h, 50., "{deep} deep");
            doc.set_attr(hidden, "style", Some("display: none"));
            doc.commit(280., 160.);
            doc.set_attr(inner, "style", Some("height: 10px; margin-top: 20px"));
            doc.commit(280., 160.);
            doc.set_attr(hidden, "style", Some(OWN));
            doc.commit(280., 160.);
            assert_eq!(bounding_client_rect(outer).h, 70., "{deep} deep");
        }
    }
}

/// The same in a tree of its own, where a change of the hidden box says nothing to the boxes in it. A document sets them all again.
#[test]
fn a_hidden_box_forgets_whether_a_margin_goes_through_it() {
    let own = || Style { display: Display::Block, size: Size { width: auto(), height: length(50.) }, ..Default::default() };
    for deep in 1..5 {
        let mut tree: TaffyTree<()> = TaffyTree::new();
        let inner = tree.new_leaf(Style { size: Size { width: length(10.), height: length(10.) }, ..Default::default() }).unwrap();
        let hidden = (0..deep).fold(inner, |child, _| tree.new_with_children(own(), &[child]).unwrap());
        let placed = Style { display: Display::Block, position: Position::Absolute, ..Default::default() };
        let outer = tree.new_with_children(placed, &[hidden]).unwrap();
        let height = |tree: &mut TaffyTree<()>| {
            tree.compute_layout(outer, Size { width: length(280.), height: length(160.) }).unwrap();
            tree.layout(outer).unwrap().size.height
        };
        assert_eq!(height(&mut tree), 50., "{deep} deep");
        tree.set_style(hidden, Style { display: Display::None, ..Default::default() }).unwrap();
        assert_eq!(height(&mut tree), 0., "{deep} deep");
        let margin = Rect { top: length(20.), ..Rect::zero() };
        tree.set_style(inner, Style { size: Size { width: length(10.), height: length(10.) }, margin, ..Default::default() }).unwrap();
        height(&mut tree);
        tree.set_style(hidden, own()).unwrap();
        assert_eq!(height(&mut tree), 70., "{deep} deep");
    }
}
