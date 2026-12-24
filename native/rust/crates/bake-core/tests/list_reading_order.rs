//! Tab and a screen reader meet the rows of a `List` in the order of the data, wherever the list is
//! scrolled. Its slots are reused while it scrolls, so their order in the tree is not that order.
mod support;
use bake_core::a11y::{AxNodeSnapshot, AxRole};
use bake_core::baked::{encode_baked_from_doc, load_baked};
use bake_core::events::collect_focus_order;
use bake_core::style_keys::{StyleKey, UNIT_POINT};
use bake_core::{node::Node, tags::Tag};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const ROW: f64 = 40.;

/// One slot with a button named after the row it shows.
unsafe fn slot(doc: &mut MockDoc, list: *mut Node, id: usize, row: usize) -> *mut Node {
    unsafe {
        let slot = doc.create_node(Tag::View);
        doc.set_attr(slot, "data-bake-slot", Some(&id.to_string()));
        doc.set_style(slot, StyleKey::Height, ROW, UNIT_POINT);
        let button = doc.create_node(Tag::View);
        doc.set_attr(button, "role", Some("button"));
        doc.set_attr(button, "tabindex", Some("0"));
        doc.set_attr(button, "aria-label", Some(&format!("Row {row}")));
        doc.insert_node(slot, button, null_mut());
        doc.insert_node(list, slot, null_mut());
        slot
    }
}

/// A list with its own height. The host has bound slot `i` to `rows[i]`.
unsafe fn own_height(doc: &mut MockDoc, rows: &[Option<usize>]) {
    unsafe {
        let list = doc.create_node(Tag::List);
        doc.set_style(list, StyleKey::Height, 160., UNIT_POINT);
        doc.set_style(list, StyleKey::ListItemCount, 100., UNIT_POINT);
        doc.set_style(list, StyleKey::ListItemHeight, ROW, UNIT_POINT);
        doc.insert_node(doc.root, list, null_mut());
        for (id, row) in rows.iter().enumerate() {
            let node = slot(doc, list, id, row.unwrap_or(99));
            doc.set_list_slot_row(node, row.map(|r| r as u32));
        }
        doc.commit(390., 844.);
    }
}

/// A list that scrolls with its page: it places each slot itself.
unsafe fn in_page(doc: &mut MockDoc, rows: &[usize]) {
    unsafe {
        let list = doc.create_node(Tag::View);
        doc.set_attr(list, "role", Some("list"));
        doc.set_attr(list, "data-bake-virtual", Some("40 100 4 1"));
        doc.set_style(list, StyleKey::Height, 100. * ROW, UNIT_POINT);
        doc.insert_node(doc.root, list, null_mut());
        for (id, &row) in rows.iter().enumerate() {
            let node = slot(doc, list, id, row);
            doc.set_style(node, StyleKey::Position, 1., UNIT_POINT);
            doc.set_style(node, StyleKey::Left, 0., UNIT_POINT);
            doc.set_style(node, StyleKey::Right, 0., UNIT_POINT);
            doc.set_style(node, StyleKey::Top, row as f64 * ROW, UNIT_POINT);
        }
        doc.commit(390., 844.);
    }
}

unsafe fn tab_order(doc: &MockDoc) -> Vec<String> {
    unsafe {
        let order = collect_focus_order(doc.root);
        order
            .iter()
            .map(|&n| (*n).get_attr("aria-label").unwrap_or("").to_owned())
            .collect()
    }
}

fn reader_order(doc: &MockDoc) -> Vec<String> {
    fn walk(node: &AxNodeSnapshot, out: &mut Vec<String>) {
        if node.role == AxRole::Button {
            out.push(node.label.clone());
        }
        node.children.iter().for_each(|c| walk(c, out));
    }
    let mut out = Vec::new();
    walk(&unsafe { doc.a11y_snapshot() }.expect("a tree"), &mut out);
    out
}

fn names(rows: &[usize]) -> Vec<String> {
    rows.iter().map(|r| format!("Row {r}")).collect()
}

