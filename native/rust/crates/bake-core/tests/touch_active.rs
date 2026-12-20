mod support;
use support::mock_doc;
use bake_core::ffi::bake_doc_set_touch_active;
use bake_core::tags::Tag;
use bake_css::ElementState;
use std::ptr::null_mut;

#[test]
fn relocated_dialog_and_sheet_accept_local_touches_without_activating_the_page_behind() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(
            "bake-modal { margin: 100px 0 0 72px; padding: 0; border: 0; width: 150px; height: 80px }
             bake-container { width: 48px; height: 30px } bake-modal:active bake-container:active { width: 96px }",
        );
        let root = doc.root;
        let behind = doc.create_node(Tag::View);
        let dialog = doc.create_node(Tag::Modal);
        let child = doc.create_node(Tag::View);
        doc.insert_node(root, behind, null_mut());
        doc.insert_node(root, dialog, null_mut());
        doc.insert_node(dialog, child, null_mut());
        doc.set_attr(dialog, "open", Some(""));
        for surface in [3, 2] {
            if surface == 2 {
                doc.show_modal(dialog);
            }
            doc.commit(320.0, 640.0);
            assert!(doc.node_rect(dialog).y > 10.0);
            assert_eq!(doc.node_rect(child).w, 48.0);
            assert!(doc.set_host_touch_active(10.0, 10.0, surface));
            assert_eq!(doc.input.active, child);
            assert!(!(*behind).element_state.contains(ElementState::ACTIVE));
            doc.commit(320.0, 640.0);
            assert_eq!(doc.node_rect(child).w, 96.0);
            assert!(doc.set_host_touch_active(0.0, 0.0, 0));
            doc.commit(320.0, 640.0);
            assert_eq!(doc.node_rect(child).w, 48.0);
        }
    }
}

#[test]
fn a_touch_that_matches_neither_an_author_rule_nor_the_ua_link_rule_is_not_claimed() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet("bake-container { width: 100px; height: 60px } .other:active { color: red }");
        let target = doc.create_node(Tag::View);
        let root = doc.root;
        doc.insert_node(root, target, null_mut());
        doc.commit(320.0, 640.0);
        let f = doc.node_rect(target);
        assert_eq!(doc.hit_test(f.x + 1.0, f.y + 1.0), target);
        assert!(!doc.set_touch_active(f.x + 1.0, f.y + 1.0, true));
        assert_eq!(doc.input.active, target);
        assert!(!doc.set_touch_active(0.0, 0.0, false));
        assert!(doc.input.active.is_null());
    }
}

#[test]
fn a_pointerdown_listener_can_add_a_matching_class_while_pressed() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet("bake-container { width: 100px; height: 60px } .armed:active { width: 160px }");
        let target = doc.create_node(Tag::View);
        let root = doc.root;
        doc.insert_node(root, target, null_mut());
        doc.commit(320.0, 640.0);
        let f = doc.node_rect(target);
        assert!(!doc.set_touch_active(f.x + 1.0, f.y + 1.0, true));
        doc.set_class_list(target, "armed");
        doc.commit(320.0, 640.0);
        assert_eq!(doc.node_rect(target).w, 160.0);
        assert!(doc.set_touch_active(0.0, 0.0, false));
        doc.commit(320.0, 640.0);
        assert_eq!(doc.node_rect(target).w, 100.0);
    }
}

#[test]
fn active_inside_nth_child_of_requests_an_immediate_style_update() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(
            "bake-container { width: 100px; height: 60px } bake-container:nth-child(1 of :active) { width: 160px }",
        );
        let target = doc.create_node(Tag::View);
        let root = doc.root;
        doc.insert_node(root, target, null_mut());
        doc.commit(320.0, 640.0);
        let f = doc.node_rect(target);
        assert_eq!(f.w, 100.0);
        assert!(doc.set_touch_active(f.x + 1.0, f.y + 1.0, true));
        doc.commit(320.0, 640.0);
        assert_eq!(doc.node_rect(target).w, 160.0);
        assert!(doc.set_touch_active(0.0, 0.0, false));
        doc.commit(320.0, 640.0);
        assert_eq!(doc.node_rect(target).w, 100.0);
    }
}

#[test]
fn touch_activates_the_hit_and_ancestors_without_handlers_and_releases_outside() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(
            ".outer { width: 160px; height: 80px } .hit { width: 40px; height: 32px }
             .outer:active .hit:active { width: 80px }",
        );
        let outer = doc.create_node(Tag::View);
        let hit = doc.create_node(Tag::View);
        let root = doc.root;
        doc.insert_node(root, outer, null_mut());
        doc.insert_node(outer, hit, null_mut());
        doc.set_class_list(outer, "outer");
        doc.set_class_list(hit, "hit");
        doc.commit(320.0, 640.0);
        let f = doc.node_rect(hit);
        assert_eq!(f.w, 40.0);
        assert!(doc.set_host_touch_active(f.x + 2.0, f.y + 2.0, 1));
        assert_eq!(doc.input.active, hit);
        doc.commit(320.0, 640.0);
        assert_eq!(doc.node_rect(hit).w, 80.0);
        assert!(doc.set_host_touch_active(-10.0, -10.0, 0));
        doc.commit(320.0, 640.0);
        assert_eq!(doc.node_rect(hit).w, 40.0);
        assert!(!(*outer).element_state.contains(ElementState::ACTIVE));
        assert!(!doc.set_host_touch_active(0.0, 0.0, 0));
        assert_eq!(bake_doc_set_touch_active(null_mut(), 0.0, 0.0, 1), 0);
    }
}

#[test]
fn moving_or_removing_a_pressed_subtree_never_leaves_an_active_ancestor() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet("bake-container { width: 70px; height: 60px } bake-container:active { color: red }");
        let [a, b, child, hit] = [(); 4].map(|_| doc.create_node(Tag::View));
        let root = doc.root;
        doc.insert_node(root, a, null_mut());
        doc.insert_node(root, b, null_mut());
        doc.insert_node(a, child, null_mut());
        doc.insert_node(child, hit, null_mut());
        doc.commit(320.0, 640.0);
        let f = doc.node_rect(hit);
        assert!(doc.set_touch_active(f.x + 1.0, f.y + 1.0, true));
        assert_eq!(doc.input.active, hit);
        assert!((*a).element_state.contains(ElementState::ACTIVE));
        doc.insert_node(b, child, null_mut());
        assert!(!(*a).element_state.contains(ElementState::ACTIVE));
        assert!((*b).element_state.contains(ElementState::ACTIVE));
        doc.remove_node(b, child);
        assert!(doc.input.active.is_null());
        assert!(!(*b).element_state.contains(ElementState::ACTIVE));
        assert!(!(*root).element_state.contains(ElementState::ACTIVE));
    }
}
