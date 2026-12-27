//! DocCore::hit_test and local surface presses own uncaptured CSS point targeting.
//! hit_test(100., 50.) → the second of two adjacent 100px boxes, in either DOM order.
//! hit_test(10., 10.) → the top overlay's child, or the next blocker on a pass-through miss.
//!
//! H1 (CSS 2.2 Appendix E, CSS Overflow 3 §3, half-open boxes). For every uncaptured point the
//! frontmost eligible clipped and transformed box in paint order wins, or none. A box wins inside
//! its border edge. What it clips shows, and wins, only inside its padding edge.
//! Model the visible intervals in viewport space, independently of inverse traversal.
//! H2 (Overlay O2). For every blocking layer with a listener, only an uninterrupted
//! outside tap against that same highest blocker fires once without auto-hide.
//! These tests check native endpoints. overlay.oracle.test.ts checks listener calls,
//! including swaps between endpoints. Capture and drag recognition belong to the host.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::{
    events::{bounding_client_rect, hit_test_subtree_local},
    node::Node,
    sticky::{POSITION_FIXED, POSITION_RELATIVE},
    style::Frame,
    tags::Tag,
};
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

#[test]
fn h1_a_clipping_box_owns_its_border_and_its_content_ends_at_the_padding_edge() {
    unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        let clip = add(&mut doc, root, Tag::View, 10., 20.);
        // The child covers the whole box, also when it is scrolled.
        let child = add(&mut doc, clip, Tag::View, -50., -50.);
        (*child).applied.frame = Some(Frame { x: -50., y: -50., w: 300., h: 300. });
        let [top, right, bottom, left] = [3., 5., 7., 11.];
        (*clip).computed.border_width_top = top;
        (*clip).computed.border_width_right = right;
        (*clip).computed.border_width_bottom = bottom;
        (*clip).computed.border_width_left = left;
        let border = |x: f32, y: f32| (10.0..110.).contains(&x) && (20.0..120.).contains(&y);
        let padding = |x: f32, y: f32| {
            (10. + left..110. - right).contains(&x) && (20. + top..120. - bottom).contains(&y)
        };
        let mut border_edge_misses = 0;
        for (overflow, ring) in [(1, false), (2, false), (1, true), (0, false)] {
            (*clip).computed.overflow_x = overflow;
            (*clip).computed.overflow_y = overflow;
            (*clip).computed.border_is_ring = ring;
            for scroll in [0., 30.] {
                doc.set_scroll_offset(clip, 0., scroll);
                for x in 9..=110 {
                    for y in 19..=120 {
                        let (x, y) = (x as f32, y as f32);
                        // A ring lies outside the box, so the padding edge is the border edge.
                        let shows = if overflow == 0 {
                            (-40.0..260.).contains(&x) && (-30. - scroll..270. - scroll).contains(&y)
                        } else {
                            border(x, y) && (ring || padding(x, y))
                        };
                        let owed = if shows {
                            child
                        } else if border(x, y) {
                            clip
                        } else {
                            null_mut()
                        };
                        let what = format!("overflow={overflow} ring={ring} scroll={scroll} x={x} y={y}");
                        assert_eq!(doc.hit_test(x, y), owed, "{what}");
                        // Calibration: a clip at the border edge gives the child here.
                        if overflow != 0 && border(x, y) && owed != child {
                            border_edge_misses += 1;
                        }
                    }
                }
            }
        }
        let ring_area = 100 * 100 - (100 - 5 - 11) * (100 - 3 - 7);
        assert_eq!(border_edge_misses, 2 * 2 * ring_area, "border-edge calibration");
    }
}

