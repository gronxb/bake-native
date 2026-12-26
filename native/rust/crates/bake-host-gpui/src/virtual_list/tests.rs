use super::*;
use bake_core::list_place::{RowEdit, row_that_stays};

#[test]
fn dynamic_height_update_above_viewport_preserves_scroll_anchor() {
    let cfg = GpuiListConfig {
        item_count: 20,
        item_height: 50.0,
        horizontal: false,
        dynamic_height: true,
        sticky_to_bottom: false,
        align_to_end: false,
        inverted: false,
    };
    let mut vl = GpuiVirtualListState::new_with_config(cfg, 12);
    vl.scroll_to(300.0, 200.0); // Viewing rows 6..10 (row 6 at content y=300, screen y=0)
    assert_eq!(vl.row_content_offset(6, 200.0) - vl.scroll_offset, 0.0);

    // Row 2 (above viewport) grows from 50 -> 110 (+60): scroll_offset must shift +60
    // so row 6 stays at screen y = 0 with zero jump!
    assert!(vl.update_measured_size(2, 110.0, 200.0));
    assert_eq!(vl.scroll_offset, 360.0);
    assert_eq!(vl.row_content_offset(6, 200.0) - vl.scroll_offset, 0.0);

    // Row 8 (below viewport top) grows from 50 -> 90 (+40): scroll_offset stays at 360.
    assert!(vl.update_measured_size(8, 90.0, 200.0));
    assert_eq!(vl.scroll_offset, 360.0);
    assert_eq!(vl.row_content_offset(6, 200.0) - vl.scroll_offset, 0.0);
}

#[test]
fn sticky_to_bottom_follows_streaming_append_and_pauses_on_scroll_up() {
    let mut cfg = GpuiListConfig {
        item_count: 10,
        item_height: 50.0,
        horizontal: false,
        dynamic_height: true,
        sticky_to_bottom: true,
        align_to_end: true,
        inverted: false,
    };
    let mut vl = GpuiVirtualListState::new_with_config(cfg, 12);
    let _ = vl.sync_config_with_viewport(cfg, 12, 200.0);
    assert_eq!(vl.scroll_offset, 300.0, "starts pinned at bottom (500 - 200)");
    assert!(vl.is_pinned_to_bottom);

    // Streaming append (10 -> 12): auto-follows to new max_scroll (600 - 200 = 400).
    cfg.item_count = 12;
    let _ = vl.sync_config_with_viewport(cfg, 12, 200.0);
    assert_eq!(vl.scroll_offset, 400.0);
    assert!(vl.is_pinned_to_bottom);

    // Last row grows while streaming tokens (50 -> 130, +80): stays pinned at 480.
    assert!(vl.update_measured_size(11, 130.0, 200.0));
    assert_eq!(vl.scroll_offset, 480.0);

    // User scrolls up 100px: unpins auto-follow.
    let (moved, _) = vl.scroll_by_checked(-100.0, 200.0);
    assert!(moved);
    assert_eq!(vl.scroll_offset, 380.0);
    assert!(!vl.is_pinned_to_bottom);

    // Another message appends while user is reading history: scroll stays at 380!
    cfg.item_count = 13;
    let _ = vl.sync_config_with_viewport(cfg, 12, 200.0);
    assert_eq!(vl.scroll_offset, 380.0);
    assert!(!vl.is_pinned_to_bottom);

    // User scrolls back within 24px of bottom -> re-pins!
    let ms = vl.max_scroll(200.0);
    vl.scroll_to(ms - 10.0, 200.0);
    assert!(vl.is_pinned_to_bottom);
    cfg.item_count = 14;
    let _ = vl.sync_config_with_viewport(cfg, 12, 200.0);
    assert_eq!(vl.scroll_offset, vl.max_scroll(200.0));
}

