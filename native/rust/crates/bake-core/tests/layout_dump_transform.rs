//! The layout dump reports a box where it paints, as `getBoundingClientRect` does: its own and its
//! ancestors' transforms applied (the bounds of its transformed corners). parity5 compares the
//! dump with Chromium's rects (tests/e2e/parity5/compare.ts).

#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use support::mock_doc;
use support::MockDoc as Doc;
use bake_core::node::Node;
use bake_core::tags::Tag;

/// The `"rect"` the dump gives the node at `path`.
fn rect(dump: &str, path: &str) -> [f32; 4] {
    let key = format!("{{\"path\":\"{path}\",");
    let at = dump.find(&key).unwrap_or_else(|| panic!("no {path} in {dump}"));
    let r = &dump[at..];
    let r = &r[r.find("\"rect\":[").unwrap() + 8..];
    let r = &r[..r.find(']').unwrap()];
    let v: Vec<f32> = r.split(',').map(|s| s.parse().unwrap()).collect();
    [v[0], v[1], v[2], v[3]]
}

unsafe fn div(doc: &mut Doc, parent: *mut Node, class: &str) -> *mut Node {
    let n = doc.create_node(Tag::View);
    doc.set_class_list(n, class);
    doc.insert_node(parent, n, std::ptr::null_mut());
    n
}

/// Showcase's chart starts at 944.5px. Chromium lays out its marker at 967.484375px,
/// truncating the marker's CSS offset to a layout unit before snapping the painted edge.
#[test]
fn fractional_marker_offsets_are_resolved_before_snapping_to_device_pixels() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(
            "body { margin: 0 }
             .chart { position: absolute; left: 162px; top: 944.5px; width: 96px; height: 32px }
             .ring { position: absolute; left: 87px; top: 22.99776px; width: 18px; height: 18px }",
        );
        let root = doc.root;
        let chart = div(&mut doc, root, "chart");
        div(&mut doc, chart, "ring");
        doc.commit(390.0, 1180.0);
        assert_eq!(rect(&doc.layout_dump_json(), "0/0"), [249.0, 967.484375, 18.0, 18.0]);
    }
}

/// shadcn NativeSelect's chevron (`absolute top-1/2 right-2.5 size-4 -translate-y-1/2`) in a
/// 158×32 wrapper at (24, 168): Chromium's rect is [156, 176, 16, 16], 8 above its layout box.
/// Its child moves with it. A 20×10 box turned 90° about its center at (0, 300) is [5, 295, 10, 20],
/// and one scaled 2× from its top-left corner is twice as large.
#[test]
fn the_dump_reports_boxes_where_their_transforms_paint_them() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(
            "body { margin: 0 }
             .w { position: absolute; left: 24px; top: 168px; width: 158px; height: 32px }
             .icon { position: absolute; top: 50%; right: 10px; width: 16px; height: 16px; transform: translateY(-50%) }
             .dot { width: 4px; height: 4px }
             .grip { position: absolute; left: 278.5px; top: 4356px; width: 4px; height: 24px; transform: rotate(90deg) }
             .turned { position: absolute; left: 0; top: 300px; width: 20px; height: 10px; transform: rotate(90deg) }
             .scaled { position: absolute; left: 0; top: 400px; width: 20px; height: 10px; transform: scale(2); transform-origin: 0 0 }",
        );
        let root = doc.root;
        let w = div(&mut doc, root, "w");
        let icon = div(&mut doc, w, "icon");
        div(&mut doc, icon, "dot");
        div(&mut doc, root, "turned");
        div(&mut doc, root, "scaled");
        div(&mut doc, root, "grip");
        doc.commit(390.0, 844.0);
        let dump = doc.layout_dump_json();
        assert_eq!(rect(&dump, "0"), [24.0, 168.0, 158.0, 32.0]);
        assert_eq!(rect(&dump, "0/0"), [156.0, 176.0, 16.0, 16.0]);
        assert_eq!(rect(&dump, "0/0/0"), [156.0, 176.0, 4.0, 4.0]);
        assert_eq!(rect(&dump, "1"), [5.0, 295.0, 10.0, 20.0]);
        assert_eq!(rect(&dump, "2"), [0.0, 400.0, 40.0, 20.0]);
        assert_eq!(rect(&dump, "3"), [268.5, 4366.0, 24.0, 4.0]);
    }
}

#[test]
fn page_scroll_keeps_document_rects_and_moves_the_sticky_subtree() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(
            "body { margin: 0 }
             .intro { height: 60px }
             .header { position: sticky; top: 0; height: 40px }
             .badge { width: 32px; height: 20px }
             .rows { height: 1200px }",
        );
        let root = doc.root;
        div(&mut doc, root, "intro");
        let header = div(&mut doc, root, "header");
        div(&mut doc, header, "badge");
        div(&mut doc, root, "rows");
        doc.commit(400.0, 300.0);
        for (offset, top) in [(500.0, 500.0), (30.0, 60.0), (100.0, 100.0)] {
            doc.set_scroll_offset(root, 0.0, offset);
            let dump = doc.layout_dump_json();
            assert_eq!(rect(&dump, "0"), [0.0, 0.0, 400.0, 60.0]);
            assert_eq!(rect(&dump, "1"), [0.0, top, 400.0, 40.0]);
            assert_eq!(rect(&dump, "1/0"), [0.0, top, 32.0, 20.0]);
            assert_eq!(rect(&dump, "2"), [0.0, 100.0, 400.0, 1200.0]);
        }
    }
}

