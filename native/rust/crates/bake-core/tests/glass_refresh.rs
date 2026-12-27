//! After which frames of a movement the host draws its glasses (`backdrop-filter`) again: when something changed that a
//! glass can show. A movement inside the only glass changes nothing behind it.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::node::Node;
use bake_core::tags::Tag;
use bake_host::HostCall;
use support::{MockDoc, mock_doc};

const SHEET: &str = ".glass { backdrop-filter: blur(4px) } .closed { opacity: 0 } .fade { transition: opacity 100ms linear } .slide { transition: transform 100ms linear }
    .grow { height: 10px; transition: height 100ms linear } .color { background-color: red; transition: background-color 100ms linear }
    .to-fade { opacity: 0.5 } .to-slide { transform: translateX(30px) } .to-grow { height: 40px } .to-color { background-color: blue }
    .gone { display: none } .unseen { visibility: hidden } .slide { visibility: visible }";

unsafe fn add(doc: &mut MockDoc, parent: *mut Node, class: &str) -> *mut Node {
    let node = doc.create_node(Tag::View);
    doc.set_class_list(node, class);
    doc.insert_node(parent, node, std::ptr::null_mut());
    node
}

/// The frames of one movement of `node`, by both ways a host ticks. The first starts the clock and
/// writes the start value again, the last changes nothing.
unsafe fn frames(doc: &mut MockDoc, node: *mut Node, movement: &str, start: f64, flush: bool) -> Vec<bool> {
    let (still, name) = movement.rsplit_once(' ').unwrap_or(("", movement));
    // Without a transition the box jumps back to where it began.
    for class in [still, movement] {
        doc.set_class_list(node, class);
        doc.commit(200., 200.);
    }
    doc.take_glass_refresh();
    doc.set_class_list(node, &format!("{movement} to-{name}"));
    doc.commit(200., 200.);
    doc.take_glass_refresh();
    [0., 40., 80., 120., 160.].map(|step| {
        if flush {
            doc.tick_motion_and_flush(start + step);
        } else {
            doc.tick_motion(start + step);
            doc.commit(200., 200.);
        }
        doc.take_glass_refresh()
    }).to_vec()
}

/// Each frame that changes something, the last one of the movement too.
const EACH: [bool; 5] = [true, true, true, true, false];
const NONE: [bool; 5] = [false; 5];

/// A page with a `behind` box, a glass with a box in it, and `more` beside them.
unsafe fn page(more: &str) -> (Box<MockDoc>, [*mut Node; 5]) {
    let mut doc = mock_doc();
    doc.load_stylesheet(SHEET);
    let root = doc.root;
    let behind = add(&mut doc, root, "");
    let around = add(&mut doc, root, "");
    let glass = add(&mut doc, around, "glass");
    let inside = add(&mut doc, glass, "");
    let holder = add(&mut doc, root, "");
    let beside = add(&mut doc, holder, more);
    doc.commit(200., 200.);
    (doc, [behind, around, glass, inside, beside])
}

#[test]
fn only_a_movement_that_a_glass_can_show_draws_the_glasses_again() {
    for flush in [true, false] {
        unsafe {
            for movement in ["fade", "slide", "color"] {
                let (mut doc, [behind, around, glass, inside, _]) = page("");
                assert_eq!(frames(&mut doc, inside, movement, 0., flush), NONE, "{movement} inside, {flush}");
                assert_eq!(frames(&mut doc, behind, movement, 1000., flush), EACH, "{movement} behind, {flush}");
                assert_eq!(frames(&mut doc, around, movement, 2000., flush), EACH, "{movement} of its ancestor, {flush}");
                assert_eq!(frames(&mut doc, glass, &format!("glass {movement}"), 3000., flush), EACH, "{movement} of the glass, {flush}");
                let (mut doc, [.., inside, _]) = page("glass");
                assert_eq!(frames(&mut doc, inside, movement, 0., flush), EACH, "{movement} inside, a second glass, {flush}");
            }
            // The glass grows with what is in it.
            let (mut doc, [.., inside, _]) = page("");
            assert_eq!(frames(&mut doc, inside, "grow", 0., flush)[1..], EACH[1..], "height inside, {flush}");
        }
    }
}

