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
