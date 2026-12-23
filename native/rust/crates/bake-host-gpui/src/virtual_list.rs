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

mod height_index;
pub use height_index::HeightIndex;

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

impl From<bake_host::ListConfig> for GpuiListConfig {
    fn from(cfg: bake_host::ListConfig) -> Self {
        Self::from_node_fields(cfg.item_count as usize, cfg.item_height, cfg.horizontal != 0, cfg.flags)
    }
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

#[derive(Debug, Clone)]
pub struct GpuiVirtualListState {
    pub scroll_offset: f32,
    pub last_synced_scroll: f32,
    pub last_prepend_seq: u32,
    pub last_scroll_index_seq: u32,
    pub last_rows_seq: u32,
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
    /// The row of each slot after a data change, until `sync_config_with_viewport` takes them.
    next_rows: Option<Vec<usize>>,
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
            last_rows_seq: 0,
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
            next_rows: None,
        }
    }

    /// The renderer has moved the slots to these rows with its last data change, and shows them already.
    /// Call it before the list gets its new item count: no slot is bound until
    /// `sync_config_with_viewport` knows that count. A slot sends no event for a row that it has.
    pub fn follow_rows(&mut self, rows: Vec<usize>) {
        self.next_rows = Some(rows);
    }

    fn take_next_rows(&mut self) {
        let Some(rows) = self.next_rows.take() else {
            return;
        };
        self.row_to_slot.clear();
        for (slot, bound) in self.slot_to_row.iter_mut().enumerate() {
            *bound = rows
                .get(slot)
                .copied()
                .filter(|row| *row < self.item_count && !self.row_to_slot.contains_key(row));
            if let Some(row) = *bound {
                self.row_to_slot.insert(row, slot);
            }
        }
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
        // Slots with a next row leave their old one without an event.
        let follows = self.next_rows.is_some() && self.item_count > 0;
        for (slot_idx, row_opt) in self.slot_to_row.iter_mut().enumerate() {
            if let Some(r) = *row_opt {
                if !follows && r >= self.item_count {
                    self.row_to_slot.remove(&r);
                    *row_opt = None;
                    events.push(SlotEvent::Unbind { slot_index: slot_idx });
                }
            }
        }

        if self.item_count == 0 {
            self.next_rows = None;
            self.scroll_offset = 0.0;
            return events;
        }
        self.take_next_rows();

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
        // With `follow_rows` the slots have their rows already.
        let mut events = Vec::new();
        if self.next_rows.is_none() {
            for (slot_idx, row_opt) in self.slot_to_row.iter_mut().enumerate() {
                if let Some(r) = *row_opt {
                    self.row_to_slot.remove(&r);
                    *row_opt = None;
                    events.push(SlotEvent::Unbind { slot_index: slot_idx });
                }
            }
            self.row_to_slot.clear();
        }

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
            return self.heights.row_window(dist_bottom_start, dist_bottom_end, self.overscan);
        }
        let total = self.total_content_len();
        let top_pad = if self.align_to_end && total < viewport_len {
            (viewport_len - total).max(0.0)
        } else {
            0.0
        };
        let rel_start = (self.scroll_offset - top_pad).max(0.0);
        let rel_end = (self.scroll_offset + viewport_len - top_pad).max(0.0);
        if rel_end <= 0.0 {
            return (0, self.overscan.min(self.item_count));
        }
        self.heights.row_window(rel_start, rel_end, self.overscan)
    }

    pub fn rebind_window(&mut self, viewport_len: f32) -> Vec<SlotEvent> {
        let mut events = Vec::new();
        if self.slot_to_row.is_empty() || self.next_rows.is_some() {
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

    pub(crate) fn viewport_len(&self, w: f32, h: f32) -> f32 {
        if self.horizontal { w } else { h }
    }

    pub(crate) fn scroll_xy(&self) -> (f32, f32) {
        if self.horizontal { (self.scroll_offset, 0.) } else { (0., self.scroll_offset) }
    }

    /// Content-space origin `(x, y)` (before subtracting `scroll_offset`) for a bound slot.
    /// Reported directly to `bake-core` via `set_list_slot_layout`.
    pub fn slot_content_offset(&self, slot_index: usize, viewport_len: f32) -> Option<(f32, f32)> {
        self.slot_placement(slot_index, viewport_len).map(|(_, offset)| offset)
    }

    pub(crate) fn slot_placement(&self, slot: usize, viewport_len: f32) -> Option<(usize, (f32, f32))> {
        let row = self.slot_to_row.get(slot).copied().flatten()?;
        let pos = self.row_content_offset(row, viewport_len);
        Some((row, if self.horizontal { (pos, 0.) } else { (0., pos) }))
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
mod tests;
