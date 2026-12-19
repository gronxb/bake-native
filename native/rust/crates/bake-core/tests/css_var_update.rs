//! Integration tests for CSS custom property (`--*`) inheritance and repaint propagation
//! when an ancestor updates custom properties via class, inline `style`, or pseudo-state.

use std::ffi::c_void;
use std::ptr::null_mut;

mod support;
use support::mock_doc;
use support::MockDoc as Doc;

use bake_core::tags::Tag;

fn last_bg(doc: &Doc, view: *mut c_void) -> Option<u32> {
    Some(doc.host.views[&bake_host::MockViewId(view as usize)].visual?.bg_argb)
}

fn visual_count(doc: &Doc, target: *mut c_void) -> usize {
    doc.host.calls.iter().filter(|c| matches!(c, bake_host::HostCall::SetVisual { view, .. } if view.0 == target as usize)).count()
}

fn text_count(doc: &Doc, target: *mut c_void) -> usize {
    doc.host.calls.iter().filter(|c| matches!(c, bake_host::HostCall::SetText { view, .. } if view.0 == target as usize)).count()
}

fn last_payload(doc: &Doc, view: *mut c_void) -> Option<&str> {
    Some(&doc.host.views[&bake_host::MockViewId(view as usize)].custom.as_ref()?.utf8)
}

