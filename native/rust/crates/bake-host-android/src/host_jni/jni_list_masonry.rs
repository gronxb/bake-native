//! Android JNI bridge to `bake_core::list_masonry::MasonryLayout` for `BakeMasonryRule.kt`.
//!
//! All masonry placement, column locking, dynamic height updates, and binary-search visibility
//! queries live once in `bake-core`. On scroll frames, `nativeItemsInBand` fills reusable
//! caller-owned `IntArray`/`FloatArray` buffers with zero heap allocations.

use std::cell::RefCell;

use bake_core::list_masonry::{MasonryLayout, keep_from_pair};
use bake_core::list_place::RowEdit;
use jni::JNIEnv;
use jni::objects::{JClass, JFloatArray, JIntArray};
use jni::sys::{jboolean, jfloat, jint, jlong};

thread_local! {
    static BAND_INDICES: RefCell<Vec<i32>> = const { RefCell::new(Vec::new()) };
    static BAND_FRAMES: RefCell<Vec<f32>> = const { RefCell::new(Vec::new()) };
}

unsafe fn layout_ref<'a>(handle: jlong) -> Option<&'a MasonryLayout> {
    if handle == 0 { None } else { Some(&*(handle as *const MasonryLayout)) }
}

unsafe fn layout_mut<'a>(handle: jlong) -> Option<&'a mut MasonryLayout> {
    if handle == 0 { None } else { Some(&mut *(handle as *mut MasonryLayout)) }
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_bakenative_BakeMasonryRule_nativeCreate<'local>(
    _env: JNIEnv<'local>,
    _cls: JClass<'local>,
    item_count: jint,
    default_height: jfloat,
    dynamic_height: jboolean,
    num_columns: jint,
    column_gap: jfloat,
    row_gap: jfloat,
) -> jlong {
    let boxed = Box::new(MasonryLayout::new(
        item_count.max(0) as usize,
        default_height,
        dynamic_height != 0,
        num_columns.max(1) as usize,
        column_gap,
        row_gap,
    ));
    Box::into_raw(boxed) as jlong
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_bakenative_BakeMasonryRule_nativeDestroy<'local>(
    _env: JNIEnv<'local>,
    _cls: JClass<'local>,
    handle: jlong,
) {
    if handle != 0 {
        unsafe { drop(Box::from_raw(handle as *mut MasonryLayout)) };
    }
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_bakenative_BakeMasonryRule_nativeSyncConfig<'local>(
    _env: JNIEnv<'local>,
    _cls: JClass<'local>,
    handle: jlong,
    item_count: jint,
    default_height: jfloat,
    dynamic_height: jboolean,
    num_columns: jint,
    column_gap: jfloat,
    row_gap: jfloat,
    scroll_y: jfloat,
    viewport_h: jfloat,
    edge: jfloat,
) -> jfloat {
    let Some(layout) = (unsafe { layout_mut(handle) }) else {
        return scroll_y;
    };
    layout.sync_config(
        item_count.max(0) as usize,
        default_height,
        dynamic_height != 0,
        num_columns.max(1) as usize,
        column_gap,
        row_gap,
        scroll_y,
        viewport_h,
        edge,
    )
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_bakenative_BakeMasonryRule_nativeSetFullWidthRows<'local>(
    env: JNIEnv<'local>,
    _cls: JClass<'local>,
    handle: jlong,
    rows: JIntArray<'local>,
    scroll_y: jfloat,
    viewport_h: jfloat,
    edge: jfloat,
) -> jfloat {
    let Some(layout) = (unsafe { layout_mut(handle) }) else {
        return scroll_y;
    };
    let Ok(len) = env.get_array_length(&rows) else { return scroll_y };
    let mut numbers = vec![0i32; len as usize];
    if len > 0 && env.get_int_array_region(&rows, 0, &mut numbers).is_err() {
        return scroll_y;
    }
    layout.set_full_width_rows(&numbers, scroll_y, viewport_h, edge)
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_bakenative_BakeMasonryRule_nativeApplyEdits<'local>(
    env: JNIEnv<'local>,
    _cls: JClass<'local>,
    handle: jlong,
    edits: JIntArray<'local>,
    new_count: jint,
    scroll_y: jfloat,
    viewport_h: jfloat,
    keep_old: jint,
    keep_new: jint,
) -> jfloat {
    let Some(layout) = (unsafe { layout_mut(handle) }) else {
        return scroll_y;
    };
    let len = env.get_array_length(&edits).unwrap_or(0).max(0) as usize;
    let mut numbers = vec![0i32; len];
    if len > 0 && env.get_int_array_region(&edits, 0, &mut numbers).is_err() {
        return scroll_y;
    }
    let parsed: Vec<RowEdit> = numbers
        .chunks_exact(3)
        .map(|e| RowEdit { at: e[0] as u32, removed: e[1] as u32, added: e[2] as u32 })
        .collect();
    layout.apply_edits(&parsed, new_count.max(0) as usize, scroll_y, viewport_h, keep_from_pair(keep_old, keep_new))
}

