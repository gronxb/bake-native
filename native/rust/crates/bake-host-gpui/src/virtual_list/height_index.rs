use bake_core::list_place::{RowEdit, move_with_rows};

/// Fenwick tree (Binary Indexed Tree) storing per-row height deltas from `default_height`.
/// Provides O(log N) prefix sums, O(log N) height updates, and O(log^2 N) offset lookup.
#[derive(Debug, Clone)]
pub struct HeightIndex {
    default_height: f32,
    count: usize,
    deltas: Vec<f32>,
    /// With a height of 0 and not measured, a row is to be measured again.
    measured: Vec<bool>,
    bit: Vec<f32>,
    empty_rows: usize,
    /// The empty rows that are to be measured again.
    waiting_rows: usize,
}

impl HeightIndex {
    pub fn new(count: usize, default_height: f32) -> Self {
        let dh = default_height.max(1.0);
        Self {
            default_height: dh,
            count,
            // Fixed-size lists need no per-row storage.
            deltas: Vec::new(),
            measured: Vec::new(),
            bit: Vec::new(),
            empty_rows: 0,
            waiting_rows: 0,
        }
    }

    #[inline]
    pub fn len(&self) -> usize {
        self.count
    }

    #[inline]
    pub fn row_height(&self, row: usize) -> f32 {
        let delta = self.deltas.get(row).copied().unwrap_or(0.0);
        self.default_height + delta
    }

