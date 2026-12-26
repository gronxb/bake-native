//! The rows of a `List` lie inside its padding, as in-flow rows do in a scroller (CSS Box 4 §4): `padding` moves them and
//! makes them narrower. The width comes from the layout and the place from the slot, so the host gets padding and border.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::list_place::{Keep, list_rows_command};
use bake_core::node::Node;
use bake_core::style_keys::{StyleKey, UNIT_POINT};
use bake_core::tags::Tag;
use bake_host::{HostCall, ListConfig};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

/// A `List` of `width: 300px; height: 200px` with two slots, in a page of 300 x 800. No commit yet.
unsafe fn list(doc: &mut MockDoc, style: &str, rows: u32, horizontal: bool) -> (*mut Node, [*mut Node; 2]) {
    doc.load_stylesheet("body { margin: 0 }");
    let root = doc.root;
    let list = doc.create_node(Tag::List);
    doc.set_attr(list, "style", Some(&format!("width: 300px; height: 200px; {style}")));
    doc.insert_node(root, list, null_mut());
    doc.set_style(list, StyleKey::ListItemCount, rows.into(), UNIT_POINT);
    doc.set_style(list, StyleKey::ListItemHeight, 40., UNIT_POINT);
    doc.set_style(list, StyleKey::ListHorizontal, horizontal.into(), UNIT_POINT);
    let size = if horizontal { "width: 40px; height: 100%" } else { "width: 100%; height: 40px" };
    let slots = [(); 2].map(|_| {
        let slot = doc.create_node(Tag::View);
        doc.set_attr(slot, "style", Some(size));
        doc.insert_node(list, slot, null_mut());
        slot
    });
    (list, slots)
}

/// `[x, y, w, h]` of the first two rows of 40 px.
fn rows(style: &str, horizontal: bool) -> [[f32; 4]; 2] {
    unsafe {
        let mut doc = mock_doc();
        let (_, slots) = list(&mut doc, style, 2, horizontal);
        doc.commit(300., 800.);
        slots.map(|slot| {
            let r = doc.node_rect(slot);
            [r.x, r.y, r.w, r.h]
        })
    }
}

fn configs(doc: &MockDoc) -> Vec<ListConfig> {
    let config = |call: &HostCall| match call {
        HostCall::SetListConfig { cfg, .. } => Some(*cfg),
        _ => None,
    };
    doc.host.calls.iter().filter_map(config).collect()
}

#[test]
fn a_list_without_padding_starts_at_its_edge() {
    assert_eq!(rows("", false), [[0., 0., 300., 40.], [0., 40., 300., 40.]]);
}

#[test]
fn padding_at_the_sides_moves_the_rows() {
    assert_eq!(rows("padding-left: 16px; padding-right: 32px", false), [[16., 0., 252., 40.], [16., 40., 252., 40.]]);
}

#[test]
fn padding_at_the_top_moves_the_rows_down() {
    assert_eq!(rows("padding-top: 20px; padding-bottom: 40px", false), [[0., 20., 300., 40.], [0., 60., 300., 40.]]);
}

/// The physical sides stay where they are. The logical ones change sides.
#[test]
fn padding_in_a_right_to_left_list() {
    let expected = [[16., 0., 252., 40.], [16., 40., 252., 40.]];
    assert_eq!(rows("direction: rtl; padding-left: 16px; padding-right: 32px", false), expected);
    assert_eq!(rows("direction: rtl; padding-inline-start: 32px; padding-inline-end: 16px", false), expected);
}

#[test]
fn a_border_moves_the_rows_as_padding_does() {
    assert_eq!(rows("border: 2px solid; padding: 10px", false), [[12., 12., 276., 40.], [12., 52., 276., 40.]]);
}

#[test]
fn padding_in_a_horizontal_list() {
    let style = "padding: 20px 32px 40px 16px";
    assert_eq!(rows(style, true), [[16., 20., 40., 140.], [56., 20., 40., 140.]]);
}

/// The list is smaller than the page and away from its corner.
#[test]
fn padding_counts_from_the_list_and_not_from_the_page() {
    let style = "width: 200px; height: 150px; margin: 60px 0 0 40px; border: 2px solid; padding: 10px 20px 30px 40px";
    assert_eq!(rows(style, false), [[82., 72., 136., 40.], [82., 112., 136., 40.]]);
}

