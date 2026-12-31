//! Data indices that actually intersect the list viewport. Slot order changes on recycling.
use super::GpuiVirtualListState;

impl GpuiVirtualListState {
    pub(crate) fn changed_visible_rows(&mut self, viewport: f32) -> Option<&[usize]> {
        if viewport <= 0.0 {
            return None;
        }
        let mut rows = std::mem::take(&mut self.visible_scratch);
        rows.clear();
        rows.extend(self.slot_to_row.iter().flatten().copied().filter(|&row| {
            let top = self.row_content_offset(row, viewport);
            let height = self.row_height(row);
            height > 0.0 && top < self.scroll_offset + viewport && top + height > self.scroll_offset
        }));
        rows.sort_unstable();
        if self.last_visible.as_ref() == Some(&rows) {
            self.visible_scratch = rows;
            return None;
        }
        self.visible_scratch = self.last_visible.replace(rows).unwrap_or_default();
        self.last_visible.as_deref()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::virtual_list::GpuiListConfig;

    #[test]
    fn resize_and_measurement_respect_empty_rows_and_exact_edges() {
        let mut list = GpuiVirtualListState::new_with_config(
            GpuiListConfig {
                item_count: 6,
                item_height: 60.,
                dynamic_height: true,
                ..Default::default()
            },
            6,
        );
        list.scroll_to(0., 120.);
        assert_eq!(list.changed_visible_rows(0.), None);
        assert_eq!(list.changed_visible_rows(120.), Some(&[0, 1][..]));
        list.update_measured_size(1, 0., 120.);
        assert_eq!(list.changed_visible_rows(120.), Some(&[0, 2][..]));
        assert_eq!(list.changed_visible_rows(120.5), Some(&[0, 2, 3][..]));
        assert_eq!(list.changed_visible_rows(125.), None);
    }

    #[test]
    fn masonry_view_can_be_non_contiguous() {
        let mut list = GpuiVirtualListState::new_with_config(
            GpuiListConfig {
                item_count: 8,
                item_height: 60.,
                dynamic_height: true,
                masonry: true,
                num_columns: 2,
                ..Default::default()
            },
            8,
        );
        list.update_measured_size(0, 150., 120.);
        list.scroll_to(100., 120.);
        // In [100, 220) the left column shows 0, 4 and the first 10px of 6.
        // The right column shows 2, 3 and 5.
        assert_eq!(
            list.changed_visible_rows(120.),
            Some(&[0, 2, 3, 4, 5, 6][..])
        );
    }

    #[test]
    fn inverted_rows_are_in_data_order_even_after_recycling() {
        let mut list = GpuiVirtualListState::new_with_config(
            GpuiListConfig {
                item_count: 40,
                item_height: 50.,
                inverted: true,
                ..Default::default()
            },
            10,
        );
        list.scroll_to(0., 100.);
        assert_eq!(list.changed_visible_rows(100.), Some(&[38, 39][..]));
        list.scroll_to(545., 100.);
        assert_eq!(list.changed_visible_rows(100.), Some(&[27, 28, 29][..]));
    }
}
