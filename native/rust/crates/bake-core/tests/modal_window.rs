mod support;
use bake_core::overlay::CloseAction;
use bake_core::tags::Tag;
use bake_host::MockViewId;
use std::ptr::null_mut;
use support::mock_doc;

#[test]
fn hoisted_modal_uses_window_coordinates_even_under_an_offset_parent() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(
            "body { margin: 0 } .section { margin: 1200px 0 0 20px; width: 240px; height: 50px }
             bake-modal { position: fixed; inset: 0; margin: 0; padding: 0; border: 0;
                          width: 100vw; height: 100dvh; max-width: none; max-height: none }",
        );
        let section = doc.create_node(Tag::View);
        doc.set_class_list(section, "section");
        let modal = doc.create_node(Tag::Modal);
        doc.insert_node(doc.root, section, null_mut());
        doc.insert_node(section, modal, null_mut());
        doc.show_modal(modal);
        doc.set_modal_viewport(390., 844., 59., 0., 34., 0.);
        doc.commit(390., 700.);
        let host_frame = doc.host.views[&MockViewId((*modal).view as usize)]
            .frame
            .unwrap();
        assert_eq!((host_frame.x, host_frame.y), (0., 0.));
        assert_eq!((host_frame.w, host_frame.h), (390., 844.));
        assert!((*modal).applied.sticky.is_none());
        let rect = doc.node_rect(modal);
        assert_eq!((rect.x, rect.y), (0., 0.));
        doc.clear_modal_viewport();
        doc.commit(390., 700.);
        assert!((*modal).applied.sticky.is_some());
        let restored = doc.host.views[&MockViewId((*modal).view as usize)]
            .frame
            .unwrap();
        assert_eq!((restored.x, restored.y), (-20., -1200.));
    }
}

#[test]
fn explicit_layers_reorder_pass_hits_and_restore_focus() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet("bake-modal {position:fixed; inset:0; width:100vw; height:100dvh; margin:0}");
        let make = |doc: &mut bake_core::doc::Doc<bake_host::MockHostConfig>, level| {
            let node = doc.create_node(Tag::Modal);
            doc.set_attr(node, "data-bake-level", Some(level));
            doc.set_attr(node, "aria-modal", Some("true"));
            doc.insert_node(doc.root, node, null_mut());
            doc.show_modal(node);
            node
        };
        let trigger = doc.create_node(Tag::View);
        doc.set_attr(trigger, "tabindex", Some("0"));
        doc.insert_node(doc.root, trigger, null_mut());
        doc.focus_node(trigger, false);
        let first = make(&mut doc, "2");
        let button = doc.create_node(Tag::View);
        doc.set_attr(button, "tabindex", Some("0"));
        doc.insert_node(first, button, null_mut());
        doc.commit(320., 400.);
        assert_eq!(doc.input.focused, button);
        assert_eq!(doc.focus_next(true), button);
        let second = make(&mut doc, "1");
        doc.commit(320., 400.);
        assert_eq!(doc.overlays.top_modal(), Some(first));
        doc.set_attr(first, "data-bake-level", Some("1"));
        doc.commit(320., 400.);
        assert_eq!(doc.overlays.top_modal(), Some(second));
        assert!(doc.root_scroll_locked());
        assert!(!doc.dismiss_top_overlay());
        assert_eq!(doc.request_close(), CloseAction::None);
        assert_eq!(doc.overlays.top_modal(), Some(second));
        doc.set_attr(second, "data-bake-pass", Some("true"));
        doc.commit(320., 400.);
        assert_eq!(doc.request_close(), CloseAction::None);
        assert!(doc.overlays.is_open(second));
        assert_eq!(doc.hit_test(10., 10.), first);
        assert_eq!(doc.overlays.focus_scope(), Some(first));
        doc.remove_node(doc.root, first);
        doc.commit(320., 400.);
        assert_eq!(doc.input.focused, trigger);
        assert!(!doc.root_scroll_locked());
        assert!(!doc.overlays.is_open(first));
        assert_ne!(doc.hit_test(10., 10.), second);

        doc.load_stylesheet(".anchor { position:fixed; top:40px; left:30px; width:80px; height:20px; anchor-name:--a }
            .menu { position:fixed; position-anchor:--a; top:anchor(bottom); left:anchor(left); width:90px; height:24px }");
        doc.set_class_list(trigger, "anchor");
        let menu = doc.create_node(Tag::View);
        doc.set_class_list(menu, "menu");
        doc.insert_node(second, menu, null_mut());
        doc.commit(320., 400.);
        let rect = doc.node_rect(menu);
        assert_eq!((rect.x, rect.y), (30., 60.));
        assert_eq!(doc.hit_test(45., 70.), menu);
    }
}

