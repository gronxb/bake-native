//! Thin GPUI slot-rebinding adapter over `bake_core::list_masonry::MasonryLayout`.
//! All masonry placement, column locking, gap math, and scroll anchoring live once in `bake-core`.

use std::collections::{HashMap, HashSet};

pub use bake_core::list_masonry::MasonryLayout;

use super::SlotEvent;

/// Rebinds a fixed slot pool against the masonry visibility band `[scroll_y - pad, scroll_y + viewport + pad]`.
pub(super) fn rebind_masonry_slots(
    masonry: &MasonryLayout,
    slot_to_row: &mut [Option<usize>],
    row_to_slot: &mut HashMap<usize, usize>,
    scroll_offset: f32,
    viewport_len: f32,
    overscan: usize,
    item_height: f32,
) -> Vec<SlotEvent> {
    let mut events = Vec::new();
    let pad = (overscan as f32 * item_height).max(viewport_len.max(0.0) * 0.5);
    let mut shown = masonry.items_in_band((scroll_offset - pad).max(0.0), scroll_offset + viewport_len + pad);
    // A slot kept for overscan must never displace a card in the viewport.
    if shown.len() > slot_to_row.len() {
        shown.retain(|&row| {
            let top = masonry.item_top(row);
            top < scroll_offset + viewport_len && top + masonry.item_height(row) > scroll_offset
        });
    }
    let shown_set: HashSet<usize> = shown.iter().copied().collect();
    let mut free_slots = Vec::new();
    for (slot_idx, row_opt) in slot_to_row.iter_mut().enumerate() {
        match *row_opt {
            None => free_slots.push(slot_idx),
            Some(r) if !shown_set.contains(&r) => {
                row_to_slot.remove(&r);
                *row_opt = None;
                free_slots.push(slot_idx);
                events.push(SlotEvent::Unbind { slot_index: slot_idx });
            }
            _ => {}
        }
    }
    for row in shown {
        if row_to_slot.contains_key(&row) {
            continue;
        }
        let Some(slot_idx) = free_slots.pop() else {
            break;
        };
        slot_to_row[slot_idx] = Some(row);
        row_to_slot.insert(row, slot_idx);
        events.push(SlotEvent::Bind { slot_index: slot_idx, row_pos: row });
    }
    events
}

#[cfg(test)]
mod tests {
    use super::super::{GpuiListConfig, GpuiVirtualListState, SlotEvent};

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

    #[test]
    fn masonry_prefers_visible_cards_when_the_pool_cannot_cover_overscan() {
        let cfg = GpuiListConfig {
            item_count: 100,
            item_height: 50.0,
            masonry: true,
            num_columns: 3,
            ..Default::default()
        };
        let mut list = GpuiVirtualListState::new_with_config(cfg, 6);
        for (offset, first) in [(500.0, 30), (550.0, 33), (0.0, 0)] {
            list.scroll_to(offset, 100.0);
            for row in first..first + 6 {
                let slot = list.row_to_slot[&row];
                assert_eq!(list.slot_to_row[slot], Some(row));
            }
            assert!(list.ask_for_slots(100.0).is_empty());
        }
    }
}
