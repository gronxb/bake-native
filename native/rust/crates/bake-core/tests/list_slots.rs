//! Which list slots a host has moved to another row, for a JS runtime that attaches later (#565).
use bake_core::doc::{Doc, list_bind_payload};
use bake_core::tags::Tag;
use bake_host::MockHostConfig;

#[test]
fn only_slots_that_left_their_first_row_are_rebound() {
    let mut doc = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
    unsafe {
        let (first, second) = (doc.create_node(Tag::List), doc.create_node(Tag::List));
        for list in [first, second] {
            for _ in 0..4 {
                let slot = doc.create_node(Tag::View);
                doc.insert_node(list, slot, std::ptr::null_mut());
            }
            doc.insert_node(doc.root, list, std::ptr::null_mut());
        }
        assert_eq!(doc.rebound_list_slots(), []);

        let id = |list: *mut bake_core::node::Node| u64::from((*list).layout_id);
        let slot = |list: *mut bake_core::node::Node, i: usize| (&(*list).children)[i];
        doc.set_list_slot_row(slot(first, 0), Some(9));
        doc.set_list_slot_row(slot(first, 1), Some(1)); // its own row
        doc.set_list_slot_row(slot(first, 2), None); // shows no row
        doc.set_list_slot_layout(slot(second, 3), Some(0), 0., 0.);
        let mut expected = vec![(id(first), 0), (id(second), 3)];
        expected.sort();
        assert_eq!(doc.rebound_list_slots(), expected);
        assert_eq!(doc.rebound_row(first, 0), Some(9));

        // Back to its first row, and a list that is no longer in the document.
        doc.set_list_slot_row(slot(first, 0), Some(0));
        doc.remove_node(doc.root, second);
        assert_eq!(doc.rebound_list_slots(), []);
    }
}

#[test]
fn a_bind_payload_holds_the_slot_and_the_row() {
    let payload = list_bind_payload(7, 4321);
    assert_eq!(((payload / 16777216.).floor(), payload % 16777216.), (7., 4321.));
}
