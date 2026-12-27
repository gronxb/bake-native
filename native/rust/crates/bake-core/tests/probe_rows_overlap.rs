//! Probe, prints only, never merge: which of two rows that overlap is on top, by the slot that each has.
//! Row 0 has a box that sticks out 15px below its row. The later row lies on top in CSS.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::{
    style_keys::{StyleKey, UNIT_POINT},
    tags::Tag,
};
use std::ptr::null_mut;
use support::mock_doc;

#[test]
fn which_row_is_on_top() {
    for rows in [[0_usize, 1], [1, 0]] {
        unsafe {
            let mut doc = mock_doc();
            let list = doc.create_node(Tag::List);
            for (key, value) in [(StyleKey::Width, 200.), (StyleKey::Height, 100.), (StyleKey::ListItemCount, 2.), (StyleKey::ListItemHeight, 40.)] {
                doc.set_style(list, key, value, UNIT_POINT);
            }
            let root = doc.root;
            doc.insert_node(root, list, null_mut());
            let slots = rows.map(|row| {
                let (slot, inner) = (doc.create_node(Tag::View), doc.create_node(Tag::View));
                doc.set_style(slot, StyleKey::Width, 200., UNIT_POINT);
                doc.set_style(slot, StyleKey::Height, 40., UNIT_POINT);
                doc.set_attr(inner, "style", Some(if row == 0 { "height: 55px; flex-shrink: 0" } else { "height: 40px; flex-shrink: 0" }));
                doc.insert_node(slot, inner, null_mut());
                doc.insert_node(list, slot, null_mut());
                (slot, inner, row)
            });
            doc.commit(400., 800.);
            for (slot, _, row) in slots {
                doc.set_list_slot_layout(slot, Some(row as u32), 0., row as f32 * 40.);
            }
            let name = |node| slots.iter().find(|s| s.0 == node || s.1 == node).map_or("no row".to_owned(), |s| format!("row {}", s.2));
            let hits = [20., 45., 60.].map(|y| format!("y {y}: {}", name(doc.hit_test(10., y))));
            let views = doc.host.views.iter().find(|(id, _)| id.0 == (*list).view as usize).unwrap().1.children.iter()
                .map(|id| slots.iter().find(|s| (*s.0).view as usize == id.0).map_or("?".to_owned(), |s| format!("row {}", s.2))).collect::<Vec<_>>();
            println!("slots show rows {rows:?}: hit test {hits:?}, views of the mock host from below {views:?}");
        }
    }
}
