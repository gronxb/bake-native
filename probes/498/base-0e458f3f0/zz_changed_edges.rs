use bake_core::{doc::Doc,layout::LayoutEngine,tags::Tag};
use bake_host::MockHostConfig;
use std::ptr::null_mut;
#[test]
fn percentage_edges_follow_chromium_at_fractional_device_scales() {
    // Chromium 159, 101 CSS px parent. Taffy truncates the percentage result
    // to 1/64 of its input unit before the usual host edge snap.
    for (scale, pct, device_units, old_edge, new_edge) in
        [(1.5, 2.31, 223.0, 4.0, 3.0), (2.625, 0.57, 96.0, 1.0, 2.0), (3.0, 0.17, 32.0, 0.0, 1.0)]
    {
        let width = |dpr| unsafe {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            doc.set_environment(false, dpr, false, "en");
            doc.load_stylesheet(&format!("body {{ margin: 0 }} .box {{ width: {pct}%; height: 1px }}"));
            let node = doc.create_baked_node(Tag::View);
            doc.set_class_list(node, "box");
            let root = doc.root;
            doc.insert_node(root, node, null_mut());
            doc.commit(101.0, 101.0);
            doc.layout.frame((*node).layout_id).w
        };
        let snapped = |w| (bake_core::doc::snap_edge(w, scale) * scale).round();
        assert_eq!(snapped(width(1.0)), old_edge);
        let actual = width(scale);
        assert_eq!(actual, device_units / 64.0 / scale);
        assert_eq!(snapped(actual), new_edge);
    }
}

