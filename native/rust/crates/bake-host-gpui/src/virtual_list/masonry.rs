//! Pure shortest-column masonry layout engine for `GpuiVirtualListState`.
//! Pinned to the exact same placement, gap, and scroll-anchor invariants as Web JS, UIKit Swift, and Android Kotlin.

use std::collections::{HashMap, HashSet};

use bake_core::list_place::{Keep, RowEdit};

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

#[derive(Debug, Clone)]
pub struct MasonryLayout {
    item_count: usize,
    default_height: f32,
    dynamic_height: bool,
    num_columns: usize,
    column_gap: f32,
    row_gap: f32,
    heights: Vec<f32>,
    measured: Vec<bool>,
    assigned_col: Vec<Option<usize>>,
    item_col: Vec<usize>,
    item_top: Vec<f32>,
    col_end: Vec<f32>,
    col_next_y: Vec<f32>,
    column_items: Vec<Vec<usize>>,
    total_height: f32,
}

impl MasonryLayout {
    pub fn new(
        item_count: usize,
        default_height: f32,
        dynamic_height: bool,
        num_columns: usize,
        column_gap: f32,
        row_gap: f32,
    ) -> Self {
        let dh = default_height.max(1.0);
        let cols = num_columns.clamp(1, 64);
        let mut s = Self {
            item_count,
            default_height: dh,
            dynamic_height,
            num_columns: cols,
            column_gap: column_gap.max(0.0),
            row_gap: row_gap.max(0.0),
            heights: vec![dh; item_count],
            measured: vec![false; item_count],
            assigned_col: vec![None; item_count],
            item_col: vec![0; item_count],
            item_top: vec![0.0; item_count],
            col_end: vec![0.0; cols],
            col_next_y: vec![0.0; cols],
            column_items: vec![Vec::new(); cols],
            total_height: 0.0,
        };
        s.recompute_all();
        s
    }

    #[inline]
    pub fn num_columns(&self) -> usize {
        self.num_columns
    }

    #[inline]
    pub fn column_width(&self, viewport_w: f32) -> f32 {
        if self.num_columns <= 1 {
            return viewport_w.max(0.0);
        }
        ((viewport_w - (self.num_columns - 1) as f32 * self.column_gap) / self.num_columns as f32).max(0.0)
    }

    #[inline]
    pub fn column_left(&self, col: usize, viewport_w: f32) -> f32 {
        if self.num_columns <= 1 || col == 0 {
            return 0.0;
        }
        col as f32 * (self.column_width(viewport_w) + self.column_gap)
    }

    #[inline]
    pub fn item_column(&self, row: usize) -> usize {
        self.item_col.get(row).copied().unwrap_or(0)
    }

    #[inline]
    pub fn item_left(&self, row: usize, viewport_w: f32) -> f32 {
        self.column_left(self.item_column(row), viewport_w)
    }

    #[inline]
    pub fn item_top(&self, row: usize) -> f32 {
        self.item_top.get(row).copied().unwrap_or(0.0)
    }

    #[inline]
    pub fn item_height(&self, row: usize) -> f32 {
        self.heights.get(row).copied().unwrap_or(self.default_height)
    }

    #[inline]
    pub fn total_height(&self) -> f32 {
        self.total_height
    }

    #[inline]
    pub fn is_measured(&self, row: usize) -> bool {
        !self.dynamic_height || self.measured.get(row).copied().unwrap_or(false)
    }

    fn pick_shortest_column(&self) -> usize {
        let mut best = 0;
        let mut best_y = self.col_end[0];
        for c in 1..self.num_columns {
            if self.col_end[c] < best_y - 1e-4 {
                best_y = self.col_end[c];
                best = c;
            }
        }
        best
    }

    fn place_item(&mut self, i: usize) {
        let c = match self.assigned_col[i] {
            Some(c) if c < self.num_columns => c,
            _ => self.pick_shortest_column(),
        };
        let h = self.heights[i];
        let top = if h > 0.0 { self.col_next_y[c] } else { self.col_end[c] };
        self.item_col[i] = c;
        self.item_top[i] = top;
        self.column_items[c].push(i);
        if h > 0.0 {
            let bottom = top + h;
            self.col_end[c] = bottom;
            self.col_next_y[c] = bottom + self.row_gap;
            if bottom > self.total_height {
                self.total_height = bottom;
            }
        }
    }

    fn recompute_all(&mut self) {
        self.col_end.clear();
        self.col_end.resize(self.num_columns, 0.0);
        self.col_next_y.clear();
        self.col_next_y.resize(self.num_columns, 0.0);
        self.column_items.clear();
        self.column_items.resize_with(self.num_columns, Vec::new);
        self.total_height = 0.0;
        for i in 0..self.item_count {
            self.place_item(i);
        }
    }

    fn first_in_column(&self, list: &[usize], min_y: f32) -> usize {
        let mut lo = 0;
        let mut hi = list.len();
        while lo < hi {
            let mid = (lo + hi) / 2;
            let idx = list[mid];
            if self.item_top[idx] + self.heights[idx] <= min_y {
                lo = mid + 1;
            } else {
                hi = mid;
            }
        }
        lo
    }

