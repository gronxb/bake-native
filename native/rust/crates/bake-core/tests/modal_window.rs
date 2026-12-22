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

#[test]
fn overlay_stack_exposes_all_open_overlays_in_order_escaping_clip_and_transform() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(
            "body { margin: 0 }
             .ov-clip {
                 position: relative; overflow: hidden; margin: 199px 0 0 24px;
                 width: 300px; height: 44px; z-index: 1; transform: translateX(0px);
             }
             .ov-trigger { anchor-name: --ov-menu; margin: 6px 0 0 16px; width: 120px; height: 32px; }
             bake-modal {
                 position: fixed; inset: 0; margin: 0; padding: 0; border: 0;
                 width: 100vw; height: 100dvh; max-width: none; max-height: none;
             }
             .ov-menu {
                 z-index: 10000; position: fixed; inset: auto; margin: 0; padding: 0; border: 0;
                 position-anchor: --ov-menu; top: calc(anchor(bottom) + 4px); left: anchor(left);
                 width: 200px; height: 66px;
             }
             .ov-center {
                 z-index: 10001; position: fixed; inset: 0; margin: auto; width: 140px; height: 32px;
             }",
        );
        assert_eq!(doc.overlay_count(), 0);
        assert!(doc.overlay_entry(0).is_none());

        let clip = doc.create_node(Tag::View);
        doc.set_class_list(clip, "ov-clip");
        let trigger = doc.create_node(Tag::View);
        doc.set_class_list(trigger, "ov-trigger");
        doc.insert_node(clip, trigger, null_mut());

        let lower_layer = doc.create_node(Tag::Modal);
        doc.set_attr(lower_layer, "data-bake-level", Some("0"));
        doc.set_attr(lower_layer, "data-bake-pass", Some("true"));
        let menu = doc.create_node(Tag::View);
        doc.set_class_list(menu, "ov-menu");
        doc.insert_node(lower_layer, menu, null_mut());
        doc.insert_node(clip, lower_layer, null_mut());
        doc.insert_node(doc.root, clip, null_mut());

        let upper_layer = doc.create_node(Tag::Modal);
        doc.set_attr(upper_layer, "data-bake-level", Some("0"));
        doc.set_attr(upper_layer, "data-bake-pass", Some("true"));
        let center = doc.create_node(Tag::View);
        doc.set_class_list(center, "ov-center");
        doc.insert_node(upper_layer, center, null_mut());
        doc.insert_node(doc.root, upper_layer, null_mut());

        doc.show_modal(lower_layer);
        doc.show_modal(upper_layer);
        doc.commit(390., 844.);

        assert_eq!(doc.overlay_count(), 2);
        let e0 = doc.overlay_entry(0).expect("lower overlay entry");
        let e1 = doc.overlay_entry(1).expect("upper overlay entry");
        assert!(doc.overlay_entry(2).is_none());
        assert_eq!(e0.view, (*lower_layer).view);
        assert_eq!((e0.x, e0.y, e0.width, e0.height), (0., 0., 390., 844.));
        assert_eq!((e0.is_modal, e0.explicit_layer, e0.trap_focus), (0, 1, 0));
        assert_eq!(e1.view, (*upper_layer).view);
        assert_eq!((e1.x, e1.y, e1.width, e1.height), (0., 0., 390., 844.));
        assert_eq!((e1.is_modal, e1.explicit_layer, e1.trap_focus), (0, 1, 0));

        // Hit-test at (100, 274) passes through upper_layer and reaches menu below .ov-clip (bottom 243).
        assert_eq!(doc.hit_test(100., 274.), menu);
        // Layout dump emits <Overlay>/<Modal> as ("bake-modal", "box") and descends into .ov-menu at [40,241,200,66].
        let dump = doc.layout_dump_json();
        assert!(dump.contains("\"tag\":\"bake-modal\",\"role\":\"box\""), "dump missing bake-modal box role: {dump}");
        assert!(dump.contains("\"rect\":[40,241,200,66]"), "dump missing anchored menu rect: {dump}");

        // Reordering level swaps the reported stack order.
        doc.set_attr(lower_layer, "data-bake-level", Some("5"));
        doc.commit(390., 844.);
        assert_eq!(doc.overlay_entry(0).unwrap().view, (*upper_layer).view);
        assert_eq!(doc.overlay_entry(1).unwrap().view, (*lower_layer).view);

        // Two blocking modals with modal_viewport both report window coordinates in stack order.
        doc.set_attr(lower_layer, "data-bake-pass", None);
        doc.set_attr(lower_layer, "aria-modal", Some("true"));
        doc.set_attr(upper_layer, "data-bake-pass", None);
        doc.set_attr(upper_layer, "aria-modal", Some("true"));
        doc.set_modal_viewport(390., 844., 59., 0., 34., 0.);
        doc.commit(390., 700.);
        assert_eq!(doc.overlay_count(), 2);
        let m0 = doc.overlay_entry(0).unwrap();
        let m1 = doc.overlay_entry(1).unwrap();
        assert_eq!(m0.view, (*upper_layer).view);
        assert_eq!((m0.x, m0.y, m0.width, m0.height), (0., 0., 390., 844.));
        assert_eq!((m0.is_modal, m0.trap_focus), (1, 1));
        assert_eq!(m1.view, (*lower_layer).view);
        assert_eq!((m1.x, m1.y, m1.width, m1.height), (0., 0., 390., 844.));
        assert_eq!((m1.is_modal, m1.trap_focus), (1, 1));

        doc.hide_overlay(lower_layer);
        doc.hide_overlay(upper_layer);
        doc.commit(390., 700.);
        assert_eq!(doc.overlay_count(), 0);
    }
}

