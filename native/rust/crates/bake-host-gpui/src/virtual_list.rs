//! GPUI native virtualized list controller (`Tag::List`).
//!
//! Supports both fixed-height lists and dynamic-height chat timelines (`estimatedItemHeight`,
//! `stickyToBottom`, `alignToEnd`, `inverted`). Coordinates are kept in a unified top-down
//! content space shared across Web, GPUI, iOS, and Android:
//! - The content is the rows with the padding of the list around them, and the viewport is its padding box.
//! - Normal (`!inverted`): `rowTop(i) = lead + prefixSum(i)` where `lead` is the padding, and with `alignToEnd`
//!   the free space of a list that is shorter than its viewport.
//! - Inverted (`inverted`): `rowTop(i) = contentLen - padding - prefixSum(i + 1)` so row `0` sits
//!   at the bottom (`scroll_offset == max_scroll`), older rows stack upward, and scroll anchor
//!   preservation uses the exact same invariant (`oldRowTop < scroll_offset => scroll_offset += delta`).

mod edges;
mod height_index;
mod slot_need;
pub use edges::ListEdges;
pub use height_index::HeightIndex;

use std::collections::HashMap;

use bake_core::list_empty_rows::{EmptyRows, EmptyRun, ListPlace};
use bake_core::list_goal::{self, Goal, Request, STICKY_BOTTOM_THRESHOLD};
use bake_core::list_place::{Keep, RowsCommand, rows_change_between};
use bake_core::style_keys::{
    BAKE_LIST_FLAG_ALIGN_END, BAKE_LIST_FLAG_DYNAMIC_HEIGHT, BAKE_LIST_FLAG_INVERTED,
    BAKE_LIST_FLAG_STICKY_BOTTOM, LIST_NEWS_ASK, LIST_NEWS_STOP,
};

/// The offsets of a desktop list are not rounded to pixels.
const EDGE: f32 = list_goal::view_edge(0.0);

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SlotEvent {
    Bind { slot_index: usize, row_pos: usize },
    Unbind { slot_index: usize },
}

#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct GpuiListConfig {
    pub item_count: usize,
    pub item_height: f32,
    pub horizontal: bool,
    pub dynamic_height: bool,
    pub sticky_to_bottom: bool,
    pub align_to_end: bool,
    pub inverted: bool,
    pub edges: ListEdges,
}

impl From<bake_host::ListConfig> for GpuiListConfig {
    fn from(cfg: bake_host::ListConfig) -> Self {
        let fields = Self::from_node_fields(cfg.item_count as usize, cfg.item_height, cfg.horizontal != 0, cfg.flags);
        Self { edges: ListEdges { padding: cfg.padding, border: cfg.border }, ..fields }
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
            edges: ListEdges::default(),
        }
    }

    /// The side of the scrollport along which a list with a box of `w` by `h` scrolls.
    pub(crate) fn viewport_len(&self, w: f32, h: f32) -> f32 {
        let (w, h) = self.edges.scrollport(w, h);
        if self.horizontal { w } else { h }
    }
}