    pub fn prefix_sum(&self, end: usize) -> f32 {
        let clamped = end.min(self.count);
        let mut idx = if self.deltas.is_empty() { 0 } else { clamped };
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

    /// Update row `row`'s measured height. Returns `Some(delta)` if it changed by > 0.5px, or got empty, or was.
    pub fn set_measured(&mut self, row: usize, height: f32) -> Option<f32> {
        if row >= self.count || !height.is_finite() {
            return None;
        }
        let next_h = height.max(0.0);
        let cur_h = self.row_height(row);
        let diff = next_h - cur_h;
        if self.deltas.is_empty() {
            self.deltas.resize(self.count, 0.0);
            self.measured.resize(self.count, false);
            self.bit.resize(self.count + 1, 0.0);
        }
        self.waiting_rows -= usize::from(self.waits(row));
        // Also a height equal to the default is a measured one.
        self.measured[row] = true;
        if diff.abs() <= 0.5 && (next_h == 0.0) == (cur_h == 0.0) {
            return None;
        }
        self.empty_rows = self.empty_rows + usize::from(next_h == 0.0) - usize::from(cur_h == 0.0);
        self.deltas[row] = next_h - self.default_height;
        self.bit_add(row + 1, diff);
        Some(diff)
    }

    /// Whether `row` has shown its own height already.
    pub fn is_measured(&self, row: usize) -> bool {
        self.measured.get(row).copied().unwrap_or(false)
    }

    /// How many rows are 0 high.
    pub fn empty_rows(&self) -> usize {
        self.empty_rows
    }

    /// Whether `row` is 0 high and to be measured again.
    pub fn waits(&self, row: usize) -> bool {
        self.row_height(row) == 0.0 && !self.is_measured(row)
    }

    /// How many rows are 0 high and to be measured again.
    pub fn waiting_rows(&self) -> usize {
        self.waiting_rows
    }

    /// The empty `row` may have a height now. It stays empty until it is measured.
    pub fn measure_again(&mut self, row: usize) {
        if self.row_height(row) == 0.0 && self.is_measured(row) {
            self.measured[row] = false;
            self.waiting_rows += 1;
        }
    }

    /// Move the measured heights with their rows. New rows have the default height.
    pub fn apply_edits(&mut self, edits: &[RowEdit], new_count: usize) {
        self.count = new_count;
        if self.measured.is_empty() {
            return;
        }
        self.deltas = move_with_rows(&self.deltas, edits, 0.0, new_count);
        self.measured = move_with_rows(&self.measured, edits, false, new_count);
        self.rebuild_bit();
    }

    /// Resize item count / default height. In a `dynamic` list a measured row keeps its height.
    pub fn resize(&mut self, new_count: usize, new_default_height: f32, dynamic: bool) {
        let dh = new_default_height.max(1.0);
        let old = self.default_height;
        if !dynamic || new_count == 0 {
            *self = Self::new(new_count, dh);
        } else if self.count != new_count || (dh - old).abs() > 0.01 {
            self.count = new_count;
            self.default_height = dh;
            if !self.deltas.is_empty() {
                // An empty row that is to be measured again is still empty.
                for (delta, known) in self.deltas.iter_mut().zip(&self.measured) {
                    if *known || *delta != 0.0 {
                        *delta = old + *delta - dh;
                    }
                }
                self.deltas.resize(new_count, 0.0);
                self.measured.resize(new_count, false);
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

    /// Half-open row window including the row at the trailing edge and overscan.
    pub(super) fn row_window(&self, start: f32, end: f32, overscan: usize) -> (usize, usize) {
        let first = self.row_at_offset(start);
        let last = (self.row_at_offset(end) + 1).min(self.count);
        if self.empty_rows > 0 {
            return self.window_with_empty_rows(first, last, overscan);
        }
        (
            first.saturating_sub(overscan),
            last.saturating_add(overscan).min(self.count),
        )
    }

    /// Rows without a height do not count as overscan.
    fn window_with_empty_rows(&self, mut first: usize, mut last: usize, overscan: usize) -> (usize, usize) {
        let with_height = |row: usize| usize::from(self.row_height(row) > 0.0);
        let mut left = overscan;
        while first > 0 && left > 0 {
            first -= 1;
            left -= with_height(first);
        }
        left = overscan;
        while last < self.count && left > 0 {
            left -= with_height(last);
            last += 1;
        }
        (first, last)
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
        self.empty_rows = self.deltas.iter().filter(|&&delta| self.default_height + delta == 0.0).count();
        self.waiting_rows = (0..self.count).filter(|&row| self.waits(row)).count();
        for i in 1..=self.count {
            self.bit[i] += self.deltas[i - 1];
            let parent = i + (i & i.wrapping_neg());
            if parent <= self.count {
                self.bit[parent] += self.bit[i];
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn height_index_prefix_sum_update_and_lookup() {
        let mut hi = HeightIndex::new(5, 50.0);
        assert!(hi.deltas.is_empty() && hi.bit.is_empty());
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

        hi.resize(0, 50., true);
        hi.resize(5, 50., true);
        assert_eq!(hi.total_height(), 250.);
        assert_eq!(hi.set_measured(4, 60.), Some(10.));
        assert_eq!(hi.total_height(), 260.);
    }

    #[test]
    fn million_fixed_rows_need_no_per_row_allocation() {
        let heights = HeightIndex::new(1_000_000, 10.0);
        assert_eq!(heights.row_window(0.0, 10.0, 2), (0, 4));
        assert_eq!(
            heights.row_window(9_999_980.0, 10_000_000.0, 2),
            (999_996, 1_000_000)
        );
        assert_eq!(
            heights.row_window(20.0, 30.0, usize::MAX),
            (0, heights.len())
        );
        assert_eq!(heights.deltas.capacity() + heights.measured.capacity() + heights.bit.capacity(), 0);
    }

    #[test]
    fn the_waiting_rows_are_the_empty_ones_to_measure_again() {
        let mut heights = HeightIndex::new(4, 10.0);
        (0..3).for_each(|row| _ = heights.set_measured(row, 0.0));
        assert_eq!((heights.empty_rows(), heights.waiting_rows()), (3, 0));
        for row in [0, 1, 1, 2, 3, 9] {
            heights.measure_again(row);
        }
        assert_eq!(heights.waiting_rows(), 3, "row 3 has a height");
        heights.set_measured(0, 0.0);
        heights.set_measured(1, 20.0);
        assert_eq!((heights.empty_rows(), heights.waiting_rows()), (2, 1));
        heights.apply_edits(&[RowEdit { at: 0, removed: 0, added: 1 }], 5);
        assert_eq!((heights.empty_rows(), heights.waiting_rows(), heights.waits(3)), (2, 1, true));
        heights.apply_edits(&[RowEdit { at: 3, removed: 1, added: 0 }], 4);
        assert_eq!((heights.empty_rows(), heights.waiting_rows()), (1, 0));
    }

    #[test]
    fn measured_rows_keep_their_heights_when_the_app_says_another_one() {
        let mut heights = HeightIndex::new(5, 40.0);
        for (row, height) in [(0, 40.0), (1, 60.0), (2, 0.0), (3, 0.0)] {
            heights.set_measured(row, height);
        }
        heights.measure_again(3);
        heights.resize(6, 30.0, true);
        assert_eq!((0..6).map(|row| heights.row_height(row)).collect::<Vec<_>>(), [40.0, 60.0, 0.0, 0.0, 30.0, 30.0]);
        assert_eq!((heights.total_height(), heights.empty_rows(), heights.waiting_rows()), (160.0, 2, 1));
        heights.resize(6, 20.0, false);
        assert_eq!(heights.total_height(), 120.0, "a list of fixed rows has the height that the app says");
    }

    #[test]
    fn a_row_that_gets_empty_or_grows_by_half_a_pixel_has_another_height() {
        let mut heights = HeightIndex::new(3, 40.0);
        heights.set_measured(1, 0.0);
        assert_eq!((heights.set_measured(1, 0.5), heights.empty_rows()), (Some(0.5), 0));
        assert_eq!((heights.set_measured(1, 0.0), heights.empty_rows()), (Some(-0.5), 1));
        assert_eq!(heights.set_measured(2, 40.5), None, "half a pixel alone is no change");
    }

    #[test]
    fn edits_and_truncation_preserve_only_surviving_measurements() {
        let mut heights = HeightIndex::new(3, 10.0);
        heights.set_measured(0, 12.5);
        heights.set_measured(2, 18.0);
        heights.apply_edits(&[RowEdit { at: 0, removed: 0, added: 2 }], 5);
        heights.resize(4, 10.0, true);
        heights.resize(5, 10.0, true);
        assert_eq!(heights.total_height(), 52.5);
        assert_eq!(heights.row_window(20.0, 32.5, 0), (2, 4));
        assert_eq!(heights.set_measured(5, 20.0), None);
        assert_eq!(heights.set_measured(1, f32::NAN), None);

        // Rows [10, 10, 12.5, 10, 10]: the measured row leaves, and one comes behind the first.
        assert!(heights.is_measured(2));
        heights.apply_edits(
            &[RowEdit { at: 1, removed: 0, added: 1 }, RowEdit { at: 2, removed: 1, added: 0 }],
            5,
        );
        assert!((0..5).all(|row| !heights.is_measured(row)));
        assert_eq!(heights.total_height(), 50.0);
    }
}