#[test]
fn h1_recycled_slots_hit_only_the_visible_part_of_the_bound_row() {
    unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        let list = add(&mut doc, root, Tag::List, 0., 0.);
        let slot = add(&mut doc, list, Tag::View, 0., 0.);
        doc.set_scroll_offset(list, 10., 20.);
        doc.set_list_slot_layout(slot, Some(4), 40., 70.);
        // The row starts at (30, 50) and extends beyond both list edges.
        for x in [29., 30., 99., 100.] {
            for y in [49., 50., 99., 100.] {
                let expected = if x >= 100. || y >= 100. {
                    null_mut()
                } else if x >= 30. && y >= 50. {
                    slot
                } else {
                    list
                };
                assert_eq!(doc.hit_test(x, y), expected, "x={x} y={y}");
            }
        }
        (*slot).computed.inherited.visibility = 1;
        assert_eq!(doc.hit_test(50., 60.), list);
        (*slot).computed.inherited.visibility = 0;
        doc.set_list_slot_row(slot, None);
        assert_eq!(doc.hit_test(50., 60.), list);
    }
}

#[test]
fn h1_clipping_wrapper_paints_over_negative_children_unless_it_forms_a_context() {
    unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        let wrapper = add(&mut doc, root, Tag::View, 0., 0.);
        (*wrapper).computed.overflow_y = 1;
        let child = add(&mut doc, wrapper, Tag::View, 0., 10.);
        (*child).computed.position = POSITION_RELATIVE;
        (*child).computed.z_index = -1;
        for (opacity, expected) in [(1., wrapper), (0.5, child)] {
            (*wrapper).computed.opacity = opacity;
            assert_eq!(doc.hit_test(10., 10.), expected);
            assert_eq!(doc.hit_test(10., 100.), null_mut());
        }
    }
}

#[test]
fn h1_lifted_box_uses_both_parent_offsets_and_scales_around_its_center() {
    unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        let wrapper = add(&mut doc, root, Tag::View, 30., 40.);
        (*wrapper).computed.inherited.pointer_events = 1;
        (*wrapper).applied.has_lift_candidate = true;
        let child = add(&mut doc, wrapper, Tag::View, 10., 20.);
        (*child).computed.position = POSITION_RELATIVE;
        (*child).computed.z_index = 1;
        (*child).computed.transform.a = 0.5;
        (*child).computed.transform.d = 0.5;
        // Center (90, 110), half extent 25 on each axis.
        let bounds = bounding_client_rect(child);
        assert_eq!(
            (bounds.x, bounds.y, bounds.w, bounds.h),
            (65., 85., 50., 50.)
        );
        for x in [64., 65., 114., 115.] {
            for y in [84., 85., 134., 135.] {
                let inside = (65.0..115.).contains(&x) && (85.0..135.).contains(&y);
                assert_eq!(doc.hit_test(x, y), if inside { child } else { null_mut() });
            }
        }
    }
}

