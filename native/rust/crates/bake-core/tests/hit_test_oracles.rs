//! DocCore::hit_test and local surface presses own uncaptured CSS point targeting.
//! hit_test(100., 50.) → the second of two adjacent 100px boxes, in either DOM order.
//! hit_test(10., 10.) → the top overlay's child, or the next blocker on a pass-through miss.
//!
//! H1 (CSS 2.2 Appendix E, half-open border boxes). For every uncaptured point the
//! frontmost eligible clipped and transformed box in paint order wins, or none.
//! Model the visible intervals in viewport space, independently of inverse traversal.
//! H2 (Overlay O2). For every blocking layer with a listener, only an uninterrupted
//! outside tap against that same highest blocker fires once without auto-hide.
//! These tests check native endpoints. overlay.oracle.test.ts checks listener calls,
//! including swaps between endpoints. Capture and drag recognition belong to the host.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::{events::hit_test_subtree_local, node::Node, style::Frame, tags::Tag};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

unsafe fn add(doc: &mut MockDoc, parent: *mut Node, kind: Tag, x: f32, y: f32) -> *mut Node {
    let node = doc.create_node(kind);
    doc.insert_node(parent, node, null_mut());
    (*node).applied.frame = Some(Frame {
        x,
        y,
        w: 100.,
        h: 100.,
    });
    node
}

#[test]
fn h1_adjacent_boxes_have_one_owner_on_each_axis() {
    unsafe {
        for vertical in [false, true] {
            for reversed in [true, false] {
                let mut doc = mock_doc();
                let root = doc.root;
                let point = |v| if vertical { (50., v) } else { (v, 50.) };
                let first = add(&mut doc, root, Tag::View, 0., 0.);
                let second = add(
                    &mut doc,
                    root,
                    Tag::View,
                    if vertical { 0. } else { 100. },
                    if vertical { 100. } else { 0. },
                );
                if reversed {
                    (*root).children.reverse();
                }
                for v in [-0.25, 0., 99.75, 100., 100.25, 199.75, 200.] {
                    let (x, y) = point(v);
                    let expected = if (0.0..100.).contains(&v) {
                        first
                    } else if (100.0..200.).contains(&v) {
                        second
                    } else {
                        null_mut()
                    };
                    assert_eq!(
                        doc.hit_test(x, y),
                        expected,
                        "vertical={vertical} reversed={reversed} v={v}"
                    );
                    assert_eq!(hit_test_subtree_local(root, x, y, &doc.overlays), expected);
                }
            }
        }
    }
}

#[test]
fn h1_covered_negative_slider_never_wins_through_a_transparent_target_or_empty_clip() {
    unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        let cover = add(&mut doc, root, Tag::View, 0., 0.);
        let slider = add(&mut doc, root, Tag::Slider, 0., 0.);
        (*slider).computed.z_index = -1;
        (*cover).computed.opacity = 0.;
        for covered in [true, false] {
            (*cover).computed.inherited.pointer_events = u8::from(!covered);
            for clipped in [false, true] {
                (*slider).computed.clip_path_empty = clipped;
                let expected = if covered {
                    cover
                } else if clipped {
                    null_mut()
                } else {
                    slider
                };
                assert_eq!(
                    doc.hit_test(50., 50.),
                    expected,
                    "covered={covered} clipped={clipped}"
                );
            }
        }
    }
}

#[test]
fn h1_transformed_descendant_of_none_is_clipped_after_scroll() {
    unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        let parent = add(&mut doc, root, Tag::View, 10., 0.);
        (*parent).computed.inherited.pointer_events = 1;
        (*parent).computed.overflow_x = 1;
        let child = add(&mut doc, parent, Tag::View, 0., 0.);
        (*child).computed.inherited.pointer_events = 0;
        (*child).computed.transform.a = 0.5;
        (*child).computed.transform.tx = 40.;
        for scroll in [0., 20., 80.] {
            doc.set_scroll_offset(parent, scroll, 0.);
            // Scaling about center maps [0,100) to [25,75), then translate by 40.
            let visible = (75_f32 - scroll).max(10.)..(125_f32 - scroll).min(110.);
            for x in 0..=125 {
                let x = x as f32;
                let expected = if visible.contains(&x) {
                    child
                } else {
                    null_mut()
                };
                assert_eq!(doc.hit_test(x, 50.), expected, "x={x} scroll={scroll}");
            }
        }
    }
}

unsafe fn layer(doc: &mut MockDoc, level: &str, pass: bool) -> *mut Node {
    let node = add(doc, doc.root, Tag::Modal, 0., 0.);
    doc.set_attr(node, "data-bake-level", Some(level));
    if pass {
        doc.set_attr(node, "data-bake-pass", Some("true"));
    }
    doc.show_modal(node);
    node
}

#[test]
fn h2_modal_surface_and_page_route_to_the_same_child_or_highest_blocker_after_swap() {
    unsafe {
        let mut doc = mock_doc();
        let a = layer(&mut doc, "2", false);
        let b = layer(&mut doc, "1", false);
        let floating = layer(&mut doc, "3", true);
        let child = add(&mut doc, floating, Tag::View, 50., 0.);
        for (level, blocker) in [("1", b), ("2", a), ("0", b)] {
            doc.set_attr(a, "data-bake-level", Some(level));
            for (x, expected) in [(10., blocker), (60., child)] {
                assert_eq!(doc.hit_test(x, 20.), expected);
                doc.set_host_touch_active(x, 20., 2);
                assert_eq!(doc.input.active, expected, "level={level} x={x}");
                doc.set_host_touch_active(0., 0., 0);
                assert_eq!(doc.overlays.top_modal(), Some(blocker));
            }
        }
    }
}

#[test]
fn h2_a_pass_through_miss_is_not_retested_in_scrolled_page_coordinates() {
    unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        let page = add(&mut doc, root, Tag::View, 0., 0.);
        let floating = layer(&mut doc, "1", true);
        let child = add(&mut doc, floating, Tag::View, 0., 60.);
        doc.set_scroll_offset(root, 0., 50.);
        assert_eq!(doc.hit_test(10., 70.), child);
        assert_eq!(doc.hit_test(10., 20.), page);
    }
}
