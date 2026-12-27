//! Each row in view has a slot. A list that has too few asks JavaScript for more: it binds the slots that are not there
//! yet to the rows that lack one.
//!
//! It asks when the rows that have a slot have their heights: before that nobody knows how many rows the view shows.
//! So rows that turn out 0 high ask for nothing. The bound is the rows with a height, one row of each closed run, and the
//! overscan.

use bake_core::style_keys::LIST_ASKS_FOR_ITEMS;

use super::{GpuiVirtualListState, SlotEvent};

/// The next number has its own meaning.
const MOST_SLOTS: usize = LIST_ASKS_FOR_ITEMS as usize - 1;

/// What the list asked for.
#[derive(Debug, Clone, Default)]
pub(super) struct SlotAsk {
    /// The number of slots.
    slots: usize,
    /// The new slots, and the row that JavaScript draws in each of them first.
    rows: Vec<(usize, usize)>,
}

impl GpuiVirtualListState {
    /// The binds that ask JavaScript for the slots that rows in view lack, the last slot first: it says how many there
    /// have to be. One need is asked for once, however long the render takes.
    pub(crate) fn ask_for_slots(&mut self, viewport_len: f32) -> Vec<SlotEvent> {
        let slots = self.slot_to_row.len();
        if slots == 0 || self.item_count == 0 || viewport_len <= 0.0 {
            return Vec::new();
        }
        let in_view = self.rows_without_slot(viewport_len, 0).count() + self.runs_without_slot.len();
        if slots + in_view <= slots.max(self.slot_ask.slots) || !self.bound_rows_are_measured() {
            return Vec::new();
        }
        let rows = self.rows_without_slot(viewport_len, self.overscan);
        let runs = self.runs_without_slot.iter().map(|&row| row as usize);
        let rows: Vec<_> = (slots..MOST_SLOTS).zip(rows.chain(runs)).collect();
        self.slot_ask = SlotAsk { slots: slots + rows.len(), rows };
        let ask = |&(slot_index, row_pos): &(usize, usize)| SlotEvent::Bind { slot_index, row_pos };
        self.slot_ask.rows.iter().rev().map(ask).collect()
    }

    /// JavaScript made `pool_size` slots. Each new one shows the row that it was asked for.
    pub(super) fn add_slots(&mut self, pool_size: usize) -> Vec<SlotEvent> {
        self.slot_to_row.resize(pool_size, None);
        let mut events = Vec::new();
        for (slot_index, row_pos) in std::mem::take(&mut self.slot_ask.rows) {
            if slot_index < pool_size && row_pos < self.item_count && !self.row_to_slot.contains_key(&row_pos) {
                self.slot_to_row[slot_index] = Some(row_pos);
                self.row_to_slot.insert(row_pos, slot_index);
                events.push(SlotEvent::Bind { slot_index, row_pos });
            }
        }
        events
    }

    /// The rows that get a slot. Without enough for all of them the overscan goes without.
    pub(super) fn rows_for_slots(&self, viewport_len: f32) -> (usize, usize) {
        let (start, end) = self.visible_range(viewport_len);
        let with_height = (start..end).filter(|&row| self.row_height(row) > 0.0).count();
        if with_height > self.slot_to_row.len() { self.window(viewport_len, 0) } else { (start, end) }
    }

    fn rows_without_slot(&self, viewport_len: f32, overscan: usize) -> impl Iterator<Item = usize> {
        let (start, end) = self.window(viewport_len, overscan);
        (start..end).filter(move |row| self.row_height(*row) > 0.0 && !self.row_to_slot.contains_key(row))
    }

    fn bound_rows_are_measured(&self) -> bool {
        !self.dynamic_height || self.slot_to_row.iter().flatten().all(|&row| self.heights.is_measured(row))
    }
}