/// The host gets px: percent count from the width of the parent, also after that one changed.
#[test]
fn the_host_gets_padding_and_border_in_px() {
    unsafe {
        let mut doc = mock_doc();
        let (list, _) = list(&mut doc, "border: 2px solid; padding: 5% 10px 1px 10%", 2, false);
        doc.commit(300., 800.);
        let [first] = configs(&doc)[..] else { panic!("one config: {:?}", configs(&doc)) };
        assert_eq!((first.padding, first.border), ([15., 10., 1., 30.], [2.; 4]));

        doc.host.calls.clear();
        doc.commit(400., 800.);
        assert_eq!(configs(&doc), [ListConfig { padding: [20., 10., 1., 40.], ..first }]);

        doc.host.calls.clear();
        doc.set_attr(list, "aria-label", Some("Rows"));
        doc.commit(400., 800.);
        assert!(configs(&doc).is_empty(), "nothing changed for the host");
    }
}

/// A host that applies each call at once limits its offset by both together: the keyboard opens, and the space for the
/// home indicator goes with it.
#[test]
fn the_host_gets_the_padding_before_the_box_of_the_same_commit() {
    unsafe {
        let mut doc = mock_doc();
        let (list, _) = list(&mut doc, "padding-bottom: 34px", 10, false);
        doc.commit(300., 800.);
        doc.host.calls.clear();
        doc.set_attr(list, "style", Some("width: 300px; height: 150px"));
        doc.commit(300., 800.);
        let config = doc.host.calls.iter().position(|call| matches!(call, HostCall::SetListConfig { .. }));
        let frame = doc.host.calls.iter().position(|call| {
            matches!(call, HostCall::SetFrame { frame, .. } if frame.h == 150.)
        });
        assert!(config.expect("SETUP: a config") < frame.expect("SETUP: a frame"));
    }
}

/// Rows scroll under the border and are cut there, so a tap on the border is one on the list, as in Chromium.
#[test]
fn a_tap_on_the_border_hits_the_list_and_not_the_row_under_it() {
    unsafe {
        let mut doc = mock_doc();
        let (list, slots) = list(&mut doc, "border: 20px solid", 10, false);
        doc.commit(300., 800.);
        doc.set_list_content_size(list, 300., 440.);
        for (row, slot) in slots.into_iter().enumerate() {
            doc.set_list_slot_layout(slot, Some(row as u32), 20., 20. + 40. * row as f32);
        }
        doc.set_scroll_offset(list, 0., 25.);
        assert_eq!(doc.hit_test(150., 10.), list, "row 0 is under the border");
        assert_eq!(doc.hit_test(150., 30.), slots[0]);
        assert_eq!(doc.hit_test(150., 40.), slots[1]);
        assert_eq!(doc.hit_test(10., 40.), list);
        assert_eq!(doc.hit_test(290., 40.), list);
    }
}

/// `scrollWidth` and `scrollHeight` have the padding and not the border (CSSOM View §6), before the host has told the
/// size of the content and after it.
#[test]
fn the_scroll_size_has_the_padding_and_not_the_border() {
    unsafe {
        let mut doc = mock_doc();
        let (list, _) = list(&mut doc, "border: 2px solid; padding: 10px 20px 30px 40px", 10, false);
        doc.commit(300., 800.);
        let expected = ((296., 440.), (0., 244.));
        assert_eq!(doc.node_scroll_metrics(list), expected);
        doc.set_list_content_size(list, 300., 444.);
        assert_eq!(doc.node_scroll_metrics(list), expected);
    }
}

/// Row 0 is still under the upper border, but not in view: row 1 keeps its place.
#[test]
fn a_row_under_the_border_is_not_in_view() {
    unsafe {
        let mut doc = mock_doc();
        let (list, slots) = list(&mut doc, "border: 20px solid", 10, false);
        doc.commit(300., 800.);
        doc.set_list_content_size(list, 300., 440.);
        for (row, slot) in slots.into_iter().enumerate() {
            doc.set_list_slot_layout(slot, Some(row as u32), 20., 20. + 40. * row as f32);
        }
        doc.set_scroll_offset(list, 0., 45.);
        doc.set_attr(list, "data-bake-list-rows", Some("1:5:0:1"));
        let keep = list_rows_command(list, 0).expect("SETUP: a command").keep;
        assert_eq!(keep, Keep::Row { old: 1, new: 1 });
    }
}