    pub fn items_in_band(&self, min_y: f32, max_y: f32) -> Vec<usize> {
        if self.item_count == 0 || max_y < min_y {
            return Vec::new();
        }
        let mut out = Vec::new();
        for c in 0..self.num_columns {
            let list = &self.column_items[c];
            let mut pos = self.first_in_column(list, min_y);
            while pos < list.len() {
                let idx = list[pos];
                if self.item_top[idx] >= max_y && self.heights[idx] > 0.0 {
                    break;
                }
                if self.item_top[idx] > max_y {
                    break;
                }
                out.push(idx);
                pos += 1;
            }
        }
        out.sort_unstable();
        out
    }

    pub fn top_visible_anchor(&self, scroll_y: f32, viewport_h: f32, edge: f32) -> Option<usize> {
        if self.item_count == 0 || viewport_h <= 0.0 {
            return None;
        }
        let mut best: Option<usize> = None;
        let mut best_top = f32::INFINITY;
        for c in 0..self.num_columns {
            let list = &self.column_items[c];
            let pos = self.first_in_column(list, scroll_y + edge);
            if pos < list.len() {
                let idx = list[pos];
                let t = self.item_top[idx];
                let better = t < scroll_y + viewport_h
                    && (t < best_top - 0.5
                        || ((t - best_top).abs() <= 0.5 && best.is_none_or(|b| idx < b)));
                if better {
                    best_top = t;
                    best = Some(idx);
                }
            }
        }
        best
    }

    #[allow(clippy::too_many_arguments)]
    pub fn sync_config(
        &mut self,
        next_count: usize,
        next_default: f32,
        next_dynamic: bool,
        next_columns: usize,
        next_col_gap: f32,
        next_row_gap: f32,
        scroll_y: f32,
        viewport_h: f32,
        edge: f32,
    ) -> f32 {
        let cols = next_columns.clamp(1, 64);
        let dh = next_default.max(1.0);
        let col_gap = next_col_gap.max(0.0);
        let row_gap = next_row_gap.max(0.0);

        let columns_changed = cols != self.num_columns;
        let gap_changed = (col_gap - self.column_gap).abs() > 0.01 || (row_gap - self.row_gap).abs() > 0.01;
        let est_changed = (dh - self.default_height).abs() > 0.01 || next_dynamic != self.dynamic_height;

        let anchor = if scroll_y > 0.0 && (columns_changed || gap_changed) {
            self.top_visible_anchor(scroll_y, viewport_h, edge).map(|idx| (idx, self.item_top[idx] - scroll_y))
        } else {
            None
        };

        let old_count = self.item_count;
        self.num_columns = cols;
        self.column_gap = col_gap;
        self.row_gap = row_gap;
        self.default_height = dh;
        self.dynamic_height = next_dynamic;
        self.item_count = next_count;

        if !columns_changed && !gap_changed && !est_changed && next_count >= old_count {
            if next_count > old_count {
                self.heights.resize(next_count, dh);
                self.measured.resize(next_count, false);
                self.assigned_col.resize(next_count, None);
                self.item_col.resize(next_count, 0);
                self.item_top.resize(next_count, 0.0);
                for i in old_count..next_count {
                    self.place_item(i);
                }
            }
        } else if !columns_changed && !est_changed && next_count < old_count {
            self.heights.truncate(next_count);
            self.measured.truncate(next_count);
            self.assigned_col.truncate(next_count);
            self.item_col.truncate(next_count);
            self.item_top.truncate(next_count);
            self.recompute_all();
        } else if !columns_changed && !est_changed && gap_changed {
            self.recompute_all();
        } else {
            // Columns, dynamic mode, or default height changed: re-measure cleanly at the new width.
            self.heights = vec![dh; next_count];
            self.measured = vec![false; next_count];
            self.assigned_col = vec![None; next_count];
            self.item_col = vec![0; next_count];
            self.item_top = vec![0.0; next_count];
            self.recompute_all();
        }

        let max_scroll = (self.total_height - viewport_h).max(0.0);
        if next_count == 0 {
            0.0
        } else if let Some((idx, dist)) = anchor {
            if idx < next_count {
                (self.item_top[idx] - dist).clamp(0.0, max_scroll)
            } else {
                scroll_y.clamp(0.0, max_scroll)
            }
        } else {
            scroll_y.clamp(0.0, max_scroll)
        }
    }

