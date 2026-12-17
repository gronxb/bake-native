//! GPUI native virtualized list controller (`Tag::List`).
//!
//! Supports both fixed-height lists and dynamic-height chat timelines (`estimatedItemHeight`,
//! `stickyToBottom`, `alignToEnd`, `inverted`). Coordinates are kept in a unified top-down
//! content space shared across Web, GPUI, iOS, and Android:
//! - Normal (`!inverted`): `rowTop(i) = topPad + prefixSum(i)` where
//!   `topPad = alignToEnd && total < viewport ? viewport - total : 0`.
//! - Inverted (`inverted`): `rowTop(i) = contentLen - prefixSum(i + 1)` so row `0` sits flush
//!   at the bottom (`scroll_offset == max_scroll`), older rows stack upward, and scroll anchor
//!   preservation uses the exact same invariant (`oldRowTop < scroll_offset => scroll_offset += delta`).

use std::collections::HashMap;

use bake_core::style_keys::{
    BAKE_LIST_FLAG_ALIGN_END, BAKE_LIST_FLAG_DYNAMIC_HEIGHT, BAKE_LIST_FLAG_INVERTED,
    BAKE_LIST_FLAG_STICKY_BOTTOM,
};

/// Distance in logical px from the bottom edge within which `stickyToBottom` stays pinned.
pub const STICKY_BOTTOM_THRESHOLD: f32 = 24.0;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SlotEvent {
    Bind { slot_index: usize, row_pos: usize },
    Unbind { slot_index: usize },
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct GpuiListConfig {
    pub item_count: usize,
    pub item_height: f32,
    pub horizontal: bool,
    pub dynamic_height: bool,
    pub sticky_to_bottom: bool,
    pub align_to_end: bool,
    pub inverted: bool,
}

impl GpuiListConfig {
    pub fn from_node_fields(count: usize, item_height: f32, horizontal: bool, flags: u32) -> Self {
        Self {
            item_count: count,
            item_height: item_height.max(1.0),
            horizontal,
            dynamic_height: (flags & BAKE_LIST_FLAG_DYNAMIC_HEIGHT) != 0,
            sticky_to_bottom: (flags & BAKE_LIST_FLAG_STICKY_BOTTOM) != 0,
            align_to_end: (flags & BAKE_LIST_FLAG_ALIGN_END) != 0,
            inverted: (flags & BAKE_LIST_FLAG_INVERTED) != 0,
        }
    }
}

/// Fenwick tree (Binary Indexed Tree) storing per-row height deltas from `default_height`.
/// Provides O(log N) prefix sums, O(log N) height updates, and O(log^2 N) offset lookup.
#[derive(Debug, Clone)]
pub struct HeightIndex {
    default_height: f32,
    count: usize,
    deltas: Vec<f32>,
    bit: Vec<f32>,
}

impl HeightIndex {
    pub fn new(count: usize, default_height: f32) -> Self {
        let dh = default_height.max(1.0);
        Self {
            default_height: dh,
            count,
            deltas: vec![0.0; count],
            bit: vec![0.0; count + 1],
        }
    }

    #[inline]
    pub fn len(&self) -> usize {
        self.count
    }

    #[inline]
    pub fn row_height(&self, row: usize) -> f32 {
        let delta = self.deltas.get(row).copied().unwrap_or(0.0);
        (self.default_height + delta).max(1.0)
    }

    pub fn prefix_sum(&self, end: usize) -> f32 {
        let clamped = end.min(self.count);
        let mut idx = clamped;
        let mut sum = 0.0_f64;
        while idx > 0 {
            sum += self.bit[idx] as f64;
            idx &= idx - 1;
        }
        ((clamped as f64) * (self.default_height as f64) + sum).max(0.0) as f32
    }

    #[inline]
    pub fn total_height(&self) -> f32 {
        self.prefix_sum(self.count)
    }

    /// Update row `row`'s measured height. Returns `Some(delta)` if changed by > 0.5px.
    pub fn set_measured(&mut self, row: usize, height: f32) -> Option<f32> {
        if row >= self.count || !height.is_finite() {
            return None;
        }
        let next_h = height.max(1.0);
        let cur_h = self.row_height(row);
        let diff = next_h - cur_h;
        if diff.abs() <= 0.5 {
            return None;
        }
        self.deltas[row] = next_h - self.default_height;
        self.bit_add(row + 1, diff);
        Some(diff)
    }

    /// Shift all measured heights right by `delta` (when items are prepended at index 0),
    /// filling `0..delta` with `default_height`.
    pub fn prepend(&mut self, delta: usize) {
        if delta == 0 || self.count == 0 {
            return;
        }
        let next_count = self.count + delta;
        let mut next_deltas = vec![0.0; next_count];
        for (i, &d) in self.deltas.iter().enumerate() {
            next_deltas[i + delta] = d;
        }
        self.count = next_count;
        self.deltas = next_deltas;
        self.rebuild_bit();
    }

    /// Resize item count / default height. Preserves existing measured heights when `dynamic`
    /// and `default_height` are unchanged.
    pub fn resize(&mut self, new_count: usize, new_default_height: f32, dynamic: bool) {
        let dh = new_default_height.max(1.0);
        if !dynamic || (dh - self.default_height).abs() > 0.01 {
            *self = Self::new(new_count, dh);
            return;
        }
        if new_count == self.count {
            return;
        }
        if new_count < self.count {
            self.deltas.truncate(new_count);
            self.count = new_count;
            self.rebuild_bit();
        } else {
            let old = self.count;
            self.deltas.resize(new_count, 0.0);
            self.count = new_count;
            // Extend Fenwick tree for newly appended zero-delta entries without full rebuild
            // when possible; rebuild is O(N) and exact even when existing deltas are non-zero.
            if old == 0 {
                self.bit.resize(new_count + 1, 0.0);
            } else {
                self.rebuild_bit();
            }
        }
    }

    /// Largest row index `i` (`0 <= i < count`) with `prefix_sum(i) <= offset` (returns `count`
    /// if `offset >= total_height()`).
    pub fn row_at_offset(&self, offset: f32) -> usize {
        if self.count == 0 || offset <= 0.0 {
            return 0;
        }
        if offset >= self.total_height() {
            return self.count;
        }
        let mut lo = 0usize;
        let mut hi = self.count;
        while lo + 1 < hi {
            let mid = lo + (hi - lo) / 2;
            if self.prefix_sum(mid) <= offset {
                lo = mid;
            } else {
                hi = mid;
            }
        }
        lo
    }

    fn bit_add(&mut self, mut idx: usize, delta: f32) {
        let n = self.count;
        while idx <= n {
            self.bit[idx] += delta;
            idx += idx & idx.wrapping_neg();
        }
    }

    fn rebuild_bit(&mut self) {
        self.bit.clear();
        self.bit.resize(self.count + 1, 0.0);
        for i in 1..=self.count {
            self.bit[i] += self.deltas[i - 1];
            let parent = i + (i & i.wrapping_neg());
            if parent <= self.count {
                self.bit[parent] += self.bit[i];
            }
        }
    }
}

#[derive(Debug, Clone)]
pub struct GpuiVirtualListState {
    pub scroll_offset: f32,
    pub last_synced_scroll: f32,
    pub last_prepend_seq: u32,
    pub last_scroll_index_seq: u32,
    pub item_count: usize,
    pub item_height: f32,
    pub horizontal: bool,
    pub dynamic_height: bool,
    pub sticky_to_bottom: bool,
    pub align_to_end: bool,
    pub inverted: bool,
    pub is_pinned_to_bottom: bool,
    pub overscan: usize,
    /// Maps slot_index -> currently bound row index (`None` if unbound/recycled).
    pub slot_to_row: Vec<Option<usize>>,
    /// Maps row index -> slot_index currently displaying it.
    pub row_to_slot: HashMap<usize, usize>,
    heights: HeightIndex,
    initialized_sticky: bool,
}

impl Default for GpuiVirtualListState {
    fn default() -> Self {
        Self::new(0, 64.0, false, 0)
    }
}

impl GpuiVirtualListState {
    pub fn new(item_count: usize, item_height: f32, horizontal: bool, pool_size: usize) -> Self {
        Self::new_with_config(
            GpuiListConfig {
                item_count,
                item_height,
                horizontal,
                dynamic_height: false,
                sticky_to_bottom: false,
                align_to_end: false,
                inverted: false,
            },
            pool_size,
        )
    }

    pub fn new_with_config(cfg: GpuiListConfig, pool_size: usize) -> Self {
        let item_height = cfg.item_height.max(1.0);
        let mut slot_to_row = Vec::with_capacity(pool_size);
        let mut row_to_slot = HashMap::with_capacity(pool_size);
        // Baked cold-start invariant: slot `i` starts pre-populated with row `i`.
        for i in 0..pool_size {
            if i < cfg.item_count {
                slot_to_row.push(Some(i));
                row_to_slot.insert(i, i);
            } else {
                slot_to_row.push(None);
            }
        }
        Self {
            scroll_offset: 0.0,
            last_synced_scroll: 0.0,
            last_prepend_seq: 0,
            last_scroll_index_seq: 0,
            item_count: cfg.item_count,
            item_height,
            horizontal: cfg.horizontal,
            dynamic_height: cfg.dynamic_height,
            sticky_to_bottom: cfg.sticky_to_bottom,
            align_to_end: cfg.align_to_end,
            inverted: cfg.inverted,
            is_pinned_to_bottom: cfg.sticky_to_bottom,
            overscan: 2,
            slot_to_row,
            row_to_slot,
            heights: HeightIndex::new(cfg.item_count, item_height),
            initialized_sticky: false,
        }
    }

    /// Backwards-compatible fixed-height config update without viewport knowledge.
    pub fn sync_config(&mut self, item_count: usize, item_height: f32, horizontal: bool, pool_size: usize) {
        let cfg = GpuiListConfig {
            item_count,
            item_height,
            horizontal,
            dynamic_height: self.dynamic_height,
            sticky_to_bottom: self.sticky_to_bottom,
            align_to_end: self.align_to_end,
            inverted: self.inverted,
        };
        let _ = self.sync_config_with_viewport(cfg, pool_size, 0.0);
    }

    /// Synchronize config, pool size, and viewport, returning any `(Bind | Unbind)` events.
    /// Preserves `scroll_offset`, measured heights, and active slot bindings across updates.
    pub fn sync_config_with_viewport(
        &mut self,
        cfg: GpuiListConfig,
        pool_size: usize,
        viewport_len: f32,
    ) -> Vec<SlotEvent> {
        let mut events = Vec::new();
        let old_count = self.item_count;
        let old_content_len = self.content_len(viewport_len);
        let was_sticky = self.sticky_to_bottom;
        let was_inverted = self.inverted;

        self.item_count = cfg.item_count;
        self.item_height = cfg.item_height.max(1.0);
        self.horizontal = cfg.horizontal;
        self.dynamic_height = cfg.dynamic_height;
        self.sticky_to_bottom = cfg.sticky_to_bottom;
        self.align_to_end = cfg.align_to_end;
        self.inverted = cfg.inverted;

        if cfg.sticky_to_bottom && !was_sticky {
            self.is_pinned_to_bottom = true;
            self.initialized_sticky = false;
        } else if !cfg.sticky_to_bottom {
            self.is_pinned_to_bottom = false;
        }
        if cfg.inverted && !was_inverted {
            self.initialized_sticky = false;
        }

        // Resize slot pool without wiping live slot bindings or scroll offset.
        if pool_size < self.slot_to_row.len() {
            for slot_idx in pool_size..self.slot_to_row.len() {
                if let Some(r) = self.slot_to_row[slot_idx] {
                    self.row_to_slot.remove(&r);
                    events.push(SlotEvent::Unbind { slot_index: slot_idx });
                }
            }
            self.slot_to_row.truncate(pool_size);
        } else if pool_size > self.slot_to_row.len() {
            self.slot_to_row.resize(pool_size, None);
        }

        // Update height index while preserving measured heights in dynamic mode.
        self.heights.resize(self.item_count, self.item_height, self.dynamic_height);

        // Unbind any slot whose bound row is now out of range (including `item_count == 0`).
        for (slot_idx, row_opt) in self.slot_to_row.iter_mut().enumerate() {
            if let Some(r) = *row_opt {
                if r >= self.item_count {
                    self.row_to_slot.remove(&r);
                    *row_opt = None;
                    events.push(SlotEvent::Unbind { slot_index: slot_idx });
                }
            }
        }

        if self.item_count == 0 {
            self.scroll_offset = 0.0;
            return events;
        }

        let new_content_len = self.content_len(viewport_len);
        let new_max = self.max_scroll(viewport_len);

        // Initial bottom-pin for stickyToBottom or inverted lists once viewport is known.
        if (self.sticky_to_bottom || self.inverted) && !self.initialized_sticky && viewport_len > 0.0 {
            self.scroll_offset = new_max;
            if self.sticky_to_bottom {
                self.is_pinned_to_bottom = true;
            }
            self.initialized_sticky = true;
        } else if self.sticky_to_bottom && self.is_pinned_to_bottom && self.item_count > old_count {
            // Streaming append while pinned: advance immediately to the new bottom.
            self.scroll_offset = new_max;
        } else if self.inverted && self.item_count > old_count && !self.is_pinned_to_bottom && viewport_len > 0.0 {
            // Older history appended at the top of an inverted list: preserve visible anchor.
            let added = (new_content_len - old_content_len).max(0.0);
            self.scroll_offset = (self.scroll_offset + added).clamp(0.0, new_max);
        } else {
            self.scroll_offset = self.scroll_offset.clamp(0.0, new_max);
        }

        if viewport_len > 0.0 {
            events.extend(self.rebind_window(viewport_len));
        }
        events
    }

    /// Handle `delta` items prepended at index 0 (signaled via `data-bake-list-prepend`):
    /// shifts measured height deltas right by `delta`, updates `item_count` so subsequent
    /// `sync_config_with_viewport` does not misclassify the prepend as an append, and preserves
    /// the scroll anchor cleanly for both normal and inverted lists.
    pub fn apply_prepend(&mut self, delta: usize, viewport_len: f32) -> Vec<SlotEvent> {
        if delta == 0 {
            return Vec::new();
        }
        let old_content = self.content_len(viewport_len);
        self.heights.prepend(delta);
        self.item_count = self.heights.len();

        // M4: Unbind existing slot mappings so `rebind_window` emits `SlotEvent::Bind` for every
        // visible shifted row (matching iOS/Android; JS `NativeSlot` still holds its old `index`
        // until it receives a `bind` event for the shifted row position).
        let mut events = Vec::new();
        for (slot_idx, row_opt) in self.slot_to_row.iter_mut().enumerate() {
            if let Some(r) = *row_opt {
                self.row_to_slot.remove(&r);
                *row_opt = None;
                events.push(SlotEvent::Unbind { slot_index: slot_idx });
            }
        }
        self.row_to_slot.clear();

        let new_content = self.content_len(viewport_len);
        let new_max = self.max_scroll(viewport_len);
        if self.sticky_to_bottom && self.is_pinned_to_bottom {
            self.scroll_offset = new_max;
        } else if !self.inverted && viewport_len > 0.0 {
            // Normal chronological list: prepending older history at index 0 pushes content down.
            let added = (new_content - old_content).max(0.0);
            self.scroll_offset = (self.scroll_offset + added).clamp(0.0, new_max);
        } else {
            // Inverted list: prepending a newest item at index 0 leaves top-down rowTop(old + delta)
            // invariant, so scroll_offset stays locked on the same older item!
            self.scroll_offset = self.scroll_offset.clamp(0.0, new_max);
        }
        if viewport_len > 0.0 {
            events.extend(self.rebind_window(viewport_len));
        }
        events
    }

    /// Scroll to `index` using exact measured heights and unified `inverted` alignment
    /// (matching Web, iOS, and Android).
    pub fn scroll_to_index(&mut self, index: usize, viewport_len: f32) -> Vec<SlotEvent> {
        if self.item_count == 0 {
            return Vec::new();
        }
        let clamped = index.min(self.item_count - 1);
        let top = self.row_content_offset(clamped, viewport_len);
        let target = if self.inverted {
            (top + self.row_height(clamped) - viewport_len.max(0.0)).max(0.0)
        } else {
            top
        };
        self.scroll_to(target, viewport_len)
    }

    /// Record a Taffy-measured size for `row` in dynamic-height mode and preserve the scroll anchor.
    /// Returns `true` when the row height changed by > 0.5px.
    pub fn update_measured_size(&mut self, row: usize, measured: f32, viewport_len: f32) -> bool {
        if !self.dynamic_height || row >= self.item_count || !measured.is_finite() || measured <= 0.0 {
            return false;
        }
        let old_top = self.row_content_offset(row, viewport_len);
        let Some(delta) = self.heights.set_measured(row, measured) else {
            return false;
        };
        let new_max = self.max_scroll(viewport_len);
        if self.sticky_to_bottom && self.is_pinned_to_bottom {
            self.scroll_offset = new_max;
        } else if old_top < self.scroll_offset {
            // Row sits physically above the viewport top edge: shift scroll by delta so visible
            // content below stays locked to the exact same pixel.
            self.scroll_offset = (self.scroll_offset + delta).clamp(0.0, new_max);
        } else {
            self.scroll_offset = self.scroll_offset.clamp(0.0, new_max);
        }
        true
    }

    #[inline]
    pub fn total_content_len(&self) -> f32 {
        self.heights.total_height()
    }

    #[inline]
    pub fn content_len(&self, viewport_len: f32) -> f32 {
        let total = self.total_content_len();
        if self.align_to_end || self.inverted {
            total.max(viewport_len.max(0.0))
        } else {
            total
        }
    }

    pub fn content_extent(&self, viewport_w: f32, viewport_h: f32) -> (f32, f32) {
        if self.horizontal {
            (self.content_len(viewport_w).max(viewport_w), viewport_h.max(0.0))
        } else {
            (viewport_w.max(0.0), self.content_len(viewport_h).max(viewport_h))
        }
    }

    pub fn max_scroll(&self, viewport_len: f32) -> f32 {
        (self.content_len(viewport_len) - viewport_len.max(0.0)).max(0.0)
    }

    pub fn is_at_bottom(&self, viewport_len: f32) -> bool {
        let ms = self.max_scroll(viewport_len);
        ms <= 0.5 || (ms - self.scroll_offset) <= STICKY_BOTTOM_THRESHOLD
    }

    #[inline]
    pub fn row_height(&self, row: usize) -> f32 {
        self.heights.row_height(row)
    }

    /// Top-down content-space main-axis origin of `row` (before subtracting `scroll_offset`).
    pub fn row_content_offset(&self, row: usize, viewport_len: f32) -> f32 {
        if self.inverted {
            let content = self.content_len(viewport_len);
            (content - self.heights.prefix_sum(row + 1)).max(0.0)
        } else {
            let total = self.total_content_len();
            let top_pad = if self.align_to_end && total < viewport_len {
                (viewport_len - total).max(0.0)
            } else {
                0.0
            };
            top_pad + self.heights.prefix_sum(row)
        }
    }

    /// Update scroll offset (clamped to `[0, max_scroll]`) and recycle any out-of-window slots
    /// to cover newly visible rows. Returns exact `(Bind | Unbind)` events to dispatch to JS.
    pub fn scroll_to(&mut self, next_offset: f32, viewport_len: f32) -> Vec<SlotEvent> {
        let clamped = next_offset.clamp(0.0, self.max_scroll(viewport_len));
        self.scroll_offset = clamped;
        if self.sticky_to_bottom {
            self.is_pinned_to_bottom = self.is_at_bottom(viewport_len);
            self.initialized_sticky = true;
        } else if self.inverted {
            self.initialized_sticky = true;
        }
        self.rebind_window(viewport_len)
    }

    pub fn scroll_by(&mut self, delta: f32, viewport_len: f32) -> Vec<SlotEvent> {
        self.scroll_to(self.scroll_offset + delta, viewport_len)
    }

    /// Like `scroll_by`, also reporting whether the clamped scroll offset actually moved.
    pub fn scroll_by_checked(&mut self, delta: f32, viewport_len: f32) -> (bool, Vec<SlotEvent>) {
        let prev = self.scroll_offset;
        let events = self.scroll_to(prev + delta, viewport_len);
        let moved = (self.scroll_offset - prev).abs() > 1e-4;
        (moved, events)
    }

    pub fn visible_range(&self, viewport_len: f32) -> (usize, usize) {
        if self.item_count == 0 || viewport_len <= 0.0 {
            return (0, 0);
        }
        if self.inverted {
            let content = self.content_len(viewport_len);
            let dist_bottom_start = (content - (self.scroll_offset + viewport_len)).max(0.0);
            let dist_bottom_end = (content - self.scroll_offset).max(0.0);
            let first_raw = self.heights.row_at_offset(dist_bottom_start).min(self.item_count);
            let last_raw = (self.heights.row_at_offset(dist_bottom_end) + 1).min(self.item_count);
            let start = first_raw.saturating_sub(self.overscan);
            let end = (last_raw + self.overscan).min(self.item_count);
            return (start, end);
        }
        let total = self.total_content_len();
        let top_pad = if self.align_to_end && total < viewport_len {
            (viewport_len - total).max(0.0)
        } else {
            0.0
        };
        let rel_start = (self.scroll_offset - top_pad).max(0.0);
        let rel_end = (self.scroll_offset + viewport_len - top_pad).max(0.0);
        let first_raw = self.heights.row_at_offset(rel_start).min(self.item_count);
        let last_raw = if rel_end <= 0.0 {
            0
        } else {
            (self.heights.row_at_offset(rel_end) + 1).min(self.item_count)
        };
        let start = first_raw.saturating_sub(self.overscan);
        let end = (last_raw + self.overscan).min(self.item_count);
        (start, end)
    }

    pub fn rebind_window(&mut self, viewport_len: f32) -> Vec<SlotEvent> {
        let mut events = Vec::new();
        if self.slot_to_row.is_empty() {
            return events;
        }
        if self.item_count == 0 {
            for (slot_idx, row_opt) in self.slot_to_row.iter_mut().enumerate() {
                if let Some(r) = *row_opt {
                    self.row_to_slot.remove(&r);
                    *row_opt = None;
                    events.push(SlotEvent::Unbind { slot_index: slot_idx });
                }
            }
            return events;
        }
        let (start, end) = self.visible_range(viewport_len);

        // 1. Collect free/recyclable slots whose bound row is outside [start, end)
        let mut free_slots = Vec::new();
        for (slot_idx, row_opt) in self.slot_to_row.iter_mut().enumerate() {
            match *row_opt {
                None => free_slots.push(slot_idx),
                Some(r) if r < start || r >= end => {
                    self.row_to_slot.remove(&r);
                    *row_opt = None;
                    free_slots.push(slot_idx);
                    events.push(SlotEvent::Unbind { slot_index: slot_idx });
                }
                _ => {}
            }
        }

        // 2. Assign free slots to any visible row not yet bound
        for row in start..end {
            if self.row_to_slot.contains_key(&row) {
                continue;
            }
            let Some(slot_idx) = free_slots.pop() else {
                break;
            };
            self.slot_to_row[slot_idx] = Some(row);
            self.row_to_slot.insert(row, slot_idx);
            events.push(SlotEvent::Bind {
                slot_index: slot_idx,
                row_pos: row,
            });
        }

        events
    }

    /// Content-space origin `(x, y)` (before subtracting `scroll_offset`) for a bound slot.
    /// Reported directly to `bake-core` via `set_list_slot_layout`.
    pub fn slot_content_offset(&self, slot_index: usize, viewport_len: f32) -> Option<(f32, f32)> {
        let row = *self.slot_to_row.get(slot_index)?.as_ref()?;
        let pos = self.row_content_offset(row, viewport_len);
        if self.horizontal {
            Some((pos, 0.0))
        } else {
            Some((0.0, pos))
        }
    }

    /// Visual offset (relative to the list viewport origin) for a bound slot.
    pub fn slot_visual_offset_in_viewport(&self, slot_index: usize, viewport_len: f32) -> Option<(f32, f32)> {
        let (cx, cy) = self.slot_content_offset(slot_index, viewport_len)?;
        if self.horizontal {
            Some((cx - self.scroll_offset, cy))
        } else {
            Some((cx, cy - self.scroll_offset))
        }
    }

    /// Fixed-height / zero-viewport visual offset helper (kept for backwards compatibility).
    pub fn slot_visual_offset(&self, slot_index: usize) -> Option<(f32, f32)> {
        self.slot_visual_offset_in_viewport(slot_index, 0.0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn height_index_prefix_sum_update_and_lookup() {
        let mut hi = HeightIndex::new(5, 50.0);
        assert_eq!(hi.total_height(), 250.0);
        assert_eq!(hi.prefix_sum(3), 150.0);
        assert_eq!(hi.row_at_offset(0.0), 0);
        assert_eq!(hi.row_at_offset(120.0), 2);

        // Update row 1 from 50 -> 120 (+70) and row 3 from 50 -> 30 (-20).
        assert_eq!(hi.set_measured(1, 120.0), Some(70.0));
        assert_eq!(hi.set_measured(3, 30.0), Some(-20.0));
        // Sub-half-pixel jitter is ignored.
        assert_eq!(hi.set_measured(1, 120.3), None);

        assert_eq!(hi.total_height(), 300.0);
        assert_eq!(hi.prefix_sum(0), 0.0);
        assert_eq!(hi.prefix_sum(1), 50.0);
        assert_eq!(hi.prefix_sum(2), 170.0);
        assert_eq!(hi.prefix_sum(3), 220.0);
        assert_eq!(hi.prefix_sum(4), 250.0);
        assert_eq!(hi.row_at_offset(169.0), 1);
        assert_eq!(hi.row_at_offset(170.0), 2);
        assert_eq!(hi.row_at_offset(249.0), 3);

        // Growing count preserves existing measured heights.
        hi.resize(7, 50.0, true);
        assert_eq!(hi.total_height(), 400.0);
        assert_eq!(hi.row_height(1), 120.0);
        assert_eq!(hi.row_height(3), 30.0);
        assert_eq!(hi.row_height(6), 50.0);
    }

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
        let mut cfg = GpuiListConfig {
            item_count: 5,
            item_height: 50.0,
            horizontal: false,
            dynamic_height: false,
            sticky_to_bottom: false,
            align_to_end: false,
            inverted: false,
        };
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
}
