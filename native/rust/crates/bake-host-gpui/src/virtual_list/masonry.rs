//! Thin GPUI slot-rebinding adapter over `bake_core::list_masonry::MasonryLayout`.
//! All masonry placement, column locking, gap math, and scroll anchoring live once in `bake-core`.

use std::collections::{HashMap, HashSet};

pub use bake_core::list_masonry::MasonryLayout;

use super::{EDGE, GpuiListConfig, GpuiVirtualListState, SlotEvent};

impl GpuiVirtualListState {
    pub(super) fn sync_masonry(
        &mut self,
        cfg: GpuiListConfig,
        viewport_len: f32,
        full_width: Option<&[i32]>,
        frames: impl Iterator<Item = (usize, f32)>,
    ) {
        if !cfg.masonry {
            self.masonry = None;
            self.last_full_width_rows = Box::default();
            return;
        }
        if let Some(layout) = &mut self.masonry {
            self.scroll_offset = layout.sync_config(
                self.item_count,
                self.item_height,
                self.dynamic_height,
                cfg.num_columns,
                cfg.column_gap,
                cfg.row_gap,
                self.scroll_offset,
                viewport_len,
                EDGE,
            );
        } else {
            self.masonry = Some(MasonryLayout::new(
                self.item_count,
                self.item_height,
                self.dynamic_height,
                cfg.num_columns,
                cfg.column_gap,
                cfg.row_gap,
            ));
        }
        if let Some(rows) = full_width {
            let layout = self.masonry.as_mut().unwrap();
            self.scroll_offset = layout.set_full_width_rows(rows, self.scroll_offset, viewport_len, EDGE);
        }
        // Taffy used the new column width. Consume its frames after the layout reset but
        // before resizing the pool or rebinding slots, while they still name the rendered rows.
        if self.dynamic_height && viewport_len > 0.0 {
            for (slot, size) in frames {
                if let Some(row) = self.slot_to_row.get(slot).copied().flatten() {
                    self.update_measured_size(row, size, viewport_len);
                }
            }
        }
    }
}

/// Like the linear list, reserve one slot per contiguous run of closed rows.
pub(super) fn rows_in_band(layout: &MasonryLayout, top: f32, bottom: f32) -> Vec<usize> {
    rows_with_padding(layout, top, bottom, 0.0)
}

fn rows_with_padding(layout: &MasonryLayout, top: f32, bottom: f32, pad: f32) -> Vec<usize> {
    let mut rows = layout.items_in_band((top - pad).max(0.0), bottom + pad);
    let mut next_in_run = None;
    rows.retain(|&row| {
        let closed = layout.item_height(row) == 0.0;
        // Consecutive row indices can fall in different columns. A collapsed
        // overscan row must not represent a run inside the viewport.
        let visible = closed && layout.item_top(row) > top && layout.item_top(row) <= bottom;
        let keep = !closed || next_in_run != Some((row, visible));
        next_in_run = closed.then_some((row + 1, visible));
        keep
    });
    rows
}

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
    let mut shown = rows_with_padding(masonry, scroll_offset, scroll_offset + viewport_len, pad);
    // A slot kept for overscan must never displace a card in the viewport.
    if shown.len() > slot_to_row.len() {
        shown.retain(|&row| {
            let top = masonry.item_top(row);
            let height = masonry.item_height(row);
            let end = scroll_offset + viewport_len;
            (top < end || (height == 0.0 && top == end)) && top + height > scroll_offset
        });
    }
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

#[cfg(test)]
mod tests {
    use super::super::{GpuiListConfig, GpuiVirtualListState, SlotEvent};

    fn dynamic_grid(columns: usize) -> GpuiListConfig {
        GpuiListConfig {
            item_count: 6,
            item_height: 50.0,
            dynamic_height: true,
            masonry: true,
            num_columns: columns,
            ..Default::default()
        }
    }

    #[test]
    fn span_changes_keep_the_scroll_target_at_the_top() {
        let cfg = GpuiListConfig { item_count: 40, ..dynamic_grid(2) };
        let mut list = GpuiVirtualListState::new_with_config(cfg, 12);
        list.scroll_to_index(12, 100.);
        assert_eq!(list.scroll_offset, 300.);
        for (rows, offset) in [(&[0, 1][..], 350.), (&[][..], 300.)] {
            list.sync_with_masonry_frames(cfg, 12, 100., Some(rows), std::iter::empty());
            assert_eq!(list.scroll_offset, offset);
            let slot = list.row_to_slot[&12];
            assert_eq!(list.slot_visual_offset_in_viewport(slot, 100.), Some((0., 0.)));
        }
    }

