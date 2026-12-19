//! Viewport, scroll and RecyclerView geometry reported by the UI thread.
use super::instance::AndroidDirectInstance;
use jni::JNIEnv;
use jni::objects::{JClass, JString};
use jni::sys::{JNI_TRUE, jboolean, jfloat, jint, jlong};

use super::encode::{
    is_valid_intrinsic_size, rasterize_svg_image, rasterize_svg_viewport, select_scroll_limit,
};
use super::instance::AndroidHost;
use crate::batch::AndroidViewId;
use bake_core::node::Node;
use bake_host::NativeHostConfig;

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
    let inst = &mut *(handle as usize as *mut AndroidDirectInstance);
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
    let inst = &*(handle as usize as *const AndroidDirectInstance);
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
    let Some(inst) = (handle as usize as *mut AndroidDirectInstance).as_mut() else {
        return 0.0;
    };
    let node = inst.doc.node_by_id(node_id as u64);
    if node.is_null() {
        return 0.0;
    }
    let (_, (x, y)) = inst.doc.node_scroll_metrics(node);
    select_scroll_limit(x, y, horizontal == JNI_TRUE)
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
    let Some(inst) = (handle as usize as *mut AndroidDirectInstance).as_mut() else {
        return;
    };
    let node = inst.doc.node_by_id(node_id as u64);
    if !node.is_null() {
        inst.doc.set_scroll_offset(node, x, y);
    }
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
    let Some(inst) = (handle as usize as *mut AndroidDirectInstance).as_mut() else {
        return;
    };
    let list = inst.doc.node_by_id(list_id as u64);
    if list.is_null() {
        return;
    }
    if let Some(&child) = usize::try_from(slot)
        .ok()
        .and_then(|i| (&(*list).children).get(i))
    {
        inst.doc.set_list_slot_row(child, u32::try_from(row).ok());
    }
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
    let Some(inst) = (handle as usize as *mut AndroidDirectInstance).as_mut() else {
        return;
    };
    let list = inst.doc.node_by_id(list_id as u64);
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
    let Some(inst) = (handle as usize as *mut AndroidDirectInstance).as_mut() else {
        return;
    };
    let list = inst.doc.node_by_id(list_id as u64);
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
    let Some(inst) = (handle as usize as *mut AndroidDirectInstance).as_mut() else {
        return;
    };
    let node = inst.doc.node_by_id(node_id as u64);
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
    let inst = &mut *(handle as usize as *mut AndroidDirectInstance);
    let node = find_node_by_view(inst.doc.root, AndroidViewId(view_id as usize));
    if !node.is_null() && !(*node).removed {
        inst.doc.set_intrinsic_size(node, w_dp, h_dp);
    }
}