#[test]
fn only_glasses_that_show_count() {
    unsafe {
        let (mut doc, [_, _, glass, inside, beside]) = page("glass");
        let holder = (*beside).parent;
        let root = doc.root;
        let mut start = 0.;
        let mut inner = |doc: &mut MockDoc| {
            start += 1000.;
            frames(doc, inside, "slide", start, true)[1]
        };
        assert!(inner(&mut doc), "a second glass");
        for (node, hides, shows) in [(holder, "gone", ""), (beside, "glass unseen", "glass"), (beside, "", "glass")] {
            doc.set_class_list(node, hides);
            assert!(!inner(&mut doc), "`{hides}`");
            doc.set_class_list(node, shows);
            assert!(inner(&mut doc), "back from `{hides}`");
        }
        // What moves is in a glass that does not show, so it can lie behind the other one.
        doc.set_class_list(glass, "glass unseen");
        assert!(inner(&mut doc), "inside a hidden glass, beside one that shows");
        doc.set_class_list(glass, "glass");
        doc.remove_node(holder, beside);
        assert!(!inner(&mut doc), "removed");
        let third = add(&mut doc, root, "glass");
        assert!(inner(&mut doc), "a new one");
        doc.insert_node(glass, third, std::ptr::null_mut());
        assert!(inner(&mut doc), "a glass in the glass shows what moves beside it");
        doc.insert_node(third, inside, std::ptr::null_mut());
        assert!(!inner(&mut doc), "inside both");
        doc.set_class_list(third, "");
        doc.set_class_list(glass, "");
        assert!(!inner(&mut doc), "no glass");
    }
}

/// A glass in a closed menu has no picture, so it lies behind nothing. The frame in which the menu shows gives it one.
#[test]
fn a_glass_in_a_closed_menu_counts_when_the_menu_opens() {
    for flush in [true, false] {
        unsafe {
            let (mut doc, [_, around, _, inside, beside]) = page("glass");
            let menu = (*beside).parent;
            let spinner = add(&mut doc, menu, "");
            doc.set_class_list(menu, "closed");
            assert_eq!(frames(&mut doc, inside, "slide", 0., flush), NONE, "the menu is closed, {flush}");
            assert_eq!(frames(&mut doc, spinner, "slide", 500., flush), NONE, "nobody sees what moves in it, {flush}");
            assert_eq!(frames(&mut doc, menu, "closed fade", 1000., flush), EACH, "it opens beside a glass, {flush}");
            assert_eq!(frames(&mut doc, inside, "slide", 2000., flush), EACH, "it is open, {flush}");
            assert_eq!(frames(&mut doc, spinner, "slide", 2500., flush), EACH, "what moves in it shows, {flush}");
            doc.set_class_list(menu, "");
            doc.set_class_list(beside, "glass closed");
            assert_eq!(frames(&mut doc, inside, "slide", 3000., flush), NONE, "the other glass is transparent, {flush}");
            doc.clear_children(menu);
            // The only glass now. The first frame writes opacity 0 again.
            assert_eq!(frames(&mut doc, around, "closed fade", 4000., flush), [false, true, true, true, false], "alone, {flush}");
        }
    }
}

#[test]
fn a_glass_that_goes_with_all_children_of_its_box_counts_no_more() {
    unsafe {
        let (mut doc, [.., inside, beside]) = page("glass");
        assert_eq!(frames(&mut doc, inside, "slide", 0., true), EACH);
        doc.clear_children((*beside).parent);
        assert_eq!(frames(&mut doc, inside, "slide", 1000., true), NONE);
    }
}

