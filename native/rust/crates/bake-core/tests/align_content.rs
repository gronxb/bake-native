//! Cross-axis distribution in a wrapping flex container.
mod support;

use bake_core::tags::Tag;
use support::mock_doc;

#[test]
fn cascaded_content_distribution_positions_wrapped_lines() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(
            "body { margin: 0 }
             .rows { display: flex; flex-direction: row; flex-wrap: wrap; width: 100px; height: 150px; align-items: flex-start }
             .item { width: 100%; height: 10px }
             .between { align-content: space-between }
             .around { align-content: space-around }
             .evenly { place-content: space-evenly start }
             .center { align-content: center }
             .stretch { align-content: stretch }
             .start { align-content: flex-start }
             .end { align-content: flex-end }",
        );
        let container = doc.create_node(Tag::View);
        doc.insert_node(doc.root, container, std::ptr::null_mut());
        let items = [(); 3].map(|_| {
            let item = doc.create_node(Tag::View);
            doc.set_class_list(item, "item");
            doc.insert_node(container, item, std::ptr::null_mut());
            item
        });
        for (class, expected) in [
            ("start", [0., 10., 20.]),
            ("end", [120., 130., 140.]),
            ("center", [60., 70., 80.]),
            ("between", [0., 70., 140.]),
            ("around", [20., 70., 120.]),
            ("stretch", [0., 50., 100.]),
            ("evenly", [30., 70., 110.]),
        ] {
            doc.set_class_list(container, &format!("rows {class}"));
            doc.commit(390., 480.);
            assert_eq!(items.map(|node| doc.node_layout_frame(node).y), expected, "{class}");
        }
    }
}