#[test]
fn baked_open_overlay_registers_in_top_layer_on_frame_zero_without_sheet_hijack() {
    let mut src = mock_doc();
    let css = r#"
        .ov-clip { position: relative; overflow: hidden; width: 300px; height: 44px; margin-top: 199px; margin-left: 24px; }
        .ov-menu { position: fixed; left: 40px; top: 241px; width: 200px; height: 66px; }
        .ov-center { position: fixed; left: 100px; top: 380px; width: 190px; height: 44px; }
    "#;
    let bytes = unsafe {
        src.load_stylesheet(css);
        let clip = src.create_node(Tag::View);
        src.set_class_list(clip, "ov-clip");

        let lower = src.create_node(Tag::Modal);
        src.set_attr(lower, "data-bake-level", Some("0"));
        src.set_attr(lower, "data-bake-pass", Some("true"));
        src.set_attr(lower, "open", Some("true"));
        src.set_attr(lower, "visible", Some("true"));
        let menu = src.create_node(Tag::View);
        src.set_class_list(menu, "ov-menu");
        src.insert_node(lower, menu, null_mut());
        src.insert_node(clip, lower, null_mut());
        src.insert_node(src.root, clip, null_mut());

        let upper = src.create_node(Tag::Modal);
        src.set_attr(upper, "data-bake-level", Some("0"));
        src.set_attr(upper, "data-bake-pass", Some("true"));
        src.set_attr(upper, "open", Some("true"));
        src.set_attr(upper, "visible", Some("true"));
        let center = src.create_node(Tag::View);
        src.set_class_list(center, "ov-center");
        src.insert_node(upper, center, null_mut());
        src.insert_node(src.root, upper, null_mut());

        // A closed overlay with explicit visible="false" must NOT register on Frame 0.
        let closed = src.create_node(Tag::Modal);
        src.set_attr(closed, "data-bake-level", Some("0"));
        src.set_attr(closed, "visible", Some("false"));
        src.insert_node(src.root, closed, null_mut());

        src.commit(390., 844.);
        bake_core::baked::encode_baked_from_doc(&src, css, 0, 0, 390., 844.)
    };

    let mut doc = mock_doc();
    unsafe {
        bake_core::baked::load_baked(&mut doc, &bytes, None).expect("load .baked");
        doc.commit(390., 844.);

        // Frame 0 (.baked): both open overlays are already registered in stack order and
        // neither is hijacked as a legacy <dialog open> BottomSheet.
        assert_eq!(doc.overlay_count(), 2, "open overlays must hoist on Frame 0 (.baked)");
        assert!(
            doc.open_sheet_view().is_null(),
            "explicit <Overlay> with data-bake-level must never be treated as a legacy BottomSheet"
        );
        let e0 = doc.overlay_entry(0).expect("lower overlay on Frame 0");
        let e1 = doc.overlay_entry(1).expect("upper overlay on Frame 0");
        assert_eq!((e0.is_modal, e0.explicit_layer, e0.trap_focus), (0, 1, 0));
        assert_eq!((e1.is_modal, e1.explicit_layer, e1.trap_focus), (0, 1, 0));

        let dump = doc.layout_dump_json();
        assert!(dump.contains("\"rect\":[40,241,200,66]"), "Frame 0 dump missing unclipped .ov-menu rect: {dump}");
        assert!(dump.contains("\"rect\":[100,380,190,44]"), "Frame 0 dump missing .ov-center rect: {dump}");

        // Hydration calling show_modal again on the already-open nodes must be idempotent.
        let lower_node = doc.overlays.entries[0].node;
        let upper_node = doc.overlays.entries[1].node;
        doc.show_modal(lower_node);
        doc.show_modal(upper_node);
        doc.commit(390., 844.);
        assert_eq!(doc.overlay_count(), 2);
    }
}