#[test]
fn a_pressed_opener_can_differ_from_the_keyboard_focus() {
    unsafe {
        let mut doc = mock_doc();
        let keyboard = doc.create_node(Tag::View);
        let trigger = doc.create_node(Tag::View);
        let modal = doc.create_node(Tag::Modal);
        let first = doc.create_node(Tag::View);
        for node in [keyboard, trigger, modal] {
            doc.insert_node(doc.root, node, null_mut());
        }
        doc.insert_node(modal, first, null_mut());
        for control in [keyboard, trigger, first] {
            doc.set_attr(control, "tabindex", Some("0"));
        }
        doc.set_attr(modal, "data-bake-level", Some("0"));
        doc.set_attr(modal, "aria-modal", Some("true"));
        doc.focus_node(keyboard, false);
        doc.show_modal_from(modal, trigger);
        doc.commit(320., 400.);
        assert_eq!(doc.input.focused, first);
        doc.remove_node(doc.root, modal);
        doc.commit(320., 400.);
        assert_eq!(doc.input.focused, trigger);
    }
}

#[test]
fn absent_or_detached_opener_restores_keyboard_focus_before_tab_order() {
    unsafe {
        let mut doc = mock_doc();
        let first = doc.create_node(Tag::View);
        let keyboard = doc.create_node(Tag::View);
        let detached = doc.create_node(Tag::View);
        for node in [first, keyboard, detached] {
            doc.set_attr(node, "tabindex", Some("0"));
        }
        doc.insert_node(doc.root, first, null_mut());
        doc.insert_node(doc.root, keyboard, null_mut());
        doc.focus_node(keyboard, false);
        for opener in [None, Some(detached)] {
            let modal = doc.create_node(Tag::Modal);
            doc.set_attr(modal, "data-bake-level", Some("0"));
            doc.set_attr(modal, "aria-modal", Some("true"));
            doc.insert_node(doc.root, modal, null_mut());
            if let Some(node) = opener {
                doc.show_modal_from(modal, node);
            } else {
                doc.show_modal(modal);
            }
            doc.commit(320., 400.);
            assert!(doc.input.focused.is_null());
            doc.remove_node(doc.root, modal);
            doc.commit(320., 400.);
            assert_eq!(doc.input.focused, keyboard);
        }
    }
}

#[test]
fn modal_emits_css_children_instead_of_masked_sheet_leaf_in_layout_dump() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(
            "body { margin: 0 }
             bake-modal { position: fixed; inset: 0; margin: 0; padding: 0; border: 0;
                          width: 100vw; height: 100dvh; max-width: none; max-height: none;
                          display: flex; flex-direction: column }
             .panel { margin: 40px 0 0 20px; width: 200px; height: 80px }
             .item { height: 24px }",
        );
        let modal = doc.create_node(Tag::Modal);
        let panel = doc.create_node(Tag::View);
        doc.set_class_list(panel, "panel");
        let label = doc.create_node(Tag::Text);
        doc.set_class_list(label, "item");
        doc.set_text(label, "Menu action");
        doc.insert_node(doc.root, modal, null_mut());
        doc.insert_node(modal, panel, null_mut());
        doc.insert_node(panel, label, null_mut());
        doc.show_modal(modal);
        doc.commit(390., 844.);

        let dump = doc.layout_dump_json();
        let parsed: serde_json::Value =
            serde_json::from_str(&dump).expect("valid layout_dump_json");
        let nodes = parsed["nodes"].as_array().expect("nodes array");
        assert!(
            nodes.iter().all(|n| n["role"].as_str() != Some("sheet")),
            "CSS-drawn modal must never emit role=\"sheet\": {dump}"
        );
        let by_path = |path: &str| {
            nodes
                .iter()
                .find(|n| n["path"].as_str() == Some(path))
                .unwrap_or_else(|| panic!("missing node {path} in {dump}"))
        };
        let rect_of = |node: &serde_json::Value| -> [f64; 4] {
            let arr = node["rect"].as_array().expect("rect array");
            [
                arr[0].as_f64().unwrap(),
                arr[1].as_f64().unwrap(),
                arr[2].as_f64().unwrap(),
                arr[3].as_f64().unwrap(),
            ]
        };

        let modal_node = by_path("0");
        assert_eq!(modal_node["tag"].as_str(), Some("bake-modal"));
        assert_eq!(modal_node["role"].as_str(), Some("box"));
        assert_eq!(rect_of(modal_node), [0.0, 0.0, 390.0, 844.0]);

        let panel_node = by_path("0/0");
        assert_eq!(panel_node["tag"].as_str(), Some("bake-container"));
        assert_eq!(panel_node["role"].as_str(), Some("box"));
        assert_eq!(rect_of(panel_node), [20.0, 40.0, 200.0, 80.0]);

        let label_node = by_path("0/0/0");
        assert_eq!(label_node["tag"].as_str(), Some("bake-text"));
        assert_eq!(label_node["role"].as_str(), Some("text"));
        assert_eq!(label_node["text"].as_str(), Some("Menu action"));
    }
}
