//! HTML button sizing in the block wrapper of a virtual list item.
//! For every auto-width row button with unwrappable labels, the column
//! gets the widest label even when the slot is narrower (CSS Sizing 3, fit-content).
//! Both labels stretch within that column and the price follows the column.
#![allow(unsafe_op_in_unsafe_fn)]

#[path = "support/mono.rs"]
mod mono;
mod support;

use bake_core::{node::Node, tags::Tag};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

unsafe fn append(doc: &mut MockDoc, parent: *mut Node, tag: Tag, class: &str) -> *mut Node {
    let node = doc.create_node(tag);
    doc.set_class_list(node, class);
    doc.insert_node(parent, node, null_mut());
    node
}

#[test]
fn list_button_fits_its_labels_and_remeasures_recycled_content() {
    unsafe {
        let mut doc = mock_doc();
        mono::install(&mut doc);
        doc.load_stylesheet(
            "body { margin: 0 }
             .row { flex-direction: row; gap: 8px; padding: 0 10px; align-items: center }
             .labels { min-width: 0; flex: 1; font: 10px/14px FixtureMono }
             .label { white-space: nowrap; overflow: hidden }
             .price { width: 32px; flex-shrink: 0; height: 20px }",
        );
        let root = doc.root;
        let slot = append(&mut doc, root, Tag::View, "slot");
        doc.set_attr(slot, "data-bake-slot", Some("0"));
        let row = append(&mut doc, slot, Tag::View, "row");
        doc.set_attr(row, "role", Some("button"));
        let labels = append(&mut doc, row, Tag::View, "labels");
        let title = append(&mut doc, labels, Tag::Text, "label");
        let meta = append(&mut doc, labels, Tag::Text, "label");
        let price = append(&mut doc, row, Tag::View, "price");

        // FixtureMono advances 6px at 10px. Padding, gap and price take 60px.
        for (a, b) in [("Item", "Details"), ("Longer name", "ID"), ("A", "B")] {
            doc.set_text(title, a);
            doc.set_text(meta, b);
            let expected = a.len().max(b.len()) as f32 * 6.0;
            for width in [320.0, 90.0, 160.0] {
                doc.commit(width, 100.0);
                let sizes = [row, labels, title, meta].map(|n| doc.node_rect(n).w);
                let fits = |[button, column, first, second]: [f32; 4]| {
                    [button - 60.0, column, first, second]
                        .iter()
                        .all(|w| (w - expected).abs() <= 0.5)
                };
                if width > expected + 60.0 {
                    // Calibration rejects stretching the button to the slot.
                    assert!(!fits([width, width - 60.0, width - 60.0, width - 60.0]));
                }
                assert!(fits(sizes), "{a}, {b}, {width}: {sizes:?}");
                assert!((doc.node_rect(price).x - (18.0 + expected)).abs() <= 0.5);
            }
        }
    }
}

#[test]
fn only_auto_width_in_flow_button_views_directly_in_slots_fit() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(
            "body { margin: 0 } .slot { position: relative; width: 300px }
             .box { width: 50px; height: 20px } .fixed { width: 200px }
             .full { width: 100% } .absolute { position: absolute; left: 0; right: 0 }",
        );
        let root = doc.root;
        let slot = append(&mut doc, root, Tag::View, "slot");
        doc.set_attr(slot, "data-bake-slot", Some("1"));
        let wrapper = append(&mut doc, slot, Tag::View, "");
        let row = append(&mut doc, slot, Tag::View, "");
        append(&mut doc, row, Tag::View, "box");
        doc.set_attr(row, "role", Some("button"));
        for (class, width) in [
            ("fixed", 200.0),
            ("full", 300.0),
            ("absolute", 300.0),
            ("", 50.0),
        ] {
            doc.set_class_list(row, class);
            doc.commit(400.0, 100.0);
            assert_eq!(doc.node_rect(row).w, width, "{class}");
        }
        doc.insert_node(wrapper, row, null_mut());
        doc.commit(400.0, 100.0);
        assert_eq!(doc.node_rect(row).w, 300.0);
        doc.insert_node(slot, row, null_mut());
        doc.set_attr(row, "role", None);
        doc.commit(400.0, 100.0);
        assert_eq!(doc.node_rect(row).w, 300.0);
    }
}

#[test]
fn slot_and_button_changes_invalidate_the_used_width_without_author_css() {
    use bake_core::style_keys::{StyleKey, UNIT_POINT};
    unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        let slot = append(&mut doc, root, Tag::View, "");
        let row = append(&mut doc, slot, Tag::View, "");
        let child = append(&mut doc, row, Tag::View, "");
        doc.set_style(child, StyleKey::Width, 50.0, UNIT_POINT);
        doc.set_style(child, StyleKey::Height, 20.0, UNIT_POINT);
        for (node, key, value, width) in [
            (row, "role", Some("button"), 300.0),
            (slot, "data-bake-slot", Some("0"), 50.0),
            (row, "role", None, 300.0),
            (row, "role", Some("button"), 50.0),
            (slot, "data-bake-slot", None, 300.0),
        ] {
            doc.set_attr(node, key, value);
            doc.commit(300.0, 100.0);
            assert_eq!(doc.node_rect(row).w, width, "{key} {value:?}");
        }
    }
}