#[test]
fn align_to_end_and_inverted_place_rows_at_bottom_edge() {
    // Short list with alignToEnd: 2 items of 50px in 300px viewport -> y = 200, 250.
    let cfg_align = GpuiListConfig {
        item_count: 2,
        item_height: 50.0,
        horizontal: false,
        dynamic_height: false,
        sticky_to_bottom: false,
        align_to_end: true,
        inverted: false,
    };
    let mut vl = GpuiVirtualListState::new_with_config(cfg_align, 4);
    let _ = vl.sync_config_with_viewport(cfg_align, 4, 300.0);
    assert_eq!(vl.row_content_offset(0, 300.0), 200.0);
    assert_eq!(vl.row_content_offset(1, 300.0), 250.0);

    // Inverted short list: row 0 (newest) at bottom [260, 300], row 1 [200, 260].
    let cfg_inv = GpuiListConfig {
        item_count: 2,
        item_height: 50.0,
        horizontal: false,
        dynamic_height: true,
        sticky_to_bottom: true,
        align_to_end: false,
        inverted: true,
    };
    let mut inv = GpuiVirtualListState::new_with_config(cfg_inv, 4);
    let _ = inv.sync_config_with_viewport(cfg_inv, 4, 300.0);
    inv.update_measured_size(0, 40.0, 300.0);
    inv.update_measured_size(1, 60.0, 300.0);
    assert_eq!(inv.row_content_offset(0, 300.0), 260.0);
    assert_eq!(inv.row_content_offset(1, 300.0), 200.0);
}

#[test]
fn item_count_zero_unbinds_all_slots_and_scroll_boundary_reports_unmoved() {
    let mut cfg = GpuiListConfig::from_node_fields(5, 50., false, 0);
    let mut vl = GpuiVirtualListState::new_with_config(cfg, 4);
    let (moved_top, _) = vl.scroll_by_checked(-50.0, 200.0);
    assert!(!moved_top, "already at top boundary");

    cfg.item_count = 0;
    let events = vl.sync_config_with_viewport(cfg, 4, 200.0);
    assert_eq!(events.len(), 4);
    assert!(vl.slot_to_row.iter().all(|r| r.is_none()));
    assert!(vl.row_to_slot.is_empty());
}

#[test]
fn rows_at_the_front_shift_heights_and_scroll_to_index_uses_measured_offsets() {
    // Normal dynamic list: rows [120, 80, 60, 50] -> scroll_to_index(2) = 200!
    let cfg = GpuiListConfig {
        item_count: 4,
        item_height: 50.0,
        horizontal: false,
        dynamic_height: true,
        sticky_to_bottom: false,
        align_to_end: false,
        inverted: false,
    };
    let mut vl = GpuiVirtualListState::new_with_config(cfg, 4);
    vl.update_measured_size(0, 120.0, 200.0);
    vl.update_measured_size(1, 80.0, 200.0);
    vl.update_measured_size(2, 60.0, 200.0);
    vl.scroll_to_index(2, 100.0);
    assert_eq!(vl.scroll_offset, 200.0);

    // Prepend 2 items at index 0 -> old row 0 (120) moves to index 2, scroll shifts +100,
    // and visible shifted rows emit Bind events so JS updates slot content.
    let front = |added, old| RowsCommand {
        seq: 1,
        edits: vec![RowEdit { at: 0, removed: 0, added }],
        keep: Keep::Row { old, new: old + added },
    };
    let events = vl.apply_rows(&front(2, 2), 6, 100.0);
    assert!(
        events.iter().any(|e| matches!(e, SlotEvent::Bind { row_pos: 2, .. })),
        "the visible row 2 has another index: {events:?}"
    );
    assert_eq!(vl.row_height(0), 50.0);
    assert_eq!(vl.row_height(1), 50.0);
    assert_eq!(vl.row_height(2), 120.0);
    assert_eq!(vl.row_height(3), 80.0);
    assert_eq!(vl.scroll_offset, 300.0);

    // Inverted dynamic list: rows [40, 100, 120, 80], total = 340, vp = 150 -> maxScroll = 190.
    // Row 1 (h=100): prefixSum(2) = 140 -> rowTop(1) = 340 - 140 = 200.
    // scroll_to_index(1) bottom-aligns row 1: 200 + 100 - 150 = 150 (matches Web!).
    let inv_cfg = GpuiListConfig {
        item_count: 4,
        item_height: 50.0,
        horizontal: false,
        dynamic_height: true,
        sticky_to_bottom: false,
        align_to_end: false,
        inverted: true,
    };
    let mut inv = GpuiVirtualListState::new_with_config(inv_cfg, 4);
    let _ = inv.sync_config_with_viewport(inv_cfg, 4, 150.0);
    inv.update_measured_size(0, 40.0, 150.0);
    inv.update_measured_size(1, 100.0, 150.0);
    inv.update_measured_size(2, 120.0, 150.0);
    inv.update_measured_size(3, 80.0, 150.0);
    inv.scroll_to_index(1, 150.0);
    assert_eq!(inv.scroll_offset, 150.0);

    // Prepend 1 newest item at index 0 while unpinned at scroll_offset = 100:
    // top-down rowTop(old + 1) is unchanged -> scroll_offset stays at 100!
    inv.scroll_to(100.0, 150.0);
    inv.apply_rows(&front(1, 1), 5, 150.0);
    assert_eq!(inv.row_height(1), 40.0);
    assert_eq!(inv.row_height(2), 100.0);
    assert_eq!(inv.scroll_offset, 100.0);
}

