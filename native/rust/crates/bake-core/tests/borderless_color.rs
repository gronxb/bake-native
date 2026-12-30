mod support;

use bake_core::style_keys::{StyleKey, UNIT_POINT};
use bake_core::tags::Tag;
use bake_host::{HostCall, MockViewId};
use std::ptr::null_mut;
use support::mock_doc;

const ROSE: u32 = 0xffe11d48;
const EMERALD: u32 = 0xff059669;

fn visual_writes(style: &str) -> usize {
    let mut doc = mock_doc();
    unsafe {
        doc.load_stylesheet(&format!(".box {{ width: 48px; height: 32px; {style} }}"));
        let node = doc.create_node(Tag::View);
        doc.set_class_list(node, "box");
        doc.set_style(node, StyleKey::Color, ROSE as f64, UNIT_POINT);
        doc.insert_node(doc.root, node, null_mut());
        doc.commit(390., 400.);
        let id = MockViewId((*node).view as usize);
        doc.host.calls.clear();
        for step in 0..100 {
            let color = if step % 2 == 0 { EMERALD } else { ROSE };
            doc.set_style(node, StyleKey::Color, color as f64, UNIT_POINT);
            doc.commit(390., 400.);
            assert_eq!((*node).computed.inherited.color, color);
        }
        doc.host
            .calls
            .iter()
            .filter(|call| matches!(call, HostCall::SetVisual { view, .. } if *view == id))
            .count()
    }
}

#[test]
fn color_changes_only_update_visuals_that_use_the_color() {
    let counts = [
        "",
        "border: 2px solid currentColor",
        "border: 2px solid #ff0000",
        "background-color: currentColor",
    ]
    .map(visual_writes);
    assert_eq!(counts, [0, 100, 0, 100]);
}

#[test]
fn a_new_visible_edge_uses_the_latest_inherited_color() {
    let mut doc = mock_doc();
    unsafe {
        doc.load_stylesheet(
            ".edges { border-top: 2px solid transparent; border-left: 3px solid currentColor; }",
        );
        let parent = doc.create_node(Tag::View);
        let child = doc.create_node(Tag::View);
        doc.insert_node(parent, child, null_mut());
        doc.insert_node(doc.root, parent, null_mut());
        for color in [ROSE, EMERALD] {
            doc.set_style(parent, StyleKey::Color, color as f64, UNIT_POINT);
            doc.commit(390., 400.);
            assert_eq!((*child).computed.inherited.color, color);
            assert_eq!((*child).computed.border_color_left, color);
        }
        doc.set_class_list(child, "edges");
        doc.commit(390., 400.);
        assert_eq!((*child).computed.border_color_top, 0);
        let id = MockViewId((*child).view as usize);
        let visual = doc.host.views[&id].visual.unwrap();
        assert_eq!(visual.border_argb, EMERALD);
        assert_eq!(visual.border_widths, [2., 0., 0., 3.]);
    }
}
