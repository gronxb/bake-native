//! Named areas and lines from the parity5 layout screen, with a definite middle row.
mod support;
use support::mock_doc;
use support::MockDoc as Doc;
use bake_core::tags::Tag;

#[test]
fn grid_areas_and_lines_place_out_of_order_children_across_updates() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(
            r#"body { margin: 0 }
               .board { display: grid; width: 320px; gap: 4px;
                 grid-template-areas: "head head head" "side body body" "side foot foot";
                 grid-template-columns: [left] 80px [content] 1fr [mid] 1fr [right];
                 grid-template-rows: 32px 29px 28px [note] 20px; }
               .reverse { grid-template-areas: "head head head" "body body side" "foot foot side"; }
               .foot { grid-area: foot }
               .side { grid-area: side }
               .head { grid-area: head }
               .note { grid-column: mid / right; grid-row: note }"#,
        );
        let grid = doc.create_node(Tag::View);
        doc.insert_node(doc.root, grid, std::ptr::null_mut());
        let [foot, side, head, note] = ["foot", "side", "head", "note"].map(|class| {
            let item = doc.create_node(Tag::View);
            doc.set_class_list(item, class);
            doc.insert_node(grid, item, std::ptr::null_mut());
            item
        });
        for class in ["board", "board reverse", "board"] {
            doc.set_class_list(grid, class);
            doc.commit(390.0, 844.0);
            let rect = |node: *mut bake_core::node::Node| {
                let f = (*node).applied.frame.unwrap();
                [f.x, f.y, f.w, f.h]
            };
            assert_eq!(rect(head), [0.0, 0.0, 320.0, 32.0]);
            assert_eq!(rect(note), [204.0, 101.0, 116.0, 20.0]);
            if class == "board" {
                assert_eq!(rect(side), [0.0, 36.0, 80.0, 61.0]);
                assert_eq!(rect(foot), [84.0, 69.0, 236.0, 28.0]);
            } else {
                assert_eq!(rect(side), [204.0, 36.0, 116.0, 61.0]);
                assert_eq!(rect(foot), [0.0, 69.0, 200.0, 28.0]);
            }
        }
    }
}

#[test]
fn named_lines_inside_repeated_tracks_and_after_them_keep_their_indices() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(
            "body { margin: 0 }
             .board { display: grid; grid-template-columns: 40px repeat(2, [cell] 30px 20px) [tail] 15px }
             .second { grid-column: cell 2 / tail; height: 10px }",
        );
        let grid = doc.create_node(Tag::View);
        doc.set_class_list(grid, "board");
        doc.insert_node(doc.root, grid, std::ptr::null_mut());
        let item = doc.create_node(Tag::View);
        doc.set_class_list(item, "second");
        doc.insert_node(grid, item, std::ptr::null_mut());
        doc.commit(390.0, 844.0);
        let f = (*item).applied.frame.unwrap();
        assert_eq!([f.x, f.w], [90.0, 50.0]);
    }
}

