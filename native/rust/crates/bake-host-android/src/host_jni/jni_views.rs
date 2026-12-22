//! Root paint, overlay presentation, view queries and environment changes.
use super::instance::AndroidDirectInstance;
use jni::JNIEnv;
use jni::objects::{JByteBuffer, JClass, JString};
use jni::sys::{JNI_FALSE, JNI_TRUE, jboolean, jfloat, jint, jlong, jobject};

use super::encode::{NODE_KEY_MASK, find_node_by_key, normalize_locale};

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
    mut env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
) -> jobject {
    if handle == 0 {
        return std::ptr::null_mut();
    }
    let inst = &*(handle as usize as *const AndroidDirectInstance);
    let view = inst.doc.top_modal_view();
    inst.view(&mut env, view).into_raw()
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeOverlayCount<'local>(
    _env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
) -> jint {
    if handle == 0 {
        return 0;
    }
    let inst = &*(handle as usize as *const AndroidDirectInstance);
    inst.doc.overlay_count() as jint
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeOverlayViewAt<'local>(
    mut env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    index: jint,
    out_meta: jni::objects::JFloatArray<'local>,
) -> jobject {
    if handle == 0 || index < 0 {
        return std::ptr::null_mut();
    }
    let inst = &*(handle as usize as *const AndroidDirectInstance);
    let Some(entry) = inst.doc.overlay_entry(index as usize) else {
        return std::ptr::null_mut();
    };
    if !out_meta.is_null() {
        let meta = [
            entry.x,
            entry.y,
            entry.width,
            entry.height,
            f32::from(entry.is_modal),
            f32::from(entry.explicit_layer),
            f32::from(entry.trap_focus),
            f32::from(entry.in_window),
        ];
        let len = env.get_array_length(&out_meta).unwrap_or(0).max(0) as usize;
        let write_len = len.min(meta.len());
        if write_len > 0 {
            let _ = env.set_float_array_region(&out_meta, 0, &meta[..write_len]);
        }
    }
    inst.view(&mut env, entry.view).into_raw()
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeOpenSheetView<'local>(
    mut env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
) -> jobject {
    if handle == 0 {
        return std::ptr::null_mut();
    }
    let inst = &*(handle as usize as *const AndroidDirectInstance);
    let view = inst.doc.open_sheet_view();
    inst.view(&mut env, view).into_raw()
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
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeSetSheetViewport<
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
    inst.doc.set_sheet_viewport(w, h, top, right, bottom, left);
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeClearSheetViewport<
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
    inst.doc.clear_sheet_viewport();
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
    inst.view(&mut env, inst.doc.view_by_id(&id)).into_raw()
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
    let Ok(scope) = env.get_string(&scope).map(String::from) else {
        return std::ptr::null_mut();
    };
    let Ok(id) = env.get_string(&id).map(String::from) else {
        return std::ptr::null_mut();
    };
    inst.view(&mut env, inst.doc.view_by_id_within(&scope, &id))
        .into_raw()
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
    let root = inst.doc.root;
    inst.doc.set_scroll_offset(root, x_dp, y_dp);
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeSetEnvironment<
    'local,
>(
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
        let Ok(locale) = env.get_string(&locale) else {
            return;
        };
        Some(locale.into())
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
    let (changed, _next, committed) = {
        let inst = &mut *(handle as usize as *mut AndroidDirectInstance);
        let _fonts = inst.services.enter();
        let prev = inst.doc.font_scale;
        inst.doc.set_font_scale(font_scale);
        let next = inst.doc.font_scale;
        let changed = (next - prev).abs() > 1e-4;
        let mut committed = false;
        if changed
            && inst.doc.viewport_w > 0.0
            && inst.doc.viewport_h > 0.0
            && inst.doc.live_nodes > 1
        {
            let (w, h) = (inst.doc.viewport_w, inst.doc.viewport_h);
            inst.last_commit = inst.commit(w, h);
            committed = true;
        }
        (changed, next, committed)
    };
    if committed {
        let inst = &*(handle as usize as *const AndroidDirectInstance);
        let _fonts = inst.services.enter();
        crate::css_extras::sync_android_css_extras(inst);
    }
    #[cfg(feature = "hermes")]
    if changed && !_env.exception_check().unwrap_or(true) {
        let inst = &*(handle as usize as *const AndroidDirectInstance);
        let _fonts = inst.services.enter();
        if let Some(ref rt) = inst.runtime {
            rt.set_font_scale(_next);
            let payload = bake_jsi::JsiValue::Object(vec![(
                "fontScale".to_owned(),
                bake_jsi::JsiValue::Number(f64::from(_next)),
            )]);
            rt.dispatch_host_event("__bakeFontScale", &payload);
        }
    }
    if changed { JNI_TRUE } else { JNI_FALSE }
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeViewForNode<'local>(
    mut env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    node_ptr: jlong,
) -> jobject {
    if handle == 0 || node_ptr == 0 {
        return std::ptr::null_mut();
    }
    let inst = &*(handle as usize as *const AndroidDirectInstance);
    // Layout dumps carry diagnostic keys, distinct from event IDs. Search
    // the live tree by key without dereferencing any caller-supplied address.
    let node = find_node_by_key(inst.doc.root, node_ptr as u64 & NODE_KEY_MASK);
    if node.is_null() || (*node).removed {
        return std::ptr::null_mut();
    }
    inst.view(&mut env, (*node).view).into_raw()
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

/// Validates backdrop blur parameters and returns the required RGBA byte count, if blur should run.
pub(super) fn backdrop_blur_byte_len(width_px: i32, height_px: i32, sigma_px: f32) -> Option<usize> {
    if width_px <= 0 || height_px <= 0 || !sigma_px.is_finite() || sigma_px <= 0.05 {
        return None;
    }
    Some(
        (width_px as usize)
            .saturating_mul(height_px as usize)
            .saturating_mul(4),
    )
}

/// Runs mirror-edge premultiplied RGBA Gaussian blur in-place when parameters and buffer size are valid.
pub(super) fn blur_backdrop_mirror_slice(
    slice: &mut [u8],
    width_px: i32,
    height_px: i32,
    sigma_px: f32,
) -> bool {
    let Some(needed) = backdrop_blur_byte_len(width_px, height_px, sigma_px) else {
        return false;
    };
    if slice.len() < needed {
        return false;
    }
    bake_core::paint_effects::blur_premul_rgba_mirror(
        &mut slice[..needed],
        width_px as u32,
        height_px as u32,
        sigma_px,
    );
    true
}

#[cfg(test)]
mod blur_tests {
    use super::*;

    #[test]
    fn backdrop_blur_mirror_validates_and_blurs_in_place() {
        assert_eq!(backdrop_blur_byte_len(0, 10, 2.0), None);
        assert_eq!(backdrop_blur_byte_len(10, 0, 2.0), None);
        assert_eq!(backdrop_blur_byte_len(10, 10, 0.05), None);
        assert_eq!(backdrop_blur_byte_len(10, 10, f32::NAN), None);
        assert_eq!(backdrop_blur_byte_len(4, 3, 2.0), Some(48));

        let mut short = vec![0u8; 8];
        assert!(!blur_backdrop_mirror_slice(&mut short, 4, 4, 2.0));

        // Single bright pixel in the center of a 5x5 RGBA buffer should spread after blur.
        let mut rgba = vec![0u8; 5 * 5 * 4];
        let center = (2 * 5 + 2) * 4;
        rgba[center] = 255;
        rgba[center + 3] = 255;
        assert!(blur_backdrop_mirror_slice(&mut rgba, 5, 5, 1.5));
        let neighbor = (2 * 5 + 1) * 4;
        assert!(rgba[neighbor] > 0, "blur should spread energy to neighbor");
        assert!(rgba[center] < 255, "blur should attenuate center impulse");
    }
}