/// Returns `true` when height changed; writes the updated scroll offset into `out_scroll[0]`.
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_bakenative_BakeMasonryRule_nativeSetMeasured<'local>(
    env: JNIEnv<'local>,
    _cls: JClass<'local>,
    handle: jlong,
    row: jint,
    measured_h: jfloat,
    scroll_y: jfloat,
    viewport_h: jfloat,
    edge: jfloat,
    out_scroll: JFloatArray<'local>,
) -> jboolean {
    let Some(layout) = (unsafe { layout_mut(handle) }) else {
        return 0;
    };
    if row < 0 {
        return 0;
    }
    let (changed, next_scroll) = layout.set_measured(row as usize, measured_h, scroll_y, viewport_h, edge);
    let _ = env.set_float_array_region(&out_scroll, 0, &[next_scroll]);
    jboolean::from(changed)
}

/// Fills `out_indices` and `out_frames` (`[x, y, w, h]` per item) for items intersecting `[min_y, max_y]`.
/// Returns total matching count (if greater than `out_indices.len()`, caller grows buffers and retries).
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_bakenative_BakeMasonryRule_nativeItemsInBand<'local>(
    env: JNIEnv<'local>,
    _cls: JClass<'local>,
    handle: jlong,
    min_y: jfloat,
    max_y: jfloat,
    viewport_w: jfloat,
    out_indices: JIntArray<'local>,
    out_frames: JFloatArray<'local>,
) -> jint {
    let Some(layout) = (unsafe { layout_mut(handle) }) else {
        return 0;
    };
    let idx_cap = env.get_array_length(&out_indices).unwrap_or(0).max(0) as usize;
    let frame_cap = env.get_array_length(&out_frames).unwrap_or(0).max(0) as usize / 4;
    let cap = idx_cap.min(frame_cap);
    BAND_INDICES.with_borrow_mut(|indices| {
        BAND_FRAMES.with_borrow_mut(|frames| {
            if indices.len() < cap {
                indices.resize(cap, 0);
            }
            if frames.len() < cap * 4 {
                frames.resize(cap * 4, 0.0);
            }
            let total = layout.fill_items_in_band(
                min_y,
                max_y,
                viewport_w,
                &mut indices[..cap],
                Some(&mut frames[..cap * 4]),
            );
            let count = total.min(cap);
            if count > 0 {
                let _ = env.set_int_array_region(&out_indices, 0, &indices[..count]);
                let _ = env.set_float_array_region(&out_frames, 0, &frames[..count * 4]);
            }
            total as jint
        })
    })
}

/// Writes `[x, y, w, h]` of `row` into `out_frame[0..4]`.
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_bakenative_BakeMasonryRule_nativeItemFrame<'local>(
    env: JNIEnv<'local>,
    _cls: JClass<'local>,
    handle: jlong,
    row: jint,
    viewport_w: jfloat,
    out_frame: JFloatArray<'local>,
) {
    let Some(layout) = (unsafe { layout_ref(handle) }) else {
        return;
    };
    if row < 0 {
        return;
    }
    let (x, y, w, h) = layout.item_frame(row as usize, viewport_w);
    let _ = env.set_float_array_region(&out_frame, 0, &[x, y, w, h]);
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_bakenative_BakeMasonryRule_nativeTotalHeight<'local>(
    _env: JNIEnv<'local>,
    _cls: JClass<'local>,
    handle: jlong,
) -> jfloat {
    unsafe { layout_ref(handle) }.map_or(0.0, MasonryLayout::total_height)
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_bakenative_BakeMasonryRule_nativeColumnWidth<'local>(
    _env: JNIEnv<'local>,
    _cls: JClass<'local>,
    handle: jlong,
    viewport_w: jfloat,
) -> jfloat {
    unsafe { layout_ref(handle) }.map_or(0.0, |l| l.column_width(viewport_w))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_bakenative_BakeMasonryRule_nativeTopAnchor<'local>(
    _env: JNIEnv<'local>,
    _cls: JClass<'local>,
    handle: jlong,
    scroll_y: jfloat,
    viewport_h: jfloat,
    edge: jfloat,
) -> jint {
    unsafe { layout_ref(handle) }
        .and_then(|l| l.top_visible_anchor(scroll_y, viewport_h, edge))
        .map_or(-1, |idx| idx as jint)
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_bakenative_BakeMasonryRule_nativeIsMeasured<'local>(
    _env: JNIEnv<'local>,
    _cls: JClass<'local>,
    handle: jlong,
    row: jint,
) -> jboolean {
    if row < 0 {
        return 0;
    }
    jboolean::from(unsafe { layout_ref(handle) }.is_some_and(|l| l.is_measured(row as usize)))
}
