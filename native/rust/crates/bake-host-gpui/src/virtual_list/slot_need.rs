//! The rows of a desktop list that lack a slot. `bake_core::list_slot_need` says which slots the list asks for.

use bake_core::list_slot_need::LaidOutRow;

use super::{GpuiVirtualListState, SlotEvent};

impl GpuiVirtualListState {
    /// The binds that ask JavaScript for the slots that rows in view lack.
    pub(crate) fn ask_for_slots(&mut self, viewport_len: f32) -> Vec<SlotEvent> {
        let slots = self.slot_to_row.len();
        if slots == 0 || self.item_count == 0 || viewport_len <= 0.0 {
            return Vec::new();
        }
        let mut need = std::mem::take(&mut self.slot_need);
        let asks = if let Some(layout) = &self.masonry {
            let top = self.scroll_offset;
            let bottom = top + viewport_len;
            let rows = super::masonry::rows_in_band(layout, top, bottom).into_iter().map(|row| LaidOutRow {
                row: row as u32,
                has_slot: self.row_to_slot.contains_key(&row),
                ..LaidOutRow::default()
            });
            need.ask(rows, [], 0, slots, || {
                !self.dynamic_height || self.slot_to_row.iter().flatten().all(|&row| layout.is_measured(row))
            })
        } else {
            let in_view = self.window(viewport_len, 0);
            let (start, end) = self.window(viewport_len, self.overscan);
            let rows = (start..end).filter(|&row| self.row_height(row) > 0.0).map(|row| LaidOutRow {
                row: row as u32,
                has_slot: self.row_to_slot.contains_key(&row),
                beside: !(in_view.0..in_view.1).contains(&row),
                ..LaidOutRow::default()
            });
            let runs = &self.runs_without_slot;
            need.ask(rows, runs.iter().copied(), runs.len(), slots, || self.bound_rows_are_measured())
        };
        let bind = |&(slot, row): &(u32, u32)| SlotEvent::Bind { slot_index: slot as usize, row_pos: row as usize };
        let events = asks.iter().map(bind).collect();
        self.slot_need = need;
        events
    }

    /// JavaScript made `pool_size` slots. Each new one shows the row that it was asked for.
    pub(super) fn add_slots(&mut self, pool_size: usize) -> Vec<SlotEvent> {
        self.slot_to_row.resize(pool_size, None);
        let mut events = Vec::new();
        for (slot, row) in self.slot_need.named.drain(..).rev() {
            let (slot_index, row_pos) = (slot as usize, row as usize);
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

    fn bound_rows_are_measured(&self) -> bool {
        !self.dynamic_height || self.slot_to_row.iter().flatten().all(|&row| self.heights.is_measured(row))
    }
}
