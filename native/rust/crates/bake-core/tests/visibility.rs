//! `visibility: hidden`, as Chromium paints it: the box paints nothing of its own (background,
//! border, shadow, text) and takes no hits, while it keeps its place in the layout and a
//! descendant with `visibility: visible` still paints. A popover mounted hidden and placed in a
//! later commit (examples/element-api: @floating-ui/core resolves its position in a microtask)
//! is never seen at (0,0) before it is placed.

#![allow(unsafe_op_in_unsafe_fn)]

use std::ffi::c_void;

mod support;
use support::mock_doc;
use bake_core::node::Node;
use bake_core::place::PagePlace;
use bake_core::style::{AppliedVisual, Frame};
use bake_core::tags::Tag;

unsafe extern "C" fn measure(
    _ctx: *mut c_void,
    _utf8: *const u8,
    len: usize,
    font_size: f32,
    _weight: u16,
    _max_lines: u8,
    _max_w: f32,
    out_w: *mut f32,
    out_h: *mut f32,
) {
    *out_w = len as f32 * font_size * 0.6;
    *out_h = (font_size * 1.25).round();
}

unsafe fn visual(doc: &support::MockDoc, n: *mut Node) -> AppliedVisual {
    doc.host.views[&bake_host::MockViewId((*n).view as usize)].visual.unwrap().into()
}

unsafe fn text_alpha(doc: &support::MockDoc, n: *mut Node) -> u32 {
    let view = &doc.host.views[&bake_host::MockViewId((*n).view as usize)];
    view.text_runs.as_ref().unwrap().runs[0].argb >> 24
}

/// Paints nothing of its own: no background, gradient, border or shadow.
fn paints_nothing(v: &AppliedVisual) -> bool {
    v.bg_argb >> 24 == 0
        && v.gradient.stop_count == 0
        && (v.border_width == 0.0 || v.border_argb >> 24 == 0)
        && !v.shadow.is_visible()
}

