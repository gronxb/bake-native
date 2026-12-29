//! C ABI for `bake_core::list_masonry::MasonryLayout`.
//!
//! Opaque handle + reusable caller-owned scratch buffers so Apple/C hosts query visible
//! masonry items and frames in a single zero-allocation FFI call per scroll frame.

#![allow(unsafe_op_in_unsafe_fn)]

use bake_core::list_masonry::{MasonryLayout, keep_from_pair};
use bake_core::list_place::RowEdit;

/// Opaque handle to a core-owned `MasonryLayout`.
pub struct BakeMasonryHandle(MasonryLayout);

#[unsafe(no_mangle)]
pub extern "C" fn bake_native_masonry_new(
    item_count: u32,
    default_height: f32,
    dynamic_height: bool,
    num_columns: u32,
    column_gap: f32,
    row_gap: f32,
) -> *mut BakeMasonryHandle {
    Box::into_raw(Box::new(BakeMasonryHandle(MasonryLayout::new(
        item_count as usize,
        default_height,
        dynamic_height,
        num_columns as usize,
        column_gap,
        row_gap,
    ))))
}

/// # Safety
/// `handle` must be null or a pointer returned by `bake_native_masonry_new` and not yet freed.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_masonry_free(handle: *mut BakeMasonryHandle) {
    if !handle.is_null() {
        drop(Box::from_raw(handle));
    }
}

/// # Safety
/// `handle` must be a live pointer returned by `bake_native_masonry_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_masonry_sync_config(
    handle: *mut BakeMasonryHandle,
    item_count: u32,
    default_height: f32,
    dynamic_height: bool,
    num_columns: u32,
    column_gap: f32,
    row_gap: f32,
    scroll_y: f32,
    viewport_h: f32,
    edge: f32,
) -> f32 {
    if handle.is_null() {
        return scroll_y;
    }
    (*handle).0.sync_config(
        item_count as usize,
        default_height,
        dynamic_height,
        num_columns as usize,
        column_gap,
        row_gap,
        scroll_y,
        viewport_h,
        edge,
    )
}

/// # Safety
/// The handle must be live. The rows must be readable for count entries.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_masonry_set_full_width_rows(
    handle: *mut BakeMasonryHandle,
    rows: *const i32,
    count: usize,
    scroll_y: f32,
    viewport_h: f32,
    edge: f32,
) -> f32 {
    if handle.is_null() || (count != 0 && rows.is_null()) { return scroll_y }
    let indices = if count == 0 { &[] } else { std::slice::from_raw_parts(rows, count) };
    (*handle).0.set_full_width_rows(indices, scroll_y, viewport_h, edge)
}

/// # Safety
/// `handle` must be live; `edits` must be readable for `numbers` values when `numbers > 0`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_masonry_apply_edits(
    handle: *mut BakeMasonryHandle,
    edits: *const u32,
    numbers: usize,
    new_count: u32,
    scroll_y: f32,
    viewport_h: f32,
    keep_old: i32,
    keep_new: i32,
) -> f32 {
    if handle.is_null() {
        return scroll_y;
    }
    let slice = if numbers == 0 || edits.is_null() {
        &[]
    } else {
        std::slice::from_raw_parts(edits, numbers)
    };
    let parsed: Vec<RowEdit> =
        slice.chunks_exact(3).map(|e| RowEdit { at: e[0], removed: e[1], added: e[2] }).collect();
    (*handle).0.apply_edits(&parsed, new_count as usize, scroll_y, viewport_h, keep_from_pair(keep_old, keep_new))
}

/// # Safety
/// `handle` must be live; `out_scroll_y` may be null or writable.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_masonry_set_measured(
    handle: *mut BakeMasonryHandle,
    row: u32,
    measured_h: f32,
    scroll_y: f32,
    viewport_h: f32,
    edge: f32,
    may_change: bool,
    out_scroll_y: *mut f32,
) -> bool {
    if handle.is_null() {
        if !out_scroll_y.is_null() {
            *out_scroll_y = scroll_y;
        }
        return false;
    }
    let (changed, next_scroll) = (*handle).0.record_extent(row as usize, measured_h, scroll_y, viewport_h, edge, may_change);
    if !out_scroll_y.is_null() {
        *out_scroll_y = next_scroll;
    }
    changed
}

/// # Safety
/// `handle` must be live; `out_indices` must be writable for `cap` `i32`s and `out_frames` may be null
/// or writable for `4 * cap` `f32`s.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_masonry_items_in_band(
    handle: *mut BakeMasonryHandle,
    min_y: f32,
    max_y: f32,
    viewport_w: f32,
    out_indices: *mut i32,
    out_frames: *mut f32,
    cap: usize,
) -> usize {
    if handle.is_null() {
        return 0;
    }
    let indices = if cap == 0 || out_indices.is_null() {
        &mut []
    } else {
        std::slice::from_raw_parts_mut(out_indices, cap)
    };
    let frames = if cap == 0 || out_frames.is_null() {
        None
    } else {
        Some(std::slice::from_raw_parts_mut(out_frames, cap * 4))
    };
    (*handle).0.fill_items_in_band(min_y, max_y, viewport_w, indices, frames)
}

/// # Safety
/// `handle` must be live; output pointers may be null or writable.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_masonry_item_frame(
    handle: *const BakeMasonryHandle,
    row: u32,
    viewport_w: f32,
    out_x: *mut f32,
    out_y: *mut f32,
    out_w: *mut f32,
    out_h: *mut f32,
) {
    let (x, y, w, h) = if handle.is_null() {
        (0.0, 0.0, 0.0, 0.0)
    } else {
        (*handle).0.item_frame(row as usize, viewport_w)
    };
    if !out_x.is_null() {
        *out_x = x;
    }
    if !out_y.is_null() {
        *out_y = y;
    }
    if !out_w.is_null() {
        *out_w = w;
    }
    if !out_h.is_null() {
        *out_h = h;
    }
}

/// # Safety
/// `handle` must be null or live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_masonry_total_height(handle: *const BakeMasonryHandle) -> f32 {
    if handle.is_null() { 0.0 } else { (*handle).0.total_height() }
}

/// # Safety
/// `handle` must be null or live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_masonry_column_width(handle: *const BakeMasonryHandle, viewport_w: f32) -> f32 {
    if handle.is_null() { 0.0 } else { (*handle).0.column_width(viewport_w) }
}

/// # Safety
/// `handle` must be null or live. Returns `-1` when no item is visible.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_masonry_top_anchor(
    handle: *const BakeMasonryHandle,
    scroll_y: f32,
    viewport_h: f32,
    edge: f32,
) -> i32 {
    if handle.is_null() {
        return -1;
    }
    (*handle).0.top_visible_anchor(scroll_y, viewport_h, edge).map_or(-1, |idx| idx as i32)
}

/// # Safety
/// `handle` must be null or live.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_masonry_is_measured(handle: *const BakeMasonryHandle, row: u32) -> bool {
    if handle.is_null() { false } else { (*handle).0.is_measured(row as usize) }
}