#[test]
fn recycled_slot_keeps_row_and_content_offset_on_the_scroll_axis() {
    for horizontal in [false, true] {
        let mut list = GpuiVirtualListState::new(100, 10., horizontal, 8);
        let len = list.viewport_len(30., 40.);
        assert_eq!(len, if horizontal { 30. } else { 40. });
        list.scroll_to(105., len);
        let slot = list.row_to_slot[&10];
        let content = if horizontal { (100., 0.) } else { (0., 100.) };
        assert_eq!(list.slot_placement(slot, len), Some((10, content)));
        assert_eq!(list.scroll_xy(), if horizontal { (105., 0.) } else { (0., 105.) });
        assert_eq!(list.slot_placement(8, len), None);
    }
}

#[test]
fn rows_that_get_their_height_after_scroll_to_index_leave_that_row_where_it_is() {
    for (inverted, rows_first) in [(false, false), (false, true), (true, false), (true, true)] {
        let mut cfg = GpuiListConfig {
            item_count: 30,
            item_height: 50.0,
            horizontal: false,
            dynamic_height: true,
            sticky_to_bottom: !inverted,
            align_to_end: false,
            inverted,
        };
        let mut list = GpuiVirtualListState::new_with_config(cfg, 14);
        let _ = list.sync_config_with_viewport(cfg, 14, 200.0);
        // A new message comes at the end. In an `inverted` list the end is row 0, and row 12 becomes row 13.
        let (at, old, target) = if inverted { (0, 12, 13) } else { (30, 15, 12) };
        let keep = if rows_first { Keep::Start } else { Keep::Row { old, new: old + u32::from(inverted) } };
        let message = RowsCommand { seq: 1, edits: vec![RowEdit { at, removed: 0, added: 1 }], keep };
        cfg.item_count = 31;
        if rows_first {
            list.apply_rows(&message, 31, 200.0);
            list.scroll_to_index(target, 200.0);
        } else {
            list.scroll_to_index(12, 200.0);
            list.apply_rows(&message, 31, 200.0);
        }
        let _ = list.sync_config_with_viewport(cfg, 14, 200.0);
        for row in 10..18 {
            list.update_measured_size(row, 70.0, 200.0);
        }
        // An `inverted` list holds the lower edge of the row at its own lower edge.
        let top = list.row_content_offset(target, 200.0) - list.scroll_offset;
        assert_eq!(top, if inverted { 130.0 } else { 0.0 }, "inverted {inverted}, rows first {rows_first}");
    }
}