    #[test]
    fn spanning_rows_change_width_and_measurement_without_changing_the_count() {
        use bake_core::style_keys::{BAKE_LIST_COLUMNS_SHIFT, BAKE_LIST_FLAG_DYNAMIC_HEIGHT, BAKE_LIST_FLAG_MASONRY};
        use bake_core::tags::Tag;
        use bake_host::ListConfig;
        use crate::BakeDesktopHost;

        let mut host = BakeDesktopHost::new(408., 500., 1.);
        unsafe {
            let doc = host.document_mut();
            let list = doc.create_node(Tag::List);
            doc.set_attr(list, "style", Some("width:408px;height:500px"));
            doc.set_attr(list, "data-bake-list-full-width", Some("0:3"));
            let root = doc.root;
            doc.insert_node(root, list, std::ptr::null_mut());
            doc.set_list_config(list, &ListConfig {
                item_count: 5,
                item_height: 150.,
                horizontal: 0,
                flags: BAKE_LIST_FLAG_DYNAMIC_HEIGHT | BAKE_LIST_FLAG_MASONRY | (1 << BAKE_LIST_COLUMNS_SHIFT),
                column_gap: 8.,
                row_gap: 8.,
            });
            for h in [90, 100, 150, 70, 100] {
                let slot = doc.create_node(Tag::View);
                doc.set_attr(slot, "style", Some(&format!("height:{h}px")));
                doc.insert_node(list, slot, std::ptr::null_mut());
            }
            host.commit_current();
            let state = host.document_mut().host.list_slot((*list).view).unwrap().list.as_ref().unwrap();
            assert_eq!([0, 1, 2, 3, 4].map(|i| state.row_content_offset(i, 500.)), [0., 98., 98., 256., 334.]);
            assert_eq!(state.masonry_item_x_width(2, 408.), Some((208., 200.)));
            assert_eq!(state.masonry_item_x_width(3, 408.), Some((0., 408.)));
            assert_eq!(state.total_content_len(), 434.);
            assert_eq!(state.row_to_slot.len(), 5);

            let slot = (&(*list).children)[3];
            for (spans, width, height) in [(None, 200., 45.), (Some("3"), 408., 75.)] {
                let doc = host.document_mut();
                doc.set_attr(list, "data-bake-list-full-width", spans);
                doc.set_attr(slot, "style", Some(&format!("height:{height}px")));
                host.commit_current();
                let state = host.document_mut().host.list_slot((*list).view).unwrap().list.as_ref().unwrap();
                assert_eq!(state.masonry_item_x_width(3, 408.).unwrap().1, width);
                assert_eq!(state.row_height(3), height);
                assert_eq!(state.row_to_slot[&3], 3);
            }
        }
    }

    #[test]
    fn masonry_row_edits_move_heights_before_new_frames_arrive() {
        use bake_core::list_place::{Keep, RowEdit, RowsCommand};

        let cfg = dynamic_grid(2);
        let mut list = GpuiVirtualListState::new_with_config(cfg, 6);
        list.sync_with_masonry_frames(cfg, 6, 600.0, None, [(0, 90.0), (1, 75.0)].into_iter());
        let next = GpuiListConfig { item_count: 7, ..cfg };
        let rows = RowsCommand {
            seq: 1,
            edits: vec![RowEdit { at: 0, removed: 0, added: 1 }],
            keep: Keep::Start,
        };
        list.apply_rows(&rows, next, 600.0);
        list.sync_config_with_viewport(next, 6, 600.0);
        assert_eq!([list.row_height(0), list.row_height(1), list.row_height(2)], [50.0, 90.0, 75.0]);
    }

    #[test]
    fn changing_columns_measures_the_current_frames_without_another_bind() {
        let mut list = GpuiVirtualListState::new_with_config(dynamic_grid(3), 6);
        let initial = (0..6).map(|slot| (slot, 120.0));
        assert!(list.sync_with_masonry_frames(dynamic_grid(3), 6, 600.0, None, initial).is_empty());

        let frames = (0..6).map(|slot| (slot, 80.0));
        assert!(list.sync_with_masonry_frames(dynamic_grid(2), 6, 600.0, None, frames).is_empty());
        assert_eq!(list.total_content_len(), 240.0);
        assert_eq!(list.masonry_item_x_width(1, 300.0), Some((150.0, 150.0)));
        let layout = list.masonry.as_ref().unwrap();
        assert!((0..6).all(|row| layout.is_measured(row) && layout.item_height(row) == 80.0));
    }

    #[test]
    fn column_change_uses_recycled_bindings_and_ignores_new_slots() {
        let mut list = GpuiVirtualListState::new_with_config(dynamic_grid(3), 3);
        list.scroll_to(50.0, 50.0);
        let rendered = list.slot_to_row.clone();
        assert!(rendered.iter().flatten().all(|&row| row >= 3));
        let frames = [60.0, 70.0, 80.0, 999.0].into_iter().enumerate();
        list.sync_with_masonry_frames(dynamic_grid(2), 4, 50.0, None, frames);
        for (slot, row) in rendered.into_iter().enumerate() {
            assert_eq!(list.row_height(row.unwrap()), 60.0 + slot as f32 * 10.0);
        }
        assert!((0..3).all(|row| list.row_height(row) == 50.0));
    }

