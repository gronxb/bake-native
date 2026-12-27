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
    let shown = masonry.items_in_band((scroll_offset - pad).max(0.0), scroll_offset + viewport_len + pad);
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
