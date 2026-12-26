//! Viewport, scroll and RecyclerView geometry reported by the UI thread.
use super::instance::{hold, hold_mut, try_hold};
use jni::JNIEnv;
use jni::objects::{JClass, JFloatArray, JIntArray, JString};
use jni::sys::{JNI_TRUE, jboolean, jfloat, jint, jlong};

use super::encode::{is_valid_intrinsic_size, rasterize_svg_image, rasterize_svg_viewport};
use super::instance::AndroidHost;
use super::node_ops::{live_node, scroll_limit, set_list_slot_row, set_scroll_offset};
use crate::batch::AndroidViewId;
use bake_core::list_empty_rows::{EmptyRows, ListPlace};
use bake_core::node::Node;
use bake_host::NativeHostConfig;
use std::cell::RefCell;

unsafe fn find_node_by_view(node: *mut Node, id: AndroidViewId) -> *mut Node {
    if node.is_null() || (*node).removed {
        return std::ptr::null_mut();
    }
    if AndroidHost::view_from_raw((*node).view) == id {
        return node;
    }
    for &child in &(*node).children {
        let found = find_node_by_view(child, id);
        if !found.is_null() {
            return found;
        }
    }
    std::ptr::null_mut()
}
#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeSetInsets<'local>(
    _env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    top: jfloat,
    right: jfloat,
    bottom: jfloat,
    left: jfloat,
) {
    if handle == 0 {
        return;
    }
    let (_held, inst) = hold_mut(handle);
    inst.doc.set_root_insets(top, right, bottom, left);
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeRasterizeSvgViewport<
    'local,
>(
    mut env: JNIEnv<'local>,
    _cls: JClass<'local>,
    xml_j: JString<'local>,
    width_px: jint,
    height_px: jint,
    viewport_width: jfloat,
    viewport_height: jfloat,
    scale: jfloat,
    current_color_argb: jint,
) -> jni::sys::jbyteArray {
    if xml_j.is_null() || width_px <= 0 || height_px <= 0 {
        return std::ptr::null_mut();
    }
    let xml: String = match env.get_string(&xml_j) {
        Ok(s) => s.into(),
        Err(_) => return std::ptr::null_mut(),
    };
    let Some(data) = rasterize_svg_viewport(
        &xml,
        width_px,
        height_px,
        viewport_width,
        viewport_height,
        scale,
        current_color_argb as u32,
    ) else {
        return std::ptr::null_mut();
    };
    match env.byte_array_from_slice(&data) {
        Ok(arr) => arr.into_raw(),
        Err(_) => std::ptr::null_mut(),
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeRasterizeSvgImage<
    'local,
>(
    mut env: JNIEnv<'local>,
    _cls: JClass<'local>,
    xml_j: JString<'local>,
    width_px: jint,
    height_px: jint,
    viewport_width: jfloat,
    viewport_height: jfloat,
    current_color_argb: jint,
) -> jni::sys::jbyteArray {
    if xml_j.is_null() || width_px <= 0 || height_px <= 0 {
        return std::ptr::null_mut();
    }
    let xml: String = match env.get_string(&xml_j) {
        Ok(s) => s.into(),
        Err(_) => return std::ptr::null_mut(),
    };
    let Some(data) = rasterize_svg_image(
        &xml,
        width_px,
        height_px,
        viewport_width,
        viewport_height,
        current_color_argb as u32,
    ) else {
        return std::ptr::null_mut();
    };
    match env.byte_array_from_slice(&data) {
        Ok(arr) => arr.into_raw(),
        Err(_) => std::ptr::null_mut(),
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeContentHeight<'local>(
    _env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
) -> jfloat {
    if handle == 0 {
        return 0.0;
    }
    let (_held, inst) = hold(handle);
    inst.doc.content_height()
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeScrollLimit<'local>(
    _env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    node_id: jlong,
    horizontal: jboolean,
) -> jfloat {
    let Some((_held, inst)) = try_hold(handle) else {
        return 0.0;
    };
    scroll_limit(&inst.doc, node_id, horizontal == JNI_TRUE)
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeSetScrollOffset<
    'local,
>(
    _env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    node_id: jlong,
    x: jfloat,
    y: jfloat,
) {
    if node_id == 0 {
        return;
    }
    let Some((_held, inst)) = try_hold(handle) else {
        return;
    };
    set_scroll_offset(&mut inst.doc, node_id, x, y);
}

/// The RecyclerView bound the list's slot `slot` (its child at that index) to `row`.
#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeSetListSlotRow<
    'local,
>(
    _env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    list_id: jlong,
    slot: jint,
    row: jint,
) {
    let Some((_held, inst)) = try_hold(handle) else {
        return;
    };
    set_list_slot_row(&mut inst.doc, list_id, slot, row);
}

/// The RecyclerView placed the list's slot `slot` (its child at that index) at `row` and
/// content-space origin `(x_dp, y_dp)`. Negative `row` marks the slot `Unbound`.
#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeSetListSlotLayout<
    'local,
>(
    _env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    list_id: jlong,
    slot: jint,
    row: jint,
    x_dp: jfloat,
    y_dp: jfloat,
) {
    let Some((_held, inst)) = try_hold(handle) else {
        return;
    };
    let list = live_node(&inst.doc, list_id);
    if list.is_null() {
        return;
    }
    if let Some(&child) = usize::try_from(slot)
        .ok()
        .and_then(|i| (&(*list).children).get(i))
    {
        inst.doc
            .set_list_slot_layout(child, u32::try_from(row).ok(), x_dp, y_dp);
    }
}

/// Which of the rows that are 0 high are items of the RecyclerView (`EmptyRows::choose_in_list`). `run_array` has
/// `from, to` for each run and `top_array` its place. `marked_array` has the rows to measure again, in order.
/// Writes the rows in order to `out` and returns how many, or -1 without room. The answer is `!count` when a run near
/// the screen has none of the `limit` slots. It needs no document, and only a list with empty rows asks.
#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeListEmptyRows<
    'local,
>(
    env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    run_array: JIntArray<'local>,
    top_array: JFloatArray<'local>,
    run_count: jint,
    marked_array: JIntArray<'local>,
    marked_count: jint,
    offset: jfloat,
    viewport: jfloat,
    max_scroll: jfloat,
    inverted: jboolean,
    limit: jint,
    out: JIntArray<'local>,
) -> jint {
    #[derive(Default)]
    struct Kept {
        runs: Vec<jint>,
        tops: Vec<jfloat>,
        marked: Vec<jint>,
        empty: EmptyRows,
        rows: Vec<jint>,
    }
    thread_local!(static KEPT: RefCell<Kept> = RefCell::default());
    KEPT.with_borrow_mut(|Kept { runs, tops, marked, empty, rows }| {
        runs.resize(2 * run_count.max(0) as usize, 0);
        tops.resize(run_count.max(0) as usize, 0.0);
        marked.resize(marked_count.max(0) as usize, 0);
        let read = env
            .get_int_array_region(&run_array, 0, runs)
            .and_then(|()| env.get_float_array_region(&top_array, 0, tops))
            .and_then(|()| env.get_int_array_region(&marked_array, 0, marked));
        if read.is_err() {
            return -1;
        }
        let place = ListPlace { offset, viewport, max_scroll, inverted: inverted == JNI_TRUE };
        empty.runs.clear();
        let places = runs.chunks_exact(2).zip(tops.iter());
        empty.runs.extend(places.map(|(run, top)| place.run(run[0] as u32, run[1] as u32, *top)));
        let is_marked = |row: u32| marked.binary_search(&(row as jint)).is_ok();
        empty.choose_in_list(viewport, is_marked, limit.max(0) as usize);
        rows.clear();
        rows.extend(empty.rows.iter().map(|&row| row as jint));
        let count = rows.len() as jint;
        if env.set_int_array_region(&out, 0, rows).is_err() { -1 } else if empty.short { !count } else { count }
    })
}

/// The RecyclerView reported the virtualized content extent `(width_dp, height_dp)` of a `<List>`.
#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeSetListContentSize<
    'local,
>(
    _env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    list_id: jlong,
    width_dp: jfloat,
    height_dp: jfloat,
) {
    let Some((_held, inst)) = try_hold(handle) else {
        return;
    };
    let list = live_node(&inst.doc, list_id);
    if list.is_null() {
        return;
    }
    inst.doc.set_list_content_size(list, width_dp, height_dp);
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeSetIntrinsicSize<
    'local,
>(
    _env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    node_id: jlong,
    w_dp: jfloat,
    h_dp: jfloat,
) {
    if node_id == 0 || !is_valid_intrinsic_size(w_dp, h_dp) {
        return;
    }
    let Some((_held, inst)) = try_hold(handle) else {
        return;
    };
    let node = live_node(&inst.doc, node_id);
    if !node.is_null() && !(*node).removed {
        inst.doc.set_intrinsic_size(node, w_dp, h_dp);
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeSetViewIntrinsicSize<
    'local,
>(
    _env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    view_id: jlong,
    w_dp: jfloat,
    h_dp: jfloat,
) {
    if handle == 0 || view_id == 0 || !is_valid_intrinsic_size(w_dp, h_dp) {
        return;
    }
    let (_held, inst) = hold_mut(handle);
    let node = find_node_by_view(inst.doc.root, AndroidViewId(view_id as usize));
    if !node.is_null() && !(*node).removed {
        inst.doc.set_intrinsic_size(node, w_dp, h_dp);
    }
}
