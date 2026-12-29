//! Empty-row slot allocation for `GpuiVirtualListState`.
//! Keeps collapsed (0-height) sections near the viewport bounded by the available slot pool.

use bake_core::list_empty_rows::{EmptyRun, ListPlace};
use bake_core::style_keys::{LIST_NEWS_ASK, LIST_NEWS_STOP};

use super::{EDGE, GpuiVirtualListState};

impl GpuiVirtualListState {
    /// The `LIST_NEWS_*` to bind `LIST_ASKS_FOR_ITEMS` to, each one once.
    pub(crate) fn news_of_empty_rows(&mut self) -> impl Iterator<Item = u32> + use<> {
        let asks = if self.asks_for_items {
            LIST_NEWS_ASK
        } else {
            LIST_NEWS_STOP
        };
        let asks = (self.asks_for_items != self.asked_for_items).then_some(asks);
        self.asked_for_items = self.asks_for_items;
        asks.into_iter()
    }

    /// Finds the empty rows that get one of the slots which the rows with a height in `start..end` leave.
    pub(super) fn choose_empty_rows(&mut self, start: usize, end: usize, viewport_len: f32) {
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
            let to = (from..end)
                .find(|&row| self.row_height(row) > 0.0)
                .unwrap_or(end);
            empty.runs.push(place.run(
                from as u32,
                to as u32,
                self.row_content_offset(from, viewport_len),
            ));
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
        self.runs_without_slot
            .extend(empty.rows.iter().take(near).skip(limit));
        empty.rows.truncate(limit);
        self.asks_for_items |= self.heights.empty_rows() > empty.rows.len();
        self.empty = empty;
    }

    /// The runs outside `start..end` with a row to measure again, up to a viewport away. They may have a height
    /// before the reader is there: a scroll that goes over them in one frame would never show their rows.
    fn add_waiting_runs(
        &self,
        place: ListPlace,
        start: usize,
        end: usize,
        runs: &mut Vec<EmptyRun>,
    ) {
        let empty = |row: &usize| self.row_height(*row) == 0.0;
        let mut add = |from: usize, to: usize| {
            if (from..to).any(|row| self.heights.waits(row)) {
                runs.push(place.run(
                    from as u32,
                    to as u32,
                    self.row_content_offset(from, place.viewport),
                ));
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
            let to = (from..self.item_count)
                .find(|row| !empty(row))
                .unwrap_or(self.item_count);
            add(from, to);
            from = to + 1;
            left -= self.row_height(to);
        }
    }
}