#[test]
fn grid_item_justify_self_aligns_in_ltr_rtl_inline_and_contents() {
    use bake_core::style_keys::{StyleKey, UNIT_POINT};

    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(
            r#"body { margin: 0 }
               .grid { display: grid; width: 300px; grid-template-columns: 300px; }
               .rtl { direction: rtl; }
               .box { width: 60px; height: 20px; }
               .js-start { justify-self: start; }
               .js-center { justify-self: center; }
               .js-end { justify-self: end; }
               .js-stretch { justify-self: stretch; height: 20px; }
               .js-normal { justify-self: normal; }
               .js-left { justify-self: left; }
               .js-right { justify-self: right; }
               .js-self-start { justify-self: self-start; direction: ltr; }
               .js-self-end { justify-self: self-end; direction: ltr; }
               .ps-end { place-self: center end; }
               .ifx { display: inline-flex; height: 20px; }
               .ifx-end { display: inline-flex; width: 60px; height: 20px; justify-self: end; }
               .flex-row { display: flex; width: 300px; }"#,
        );

        let rect = |node: *mut bake_core::node::Node| {
            let f = (*node).applied.frame.unwrap();
            [f.x, f.y, f.w, f.h]
        };
        let add = |doc: &mut Doc, parent: *mut bake_core::node::Node, tag: Tag, cls: &str| {
            let n = doc.create_node(tag);
            if !cls.is_empty() {
                doc.set_class_list(n, cls);
            }
            doc.insert_node(parent, n, std::ptr::null_mut());
            n
        };

        // 1. LTR grid: start, center, end, auto-width stretch, place-self, inline-flex auto vs end,
        //    and inline StyleKey::JustifySelf override.
        let root = doc.root;
        let grid = add(&mut doc, root, Tag::View, "grid");
        let n_start = add(&mut doc, grid, Tag::View, "box js-start");
        let n_center = add(&mut doc, grid, Tag::View, "box js-center");
        let n_end = add(&mut doc, grid, Tag::View, "box js-end");
        let n_stretch = add(&mut doc, grid, Tag::View, "js-stretch");
        let n_normal = add(&mut doc, grid, Tag::View, "box js-normal");
        let n_ps = add(&mut doc, grid, Tag::View, "box ps-end");
        let n_ifx_auto = add(&mut doc, grid, Tag::Text, "ifx");
        let n_ifx_end = add(&mut doc, grid, Tag::Text, "ifx-end");
        let n_inline_override = add(&mut doc, grid, Tag::View, "box js-start");
        doc.set_style(n_inline_override, StyleKey::JustifySelf, 3.0, UNIT_POINT); // end

        // 2. RTL grid: logical start/end flip, physical left/right stay physical,
        //    and self-start/self-end resolve against the item's own LTR direction.
        let rtl_grid = add(&mut doc, root, Tag::View, "grid rtl");
        let r_start = add(&mut doc, rtl_grid, Tag::View, "box js-start");
        let r_end = add(&mut doc, rtl_grid, Tag::View, "box js-end");
        let r_left = add(&mut doc, rtl_grid, Tag::View, "box js-left");
        let r_right = add(&mut doc, rtl_grid, Tag::View, "box js-right");
        let r_self_start = add(&mut doc, rtl_grid, Tag::View, "box js-self-start");
        let r_self_end = add(&mut doc, rtl_grid, Tag::View, "box js-self-end");

        // 3. Flex container: justify-self is ignored per CSS Flexbox spec.
        let flex = add(&mut doc, root, Tag::View, "flex-row");
        let flex_item = add(&mut doc, flex, Tag::View, "box js-end");

        doc.commit(390.0, 844.0);

        assert_eq!(rect(n_start)[0], 0.0, "LTR start");
        assert_eq!(rect(n_center)[0], 120.0, "LTR center");
        assert_eq!(rect(n_end)[0], 240.0, "LTR end");
        assert_eq!([rect(n_stretch)[0], rect(n_stretch)[2]], [0.0, 300.0], "LTR stretch");
        assert_eq!([rect(n_normal)[0], rect(n_normal)[2]], [0.0, 60.0], "LTR normal fixed width");
        assert_eq!(rect(n_ps)[0], 240.0, "LTR place-self: center end");
        assert_eq!(rect(n_ifx_auto)[2], 300.0, "inline-flex with auto justify-self still stretches in grid");
        assert_eq!([rect(n_ifx_end)[0], rect(n_ifx_end)[2]], [240.0, 60.0], "inline-flex with justify-self: end");
        assert_eq!(rect(n_inline_override)[0], 240.0, "inline StyleKey::JustifySelf overrides stylesheet");

        assert_eq!(rect(r_start)[0], 240.0, "RTL start -> physical right");
        assert_eq!(rect(r_end)[0], 0.0, "RTL end -> physical left");
        assert_eq!(rect(r_left)[0], 0.0, "RTL left -> physical left");
        assert_eq!(rect(r_right)[0], 240.0, "RTL right -> physical right");
        assert_eq!(rect(r_self_start)[0], 0.0, "RTL container + LTR item self-start -> physical left");
        assert_eq!(rect(r_self_end)[0], 240.0, "RTL container + LTR item self-end -> physical right");

        assert_eq!(rect(flex_item)[0], 0.0, "flex container ignores justify-self");

        // Dynamic class toggle updates layout cleanly.
        doc.set_class_list(n_end, "box js-center");
        doc.commit(390.0, 844.0);
        assert_eq!(rect(n_end)[0], 120.0, "dynamic toggle end -> center");
        doc.set_class_list(n_end, "box");
        doc.commit(390.0, 844.0);
        assert_eq!(rect(n_end)[0], 0.0, "dynamic toggle center -> auto");

        // Auto-width grid item with justify-self: end shrinks to its content and aligns to cell end.
        let auto_end = add(&mut doc, grid, Tag::View, "js-end");
        let inner = add(&mut doc, auto_end, Tag::View, "box");
        let _ = inner;
        doc.commit(390.0, 844.0);
        assert_eq!([rect(auto_end)[0], rect(auto_end)[2]], [240.0, 60.0], "auto-width justify-self: end");

        // Block container: inline-block child ignores CSS justify-self and obeys text-align.
        let blk = add(&mut doc, root, Tag::View, "");
        doc.set_attr(blk, "style", Some("display: block; width: 300px; text-align: left"));
        let ib = add(&mut doc, blk, Tag::View, "");
        doc.set_attr(ib, "style", Some("display: inline-block; width: 60px; height: 20px; justify-self: end"));
        doc.commit(390.0, 844.0);
        assert_eq!(rect(ib)[0], 0.0, "inline-block in block container ignores justify-self");
    }
}