fn list_of_41(inverted: bool) -> (GpuiListConfig, GpuiVirtualListState) {
    let cfg = GpuiListConfig {
        item_count: 41,
        item_height: 40.0,
        horizontal: false,
        dynamic_height: true,
        sticky_to_bottom: false,
        align_to_end: false,
        inverted,
    };
    let mut list = GpuiVirtualListState::new_with_config(cfg, 12);
    let _ = list.sync_config_with_viewport(cfg, 12, 120.0);
    (cfg, list)
}

/// What the host does after a layout: every row with a slot gets its height, until no slot changes.
fn measure_slots(list: &mut GpuiVirtualListState, height: f32) {
    for _ in 0..10 {
        for row in list.slot_to_row.clone().into_iter().flatten() {
            list.update_measured_size(row, height, 120.0);
        }
        if list.rebind_window(120.0).is_empty() {
            return;
        }
    }
    panic!("SETUP: the slots do not come to rest");
}

#[test]
fn a_scroll_to_a_row_near_the_end_ends_at_that_row_when_the_heights_arrive() {
    let mut wrong = Vec::new();
    for inverted in [false, true] {
        for height in [20.0, 50.0, 100.0] {
            for row in [20, 37, 38, 39, 40] {
                let (_, mut list) = list_of_41(inverted);
                list.scroll_to_index(row, 120.0);
                measure_slots(&mut list, height);
                let got = list.scroll_offset;
                // The same call with every height known is the place where the first one has to end.
                list.scroll_to_index(row, 120.0);
                let want = list.scroll_offset;
                if (got - want).abs() > 0.5 {
                    wrong.push(format!("inverted {inverted}, {height} high, row {row}: {got}, not {want}"));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

#[test]
fn a_scroll_to_a_row_before_the_list_has_a_size_ends_at_that_row() {
    let mut wrong = Vec::new();
    for inverted in [false, true] {
        for row in [20, 39, 40] {
            let (cfg, _) = list_of_41(inverted);
            let mut list = GpuiVirtualListState::new_with_config(cfg, 12);
            let _ = list.sync_config_with_viewport(cfg, 12, 0.0);
            list.scroll_to_index(row, 0.0);
            let _ = list.sync_config_with_viewport(cfg, 12, 120.0);
            measure_slots(&mut list, 50.0);
            let got = list.scroll_offset;
            list.scroll_to_index(row, 120.0);
            if (got - list.scroll_offset).abs() > 0.5 {
                wrong.push(format!("inverted {inverted}, row {row}: {got}, not {}", list.scroll_offset));
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

#[test]
fn a_scroll_to_a_row_goes_along_with_that_row_when_rows_come_or_go() {
    let edit = |at, removed, added| vec![RowEdit { at, removed, added }];
    let cases = [
        ("rows come above it", edit(0, 0, 2), Some(41)),
        ("rows go above it", edit(3, 2, 0), Some(37)),
        ("rows come below it", edit(41, 0, 3), Some(39)),
        ("it goes", edit(39, 1, 0), None),
    ];
    let mut wrong = Vec::new();
    for viewport in [0.0, 120.0] {
        for inverted in [false, true] {
            for (name, edits, row) in &cases {
                let run = |by_row: bool| {
                    let (mut cfg, _) = list_of_41(inverted);
                    let mut list = GpuiVirtualListState::new_with_config(cfg, 12);
                    let _ = list.sync_config_with_viewport(cfg, 12, viewport);
                    list.scroll_to_index(39, viewport);
                    if !by_row {
                        list.scroll_to(list.scroll_offset, viewport);
                    }
                    let keep = row_that_stays(edits, 38, 40, false);
                    cfg.item_count = 41 + edits[0].added as usize - edits[0].removed as usize;
                    let rows = RowsCommand { seq: 1, edits: edits.clone(), keep };
                    list.apply_rows(&rows, cfg.item_count, viewport);
                    let _ = list.sync_config_with_viewport(cfg, 12, viewport);
                    let _ = list.sync_config_with_viewport(cfg, 12, 120.0);
                    measure_slots(&mut list, 50.0);
                    list
                };
                let mut list = run(true);
                let got = list.scroll_offset;
                // The place where the same scroll ends with every height known, or where the list is without a scroll.
                let want = match row {
                    Some(row) => {
                        list.scroll_to_index(*row, 120.0);
                        list.scroll_offset
                    }
                    None => run(false).scroll_offset,
                };
                if (got - want).abs() > 0.5 {
                    wrong.push(format!("viewport {viewport}, inverted {inverted}, {name}: {got}, not {want}"));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

#[test]
fn a_scroll_to_a_row_does_not_pull_back_what_comes_after_it() {
    for inverted in [false, true] {
        let end = if inverted { 0.0 } else { 1520.0 };
        let back = if inverted { 10.0 } else { -10.0 };
        // The reader scrolls, or the number of rows changes without a word which ones, before the heights arrive: as
        // after a scroll to the same offset.
        for count_changes in [false, true] {
            let run = |by_row: bool| {
                let (mut cfg, mut list) = list_of_41(inverted);
                if by_row {
                    list.scroll_to_index(40, 120.0);
                } else {
                    list.scroll_to(end, 120.0);
                }
                assert_eq!(list.scroll_offset, end, "SETUP: the end limits the scroll");
                if count_changes {
                    cfg.item_count = 42;
                    let _ = list.sync_config_with_viewport(cfg, 12, 120.0);
                } else {
                    list.scroll_by(back, 120.0);
                }
                measure_slots(&mut list, 50.0);
                list.scroll_offset
            };
            assert_eq!(run(true), run(false), "inverted {inverted}, the number changes {count_changes}");
        }
        // The rows in view have their heights. One that grows now moves the list as it does without the scroll.
        let run = |by_row: bool| {
            let (_, mut list) = list_of_41(inverted);
            list.scroll_to_index(40, 120.0);
            measure_slots(&mut list, 50.0);
            if !by_row {
                list.scroll_to(list.scroll_offset, 120.0);
            }
            list.update_measured_size(if inverted { 40 } else { 39 }, 90.0, 120.0);
            list.scroll_offset
        };
        assert_eq!(run(true), run(false), "inverted {inverted}, a row grows later");
    }
}

/// `docs/design/list-place/hold.json`: which change of the rows ends the hold after a scroll of the app.
#[test]
fn the_hold_ends_when_rows_come_or_go_between_the_upper_row_and_the_kept_one() {
    let table: serde_json::Value =
        serde_json::from_str(include_str!("../../../../../../docs/design/list-place/hold.json")).unwrap();
    let number = |name: &str| table[name].as_f64().unwrap() as f32;
    let (viewport, estimate, height) = (number("viewport"), number("estimate"), number("height"));
    let count = number("rows") as usize;
    let mut wrong = Vec::new();
    for case in table["cases"].as_array().unwrap() {
        let numbers = |name: &str| -> Vec<u32> {
            case[name].as_array().unwrap().iter().map(|n| n.as_u64().unwrap() as u32).collect()
        };
        let mut cfg = GpuiListConfig {
            item_count: count,
            item_height: estimate,
            horizontal: false,
            dynamic_height: true,
            sticky_to_bottom: true,
            align_to_end: false,
            inverted: false,
        };
        let mut list = GpuiVirtualListState::new_with_config(cfg, 14);
        let _ = list.sync_config_with_viewport(cfg, 14, viewport);
        list.scroll_to_index(number("upper") as usize, viewport);
        let edits: Vec<_> =
            numbers("edits").chunks(3).map(|e| RowEdit { at: e[0], removed: e[1], added: e[2] }).collect();
        let (removed, added) = edits.iter().fold((0, 0), |(r, a), e| (r + e.removed, a + e.added));
        cfg.item_count = count + added as usize - removed as usize;
        let keep = Keep::Row { old: numbers("keep")[0], new: numbers("keep")[1] };
        list.apply_rows(&RowsCommand { seq: 1, edits, keep }, cfg.item_count, viewport);
        let _ = list.sync_config_with_viewport(cfg, 14, viewport);
        let top = |list: &GpuiVirtualListState, row: usize| list.row_content_offset(row, viewport) - list.scroll_offset;
        let visible = |&row: &usize| top(&list, row) + estimate > 0.0 && top(&list, row) < viewport;
        for row in (0..cfg.item_count).filter(visible).collect::<Vec<_>>() {
            list.update_measured_size(row, height, viewport);
        }
        let want = if case["holds"] == true { 0.0 } else { viewport - height };
        let got = top(&list, numbers("stays")[1] as usize);
        if got != want {
            wrong.push(format!("{}: {got}, not {want}", case["name"]));
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// `docs/design/list-place/cases.json`: what Chromium does. The core chose the row in `keep`.
#[test]
fn the_list_is_where_chromium_has_it_after_rows_came_or_went() {
    let table: serde_json::Value =
        serde_json::from_str(include_str!("../../../../../../docs/design/list-place/cases.json")).unwrap();
    let numbers = |value: &serde_json::Value| -> Vec<f32> {
        value.as_array().unwrap().iter().map(|n| n.as_f64().unwrap() as f32).collect()
    };
    let viewport = table["viewport"].as_f64().unwrap() as f32;
    for case in table["cases"].as_array().unwrap() {
        let (old_rows, mut added) = (numbers(&case["rows"]), numbers(&case["added"]).into_iter());
        let edits: Vec<_> = numbers(&case["edits"])
            .chunks(3)
            .map(|e| RowEdit { at: e[0] as u32, removed: e[1] as u32, added: e[2] as u32 })
            .collect();
        let mut rows: Vec<f32> = (0..old_rows.len())
            .map(|i| case["changed"][i.to_string()].as_f64().map_or(old_rows[i], |h| h as f32))
            .collect();
        let mut shift = 0i64;
        for edit in &edits {
            let from = (i64::from(edit.at) + shift) as usize;
            rows.splice(from..from + edit.removed as usize, added.by_ref().take(edit.added as usize));
            shift += i64::from(edit.added) - i64::from(edit.removed);
        }
        let keep = match (case["keep"][0].as_i64().unwrap(), case["keep"][1].as_i64().unwrap()) {
            (-2, _) => Keep::Start,
            (-1, _) => Keep::Offset,
            (old, new) => Keep::Row { old: old as u32, new: new as u32 },
        };
        let mut cfg = GpuiListConfig {
            item_count: old_rows.len(),
            item_height: 50.0,
            horizontal: false,
            dynamic_height: true,
            sticky_to_bottom: case["start"] == "end",
            align_to_end: false,
            inverted: case["start"] == "inverted",
        };
        let mut list = GpuiVirtualListState::new_with_config(cfg, 14);
        let _ = list.sync_config_with_viewport(cfg, 14, viewport);
        for (row, height) in old_rows.iter().enumerate() {
            list.update_measured_size(row, *height, viewport);
        }
        list.scroll_by(case["offset"].as_f64().unwrap() as f32 - list.scroll_offset, viewport);
        cfg.item_count = rows.len();
        if !edits.is_empty() {
            list.apply_rows(&RowsCommand { seq: 1, edits, keep }, rows.len(), viewport);
        }
        let _ = list.sync_config_with_viewport(cfg, 14, viewport);
        for (row, height) in rows.iter().enumerate() {
            list.update_measured_size(row, *height, viewport);
        }
        assert_eq!(list.scroll_offset, case["expected"].as_f64().unwrap() as f32, "{} {}", case["start"], case["name"]);
    }
}