#[test]
fn overlay_above_modal_keeps_modal_in_window_and_shares_window_coordinates() {
    unsafe {
        let mut doc = mock_doc();
        // Embedded card viewport is 300x200; OS modal window is 390x844 with safe insets (59, 0, 34, 0).
        doc.load_stylesheet(
            "body { margin: 0 }
             .card-content { width: 300px; height: 200px }
             bake-modal {
                 position: fixed; inset: 0; margin: 0; padding: 0; border: 0;
                 width: 100vw; height: 100dvh; max-width: none; max-height: none;
             }
             .box { position: absolute; top: 40px; left: 20px; width: 120px; height: 48px }
             .safe-hdr { box-sizing: content-box; padding-top: env(safe-area-inset-top); height: 44px }",
        );
        let card = doc.create_node(Tag::View);
        doc.set_class_list(card, "card-content");
        doc.insert_node(doc.root, card, null_mut());

        // 1. Root-scoped pass-through <Overlay> below the modal (level 0)
        let below = doc.create_node(Tag::Modal);
        doc.set_attr(below, "data-bake-level", Some("0"));
        doc.set_attr(below, "data-bake-pass", Some("true"));
        doc.insert_node(card, below, null_mut());

        // 2. Blocking <Modal> (level 1)
        let modal = doc.create_node(Tag::Modal);
        doc.set_attr(modal, "data-bake-level", Some("1"));
        doc.set_attr(modal, "aria-modal", Some("true"));
        let modal_box = doc.create_node(Tag::View);
        doc.set_class_list(modal_box, "box");
        doc.insert_node(modal, modal_box, null_mut());
        doc.insert_node(card, modal, null_mut());

        // 3. Pass-through <Overlay> ABOVE the modal (level 2)
        let above = doc.create_node(Tag::Modal);
        doc.set_attr(above, "data-bake-level", Some("2"));
        doc.set_attr(above, "data-bake-pass", Some("true"));
        let above_box = doc.create_node(Tag::View);
        doc.set_class_list(above_box, "box");
        let above_hdr = doc.create_node(Tag::View);
        doc.set_class_list(above_hdr, "safe-hdr");
        doc.insert_node(above, above_box, null_mut());
        doc.insert_node(above, above_hdr, null_mut());
        doc.insert_node(card, above, null_mut());

        doc.show_modal(below);
        doc.show_modal(modal);
        doc.show_modal(above);
        doc.set_modal_viewport(390., 844., 59., 0., 34., 0.);
        doc.commit(300., 200.);

        // top_modal_view MUST remain non-null even with pass-through <Overlay> above <Modal>.
        assert!(doc.has_modal());
        assert_eq!(doc.top_modal_view(), (*modal).view);
        assert!(!doc.top_overlay_is_modal());
        assert_eq!(doc.overlay_count(), 3);

        let e_below = doc.overlay_entry(0).expect("below overlay");
        let e_modal = doc.overlay_entry(1).expect("modal entry");
        let e_above = doc.overlay_entry(2).expect("above overlay");

        // Entry below modal stays root-scoped (card 300x200).
        assert_eq!((e_below.in_window, e_below.is_modal), (0, 0));
        assert_eq!((e_below.x, e_below.y, e_below.width, e_below.height), (0., 0., 300., 200.));

        // Modal AND pass-through <Overlay> above it BOTH use OS window coordinates (390x844)!
        assert_eq!((e_modal.in_window, e_modal.is_modal), (1, 1));
        assert_eq!((e_modal.x, e_modal.y, e_modal.width, e_modal.height), (0., 0., 390., 844.));
        assert_eq!((e_above.in_window, e_above.is_modal), (1, 0));
        assert_eq!((e_above.x, e_above.y, e_above.width, e_above.height), (0., 0., 390., 844.));

        // Identical `.box` CSS lands at the EXACT same window coordinates in both Modal and Overlay above it.
        assert_eq!(doc.node_rect(modal_box), doc.node_rect(above_box));
        assert_eq!((doc.node_rect(above_box).x, doc.node_rect(above_box).y), (20., 40.));
        // Safe-area env() inside the overlay above the modal resolves against window insets (59px).
        let hdr_f = (*above_hdr).applied.frame.expect("above_hdr frame");
        assert!((hdr_f.h - (44. + 59.)).abs() < 0.5, "hdr_f={hdr_f:?}");
        // Hit-testing reaches `above_box` through the pass-through overlay above the modal.
        assert_eq!(doc.hit_test(50., 60.), above_box);
        // Embedded card content height is unaffected by the hoisted modal/overlays.
        assert!((doc.content_height() - 200.).abs() < 0.5);

        // Closing the modal reverts `above` back to root-scoped (card 300x200).
        doc.hide_overlay(modal);
        doc.clear_modal_viewport();
        doc.commit(300., 200.);
        assert!(!doc.has_modal());
        assert!(doc.top_modal_view().is_null());
        let e_above_after = doc.overlay_entry(1).expect("above reverted");
        assert_eq!(e_above_after.in_window, 0);
        assert_eq!((e_above_after.width, e_above_after.height), (300., 200.));
    }
}

