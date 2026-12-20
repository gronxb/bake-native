//! The native view tree must place a viewport button above later page content while its
//! layout and event ancestry still belong to the inner scroller.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use support::mock_doc;
use bake_core::style_keys::{StyleKey, UNIT_POINT, UNIT_UNSET};
use bake_core::tags::Tag;
use std::ptr::null_mut;

#[path = "support/hierarchy.rs"]
mod hierarchy;
use hierarchy::{ROOT, origin, parent, removals};

#[test]
fn fixed_view_escapes_overflow_but_respects_a_transform_and_its_wrappers_lifetime() {
    let root = ROOT;
    let mut doc = mock_doc();
    unsafe {
        doc.load_stylesheet(
            "body { margin: 0 }
         .list { height: 150px; margin: 20px; overflow: auto }
         .local { transform: translateX(0px) }
         .hidden { display: none }
         .fab { position: fixed; right: 16px; bottom: 16px; width: 48px; height: 48px }",
        );
        let list = doc.create_node(Tag::View);
        let button = doc.create_node(Tag::View);
        doc.set_class_list(list, "list");
        doc.set_class_list(button, "fab");
        doc.insert_node(list, button, null_mut());
        doc.insert_node(doc.root, list, null_mut());
        doc.commit(390.0, 844.0);
        let v = (*button).view;
        assert_eq!(parent(&doc, v).unwrap(), root);
        assert_eq!(origin(&doc, v), (326.0, 780.0));
        assert_eq!((*button).parent, list);

        doc.set_class_list(list, "list local");
        doc.commit(390.0, 844.0);
        assert_eq!(parent(&doc, v).unwrap(), (*list).view);
        assert_eq!(origin(&doc, v), (286.0, 86.0));
        doc.set_class_list(list, "list");
        doc.commit(390.0, 844.0);
        assert_eq!(parent(&doc, v).unwrap(), root);
        doc.set_class_list(list, "list hidden");
        doc.commit(390.0, 844.0);
        assert!(parent(&doc, v).is_none());

        doc.set_class_list(list, "list");
        doc.commit(390.0, 844.0);
        assert_eq!(parent(&doc, v).unwrap(), root);
        doc.remove_node(doc.root, list);
        assert!(parent(&doc, v).is_none());
        assert_eq!(removals(&doc).last(), Some((root, v)));
    }
}

#[test]
fn opening_an_overlay_escapes_its_clipped_stacking_context_for_paint_and_input() {
    let root = ROOT;
    let mut doc = mock_doc();
    unsafe {
        doc.load_stylesheet(
            "body { margin: 0 }
             .clip { width: 80px; height: 40px; overflow: hidden; position: relative;
                     z-index: 1; transform: translateX(25px) }
             .menu { position: fixed; inset: auto; top: 60px; left: 10px; width: 100px; height: 50px;
                     margin: 0; padding: 0; border: 0 }",
        );
        let clip = doc.create_node(Tag::View);
        let menu = doc.create_node(Tag::View);
        doc.set_class_list(clip, "clip");
        doc.set_class_list(menu, "menu");
        doc.insert_node(clip, menu, null_mut());
        doc.insert_node(doc.root, clip, null_mut());
        doc.commit(390.0, 844.0);
        for _ in 0..2 {
            doc.set_attr(menu, "data-bake-level", Some("0"));
            doc.set_attr(menu, "data-bake-pass", Some("true"));
            doc.show_modal(menu);
            doc.commit(390.0, 844.0);
            let v = (*menu).view;
            assert_eq!(parent(&doc, v).unwrap(), root);
            assert_eq!(origin(&doc, v), (10.0, 60.0));
            assert_eq!((*menu).parent, clip);
            assert_eq!(bake_core::events::hit_test(doc.root, &doc.overlays, 13.0, 62.0), menu);
            assert_eq!(bake_core::events::bounding_client_rect(menu).x, 10.0);
            assert!(doc.layout_dump_json().contains("\"rect\":[10,60,100,50]"));
            doc.hide_overlay(menu);
            doc.commit(390.0, 844.0);
            assert_eq!(parent(&doc, v), Some((*clip).view));
            assert_ne!(bake_core::events::hit_test(doc.root, &doc.overlays, 13.0, 62.0), menu);
        }
    }
}