/// An open layer lies over the page, so the opacity of the boxes around it is not its own (`<Modal>`, `<Overlay>`).
#[test]
fn a_glass_in_an_open_layer_shows_in_a_transparent_box() {
    for attribute in ["aria-modal", "data-bake-pass"] {
        unsafe {
            let (mut doc, [behind, around, ..]) = page("");
            let layer = doc.create_node(Tag::Modal);
            doc.set_attr(layer, attribute, Some("true"));
            doc.insert_node(around, layer, std::ptr::null_mut());
            let glass = add(&mut doc, layer, "glass");
            let beside = add(&mut doc, layer, "");
            doc.show_modal(layer);
            doc.set_class_list(around, "closed");
            assert_eq!(frames(&mut doc, behind, "slide", 0., true), EACH, "{attribute}, on the page");
            assert_eq!(frames(&mut doc, beside, "slide", 1000., true), EACH, "{attribute}, in the layer");
            doc.set_class_list(layer, "closed");
            assert_eq!(frames(&mut doc, behind, "slide", 2000., true), NONE, "{attribute}, the layer is transparent");
            doc.set_class_list(layer, "");
            doc.remove_node(layer, glass);
            assert_eq!(frames(&mut doc, behind, "slide", 3000., true), NONE, "{attribute}, no glass");
        }
    }
}

/// JavaScript may keep a node that it removed. It is off the page for good: the core takes no removed node back.
#[test]
fn a_glass_that_moves_counts_once_and_one_that_left_does_not() {
    unsafe {
        let (mut doc, [behind, _, _, inside, beside]) = page("glass");
        let holder = (*beside).parent;
        doc.insert_node(behind, beside, std::ptr::null_mut());
        assert_eq!(frames(&mut doc, inside, "slide", 0., true), EACH, "it moved");
        doc.remove_node(behind, beside);
        assert_eq!(frames(&mut doc, inside, "slide", 1000., true), NONE, "it left");
        doc.insert_node(holder, beside, std::ptr::null_mut());
        assert!((*holder).children.is_empty() && (*beside).parent.is_null(), "a removed node stays out");
        assert_eq!(frames(&mut doc, inside, "slide", 2000., true), NONE, "still out");
        add(&mut doc, holder, "glass");
        assert_eq!(frames(&mut doc, inside, "slide", 3000., true), EACH, "a new one");
    }
}

/// The change that waits brings the first glass of the document. The tick does not know it before the commit.
#[test]
fn the_first_glass_that_comes_with_a_frame_counts() {
    for flush in [true, false] {
        unsafe {
            let mut doc = mock_doc();
            doc.load_stylesheet(SHEET);
            let root = doc.root;
            let moving = add(&mut doc, root, "slide");
            let later = add(&mut doc, root, "");
            doc.commit(200., 200.);
            doc.set_class_list(moving, "slide to-slide");
            doc.commit(200., 200.);
            for (now, class, expected) in [(0., "", false), (40., "glass", true), (60., "glass", true), (80., "", false)] {
                doc.set_class_list(later, class);
                if flush {
                    doc.tick_motion_and_flush(now);
                } else {
                    doc.tick_motion(now);
                    doc.commit(200., 200.);
                }
                assert_eq!(doc.take_glass_refresh(), expected, "{now} ms, {flush}");
            }
        }
    }
}

/// A glass is often a `::before` under the content. The real children of its box lie beside it, not in it.
#[test]
fn a_glass_that_is_a_pseudo_element_counts() {
    for flush in [true, false] {
        unsafe {
            let mut doc = mock_doc();
            doc.load_stylesheet(&format!(
                "{SHEET} .front::before {{ content: ''; position: absolute; width: 50px; height: 50px; backdrop-filter: blur(4px) }}"
            ));
            let root = doc.root;
            let behind = add(&mut doc, root, "");
            let card = add(&mut doc, root, "");
            let child = add(&mut doc, card, "");
            for (turn, class, expected) in [(0., "", NONE), (1., "front", EACH), (2., "", NONE), (3., "front", EACH)] {
                doc.set_class_list(card, class);
                doc.commit(200., 200.);
                let start = turn * 2000.;
                assert_eq!(frames(&mut doc, behind, "slide", start, flush), expected, "behind, turn {turn}, {flush}");
                assert_eq!(frames(&mut doc, child, "slide", start + 1000., flush), expected, "a child, turn {turn}, {flush}");
            }
        }
    }
}