    pub fn apply_edits(
        &mut self,
        edits: &[RowEdit],
        new_count: usize,
        scroll_y: f32,
        viewport_h: f32,
        keep: Keep,
    ) -> f32 {
        let distance = match keep {
            Keep::Row { old, .. } => self.item_top(old as usize) - scroll_y,
            _ => 0.0,
        };
        let mut next_heights = vec![self.default_height; new_count];
        let mut next_measured = vec![false; new_count];
        let mut old_i = 0usize;
        let mut new_i = 0usize;
        for edit in edits {
            let at = edit.at as usize;
            while old_i < at && old_i < self.item_count && new_i < new_count {
                next_heights[new_i] = self.heights[old_i];
                next_measured[new_i] = self.measured[old_i];
                old_i += 1;
                new_i += 1;
            }
            old_i = (old_i + edit.removed as usize).min(self.item_count);
            new_i = (new_i + edit.added as usize).min(new_count);
        }
        while old_i < self.item_count && new_i < new_count {
            next_heights[new_i] = self.heights[old_i];
            next_measured[new_i] = self.measured[old_i];
            old_i += 1;
            new_i += 1;
        }
        self.item_count = new_count;
        self.heights = next_heights;
        self.measured = next_measured;
        self.assigned_col = vec![None; new_count];
        self.item_col = vec![0; new_count];
        self.item_top = vec![0.0; new_count];
        self.recompute_all();
        for i in 0..new_count {
            if self.measured[i] {
                self.assigned_col[i] = Some(self.item_col[i]);
            }
        }
        let max_scroll = (self.total_height - viewport_h).max(0.0);
        match keep {
            Keep::Start => 0.0,
            Keep::Row { new, .. } => (self.item_top(new as usize) - distance).clamp(0.0, max_scroll),
            Keep::Offset => scroll_y.clamp(0.0, max_scroll),
        }
    }

    pub fn set_measured(
        &mut self,
        row: usize,
        measured_h: f32,
        scroll_y: f32,
        viewport_h: f32,
        edge: f32,
    ) -> (bool, f32) {
        if !self.dynamic_height || row >= self.item_count || !measured_h.is_finite() || measured_h < 0.0 {
            return (false, scroll_y);
        }
        let next_h = measured_h.max(0.0);
        let cur_h = self.heights[row];
        let was_measured = self.measured[row];
        let diff = next_h - cur_h;
        let size_changed = diff.abs() > 0.5 || (next_h == 0.0) != (cur_h == 0.0);

        if !size_changed && was_measured {
            return (false, scroll_y);
        }

        let anchor = if scroll_y > 0.0 {
            self.top_visible_anchor(scroll_y, viewport_h, edge).map(|idx| (idx, self.item_top[idx]))
        } else {
            None
        };

        if size_changed {
            self.heights[row] = next_h;
        }
        self.measured[row] = true;

        if !was_measured {
            self.assigned_col[row] = None;
            self.recompute_all();
            self.assigned_col[row] = Some(self.item_col[row]);
        } else {
            if self.assigned_col[row].is_none() {
                self.assigned_col[row] = Some(self.item_col[row]);
            }
            self.recompute_all();
        }

        let max_scroll = (self.total_height - viewport_h).max(0.0);
        let next_scroll = if size_changed {
            if let Some((a, old_top)) = anchor
                && a != row
            {
                (scroll_y + (self.item_top[a] - old_top)).clamp(0.0, max_scroll)
            } else {
                scroll_y.clamp(0.0, max_scroll)
            }
        } else {
            scroll_y.clamp(0.0, max_scroll)
        };
        (size_changed, next_scroll)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shortest_column_placement_with_gaps() {
        let mut m = MasonryLayout::new(4, 100.0, true, 2, 8.0, 12.0);
        assert_eq!(m.column_width(408.0), 200.0);
        assert_eq!(m.column_left(1, 408.0), 208.0);
        m.set_measured(0, 200.0, 0.0, 400.0, 0.51);
        m.set_measured(1, 120.0, 0.0, 400.0, 0.51);
        assert_eq!(m.item_column(2), 1);
        assert_eq!(m.item_top(2), 132.0);
        assert_eq!(m.item_left(2, 408.0), 208.0);
        m.set_measured(2, 60.0, 0.0, 400.0, 0.51);
        assert_eq!(m.item_column(3), 1);
        assert_eq!(m.item_top(3), 204.0);
    }

    #[test]
    fn later_height_change_stays_in_column() {
        let mut m = MasonryLayout::new(4, 100.0, true, 2, 10.0, 10.0);
        m.set_measured(0, 100.0, 0.0, 500.0, 0.51);
        m.set_measured(1, 140.0, 0.0, 500.0, 0.51);
        m.set_measured(2, 100.0, 0.0, 500.0, 0.51);
        m.set_measured(3, 100.0, 0.0, 500.0, 0.51);
        assert_eq!(m.item_column(2), 0);
        assert_eq!(m.item_top(2), 110.0);
        m.set_measured(0, 220.0, 0.0, 500.0, 0.51);
        assert_eq!(m.item_column(2), 0);
        assert_eq!(m.item_top(2), 230.0);
        assert_eq!(m.item_column(3), 1);
        assert_eq!(m.item_top(3), 150.0);
    }

    #[test]
    fn column_change_preserves_anchor() {
        let mut m = MasonryLayout::new(60, 150.0, true, 2, 8.0, 8.0);
        let scroll = m.item_top(20);
        let next_scroll = m.sync_config(60, 150.0, true, 3, 8.0, 8.0, scroll, 400.0, 0.51);
        assert!((m.item_top(20) - next_scroll).abs() <= 1.0);
    }
}
