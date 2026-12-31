//! Chromium positions in 1/64 device pixels for growing and shrinking flex items.
mod support;

use bake_core::tags::Tag;
use support::mock_doc;

#[test]
fn distribute_indivisible_units_across_unfrozen_items() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet("body { margin: 0 } .row { display: flex; flex-direction: row }");
        let row = doc.create_node(Tag::View);
        doc.set_class_list(row, "row");
        doc.insert_node(doc.root, row, std::ptr::null_mut());
        let items = [(); 3].map(|_| {
            let node = doc.create_node(Tag::View);
            doc.insert_node(row, node, std::ptr::null_mut());
            node
        });
        let equal = "flex: 1 1 50px";
        for (width, styles, expected) in [
            (321.3125, ["flex: 1 1 0px"; 3], [6854, 6855, 6855]),
            (321.3125, ["flex: 1 1 140px"; 3], [6855, 6854, 6855]),
            (321.625, ["flex: 1 1 0px"; 3], [6861, 6862, 6861]),
            (321.625, ["flex: 1 1 140px"; 3], [6862, 6861, 6861]),
            // The first item freezes at its bound. Only the other two share the remainder.
            (
                165.265625,
                ["flex: 1 1 50px; max-width: 51px", equal, equal],
                [3264, 3656, 3657],
            ),
            (
                134.265625,
                ["flex: 1 1 50px; min-width: 49px", equal, equal],
                [3136, 2729, 2728],
            ),
            // Scaled shrink weights are 30, 100 and 210, not just the factors 1, 2 and 3.
            (
                134.265625,
                ["flex: 1 1 30px", "flex: 2 2 50px", "flex: 3 3 70px"],
                [1831, 2904, 3858],
            ),
            // A total grow factor below one leaves part of the free space unused.
            (
                150.265625,
                [
                    "flex: 0.1 0.1 50px",
                    "flex: 0.2 0.2 50px",
                    "flex: 0.3 0.3 50px",
                ],
                [3202, 3203, 3205],
            ),
        ] {
            doc.set_attr(row, "style", Some(&format!("width: {width}px")));
            for (node, style) in items.into_iter().zip(styles) {
                doc.set_attr(node, "style", Some(&format!("{style}; height: 10px")));
            }
            doc.commit(400., 480.);
            let mut edge = 0;
            for (node, units) in items.into_iter().zip(expected) {
                let f = doc.node_layout_frame(node);
                assert_eq!([f.x * 64., f.w * 64.], [edge as f32, units as f32]);
                edge += units;
            }
        }
    }
}

#[test]
fn leading_inset_and_gaps_keep_distinct_rounding() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet("body { margin: 0 } .item { width: 20px; height: 10px }");
        let row = doc.create_node(Tag::View);
        doc.insert_node(doc.root, row, std::ptr::null_mut());
        let items = [(); 4].map(|_| {
            let node = doc.create_node(Tag::View);
            doc.set_class_list(node, "item");
            doc.insert_node(row, node, std::ptr::null_mut());
            node
        });
        for (direction, gap, alignment, expected) in [
            ("row", 0, "space-evenly", [3088., 7457., 11826., 16194.]),
            ("row", 0, "space-around", [1930., 7071., 12212., 17353.]),
            (
                "row-reverse",
                3,
                "space-evenly",
                [16310., 11864., 7419., 2973.],
            ),
            (
                "row-reverse",
                3,
                "space-around",
                [17425., 12236., 7047., 1858.],
            ),
        ] {
            let style = format!(
                "width: 321.3125px; flex-direction: {direction}; gap: {gap}px; justify-content: {alignment}"
            );
            doc.set_attr(row, "style", Some(&style));
            doc.commit(400., 480.);
            assert_eq!(
                items.map(|n| doc.node_layout_frame(n).x * 64.),
                expected,
                "{style}"
            );
        }
    }
}

#[test]
fn centered_row_and_middle_child_truncate_half_units() {
    unsafe {
        let mut doc = mock_doc();
        doc.dpr = 2.625;
        doc.load_stylesheet("body { margin: 0 } .column { flex: 1 } .box { align-self: center; width: 20px; height: 20px }");
        let parent = doc.create_node(Tag::View);
        doc.set_attr(parent, "style", Some("width: 400px"));
        doc.insert_node(doc.root, parent, std::ptr::null_mut());
        let row = doc.create_node(Tag::View);
        doc.set_attr(
            row,
            "style",
            Some("align-self: center; flex-direction: row; width: 200.2px; height: 90px"),
        );
        doc.insert_node(parent, row, std::ptr::null_mut());
        let items = [(); 3].map(|_| {
            let column = doc.create_node(Tag::View);
            doc.set_class_list(column, "column");
            doc.insert_node(row, column, std::ptr::null_mut());
            let child = doc.create_node(Tag::View);
            doc.set_class_list(child, "box");
            doc.insert_node(column, child, std::ptr::null_mut());
            child
        });
        doc.commit(400., 480.);
        for (node, expected) in [(row, 16783.), (items[1], 3925.)] {
            let x = doc.node_layout_frame(node).x * doc.dpr * 64.;
            assert!((x - expected).abs() < 0.003, "{x} vs {expected}");
        }
    }
}
