use super::LayoutEngine;
use crate::doc::Doc;
use crate::node::Node;
use crate::tags::Tag;
use bake_host::MockHostConfig;
use std::ptr::null_mut;

type TestDoc = Doc<MockHostConfig>;

unsafe fn committed(dpr: f32) -> (Box<TestDoc>, [*mut Node; 5]) {
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    doc.set_environment(false, dpr, false, "en");
    doc.load_stylesheet(
        "body { margin: 2.4px }
         .stack { display: flex; flex-direction: column; position: relative;
                  padding: 2.4px; gap: 2.4px; font-size: 12px; line-height: 1.4 }
         .label { margin-left: -2.4px }
         .next { position: relative; left: 2.4px; height: 20px }
         .badge { position: absolute; top: -2.4px; right: 2.4px; width: 10px; height: 10px }",
    );
    let root = doc.root;
    let mut add = |parent, tag, class: &str| {
        let node = doc.create_baked_node(tag);
        doc.set_class_list(node, class);
        doc.insert_node(parent, node, null_mut());
        node
    };
    let stack = add(root, Tag::View, "stack");
    let label = add(stack, Tag::Text, "label");
    let next = add(stack, Tag::View, "next");
    let badge = add(stack, Tag::View, "badge");
    doc.set_text(label, "Scale");
    doc.commit(390.0, 844.0);
    (doc, [root, stack, label, next, badge])
}

#[test]
fn changing_only_device_scale_matches_a_fresh_commit_on_every_node() {
    unsafe {
        let (mut doc, nodes) = committed(1.0);
        let (fresh, reference) = committed(1.5);
        let [_, stack, label, next, _] = nodes;
        let old_padding = doc.layout.tree.style((*stack).layout_id).unwrap().padding;
        let old_next = doc.layout.frame((*next).layout_id);
        assert_eq!((*label).computed.inherited.line_height, 1075.0 / 64.0);

        assert!(doc.set_device_scale(1.5));
        doc.commit(390.0, 844.0);
        assert_eq!((*label).computed.inherited.line_height, 1612.0 / 96.0);
        assert_ne!(
            old_padding,
            doc.layout.tree.style((*stack).layout_id).unwrap().padding
        );
        assert_ne!(old_next, doc.layout.frame((*next).layout_id));
        for (node, expected) in nodes.into_iter().zip(reference) {
            let id = (*node).layout_id;
            let other = (*expected).layout_id;
            let a = doc.layout.tree.style(id).unwrap();
            let b = fresh.layout.tree.style(other).unwrap();
            assert_eq!(a.padding, b.padding);
            assert_eq!(a.margin, b.margin);
            assert_eq!(a.gap, b.gap);
            assert_eq!(a.inset, b.inset);
            assert_eq!(
                (*node).computed.inherited.line_height,
                (*expected).computed.inherited.line_height
            );
            assert_eq!(doc.layout.frame(id), fresh.layout.frame(other));
            assert_eq!((*node).applied.frame, (*expected).applied.frame);
        }

        let runs = doc.layout_runs;
        assert!(!doc.set_device_scale(1.5));
        assert_eq!(doc.commit(390.0, 844.0).nodes_visited, 0);
        assert_eq!(doc.layout_runs, runs);
    }
}
