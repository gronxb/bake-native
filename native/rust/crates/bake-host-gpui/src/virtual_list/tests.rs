use super::*;
use bake_core::style_keys::BAKE_LIST_FLAG_DYNAMIC_HEIGHT;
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
        ..Default::default()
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
        ..Default::default()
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
        ..Default::default()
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
        ..Default::default()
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
        ..Default::default()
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
    let events = vl.apply_rows(&front(2, 2), GpuiListConfig { item_count: 6, ..cfg }, 100.0);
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
        ..Default::default()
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
    inv.apply_rows(&front(1, 1), GpuiListConfig { item_count: 5, ..inv_cfg }, 150.0);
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
            ..Default::default()
        };
        let mut list = GpuiVirtualListState::new_with_config(cfg, 14);
        let _ = list.sync_config_with_viewport(cfg, 14, 200.0);
        // A new message comes at the end. In an `inverted` list the end is row 0, and row 12 becomes row 13.
        let (at, old, target) = if inverted { (0, 12, 13) } else { (30, 15, 12) };
        let keep = if rows_first { Keep::Start } else { Keep::Row { old, new: old + u32::from(inverted) } };
        let message = RowsCommand { seq: 1, edits: vec![RowEdit { at, removed: 0, added: 1 }], keep };
        cfg.item_count = 31;
        if rows_first {
            list.apply_rows(&message, cfg, 200.0);
            list.scroll_to_index(target, 200.0);
        } else {
            list.scroll_to_index(12, 200.0);
            list.apply_rows(&message, cfg, 200.0);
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
        ..Default::default()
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

/// Row 20 is 0 high, and its item changes while the reader is far away.
#[test]
fn a_scroll_to_an_empty_row_with_a_new_item_waits_for_its_height() {
    for inverted in [false, true] {
        let (_, mut list) = list_of_41(inverted);
        (0..41).for_each(|row| _ = list.update_measured_size(row, if row == 20 { 0.0 } else { 40.0 }, 120.0));
        list.scroll_to_index(if inverted { 0 } else { 40 }, 120.0);
        list.items_changed(20..21);
        list.scroll_to_index(20, 120.0);
        assert!(list.row_to_slot.contains_key(&20), "SETUP: the row has a slot");
        list.update_measured_size(20, 40.0, 120.0);
        let top = list.row_content_offset(20, 120.0) - list.scroll_offset;
        assert_eq!(top, if inverted { 80.0 } else { 0.0 }, "inverted {inverted}");
        assert_eq!(list.goal, Goal::None, "it is over");
    }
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
fn a_scroll_to_the_end_before_the_list_has_a_size_ends_at_the_end() {
    let (cfg, _) = list_of_41(false);
    let mut list = GpuiVirtualListState::new_with_config(cfg, 12);
    list.scroll_to_end(0.0);
    let _ = list.sync_config_with_viewport(cfg, 12, 120.0);
    measure_slots(&mut list, 50.0);
    assert_eq!(list.scroll_offset, list.max_scroll(120.0));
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
                    let keep = row_that_stays(edits, 38..=40, false);
                    cfg.item_count = 41 + edits[0].added as usize - edits[0].removed as usize;
                    let rows = RowsCommand { seq: 1, edits: edits.clone(), keep };
                    list.apply_rows(&rows, cfg, viewport);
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

/// `docs/design/list-place/goals.json`: what a scroll of the app goes to when rows change before their heights are known.
#[test]
fn a_scroll_of_the_app_ends_where_the_table_says() {
    let table: serde_json::Value =
        serde_json::from_str(include_str!("../../../../../../docs/design/list-place/goals.json")).unwrap();
    assert_eq!(
        ["viewport", "estimate", "rows"].map(|name| table[name].as_u64().unwrap()),
        [120, 40, 41],
        "SETUP: the numbers of `list_of_41`"
    );
    let height = table["height"].as_f64().unwrap() as f32;
    let mut wrong = Vec::new();
    for case in table["cases"].as_array().unwrap() {
        let numbers = |name: &str| -> Vec<u32> {
            case[name].as_array().unwrap().iter().map(|n| n.as_u64().unwrap() as u32).collect()
        };
        let (mut cfg, mut list) = list_of_41(case["inverted"] == true);
        match case["goal"].as_i64().unwrap() {
            -1 => list.scroll_to_end(120.0),
            row => list.scroll_to_index(row as usize, 120.0),
        };
        cfg.item_count = case["count"].as_u64().unwrap() as usize;
        let edits: Vec<_> =
            numbers("edits").chunks(3).map(|e| RowEdit { at: e[0], removed: e[1], added: e[2] }).collect();
        if !edits.is_empty() {
            let keep = Keep::Row { old: numbers("keep")[0], new: numbers("keep")[1] };
            list.apply_rows(&RowsCommand { seq: 1, edits, keep }, cfg, 120.0);
        }
        let _ = list.sync_config_with_viewport(cfg, 12, 120.0);
        measure_slots(&mut list, height);
        let row = case["row"].as_u64().unwrap() as usize;
        let got = list.row_content_offset(row, 120.0) - list.scroll_offset;
        let want = case["top"].as_f64().unwrap() as f32;
        if (got - want).abs() > 0.5 {
            wrong.push(format!("{}: row {row} is at {got}, not {want}", case["name"]));
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

#[test]
fn a_scroll_to_a_row_does_not_pull_back_what_comes_after_it() {
    for inverted in [false, true] {
        let end = if inverted { 0.0 } else { 1520.0 };
        let back = if inverted { 10.0 } else { -10.0 };
        // The reader scrolls before the heights arrive: as after a scroll to the same offset.
        let run = |by_row: bool| {
            let (_, mut list) = list_of_41(inverted);
            if by_row {
                list.scroll_to_index(40, 120.0);
            } else {
                list.scroll_to(end, 120.0);
            }
            assert_eq!(list.scroll_offset, end, "SETUP: the end limits the scroll");
            list.scroll_by(back, 120.0);
            measure_slots(&mut list, 50.0);
            list.scroll_offset
        };
        assert_eq!(run(true), run(false), "inverted {inverted}, the reader scrolls");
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
        ..Default::default()
        };
        let mut list = GpuiVirtualListState::new_with_config(cfg, 14);
        let _ = list.sync_config_with_viewport(cfg, 14, viewport);
        list.scroll_to_index(number("upper") as usize, viewport);
        let (start, end) = list.window(viewport, 0);
        (start..end).for_each(|row| _ = list.update_measured_size(row, estimate, viewport));
        assert_eq!(list.goal, Goal::None, "SETUP: the list is there");
        let edits: Vec<_> =
            numbers("edits").chunks(3).map(|e| RowEdit { at: e[0], removed: e[1], added: e[2] }).collect();
        let (removed, added) = edits.iter().fold((0, 0), |(r, a), e| (r + e.removed, a + e.added));
        cfg.item_count = count + added as usize - removed as usize;
        let keep = Keep::Row { old: numbers("keep")[0], new: numbers("keep")[1] };
        list.apply_rows(&RowsCommand { seq: 1, edits, keep }, cfg, viewport);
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
    let wrong = not_as_chromium(include_str!("../../../../../../docs/design/list-place/cases.json"));
    assert!(wrong.is_empty(), "{wrong:#?}");
}

const ZERO: &str = include_str!("../../../../../../docs/design/list-place/zero.json");

/// `docs/design/list-place/zero.json`: the same for rows that are 0 high, or become so.
#[test]
fn the_list_is_where_chromium_has_it_with_empty_rows() {
    let wrong = not_as_chromium(ZERO);
    assert!(wrong.is_empty(), "{wrong:#?}");
}

#[test]
fn a_scroll_to_an_empty_row_ends_where_chromium_has_it() {
    let table: serde_json::Value = serde_json::from_str(ZERO).unwrap();
    let viewport = table["viewport"].as_f64().unwrap() as f32;
    let mut wrong = Vec::new();
    for case in table["scrolls"].as_array().unwrap() {
        let rows = case["rows"].as_array().unwrap();
        let mut cfg = GpuiListConfig::from_node_fields(rows.len(), 50.0, false, BAKE_LIST_FLAG_DYNAMIC_HEIGHT);
        cfg.inverted = case["start"] == "inverted";
        let mut list = GpuiVirtualListState::new_with_config(cfg, 14);
        let _ = list.sync_config_with_viewport(cfg, 14, viewport);
        for (row, height) in rows.iter().enumerate() {
            list.update_measured_size(row, height.as_f64().unwrap() as f32, viewport);
        }
        list.scroll_to_index(case["index"].as_u64().unwrap() as usize, viewport);
        // Chromium rounds the edge of a row without a height to the next pixel.
        let want = case["expected"].as_f64().unwrap() as f32;
        if (list.scroll_offset - want).abs() > 1.0 {
            wrong.push(format!("{} {}: {}, not {want}", case["start"], case["name"], list.scroll_offset));
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// What the host does at each commit, with rows whose heights are state of the app: it reads the slots, binds
/// them again, and JavaScript renders each bound row at once. Ends when no slot gets another row.
fn settle(list: &mut GpuiVirtualListState, viewport: f32, height: &dyn Fn(usize) -> f32) {
    for _ in 0..5_000 {
        let mut resized = false;
        for row in list.slot_to_row.clone().into_iter().flatten() {
            resized |= list.update_measured_size(row, height(row), viewport);
        }
        if list.rebind_window(viewport).is_empty() && !resized {
            return;
        }
    }
    panic!("the list still binds rows");
}

/// The rows on the screen, from the top down, with their place in the viewport.
fn on_screen(list: &GpuiVirtualListState, viewport: f32) -> Vec<(usize, f32)> {
    let mut rows: Vec<_> = list
        .slot_to_row
        .iter()
        .flatten()
        .map(|&row| (row, list.row_content_offset(row, viewport) - list.scroll_offset))
        .filter(|&(row, top)| list.row_height(row) > 0.0 && top + list.row_height(row) > 0.0 && top < viewport)
        .collect();
    rows.sort_by(|a, b| a.1.total_cmp(&b.1));
    rows
}

fn list_of(count: usize, pool: usize) -> GpuiVirtualListState {
    let cfg = GpuiListConfig::from_node_fields(count, 177.0, false, BAKE_LIST_FLAG_DYNAMIC_HEIGHT);
    let mut list = GpuiVirtualListState::new_with_config(cfg, pool);
    let _ = list.sync_config_with_viewport(cfg, pool, 600.0);
    list
}

#[test]
fn empty_rows_in_front_take_no_place_and_the_screen_fills() {
    for empty in [400, 3000] {
        let mut list = list_of(empty + 5, 24);
        settle(&mut list, 600.0, &|row| if row < empty { 0.0 } else { 300.0 });
        assert_eq!(on_screen(&list, 600.0), [(empty, 0.0), (empty + 1, 300.0)], "{empty} empty rows");
        assert_eq!(list.total_content_len(), 1500.0);
    }
}

#[test]
fn closed_rows_that_open_by_state_of_the_app_keep_the_place_of_the_reader() {
    let height = |open: bool| move |row: usize| if (3..403).contains(&row) { if open { 40.0 } else { 0.0 } } else { 100.0 };
    let mut list = list_of(433, 24);
    settle(&mut list, 600.0, &height(false));
    // Row 404 is the second one behind the closed rows.
    list.scroll_by(350.0, 600.0);
    settle(&mut list, 600.0, &height(false));
    let place = |list: &GpuiVirtualListState| on_screen(list, 600.0).into_iter().find(|&(row, _)| row == 404);
    assert_eq!(place(&list), Some((404, 50.0)));
    assert!(list.asks_for_items, "empty rows without a slot");
    settle(&mut list, 600.0, &height(true));
    assert_eq!(place(&list), Some((404, 50.0)));
    // Up to the start, every row is there.
    let mut seen = std::collections::BTreeSet::new();
    while list.scroll_offset > 0.0 {
        list.scroll_by(-300.0, 600.0);
        settle(&mut list, 600.0, &height(true));
        seen.extend(on_screen(&list, 600.0).into_iter().map(|(row, _)| row));
    }
    assert!((0..404).all(|row| seen.contains(&row)), "{} rows", seen.len());
    assert!(!list.asks_for_items, "no empty row any more");
}

/// Sections of a header and 100 rows. Which one is open is state of the app. There is a slot for each header on
/// the screen and for one row of each section.
#[test]
fn a_closed_section_opens_whatever_the_number_of_sections() {
    for (count, pool, header, opened) in [(5, 24, 60.0, 1), (5, 24, 60.0, 4), (30, 64, 20.0, 0), (30, 64, 20.0, 29)] {
        let height = |open: Option<usize>| {
            move |row: usize| match row % 101 {
                0 => header,
                _ if open == Some(row / 101) => 40.0,
                _ => 0.0,
            }
        };
        let mut list = list_of(count * 101, pool);
        settle(&mut list, 600.0, &height(None));
        let closed = list.total_content_len();
        assert_eq!(closed, count as f32 * header, "{count} sections");
        settle(&mut list, 600.0, &height(Some(opened)));
        assert!(list.total_content_len() > closed, "{count} sections: {opened} stays closed");
        settle(&mut list, 600.0, &height(None));
        assert_eq!(list.total_content_len(), closed, "{count} sections: {opened} closes");
    }
}

#[test]
fn a_scroll_to_a_row_is_over_when_a_row_in_view_is_measured_and_empty() {
    let (_, mut list) = list_of_41(false);
    list.scroll_to_index(40, 120.0);
    assert_ne!(list.goal, Goal::None, "SETUP: no row there has its height");
    settle(&mut list, 120.0, &|row| if row == 39 { 0.0 } else { 50.0 });
    assert_eq!(list.row_height(39), 0.0, "SETUP");
    assert_eq!(list.goal, Goal::None);
    assert_eq!(list.scroll_offset, list.max_scroll(120.0));
}

/// 15 headers and 15 closed sections on the screen, and 24 slots. The list asks for the other 6.
#[test]
fn a_header_on_the_screen_has_a_slot_before_any_closed_section() {
    let height = |row: usize| if row % 101 == 0 { 40.0 } else { 0.0 };
    let mut list = list_of(15 * 101, 24);
    settle(&mut list, 600.0, &height);
    let headers: Vec<_> = (0..15).map(|section| (section * 101, section as f32 * 40.0)).collect();
    assert_eq!(on_screen(&list, 600.0), headers);
    let asked = |list: &mut GpuiVirtualListState| -> Vec<(usize, usize)> {
        let bind = |event| match event {
            SlotEvent::Bind { slot_index, row_pos } => (slot_index, row_pos),
            SlotEvent::Unbind { slot_index } => panic!("slot {slot_index} loses its row"),
        };
        list.ask_for_slots(600.0).into_iter().map(bind).collect()
    };
    let named = asked(&mut list);
    assert!(named.iter().map(|&(slot, _)| slot).eq((24..30).rev()), "the last slot first: {named:?}");
    assert!(asked(&mut list).is_empty(), "once");
    assert!(named.iter().all(|&(_, row)| row % 101 == 1), "a row of a closed section: {named:?}");
    let _ = list.sync_config_with_viewport(GpuiListConfig::from_node_fields(15 * 101, 177.0, false, BAKE_LIST_FLAG_DYNAMIC_HEIGHT), 38, 600.0);
    assert!(named.iter().all(|&(slot, row)| list.slot_to_row[slot] == Some(row)), "each new slot shows its row");
    assert!(asked(&mut list).is_empty(), "enough");
    let mut enough = list_of(15 * 101, 30);
    settle(&mut enough, 600.0, &height);
    assert!(asked(&mut enough).is_empty());
}

/// A screen of 20 headers, with more sections above and below it.
#[test]
fn a_list_with_a_slot_for_each_closed_section_near_the_screen_asks_for_none() {
    for (pool, enough) in [(40, false), (120, true)] {
        let height = |open: Option<usize>| {
            move |row: usize| match row % 101 {
                0 => 30.0,
                _ if open == Some(row / 101) => 40.0,
                _ => 0.0,
            }
        };
        let mut list = list_of(60 * 101, pool);
        settle(&mut list, 600.0, &height(None));
        let mut asked = !list.ask_for_slots(600.0).is_empty();
        list.scroll_to(600.0, 600.0);
        settle(&mut list, 600.0, &height(None));
        asked |= !list.ask_for_slots(600.0).is_empty();
        assert_eq!(asked, !enough, "{pool} slots");
        if enough {
            // Section 39 is the last one on the screen.
            settle(&mut list, 600.0, &height(Some(39)));
            assert!(list.row_to_slot.contains_key(&(39 * 101 + 1)));
            assert_eq!(list.row_height(39 * 101 + 1), 40.0);
        }
    }
}

/// What JavaScript heard is state of the view: when the host makes the view again, the new one asks again.
#[test]
fn a_new_view_of_a_list_asks_for_the_items_again() {
    for view in 0..2 {
        let mut list = list_of(405, 24);
        settle(&mut list, 200.0, &|row| if row < 400 { 0.0 } else { 100.0 });
        assert_eq!(list.news_of_empty_rows().collect::<Vec<_>>(), [0], "view {view}");
        assert_eq!(list.news_of_empty_rows().count(), 0, "once");
    }
}

/// The cases of a table that end at another offset than in Chromium.
fn not_as_chromium(table: &str) -> Vec<String> {
    let table: serde_json::Value = serde_json::from_str(table).unwrap();
    let mut wrong = Vec::new();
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
        ..Default::default()
        };
        let mut list = GpuiVirtualListState::new_with_config(cfg, 14);
        let _ = list.sync_config_with_viewport(cfg, 14, viewport);
        for (row, height) in old_rows.iter().enumerate() {
            list.update_measured_size(row, *height, viewport);
        }
        list.scroll_by(case["offset"].as_f64().unwrap() as f32 - list.scroll_offset, viewport);
        cfg.item_count = rows.len();
        if !edits.is_empty() {
            list.apply_rows(&RowsCommand { seq: 1, edits, keep }, cfg, viewport);
        }
        let _ = list.sync_config_with_viewport(cfg, 14, viewport);
        for (row, height) in rows.iter().enumerate() {
            list.update_measured_size(row, *height, viewport);
        }
        let want = case["expected"].as_f64().unwrap() as f32;
        if list.scroll_offset != want {
            wrong.push(format!("{} {}: {}, not {want}", case["start"], case["name"], list.scroll_offset));
        }
    }
    wrong
}

/// The desktop list has no animation: also an animated scroll goes to its goal in one step.
#[test]
fn a_scroll_over_all_rows_binds_only_the_rows_it_arrives_at() {
    let cfg = GpuiListConfig {
        item_count: 1040,
        item_height: 50.0,
        horizontal: false,
        dynamic_height: true,
        sticky_to_bottom: false,
        align_to_end: false,
        inverted: false,
        ..Default::default()
    };
    let mut vl = GpuiVirtualListState::new_with_config(cfg, 12);
    let _ = vl.sync_config_with_viewport(cfg, 12, 200.0);
    let rows = |events: Vec<SlotEvent>| -> Vec<usize> {
        let bound = events.iter().filter_map(|event| match event {
            SlotEvent::Bind { row_pos, .. } => Some(*row_pos),
            SlotEvent::Unbind { .. } => None,
        });
        bound.collect()
    };
    let end = rows(vl.scroll_to(1040.0 * 50.0, 200.0));
    assert!(end.contains(&1039), "{end:?}");
    assert!(end.len() <= 17, "{} rows bound", end.len());
    let middle = rows(vl.scroll_to_index(520, 200.0));
    assert!(middle.contains(&520), "{middle:?}");
    assert!(middle.len() <= 17, "{} rows bound", middle.len());
}

#[test]
fn masonry_requests_slots_for_every_column_in_view() {
    let cfg = GpuiListConfig {
        item_count: 100,
        item_height: 50.0,
        masonry: true,
        num_columns: 3,
        ..Default::default()
    };
    let mut list = GpuiVirtualListState::new_with_config(cfg, 2);
    list.rebind_window(100.0);
    let requests = list.ask_for_slots(100.0);
    for row in 0..6 {
        assert!(list.row_to_slot.contains_key(&row) || requests.iter().any(|event| {
            matches!(event, SlotEvent::Bind { row_pos, .. } if *row_pos == row)
        }), "missing row {row}");
    }
}