#[test]
fn native_open_sheet_uses_window_width_and_does_not_inflate_card_content_height() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(
            "body { margin: 0 }
             .card { width: 280px; height: 140px }
             bake-modal { margin: 0; padding: 16px; border: 0; display: flex; flex-direction: column }
             .row { width: 100%; height: 48px }
             .safe-top { box-sizing: content-box; padding-top: env(safe-area-inset-top); height: 20px }",
        );
        let card = doc.create_node(Tag::View);
        doc.set_class_list(card, "card");
        doc.insert_node(doc.root, card, null_mut());

        let sheet = doc.create_node(Tag::Modal);
        doc.set_attr(sheet, "open", Some("true"));
        let row = doc.create_node(Tag::View);
        doc.set_class_list(row, "row");
        let safe_top = doc.create_node(Tag::View);
        doc.set_class_list(safe_top, "safe-top");
        doc.insert_node(sheet, row, null_mut());
        doc.insert_node(sheet, safe_top, null_mut());
        doc.insert_node(doc.root, sheet, null_mut());

        // Host opens native sheet in 390x844 presentation surface (top safe inset 0, bottom 34)
        // from a 280x140 embedded card inside a window whose status-bar inset is 59.
        doc.set_root_insets(59., 0., 34., 0.);
        doc.set_sheet_viewport(390., 844., 0., 0., 34., 0.);
        doc.commit(280., 140.);

        assert_eq!(doc.open_sheet_view(), (*sheet).view);
        let sheet_f = (*sheet).applied.frame.expect("sheet frame");
        let row_f = (*row).applied.frame.expect("sheet row frame");
        let safe_f = (*safe_top).applied.frame.expect("sheet safe_top frame");
        assert!(
            (sheet_f.w - 390.).abs() < 0.5,
            "native sheet must use sheet viewport width (390), not card width (280): {sheet_f:?}"
        );
        assert!(
            (row_f.w - (390. - 32.)).abs() < 0.5,
            "sheet children must lay out against sheet viewport width: {row_f:?}"
        );
        assert!(
            (safe_f.h - 20.).abs() < 0.5,
            "sheet below status bar must resolve env(safe-area-inset-top) == 0, not window 59px: {safe_f:?}"
        );
        assert!(
            (sheet_f.h - (48. + 20. + 32.)).abs() < 0.5,
            "content-sized sheet keeps its natural height (100): {sheet_f:?}"
        );
        // Embedded card content height stays 140px (not inflated by the hoisted sheet).
        assert!((doc.content_height() - 140.).abs() < 0.5);
    }
}