#[test]
fn pure_3d_identity_transforms_establish_fixed_containing_block() {
    let root = ROOT;
    let mut doc = mock_doc();
    unsafe {
        doc.load_stylesheet(
            "body { margin: 0 }
             .spacer { height: 120px }
             .box { margin-left: 40px; width: 200px; height: 100px }
             .tz { transform: translateZ(0) }
             .sz { transform: scaleZ(1) }
             .t3d { transform: translate3d(0, 0, 0) }
             .s3d { transform: scale3d(1, 1, 1) }
             .none { transform: none }
             .child { position: fixed; top: 0; left: 0; width: 60px; height: 24px }",
        );
        let spacer = doc.create_node(Tag::View);
        let container = doc.create_node(Tag::View);
        let child = doc.create_node(Tag::View);
        doc.set_class_list(spacer, "spacer");
        doc.set_class_list(container, "box tz");
        doc.set_class_list(child, "child");
        doc.insert_node(container, child, null_mut());
        doc.insert_node(doc.root, spacer, null_mut());
        doc.insert_node(doc.root, container, null_mut());

        for cls in ["box tz", "box sz", "box t3d", "box s3d"] {
            doc.set_class_list(container, cls);
            doc.commit(390.0, 844.0);
            let v = (*child).view;
            assert!(
                (*container).computed.establishes_fixed_cb(),
                "{cls} must establish a fixed containing block"
            );
            assert_eq!(
                doc.computed_style_prop(container, "transform"),
                "matrix(1, 0, 0, 1, 0, 0)",
                "{cls}: getComputedStyle(container).transform must report identity matrix"
            );
            assert_eq!(
                parent(&doc, v).unwrap(),
                (*container).view,
                "{cls}: fixed child must stay under container, not lift to root"
            );
            assert_eq!(
                origin(&doc, v),
                (0.0, 0.0),
                "{cls}: fixed child frame must be (0, 0) relative to container"
            );
            assert!(
                (*child).applied.sticky.is_none(),
                "{cls}: fixed child inside transformed CB must not have viewport sticky pinning"
            );
            let rect = bake_core::events::bounding_client_rect(child);
            assert_eq!(
                (rect.x, rect.y),
                (40.0, 120.0),
                "{cls}: fixed child must land at container origin (40, 120), not viewport (0, 0)"
            );
            assert_eq!(
                bake_core::events::hit_test(doc.root, &doc.overlays, 50.0, 130.0),
                child,
                "{cls}: hit test at container coords must hit fixed child"
            );
        }

        // Resetting to `transform: none` releases the containing block and pins to viewport (0, 0).
        doc.set_class_list(container, "box none");
        doc.commit(390.0, 844.0);
        let v = (*child).view;
        assert!(!(*container).computed.establishes_fixed_cb());
        assert_eq!(doc.computed_style_prop(container, "transform"), "none");
        assert_eq!(parent(&doc, v).unwrap(), root);
        assert_eq!(origin(&doc, v), (0.0, 0.0));
        assert!((*child).applied.sticky.is_some());
        let rect = bake_core::events::bounding_client_rect(child);
        assert_eq!((rect.x, rect.y), (0.0, 0.0));

        // Inline identity transforms (as encoded from `translateZ(0)` / `scaleZ(1)`) must also
        // establish a fixed containing block, report identity matrix, and release on `UNIT_UNSET`.
        for (key, value) in [(StyleKey::TranslateX, 0.0), (StyleKey::ScaleX, 1.0)] {
            doc.set_style(container, key, value, UNIT_POINT);
            doc.commit(390.0, 844.0);
            assert!((*container).computed.establishes_fixed_cb());
            assert_eq!(doc.computed_style_prop(container, "transform"), "matrix(1, 0, 0, 1, 0, 0)");
            assert_eq!(parent(&doc, v).unwrap(), (*container).view);
            assert_eq!(origin(&doc, v), (0.0, 0.0));
            assert!((*child).applied.sticky.is_none());
            let rect = bake_core::events::bounding_client_rect(child);
            assert_eq!((rect.x, rect.y), (40.0, 120.0));

            doc.set_style(container, key, 0.0, UNIT_UNSET);
            doc.commit(390.0, 844.0);
            assert!(!(*container).computed.establishes_fixed_cb());
            assert_eq!(doc.computed_style_prop(container, "transform"), "none");
            assert_eq!(parent(&doc, v).unwrap(), root);
            assert!((*child).applied.sticky.is_some());
            let rect = bake_core::events::bounding_client_rect(child);
            assert_eq!((rect.x, rect.y), (0.0, 0.0));
        }
    }
}
