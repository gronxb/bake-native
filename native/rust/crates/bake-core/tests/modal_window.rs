mod support;
use bake_core::node::Node;
use bake_core::overlay::CloseAction;
use bake_core::tags::Tag;
use bake_host::{HostCall, MockViewId};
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

/// A 300 x 200 card in a 390 x 844 window. A `<Modal>` at level 1 is open in the window, and an
/// `<Overlay>` with a button docked to its bottom is at `overlay_level`.
unsafe fn card_with_modal_and_overlay(overlay_level: &str) -> (Box<support::MockDoc>, *mut Node, *mut Node, *mut Node) {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(
            "body { margin: 0 } .section { margin: 40px 0 0 20px; width: 240px; height: 50px }
             bake-modal { display: flex; flex-direction: column; position: fixed; inset: 0; margin: 0;
                          width: 100vw; height: 100dvh; justify-content: flex-end;
                          padding-bottom: env(safe-area-inset-bottom) }
             .button { width: 120px; height: 40px }",
        );
        let section = doc.create_node(Tag::View);
        doc.set_class_list(section, "section");
        doc.insert_node(doc.root, section, null_mut());
        let modal = doc.create_node(Tag::Modal);
        doc.set_attr(modal, "data-bake-level", Some("1"));
        doc.set_attr(modal, "aria-modal", Some("true"));
        let overlay = doc.create_node(Tag::Modal);
        doc.set_attr(overlay, "data-bake-level", Some(overlay_level));
        doc.set_attr(overlay, "data-bake-pass", Some("true"));
        let button = doc.create_node(Tag::View);
        doc.set_class_list(button, "button");
        doc.insert_node(overlay, button, null_mut());
        for layer in [modal, overlay] {
            doc.insert_node(section, layer, null_mut());
            doc.show_modal(layer);
        }
        doc.set_modal_viewport(390., 844., 59., 0., 34., 0.);
        doc.commit(300., 200.);
        (doc, modal, overlay, button)
    }
}

/// The box that the host gives the layer's view.
unsafe fn layer_box(doc: &support::MockDoc, layer: *mut Node) -> [f32; 4] {
    unsafe {
        let i = (0..doc.overlay_count())
            .find(|&i| doc.overlay_entry(i).unwrap().view == (*layer).view)
            .expect("an open layer");
        let e = doc.overlay_entry(i).unwrap();
        [e.x, e.y, e.width, e.height]
    }
}

const WINDOW: [f32; 4] = [0., 0., 390., 844.];
const CARD: [f32; 4] = [0., 0., 300., 200.];

#[test]
fn an_overlay_above_a_modal_has_the_modals_window() {
    unsafe {
        let (doc, modal, overlay, _) = card_with_modal_and_overlay("2");
        assert_eq!(layer_box(&doc, modal), WINDOW, "the modal");
        assert_eq!(layer_box(&doc, overlay), WINDOW, "the overlay above it");
    }
}

#[test]
fn a_button_in_an_overlay_above_a_modal_is_where_the_window_shows_it() {
    unsafe {
        let (doc, _, _, button) = card_with_modal_and_overlay("2");
        // 844 - 34 (the window's bottom inset) - 40. The card is at (45, 300) in the window.
        let rect = doc.measure_in_window(button, 45., 300.);
        assert_eq!([rect.x, rect.y, rect.w, rect.h], [0., 770., 120., 40.]);
        assert_eq!(doc.hit_test(60., 790.), button);
    }
}

#[test]
fn an_overlay_below_a_modal_keeps_the_cards_size() {
    unsafe {
        let (doc, modal, overlay, _) = card_with_modal_and_overlay("0");
        assert_eq!(layer_box(&doc, modal), WINDOW, "the modal");
        assert_eq!(layer_box(&doc, overlay), CARD, "the overlay below it");
    }
}

#[test]
fn an_overlay_changes_its_size_when_it_goes_above_or_below_a_modal() {
    unsafe {
        let (mut doc, modal, overlay, _) = card_with_modal_and_overlay("0");
        let mut seen = Vec::new();
        doc.set_attr(overlay, "data-bake-level", Some("2"));
        doc.commit(300., 200.);
        seen.push(("raised above the modal", layer_box(&doc, overlay)));
        doc.set_attr(overlay, "data-bake-level", Some("0"));
        doc.commit(300., 200.);
        seen.push(("lowered below it", layer_box(&doc, overlay)));
        doc.set_attr(modal, "data-bake-level", Some("-1"));
        doc.commit(300., 200.);
        seen.push(("the modal lowered below it", layer_box(&doc, overlay)));
        doc.hide_overlay(modal);
        doc.commit(300., 200.);
        seen.push(("the modal closed", layer_box(&doc, overlay)));
        assert_eq!(
            seen,
            [
                ("raised above the modal", WINDOW),
                ("lowered below it", CARD),
                ("the modal lowered below it", WINDOW),
                ("the modal closed", CARD),
            ]
        );
    }
}

