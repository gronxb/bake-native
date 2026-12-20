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
use bake_core::style::AppliedVisual;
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
