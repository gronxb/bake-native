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

use bake_core::list_place::{Keep, RowsCommand, row_after_edits, rows_change_between};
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
    pub last_logged_view: f32,
    /// The last change of the rows that this list has, `None` before it looked.
    pub last_rows_seq: Option<u32>,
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
    /// The app scrolled to an offset or a row: the upper edge holds, also in a `stickyToBottom` list. That
    /// ends when the reader scrolls, and when rows came or went between the row there and the one that
    /// keeps its place.
    holds_top: bool,
    /// The row of a `scrollToIndex` that an end of the content limited, or that came before the list had a size.
    /// It ends when the rows in view have their height.
    scroll_goal: Option<usize>,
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
            last_logged_view: 0.0,
            last_rows_seq: None,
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
            holds_top: false,
            scroll_goal: None,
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
        if cfg.item_count != self.item_count {
            self.log(viewport_len, &format!("count {} -> {}, estimate {}", self.item_count, cfg.item_count, cfg.item_height));
        }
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

        if self.item_count != old_count {
            self.scroll_goal = None;
        }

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
        } else if self.inverted && self.item_count != old_count && !self.is_pinned_to_bottom && viewport_len > 0.0 {
            // Older rows came or went above the screen: an inverted list counts from its end.
            let added = new_content_len - old_content_len;
            self.scroll_offset = (self.scroll_offset + added).clamp(0.0, new_max);
        } else if let Some(goal) = self.scroll_goal
            && viewport_len > 0.0
            && !(self.sticky_to_bottom && self.is_pinned_to_bottom)
        {
            events.extend(self.scroll_to_index(goal, viewport_len));
        } else {
            self.scroll_offset = self.scroll_offset.clamp(0.0, new_max);
        }

        if viewport_len > 0.0 {
            events.extend(self.rebind_window(viewport_len));
        }
        events
    }

    /// Rows came or went. The heights go with their rows, and the row that the core chose keeps its
    /// place. `item_count` is the new number of rows, so `sync_config_with_viewport` sees no change.
    pub fn apply_rows(&mut self, rows: &RowsCommand, item_count: usize, viewport_len: f32) -> Vec<SlotEvent> {
        self.log(viewport_len, &format!("rows {:?}, count {} -> {item_count}", rows.edits, self.item_count));
        let distance = match rows.keep {
            Keep::Row { old, .. } => self.row_content_offset(old as usize, viewport_len) - self.scroll_offset,
            _ => 0.0,
        };
        if self.holds_top {
            let upper = self.scroll_offset - self.row_content_offset(0, viewport_len) + 0.5;
            let upper = self.heights.row_at_offset(upper) as u32;
            self.holds_top = match rows.keep {
                Keep::Row { old, .. } => !rows_change_between(&rows.edits, upper, old),
                _ => false,
            };
        }
        // `sync_config_with_viewport` scrolls to the new place of the goal.
        let follows_end = self.sticky_to_bottom && self.is_pinned_to_bottom;
        self.scroll_goal = self
            .scroll_goal
            .filter(|_| !follows_end)
            .and_then(|row| row_after_edits(&rows.edits, row as u32))
            .map(|row| row as usize);
        self.heights.apply_edits(&rows.edits, item_count);
        self.item_count = item_count;

        // Every slot shows another row, or its row has another index: JavaScript hears of each one.
        let mut events = Vec::new();
        for (slot_index, row) in self.slot_to_row.iter_mut().enumerate() {
            if row.take().is_some() {
                events.push(SlotEvent::Unbind { slot_index });
            }
        }
        self.row_to_slot.clear();

        let new_max = self.max_scroll(viewport_len);
        let starts_at_end = self.inverted || self.sticky_to_bottom;
        self.scroll_offset = match rows.keep {
            _ if self.sticky_to_bottom && self.is_pinned_to_bottom => new_max,
            Keep::Start if starts_at_end => new_max,
            Keep::Start => 0.0,
            Keep::Row { new, .. } => self.row_content_offset(new as usize, viewport_len) - distance,
            Keep::Offset => self.scroll_offset,
        }
        .clamp(0.0, new_max);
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
        let row = index.min(self.item_count - 1);
        let target = self.offset_of_row(row, viewport_len);
        let events = self.scroll_to(target, viewport_len);
        let limited = (target - self.scroll_offset).abs() > 0.5;
        let waits = limited && self.dynamic_height && !self.rows_in_view_are_measured(viewport_len);
        if waits || viewport_len <= 0.0 {
            self.scroll_goal = Some(row);
        }
        events
    }

    /// Where `scrollToIndex` puts `row`, before the ends of the content limit it.
    fn offset_of_row(&self, row: usize, viewport_len: f32) -> f32 {
        let top = self.row_content_offset(row, viewport_len);
        if self.inverted { top + self.row_height(row) - viewport_len.max(0.0) } else { top }
    }

    fn rows_in_view_are_measured(&self, viewport_len: f32) -> bool {
        let (start, end) = self.window(viewport_len, 0);
        (start..end).all(|row| self.heights.is_measured(row))
    }

    /// PROBE, never merge: what moves the offset. To the file in `BAKE_LIST_LOG`, or to stderr.
    pub(crate) fn log(&self, viewport_len: f32, what: &str) {
        use std::io::Write;
        let ms = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() % 1_000_000);
        let heights: Vec<String> = (0..self.item_count.min(60))
            .map(|row| format!("{}{}", self.row_height(row).round(), if self.heights.is_measured(row) { "" } else { "?" }))
            .collect();
        let line = format!(
            "LIST {ms} {what} | offset {} content {} view {viewport_len} sticky {} pinned {} holds_top {} goal {:?} rows [{}]\n",
            self.scroll_offset, self.content_len(viewport_len), self.sticky_to_bottom, self.is_pinned_to_bottom, self.holds_top,
            self.scroll_goal, heights.join(" "),
        );
        match std::env::var_os("BAKE_LIST_LOG").and_then(|p| std::fs::OpenOptions::new().create(true).append(true).open(p).ok()) {
            Some(mut file) => drop(file.write_all(line.as_bytes())),
            None => eprint!("{line}"),
        }
    }

    /// Record a Taffy-measured size for `row` in dynamic-height mode and preserve the scroll anchor.
    /// Returns `true` when the row height changed by > 0.5px.
    pub fn update_measured_size(&mut self, row: usize, measured: f32, viewport_len: f32) -> bool {
        if !self.dynamic_height || row >= self.item_count || !measured.is_finite() || measured <= 0.0 {
            return false;
        }
        let pushes = self.pushes_content(row, viewport_len);
        let before = (self.row_height(row), self.heights.is_measured(row), self.row_content_offset(row, viewport_len));
        if (before.0 - measured).abs() > 0.5 {
            self.log(viewport_len, &format!("row {row} {} -> {measured}, measured before {}, top {}, pushes {pushes}", before.0, before.1, before.2));
        }
        let delta = self.heights.set_measured(row, measured);
        if let Some(delta) = delta {
            let new_max = self.max_scroll(viewport_len);
            let offset = if self.sticky_to_bottom && self.is_pinned_to_bottom {
                new_max
            } else if let Some(goal) = self.scroll_goal {
                self.offset_of_row(goal, viewport_len)
            } else if pushes {
                self.scroll_offset + delta
            } else {
                self.scroll_offset
            };
            self.scroll_offset = offset.clamp(0.0, new_max);
            self.log(viewport_len, "after the row");
        }
        // Also a height equal to the estimate may be the last one that the goal waits for.
        if self.scroll_goal.is_some() && self.rows_in_view_are_measured(viewport_len) {
            self.scroll_goal = None;
        }
        delta.is_some()
    }

    /// Whether the offset goes along with a new height of `row`, so that the rows in view stay.
    fn pushes_content(&self, row: usize, viewport_len: f32) -> bool {
        let top = self.row_content_offset(row, viewport_len);
        let bottom = top + self.row_height(row);
        // From its end a list holds lower edges. A row that the lower edge cuts grows below the reader.
        if self.inverted || (self.sticky_to_bottom && !self.holds_top) {
            return bottom <= self.scroll_offset + viewport_len.max(0.0) + 0.5;
        }
        // The estimate of a row was never on the screen, so its first height moves nothing below it.
        // A row that grows later keeps its own top, where it is the first one in view.
        top < self.scroll_offset && !(self.heights.is_measured(row) && bottom > self.scroll_offset)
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
        if (clamped - self.scroll_offset).abs() > 0.5 || (self.sticky_to_bottom && self.is_pinned_to_bottom) {
            self.log(viewport_len, &format!("scroll to {next_offset}, limited to {clamped}"));
        }
        self.scroll_offset = clamped;
        self.scroll_goal = None;
        self.holds_top = true;
        if self.sticky_to_bottom {
            self.is_pinned_to_bottom = self.is_at_bottom(viewport_len);
            self.initialized_sticky = true;
        } else if self.inverted {
            self.initialized_sticky = true;
        }
        self.rebind_window(viewport_len)
    }

    pub fn scroll_by(&mut self, delta: f32, viewport_len: f32) -> Vec<SlotEvent> {
        self.log(viewport_len, &format!("scroll by {delta}"));
        let events = self.scroll_to(self.scroll_offset + delta, viewport_len);
        self.holds_top = false;
        self.log(viewport_len, "after the scroll");
        events
    }

    /// Like `scroll_by`, also reporting whether the clamped scroll offset actually moved.
    pub fn scroll_by_checked(&mut self, delta: f32, viewport_len: f32) -> (bool, Vec<SlotEvent>) {
        let prev = self.scroll_offset;
        let events = self.scroll_by(delta, viewport_len);
        let moved = (self.scroll_offset - prev).abs() > 1e-4;
        (moved, events)
    }

    pub fn visible_range(&self, viewport_len: f32) -> (usize, usize) {
        self.window(viewport_len, self.overscan)
    }

    fn window(&self, viewport_len: f32, overscan: usize) -> (usize, usize) {
        if self.item_count == 0 || viewport_len <= 0.0 {
            return (0, 0);
        }
        if self.inverted {
            let content = self.content_len(viewport_len);
            let dist_bottom_start = (content - (self.scroll_offset + viewport_len)).max(0.0);
            let dist_bottom_end = (content - self.scroll_offset).max(0.0);
            return self.heights.row_window(dist_bottom_start, dist_bottom_end, overscan);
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
            return (0, overscan.min(self.item_count));
        }
        self.heights.row_window(rel_start, rel_end, overscan)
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