#[test]
fn parent_class_toggle_repaints_child_var_background() {
    let mut doc = mock_doc();
    unsafe {
        doc.load_stylesheet(
            "
            .theme-red { --bg: #ff0000; }
            .theme-blue { --bg: #0000ff; }
            .box { width: 100px; height: 40px; background-color: var(--bg); }
            ",
        );
        let parent = doc.create_node(Tag::View);
        doc.set_class_list(parent, "theme-red");
        let child = doc.create_node(Tag::View);
        doc.set_class_list(child, "box");
        doc.insert_node(parent, child, null_mut());
        doc.insert_node(doc.root, parent, null_mut());

        doc.commit(390.0, 844.0);
        assert_eq!((*child).computed.background_color, 0xFFFF_0000);
        assert_eq!(last_bg(&doc, (*child).view), Some(0xFFFF_0000));
        let before_calls = visual_count(&doc, (*child).view);

        doc.set_class_list(parent, "theme-blue");
        doc.commit(390.0, 844.0);
        assert_eq!((*child).computed.background_color, 0xFF00_00FF);
        assert_eq!(last_bg(&doc, (*child).view), Some(0xFF00_00FF));
        assert!(
            visual_count(&doc, (*child).view) > before_calls,
            "host set_visual must fire on child when parent CSS custom property changes"
        );
    }
}

#[test]
fn parent_inline_style_updates_grandchild_visual_and_layout() {
    let mut doc = mock_doc();
    unsafe {
        doc.load_stylesheet(
            "
            .target { width: var(--w, 80px); height: 40px; background-color: var(--bg, #123456); }
            ",
        );
        let parent = doc.create_node(Tag::View);
        doc.set_attr(parent, "style", Some("--bg: #ff0000; --w: 100px;"));
        let middle = doc.create_node(Tag::View);
        let grandchild = doc.create_node(Tag::View);
        doc.set_class_list(grandchild, "target");
        doc.insert_node(middle, grandchild, null_mut());
        doc.insert_node(parent, middle, null_mut());
        doc.insert_node(doc.root, parent, null_mut());

        doc.commit(390.0, 844.0);
        assert_eq!((*grandchild).computed.background_color, 0xFFFF_0000);
        assert_eq!(last_bg(&doc, (*grandchild).view), Some(0xFFFF_0000));
        assert_eq!((*grandchild).applied.frame.unwrap().w, 100.0);

        doc.set_attr(parent, "style", Some("--bg: #00ff00; --w: 180px;"));
        doc.commit(390.0, 844.0);
        assert_eq!((*grandchild).computed.background_color, 0xFF00_FF00);
        assert_eq!(last_bg(&doc, (*grandchild).view), Some(0xFF00_FF00));
        assert_eq!((*grandchild).applied.frame.unwrap().w, 180.0);
    }
}

#[test]
fn removing_parent_custom_property_restores_var_fallback_with_and_without_stylesheets() {
    // 1. With author stylesheet (class removal)
    {
        let mut doc = mock_doc();
        unsafe {
            doc.load_stylesheet(
                "
                .themed { --bg: #ff0000; }
                .swatch { width: 60px; height: 60px; background-color: var(--bg, #123456); }
                ",
            );
            let parent = doc.create_node(Tag::View);
            doc.set_class_list(parent, "themed");
            let child = doc.create_node(Tag::View);
            doc.set_class_list(child, "swatch");
            doc.insert_node(parent, child, null_mut());
            doc.insert_node(doc.root, parent, null_mut());

            doc.commit(390.0, 844.0);
            assert_eq!((*child).computed.background_color, 0xFFFF_0000);
            assert_eq!(last_bg(&doc, (*child).view), Some(0xFFFF_0000));

            doc.set_class_list(parent, "");
            doc.commit(390.0, 844.0);
            assert_eq!((*child).computed.background_color, 0xFF12_3456);
            assert_eq!(last_bg(&doc, (*child).view), Some(0xFF12_3456));
        }
    }

    // 2. Without any stylesheet (inline style attribute removed on parent)
    {
        let mut doc = mock_doc();
        unsafe {
            let parent = doc.create_node(Tag::View);
            doc.set_attr(parent, "style", Some("--bg: #ff0000;"));
            let middle = doc.create_node(Tag::View);
            let child = doc.create_node(Tag::View);
            doc.set_attr(
                child,
                "style",
                Some("width: 60px; height: 60px; background-color: var(--bg, #123456);"),
            );
            doc.insert_node(middle, child, null_mut());
            doc.insert_node(parent, middle, null_mut());
            doc.insert_node(doc.root, parent, null_mut());

            doc.commit(390.0, 844.0);
            assert_eq!((*child).computed.background_color, 0xFFFF_0000);
            assert_eq!(last_bg(&doc, (*child).view), Some(0xFFFF_0000));

            doc.set_attr(parent, "style", None);
            doc.commit(390.0, 844.0);
            assert_eq!((*child).computed.background_color, 0xFF12_3456);
            assert_eq!(last_bg(&doc, (*child).view), Some(0xFF12_3456));
        }
    }
}

#[test]
fn parent_pseudo_state_change_repaints_grandchild_without_layout_invalidation() {
    let mut doc = mock_doc();
    unsafe {
        doc.load_stylesheet(
            "
            .card { --bg: #ff0000; }
            .card:hover { --bg: #0000ff; }
            .badge { width: 50px; height: 50px; background-color: var(--bg); }
            ",
        );
        let card = doc.create_node(Tag::View);
        doc.set_class_list(card, "card");
        let middle = doc.create_node(Tag::View);
        let badge = doc.create_node(Tag::View);
        doc.set_class_list(badge, "badge");
        doc.insert_node(middle, badge, null_mut());
        doc.insert_node(card, middle, null_mut());
        doc.insert_node(doc.root, card, null_mut());

        doc.commit(390.0, 844.0);
        assert_eq!((*badge).computed.background_color, 0xFFFF_0000);
        assert_eq!(last_bg(&doc, (*badge).view), Some(0xFFFF_0000));

        // Hover updates ElementState::HOVER via DIRTY_STYLE without invalidating layout_state.
        doc.input.set_hover(card);
        doc.commit(390.0, 844.0);
        assert_eq!((*badge).computed.background_color, 0xFF00_00FF);
        assert_eq!(
            last_bg(&doc, (*badge).view),
            Some(0xFF00_00FF),
            "grandchild must receive host set_visual even when layout did not run"
        );
    }
}

#[test]
fn parent_custom_property_updates_descendant_svg() {
    let mut doc = mock_doc();
    unsafe {
        doc.load_stylesheet(
            "
            .a { --accent: #ff0000; }
            .b { --accent: #00aa55; }
            .icon { color: var(--accent); }
            ",
        );
        let parent = doc.create_node(Tag::View);
        doc.set_class_list(parent, "a");

        let svg = doc.create_node(Tag::Svg);
        doc.set_custom_payload(
            svg,
            r#"<svg width="24" height="24"><path class="icon" fill="currentColor" d="M0 0h24v24H0z"/></svg>"#,
        );

        doc.insert_node(parent, svg, null_mut());
        doc.insert_node(doc.root, parent, null_mut());

        doc.commit(390.0, 844.0);
        assert!(
            last_payload(&doc, (*svg).view)
                .unwrap()
                .contains("#ff0000ff"),
            "initial svg should receive #ff0000ff: {:?}",
            last_payload(&doc, (*svg).view)
        );

        doc.set_class_list(parent, "b");
        doc.commit(390.0, 844.0);
        assert!(
            last_payload(&doc, (*svg).view)
                .unwrap()
                .contains("#00aa55ff"),
            "updated svg should receive #00aa55ff: {:?}",
            last_payload(&doc, (*svg).view)
        );
    }
}

#[test]
fn unchanged_custom_properties_do_not_restyle_clean_subtree() {
    let mut doc = mock_doc();
    unsafe {
        doc.load_stylesheet(
            "
            .parent { --bg: #ff0000; opacity: 1; }
            .parent.dim { --bg: #ff0000; opacity: 0.5; }
            .child { width: 40px; height: 40px; background-color: var(--bg); }
            ",
        );
        let parent = doc.create_node(Tag::View);
        doc.set_class_list(parent, "parent");
        let mid = doc.create_node(Tag::View);
        let leaf1 = doc.create_node(Tag::View);
        doc.set_class_list(leaf1, "child");
        let leaf2 = doc.create_node(Tag::View);
        doc.set_class_list(leaf2, "child");
        doc.insert_node(mid, leaf1, null_mut());
        doc.insert_node(mid, leaf2, null_mut());
        doc.insert_node(parent, mid, null_mut());
        doc.insert_node(doc.root, parent, null_mut());

        doc.commit(390.0, 844.0);

        // Toggle a class that keeps `--bg` identical and only changes non-inherited `opacity`.
        doc.set_class_list(parent, "parent dim");
        let stats = doc.commit(390.0, 844.0);
        // Only `root` and `parent` should be visited; `mid`, `leaf1`, `leaf2` stay untouched.
        assert_eq!(
            stats.nodes_visited, 2,
            "unchanged custom properties must not restyle clean descendants"
        );
    }
}

#[test]
fn parent_custom_property_font_family_update_retexts_descendant() {
    let mut doc = mock_doc();
    unsafe {
        doc.load_stylesheet(
            "
            .sans { --font: sans-serif; }
            .mono { --font: monospace; }
            .label { font-family: var(--font); font-size: 16px; }
            ",
        );
        let parent = doc.create_node(Tag::View);
        doc.set_class_list(parent, "sans");
        let label = doc.create_node(Tag::Text);
        doc.set_class_list(label, "label");
        doc.set_text(label, "Hello");
        doc.insert_node(parent, label, null_mut());
        doc.insert_node(doc.root, parent, null_mut());

        doc.commit(390.0, 844.0);
        assert_eq!(doc.computed_style_prop(label, "font-family"), "sans-serif");
        let text_calls_before = text_count(&doc, (*label).view);
        assert!(text_calls_before >= 1);

        doc.set_class_list(parent, "mono");
        doc.commit(390.0, 844.0);
        assert_eq!(doc.computed_style_prop(label, "font-family"), "monospace");
        assert!(
            text_count(&doc, (*label).view) > text_calls_before,
            "host set_text must fire when font-family: var(--font) changes"
        );
    }
}