#[test]
fn modal_opened_from_inside_tablet_sheet_preserves_sheet_viewport_width() {
    unsafe {
        let mut doc = mock_doc();
        // Embedded card is 280x140; iPad/tablet sheet is 540x700 (top inset 0, bottom 20);
        // full OS window for Modal is 1024x768 (top inset 24, bottom 20).
        doc.load_stylesheet(
            "body { margin: 0 }
             .card { width: 280px; height: 140px }
             .sheet { margin: 0; padding: 16px; border: 0; display: flex; flex-direction: column }
             .sheet-row { width: 100%; height: 44px }
             .sheet-safe { box-sizing: content-box; padding-top: env(safe-area-inset-top); height: 20px }
             .modal {
                 position: fixed; inset: 0; margin: 0; padding: 0; border: 0;
                 width: 100vw; height: 100dvh; max-width: none; max-height: none;
             }
             .modal-safe { box-sizing: content-box; padding-top: env(safe-area-inset-top); height: 30px }",
        );

        let card = doc.create_node(Tag::View);
        doc.set_class_list(card, "card");
        doc.insert_node(doc.root, card, null_mut());

        let sheet = doc.create_node(Tag::Modal);
        doc.set_class_list(sheet, "sheet");
        doc.set_attr(sheet, "open", Some("true"));
        let sheet_row = doc.create_node(Tag::View);
        doc.set_class_list(sheet_row, "sheet-row");
        let sheet_safe = doc.create_node(Tag::View);
        doc.set_class_list(sheet_safe, "sheet-safe");
        doc.insert_node(sheet, sheet_row, null_mut());
        doc.insert_node(sheet, sheet_safe, null_mut());
        doc.insert_node(card, sheet, null_mut());

        // Step 1: Open tablet sheet (540px wide, top safe inset 0).
        doc.set_sheet_viewport(540., 700., 0., 0., 20., 0.);
        doc.commit(280., 140.);
        assert!(((*sheet).applied.frame.unwrap().w - 540.).abs() < 0.5);
        assert!(((*sheet_row).applied.frame.unwrap().w - 508.).abs() < 0.5);
        assert!(((*sheet_safe).applied.frame.unwrap().h - 20.).abs() < 0.5);

        // Step 2: Open a <Modal> nested inside the <BottomSheet> at OS window size 1024x768 (top inset 24).
        let modal = doc.create_node(Tag::Modal);
        doc.set_class_list(modal, "modal");
        doc.set_attr(modal, "data-bake-level", Some("1"));
        doc.set_attr(modal, "aria-modal", Some("true"));
        let modal_safe = doc.create_node(Tag::View);
        doc.set_class_list(modal_safe, "modal-safe");
        doc.insert_node(modal, modal_safe, null_mut());
        doc.insert_node(sheet, modal, null_mut());

        doc.show_modal(modal);
        doc.set_modal_viewport(1024., 768., 24., 0., 20., 0.);
        doc.commit(280., 140.);

        // Modal gets full OS window size (1024x768) and window top inset (24px).
        let modal_f = (*modal).applied.frame.expect("modal frame");
        let modal_safe_f = (*modal_safe).applied.frame.expect("modal_safe frame");
        assert!((modal_f.w - 1024.).abs() < 0.5, "modal_f={modal_f:?}");
        assert!((modal_f.h - 768.).abs() < 0.5, "modal_f={modal_f:?}");
        assert!((modal_safe_f.h - 54.).abs() < 0.5, "modal_safe_f={modal_safe_f:?}");

        // Sheet MUST stay 540px wide (never shrink to 280px card width) with top inset 0!
        let sheet_f_during = (*sheet).applied.frame.expect("sheet frame during modal");
        let row_f_during = (*sheet_row).applied.frame.expect("sheet row during modal");
        let sheet_safe_during = (*sheet_safe).applied.frame.expect("sheet safe during modal");
        assert!(
            (sheet_f_during.w - 540.).abs() < 0.5,
            "sheet must NOT shrink to card width (280) while Modal is open: {sheet_f_during:?}"
        );
        assert!((row_f_during.w - 508.).abs() < 0.5, "row_f_during={row_f_during:?}");
        assert!((sheet_safe_during.h - 20.).abs() < 0.5, "sheet_safe_during={sheet_safe_during:?}");

        // Step 3: Close the Modal and clear modal_viewport; sheet remains 540px wide!
        doc.hide_overlay(modal);
        doc.clear_modal_viewport();
        doc.commit(280., 140.);

        let sheet_f_after = (*sheet).applied.frame.expect("sheet frame after modal close");
        let row_f_after = (*sheet_row).applied.frame.expect("sheet row after modal close");
        assert!(
            (sheet_f_after.w - 540.).abs() < 0.5,
            "sheet must stay 540px wide after Modal closes: {sheet_f_after:?}"
        );
        assert!((row_f_after.w - 508.).abs() < 0.5, "row_f_after={row_f_after:?}");
        assert_eq!(doc.open_sheet_view(), (*sheet).view);

        // Removing a non-overlay node while overlays/sheet exist keeps tracked sheet intact.
        let temp = doc.create_node(Tag::View);
        doc.insert_node(card, temp, null_mut());
        doc.commit(280., 140.);
        doc.remove_node(card, temp);
        doc.commit(280., 140.);
        assert_eq!(doc.open_sheet_view(), (*sheet).view);
    }
}