#[test]
fn a_scrolled_list_with_its_own_height_is_met_from_top_to_bottom() {
    let mut doc = mock_doc();
    unsafe {
        // The host gives a new row any free slot.
        own_height(&mut doc, &[Some(7), Some(5), Some(8), Some(6)]);
        assert_eq!(tab_order(&doc), names(&[5, 6, 7, 8]));
        assert_eq!(reader_order(&doc), names(&[5, 6, 7, 8]));
    }
}

#[test]
fn a_scrolled_list_in_a_page_is_met_from_top_to_bottom() {
    let mut doc = mock_doc();
    unsafe {
        in_page(&mut doc, &[8, 9, 6, 7]);
        assert_eq!(tab_order(&doc), names(&[6, 7, 8, 9]));
        assert_eq!(reader_order(&doc), names(&[6, 7, 8, 9]));
    }
}

#[test]
fn a_free_slot_is_left_out() {
    let mut doc = mock_doc();
    unsafe {
        own_height(&mut doc, &[Some(4), None, Some(3)]);
        assert_eq!(tab_order(&doc), names(&[3, 4]));
        assert_eq!(reader_order(&doc), names(&[3, 4]));
    }
}

#[test]
fn other_children_keep_the_order_of_the_tree() {
    let mut doc = mock_doc();
    unsafe {
        // The same places without a List around them, as in the DOM.
        in_page(&mut doc, &[8, 9, 6, 7]);
        let list = (&(*doc.root).children)[0];
        doc.set_attr(list, "data-bake-virtual", None);
        assert_eq!(tab_order(&doc), names(&[8, 9, 6, 7]));
        assert_eq!(reader_order(&doc), names(&[8, 9, 6, 7]));
    }
}

#[test]
fn the_order_follows_the_attribute_of_the_list_at_once() {
    let mut doc = mock_doc();
    unsafe {
        in_page(&mut doc, &[8, 9, 6, 7]);
        let list = (&(*doc.root).children)[0];
        let (rows, tree) = (names(&[6, 7, 8, 9]), names(&[8, 9, 6, 7]));
        for (name, value, order) in [
            ("data-bake-virtual", None, &tree),
            ("data-bake-virtual", None, &tree),
            ("data-bake-virtual", Some("40 100 4 1"), &rows),
            ("data-bake-virtual", Some("40 200 4 1"), &rows),
            ("data-bake-virtual", Some("40 200 4 1"), &rows),
            ("data-bake-slot", Some("0"), &rows),
            ("data-bake-slot", None, &rows),
            ("data-bake-virtual", None, &tree),
            // The name is stored in lower case. An empty value is a value.
            ("DATA-BAKE-VIRTUAL", Some(""), &rows),
            ("Data-Bake-Virtual", None, &tree),
        ] {
            doc.set_attr(list, name, value);
            assert_eq!(&tab_order(&doc), order, "{name} {value:?}");
            assert_eq!(&reader_order(&doc), order, "{name} {value:?}");
        }
    }
}

#[test]
fn a_list_from_a_baked_file_is_met_from_top_to_bottom() {
    let mut source = mock_doc();
    let mut doc = mock_doc();
    unsafe {
        in_page(&mut source, &[8, 9, 6, 7]);
        let file = encode_baked_from_doc(&source, "", 1, 7, 390., 844.);
        load_baked(&mut doc, &file, Some(7)).expect("a file");
        doc.commit(390., 844.);
        assert_eq!(tab_order(&doc), names(&[6, 7, 8, 9]));
        assert_eq!(reader_order(&doc), names(&[6, 7, 8, 9]));
        // The app takes the same node over.
        let list = (&(*doc.root).children)[0];
        doc.set_attr(list, "data-bake-virtual", None);
        assert_eq!(tab_order(&doc), names(&[8, 9, 6, 7]));
        assert_eq!(reader_order(&doc), names(&[8, 9, 6, 7]));
    }
}