#[test]
fn h1_nested_fixed_boxes_cancel_the_page_scroll_once() {
    unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        let outer = add(&mut doc, root, Tag::View, 0., 0.);
        let inner = add(&mut doc, outer, Tag::View, 20., 30.);
        (*outer).computed.position = POSITION_FIXED;
        (*inner).computed.position = POSITION_FIXED;
        for (sx, sy) in [(0., 0.), (50., 0.), (0., 60.), (50., 60.)] {
            doc.set_scroll_offset(root, sx, sy);
            assert_eq!(doc.hit_test(20., 30.), inner);
            assert_eq!(doc.hit_test(19., 30.), outer);
            assert_eq!(doc.hit_test(20., 29.), outer);
            assert_eq!(doc.hit_test(119., 129.), inner);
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
fn h2_press_identity_tracks_the_blocking_show_and_the_hit() {
    unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        let dialog = add(&mut doc, root, Tag::Modal, 0., 0.);
        doc.show_modal(dialog);
        assert_eq!(
            hit_test_subtree_local(dialog, 10., 10., &doc.overlays),
            dialog
        );
        assert_eq!(doc.overlays.press_target(Some(42)), None);
        doc.hide_overlay(dialog);

        let blocker = layer(&mut doc, "1", false);
        let (show, hit) = doc.overlays.press_target(None).unwrap();
        assert_eq!(hit, None);
        let floating = layer(&mut doc, "3", true);
        for target in [None, Some(42), Some(73)] {
            assert_eq!(doc.overlays.press_target(target), Some((show, target)));
        }
        let other = layer(&mut doc, "2", false);
        assert_ne!(doc.overlays.press_target(None).unwrap().0, show);
        doc.hide_overlay(other);
        doc.hide_overlay(floating);
        assert_eq!(doc.overlays.press_target(None), Some((show, None)));

        doc.hide_overlay(blocker);
        assert_eq!(doc.overlays.press_target(None), None);
        doc.show_modal(blocker);
        assert_ne!(doc.overlays.press_target(None).unwrap().0, show);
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

// R1 (W2): for every document the highest eligible child or blocker in
// (level, show) order wins. The other document has identical coordinates.
#[test]
fn r1_independent_layers() {
    unsafe {
        for level in [-1, 0, 1] {
            for pass in [false, true] {
                let mut a = mock_doc();
                let mut b = mock_doc();
                let foreign = layer(&mut b, "9", false);
                let lower = layer(&mut a, "0", false);
                let upper = layer(&mut a, &level.to_string(), pass);
                // Overlapping siblings at the same paint level prefer the later child.
                add(&mut a, upper, Tag::View, 50., 0.);
                let child = add(&mut a, upper, Tag::View, 50., 0.);
                for x in [10., 60.] {
                    let expected = if level < 0 {
                        lower
                    } else if x >= 50. {
                        child
                    } else if pass {
                        lower
                    } else {
                        upper
                    };
                    assert_eq!(a.hit_test(x, 10.), expected);
                    assert_eq!(b.hit_test(x, 10.), foreign);
                    assert_ne!(expected, foreign, "cross-document calibration");
                    if level == 0 && x < 50. {
                        assert_ne!(
                            expected,
                            if pass { upper } else { lower },
                            "miss or tie calibration"
                        );
                    }
                }
            }
        }
    }
}

// R2 (W2): for every uninterrupted primary tap outside the same live blocker
// at both endpoints the host gets one recipient on up and visibility stays put.
// OS drag and cancel both terminate the active contact before a late up.
#[test]
fn r2_outside_release() {
    unsafe {
        for surface in [1, 2] {
            for start in [49., 50.] {
                for end in [49., 50.] {
                    for action in [
                        "tap",
                        "drag",
                        "cancel",
                        "replace",
                        "cover",
                        "pass",
                        "pass-child",
                    ] {
                        let mut a = mock_doc();
                        let mut b = mock_doc();
                        let modal = layer(&mut a, "1", false);
                        add(&mut a, modal, Tag::View, 50., 0.);
                        let other = layer(&mut b, "1", false);
                        b.set_host_touch_active(10., 10., surface);
                        a.set_host_touch_active(start, 10., surface);
                        match action {
                            "drag" | "cancel" => {
                                a.set_host_touch_active(0., 0., 0);
                            }
                            "replace" => {
                                a.hide_overlay(modal);
                                a.show_modal(modal);
                            }
                            "cover" => {
                                layer(&mut a, "2", false);
                            }
                            "pass" => {
                                layer(&mut a, "2", true);
                            }
                            "pass-child" => {
                                let floating = layer(&mut a, "2", true);
                                add(&mut a, floating, Tag::View, 0., 0.);
                            }
                            _ => {}
                        }
                        let before = a.overlays.entries.clone();
                        let expected = start < 50. && end < 50. && matches!(action, "tap" | "pass");
                        let (_, target) = a.release_touch(end, 10.);
                        assert!(a.input.active.is_null(), "terminal contact cleared");
                        let (_, duplicate) = a.release_touch(end, 10.);
                        let trace = [target, duplicate];
                        let owed = [if expected { modal } else { null_mut() }, null_mut()];
                        assert_eq!(trace, owed, "{action} {start} -> {end}");
                        assert_ne!(owed, [modal, modal], "double delivery calibration");
                        if !expected {
                            assert_ne!(owed, [modal, null_mut()], "premature delivery calibration");
                        }
                        assert_eq!(before, a.overlays.entries);
                        assert_eq!(b.release_touch(10., 10.).1, other);
                    }
                }
            }
        }
    }
}