#[test]
fn measure_in_window_skips_card_origin_for_modal_and_overlay_above_modal() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(
            "body { margin: 0 }
             .card { width: 280px; height: 140px }
             .card-item { margin: 10px 0 0 12px; width: 100px; height: 30px }
             bake-modal {
                 position: fixed; inset: 0; margin: 0; padding: 0; border: 0;
                 width: 100vw; height: 100dvh; max-width: none; max-height: none;
             }
             .box { position: absolute; top: 40px; left: 20px; width: 120px; height: 48px }",
        );
        let card = doc.create_node(Tag::View);
        doc.set_class_list(card, "card");
        let card_item = doc.create_node(Tag::View);
        doc.set_class_list(card_item, "card-item");
        doc.insert_node(card, card_item, null_mut());
        doc.insert_node(doc.root, card, null_mut());

        let modal = doc.create_node(Tag::Modal);
        doc.set_attr(modal, "data-bake-level", Some("1"));
        doc.set_attr(modal, "aria-modal", Some("true"));
        let modal_box = doc.create_node(Tag::View);
        doc.set_class_list(modal_box, "box");
        doc.insert_node(modal, modal_box, null_mut());
        doc.insert_node(card, modal, null_mut());

        let above = doc.create_node(Tag::Modal);
        doc.set_attr(above, "data-bake-level", Some("2"));
        doc.set_attr(above, "data-bake-pass", Some("true"));
        let above_box = doc.create_node(Tag::View);
        doc.set_class_list(above_box, "box");
        doc.insert_node(above, above_box, null_mut());
        doc.insert_node(card, above, null_mut());

        doc.show_modal(modal);
        doc.show_modal(above);
        doc.set_modal_viewport(390., 844., 59., 0., 34., 0.);
        doc.commit(280., 140.);

        // Card sits at OS window origin (40, 200).
        let card_m = doc.measure_in_window(card_item, 40., 200.);
        assert_eq!((card_m.x, card_m.y, card_m.w, card_m.h), (52., 210., 100., 30.));

        // Modal and pass-through Overlay above it are already in OS window coordinates —
        // measure_in_window must NOT double-add the (40, 200) card origin.
        let modal_m = doc.measure_in_window(modal_box, 40., 200.);
        let above_m = doc.measure_in_window(above_box, 40., 200.);
        assert_eq!((modal_m.x, modal_m.y, modal_m.w, modal_m.h), (20., 40., 120., 48.));
        assert_eq!(above_m, modal_m);
    }
}