const CSS: &str = r#"
    body { margin: 0; font-size: 16px; color: #111111; }
    .popover { box-sizing:content-box; position: fixed; left: 0; top: 0; width: 200px; padding: 8px; visibility: hidden;
               background: rgb(255, 255, 255); border: 1px solid rgb(229, 229, 229);
               box-shadow: 0 10px 15px -3px rgba(0, 0, 0, 0.1); }
    .popover.placed { visibility: visible; left: 16px; top: 140px; }
    .title { color: rgb(113, 113, 122); }
    .shown { visibility: visible; background: rgb(0, 0, 255); }
"#;

#[test]
fn a_hidden_box_paints_nothing_until_it_is_visible() {
    unsafe {
        let mut doc = mock_doc();
        doc.hooks_mut().measure_text = Some(measure);
        doc.load_stylesheet(CSS);
        let root = doc.root;
        let pop = doc.create_node(Tag::View);
        doc.set_class_list(pop, "popover");
        let title = doc.create_node(Tag::Text);
        doc.set_class_list(title, "title");
        doc.set_text(title, "Placement: …");
        doc.insert_node(pop, title, std::ptr::null_mut());
        let shown = doc.create_node(Tag::View);
        doc.set_class_list(shown, "shown");
        doc.insert_node(pop, shown, std::ptr::null_mut());
        // A field the platform draws (UITextField, EditText) has nothing of its own the core
        // could leave unpainted: the whole view is not drawn.
        let input = doc.create_node(Tag::TextInput);
        doc.insert_node(pop, input, std::ptr::null_mut());
        doc.insert_node(root, pop, std::ptr::null_mut());
        doc.commit(390.0, 844.0);

        // Mounted hidden at (0,0): nothing of it is drawn there, its text included.
        assert!(paints_nothing(&visual(&doc, pop)), "a visibility: hidden box paints no background, border or shadow: {:?}", visual(&doc, pop));
        assert_eq!(text_alpha(&doc, title), 0, "its text inherits visibility: hidden and is not drawn");
        assert_eq!(visual(&doc, input).opacity, 0.0, "a platform-drawn field in a hidden box is not drawn");
        // A descendant that is visible again paints (Chromium shows it).
        assert_eq!(visual(&doc, shown).bg_argb, 0xFF00_00FF);
        // It keeps its box in the layout.
        assert_eq!((*pop).applied.frame.unwrap().w, 218.0);

        // Placed: drawn where it belongs, with everything it paints.
        doc.set_class_list(pop, "popover placed");
        doc.commit(390.0, 844.0);
        let v = visual(&doc, pop);
        assert_eq!(v.bg_argb, 0xFFFF_FFFF);
        assert_eq!(v.border_argb, 0xFFE5_E5E5);
        assert!(v.shadow.is_visible());
        assert_eq!(text_alpha(&doc, title), 0xFF);
        assert_eq!(visual(&doc, input).opacity, 1.0);
        let f = (*pop).applied.frame.unwrap();
        assert_eq!((f.x, f.y), (16.0, 140.0));
    }
}

/// CSS Display §2.2: a `display: none` element generates no box for itself or its descendants, so
/// the core must create zero host views for a `display: none` subtree (e.g. a closed Radix Select's
/// `SelectContentFragment`), create and attach them cleanly when shown, and detach when hidden again.
#[test]
fn display_none_subtree_creates_zero_host_views_until_shown() {
    unsafe {
        let mut doc = mock_doc();
        doc.hooks_mut().measure_text = Some(measure);
        doc.load_stylesheet(".hide { display: none; } .show { display: block; width: 100px; height: 20px; }");
        let root = doc.root;
        let first = doc.create_node(Tag::View);
        doc.set_class_list(first, "show");
        doc.insert_node(root, first, std::ptr::null_mut());

        let hidden = doc.create_node(Tag::View);
        doc.set_class_list(hidden, "hide");
        let child = doc.create_node(Tag::Text);
        doc.set_text(child, "Hidden option");
        doc.insert_node(hidden, child, std::ptr::null_mut());
        doc.insert_node(root, hidden, std::ptr::null_mut());

        let last = doc.create_node(Tag::View);
        doc.set_class_list(last, "show");
        doc.insert_node(root, last, std::ptr::null_mut());

        doc.commit(390.0, 844.0);
        assert_eq!(doc.host.views_created, 2, "only the 2 visible siblings get host views; display:none subtree gets 0");
        assert!((*hidden).view.is_null() && (*child).view.is_null());
        // `last` sits at host subview index 1 (right after `first`), not index 2.
        assert_eq!(doc.host.calls.iter().rev().find_map(|call| match call {
            bake_host::HostCall::InsertChild { index, .. } => Some(*index),
            _ => None,
        }).unwrap(), 1);

        // Showing the hidden subtree creates its 2 views and attaches at index 1.
        doc.set_class_list(hidden, "show");
        doc.commit(390.0, 844.0);
        assert_eq!(doc.host.views_created, 4);
        assert!(!(*hidden).view.is_null() && (*hidden).view_attached);
        assert!(!(*child).view.is_null() && (*child).view_attached);

        // Hiding again detaches `hidden` cleanly from its parent.
        doc.set_class_list(hidden, "hide");
        doc.commit(390.0, 844.0);
        assert_eq!(doc.host.calls.iter().filter(|c| matches!(c, bake_host::HostCall::RemoveChild { .. })).count(), 1);
        assert!(!(*hidden).view_attached);
    }
}

/// HTML Top Layer / CSS Positioning 4: an open `popover` in the top layer paints above every
/// non-top-layer sibling regardless of author `z-index` (e.g. a `fixed inset-0 z-40` detail panel),
/// and later top-layer overlays stack above earlier ones.
#[test]
fn top_layer_popover_paints_above_author_z_index() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(
            r#"
            .panel { position: fixed; inset: 0; z-index: 40; background: #fff; }
            .pop { position: fixed; top: 40px; left: 20px; width: 200px; height: 80px; background: #fff; }
            "#,
        );
        let root = doc.root;
        let panel = doc.create_node(Tag::View);
        doc.set_class_list(panel, "panel");
        doc.insert_node(root, panel, std::ptr::null_mut());

        let pop = doc.create_node(Tag::View);
        doc.set_class_list(pop, "pop");
        doc.insert_node(root, pop, std::ptr::null_mut());

        doc.set_attr(pop, "data-bake-level", Some("0"));
        doc.set_attr(pop, "data-bake-pass", Some("true"));
        doc.show_modal(pop);
        doc.commit(390.0, 844.0);

        let panel_z = visual(&doc, panel).z_index;
        let pop_z = visual(&doc, pop).z_index;
        assert_eq!(panel_z, 40);
        assert!(
            pop_z > panel_z,
            "open top-layer popover z_index ({pop_z}) must exceed author z-index ({panel_z})"
        );

        // Closing the popover restores its author z_index (0).
        doc.hide_overlay(pop);
        doc.commit(390.0, 844.0);
        assert_eq!((*pop).computed.z_index, 0);
    }
}

/// CSS Display 3 §2.5. For every node with computed display:none, the snapped
/// frame and every descendant's are 0×0. Chromium also reports a zero origin.
#[test]
fn display_none_clears_and_restores_subtree_frames() {
    use bake_host::{HostCall, MockViewId};

    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet("
            body { margin: 0; }
            .outer { padding: 11px; margin-top: 8px; }
            .moved { margin-top: 18px; }
            .panel { display: flex; height: 60px; padding: 5px; }
            .child { width: 80px; height: 40px; padding: 3px; }
            .leaf { position: relative; width: 24px; height: 12px; }
            .hide { display: none; }
        ");
        let [outer, panel, child, leaf] = std::array::from_fn(|_| doc.create_node(Tag::View));
        let root = doc.root;
        for (parent, node, class) in [
            (root, outer, "outer"), (outer, panel, "panel hide"),
            (panel, child, "child"), (child, leaf, "leaf"),
        ] {
            doc.set_class_list(node, class);
            doc.insert_node(parent, node, std::ptr::null_mut());
        }

        for (step, hidden) in [true, false, true, false].into_iter().enumerate() {
            doc.host.calls.clear();
            doc.set_class_list(panel, if hidden { "panel hide" } else { "panel" });
            doc.commit(390.0, 844.0);
            for (node, shown) in [
                (panel, Frame { x: 11., y: 11., w: 368., h: 60. }),
                (child, Frame { x: 5., y: 5., w: 80., h: 40. }),
                (leaf, Frame { x: 3., y: 3., w: 24., h: 12. }),
            ] {
                let f = if hidden { Frame::default() } else { shown };
                assert_eq!(doc.node_layout_frame(node), f, "layout at step {step}");
                assert_eq!((*node).applied.snapped_frame, Some(f), "snap at step {step}");
                if hidden {
                    assert_eq!(doc.node_rect(node), Frame::default());
                    assert_eq!((*node).applied.place, PagePlace::ORIGIN);
                    assert!((*node).applied.lifted.is_none());
                }
                if step == 0 {
                    assert!((*node).view.is_null());
                } else {
                    let id = MockViewId((*node).view as usize);
                    // The positioned leaf is attached to the root while shown.
                    let expected = if node == leaf && !hidden {
                        bake_host::Frame::new(19., 27., 24., 12.)
                    } else {
                        bake_host::Frame::new(f.x, f.y, f.w, f.h)
                    };
                    assert!(doc.host.calls.contains(&HostCall::SetFrame { view: id, frame: expected }),
                        "missing frame for {id:?} at step {step}");
                }
            }
            if step == 2 {
                doc.host.calls.clear();
                doc.commit(390., 900.);
                assert!(!doc.host.calls.iter().any(|call| matches!(call, HostCall::SetFrame { .. })));
            }
        }
        // Only the lifted origin changes when an ancestor moves after restoration.
        doc.set_class_list(outer, "outer moved");
        doc.commit(390., 844.);
        let view = &doc.host.views[&MockViewId((*leaf).view as usize)];
        assert_eq!(view.frame, Some(bake_host::Frame::new(19., 37., 24., 12.)));
    }
}

#[test]
fn external_chrome_keeps_its_view_without_a_page_box() {
    use bake_core::custom_view::{CUSTOM_TYPE_HEADER, CUSTOM_TYPE_TABBAR};

    unsafe {
        for (kind, height) in [(CUSTOM_TYPE_HEADER, 44.), (CUSTOM_TYPE_TABBAR, 50.)] {
            let mut doc = mock_doc();
            let root = doc.root;
            let bar = doc.create_custom_node(kind);
            doc.set_custom_payload(bar, r#"{"title":"Home"}"#);
            doc.insert_node(root, bar, std::ptr::null_mut());
            for (header, tabs) in [(true, false), (false, true), (true, false)] {
                doc.set_external_chrome(header, tabs);
                let external = if kind == CUSTOM_TYPE_HEADER { header } else { tabs };
                doc.commit(390., 844.);
                let expected = if external { Frame::default() } else {
                    Frame { x: 0., y: 0., w: 390., h: height }
                };
                assert_eq!(doc.node_layout_frame(bar), expected);
                assert_eq!((*bar).applied.snapped_frame, Some(expected));
                assert!((*bar).view_attached);
            }
        }
    }
}

/// A host puts native chrome outside the page, so the bar does not leave with the parent that is not displayed.
/// The core takes it out itself, once, and puts it back when the parent returns.
#[test]
fn native_chrome_leaves_with_a_parent_that_is_not_displayed() {
    use bake_core::custom_view::{CUSTOM_TYPE_HEADER, CUSTOM_TYPE_TABBAR};
    use bake_core::tags::{DISPLAY_FLEX, DISPLAY_NONE};
    use bake_core::style_keys::{StyleKey, UNIT_POINT};
    use bake_host::{HostCall, MockViewId};

    unsafe {
        for (kind, depth) in [(CUSTOM_TYPE_HEADER, 1), (CUSTOM_TYPE_TABBAR, 1), (CUSTOM_TYPE_TABBAR, 6)] {
            let mut doc = mock_doc();
            doc.set_external_chrome(true, true);
            let outer = doc.create_node(Tag::View);
            doc.insert_node(doc.root, outer, std::ptr::null_mut());
            let mut parent = outer;
            for _ in 1..depth {
                let view = doc.create_node(Tag::View);
                doc.insert_node(parent, view, std::ptr::null_mut());
                parent = view;
            }
            let bar = doc.create_custom_node(kind);
            doc.set_custom_payload(bar, r#"{"title":"Home"}"#);
            doc.insert_node(parent, bar, std::ptr::null_mut());
            doc.commit(390., 844.);
            let (view, home) = (MockViewId((*bar).view as usize), MockViewId((*parent).view as usize));
            assert!(doc.host.views[&home].children.contains(&view), "SETUP: the bar is not in the page");

            // What a commit asks the host to do with the place of the bar.
            let mut moves = |doc: &mut bake_core::doc::Doc<bake_host::MockHostConfig>, display: Option<u8>| {
                doc.host.calls.clear();
                if let Some(display) = display {
                    doc.update_style(outer, StyleKey::Display, display as f64, UNIT_POINT);
                }
                doc.commit(390., 844.);
                doc.host.calls.iter().fold((0, 0), |(out, back), call| match call {
                    HostCall::RemoveChild { child, .. } if *child == view => (out + 1, back),
                    HostCall::InsertChild { child, .. } if *child == view => (out, back + 1),
                    _ => (out, back),
                })
            };
            let at = format!("custom type {kind} under {depth} views");
            for _ in 0..2 {
                assert_eq!(moves(&mut doc, Some(DISPLAY_NONE)), (1, 0), "{at}: the parent goes");
                assert!(!doc.host.views[&home].children.contains(&view), "{at}: still there");
                assert_eq!(moves(&mut doc, None), (0, 0), "{at}: a commit while it is away");
                doc.set_custom_payload(bar, r#"{"title":"Later"}"#);
                assert_eq!(moves(&mut doc, None), (0, 0), "{at}: a new payload while it is away");
                assert_eq!(moves(&mut doc, Some(DISPLAY_FLEX)), (0, 1), "{at}: the parent returns");
                assert!(doc.host.views[&home].children.contains(&view), "{at}: not back");
                assert_eq!(moves(&mut doc, None), (0, 0), "{at}: a commit after it");
                doc.set_custom_payload(bar, r#"{"title":"Home"}"#);
                assert_eq!(moves(&mut doc, None), (0, 0), "{at}: a new payload");
            }
        }
    }
}

#[test]
fn display_none_clears_nested_inline_boxes() {
    unsafe {
        let mut doc = mock_doc();
        doc.hooks_mut().measure_text = Some(measure);
        doc.load_stylesheet("bake-text { display: inline; } .hide { display: none; }");
        let root = doc.root;
        let paragraph = doc.create_node(Tag::Text);
        let span = doc.create_node(Tag::Text);
        let leaf = doc.create_node(Tag::Text);
        doc.insert_node(root, paragraph, std::ptr::null_mut());
        let wrapper = doc.create_node(Tag::Text);
        doc.insert_node(paragraph, wrapper, std::ptr::null_mut());
        doc.insert_node(wrapper, span, std::ptr::null_mut());
        doc.insert_node(span, leaf, std::ptr::null_mut());
        doc.set_text(leaf, "inline");
        for class in ["", "hide", ""] {
            doc.set_class_list(span, class);
            doc.commit(390., 844.);
            for node in [span, leaf] {
                if class == "hide" {
                    assert_eq!(doc.node_layout_frame(node), Default::default());
                    assert_eq!((*node).applied.snapped_frame, Some(Default::default()));
                } else {
                    assert!(doc.node_layout_frame(node).w > 0.);
                    assert!((*node).applied.snapped_frame.unwrap_or(doc.node_layout_frame(node)).w > 0.);
                }
            }
        }
    }
}

#[test]
fn hidden_header_keeps_its_payload_view_and_clears_its_children() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet("
            bake-header { display: none; position: absolute; }
            .item { width: 32px; height: 24px; }
        ");
        let root = doc.root;
        let header = doc.create_custom_node(bake_core::custom_view::CUSTOM_TYPE_HEADER);
        let item = doc.create_node(Tag::View);
        doc.set_class_list(item, "item");
        let outer = doc.create_node(Tag::View);
        doc.insert_node(root, outer, std::ptr::null_mut());
        doc.insert_node(outer, header, std::ptr::null_mut());
        doc.insert_node(header, item, std::ptr::null_mut());
        doc.set_custom_payload(header, r#"{"hidden":true}"#);
        doc.commit(390., 844.);
        assert!((*header).view_attached);
        assert!((*item).view.is_null());
        doc.set_custom_payload(header, r#"{"hidden":false}"#);
        doc.commit(390., 844.);
        assert_eq!(doc.node_layout_frame(item).w, 32.);
        let view = (*header).view;
        doc.set_custom_payload(header, r#"{"hidden":true}"#);
        doc.commit(390., 844.);
        assert!((*header).view_attached);
        assert_eq!((*header).view, view);
        for node in [header, item] {
            assert_eq!((*node).applied.snapped_frame, Some(Frame::default()));
            assert_eq!(doc.node_layout_frame(node), Frame::default());
        }
    }
}

#[test]
fn first_view_gets_a_frame_even_when_it_opens_at_zero_size() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet("body { margin: 0; } .hide { display: none; } .empty { width: 0; height: 0; }");
        let root = doc.root;
        let node = doc.create_node(Tag::View);
        doc.insert_node(root, node, std::ptr::null_mut());
        doc.set_class_list(node, "hide");
        doc.commit(390., 844.);
        doc.set_class_list(node, "empty");
        doc.commit(390., 844.);
        let view = &doc.host.views[&bake_host::MockViewId((*node).view as usize)];
        assert_eq!(view.frame, Some(bake_host::Frame::ZERO));
    }
}
