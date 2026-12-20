//! Integration tests verifying GPUI `SceneFrame` `PaintRecord.opacity` values across
//! `display: none` reveals (self & ancestor), semi-transparent opacity transitions, and
//! non-`forwards` `@keyframes` completions never emit an opaque `1.0` frame.

use std::collections::HashMap;

use bake_host_gpui::{host::DesktopDoc as Doc, native_host::GpuiNativeHost};
use bake_core::style_keys::{StyleKey, UNIT_POINT};
use bake_core::tags::Tag;
use bake_host_gpui::scene::build_scene_frame;

fn record_opacity_for(doc: &Doc, node: *mut bake_core::node::Node) -> Option<f32> {
    let edits = HashMap::new();
    let scene = unsafe { build_scene_frame(doc, &edits) };
    let target = node as usize;
    scene
        .records
        .iter()
        .find(|r| r.node_ptr == target)
        .map(|r| r.opacity)
}

#[test]
fn gpui_scene_display_none_to_semi_transparent_never_flashes_opaque() {
    let mut doc = Doc::new_with_host(GpuiNativeHost::new(), GpuiNativeHost::ROOT_ID);
    unsafe {
        doc.load_stylesheet(
            r#"
            .self-panel { display: none; width: 100px; height: 100px; background: #dc2626; transition: opacity 250ms linear; }
            .self-panel.open { display: block; opacity: 0.5; }
            .wrap { display: none; }
            .wrap.open { display: block; }
            .child-panel { width: 100px; height: 100px; background: #dc2626; transition: opacity 250ms linear; }
            .wrap.open .child-panel { opacity: 0.4; }
            "#,
        );
        let self_panel = doc.create_node(Tag::View);
        doc.set_class_list(self_panel, "self-panel");
        doc.insert_node(doc.root, self_panel, std::ptr::null_mut());

        let wrap = doc.create_node(Tag::View);
        doc.set_class_list(wrap, "wrap");
        let child_panel = doc.create_node(Tag::View);
        doc.set_class_list(child_panel, "child-panel");
        doc.insert_node(wrap, child_panel, std::ptr::null_mut());
        doc.insert_node(doc.root, wrap, std::ptr::null_mut());

        doc.commit(400.0, 400.0);
        assert_eq!(record_opacity_for(&doc, self_panel), None);
        assert_eq!(record_opacity_for(&doc, child_panel), None);

        doc.set_class_list(self_panel, "self-panel open");
        doc.set_class_list(wrap, "wrap open");
        doc.commit(400.0, 400.0);

        let self_op = record_opacity_for(&doc, self_panel).expect("self_panel painted");
        let child_op = record_opacity_for(&doc, child_panel).expect("child_panel painted");
        assert!((self_op - 0.5).abs() < 1e-4, "expected 0.5, got {self_op}");
        assert!((child_op - 0.4).abs() < 1e-4, "expected 0.4, got {child_op}");
        assert!(doc.motion.is_empty());
    }
}

#[test]
fn gpui_scene_semi_transparent_transitions_and_keyframes_never_emit_opaque_frame() {
    let mut doc = Doc::new_with_host(GpuiNativeHost::new(), GpuiNativeHost::ROOT_ID);
    unsafe {
        doc.load_stylesheet(
            r#"
            @keyframes fadeIn {
              from { opacity: 0; }
              to { opacity: 0.5; }
            }
            .box { width: 80px; height: 80px; background: #dc2626; transition: opacity 200ms linear; }
            .a0 { opacity: 0; }
            .a2 { opacity: 0.2; }
            .a5 { opacity: 0.5; }
            .a8 { opacity: 0.8; }
            .kf { width: 80px; height: 40px; background: #dc2626; animation: fadeIn 100ms linear 1; }
            "#,
        );
        let box_node = doc.create_node(Tag::View);
        doc.set_class_list(box_node, "box a0");
        doc.insert_node(doc.root, box_node, std::ptr::null_mut());

        let kf_node = doc.create_node(Tag::View);
        doc.set_class_list(kf_node, "kf");
        doc.set_style(kf_node, StyleKey::Opacity, 0.5, UNIT_POINT);
        doc.insert_node(doc.root, kf_node, std::ptr::null_mut());

        doc.commit(400.0, 400.0);
        // Box at opacity 0 is culled from scene records; kf starts at 0% keyframe (0.0)
        assert_eq!(record_opacity_for(&doc, box_node), None);

        // Run keyframes to completion -> must settle at inline opacity 0.5, never 1.0
        for t in [1000.0, 1050.0, 1120.0] {
            let _ = doc.tick_motion(t);
            doc.commit(400.0, 400.0);
            if let Some(op) = record_opacity_for(&doc, kf_node) {
                assert!(op <= 0.5 + 1e-4, "kf_node flashed above 0.5: {op}");
            }
        }
        assert!(
            (record_opacity_for(&doc, kf_node).unwrap() - 0.5).abs() < 1e-4,
            "kf_node must restore inline opacity 0.5"
        );

        // Transition 0 -> 0.5 -> 0.2 -> 0.8: verify every frame's PaintRecord.opacity stays bounded
        let mut clock = 2000.0;
        for &(cls, from, to) in &[("box a5", 0.0f32, 0.5f32), ("box a2", 0.5, 0.2), ("box a8", 0.2, 0.8)] {
            doc.set_class_list(box_node, cls);
            doc.commit(400.0, 400.0);
            let lo = from.min(to) - 1e-4;
            let hi = from.max(to) + 1e-4;
            if let Some(op) = record_opacity_for(&doc, box_node) {
                assert!(op >= lo && op <= hi && op < 0.99, "frame 0 out of bounds: {op}");
            }
            for step in 0..=4 {
                let _ = doc.tick_motion(clock + (step as f64) * 50.0);
                doc.commit(400.0, 400.0);
                if let Some(op) = record_opacity_for(&doc, box_node) {
                    assert!(op >= lo && op <= hi && op < 0.99, "tick {step} out of bounds: {op}");
                }
            }
            assert!((record_opacity_for(&doc, box_node).unwrap() - to).abs() < 1e-4);
            clock += 300.0;
        }
    }
}
