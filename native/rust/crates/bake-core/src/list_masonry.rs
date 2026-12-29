//! Single-source-of-truth shortest-column masonry layout engine for `<List layout="masonry" />`.
//!
//! Shared directly by GPUI (`bake-host-gpui`) and exposed via zero-alloc C/JNI handles to UIKit
//! (`BakeMasonryLayout.swift`) and Android (`BakeMasonryRule.kt`). Web DOM mirrors the same rules
//! in `packages/core/src/masonry-layout.js`.

use crate::list_place::{Keep, RowEdit, move_with_rows};

/// Maximum column count packed into 6 bits of `StyleKey::ListFlags`.
pub const MASONRY_MAX_COLUMNS: usize = 64;

/// Core-owned masonry placement state for a single `<List layout="masonry" />`.
#[derive(Debug, Clone)]
pub struct MasonryLayout {
    item_count: usize,
    default_height: f32,
    dynamic_height: bool,
    num_columns: usize,
    column_gap: f32,
    row_gap: f32,
    full_width: Vec<bool>,
    heights: Vec<f32>,
    measured: Vec<bool>,
    assigned_col: Vec<Option<usize>>,
    item_col: Vec<usize>,
    item_top: Vec<f32>,
    col_end: Vec<f32>,
    col_next_y: Vec<f32>,
    column_items: Vec<Vec<usize>>,
    total_height: f32,
    band_scratch: Vec<usize>,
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
        let cols = num_columns.clamp(1, MASONRY_MAX_COLUMNS);
        let mut s = Self {
            item_count,
            default_height: dh,
            dynamic_height,
            num_columns: cols,
            column_gap: column_gap.max(0.0),
            row_gap: row_gap.max(0.0),
            full_width: vec![false; item_count],
            heights: vec![dh; item_count],
            measured: vec![false; item_count],
            assigned_col: vec![None; item_count],
            item_col: vec![0; item_count],
            item_top: vec![0.0; item_count],
            col_end: vec![0.0; cols],
            col_next_y: vec![0.0; cols],
            column_items: vec![Vec::new(); cols],
            total_height: 0.0,
            band_scratch: Vec::new(),
        };
        s.recompute_all();
        s
    }

    #[inline]
    pub fn item_count(&self) -> usize {
        self.item_count
    }

    #[inline]
    pub fn num_columns(&self) -> usize {
        self.num_columns
    }

    #[inline]
    pub fn column_gap(&self) -> f32 {
        self.column_gap
    }

    #[inline]
    pub fn row_gap(&self) -> f32 {
        self.row_gap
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

    pub fn is_full_width(&self, row: usize) -> bool {
        self.full_width.get(row).copied().unwrap_or(false)
    }

    pub fn item_width(&self, row: usize, viewport_w: f32) -> f32 {
        if self.is_full_width(row) { viewport_w.max(0.0) } else { self.column_width(viewport_w) }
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
    pub fn item_frame(&self, row: usize, viewport_w: f32) -> (f32, f32, f32, f32) {
        let w = self.item_width(row, viewport_w);
        let x = self.item_left(row, viewport_w);
        let y = self.item_top(row);
        let h = self.item_height(row);
        (x, y, w, h)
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
        if self.full_width[i] {
            self.item_col[i] = 0;
            let h = self.heights[i];
            if h == 0.0 {
                // A collapsed section does not advance the shorter columns. Index it only
                // on a longest column so subsequent cards keep each band's search order.
                self.item_top[i] = self.total_height;
                let longest = self.col_end.iter().position(|&y| y == self.total_height).unwrap();
                self.column_items[longest].push(i);
            } else {
                let top = self.col_next_y.iter().copied().fold(0.0, f32::max);
                self.item_top[i] = top;
                self.total_height = top + h;
                self.col_end.fill(self.total_height);
                self.col_next_y.fill(self.total_height + self.row_gap);
                for column in &mut self.column_items {
                    column.push(i);
                }
            }
            return;
        }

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
        if self.column_items.len() != self.num_columns {
            self.column_items.resize_with(self.num_columns, Vec::new);
        }
        for list in &mut self.column_items {
            list.clear();
        }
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

    fn collect_band_into(
        column_items: &[Vec<usize>],
        item_top: &[f32],
        heights: &[f32],
        num_columns: usize,
        min_y: f32,
        max_y: f32,
        out: &mut Vec<usize>,
    ) {
        out.clear();
        if max_y < min_y {
            return;
        }
        for list in column_items.iter().take(num_columns) {
            let mut lo = 0;
            let mut hi = list.len();
            while lo < hi {
                let mid = (lo + hi) / 2;
                let idx = list[mid];
                if item_top[idx] + heights[idx] <= min_y {
                    lo = mid + 1;
                } else {
                    hi = mid;
                }
            }
            let mut pos = lo;
            while pos < list.len() {
                let idx = list[pos];
                if item_top[idx] >= max_y && heights[idx] > 0.0 {
                    break;
                }
                if item_top[idx] > max_y {
                    break;
                }
                out.push(idx);
                pos += 1;
            }
        }
        out.sort_unstable();
        out.dedup();
    }

    /// Returns unique sorted rows intersecting `[min_y, max_y)`, including collapsed rows at the far edge.
    pub fn items_in_band(&self, min_y: f32, max_y: f32) -> Vec<usize> {
        let mut out = Vec::new();
        if self.item_count == 0 || max_y < min_y {
            return out;
        }
        Self::collect_band_into(
            &self.column_items,
            &self.item_top,
            &self.heights,
            self.num_columns,
            min_y,
            max_y,
            &mut out,
        );
        out
    }

    /// Zero-steady-state-allocation band query for C/JNI hosts.
    ///
    /// Writes up to `out_indices.len()` visible item indices (and, when `out_frames` is `Some`,
    /// 4 floats `[x, y, w, h]` per item) and returns the **total** number of items in the band.
    /// When the return value exceeds `out_indices.len()`, the host may grow its scratch buffers
    /// and call again.
    pub fn fill_items_in_band(
        &mut self,
        min_y: f32,
        max_y: f32,
        viewport_w: f32,
        out_indices: &mut [i32],
        mut out_frames: Option<&mut [f32]>,
    ) -> usize {
        if self.item_count == 0 || max_y < min_y {
            return 0;
        }
        Self::collect_band_into(
            &self.column_items,
            &self.item_top,
            &self.heights,
            self.num_columns,
            min_y,
            max_y,
            &mut self.band_scratch,
        );
        let total = self.band_scratch.len();
        let frame_cap = out_frames.as_ref().map_or(usize::MAX, |f| f.len() / 4);
        let write_count = total.min(out_indices.len()).min(frame_cap);
        for i in 0..write_count {
            let idx = self.band_scratch[i];
            out_indices[i] = idx as i32;
            if let Some(frames) = out_frames.as_deref_mut() {
                let (x, y, w, h) = self.item_frame(idx, viewport_w);
                frames[i * 4..i * 4 + 4].copy_from_slice(&[x, y, w, h]);
            }
        }
        total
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

    /// Replace the spanning rows after applying row edits. A reused key at a new width
    /// needs a fresh measurement. Repack later columns but preserve earlier placements.
    pub fn set_full_width_rows(&mut self, rows: &[i32], scroll_y: f32, viewport_h: f32, edge: f32) -> f32 {
        if rows.is_empty() && !self.full_width.contains(&true) {
            return scroll_y;
        }
        let mut next = vec![false; self.item_count];
        for &row in rows {
            if let Some(span) = next.get_mut(row as usize) {
                *span = true;
            }
        }
        let Some(first) = next.iter().zip(&self.full_width).position(|(a, b)| a != b) else {
            return scroll_y;
        };
        let anchor = self.top_visible_anchor(scroll_y, viewport_h, edge).map(|i| (i, self.item_top[i]));
        for (i, &span) in next.iter().enumerate().skip(first) {
            if span != self.full_width[i] {
                self.heights[i] = self.default_height;
                self.measured[i] = false;
            }
        }
        self.full_width = next;
        self.assigned_col[first..].fill(None);
        self.repack();
        let max_scroll = (self.total_height - viewport_h).max(0.0);
        match anchor {
            Some((i, old_top)) if scroll_y > 0.0 => (scroll_y + (self.item_top[i] - old_top)).clamp(0.0, max_scroll),
            _ => scroll_y.clamp(0.0, max_scroll),
        }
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
        let cols = next_columns.clamp(1, MASONRY_MAX_COLUMNS);
        let dh = next_default.max(1.0);
        let col_gap = next_col_gap.max(0.0);
        let row_gap = next_row_gap.max(0.0);

        let columns_changed = cols != self.num_columns;
        let column_gap_changed = (col_gap - self.column_gap).abs() > 0.01;
        let gap_changed = column_gap_changed || (row_gap - self.row_gap).abs() > 0.01;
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
        self.full_width.resize(next_count, false);

        if !columns_changed && !est_changed {
            if next_count != old_count {
                self.heights.resize(next_count, dh);
                self.measured.resize(next_count, false);
                self.assigned_col.resize(next_count, None);
                self.item_col.resize(next_count, 0);
                self.item_top.resize(next_count, 0.0);
            }
            if column_gap_changed && cols > 1 {
                for i in 0..next_count {
                    if !self.full_width[i] {
                        self.heights[i] = dh;
                        self.measured[i] = false;
                        self.assigned_col[i] = None;
                    }
                }
            }
            if gap_changed || next_count < old_count {
                self.recompute_all();
            } else {
                for i in old_count..next_count {
                    self.place_item(i);
                }
            }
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
        self.heights = move_with_rows(&self.heights, edits, self.default_height, new_count);
        self.measured = move_with_rows(&self.measured, edits, false, new_count);
        self.full_width = move_with_rows(&self.full_width, edits, false, new_count);
        self.item_count = new_count;
        self.assigned_col = vec![None; new_count];
        self.item_col.resize(new_count, 0);
        self.item_top.resize(new_count, 0.0);
        self.repack();
        let max_scroll = (self.total_height - viewport_h).max(0.0);
        match keep {
            Keep::Start => 0.0,
            Keep::Row { new, .. } => (self.item_top(new as usize) - distance).clamp(0.0, max_scroll),
            Keep::Offset => scroll_y.clamp(0.0, max_scroll),
        }
    }

    fn repack(&mut self) {
        self.recompute_all();
        for i in 0..self.item_count {
            if self.measured[i] {
                self.assigned_col[i] = Some(self.item_col[i]);
            }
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
        self.record_extent(row, measured_h, scroll_y, viewport_h, edge, false)
    }

    /// A recycled slot can supply a provisional height before its new content commits.
    /// Use it for placement, but only a confirmed measurement locks the column.
    pub fn record_extent(
        &mut self,
        row: usize,
        measured_h: f32,
        scroll_y: f32,
        viewport_h: f32,
        edge: f32,
        may_change: bool,
    ) -> (bool, f32) {
        if !self.dynamic_height || row >= self.item_count || !measured_h.is_finite() || measured_h < 0.0 {
            return (false, scroll_y);
        }
        let next_h = measured_h.max(0.0);
        let cur_h = self.heights[row];
        let was_measured = self.measured[row];
        let diff = next_h - cur_h;
        let size_changed = diff.abs() > 0.5 || (next_h == 0.0) != (cur_h == 0.0);

        if !size_changed && (was_measured || may_change) {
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
        self.measured[row] = was_measured || !may_change;

        if !was_measured {
            self.assigned_col[row] = None;
            self.recompute_all();
            if !may_change {
                self.assigned_col[row] = Some(self.item_col[row]);
            }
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

/// Decodes the `(old, new)` pair from [`Keep::as_pair`] back into [`Keep`].
pub fn keep_from_pair(old: i32, new: i32) -> Keep {
    if old == -2 && new == -2 {
        Keep::Start
    } else if old >= 0 && new >= 0 {
        Keep::Row { old: old as u32, new: new as u32 }
    } else {
        Keep::Offset
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn provisional_height_allows_repacking_until_confirmed() {
        let mut layout = MasonryLayout::new(6, 100.0, true, 2, 0.0, 0.0);
        layout.record_extent(2, 150.0, 0.0, 400.0, 0.0, true);
        assert_eq!(layout.item_height(2), 150.0);
        assert!(!layout.is_measured(2));
        layout.set_measured(0, 200.0, 0.0, 400.0, 0.0);
        assert_eq!(layout.item_column(2), 1);
        layout.set_measured(2, 150.0, 0.0, 400.0, 0.0);
        assert!(layout.is_measured(2));
        layout.set_measured(1, 300.0, 0.0, 400.0, 0.0);
        assert_eq!(layout.item_column(2), 1);
    }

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

    #[test]
    fn fill_items_in_band_matches_items_in_band_and_reports_total() {
        let mut m = MasonryLayout::new(10, 100.0, false, 2, 10.0, 10.0);
        let mut indices = [0i32; 4];
        let mut frames = [0.0f32; 16];
        let total = m.fill_items_in_band(0.0, 250.0, 410.0, &mut indices, Some(&mut frames));
        let expected = m.items_in_band(0.0, 250.0);
        assert_eq!(total, expected.len());
        assert_eq!(total, 6);
        assert_eq!(&indices[..4], &[0, 1, 2, 3]);
        // Item 0: (0, 0, 200, 100); Item 1: (210, 0, 200, 100)
        assert_eq!(&frames[0..4], &[0.0, 0.0, 200.0, 100.0]);
        assert_eq!(&frames[4..8], &[210.0, 0.0, 200.0, 100.0]);
    }

    #[test]
    fn growing_with_new_gaps_sizes_every_row_before_placement() {
        let mut layout = MasonryLayout::new(0, 64.0, true, 2, 0.0, 0.0);
        layout.sync_config(4, 64.0, true, 2, 10.0, 10.0, 0.0, 400.0, 0.51);
        assert_eq!(layout.item_top(2), 74.0);
        layout.set_measured(0, 80.0, 0.0, 400.0, 0.51);
        layout.sync_config(6, 64.0, true, 2, 10.0, 12.0, 0.0, 400.0, 0.51);
        assert!(layout.is_measured(0));
        assert_eq!(layout.item_height(0), 80.0);
        assert_eq!(layout.item_top(4), 152.0);
        assert!(!layout.is_measured(5));
    }
}