    #[test]
    fn masonry_asks_for_one_slot_per_closed_run() {
        let cfg = dynamic_grid(2);
        let mut list = GpuiVirtualListState::new_with_config(cfg, 2);
        for row in 0..6 {
            list.update_measured_size(row, if (2..5).contains(&row) { 0.0 } else { 50.0 }, 200.0);
        }
        list.rebind_window(200.0);
        let asks = list.ask_for_slots(200.0);
        assert_eq!(asks, vec![
            SlotEvent::Bind { slot_index: 3, row_pos: 5 },
            SlotEvent::Bind { slot_index: 2, row_pos: 2 },
        ]);
        list.sync_config_with_viewport(cfg, 4, 200.0);
        assert!(list.ask_for_slots(200.0).is_empty());
        assert!(list.row_to_slot.contains_key(&5));
        assert_eq!((2..5).filter(|row| list.row_to_slot.contains_key(row)).count(), 1);
    }

    #[test]
    fn masonry_requests_slots_for_every_column_in_view() {
        let cfg = GpuiListConfig {
            item_count: 100,
            item_height: 50.0,
            masonry: true,
            num_columns: 3,
            ..Default::default()
        };
        let mut list = GpuiVirtualListState::new_with_config(cfg, 2);
        list.rebind_window(100.0);
        let requests = list.ask_for_slots(100.0);
        for row in 0..6 {
            assert!(list.row_to_slot.contains_key(&row) || requests.iter().any(|event| {
                matches!(event, SlotEvent::Bind { row_pos, .. } if *row_pos == row)
            }), "missing row {row}");
        }
    }

    #[test]
    fn masonry_prefers_visible_cards_when_the_pool_cannot_cover_overscan() {
        let cfg = GpuiListConfig {
            item_count: 100,
            item_height: 50.0,
            masonry: true,
            num_columns: 3,
            ..Default::default()
        };
        let mut list = GpuiVirtualListState::new_with_config(cfg, 6);
        for (offset, first) in [(500.0, 30), (550.0, 33), (0.0, 0)] {
            list.scroll_to(offset, 100.0);
            for row in first..first + 6 {
                let slot = list.row_to_slot[&row];
                assert_eq!(list.slot_to_row[slot], Some(row));
            }
            assert!(list.ask_for_slots(100.0).is_empty());
        }
    }

    #[test]
    fn masonry_goal_follows_a_row_across_a_prepend() {
        use bake_core::list_goal::Goal;
        use bake_core::list_place::{Keep, RowEdit, RowsCommand};

        let mut cfg = GpuiListConfig {
            item_count: 40,
            item_height: 50.0,
            masonry: true,
            num_columns: 2,
            dynamic_height: true,
            ..Default::default()
        };
        let mut list = GpuiVirtualListState::new_with_config(cfg, 12);
        list.scroll_to_index(12, 100.0);
        assert_eq!(list.goal, Goal::Row(12));
        let rows = RowsCommand {
            seq: 1,
            edits: vec![RowEdit { at: 0, removed: 0, added: 2 }],
            keep: Keep::Row { old: 12, new: 14 },
        };
        cfg.item_count += 2;
        list.apply_rows(&rows, cfg, 100.0);
        list.sync_config_with_viewport(cfg, 12, 100.0);
        assert_eq!(list.goal, Goal::Row(14));
        assert_eq!(list.scroll_offset, 350.0);
    }

    #[test]
    fn masonry_keeps_a_collapsed_row_at_the_viewport_end() {
        let cfg = GpuiListConfig {
            item_count: 12,
            item_height: 50.0,
            masonry: true,
            num_columns: 2,
            dynamic_height: true,
            ..Default::default()
        };
        let mut list = GpuiVirtualListState::new_with_config(cfg, 5);
        list.update_measured_size(4, 0.0, 100.0);
        list.rebind_window(100.0);
        for row in 0..5 {
            assert!(list.row_to_slot.contains_key(&row), "missing row {row}");
        }
    }

    #[test]
    fn overscan_cannot_hide_a_collapsed_row_in_another_column() {
        let mut list = GpuiVirtualListState::new_with_config(dynamic_grid(2), 6);
        for (row, height) in [80.0, 150.0, 90.0, 50.0, 50.0, 50.0].into_iter().enumerate() {
            list.update_measured_size(row, height, 100.0);
        }
        for row in [2, 3] {
            list.update_measured_size(row, 0.0, 100.0);
        }
        list.scroll_to(100.0, 100.0);
        assert!(list.ask_for_slots(100.0).is_empty());
        assert!(list.row_to_slot.contains_key(&3));
    }
}