#[test]
fn page_footer_pins_to_viewport_bottom_until_its_flow_position_reaches_it() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(
            "body { margin: 0 }
             .rows { height: 500px }
             .footer { position: sticky; bottom: 0; height: 40px }",
        );
        let root = doc.root;
        div(&mut doc, root, "rows");
        let footer = div(&mut doc, root, "footer");
        div(&mut doc, root, "rows");
        doc.commit(400.0, 400.0);
        for (scroll, top) in [(0.0, 360.0), (100.0, 360.0), (300.0, 200.0)] {
            doc.set_scroll_offset(root, 0.0, scroll);
            assert_eq!(bake_core::events::bounding_client_rect(footer).y, top);
            assert_eq!(rect(&doc.layout_dump_json(), "1")[1], top + scroll);
        }
    }
}

#[test]
fn inner_scroll_moves_content_but_keeps_its_footer_and_viewport_fixed_button_pinned() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(
            "body { margin: 0 }
             .list { display:block; height: 200px; overflow-y: auto }
             .rows { height: 600px }
             .footer { position: sticky; bottom: 0; height: 30px }
             .fixed { position: fixed; left: 20px; top: 40px; width: 50px; height: 50px }",
        );
        let root = doc.root;
        let list = div(&mut doc, root, "list");
        div(&mut doc, list, "rows");
        div(&mut doc, list, "footer");
        div(&mut doc, list, "fixed");
        div(&mut doc, root, "rows");
        doc.commit(400.0, 300.0);
        // Native scrolling needs the node even without a JS scroll listener.
        let bindings: Vec<_> = doc.host.calls.iter().filter_map(|call| match call {
            bake_host::HostCall::SetHandlers { node_id, mask, .. } => Some((*node_id, *mask)),
            _ => None,
        }).collect();
        assert_eq!(bindings, [(bake_core::layout::host_node_id((*list).layout_id), 0)]);
        doc.set_scroll_offset(root, 0.0, 100.0);
        doc.set_scroll_offset(list, 0.0, 150.0);
        let dump = doc.layout_dump_json();
        assert_eq!(rect(&dump, "0/0"), [0.0, -150.0, 400.0, 600.0]);
        assert_eq!(rect(&dump, "0/1"), [0.0, 170.0, 400.0, 30.0]);
        assert_eq!(rect(&dump, "0/2"), [20.0, 140.0, 50.0, 50.0]);
    }
}

#[test]
fn sticky_insets_use_scrollport_content_size_not_container_height() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(
            "body { margin: 0 }
             .list { display:block; box-sizing: border-box; height: 200px; overflow-y: auto;
                     padding: 10px 12px; border: 2px solid black }
             .rows { height: 900px }
             .header { position: sticky; top: 10%; height: 30px }
             .footer { position: sticky; bottom: 4px; height: 30px }",
        );
        let root = doc.root;
        let list = div(&mut doc, root, "list");
        div(&mut doc, list, "header");
        div(&mut doc, list, "rows");
        div(&mut doc, list, "footer");
        div(&mut doc, root, "header");
        div(&mut doc, root, "rows");
        doc.commit(400.0, 300.0);
        doc.set_scroll_offset(root, 0.0, 300.0);
        doc.set_scroll_offset(list, 0.0, 300.0);
        let dump = doc.layout_dump_json();
        // The inner viewport starts at 12 and has 176px of content. Its top inset is 17.6.
        assert_eq!(rect(&dump, "0/0")[1], (12.0 - 300.0) + (300.0 + 17.6));
        assert_eq!(rect(&dump, "0/2")[1], 154.0);
        assert_eq!(rect(&dump, "1")[1], 330.0);
    }
}

#[test]
fn nested_sticky_moves_only_the_distance_its_parent_has_not_consumed() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(
            "body { margin: 0 }
             .lead { height: 50px }
             .section { height: 600px }
             .outer { position: sticky; top: 0; height: 300px }
             .gap { height: 20px }
             .inner { position: sticky; top: 30px; height: 30px }
             .tail { height: 800px }",
        );
        let root = doc.root;
        div(&mut doc, root, "lead");
        let section = div(&mut doc, root, "section");
        let outer = div(&mut doc, section, "outer");
        div(&mut doc, outer, "gap");
        let inner = div(&mut doc, outer, "inner");
        div(&mut doc, root, "tail");
        doc.commit(400.0, 300.0);
        for (offset, top) in [(100.0, 30.0), (400.0, 30.0), (30.0, 40.0)] {
            doc.set_scroll_offset(root, 0.0, offset);
            assert_eq!(rect(&doc.layout_dump_json(), "1/0/1")[1], offset + top);
            assert_eq!(doc.node_rect(inner).y, top);
            assert_eq!(doc.hit_test(10.0, top + 5.0), inner);
        }
    }
}

