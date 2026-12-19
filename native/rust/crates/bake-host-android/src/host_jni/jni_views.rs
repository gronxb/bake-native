//! Exported JNI view geometry, scroll, insets, overlay/modal, screen routing, environment,
//! SVG rasterization, and backdrop blur entry points for `com.bakenative.BakeNativeRootView`.

use bake_core::doc::Doc;
use bake_core::node::Node;
#[cfg(feature = "hermes")]
use bake_jsi::JsiValue;
use jni::JNIEnv;
use jni::objects::{GlobalRef, JByteBuffer, JClass, JObject, JString};
use jni::sys::{JNI_FALSE, JNI_TRUE, jboolean, jfloat, jint, jlong, jobject};

use super::encode::{
    backdrop_blur_byte_len, blur_backdrop_mirror_slice, is_valid_intrinsic_size, normalize_locale,
    normalize_optional_trimmed, rasterize_svg_image, rasterize_svg_viewport, resolve_screen_quad, select_scroll_limit,
};
use super::instance::{AndroidDirectInstance, AndroidViewHandle, find_node_by_view};
#[cfg(feature = "hermes")]
use super::jsi_bridge::jobject_to_jsi_value;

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
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeBlurBackdropMirror<
    'local,
>(
    env: JNIEnv<'local>,
    _cls: JClass<'local>,
    rgba_buf: JByteBuffer<'local>,
    width_px: jint,
    height_px: jint,
    sigma_px: jfloat,
) {
    if rgba_buf.is_null() {
        return;
    }
    let Some(needed) = backdrop_blur_byte_len(width_px, height_px, sigma_px) else {
        return;
    };
    let Ok(ptr) = env.get_direct_buffer_address(&rgba_buf) else {
        return;
    };
    let Ok(cap) = env.get_direct_buffer_capacity(&rgba_buf) else {
        return;
    };
    if ptr.is_null() || cap < needed {
        return;
    }
    let slice = std::slice::from_raw_parts_mut(ptr, needed);
    let _ = blur_backdrop_mirror_slice(slice, width_px, height_px, sigma_px);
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
    node_ptr: jlong,
    horizontal: jboolean,
) -> jfloat {
    let node = node_ptr as usize as *const Node;
    if node.is_null() || (*node).doc.is_null() {
        return 0.0;
    }
    let (_, (x, y)) = (*(*node).doc.cast::<Doc>()).node_scroll_metrics(node);
    select_scroll_limit(x, y, horizontal == JNI_TRUE)
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeSetScrollOffset<
    'local,
>(
    _env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    node_ptr: jlong,
    x: jfloat,
    y: jfloat,
) {
    if node_ptr == 0 {
        return;
    }
    let node = node_ptr as usize as *mut Node;
    if !node.is_null() && !(*node).doc.is_null() {
        (*(*node).doc.cast::<Doc>()).set_scroll_offset(node, x, y);
    }
}

/// The RecyclerView bound the list's slot `slot` (its child at that index) to `row`.
#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeSetListSlotRow<'local>(
    _env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    list_ptr: jlong,
    slot: jint,
    row: jint,
) {
    let list = list_ptr as usize as *mut Node;
    if list.is_null() || (*list).doc.is_null() {
        return;
    }
    if let Some(&child) = usize::try_from(slot)
        .ok()
        .and_then(|i| (&(*list).children).get(i))
    {
        (*(*list).doc.cast::<Doc>()).set_list_slot_row(child, u32::try_from(row).ok());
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
    list_ptr: jlong,
    slot: jint,
    row: jint,
    x_dp: jfloat,
    y_dp: jfloat,
) {
    let list = list_ptr as usize as *mut Node;
    if list.is_null() || (*list).doc.is_null() {
        return;
    }
    if let Some(&child) = usize::try_from(slot)
        .ok()
        .and_then(|i| (&(*list).children).get(i))
    {
        (*(*list).doc.cast::<Doc>()).set_list_slot_layout(child, u32::try_from(row).ok(), x_dp, y_dp);
    }
}

/// The RecyclerView reported the virtualized content extent `(width_dp, height_dp)` of a `<List>`.
#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeSetListContentSize<
    'local,
>(
    _env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    list_ptr: jlong,
    width_dp: jfloat,
    height_dp: jfloat,
) {
    let list = list_ptr as usize as *mut Node;
    if list.is_null() || (*list).doc.is_null() {
        return;
    }
    (*(*list).doc.cast::<Doc>()).set_list_content_size(list, width_dp, height_dp);
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeSetIntrinsicSize<
    'local,
>(
    _env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    node_ptr: jlong,
    w_dp: jfloat,
    h_dp: jfloat,
) {
    if node_ptr == 0 || !is_valid_intrinsic_size(w_dp, h_dp) {
        return;
    }
    let node = node_ptr as usize as *mut Node;
    if !node.is_null() && !(*node).removed && !(*node).doc.is_null() {
        (*(*node).doc.cast::<Doc>()).set_intrinsic_size(node, w_dp, h_dp);
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeSetViewIntrinsicSize<
    'local,
>(
    env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    view: JObject<'local>,
    w_dp: jfloat,
    h_dp: jfloat,
) {
    if handle == 0 || view.is_null() || !is_valid_intrinsic_size(w_dp, h_dp) {
        return;
    }
    let inst = &mut *(handle as usize as *mut AndroidDirectInstance);
    let node = find_node_by_view(&env, inst.doc.root, &view);
    if !node.is_null() && !(*node).removed {
        inst.doc.set_intrinsic_size(node, w_dp, h_dp);
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeRootBgArgb<'local>(
    _env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
) -> jint {
    if handle == 0 {
        return 0;
    }
    let inst = &*(handle as usize as *const AndroidDirectInstance);
    inst.doc.root_bg_argb() as jint
}

/// What the page paints behind everything ([`bake_core::doc::Doc::canvas_argb`]): white unless
/// the page sets a background or opts into a dark color-scheme, whatever the system's mode.
#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeCanvasArgb<'local>(
    _env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
) -> jint {
    if handle == 0 {
        return 0;
    }
    let inst = &*(handle as usize as *const AndroidDirectInstance);
    inst.doc.canvas_argb() as jint
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeRootScrollLocked<
    'local,
>(
    _env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
) -> jboolean {
    if handle == 0 {
        return JNI_FALSE;
    }
    let inst = &*(handle as usize as *const AndroidDirectInstance);
    if inst.doc.root_scroll_locked() {
        JNI_TRUE
    } else {
        JNI_FALSE
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeOverlayBackdropArgb<
    'local,
>(
    _env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
) -> jint {
    if handle == 0 {
        return 0;
    }
    let inst = &*(handle as usize as *const AndroidDirectInstance);
    inst.doc.overlay_backdrop_argb() as jint
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeTopOverlayView<'local>(
    env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
) -> jobject {
    if handle == 0 {
        return std::ptr::null_mut();
    }
    let inst = &*(handle as usize as *const AndroidDirectInstance);
    let view = inst.doc.top_overlay_view();
    if view.is_null() {
        return std::ptr::null_mut();
    }
    let gref = &(*(view as *const AndroidViewHandle)).gref;
    env.new_local_ref(gref.as_obj())
        .map(|o| o.into_raw())
        .unwrap_or(std::ptr::null_mut())
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeHasModal<'local>(
    _env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
) -> jboolean {
    if handle == 0 {
        return JNI_FALSE;
    }
    let inst = &*(handle as usize as *const AndroidDirectInstance);
    if inst.doc.has_modal() {
        JNI_TRUE
    } else {
        JNI_FALSE
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeTopModalView<'local>(
    env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
) -> jobject {
    if handle == 0 {
        return std::ptr::null_mut();
    }
    let inst = &*(handle as usize as *const AndroidDirectInstance);
    let view = inst.doc.top_modal_view();
    if view.is_null() {
        return std::ptr::null_mut();
    }
    let gref = &*(view as *const GlobalRef);
    env.new_local_ref(gref.as_obj())
        .map(|o| o.into_raw())
        .unwrap_or(std::ptr::null_mut())
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeTopOverlayIsModal<
    'local,
>(
    _env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
) -> jboolean {
    if handle == 0 {
        return JNI_FALSE;
    }
    let inst = &*(handle as usize as *const AndroidDirectInstance);
    if inst.doc.top_overlay_is_modal() {
        JNI_TRUE
    } else {
        JNI_FALSE
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeOpenSheetView<'local>(
    env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
) -> jobject {
    if handle == 0 {
        return std::ptr::null_mut();
    }
    let inst = &*(handle as usize as *const AndroidDirectInstance);
    let view = inst.doc.open_sheet_view();
    if view.is_null() {
        return std::ptr::null_mut();
    }
    let gref = &*(view as *const GlobalRef);
    env.new_local_ref(gref.as_obj())
        .map(|o| o.into_raw())
        .unwrap_or(std::ptr::null_mut())
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeSetModalViewport<
    'local,
>(
    _env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    w: jfloat,
    h: jfloat,
    top: jfloat,
    right: jfloat,
    bottom: jfloat,
    left: jfloat,
) {
    if handle == 0 {
        return;
    }
    let inst = &mut *(handle as usize as *mut AndroidDirectInstance);
    inst.doc.set_modal_viewport(w, h, top, right, bottom, left);
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeClearModalViewport<
    'local,
>(
    _env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
) {
    if handle == 0 {
        return;
    }
    let inst = &mut *(handle as usize as *mut AndroidDirectInstance);
    inst.doc.clear_modal_viewport();
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeDismissTopOverlay<
    'local,
>(
    _env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
) -> jboolean {
    if handle == 0 {
        return JNI_FALSE;
    }
    let inst = &mut *(handle as usize as *mut AndroidDirectInstance);
    if inst.doc.dismiss_top_overlay() {
        JNI_TRUE
    } else {
        JNI_FALSE
    }
}

/// A tap at viewport `(x, y)` (CSS px) outside the top auto popover and outside the element that
/// showed it light-dismisses that popover, as on the web: hides it and returns `true`. The core
/// decides which popover (`Doc::light_dismiss_target` over its own hit test), as the desktop host
/// does; the tap still goes on to what is under it.
#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeLightDismissAt<
    'local,
>(
    _env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    x: jfloat,
    y: jfloat,
) -> jboolean {
    if handle == 0 {
        return JNI_FALSE;
    }
    let inst = &mut *(handle as usize as *mut AndroidDirectInstance);
    let hit = inst.doc.hit_test(x, y);
    match inst.doc.light_dismiss_target(hit) {
        Some(popover) => {
            inst.doc.hide_overlay(popover);
            JNI_TRUE
        }
        None => JNI_FALSE,
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeViewById<'local>(
    mut env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    id: JString<'local>,
) -> jobject {
    if handle == 0 || id.is_null() {
        return std::ptr::null_mut();
    }
    let inst = &*(handle as usize as *const AndroidDirectInstance);
    let Ok(id) = env.get_string(&id).map(String::from) else {
        return std::ptr::null_mut();
    };
    view_local_ref(&mut env, inst.doc.view_by_id(&id))
}

/// `nativeViewById` limited to the subtree of the node whose id is `scope` (a screen's key).
#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeViewByIdWithin<
    'local,
>(
    mut env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    scope: JString<'local>,
    id: JString<'local>,
) -> jobject {
    if handle == 0 || scope.is_null() || id.is_null() {
        return std::ptr::null_mut();
    }
    let inst = &*(handle as usize as *const AndroidDirectInstance);
    let (Ok(scope), Ok(id)) = (
        env.get_string(&scope).map(String::from),
        env.get_string(&id).map(String::from),
    ) else {
        return std::ptr::null_mut();
    };
    view_local_ref(&mut env, inst.doc.view_by_id_within(&scope, &id))
}

unsafe fn view_local_ref(env: &mut JNIEnv, view: *mut std::ffi::c_void) -> jobject {
    if view.is_null() {
        return std::ptr::null_mut();
    }
    let gref = &(*(view as *const AndroidViewHandle)).gref;
    env.new_local_ref(gref.as_obj())
        .map(|o| o.into_raw())
        .unwrap_or(std::ptr::null_mut())
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeSetExternalChrome<
    'local,
>(
    _env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    external_header: jboolean,
    external_tabbar: jboolean,
) {
    if handle == 0 {
        return;
    }
    let inst = &mut *(handle as usize as *mut AndroidDirectInstance);
    inst.doc
        .set_external_chrome(external_header != JNI_FALSE, external_tabbar != JNI_FALSE);
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeSetRootScrollOffset<
    'local,
>(
    _env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    x_dp: jfloat,
    y_dp: jfloat,
) {
    if handle == 0 {
        return;
    }
    let inst = &mut *(handle as usize as *mut AndroidDirectInstance);
    inst.doc.set_scroll_offset(inst.doc.root, x_dp, y_dp);
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeSetEnvironment<'local>(
    mut env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    dark: jboolean,
    dpr: jfloat,
    rtl: jboolean,
    locale: JString<'local>,
) {
    if handle == 0 {
        return;
    }
    let inst = &mut *(handle as usize as *mut AndroidDirectInstance);
    let raw_loc = if !locale.is_null() {
        env.get_string(&locale).ok().map(String::from)
    } else {
        None
    };
    let loc = normalize_locale(raw_loc);
    inst.doc
        .set_environment(dark != JNI_FALSE, dpr, rtl != JNI_FALSE, &loc);
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeSetFontScale<'local>(
    _env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    font_scale: jfloat,
) -> jboolean {
    if handle == 0 {
        return JNI_FALSE;
    }
    // Narrow the `&mut` borrow so synchronous JS listeners inside `dispatch_host_event`
    // can re-enter `bake_doc_*` without aliasing `&mut AndroidDirectInstance` / `Box<Doc>`.
    let (changed, next, committed) = {
        let inst = &mut *(handle as usize as *mut AndroidDirectInstance);
        let prev = inst.doc.font_scale;
        inst.doc.set_font_scale(font_scale);
        let next = inst.doc.font_scale;
        let changed = (next - prev).abs() > 1e-4;
        let mut committed = false;
        if changed && inst.doc.viewport_w > 0.0 && inst.doc.viewport_h > 0.0 && inst.doc.live_nodes > 1 {
            let (w, h) = (inst.doc.viewport_w, inst.doc.viewport_h);
            inst.last_commit = inst.doc.commit(w, h);
            committed = true;
        }
        (changed, next, committed)
    };
    if committed {
        let inst = &*(handle as usize as *const AndroidDirectInstance);
        crate::css_extras::sync_android_css_extras(inst);
    }
    if changed {
        let inst = &*(handle as usize as *const AndroidDirectInstance);
        #[cfg(feature = "hermes")]
        if let Some(ref rt) = inst.runtime {
            rt.set_font_scale(next);
            let payload = bake_jsi::JsiValue::Object(vec![(
                "fontScale".to_owned(),
                bake_jsi::JsiValue::Number(f64::from(next)),
            )]);
            rt.dispatch_host_event("__bakeFontScale", &payload);
        }
    }
    if changed { JNI_TRUE } else { JNI_FALSE }
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeSetScreen<'local>(
    mut env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    screen: JString<'local>,
) {
    if handle == 0 {
        return;
    }
    let inst = &mut *(handle as usize as *mut AndroidDirectInstance);
    let raw = if !screen.is_null() {
        env.get_string(&screen).ok().map(String::from)
    } else {
        None
    };
    inst.screen = normalize_optional_trimmed(raw);
    #[cfg(feature = "hermes")]
    if let Some(ref rt) = inst.runtime {
        rt.set_screen(inst.screen.as_deref());
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeSetScreenGroup<'local>(
    mut env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    group: JString<'local>,
) {
    if handle == 0 {
        return;
    }
    let inst = &mut *(handle as usize as *mut AndroidDirectInstance);
    let raw = if !group.is_null() {
        env.get_string(&group).ok().map(String::from)
    } else {
        None
    };
    inst.screen_group = normalize_optional_trimmed(raw);
    #[cfg(feature = "hermes")]
    if let Some(ref rt) = inst.runtime {
        rt.set_screen_group(inst.screen_group.as_deref());
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeSetScreenParams<
    'local,
>(
    mut env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    params_obj: JObject<'local>,
) {
    if handle == 0 {
        return;
    }
    let inst = &mut *(handle as usize as *mut AndroidDirectInstance);
    let parsed: Vec<(String, String)> = if params_obj.is_null() {
        Vec::new()
    } else if env
        .is_instance_of(&params_obj, "java/lang/String")
        .unwrap_or(false)
    {
        let jstr = JString::from(params_obj);
        env.get_string(&jstr)
            .ok()
            .map(String::from)
            .as_deref()
            .map(bake_core::screen::parse_screen_params_json)
            .unwrap_or_default()
    } else {
        #[cfg(feature = "hermes")]
        {
            jobject_to_jsi_value(&mut env, &params_obj, 0).to_string_pairs()
        }
        #[cfg(not(feature = "hermes"))]
        {
            Vec::new()
        }
    };
    inst.screen_params_json = if parsed.is_empty() {
        None
    } else {
        Some(bake_core::screen::params_to_json(&parsed))
    };
    #[cfg(feature = "hermes")]
    if let Some(ref rt) = inst.runtime {
        if parsed.is_empty() {
            rt.set_screen_params(None);
        } else {
            let val = JsiValue::Object(
                parsed
                    .into_iter()
                    .map(|(k, v)| (k, JsiValue::String(v)))
                    .collect(),
            );
            rt.set_screen_params(Some(&val));
        }
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeResolveScreen<'local>(
    mut env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    manifest_json: JString<'local>,
    explicit_screen: JString<'local>,
    saved_group: JString<'local>,
    explicit_params_json: JString<'local>,
) -> jobject {
    let manifest: Option<String> = if !manifest_json.is_null() {
        env.get_string(&manifest_json).ok().map(String::from)
    } else {
        None
    };
    let explicit: Option<String> = if !explicit_screen.is_null() {
        env.get_string(&explicit_screen).ok().map(String::from)
    } else {
        None
    };
    let saved_grp: Option<String> = if !saved_group.is_null() {
        env.get_string(&saved_group).ok().map(String::from)
    } else {
        None
    };
    let params_raw: Option<String> = if !explicit_params_json.is_null() {
        env.get_string(&explicit_params_json).ok().map(String::from)
    } else {
        None
    };
    let quad = resolve_screen_quad(
        manifest.as_deref(),
        explicit.as_deref(),
        saved_grp.as_deref(),
        params_raw.as_deref(),
    );
    let Ok(str_cls) = env.find_class("java/lang/String") else {
        return std::ptr::null_mut();
    };
    let Ok(arr) = env.new_object_array(4, str_cls, JObject::null()) else {
        return std::ptr::null_mut();
    };
    for (idx, item) in quad.iter().enumerate() {
        if let Some(s) = item {
            if let Ok(js) = env.new_string(s) {
                let _ = env.set_object_array_element(&arr, idx as i32, js);
            }
        }
    }
    arr.into_raw()
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativePrefetchInputKeys<
    'local,
>(
    mut env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    manifest_json: JString<'local>,
    resolved_screen: JString<'local>,
) -> jobject {
    let manifest: Option<String> = if !manifest_json.is_null() {
        env.get_string(&manifest_json).ok().map(String::from)
    } else {
        None
    };
    let Some(manifest_str) = manifest.as_deref().filter(|s| !s.is_empty()) else {
        return std::ptr::null_mut();
    };
    let screen: Option<String> = if !resolved_screen.is_null() {
        env.get_string(&resolved_screen)
            .ok()
            .map(String::from)
            .filter(|s| !s.is_empty())
    } else {
        None
    };
    let Some(keys) = bake_core::prefetch::prefetch_input_keys(manifest_str, screen.as_deref())
    else {
        return std::ptr::null_mut();
    };
    let json = bake_core::prefetch::input_keys_to_json(&keys);
    env.new_string(json)
        .map(|s| s.into_raw())
        .unwrap_or(std::ptr::null_mut())
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeResolvePrefetches<
    'local,
>(
    mut env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    manifest_json: JString<'local>,
    resolved_screen: JString<'local>,
    frame_params_json: JString<'local>,
    initial_props_json: JString<'local>,
    storage_json: JString<'local>,
    allow_http: jboolean,
) -> jobject {
    let get_opt = |env: &mut JNIEnv<'local>, js: &JString<'local>| -> Result<Option<String>, ()> {
        if js.is_null() {
            Ok(None)
        } else {
            match env.get_string(js) {
                Ok(s) => {
                    let st = String::from(s);
                    Ok(if st.is_empty() { None } else { Some(st) })
                }
                Err(_) => {
                    if env.exception_check().unwrap_or(false) {
                        let _ = env.exception_clear();
                    }
                    Err(())
                }
            }
        }
    };
    let Ok(Some(manifest_str)) = get_opt(&mut env, &manifest_json) else {
        return std::ptr::null_mut();
    };
    let Ok(screen) = get_opt(&mut env, &resolved_screen) else {
        return std::ptr::null_mut();
    };
    let params = get_opt(&mut env, &frame_params_json).ok().flatten();
    let props = get_opt(&mut env, &initial_props_json).ok().flatten();
    let storage = get_opt(&mut env, &storage_json).ok().flatten();
    let items = bake_core::prefetch::resolve_prefetches(
        &manifest_str,
        screen.as_deref(),
        params.as_deref(),
        props.as_deref(),
        storage.as_deref(),
        allow_http != 0,
    );
    if items.is_empty() {
        return std::ptr::null_mut();
    }
    let json = bake_core::prefetch::resolved_prefetches_to_json(&items);
    env.new_string(json)
        .map(|s| s.into_raw())
        .unwrap_or(std::ptr::null_mut())
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeViewForNode<'local>(
    env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    node_ptr: jlong,
) -> jobject {
    if handle == 0 || node_ptr == 0 {
        return std::ptr::null_mut();
    }
    let inst = &*(handle as usize as *const AndroidDirectInstance);
    let node = node_ptr as usize as *const Node;
    let doc_ptr = (&*inst.doc) as *const Doc as *mut Doc;
    if (*node).doc.cast::<Doc>() != doc_ptr || (*node).removed || (*node).view.is_null() {
        return std::ptr::null_mut();
    }
    let gref = &(*((*node).view as *const AndroidViewHandle)).gref;
    env.new_local_ref(gref.as_obj())
        .map(|o| o.into_raw())
        .unwrap_or(std::ptr::null_mut())
}
