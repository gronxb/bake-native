//! Retained host identity, recycler ownership, and document references across detachment.
#![allow(unsafe_op_in_unsafe_fn)]
use bake_core::{doc::Doc, node::Node, tags::Tag};
use bake_host::{HostNodeKind, MockHostConfig, NativeHostConfig};
use std::ptr::null_mut;

unsafe fn append<H: NativeHostConfig>(doc: &mut Doc<H>, parent: *mut Node, tag: Tag) -> *mut Node {
    let n = doc.create_baked_node(tag);
    doc.insert_node(parent, n, null_mut());
    n
}

fn direct() -> Box<Doc<MockHostConfig>> {
    Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID)
}

#[test]
fn slot_bindings_belong_to_one_list() {
    use bake_core::node::ListSlotBinding;
    unsafe {
        let mut doc = direct();
        let root = doc.root;
        let a = append(&mut doc, root, Tag::List);
        let b = append(&mut doc, root, Tag::List);
        for clear in [false, true] {
            let n = doc.create_node(Tag::View);
            doc.insert_node(a, n, null_mut());
            doc.set_list_slot_layout(n, Some(48), 10., 20.);
            doc.insert_node(b, n, null_mut());
            assert_eq!((*n).list_slot_binding, ListSlotBinding::Default);
            doc.set_list_slot_row(n, None);
            if clear {
                doc.clear_children(b);
            } else {
                doc.remove_node(b, n);
            }
            assert_eq!((*n).list_slot_binding, ListSlotBinding::Default);
            Doc::release_node_async(n);
        }
        assert_eq!(doc.drain_release_queue(), 2);
    }
}

#[test]
fn unmounted_finalization_clears_native_input_and_overlay_references() {
    unsafe {
        let mut doc = direct();
        let n = doc.create_node(Tag::View);
        doc.focus_node(n, true);
        doc.input.hovered = n;
        doc.input.pointer_capture = n;
        doc.input.set_active(n);
        doc.show_modal(n);
        use bake_core::motion::{ActiveTransition, Easing, MotionProp};
        doc.start_transition(ActiveTransition {
            node: n,
            prop: MotionProp::Opacity,
            prop_name: "opacity".into(),
            start_ms: 0.,
            duration_ms: 100.,
            delay_ms: 0.,
            easing: Easing::Linear,
            from: 1.,
            to: 0.,
            from_color: 0,
            to_color: 0,
            is_animation: false,
            animation_name: String::new(),
        });
        assert!(!doc.motion.is_empty());
        Doc::release_node_async(n);
        assert_eq!(doc.drain_release_queue(), 1);
        assert!(doc.input.focused.is_null());
        assert!(doc.input.hovered.is_null());
        assert!(doc.input.active.is_null());
        assert!(doc.input.pointer_capture.is_null());
        assert!(doc.overlays.entries.is_empty());
        assert!(doc.motion.is_empty());
    }
}

#[test]
fn native_view_creation_preserves_control_and_chrome_identity() {
    unsafe {
        let mut doc = direct();
        let root = doc.root;
        use bake_core::custom_view::*;
        let mut nodes = vec![];
        for (tag, id) in [
            (Tag::NativeHeader, CUSTOM_TYPE_HEADER),
            (Tag::NativeTabBar, CUSTOM_TYPE_TABBAR),
            (Tag::Select, CUSTOM_TYPE_SELECT),
            (Tag::Progress, CUSTOM_TYPE_PROGRESS),
            (Tag::Meter, CUSTOM_TYPE_METER),
        ] {
            let node = append(&mut doc, root, tag);
            doc.set_custom_payload(node, "{}");
            nodes.push((node, id));
        }
        for (ty, id) in [
            ("date", CUSTOM_TYPE_DATE),
            ("time", CUSTOM_TYPE_TIME),
            ("datetime-local", CUSTOM_TYPE_DATETIME),
            ("color", CUSTOM_TYPE_COLOR),
        ] {
            let node = append(&mut doc, root, Tag::Input);
            doc.set_attr(node, "type", Some(ty));
            nodes.push((node, id));
        }
        let slider = append(&mut doc, root, Tag::Input);
        doc.set_attr(slider, "type", Some("range"));
        let choice = append(&mut doc, root, Tag::Input);
        doc.set_attr(choice, "type", Some("checkbox"));
        doc.commit(320., 480.);
        let state = |n: *mut Node| &doc.host.views[&MockHostConfig::view_from_raw((*n).view)];
        let mut ids = std::collections::HashSet::new();
        for (n, expected) in nodes {
            assert_eq!(state(n).kind, HostNodeKind::Custom);
            assert_eq!(state(n).custom_type, expected);
            assert!(ids.insert(state(n).custom_type));
        }
        let range = state(slider).control.as_ref().unwrap();
        assert_eq!((range.min, range.max), (0., 100.));
        assert_eq!(state(choice).kind, HostNodeKind::Switch);
        let checkbox = state(choice).custom_type;
        assert_eq!(checkbox, CUSTOM_TYPE_CHECKBOX);
        doc.set_attr(choice, "type", Some("radio"));
        doc.commit(320., 480.);
        let radio = &doc.host.views[&MockHostConfig::view_from_raw((*choice).view)];
        assert_eq!(radio.kind, HostNodeKind::Switch);
        assert_eq!(radio.custom_type, CUSTOM_TYPE_RADIO);
    }
}