#[test]
fn only_the_overlay_above_the_modal_belongs_to_the_window() {
    unsafe {
        let (mut doc, modal, upper, _) = card_with_modal_and_overlay("2");
        let lower = doc.create_node(Tag::Modal);
        doc.set_attr(lower, "data-bake-level", Some("0"));
        doc.set_attr(lower, "data-bake-pass", Some("true"));
        doc.insert_node(doc.root, lower, null_mut());
        doc.show_modal(lower);
        doc.commit(300., 200.);
        let boxes = [lower, modal, upper].map(|layer| layer_box(&doc, layer));
        assert_eq!(boxes, [CARD, WINDOW, WINDOW]);
    }
}

#[test]
fn an_overlay_keeps_its_field_when_the_modal_below_it_closes() {
    for remove in [false, true] {
        unsafe {
            let (mut doc, modal, overlay, _) = card_with_modal_and_overlay("2");
            let opener = doc.create_node(Tag::View);
            doc.set_attr(opener, "tabindex", Some("0"));
            doc.insert_node(doc.root, opener, null_mut());
            let field = doc.create_node(Tag::TextInput);
            doc.insert_node(overlay, field, null_mut());
            doc.commit(300., 200.);
            // A tap in the overlay focuses its field, also while the modal below traps the tab key.
            doc.focus_node(field, false);
            doc.commit(300., 200.);
            assert_eq!(layer_box(&doc, overlay), WINDOW, "remove={remove}: while the modal is open");
            let view = (*field).view;
            doc.host.calls.clear();
            if remove {
                let section = (*modal).parent;
                doc.remove_node(section, modal);
            } else {
                doc.hide_overlay(modal);
            }
            doc.commit(300., 200.);
            assert_eq!(layer_box(&doc, overlay), CARD, "remove={remove}: after one commit");
            assert_eq!(doc.input.focused, field, "remove={remove}: the focus stays");
            assert_eq!((*field).view, view, "remove={remove}: the field keeps its view");
            let id = MockViewId(view as usize);
            let written: Vec<_> = doc.host.calls.iter().filter(|call| {
                matches!(call, HostCall::SetControl { view, .. } | HostCall::SetText { view, .. } if *view == id)
            }).collect();
            assert!(written.is_empty(), "remove={remove}: the typed text is not written over: {written:?}");
        }
    }
}

#[test]
fn a_button_in_an_overlay_of_a_card_is_measured_from_the_window() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(
            "body { margin: 0 } bake-modal { position: fixed; inset: 0; margin: 0; width: 100vw; height: 100dvh }
             .button { width: 120px; height: 40px }",
        );
        let overlay = doc.create_node(Tag::Modal);
        doc.set_attr(overlay, "data-bake-level", Some("0"));
        doc.set_attr(overlay, "data-bake-pass", Some("true"));
        let button = doc.create_node(Tag::View);
        doc.set_class_list(button, "button");
        doc.insert_node(overlay, button, null_mut());
        doc.insert_node(doc.root, overlay, null_mut());
        doc.show_modal(overlay);
        doc.commit(300., 200.);
        // The host shows this overlay in the card, and the card is at (45, 300) in the window.
        let rect = doc.measure_in_window(button, 45., 300.);
        assert_eq!([rect.x, rect.y, rect.w, rect.h], [45., 300., 120., 40.]);
    }
}

/// A section with a modal and an overlay above it leaves in one call, or goes with the whole
/// document, while both layers are open. The nodes are freed at once when JS holds none of them.
#[test]
fn a_subtree_with_a_modal_and_an_overlay_above_it_can_go_at_once() {
    for (modal_first, freed, teardown) in
        (0..8).map(|i| (i & 1 == 0, i & 2 == 0, i & 4 == 0))
    {
        unsafe {
            let (mut doc, modal, overlay, button) = card_with_modal_and_overlay("2");
            let section = (*modal).parent;
            if !modal_first {
                doc.insert_node(section, modal, null_mut());
                doc.commit(300., 200.);
            }
            let order = if modal_first { [modal, overlay] } else { [overlay, modal] };
            assert_eq!((*section).children, order);
            assert_eq!([modal, overlay].map(|layer| layer_box(&doc, layer)), [WINDOW, WINDOW]);
            let before = doc.live_nodes;
            if freed {
                for node in [section, modal, overlay, button] {
                    bake_core::doc::Doc::release_node_async(node);
                }
            }
            if teardown {
                drop(doc);
                if !freed {
                    for node in [section, modal, overlay, button] {
                        bake_core::doc::Doc::release_node_async(node);
                    }
                }
                continue;
            }
            doc.remove_node(doc.root, section);
            doc.commit(300., 200.);
            let state = (doc.overlay_count(), doc.has_modal(), before - doc.live_nodes);
            assert_eq!(state, (0, false, if freed { 4 } else { 0 }), "modal_first={modal_first} freed={freed}");
        }
    }
}