#[derive(Debug, Clone)]
pub struct GpuiVirtualListState {
    pub scroll_offset: f32,
    pub last_synced_scroll: f32,
    /// The length of the view in the last sync, 0 before the list had one.
    last_viewport_len: f32,
    /// The last change of the rows that this list has, `None` before it looked.
    pub last_rows_seq: Option<u32>,
    /// The last change of the items that this list has, `None` before it looked.
    pub last_items_seq: Option<u32>,
    pub last_scroll_index_seq: u32,
    pub item_count: usize,
    pub item_height: f32,
    pub horizontal: bool,
    pub dynamic_height: bool,
    pub sticky_to_bottom: bool,
    pub align_to_end: bool,
    pub inverted: bool,
    edges: ListEdges,
    pub is_pinned_to_bottom: bool,
    pub overscan: usize,
    /// Maps slot_index -> currently bound row index (`None` if unbound/recycled).
    pub slot_to_row: Vec<Option<usize>>,
    /// Maps row index -> slot_index currently displaying it.
    pub row_to_slot: HashMap<usize, usize>,
    heights: HeightIndex,
    /// The empty rows that get a slot. It keeps its memory for the next frame.
    empty: EmptyRows,
    /// An empty row that is to be measured again has no slot.
    empty_row_waits: bool,
    /// An empty row has no slot, so JavaScript has to say when it gets another item.
    pub(crate) asks_for_items: bool,
    /// JavaScript heard that.
    asked_for_items: bool,
    /// One row of each empty run near the screen that has no slot.
    runs_without_slot: Vec<u32>,
    slot_need: bake_core::list_slot_need::SlotNeed,
    initialized_sticky: bool,
    /// The app scrolled to an offset or a row: the upper edge holds, also in a `stickyToBottom` list. That
    /// ends when the reader scrolls, and when rows came or went between the row there and the one that
    /// keeps its place.
    holds_top: bool,
    /// Where a scroll of the app goes on to ([`list_goal`]).
    goal: Goal,
    /// There is no JavaScript yet: it draws row `i` in slot `i` when it starts.
    unheard: bool,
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
                edges: ListEdges::default(),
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
            last_viewport_len: 0.0,
            last_rows_seq: None,
            last_items_seq: None,
            last_scroll_index_seq: 0,
            item_count: cfg.item_count,
            item_height,
            horizontal: cfg.horizontal,
            dynamic_height: cfg.dynamic_height,
            sticky_to_bottom: cfg.sticky_to_bottom,
            align_to_end: cfg.align_to_end,
            inverted: cfg.inverted,
            edges: cfg.edges,
            is_pinned_to_bottom: cfg.sticky_to_bottom,
            overscan: 2,
            slot_to_row,
            row_to_slot,
            heights: HeightIndex::new(cfg.item_count, item_height),
            empty: EmptyRows::default(),
            empty_row_waits: false,
            asks_for_items: false,
            asked_for_items: false,
            runs_without_slot: Vec::new(),
            slot_need: Default::default(),
            initialized_sticky: false,
            holds_top: false,
            goal: Goal::None,
            unheard: false,
        }
    }

    /// What JavaScript hears of `events`: nothing before it runs, and then each slot that has another row than
    /// JavaScript draws there.
    pub(crate) fn events_for_javascript(&mut self, events: Vec<SlotEvent>, runs: bool) -> Vec<SlotEvent> {
        if !runs {
            self.unheard = true;
            return Vec::new();
        }
        if !std::mem::take(&mut self.unheard) {
            return events;
        }
        let slots = self.slot_to_row.iter().enumerate();
        slots
            .filter_map(|(slot_index, row)| match *row {
                Some(row_pos) if row_pos == slot_index => None,
                Some(row_pos) => Some(SlotEvent::Bind { slot_index, row_pos }),
                None => Some(SlotEvent::Unbind { slot_index }),
            })
            .collect()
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
        self.set_edges(cfg.edges, viewport_len);
        let old_count = self.item_count;
        let old_content_len = self.content_len(viewport_len);
        let was_sticky = self.sticky_to_bottom;
        let was_inverted = self.inverted;
        let new_view = std::mem::replace(&mut self.last_viewport_len, viewport_len) != viewport_len;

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
            self.goal = Goal::None;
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
            events.extend(self.add_slots(pool_size));
        }

        // Update height index while preserving measured heights in dynamic mode.
        self.heights.resize(self.item_count, self.item_height, self.dynamic_height);

        if self.item_count != old_count {
            self.goal = list_goal::after_rows(self.goal, &[], self.item_count as u32, false);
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
        } else if self.sticky_to_bottom && self.is_pinned_to_bottom && (self.item_count > old_count || new_view) {
            // New rows or another view while pinned: go to the new end at once.
            self.scroll_offset = new_max;
        } else if viewport_len > 0.0
            && let Some((request, target)) = self.target_of_goal(viewport_len)
        {
            events.extend(self.go(request, target, viewport_len));
        } else if self.inverted && self.item_count != old_count && !self.is_pinned_to_bottom && viewport_len > 0.0 {
            // Older rows came or went above the screen: an inverted list counts from its end.
            let added = new_content_len - old_content_len;
            self.scroll_offset = (self.scroll_offset + added).clamp(0.0, new_max);
        } else {
            self.scroll_offset = self.scroll_offset.clamp(0.0, new_max);
        }

        if viewport_len > 0.0 {
            events.extend(self.rebind_window(viewport_len));
        }
        events
    }

    /// The offset stays when the padding changes, so the rows move (CSSOM View). A list that follows its end goes with it.
    pub fn set_edges(&mut self, edges: ListEdges, viewport_len: f32) {
        if self.edges == edges {
            return;
        }
        self.edges = edges;
        if viewport_len > 0.0 && self.item_count > 0 {
            let end = self.max_scroll(viewport_len);
            let follows = self.sticky_to_bottom && self.is_pinned_to_bottom;
            self.scroll_offset = if follows { end } else { self.scroll_offset.clamp(0.0, end) };
        }
    }

    /// Rows came or went. The heights go with their rows, and the row that the core chose keeps its
    /// place. It chose by the flags of `cfg`, which has the new number of rows too, so `sync_config_with_viewport`
    /// sees no change of that.
    pub fn apply_rows(&mut self, rows: &RowsCommand, cfg: GpuiListConfig, viewport_len: f32) -> Vec<SlotEvent> {
        self.is_pinned_to_bottom &= cfg.sticky_to_bottom;
        self.set_edges(cfg.edges, viewport_len);
        let distance = match rows.keep {
            Keep::Row { old, .. } => self.row_content_offset(old as usize, viewport_len) - self.scroll_offset,
            _ => 0.0,
        };
        if self.holds_top {
            let upper = self.scroll_offset - self.row_content_offset(0, viewport_len) + EDGE;
            let upper = self.heights.row_at_offset(upper) as u32;
            self.holds_top = match rows.keep {
                Keep::Row { old, .. } => !rows_change_between(&rows.edits, upper, old),
                _ => false,
            };
        }
        // `sync_config_with_viewport` scrolls to the new place of the goal.
        let stays_at_start = rows.keep == Keep::Start && viewport_len > 0.0;
        self.goal = list_goal::after_rows(self.goal, &rows.edits, cfg.item_count as u32, stays_at_start);
        self.heights.apply_edits(&rows.edits, cfg.item_count);
        self.item_count = cfg.item_count;

        // Every slot shows another row, or its row has another index: JavaScript hears of each one.
        let mut events = Vec::new();
        for (slot_index, row) in self.slot_to_row.iter_mut().enumerate() {
            if row.take().is_some() {
                events.push(SlotEvent::Unbind { slot_index });
            }
        }
        self.row_to_slot.clear();

        let new_max = self.max_scroll(viewport_len);
        let starts_at_end = cfg.inverted || cfg.sticky_to_bottom;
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
        self.go(Request::Row(row as u32), self.offset_of_row(row, viewport_len), viewport_len)
    }

    pub fn scroll_to_end(&mut self, viewport_len: f32) -> Vec<SlotEvent> {
        if self.item_count == 0 {
            return Vec::new();
        }
        self.go(Request::End, self.max_scroll(viewport_len), viewport_len)
    }

    /// Where the goal is with the heights known now.
    fn target_of_goal(&self, viewport_len: f32) -> Option<(Request, f32)> {
        match self.goal {
            Goal::None => None,
            Goal::Row(row) => Some((Request::Row(row), self.offset_of_row(row as usize, viewport_len))),
            Goal::End => Some((Request::End, self.max_scroll(viewport_len))),
        }
    }

    /// Scrolls to `target`, as near as the ends of the content let it, and binds the slots again.
    fn go(&mut self, request: Request, target: f32, viewport_len: f32) -> Vec<SlotEvent> {
        let end = self.max_scroll(viewport_len);
        let started = list_goal::start(request, self.sticky_to_bottom, target, end);
        self.goal = started.goal;
        self.scroll_offset = target.clamp(0.0, end);
        self.holds_top = true;
        self.is_pinned_to_bottom = started.pins;
        self.initialized_sticky |= self.sticky_to_bottom || self.inverted;
        self.end_goal_when_there(viewport_len);
        self.rebind_window(viewport_len)
    }

    fn end_goal_when_there(&mut self, viewport_len: f32) {
        if self.goal != Goal::None
            && list_goal::is_over(self.goal, false, viewport_len, self.rows_in_view_are_measured(viewport_len))
        {
            self.goal = Goal::None;
        }
    }

    /// Where `scrollToIndex` puts `row`, before the ends of the content limit it.
    fn offset_of_row(&self, row: usize, viewport_len: f32) -> f32 {
        let top = self.row_content_offset(row, viewport_len);
        if self.inverted { top + self.row_height(row) - viewport_len.max(0.0) } else { top }
    }

    fn rows_in_view_are_measured(&self, viewport_len: f32) -> bool {
        if !self.dynamic_height {
            return true;
        }
        let (start, end) = self.window(viewport_len, 0);
        // The window has the empty rows at one edge alone.
        let start = (0..start).rev().take_while(|&row| self.row_height(row) == 0.0).last().unwrap_or(start);
        (start..end).all(|row| self.heights.is_measured(row))
    }

    /// Record a Taffy-measured size for `row` in dynamic-height mode and preserve the scroll anchor.
    /// Returns `true` when the slots have to be bound again: the row height changed by > 0.5px, or the row
    /// was measured again and others wait for a slot.
    pub fn update_measured_size(&mut self, row: usize, measured: f32, viewport_len: f32) -> bool {
        if !self.dynamic_height || row >= self.item_count || !measured.is_finite() || measured < 0.0 {
            return false;
        }
        let pushes = self.pushes_content(row, viewport_len);
        let was_empty = self.row_height(row) == 0.0;
        let was_asked_again = self.heights.waits(row);
        let delta = self.heights.set_measured(row, measured);
        if was_empty && delta.is_some() {
            self.measure_run_again(row);
        }
        if let Some(delta) = delta {
            let new_max = self.max_scroll(viewport_len);
            let offset = if self.sticky_to_bottom && self.is_pinned_to_bottom {
                new_max
            } else if let Some((_, target)) = self.target_of_goal(viewport_len) {
                target
            } else if pushes {
                self.scroll_offset + delta
            } else {
                self.scroll_offset
            };
            self.scroll_offset = offset.clamp(0.0, new_max);
        }
        // Also a height equal to the estimate may be the last one that the goal waits for.
        self.end_goal_when_there(viewport_len);
        delta.is_some() || (was_asked_again && self.empty_row_waits)
    }

    /// The empty row `row` grew: the empty rows next to it that have no slot may have grown with it.
    fn measure_run_again(&mut self, row: usize) {
        let empty = |row: &usize| self.row_height(*row) == 0.0;
        let above = (0..row).rev().take_while(empty).last().unwrap_or(row);
        let below = (row + 1..self.item_count).take_while(empty).last().unwrap_or(row);
        for other in above..=below {
            if other != row && !self.row_to_slot.contains_key(&other) {
                self.heights.measure_again(other);
            }
        }
    }

    /// These rows got another item. An empty one that has no slot gets one, to be measured again.
    pub fn items_changed(&mut self, rows: std::ops::Range<u32>) {
        if self.heights.empty_rows() == 0 {
            return;
        }
        for row in rows.start as usize..self.item_count.min(rows.end as usize) {
            if self.row_height(row) == 0.0 && !self.row_to_slot.contains_key(&row) {
                self.heights.measure_again(row);
            }
        }
    }

    /// Whether the offset goes along with a new height of `row`, so that the rows in view stay.
    fn pushes_content(&self, row: usize, viewport_len: f32) -> bool {
        let top = self.row_content_offset(row, viewport_len);
        let bottom = top + self.row_height(row);
        // A row without a height at the edge where the list starts is not in view, unless the list is at its start.
        if self.row_height(row) == 0.0 {
            if self.inverted || (self.sticky_to_bottom && !self.holds_top) {
                let at_start = self.max_scroll(viewport_len) - self.scroll_offset <= 0.5;
                return at_start || bottom < self.scroll_offset + viewport_len.max(0.0) - EDGE;
            }
            return self.scroll_offset > 0.0 && top <= self.scroll_offset + EDGE;
        }
        // From its end a list holds lower edges. A row that the lower edge cuts grows below the reader.
        if self.inverted || (self.sticky_to_bottom && !self.holds_top) {
            return bottom <= self.scroll_offset + viewport_len.max(0.0) + EDGE;
        }
        // The estimate of a row was never on the screen, so its first height moves nothing below it.
        // A row that grows later keeps its own top, where it is the first one in view.
        top < self.scroll_offset && !(self.heights.is_measured(row) && bottom > self.scroll_offset + EDGE)
    }

    /// The rows with the padding around them.
    #[inline]
    pub fn total_content_len(&self) -> f32 {
        let (before, after) = self.edges.padding_along(self.horizontal);
        before + self.heights.total_height() + after
    }

    /// Where row 0 of a list that is not inverted starts: after the padding, and the free space of a short list at the end.
    fn lead(&self, viewport_len: f32) -> f32 {
        let free = if self.align_to_end { viewport_len - self.total_content_len() } else { 0.0 };
        self.edges.padding_along(self.horizontal).0 + free.max(0.0)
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

    /// `scrollWidth` and `scrollHeight` of a list with a box of `w` by `h`.
    pub fn content_extent(&self, w: f32, h: f32) -> (f32, f32) {
        let (w, h) = self.edges.scrollport(w, h);
        if self.horizontal {
            (self.content_len(w).max(w), h)
        } else {
            (w, self.content_len(h).max(h))
        }
    }

    pub fn max_scroll(&self, viewport_len: f32) -> f32 {
        (self.content_len(viewport_len) - viewport_len.max(0.0)).max(0.0)
    }

    pub fn is_at_bottom(&self, viewport_len: f32) -> bool {
        self.is_bottom(self.scroll_offset, viewport_len)
    }

    /// Whether `offset` is the end of the content, or near enough to it.
    pub(crate) fn is_bottom(&self, offset: f32, viewport_len: f32) -> bool {
        let ms = self.max_scroll(viewport_len);
        ms <= 0.5 || (ms - offset) <= STICKY_BOTTOM_THRESHOLD
    }

    #[inline]
    pub fn row_height(&self, row: usize) -> f32 {
        self.heights.row_height(row)
    }

    /// Top-down content-space main-axis origin of `row` (before subtracting `scroll_offset`).
    pub fn row_content_offset(&self, row: usize, viewport_len: f32) -> f32 {
        if self.inverted {
            (self.rows_end(viewport_len) - self.heights.prefix_sum(row + 1)).max(0.0)
        } else {
            self.lead(viewport_len) + self.heights.prefix_sum(row)
        }
    }

    /// Where the content of an inverted list ends before its padding.
    fn rows_end(&self, viewport_len: f32) -> f32 {
        self.content_len(viewport_len) - self.edges.padding_along(self.horizontal).1
    }

    /// Update scroll offset (clamped to `[0, max_scroll]`) and recycle any out-of-window slots
    /// to cover newly visible rows. Returns exact `(Bind | Unbind)` events to dispatch to JS.
    pub fn scroll_to(&mut self, next_offset: f32, viewport_len: f32) -> Vec<SlotEvent> {
        self.go(Request::Offset, next_offset, viewport_len)
    }

    pub fn scroll_by(&mut self, delta: f32, viewport_len: f32) -> Vec<SlotEvent> {
        let events = self.scroll_to(self.scroll_offset + delta, viewport_len);
        self.holds_top = false;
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
            let content = self.rows_end(viewport_len);
            let dist_bottom_start = (content - (self.scroll_offset + viewport_len)).max(0.0);
            let dist_bottom_end = (content - self.scroll_offset).max(0.0);
            return self.heights.row_window(dist_bottom_start, dist_bottom_end, overscan);
        }
        let lead = self.lead(viewport_len);
        let rel_start = (self.scroll_offset - lead).max(0.0);
        let rel_end = (self.scroll_offset + viewport_len - lead).max(0.0);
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
        let (start, end) = self.rows_for_slots(viewport_len);
        self.choose_empty_rows(start, end, viewport_len);
        let empty = &self.empty.rows;
        let shows = |row: usize| {
            let in_window = (start..end).contains(&row) && self.heights.row_height(row) > 0.0;
            in_window || empty.contains(&(row as u32))
        };

        // 1. Collect free/recyclable slots whose bound row is not shown.
        let mut free_slots = Vec::new();
        for (slot_idx, row_opt) in self.slot_to_row.iter_mut().enumerate() {
            match *row_opt {
                None => free_slots.push(slot_idx),
                Some(r) if !shows(r) => {
                    self.row_to_slot.remove(&r);
                    *row_opt = None;
                    free_slots.push(slot_idx);
                    events.push(SlotEvent::Unbind { slot_index: slot_idx });
                }
                _ => {}
            }
        }

        // 2. Assign free slots to any shown row not yet bound. `choose_empty_rows` leaves enough for rows with a height.
        let with_height = (start..end).filter(|&row| self.heights.row_height(row) > 0.0);
        for row in with_height.chain(empty.iter().map(|&row| row as usize)) {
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

    /// The `LIST_NEWS_*` to bind `LIST_ASKS_FOR_ITEMS` to, each one once.
    pub(crate) fn news_of_empty_rows(&mut self) -> impl Iterator<Item = u32> + use<> {
        let asks = if self.asks_for_items { LIST_NEWS_ASK } else { LIST_NEWS_STOP };
        let asks = (self.asks_for_items != self.asked_for_items).then_some(asks);
        self.asked_for_items = self.asks_for_items;
        asks.into_iter()
    }

    /// Finds the empty rows that get one of the slots which the rows with a height in `start..end` leave.
    fn choose_empty_rows(&mut self, start: usize, end: usize, viewport_len: f32) {
        self.empty_row_waits = false;
        self.runs_without_slot.clear();
        if self.heights.empty_rows() == 0 {
            self.asks_for_items = false;
            self.empty.rows.clear();
            return;
        }
        let place = ListPlace {
            offset: self.scroll_offset,
            viewport: viewport_len.max(0.0),
            max_scroll: self.max_scroll(viewport_len),
            inverted: self.inverted,
            edge: EDGE,
        };
        let (mut empty, mut from) = (std::mem::take(&mut self.empty), start);
        empty.runs.clear();
        let mut with_height = 0;
        while from < end {
            if self.row_height(from) > 0.0 {
                (from, with_height) = (from + 1, with_height + 1);
                continue;
            }
            let to = (from..end).find(|&row| self.row_height(row) > 0.0).unwrap_or(end);
            empty.runs.push(place.run(from as u32, to as u32, self.row_content_offset(from, viewport_len)));
            from = to;
        }
        let limit = self.slot_to_row.len().saturating_sub(with_height);
        let near = empty.runs.len();
        if self.heights.waiting_rows() > 0 {
            self.add_waiting_runs(place, start, end, &mut empty.runs);
        }
        let again = |row: u32| self.heights.waits(row as usize);
        empty.choose(again, limit);
        // The slots are what there is: a run too many has none.
        self.empty_row_waits = empty.waits || empty.rows.iter().skip(limit).any(|&row| again(row));
        // The first rows are one of each run, the nearest run first.
        self.runs_without_slot.extend(empty.rows.iter().take(near).skip(limit));
        empty.rows.truncate(limit);
        self.asks_for_items |= self.heights.empty_rows() > empty.rows.len();
        self.empty = empty;
    }

    /// The runs outside `start..end` with a row to measure again, up to a viewport away. They may have a height
    /// before the reader is there: a scroll that goes over them in one frame would never show their rows.
    fn add_waiting_runs(&self, place: ListPlace, start: usize, end: usize, runs: &mut Vec<EmptyRun>) {
        let empty = |row: &usize| self.row_height(*row) == 0.0;
        let mut add = |from: usize, to: usize| {
            if (from..to).any(|row| self.heights.waits(row)) {
                runs.push(place.run(from as u32, to as u32, self.row_content_offset(from, place.viewport)));
            }
        };
        let (mut to, mut left) = (start, place.viewport);
        while to > 0 && left > 0.0 {
            let from = (0..to).rev().take_while(empty).last().unwrap_or(to);
            add(from, to);
            to = from.saturating_sub(1);
            left -= self.row_height(to);
        }
        let (mut from, mut left) = (end, place.viewport);
        while from < self.item_count && left > 0.0 {
            let to = (from..self.item_count).find(|row| !empty(row)).unwrap_or(self.item_count);
            add(from, to);
            from = to + 1;
            left -= self.row_height(to);
        }
    }

    pub(crate) fn viewport_len(&self, w: f32, h: f32) -> f32 {
        let (w, h) = self.edges.scrollport(w, h);
        if self.horizontal { w } else { h }
    }

    pub(crate) fn edges(&self) -> &ListEdges {
        &self.edges
    }

    pub(crate) fn scroll_xy(&self) -> (f32, f32) {
        if self.horizontal { (self.scroll_offset, 0.) } else { (0., self.scroll_offset) }
    }

    /// Where a bound slot is at offset 0, `(x, y)` from the outer corner of the list.
    /// Reported directly to `bake-core` via `set_list_slot_layout`.
    pub fn slot_content_offset(&self, slot_index: usize, viewport_len: f32) -> Option<(f32, f32)> {
        self.slot_placement(slot_index, viewport_len).map(|(_, offset)| offset)
    }

    pub(crate) fn slot_placement(&self, slot: usize, viewport_len: f32) -> Option<(usize, (f32, f32))> {
        let row = self.slot_to_row.get(slot).copied().flatten()?;
        let pos = self.row_content_offset(row, viewport_len);
        Some((row, self.edges.place(pos, self.horizontal)))
    }

    /// Where a bound slot is now, from the outer corner of the list.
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
mod goal_tests;
#[cfg(test)]
mod padding_tests;
#[cfg(test)]
mod tests;