/// Two dialogs and a wrapper: only one shown dialog is the sheet, whatever order they opened in.
#[test]
fn the_open_sheet_is_the_last_connected_shown_dialog() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet("body { margin: 0 } .gone { display: none } .w { width: 100% }");
        doc.set_sheet_viewport(540., 700., 0., 0., 20., 0.);
        let tab = doc.create_node(Tag::View);
        let first = doc.create_node(Tag::Modal);
        let second = doc.create_node(Tag::Modal);
        let detached = doc.create_node(Tag::Modal);
        let row = doc.create_node(Tag::View);
        doc.set_class_list(row, "w");
        doc.insert_node(first, row, null_mut());
        doc.insert_node(doc.root, first, null_mut());
        doc.insert_node(tab, second, null_mut());
        doc.insert_node(doc.root, tab, null_mut());
        doc.commit(280., 140.);
        assert!(doc.open_sheet().is_null());

        for sheet in [second, first, detached] {
            doc.set_attr(sheet, "open", Some("true"));
        }
        doc.commit(280., 140.);
        assert_eq!(doc.open_sheet(), second, "document order decides, not the order of opening");

        // The tab holding it is hidden: the other dialog takes over, already at the sheet's width.
        doc.set_class_list(tab, "gone");
        doc.commit(280., 140.);
        assert_eq!(doc.open_sheet(), first);
        assert_eq!((*first).applied.frame.unwrap().w, 540.);
        doc.set_class_list(tab, "");
        doc.commit(280., 140.);
        assert_eq!(doc.open_sheet(), second);

        // Leaving the tree with an ancestor, closing and becoming modal all end the presentation.
        doc.remove_node(doc.root, tab);
        assert!(doc.open_sheet().is_null(), "a removed sheet must not reach a host");
        doc.commit(280., 140.);
        assert_eq!(doc.open_sheet(), first);
        doc.show_modal(first);
        assert!(doc.open_sheet().is_null());
        doc.hide_overlay(first);
        assert_eq!(doc.open_sheet(), first);
        doc.set_attr(first, "open", None);
        assert!(doc.open_sheet().is_null());
        doc.commit(280., 140.);
        assert_eq!((*first).applied.frame.unwrap().w, 280., "a closed dialog returns to the page's width");
    }
}
