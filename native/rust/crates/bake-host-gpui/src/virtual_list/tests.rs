use super::*;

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
fn prepend_shifts_heights_and_scroll_to_index_uses_measured_offsets() {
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
    let prepend_events = vl.apply_prepend(2, 100.0);
    assert!(
        prepend_events.iter().any(|e| matches!(e, SlotEvent::Bind { row_pos: 2, .. })),
        "prepend must emit Bind for shifted visible row 2: {prepend_events:?}"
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
    inv.apply_prepend(1, 150.0);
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

fn rows_config(item_count: usize) -> GpuiListConfig {
    GpuiListConfig {
        item_count,
        item_height: 50.0,
        horizontal: false,
        dynamic_height: true,
        sticky_to_bottom: false,
        align_to_end: false,
        inverted: false,
    }
}

fn bound(vl: &GpuiVirtualListState) -> Vec<usize> {
    vl.slot_to_row.iter().map(|row| row.expect("every slot has a row")).collect()
}

#[test]
fn a_slot_that_followed_its_row_sends_no_event() {
    let mut vl = GpuiVirtualListState::new_with_config(rows_config(10), 6);
    vl.overscan = 0;
    vl.sync_config_with_viewport(rows_config(10), 6, 300.0);
    let before = bound(&vl);

    // One row comes in at index 1. The slot of the last row takes it, the others keep their content.
    let next: Vec<usize> = before
        .iter()
        .map(|&row| match row {
            0 => 0,
            5 => 1,
            _ => row + 1,
        })
        .collect();
    vl.follow_rows(next.clone());
    assert_eq!(vl.sync_config_with_viewport(rows_config(11), 6, 300.0), vec![]);
    assert_eq!(bound(&vl), next);

    // Without the rows, the host would leave each slot at its old number.
    let mut old = GpuiVirtualListState::new_with_config(rows_config(10), 6);
    old.overscan = 0;
    old.sync_config_with_viewport(rows_config(10), 6, 300.0);
    old.sync_config_with_viewport(rows_config(11), 6, 300.0);
    assert_ne!(bound(&old), next);
}

#[test]
fn a_prepend_with_an_append_keeps_every_slot_at_its_row() {
    let mut vl = GpuiVirtualListState::new_with_config(rows_config(6), 6);
    vl.overscan = 0;
    vl.sync_config_with_viewport(rows_config(6), 6, 300.0);
    let next: Vec<usize> = bound(&vl).iter().map(|row| row + 2).collect();

    // The prepend alone gives 8 rows, the commit has 9. The scroll offset follows the two new rows.
    vl.follow_rows(next.clone());
    assert_eq!(vl.apply_prepend(2, 300.0), vec![]);
    assert_eq!(vl.sync_config_with_viewport(rows_config(9), 6, 300.0), vec![]);
    assert_eq!(vl.scroll_offset, 100.0);
    assert_eq!(bound(&vl), next);
}

#[test]
fn a_followed_row_outside_the_window_is_recycled() {
    let mut vl = GpuiVirtualListState::new_with_config(rows_config(20), 6);
    vl.overscan = 0;
    vl.sync_config_with_viewport(rows_config(20), 6, 300.0);
    let slot = vl.row_to_slot[&3];
    let mut next = bound(&vl);
    next[slot] = 15;
    vl.follow_rows(next);
    let events = vl.sync_config_with_viewport(rows_config(20), 6, 300.0);
    assert_eq!(
        events,
        vec![
            SlotEvent::Unbind { slot_index: slot },
            SlotEvent::Bind { slot_index: slot, row_pos: 3 },
        ]
    );
}

#[test]
fn rows_that_do_not_exist_or_repeat_are_bound_again() {
    let mut vl = GpuiVirtualListState::new_with_config(rows_config(6), 6);
    vl.overscan = 0;
    vl.sync_config_with_viewport(rows_config(6), 6, 300.0);
    vl.follow_rows(vec![0, 0, 99, 3, 4, 5]);
    let events = vl.sync_config_with_viewport(rows_config(6), 6, 300.0);
    assert_eq!(events.len(), 2);
    let mut rows = bound(&vl);
    rows.sort_unstable();
    assert_eq!(rows, [0, 1, 2, 3, 4, 5]);
    assert_eq!(vl.sync_config_with_viewport(rows_config(0), 6, 300.0).len(), 6);
}