/// A commit that waits is applied with the frame, and it can change anything.
#[test]
fn a_change_that_comes_with_the_frame_counts() {
    unsafe {
        let (mut doc, [behind, .., inside, _]) = page("");
        assert_eq!(frames(&mut doc, inside, "slide", 0., true), NONE);
        doc.set_class_list(inside, "slide");
        doc.commit(200., 200.);
        doc.tick_motion_and_flush(1000.);
        doc.take_glass_refresh();
        doc.set_class_list(behind, "to-color");
        doc.tick_motion_and_flush(1040.);
        assert!(doc.take_glass_refresh());
        doc.tick_motion_and_flush(1060.);
        assert!(!doc.take_glass_refresh());
    }
}

/// `ViewRef` writes go straight to the view. The one that makes a box appear goes through a commit when a glass can be
/// in it, because the glass had no picture.
#[test]
fn a_box_with_a_glass_appears_through_one_commit() {
    unsafe {
        for (row, with_glass, on, commits) in [
            ("around the glass", true, 1, 1),
            ("the glass", true, 2, 1),
            ("a box without children", true, 0, 0),
            ("no glass in the document", false, 1, 0),
        ] {
            let (mut doc, nodes) = page("");
            if !with_glass {
                doc = mock_doc();
            }
            let root = doc.root;
            let node = if with_glass {
                nodes[on]
            } else {
                let node = add(&mut doc, root, "");
                add(&mut doc, node, "");
                node
            };
            doc.commit(200., 200.);
            doc.set_opacity_direct(node, 0.);
            doc.commit(200., 200.);
            doc.host.calls.clear();
            let mut through_commit = 0;
            for frame in 1..=30 {
                doc.set_opacity_direct(node, frame as f32 * 0.03);
                let direct = doc.host.calls.iter().any(|c| matches!(c, HostCall::SetOpacityDirect { .. }));
                if !direct {
                    through_commit += 1;
                    doc.commit(200., 200.);
                    assert_eq!((*node).applied.visual.unwrap().opacity, frame as f32 * 0.03, "{row}");
                } else {
                    assert_eq!(doc.host.calls.len(), 1, "{row}, frame {frame}: {:?}", doc.host.calls);
                }
                doc.host.calls.clear();
            }
            assert_eq!(through_commit, commits, "{row}");
        }
    }
}

/// Where no glass is in the box, the direct write stays direct, whatever else is or was in the document.
#[test]
fn a_box_without_a_glass_appears_without_a_commit() {
    unsafe {
        for row in ["no glass", "a glass beside it", "a glass in it that was removed", "a glass in it that lost its filter"] {
            let mut doc = mock_doc();
            doc.load_stylesheet(SHEET);
            let root = doc.root;
            let card = add(&mut doc, root, "");
            add(&mut doc, card, "");
            let place = if row == "a glass beside it" { root } else { card };
            let other = add(&mut doc, place, if row == "no glass" { "" } else { "glass" });
            doc.commit(200., 200.);
            match row {
                "a glass in it that was removed" => doc.remove_node(card, other),
                "a glass in it that lost its filter" => doc.set_class_list(other, ""),
                _ => {}
            }
            doc.commit(200., 200.);
            doc.set_opacity_direct(card, 0.);
            doc.commit(200., 200.);
            doc.host.calls.clear();
            doc.set_opacity_direct(card, 0.03);
            assert!(matches!(doc.host.calls[..], [HostCall::SetOpacityDirect { .. }]), "{row}: {:?}", doc.host.calls);
        }
    }
}

#[test]
fn a_box_is_unseen_in_a_transparent_one() {
    unsafe {
        let (mut doc, [_, around, glass, inside, _]) = page("");
        let layer = doc.create_node(Tag::Modal);
        doc.insert_node(around, layer, std::ptr::null_mut());
        let in_layer = add(&mut doc, layer, "glass");
        doc.show_modal(layer);
        for (opacity, unseen) in [(1., false), (0.02, false), (0.01, true), (0., true)] {
            doc.set_attr(around, "style", Some(&format!("opacity: {opacity}")));
            doc.commit(200., 200.);
            assert_eq!([around, glass, inside].map(|node| doc.in_unseen_box(node)), [false, unseen, unseen], "{opacity}");
            assert_eq!([layer, in_layer].map(|node| doc.in_unseen_box(node)), [false; 2], "{opacity}, a layer");
        }
    }
}