/// Pointers in the dump are signed 64-bit integers with the pointer's bits: an Android heap
/// pointer tagged 0xb4 in its top byte is a negative `long`, which `JSONObject.optLong` reads back
/// exactly (as an unsigned number it is beyond `Long.MAX_VALUE` and comes back as garbage, and the
/// Android host's `nativeViewForNode` crashed dereferencing it).
#[test]
fn dump_pointers_are_signed_64_bit_integers() {
    #[cfg(target_pointer_width = "64")]
    let (address, dumped) = (0xb400_0078_1234_5678usize, -0x4bff_ff87_edcb_a988);
    // Above i32::MAX, where a sign extension would make the address negative.
    #[cfg(target_pointer_width = "32")]
    let (address, dumped) = (0xb400_5678usize, 0xb400_5678);
    assert_eq!(bake_core::doc::dump_ptr(address), dumped);
    assert_eq!(bake_core::doc::dump_ptr(address) as u64 as usize, address);
    unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        let n = div(&mut doc, root, "");
        doc.commit(390.0, 844.0);
        let dump = doc.layout_dump_json();
        assert!(dump.contains(&format!("\"node_ptr\":{},", n as usize as u64 as i64)), "{dump}");
    }
}

/// A relative wrapper without a z-index lets its menu overlap a later card.
/// The same menu must stay below that card once the wrapper isolates its contents.
#[test]
fn a_positioned_menu_competes_with_its_wrappers_siblings_until_isolated() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(
            "body { margin: 0 }
             .wrap { position: relative; margin-left: 40px; width: 140px; height: 30px }
             .menu { position: absolute; left: 20px; top: 16px; width: 120px; height: 50px; z-index: 10 }
             .card { position: relative; width: 300px; height: 50px; z-index: 1 }
             .zero { z-index: 0 } .group { isolation: isolate } .fade { opacity: 0.9 }
             .transform { transform: translateX(0px) } .clip { overflow: hidden }",
        );
        let root = doc.root;
        let wrap = div(&mut doc, root, "wrap");
        let menu = div(&mut doc, wrap, "menu");
        let card = div(&mut doc, root, "card");
        for class in ["wrap", "wrap zero", "wrap group", "wrap fade", "wrap transform", "wrap clip", "wrap"] {
            doc.set_class_list(wrap, class);
            doc.commit(390.0, 844.0);
            assert_eq!(doc.hit_test(70.0, 22.0), menu, "{class}");
            assert_eq!(doc.hit_test(30.0, 42.0), card, "{class}");
            assert_eq!(doc.hit_test(70.0, 42.0), if class == "wrap" { menu } else { card }, "{class}");
        }
    }
}

#[test]
fn positioned_siblings_compete_in_tree_order_above_flow_content() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(
            "body { margin: 0 }
             .layers { position: relative; width: 300px }
             .bar { position: sticky; top: 0; height: 40px }
             .menu { position: absolute; left: 40px; top: 20px; width: 120px; height: 40px }
             .row { height: 40px }
             .front { position: relative }",
        );
        let root = doc.root;
        let layers = div(&mut doc, root, "layers");
        let bar = div(&mut doc, layers, "bar");
        let menu = div(&mut doc, layers, "menu");
        let row = div(&mut doc, layers, "row");
        for class in ["row", "row front", "row"] {
            doc.set_class_list(row, class);
            doc.commit(390.0, 844.0);
            assert_eq!(doc.hit_test(10.0, 30.0), bar);
            assert_eq!(doc.hit_test(80.0, 30.0), menu);
            assert_eq!(doc.hit_test(80.0, 50.0), if class == "row" { menu } else { row });
        }
    }
}

#[test]
fn fractional_layout_survives_measure_accessibility_and_dump_at_each_scale() {
    unsafe {
        for dpr in [1.0, 2.0, 3.0] {
            let mut doc = mock_doc();
            doc.dpr = dpr;
            doc.load_stylesheet(
                "body { margin: 0 }
                 .todo { position: absolute; left: 162.609375px; top: 61px;
                         width: 64.796875px; height: 34px }",
            );
            let root = doc.root;
            let todo = div(&mut doc, root, "todo");
            doc.set_attr(todo, "aria-label", Some("Todo"));
            doc.commit(390.0, 844.0);
            let expected = [162.609375_f32, 61., 64.796875, 34.].map(f32::to_bits);
            for f in [
                doc.node_layout_frame(todo),
                doc.node_rect(todo),
                doc.a11y_snapshot().unwrap().children[0].frame,
            ] {
                assert_eq!([f.x, f.y, f.w, f.h].map(f32::to_bits), expected);
            }
            let ax: serde_json::Value = serde_json::from_str(&doc.a11y_json()).unwrap();
            assert_eq!(ax["root"]["children"][0]["rect"], serde_json::json!([162.609375, 61, 64.796875, 34]));
            let reported = rect(&doc.layout_dump_json(), "0");
            assert_ne!(reported, [163., 61., 64., 34.]);
            assert_eq!(reported.map(f32::to_bits), expected);
        }
    }
}
