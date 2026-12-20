mod support;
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
