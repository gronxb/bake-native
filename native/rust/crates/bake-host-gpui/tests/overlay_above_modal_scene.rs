//! One scene with the page and its layers, while the modal viewport is larger than the page.

use bake_core::node::Node;
use bake_core::tags::Tag;
use bake_host_gpui::{host::DesktopDoc as Doc, native_host::GpuiNativeHost, scene::build_scene_frame};
use std::ptr::null_mut;

/// A layer whose button is docked to the bottom. The button clips, so a scene leaves it out when it
/// is outside the viewport of its layer.
unsafe fn layer(doc: &mut Doc, level: &str, modal: bool) -> *mut Node {
    unsafe {
        let layer = doc.create_node(Tag::Modal);
        doc.set_attr(layer, "data-bake-level", Some(level));
        doc.set_attr(layer, if modal { "aria-modal" } else { "data-bake-pass" }, Some("true"));
        let button = doc.create_node(Tag::View);
        doc.set_class_list(button, "button");
        doc.insert_node(layer, button, null_mut());
        doc.insert_node(doc.root, layer, null_mut());
        doc.show_modal(layer);
        button
    }
}

#[test]
fn an_overlay_above_a_modal_is_painted_in_the_modals_window() {
    let mut doc = Doc::new_with_host(GpuiNativeHost::new(), GpuiNativeHost::ROOT_ID);
    unsafe {
        doc.load_stylesheet(
            "body { margin: 0 }
             bake-modal { display: flex; flex-direction: column; justify-content: flex-end; position: fixed;
                          inset: 0; margin: 0; width: 100vw; height: 100dvh }
             .button { width: 120px; height: 40px; overflow: hidden; background: #dc2626 }",
        );
        let below = layer(&mut doc, "0", false);
        let modal = layer(&mut doc, "1", true);
        let above = layer(&mut doc, "2", false);
        doc.set_modal_viewport(390.0, 844.0, 0.0, 0.0, 0.0, 0.0);
        doc.commit(300.0, 200.0);
        let scene = build_scene_frame(&doc, &Default::default());
        let top = |node: *mut Node| {
            scene.records.iter().find(|r| r.node_ptr == node as usize).map(|r| r.bounds.y)
        };
        assert_eq!(
            [("below", top(below)), ("modal", top(modal)), ("above", top(above))],
            [("below", Some(160.0)), ("modal", Some(804.0)), ("above", Some(804.0))],
        );
    }
}