#[test]
fn fractional_grid_tracks_carry_subpixel_remainders_past_gaps_and_minima() {
    // Chromium, in 1/64 px. The carry can bring the next share exactly to its minimum.
    for (width, minima, expected) in [
        (105, [Some(33.671875), None], &[2154, 2155, 2154][..]),
        (
            332,
            [Some(62.75), Some(73.484375)],
            &[4005, 4016, 4006, 4006, 4703],
        ),
        (762, [None, None], &[9651, 9651, 9651, 9651, 9652]),
    ] {
        let count = expected.len();
        unsafe {
            let mut doc = mock_doc();
            doc.load_stylesheet(&format!(
                "body {{ margin: 0 }}
                 .grid {{ display: grid; width: {width}px; grid-template-columns: repeat({count}, 1fr); gap: 2px }}
                 .cell {{ width: 100%; height: 10px }}"
            ));
            let grid = doc.create_node(Tag::View);
            doc.set_class_list(grid, "grid");
            doc.insert_node(doc.root, grid, std::ptr::null_mut());
            let cells = (0..count)
                .map(|i| {
                    let cell = doc.create_node(Tag::View);
                    doc.set_class_list(cell, "cell");
                    if let Some(min) = match i {
                        1 => minima[0],
                        4 => minima[1],
                        _ => None,
                    } {
                        doc.set_attr(cell, "style", Some(&format!("min-width: {min}px")));
                    }
                    doc.insert_node(grid, cell, std::ptr::null_mut());
                    cell
                })
                .collect::<Vec<_>>();
            doc.commit(820., 480.);
            let mut edge = 0;
            for (cell, units) in cells.into_iter().zip(expected.iter().copied()) {
                let frame = doc.node_layout_frame(cell);
                assert_eq!([frame.x * 64., frame.w * 64.], [edge as f32, units as f32]);
                edge += units + 128;
            }
        }
    }
}

/// Chromium 159: the `height` of an item counts in a placed column or grid, and not what `max-width` and the ratio make of it.
#[test]
fn a_placed_box_counts_the_height_of_an_item_with_a_ratio() {
    for place in ["absolute", "fixed", "absolute; display: grid", "fixed; display: grid", "absolute; display: block"] {
        for (item, height) in [
            ("height: 60px; max-width: 100px; aspect-ratio: 16 / 9; align-self: flex-start", 69.),
            ("height: 87px; max-width: 100px; aspect-ratio: 16 / 9", 96.),
            ("height: 87px; max-width: 100px; aspect-ratio: 2; flex-shrink: 0; padding: 3px 5px", 96.),
        ] {
            unsafe {
                let mut doc = mock_doc();
                doc.load_stylesheet("body { margin: 0 }");
                let outer = doc.create_node(Tag::View);
                doc.set_attr(outer, "style", Some(&format!("position: {place}; width: 210px")));
                doc.insert_node(doc.root, outer, std::ptr::null_mut());
                for style in [item, "width: 9px; height: 9px"] {
                    let kid = doc.create_node(Tag::View);
                    doc.set_attr(kid, "style", Some(style));
                    doc.insert_node(outer, kid, std::ptr::null_mut());
                }
                doc.commit(280., 160.);
                assert_eq!(doc.node_layout_frame(outer).h, height, "{place}: {item}");
            }
        }
    }
}

/// Chromium 159: 341 in each. The window is 160 high, and that limited the rows before.
#[test]
fn a_placed_grid_is_as_high_as_an_item_that_clips() {
    for position in ["absolute", "fixed", "relative"] {
        for display in ["grid", "flex", "flex; flex-direction: column", "block"] {
            for overflow in ["hidden", "scroll", "clip", "visible"] {
                for more in ["", "top: 20px", "bottom: 20px", "grid-template-rows: 1fr"] {
                    unsafe {
                        let mut doc = mock_doc();
                        doc.load_stylesheet("body { margin: 0 }");
                        let outer = doc.create_node(Tag::View);
                        doc.set_attr(outer, "style", Some(&format!("position: {position}; display: {display}; {more}")));
                        let item = doc.create_node(Tag::View);
                        doc.set_attr(item, "style", Some(&format!("width: 50px; overflow: {overflow}")));
                        let inner = doc.create_node(Tag::View);
                        doc.set_attr(inner, "style", Some("height: 341px; flex-shrink: 0"));
                        doc.insert_node(doc.root, outer, std::ptr::null_mut());
                        doc.insert_node(outer, item, std::ptr::null_mut());
                        doc.insert_node(item, inner, std::ptr::null_mut());
                        doc.commit(280., 160.);
                        let heights = [outer, item].map(|node| doc.node_layout_frame(node).h);
                        assert_eq!(heights, [341., 341.], "{position} {display} {overflow} {more}");
                    }
                }
            }
        }
    }
}
