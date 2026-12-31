mod support;

use bake_core::style_keys::{BAKE_LIST_COLUMNS_SHIFT, BAKE_LIST_FLAG_MASONRY};
use bake_core::tags::Tag;
use bake_host::ListConfig;

#[test]
fn masonry_config_can_clear_both_gaps() {
    unsafe {
        let mut doc = support::mock_doc();
        let root = doc.root;
        let list = doc.create_node(Tag::List);
        doc.set_attr(list, "style", Some("width:200px;height:200px"));
        doc.insert_node(root, list, std::ptr::null_mut());
        for (column_gap, row_gap) in [(8., 12.), (0., 12.), (0., 0.)] {
            let config = ListConfig {
                item_count: 6,
                item_height: 48.,
                horizontal: 0,
                flags: BAKE_LIST_FLAG_MASONRY | (1 << BAKE_LIST_COLUMNS_SHIFT),
                column_gap,
                row_gap,
            };
            doc.set_list_config(list, &config);
            doc.commit(200., 200.);
            let applied = (*list).applied.list_config.unwrap();
            assert_eq!((applied.4, applied.5), (column_gap, row_gap));
        }
    }
}

#[test]
fn inline_gap_sizes_masonry_slots_and_overrides_the_sheet() {
    use bake_core::style_keys::{StyleKey, UNIT_POINT};
    unsafe {
        let mut doc = support::mock_doc();
        doc.set_stylesheet("list", ".cards { width: 200px; height: 200px; gap: 10px }");
        let list = doc.create_node(Tag::List);
        doc.set_attr(list, "class", Some("cards"));
        let flags = BAKE_LIST_FLAG_MASONRY | (1 << BAKE_LIST_COLUMNS_SHIFT);
        doc.set_style(list, StyleKey::ListFlags, flags as f64, UNIT_POINT);
        doc.set_style(list, StyleKey::ListItemCount, 6., UNIT_POINT);
        doc.set_style(list, StyleKey::ListItemHeight, 48., UNIT_POINT);
        let root = doc.root;
        doc.insert_node(root, list, std::ptr::null_mut());
        let slot = doc.create_node(Tag::View);
        doc.insert_node(list, slot, std::ptr::null_mut());
        for (gap, width) in [(8., 96.), (0., 100.), (16., 92.)] {
            doc.update_style(list, StyleKey::Gap, gap, UNIT_POINT);
            doc.commit(200., 200.);
            let applied = (*list).applied.list_config.unwrap();
            assert_eq!((applied.4, applied.5), (gap as f32, gap as f32));
            assert_eq!(doc.node_rect(slot).w, width);
        }
    }
}

#[test]
fn a_recycled_slot_measures_at_its_current_rows_width() {
    unsafe {
        let mut doc = support::mock_doc();
        let list = doc.create_node(Tag::List);
        let root = doc.root;
        doc.insert_node(root, list, std::ptr::null_mut());
        doc.set_attr(list, "style", Some("width:408px;height:300px"));
        doc.set_list_config(list, &ListConfig {
            item_count: 5,
            item_height: 90.,
            horizontal: 0,
            flags: BAKE_LIST_FLAG_MASONRY | (1 << BAKE_LIST_COLUMNS_SHIFT),
            column_gap: 8.,
            row_gap: 8.,
        });
        let slot = doc.create_node(Tag::View);
        doc.insert_node(list, slot, std::ptr::null_mut());
        doc.set_attr(list, "data-bake-list-full-width", Some("0:3"));
        doc.commit(408., 300.);
        assert_eq!(doc.node_rect(slot).w, 408.);
        doc.set_list_slot_row(slot, Some(1));
        doc.commit(408., 300.);
        assert_eq!(doc.node_rect(slot).w, 200.);
        doc.set_list_slot_layout(slot, Some(3), 0., 256.);
        doc.commit(408., 300.);
        assert_eq!(doc.node_rect(slot).w, 408.);
        for (rows, width) in [(Some("0"), 200.), (Some("3"), 408.), (None, 200.)] {
            doc.set_attr(list, "data-bake-list-full-width", rows);
            doc.commit(408., 300.);
            assert_eq!(doc.node_rect(slot).w, width);
        }
    }
}
