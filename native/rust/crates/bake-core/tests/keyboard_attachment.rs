//! Diagnostic only: verify the native view tree before the keyboard opens.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::node::Node;
use bake_core::style_keys::{HANDLER_BLUR, HANDLER_FOCUS};
use bake_core::tags::Tag;
use bake_host::{HostCall, MockViewId};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

unsafe fn node(doc: &mut MockDoc, parent: *mut Node, tag: Tag, style: &str) -> *mut Node {
    let n = doc.create_node(tag);
    doc.set_attr(n, "style", Some(style));
    doc.insert_node(parent, n, null_mut());
    n
}

// Both the insertion log and the retained host tree matter. A duplicate insertion can
// leave one child in the tree, and a created view can have a frame but no parent.
#[test]
fn five_views_are_attached_once_before_focus() {
    unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        let bar = node(&mut doc, root, Tag::View,
            "position: absolute; left: 0; bottom: 0; width: 290px; height: 100px");
        let card = node(&mut doc, bar, Tag::View, "width: 280px; height: 100px");
        let scroll = node(&mut doc, card, Tag::ScrollView, "position: relative; width: 270px; height: 100px");
        let row = node(&mut doc, scroll, Tag::View, "width: 260px; height: 30px; flex-shrink: 0");
        let field = node(&mut doc, scroll, Tag::TextInput,
            "box-sizing: border-box; width: 250px; height: 40px; flex-shrink: 0");
        doc.set_handlers(field, HANDLER_FOCUS | HANDLER_BLUR);
        doc.bind_keyboard(bar, 4, 0., 0.);
        doc.commit(300., 360.);

        let scroll_parent = root;
        let view = |n: *mut Node| MockViewId((*n).view as usize);
        let expected = [
            ("bar", bar, root, 290.0_f32),
            ("card", card, bar, 280.),
            ("scroll", scroll, scroll_parent, 270.),
            ("row", row, scroll, 260.),
            ("field", field, scroll, 250.),
        ];
        assert_eq!(doc.host.views_created, 5);
        assert_eq!(doc.host.views_released, 0);
        assert_eq!(doc.host.root_view(), view(root));
        let mut ids = std::collections::BTreeSet::from([view(root)]);
        for (name, child, parent, width) in expected {
            let id = view(child);
            assert!(ids.insert(id), "{name}: duplicate view");
            let inserts: Vec<_> = doc.host.calls.iter().filter_map(|call| match call {
                HostCall::InsertChild { child, parent, .. } if *child == id => Some(*parent),
                _ => None,
            }).collect();
            let mut retained = Vec::new();
            for (&owner, state) in &doc.host.views {
                for &v in &state.children {
                    if v == id { retained.push(owner); }
                }
            }
            println!("{name}: inserted {inserts:?}, retained {retained:?}, expected {:?}", view(parent));
            assert_eq!(inserts, [view(parent)], "{name}: insertions");
            assert_eq!(retained, [view(parent)], "{name}: retained parents");
            assert!((*child).view_attached, "{name}: detached");
            assert_eq!(doc.host.views[&id].frame.unwrap().w, width, "{name}: width");
        }
    }
}
