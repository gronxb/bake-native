//! BakeNative direct Android JNI host bridge (`com.bakenative.BakeNativeRootView` + `BakeViewHost`).
//!
//! Connects `bake-core` + `bake-jsi` (Hermes) directly to Android `View`s via cached `JMethodID`s
//! without a serialized op-stream or shadow tree diff.
//! All callbacks run on the Android main thread.

#![allow(unsafe_op_in_unsafe_fn)]
#![allow(non_snake_case)]

use std::cell::{Cell, RefCell};
use std::ffi::{CString, c_void};
#[cfg(feature = "hermes")]
use std::ffi::{CStr, c_char, c_int};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;
use std::time::Instant;

use bake_core::a11y::BakeA11yProps;
use bake_core::baked::{compute_hbc_identity, load_baked_with_params};
use bake_core::doc::{CommitStats, Doc, HostCallbacks};
use bake_core::node::Node;
use bake_core::sticky::StickyConstraint;
use bake_core::style::{
    AppliedBgImageSpec, AppliedImageSpec, AppliedTextMeta, AppliedVisual, Transform2D,
};
use jni::JNIEnv;
use jni::JavaVM;
use jni::objects::{GlobalRef, JByteArray, JByteBuffer, JClass, JFloatArray, JIntArray, JMethodID, JObject, JString, JValue};
#[cfg(feature = "hermes")]
use jni::objects::{JObjectArray, JValueOwned};
use jni::signature::{Primitive, ReturnType};
use jni::sys::{JNI_FALSE, JNI_TRUE, jboolean, jdouble, jfloat, jint, jlong, jlongArray, jobject};

#[cfg(feature = "hermes")]
use bake_jsi::{BakeJsiValueRaw, BakeRuntime, JsiEnvC, JsiValue};

#[allow(dead_code)]
pub(crate) struct HostMethodIds {
    create_view: JMethodID,
    create_custom_view: JMethodID,
    insert_child: JMethodID,
    remove_child: JMethodID,
    set_frame: JMethodID,
    set_visual: JMethodID,
    apply_border_widths: JMethodID,
    apply_gradient: JMethodID,
    apply_shadow: JMethodID,
    apply_sticky: JMethodID,
    set_transform_matrix: JMethodID,
    register_view: JMethodID,
    unregister_view: JMethodID,
    apply_translations: JMethodID,
    set_text: JMethodID,
    set_image: JMethodID,
    present_canvas: JMethodID,
    pub(crate) apply_effects_bitmap: JMethodID,
    pub(crate) clear_effects_bitmap: JMethodID,
    pub(crate) apply_text_extras: JMethodID,
    pub(crate) set_inline_fragments: JMethodID,
    pub(crate) set_backdrop_blur: JMethodID,
    pub(crate) measure_styled_text: JMethodID,
    pub(crate) styled_font_metrics: JMethodID,
    set_custom_floats: JMethodID,
    set_custom_payload: JMethodID,
    set_control: JMethodID,
    set_list_config: JMethodID,
    set_scroll_to: JMethodID,
    set_handlers: JMethodID,
    set_a11y: JMethodID,
    set_focus: JMethodID,
    set_background_image: JMethodID,
    on_motion_end: JMethodID,
    measure_text: JMethodID,
    font_metrics: JMethodID,
    on_commit: JMethodID,
    schedule_timeout: JMethodID,
    cancel_timeout: JMethodID,
    request_raf: JMethodID,
    cancel_raf: JMethodID,
    invoke_module_jsi: JMethodID,
    invoke_view_command_jsi: JMethodID,
    fetch_start_jsi: JMethodID,
    log_js: JMethodID,
    set_screen_group: JMethodID,
    load_chunk: JMethodID,
}

// SAFETY: JMethodIDs are immutable process-wide identifiers valid across JNIEnv calls on the same JVM.
unsafe impl Send for HostMethodIds {}
unsafe impl Sync for HostMethodIds {}

pub(crate) static METHODS: OnceLock<HostMethodIds> = OnceLock::new();

fn ensure_methods(env: &mut JNIEnv) -> &'static HostMethodIds {
    METHODS.get_or_init(|| {
        let cls = env
            .find_class("com/bakenative/BakeViewHost")
            .expect("BakeViewHost class missing");
        #[cfg(all(feature = "hermes", target_os = "android"))]
        crate::intl::install(env);
        HostMethodIds {
            create_view: env
                .get_method_id(&cls, "createView", "(I)Landroid/view/View;")
                .expect("createView"),
            create_custom_view: env
                .get_method_id(&cls, "createCustomView", "(II)Landroid/view/View;")
                .expect("createCustomView"),
            insert_child: env
                .get_method_id(&cls, "insertChild", "(Landroid/view/View;Landroid/view/View;I)V")
                .expect("insertChild"),
            remove_child: env
                .get_method_id(&cls, "removeChild", "(Landroid/view/View;Landroid/view/View;)V")
                .expect("removeChild"),
            set_frame: env
                .get_method_id(&cls, "setFrame", "(Landroid/view/View;FFFF)V")
                .expect("setFrame"),
            set_visual: env
                .get_method_id(&cls, "setVisual", "(Landroid/view/View;IFFFFFIFIFII)V")
                .expect("setVisual"),
            apply_gradient: env
                .get_method_id(&cls, "applyGradient", "(Landroid/view/View;FIIIIIFFFF)V")
                .expect("applyGradient"),
            apply_shadow: env
                .get_method_id(&cls, "applyShadow", "(Landroid/view/View;IFFFF)V")
                .expect("applyShadow"),
            apply_border_widths: env
                .get_method_id(&cls, "applyBorderWidths", "(Landroid/view/View;FFFF)V")
                .expect("applyBorderWidths"),
            apply_sticky: env
                .get_method_id(&cls, "applySticky", "(Landroid/view/View;IFFFFFFFFFFFF)V")
                .expect("applySticky"),
            set_transform_matrix: env
                .get_method_id(&cls, "setTransformMatrix", "(Landroid/view/View;FFFFFFFF)V")
                .expect("setTransformMatrix"),
            register_view: env
                .get_method_id(&cls, "registerView", "(Landroid/view/View;)I")
                .expect("registerView"),
            unregister_view: env
                .get_method_id(&cls, "unregisterView", "(I)V")
                .expect("unregisterView"),
            apply_translations: env
                .get_method_id(&cls, "applyTranslations", "([I[FI)V")
                .expect("applyTranslations"),
            set_text: env
                .get_method_id(&cls, "setText", "(Landroid/view/View;Ljava/lang/String;IFIIIZIIIFFFFFF)V")
                .expect("setText"),
            set_image: env
                .get_method_id(&cls, "setImage", "(Landroid/view/View;Ljava/lang/String;IFFFFFFFF)V")
                .expect("setImage"),
            present_canvas: env
                .get_method_id(&cls, "presentCanvas", "(Landroid/view/View;IILjava/nio/ByteBuffer;)V")
                .expect("presentCanvas"),
            apply_effects_bitmap: env
                .get_method_id(
                    &cls,
                    "applyEffectsBitmap",
                    "(Landroid/view/View;FFFFIILjava/nio/ByteBuffer;Z)V",
                )
                .expect("applyEffectsBitmap"),
            clear_effects_bitmap: env
                .get_method_id(&cls, "clearEffectsBitmap", "(Landroid/view/View;)V")
                .expect("clearEffectsBitmap"),
            apply_text_extras: env
                .get_method_id(
                    &cls,
                    "applyTextExtras",
                    "(Landroid/view/View;Ljava/lang/String;ILjava/lang/String;)V",
                )
                .expect("applyTextExtras"),
            set_inline_fragments: env
                .get_method_id(
                    &cls,
                    "setInlineFragments",
                    "(Landroid/view/View;[F[Ljava/lang/String;)V",
                )
                .expect("setInlineFragments"),
            set_backdrop_blur: env
                .get_method_id(&cls, "setBackdropBlur", "(Landroid/view/View;F)V")
                .expect("setBackdropBlur"),
            measure_styled_text: env
                .get_method_id(
                    &cls,
                    "measureStyledText",
                    "(Ljava/lang/String;Ljava/lang/String;FIZIFI)J",
                )
                .expect("measureStyledText"),
            styled_font_metrics: env
                .get_method_id(
                    &cls,
                    "styledFontMetrics",
                    "(Ljava/lang/String;FIZI)[F",
                )
                .expect("styledFontMetrics"),
            set_custom_floats: env
                .get_method_id(&cls, "setCustomFloats", "(Landroid/view/View;I[FI)V")
                .expect("setCustomFloats"),
            set_custom_payload: env
                .get_method_id(&cls, "setCustomPayload", "(Landroid/view/View;ILjava/lang/String;)V")
                .expect("setCustomPayload"),
            set_control: env
                .get_method_id(&cls, "setControl", "(Landroid/view/View;ILjava/lang/String;ZZD)V")
                .expect("setControl"),
            set_list_config: env
                .get_method_id(&cls, "setListConfig", "(Landroid/view/View;IFZ)V")
                .expect("setListConfig"),
            set_scroll_to: env
                .get_method_id(&cls, "setScrollTo", "(Landroid/view/View;FFZ)V")
                .expect("setScrollTo"),
            set_handlers: env
                .get_method_id(&cls, "setHandlers", "(Landroid/view/View;JI)V")
                .expect("setHandlers"),
            set_a11y: env
                .get_method_id(
                    &cls,
                    "setA11y",
                    "(Landroid/view/View;IIILjava/lang/String;Ljava/lang/String;Ljava/lang/String;)V",
                )
                .expect("setA11y"),
            set_focus: env
                .get_method_id(&cls, "setFocus", "(Landroid/view/View;Z)V")
                .expect("setFocus"),
            set_background_image: env
                .get_method_id(&cls, "setBackgroundImage", "(Landroid/view/View;Ljava/lang/String;IIZZFFFFFFFF)V")
                .expect("setBackgroundImage"),
            on_motion_end: env
                .get_method_id(&cls, "onMotionEnd", "(JZLjava/lang/String;D)V")
                .expect("onMotionEnd"),
            measure_text: env
                .get_method_id(&cls, "measureText", "(Ljava/lang/String;FIIF)J")
                .expect("measureText"),
            font_metrics: env
                .get_method_id(&cls, "fontMetrics", "(FI)[F")
                .expect("fontMetrics"),
            on_commit: env
                .get_method_id(&cls, "onCommit", "()V")
                .expect("onCommit"),
            schedule_timeout: env
                .get_method_id(&cls, "scheduleTimeout", "(IDZ)V")
                .expect("scheduleTimeout"),
            cancel_timeout: env
                .get_method_id(&cls, "cancelTimeout", "(I)V")
                .expect("cancelTimeout"),
            request_raf: env
                .get_method_id(&cls, "requestRaf", "(I)V")
                .expect("requestRaf"),
            cancel_raf: env
                .get_method_id(&cls, "cancelRaf", "(I)V")
                .expect("cancelRaf"),
            invoke_module_jsi: env
                .get_method_id(
                    &cls,
                    "invokeModuleJsi",
                    "(ILjava/lang/String;Ljava/lang/String;Ljava/lang/Object;)[Ljava/lang/Object;",
                )
                .expect("invokeModuleJsi"),
            invoke_view_command_jsi: env
                .get_method_id(
                    &cls,
                    "invokeViewCommandJsi",
                    "(Landroid/view/View;JLjava/lang/String;Ljava/lang/String;Ljava/lang/Object;)[Ljava/lang/Object;",
                )
                .expect("invokeViewCommandJsi"),
            fetch_start_jsi: env
                .get_method_id(
                    &cls,
                    "fetchStartJsi",
                    "(ILjava/lang/String;Ljava/lang/String;Ljava/lang/Object;Ljava/lang/String;)V",
                )
                .expect("fetchStartJsi"),
            log_js: env
                .get_method_id(&cls, "logJs", "(ILjava/lang/String;)V")
                .expect("logJs"),
            set_screen_group: env
                .get_method_id(&cls, "setScreenGroup", "(Ljava/lang/String;)V")
                .expect("setScreenGroup"),
            load_chunk: env
                .get_method_id(&cls, "loadChunk", "(Ljava/lang/String;)[B")
                .expect("loadChunk"),
        }
    })
}

struct AndroidViewHandle {
    gref: GlobalRef,
    id: i32,
}

#[allow(dead_code)]
pub(crate) struct AndroidDirectInstance {
    /// Drop order: `runtime` drops first (JS finalizers push into `doc.release_queue`),
    /// then `doc` drops while `root_view_ref`, `host_ref`, and `vm` are still alive.
    #[cfg(feature = "hermes")]
    runtime: Option<BakeRuntime>,
    pub(crate) doc: Box<Doc>,
    root_view_ref: GlobalRef,
    pub(crate) host_ref: GlobalRef,
    vm: JavaVM,
    start_time: Instant,
    _platform_cstr: CString,
    last_commit: CommitStats,
    pre_eval_scripts: Vec<(String, String)>,
    #[cfg(feature = "hermes")]
    pre_eval_globals: Vec<(String, JsiValue)>,
    screen: Option<String>,
    screen_group: Option<String>,
    screen_params_json: Option<String>,
    has_sticky: AtomicBool,
    has_non_translate: AtomicBool,
    batching_translations: Cell<bool>,
    pending_tx_ids: RefCell<Vec<i32>>,
    pending_tx_xy: RefCell<Vec<f32>>,
    scratch_tx_ids: RefCell<Option<(GlobalRef, usize)>>,
    scratch_tx_xy: RefCell<Option<(GlobalRef, usize)>>,
    scratch_floats: RefCell<Option<(GlobalRef, usize)>>,
    pub(crate) effects_cache: RefCell<std::collections::HashMap<usize, crate::css_extras::CachedEffectsKey>>,
    pub(crate) text_extras_cache: RefCell<std::collections::HashMap<usize, crate::css_extras::CachedTextExtras>>,
    pub(crate) inline_fragments_cache: RefCell<std::collections::HashMap<usize, Vec<bake_core::node::InlineFragment>>>,
    pub(crate) backdrop_blur_cache: RefCell<std::collections::HashMap<usize, u32>>,
}

impl AndroidDirectInstance {
    pub(crate) fn env(&self) -> Option<JNIEnv<'_>> {
        self.vm.attach_current_thread_as_daemon().ok()
    }

    unsafe fn flush_pending_translations(&self, env: &mut JNIEnv) {
        let mut ids = self.pending_tx_ids.borrow_mut();
        let count = ids.len();
        if count == 0 {
            return;
        }
        let mut xy = self.pending_tx_xy.borrow_mut();
        let m = METHODS.get().unwrap();

        let mut ids_slot = self.scratch_tx_ids.borrow_mut();
        let need_ids_alloc = match ids_slot.as_ref() {
            Some((_, cap)) => *cap < count,
            None => true,
        };
        if need_ids_alloc {
            let cap = count.next_power_of_two().max(128);
            if let Ok(arr) = env.new_int_array(cap as i32) {
                if let Ok(gref) = env.new_global_ref(&arr) {
                    *ids_slot = Some((gref, cap));
                }
                let _ = env.delete_local_ref(arr);
            }
        }
        let mut xy_slot = self.scratch_tx_xy.borrow_mut();
        let xy_len = count * 2;
        let need_xy_alloc = match xy_slot.as_ref() {
            Some((_, cap)) => *cap < xy_len,
            None => true,
        };
        if need_xy_alloc {
            let cap = xy_len.next_power_of_two().max(256);
            if let Ok(arr) = env.new_float_array(cap as i32) {
                if let Ok(gref) = env.new_global_ref(&arr) {
                    *xy_slot = Some((gref, cap));
                }
                let _ = env.delete_local_ref(arr);
            }
        }
        if let (Some((ids_ref, _)), Some((xy_ref, _))) = (ids_slot.as_ref(), xy_slot.as_ref()) {
            let j_ids = JIntArray::from_raw(ids_ref.as_obj().as_raw());
            let j_xy = JFloatArray::from_raw(xy_ref.as_obj().as_raw());
            let _ = env.set_int_array_region(&j_ids, 0, &ids[..count]);
            let _ = env.set_float_array_region(&j_xy, 0, &xy[..xy_len]);
            let _ = env.call_method_unchecked(
                self.host_ref.as_obj(),
                m.apply_translations,
                ReturnType::Primitive(Primitive::Void),
                &[
                    JValue::Object(&j_ids).as_jni(),
                    JValue::Object(&j_xy).as_jni(),
                    JValue::Int(count as jint).as_jni(),
                ],
            );
            std::mem::forget(j_ids);
            std::mem::forget(j_xy);
        }
        ids.clear();
        xy.clear();
    }
}

fn utf8_slice_to_str<'a>(ptr: *const u8, len: usize) -> &'a str {
    if ptr.is_null() || len == 0 {
        return "";
    }
    let bytes = unsafe { std::slice::from_raw_parts(ptr, len) };
    std::str::from_utf8(bytes).unwrap_or("")
}

// --- Direct bake-core HostCallbacks ---

unsafe extern "C" fn cb_create_view(ctx: *mut c_void, view_kind: u32) -> *mut c_void {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return std::ptr::null_mut() };
    let m = METHODS.get().unwrap();
    let res = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.create_view,
        ReturnType::Object,
        &[JValue::Int(view_kind as jint).as_jni()],
    );
    let Ok(val) = res else { return std::ptr::null_mut() };
    let Ok(obj) = val.l() else { return std::ptr::null_mut() };
    if obj.is_null() {
        return std::ptr::null_mut();
    }
    let Ok(gref) = env.new_global_ref(&obj) else { return std::ptr::null_mut() };
    let id = env
        .call_method_unchecked(
            inst.host_ref.as_obj(),
            m.register_view,
            ReturnType::Primitive(Primitive::Int),
            &[JValue::Object(&obj).as_jni()],
        )
        .ok()
        .and_then(|v| v.i().ok())
        .unwrap_or(-1);
    let _ = env.delete_local_ref(obj);
    Box::into_raw(Box::new(AndroidViewHandle { gref, id })) as *mut c_void
}

unsafe extern "C" fn cb_create_custom_view(
    ctx: *mut c_void,
    view_kind: u32,
    custom_type_id: u32,
) -> *mut c_void {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return std::ptr::null_mut() };
    let m = METHODS.get().unwrap();
    let res = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.create_custom_view,
        ReturnType::Object,
        &[
            JValue::Int(view_kind as jint).as_jni(),
            JValue::Int(custom_type_id as jint).as_jni(),
        ],
    );
    let Ok(val) = res else { return std::ptr::null_mut() };
    let Ok(obj) = val.l() else { return std::ptr::null_mut() };
    if obj.is_null() {
        return std::ptr::null_mut();
    }
    let Ok(gref) = env.new_global_ref(&obj) else { return std::ptr::null_mut() };
    let id = env
        .call_method_unchecked(
            inst.host_ref.as_obj(),
            m.register_view,
            ReturnType::Primitive(Primitive::Int),
            &[JValue::Object(&obj).as_jni()],
        )
        .ok()
        .and_then(|v| v.i().ok())
        .unwrap_or(-1);
    let _ = env.delete_local_ref(obj);
    Box::into_raw(Box::new(AndroidViewHandle { gref, id })) as *mut c_void
}

unsafe extern "C" fn cb_release_view(ctx: *mut c_void, view: *mut c_void) {
    if !view.is_null() {
        let view_key = view as usize;
        let handle = Box::from_raw(view as *mut AndroidViewHandle);
        if !ctx.is_null() {
            let inst = &*(ctx as *const AndroidDirectInstance);
            inst.effects_cache.borrow_mut().remove(&view_key);
            inst.text_extras_cache.borrow_mut().remove(&view_key);
            if handle.id >= 0 && !inst.host_ref.as_obj().is_null() {
                if let Some(mut env) = inst.env() {
                    inst.flush_pending_translations(&mut env);
                    let m = METHODS.get().unwrap();
                    let _ = env.call_method_unchecked(
                        inst.host_ref.as_obj(),
                        m.unregister_view,
                        ReturnType::Primitive(Primitive::Void),
                        &[JValue::Int(handle.id as jint).as_jni()],
                    );
                }
            }
        }
        drop(handle);
    }
}

pub(crate) unsafe fn view_obj(view: *mut c_void) -> jobject {
    if view.is_null() {
        std::ptr::null_mut()
    } else {
        (*(view as *const AndroidViewHandle)).gref.as_obj().as_raw()
    }
}

unsafe fn view_id(view: *mut c_void) -> i32 {
    if view.is_null() {
        -1
    } else {
        (*(view as *const AndroidViewHandle)).id
    }
}

unsafe extern "C" fn cb_insert_child(
    ctx: *mut c_void,
    parent: *mut c_void,
    child: *mut c_void,
    index: i32,
) {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let p = JObject::from_raw(view_obj(parent));
    let c = JObject::from_raw(view_obj(child));
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.insert_child,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&p).as_jni(),
            JValue::Object(&c).as_jni(),
            JValue::Int(index as jint).as_jni(),
        ],
    );
    std::mem::forget(p);
    std::mem::forget(c);
}

unsafe extern "C" fn cb_remove_child(ctx: *mut c_void, parent: *mut c_void, child: *mut c_void) {
    let inst = &*(ctx as *const AndroidDirectInstance);
    if inst.host_ref.as_obj().is_null() {
        return;
    }
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let p_obj = view_obj(parent);
    let c_obj = view_obj(child);
    if p_obj.is_null() || c_obj.is_null() {
        return;
    }
    let p = JObject::from_raw(p_obj);
    let c = JObject::from_raw(c_obj);
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.remove_child,
        ReturnType::Primitive(Primitive::Void),
        &[JValue::Object(&p).as_jni(), JValue::Object(&c).as_jni()],
    );
    std::mem::forget(p);
    std::mem::forget(c);
}

unsafe extern "C" fn cb_set_frame(
    ctx: *mut c_void,
    view: *mut c_void,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
) {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let v = JObject::from_raw(view_obj(view));
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.set_frame,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Float(x).as_jni(),
            JValue::Float(y).as_jni(),
            JValue::Float(w).as_jni(),
            JValue::Float(h).as_jni(),
        ],
    );
    std::mem::forget(v);
}

unsafe extern "C" fn cb_set_visual(
    ctx: *mut c_void,
    view: *mut c_void,
    visual: *const AppliedVisual,
) {
    if visual.is_null() {
        return;
    }
    let vis = &*visual;
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let v = JObject::from_raw(view_obj(view));
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.set_visual,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Int(vis.bg_argb as jint).as_jni(),
            JValue::Float(vis.radius_tl).as_jni(),
            JValue::Float(vis.radius_tr).as_jni(),
            JValue::Float(vis.radius_br).as_jni(),
            JValue::Float(vis.radius_bl).as_jni(),
            JValue::Float(vis.border_width).as_jni(),
            JValue::Int(vis.border_argb as jint).as_jni(),
            JValue::Float(vis.opacity).as_jni(),
            JValue::Int(if vis.overflow_clip { 1 } else { 0 }).as_jni(),
            JValue::Float(vis.shadow.elevation).as_jni(),
            JValue::Int(vis.z_index as jint).as_jni(),
            // Bits 0-7: border_style (style, side mask); bit 8: background-clip padding-box;
            // bit 9: border_is_ring (spread-only box-shadow ring, painted outside bounds).
            JValue::Int(
                vis.border_style as jint
                    | ((vis.background_clip as jint & 1) << 8)
                    // Bits 9 and 10 carry the outer ring and above-flow paint level.
                    | (((vis.border_curve as jint >> 1) & 3) << 9),
            ).as_jni(),
        ],
    );
    // Sides of different widths (`border-width: 2px 8px`): setVisual sent the widest for all.
    let w = vis.border_widths;
    let first = w.iter().copied().find(|&x| x > 0.0);
    if first.is_some_and(|f| w.iter().any(|&x| x > 0.0 && x != f)) {
        let _ = env.call_method_unchecked(
            inst.host_ref.as_obj(),
            m.apply_border_widths,
            ReturnType::Primitive(Primitive::Void),
            &[
                JValue::Object(&v).as_jni(),
                JValue::Float(w[0]).as_jni(),
                JValue::Float(w[1]).as_jni(),
                JValue::Float(w[2]).as_jni(),
                JValue::Float(w[3]).as_jni(),
            ],
        );
    }
    let s = &vis.shadow;
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.apply_shadow,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Int(s.color_argb as jint).as_jni(),
            JValue::Float(s.offset_x).as_jni(),
            JValue::Float(s.offset_y).as_jni(),
            JValue::Float(s.radius).as_jni(),
            JValue::Float(s.opacity).as_jni(),
        ],
    );
    let g = &vis.gradient;
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.apply_gradient,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Float(g.angle_deg).as_jni(),
            JValue::Int(g.stop_count as jint).as_jni(),
            JValue::Int(g.colors[0] as jint).as_jni(),
            JValue::Int(g.colors[1] as jint).as_jni(),
            JValue::Int(g.colors[2] as jint).as_jni(),
            JValue::Int(g.colors[3] as jint).as_jni(),
            JValue::Float(g.stops[0]).as_jni(),
            JValue::Float(g.stops[1]).as_jni(),
            JValue::Float(g.stops[2]).as_jni(),
            JValue::Float(g.stops[3]).as_jni(),
        ],
    );
    std::mem::forget(v);
}

unsafe extern "C" fn cb_set_sticky(
    ctx: *mut c_void,
    view: *mut c_void,
    constraint: *const StickyConstraint,
) {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let v = JObject::from_raw(view_obj(view));
    let sc = if constraint.is_null() {
        StickyConstraint::default()
    } else {
        *constraint
    };
    if sc.edge_mask != 0 {
        inst.has_sticky.store(true, Ordering::Relaxed);
    }
    inst.flush_pending_translations(&mut env);
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.apply_sticky,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Int(sc.edge_mask as jint).as_jni(),
            JValue::Float(sc.inset_top).as_jni(),
            JValue::Float(sc.inset_right).as_jni(),
            JValue::Float(sc.inset_bottom).as_jni(),
            JValue::Float(sc.inset_left).as_jni(),
            JValue::Float(sc.flow_x).as_jni(),
            JValue::Float(sc.flow_y).as_jni(),
            JValue::Float(sc.flow_w).as_jni(),
            JValue::Float(sc.flow_h).as_jni(),
            JValue::Float(sc.limit_x).as_jni(),
            JValue::Float(sc.limit_y).as_jni(),
            JValue::Float(sc.limit_w).as_jni(),
            JValue::Float(sc.limit_h).as_jni(),
        ],
    );
    std::mem::forget(v);
}

unsafe extern "C" fn cb_set_transform(
    ctx: *mut c_void,
    view: *mut c_void,
    transform: *const Transform2D,
    origin_x: f32,
    origin_y: f32,
) {
    if transform.is_null() {
        return;
    }
    let tr = &*transform;
    let inst = &*(ctx as *const AndroidDirectInstance);
    let pure_translate = tr.a == 1.0
        && tr.b == 0.0
        && tr.c == 0.0
        && tr.d == 1.0
        && origin_x == 50.0
        && origin_y == 50.0;
    if pure_translate
        && inst.batching_translations.get()
        && !inst.has_sticky.load(Ordering::Relaxed)
        && !inst.has_non_translate.load(Ordering::Relaxed)
    {
        let id = view_id(view);
        if id >= 0 {
            inst.pending_tx_ids.borrow_mut().push(id);
            let mut xy = inst.pending_tx_xy.borrow_mut();
            xy.push(tr.tx);
            xy.push(tr.ty);
            return;
        }
    }
    if !pure_translate {
        inst.has_non_translate.store(true, Ordering::Relaxed);
    }
    let Some(mut env) = inst.env() else { return };
    if !pure_translate {
        inst.flush_pending_translations(&mut env);
    }
    let m = METHODS.get().unwrap();
    let v = JObject::from_raw(view_obj(view));
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.set_transform_matrix,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Float(tr.a).as_jni(),
            JValue::Float(tr.b).as_jni(),
            JValue::Float(tr.c).as_jni(),
            JValue::Float(tr.d).as_jni(),
            JValue::Float(tr.tx).as_jni(),
            JValue::Float(tr.ty).as_jni(),
            JValue::Float(origin_x).as_jni(),
            JValue::Float(origin_y).as_jni(),
        ],
    );
    std::mem::forget(v);
}

unsafe extern "C" fn cb_set_text(
    ctx: *mut c_void,
    view: *mut c_void,
    utf8: *const u8,
    len: usize,
    meta: *const AppliedTextMeta,
) {
    if meta.is_null() {
        return;
    }
    let tm = &*meta;
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let s = utf8_slice_to_str(utf8, len);
    let Ok(jstr) = env.new_string(s) else { return };
    let v = JObject::from_raw(view_obj(view));
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.set_text,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Object(&jstr).as_jni(),
            JValue::Int(tm.argb as jint).as_jni(),
            JValue::Float(tm.font_size).as_jni(),
            JValue::Int(tm.weight as jint).as_jni(),
            JValue::Int(tm.max_lines as jint).as_jni(),
            JValue::Int(tm.text_align as jint).as_jni(),
            JValue::Bool(if tm.italic != 0 { JNI_TRUE } else { JNI_FALSE }).as_jni(),
            JValue::Int(tm.text_decoration as jint).as_jni(),
            JValue::Int(tm.text_overflow as jint).as_jni(),
            JValue::Int(tm.direction as jint).as_jni(),
            JValue::Float(tm.line_height).as_jni(),
            JValue::Float(tm.letter_spacing).as_jni(),
            JValue::Float(tm.inset_top).as_jni(),
            JValue::Float(tm.inset_right).as_jni(),
            JValue::Float(tm.inset_bottom).as_jni(),
            JValue::Float(tm.inset_left).as_jni(),
        ],
    );
    let _ = env.delete_local_ref(jstr);
    std::mem::forget(v);
}

unsafe extern "C" fn cb_present_canvas(
    ctx: *mut c_void, view: *mut c_void, width: u32, height: u32, rgba: *const u8,
) {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    // presentCanvas copies the borrowed RGBA8 span into its reusable Bitmap synchronously.
    let Ok(buffer) = env.new_direct_byte_buffer(rgba.cast_mut(), width as usize * height as usize * 4) else { return };
    let v = JObject::from_raw(view_obj(view));
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        METHODS.get().unwrap().present_canvas,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Int(width as jint).as_jni(),
            JValue::Int(height as jint).as_jni(),
            JValue::Object(&buffer).as_jni(),
        ],
    );
    let _ = env.delete_local_ref(buffer);
}

unsafe extern "C" fn cb_set_image(
    ctx: *mut c_void,
    view: *mut c_void,
    src_utf8: *const u8,
    src_len: usize,
    spec: *const AppliedImageSpec,
) {
    let sp = if spec.is_null() {
        AppliedImageSpec {
            object_fit: 0,
            pos_x_pct: 0.5,
            pos_x_px: 0.0,
            pos_y_pct: 0.5,
            pos_y_px: 0.0,
            inset_top: 0.0,
            inset_right: 0.0,
            inset_bottom: 0.0,
            inset_left: 0.0,
        }
    } else {
        *spec
    };
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let s = utf8_slice_to_str(src_utf8, src_len);
    let Ok(jstr) = env.new_string(s) else { return };
    let v = JObject::from_raw(view_obj(view));
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.set_image,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Object(&jstr).as_jni(),
            JValue::Int(sp.object_fit as jint).as_jni(),
            JValue::Float(sp.pos_x_pct).as_jni(),
            JValue::Float(sp.pos_x_px).as_jni(),
            JValue::Float(sp.pos_y_pct).as_jni(),
            JValue::Float(sp.pos_y_px).as_jni(),
            JValue::Float(sp.inset_top).as_jni(),
            JValue::Float(sp.inset_right).as_jni(),
            JValue::Float(sp.inset_bottom).as_jni(),
            JValue::Float(sp.inset_left).as_jni(),
        ],
    );
    std::mem::forget(v);
}

unsafe extern "C" fn cb_set_custom_floats(
    ctx: *mut c_void,
    view: *mut c_void,
    custom_type_id: u32,
    data: *const f32,
    n: usize,
    accent_argb: u32,
) {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let mut slot = inst.scratch_floats.borrow_mut();
    let need_alloc = match slot.as_ref() {
        Some((_, len)) => *len != n,
        None => true,
    };
    if need_alloc {
        let Ok(arr) = env.new_float_array(n as i32) else { return };
        if let Ok(gref) = env.new_global_ref(&arr) {
            *slot = Some((gref, n));
        }
        let _ = env.delete_local_ref(arr);
    }
    let Some((gref, _)) = slot.as_ref() else { return };
    let arr = JFloatArray::from_raw(gref.as_obj().as_raw());
    if n > 0 && !data.is_null() {
        let slice = std::slice::from_raw_parts(data, n);
        let _ = env.set_float_array_region(&arr, 0, slice);
    }
    let v = JObject::from_raw(view_obj(view));
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.set_custom_floats,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Int(custom_type_id as jint).as_jni(),
            JValue::Object(&arr).as_jni(),
            JValue::Int(accent_argb as jint).as_jni(),
        ],
    );
    std::mem::forget(arr);
    std::mem::forget(v);
}

unsafe extern "C" fn cb_set_custom_payload(
    ctx: *mut c_void,
    view: *mut c_void,
    custom_type_id: u32,
    utf8: *const u8,
    len: usize,
) {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let s = utf8_slice_to_str(utf8, len);
    let Ok(jstr) = env.new_string(s) else { return };
    let v = JObject::from_raw(view_obj(view));
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.set_custom_payload,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Int(custom_type_id as jint).as_jni(),
            JValue::Object(&jstr).as_jni(),
        ],
    );
    std::mem::forget(v);
}

unsafe extern "C" fn cb_set_control(
    ctx: *mut c_void,
    view: *mut c_void,
    control_kind: u8,
    value_utf8: *const u8,
    value_len: usize,
    checked: u8,
    disabled: u8,
    numeric_value: f64,
) {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let s = utf8_slice_to_str(value_utf8, value_len);
    let Ok(jstr) = env.new_string(s) else { return };
    let v = JObject::from_raw(view_obj(view));
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.set_control,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Int(control_kind as jint).as_jni(),
            JValue::Object(&jstr).as_jni(),
            JValue::Bool(if checked != 0 { JNI_TRUE } else { JNI_FALSE }).as_jni(),
            JValue::Bool(if disabled != 0 { JNI_TRUE } else { JNI_FALSE }).as_jni(),
            JValue::Double(numeric_value).as_jni(),
        ],
    );
    std::mem::forget(v);
}

unsafe extern "C" fn cb_set_list_config(
    ctx: *mut c_void,
    view: *mut c_void,
    item_count: u32,
    item_height: f32,
    horizontal: u8,
) {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let v = JObject::from_raw(view_obj(view));
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.set_list_config,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Int(item_count as jint).as_jni(),
            JValue::Float(item_height).as_jni(),
            JValue::Bool(if horizontal != 0 { JNI_TRUE } else { JNI_FALSE }).as_jni(),
        ],
    );
    std::mem::forget(v);
}

unsafe extern "C" fn cb_set_scroll_to(
    ctx: *mut c_void,
    view: *mut c_void,
    x: f32,
    y: f32,
    animated: u8,
) {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let v = JObject::from_raw(view_obj(view));
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.set_scroll_to,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Float(x).as_jni(),
            JValue::Float(y).as_jni(),
            JValue::Bool(if animated != 0 { JNI_TRUE } else { JNI_FALSE }).as_jni(),
        ],
    );
    std::mem::forget(v);
}

unsafe extern "C" fn cb_set_handlers(
    ctx: *mut c_void,
    view: *mut c_void,
    node: *mut Node,
    mask: u32,
) {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let v = JObject::from_raw(view_obj(view));
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.set_handlers,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Long((node as usize) as jlong).as_jni(),
            JValue::Int(mask as jint).as_jni(),
        ],
    );
    std::mem::forget(v);
}

unsafe extern "C" fn cb_measure_text(
    ctx: *mut c_void,
    utf8: *const u8,
    len: usize,
    font_size: f32,
    weight: u16,
    max_lines: u8,
    max_w: f32,
    out_w: *mut f32,
    out_h: *mut f32,
) {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else {
        *out_w = 0.0;
        *out_h = 0.0;
        return;
    };
    let m = METHODS.get().unwrap();
    let s = utf8_slice_to_str(utf8, len);
    let Ok(jstr) = env.new_string(s) else {
        *out_w = 0.0;
        *out_h = 0.0;
        return;
    };
    let max_w_arg = if max_w.is_finite() { max_w } else { -1.0 };
    let res = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.measure_text,
        ReturnType::Primitive(Primitive::Long),
        &[
            JValue::Object(&jstr).as_jni(),
            JValue::Float(font_size).as_jni(),
            JValue::Int(weight as jint).as_jni(),
            JValue::Int(max_lines as jint).as_jni(),
            JValue::Float(max_w_arg).as_jni(),
        ],
    );
    let packed = res.ok().and_then(|v| v.j().ok()).unwrap_or(0) as u64;
    *out_w = f32::from_bits((packed >> 32) as u32);
    *out_h = f32::from_bits((packed & 0xFFFF_FFFF) as u32);
}

/// The core's `font_metrics`: the font `cb_measure_text` measures in (`BakeViewHost.fontMetrics`,
/// the measurer's own line metrics), so a line the core builds from them is the measured line.
unsafe extern "C" fn cb_font_metrics(
    ctx: *mut c_void,
    font_size: f32,
    weight: u16,
    out_ascent: *mut f32,
    out_descent: *mut f32,
    out_normal_line_height: *mut f32,
) -> u8 {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return 0 };
    let m = METHODS.get().unwrap();
    let res = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.font_metrics,
        ReturnType::Array,
        &[JValue::Float(font_size).as_jni(), JValue::Int(weight as jint).as_jni()],
    );
    let Some(obj) = res.ok().and_then(|v| v.l().ok()) else {
        let _ = env.exception_clear();
        return 0;
    };
    let arr = JFloatArray::from(obj);
    let mut out = [0f32; 3];
    let ok = env.get_float_array_region(&arr, 0, &mut out).is_ok();
    let _ = env.delete_local_ref(arr);
    if !ok {
        let _ = env.exception_clear();
        return 0;
    }
    *out_ascent = out[0];
    *out_descent = out[1];
    *out_normal_line_height = out[2];
    1
}

unsafe extern "C" fn cb_set_a11y(
    ctx: *mut c_void,
    view: *mut c_void,
    a11y: *const BakeA11yProps,
) {
    if view.is_null() || a11y.is_null() {
        return;
    }
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let p = &*a11y;
    let Ok(jlabel) = env.new_string(utf8_slice_to_str(p.label, p.label_len)) else { return };
    let Ok(jvalue) = env.new_string(utf8_slice_to_str(p.value, p.value_len)) else { return };
    let Ok(jtestid) = env.new_string(utf8_slice_to_str(p.test_id, p.test_id_len)) else { return };
    let v = JObject::from_raw(view_obj(view));
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.set_a11y,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Int(p.role as jint).as_jni(),
            JValue::Int(p.heading_level as jint).as_jni(),
            JValue::Int(p.flags as jint).as_jni(),
            JValue::Object(&jlabel).as_jni(),
            JValue::Object(&jvalue).as_jni(),
            JValue::Object(&jtestid).as_jni(),
        ],
    );
    std::mem::forget(v);
}

unsafe extern "C" fn cb_set_focus(ctx: *mut c_void, view: *mut c_void, focused: u8) {
    if view.is_null() {
        return;
    }
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let v = JObject::from_raw(view_obj(view));
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.set_focus,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Bool(if focused != 0 { JNI_TRUE } else { JNI_FALSE }).as_jni(),
        ],
    );
    std::mem::forget(v);
}

unsafe extern "C" fn cb_set_background_image(
    ctx: *mut c_void,
    view: *mut c_void,
    url: *const u8,
    url_len: usize,
    spec: *const AppliedBgImageSpec,
) {
    if view.is_null() {
        return;
    }
    let sp = if spec.is_null() {
        AppliedBgImageSpec {
            size_mode: 0,
            repeat_mode: 0,
            width_auto: 1,
            height_auto: 1,
            width_pct: 0.0,
            width_px: 0.0,
            height_pct: 0.0,
            height_px: 0.0,
            pos_x_pct: 0.0,
            pos_x_px: 0.0,
            pos_y_pct: 0.0,
            pos_y_px: 0.0,
        }
    } else {
        *spec
    };
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let Ok(jurl) = env.new_string(utf8_slice_to_str(url, url_len)) else { return };
    let v = JObject::from_raw(view_obj(view));
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.set_background_image,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Object(&v).as_jni(),
            JValue::Object(&jurl).as_jni(),
            JValue::Int(sp.size_mode as jint).as_jni(),
            JValue::Int(sp.repeat_mode as jint).as_jni(),
            JValue::Bool(if sp.width_auto != 0 { JNI_TRUE } else { JNI_FALSE }).as_jni(),
            JValue::Bool(if sp.height_auto != 0 { JNI_TRUE } else { JNI_FALSE }).as_jni(),
            JValue::Float(sp.width_pct).as_jni(),
            JValue::Float(sp.width_px).as_jni(),
            JValue::Float(sp.height_pct).as_jni(),
            JValue::Float(sp.height_px).as_jni(),
            JValue::Float(sp.pos_x_pct).as_jni(),
            JValue::Float(sp.pos_x_px).as_jni(),
            JValue::Float(sp.pos_y_pct).as_jni(),
            JValue::Float(sp.pos_y_px).as_jni(),
        ],
    );
    std::mem::forget(v);
}

unsafe extern "C" fn cb_on_motion_end(
    ctx: *mut c_void,
    node: *mut Node,
    is_animation: u8,
    name: *const u8,
    name_len: usize,
    elapsed_ms: f64,
) {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let Ok(jname) = env.new_string(utf8_slice_to_str(name, name_len)) else { return };
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.on_motion_end,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Long((node as usize) as jlong).as_jni(),
            JValue::Bool(if is_animation != 0 { JNI_TRUE } else { JNI_FALSE }).as_jni(),
            JValue::Object(&jname).as_jni(),
            JValue::Double(elapsed_ms).as_jni(),
        ],
    );
}

// --- Direct bake-jsi JsiEnvC callbacks ---

#[cfg(feature = "hermes")]
unsafe extern "C" fn jsi_schedule_timeout(ctx: *mut c_void, id: u32, delay_ms: f64, repeat: u8) {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.schedule_timeout,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Int(id as jint).as_jni(),
            JValue::Double(delay_ms).as_jni(),
            JValue::Bool(if repeat != 0 { JNI_TRUE } else { JNI_FALSE }).as_jni(),
        ],
    );
}

#[cfg(feature = "hermes")]
unsafe extern "C" fn jsi_cancel_timeout(ctx: *mut c_void, id: u32) {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.cancel_timeout,
        ReturnType::Primitive(Primitive::Void),
        &[JValue::Int(id as jint).as_jni()],
    );
}

#[cfg(feature = "hermes")]
unsafe extern "C" fn jsi_request_raf(ctx: *mut c_void, id: u32) {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.request_raf,
        ReturnType::Primitive(Primitive::Void),
        &[JValue::Int(id as jint).as_jni()],
    );
}

#[cfg(feature = "hermes")]
unsafe extern "C" fn jsi_cancel_raf(ctx: *mut c_void, id: u32) {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.cancel_raf,
        ReturnType::Primitive(Primitive::Void),
        &[JValue::Int(id as jint).as_jni()],
    );
}

#[cfg(feature = "hermes")]
unsafe extern "C" fn jsi_now_ms(ctx: *mut c_void) -> f64 {
    let inst = &*(ctx as *const AndroidDirectInstance);
    inst.start_time.elapsed().as_secs_f64() * 1000.0
}

#[cfg(feature = "hermes")]
unsafe extern "C" fn jsi_console_log(ctx: *mut c_void, level: c_int, msg: *const c_char) {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let s = if msg.is_null() { "" } else { CStr::from_ptr(msg).to_str().unwrap_or("") };
    let Ok(jstr) = env.new_string(s) else { return };
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.log_js,
        ReturnType::Primitive(Primitive::Void),
        &[JValue::Int(level).as_jni(), JValue::Object(&jstr).as_jni()],
    );
}

#[cfg(feature = "hermes")]
unsafe extern "C" fn jsi_set_screen_group(ctx: *mut c_void, group: *const c_char) {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let s = if group.is_null() { "" } else { CStr::from_ptr(group).to_str().unwrap_or("") };
    let Ok(jstr) = env.new_string(s) else { return };
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.set_screen_group,
        ReturnType::Primitive(Primitive::Void),
        &[JValue::Object(&jstr).as_jni()],
    );
}

#[cfg(feature = "hermes")]
unsafe extern "C" fn jsi_release_chunk_box(_release_ctx: *mut c_void, ptr: *const u8, len: usize) {
    if !ptr.is_null() && len > 0 {
        let _ = Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr as *mut u8, len));
    }
}

#[cfg(feature = "hermes")]
unsafe extern "C" fn jsi_load_chunk(
    ctx: *mut c_void,
    chunk_id: *const c_char,
    out_ptr: *mut *const u8,
    out_len: *mut usize,
    out_release: *mut Option<unsafe extern "C" fn(release_ctx: *mut c_void, ptr: *const u8, len: usize)>,
    out_release_ctx: *mut *mut c_void,
    err_buf: *mut c_char,
    err_cap: usize,
) -> c_int {
    let write_err = |msg: &str| {
        if !err_buf.is_null() && err_cap > 1 {
            let bytes = msg.as_bytes();
            let n = bytes.len().min(err_cap - 1);
            std::ptr::copy_nonoverlapping(bytes.as_ptr(), err_buf as *mut u8, n);
            *err_buf.add(n) = 0;
        }
    };
    if ctx.is_null() || chunk_id.is_null() {
        write_err("null ctx or chunk_id");
        return -1;
    }
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else {
        write_err("JNIEnv unavailable");
        return -1;
    };
    let m = METHODS.get().unwrap();
    let s = CStr::from_ptr(chunk_id).to_str().unwrap_or("");
    let Ok(jstr) = env.new_string(s) else {
        write_err("failed to allocate chunk_id jstring");
        return -1;
    };
    let ret = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.load_chunk,
        ReturnType::Object,
        &[JValue::Object(&jstr).as_jni()],
    );
    let Ok(JValueOwned::Object(obj)) = ret else {
        let _ = env.exception_clear();
        write_err(&format!("loadChunk threw for {}", s));
        return -1;
    };
    if obj.is_null() {
        write_err(&format!("chunk not found: {}", s));
        return -1;
    }
    let jarr = jni::objects::JByteArray::from(obj);
    let Ok(bytes) = env.convert_byte_array(&jarr) else {
        write_err(&format!("failed to read chunk bytes: {}", s));
        return -1;
    };
    if bytes.is_empty() {
        write_err(&format!("empty chunk: {}", s));
        return -1;
    }
    let boxed: Box<[u8]> = bytes.into_boxed_slice();
    let len = boxed.len();
    let raw = Box::into_raw(boxed) as *mut u8;
    *out_ptr = raw as *const u8;
    *out_len = len;
    *out_release = Some(jsi_release_chunk_box);
    *out_release_ctx = std::ptr::null_mut();
    1
}

#[cfg(feature = "hermes")]
unsafe extern "C" fn jsi_on_commit(ctx: *mut c_void, stats: CommitStats) {
    let inst = &mut *(ctx as *mut AndroidDirectInstance);
    inst.last_commit = stats;
    crate::css_extras::sync_android_css_extras(inst);
    if let Some(mut env) = inst.env() {
        if let Some(m) = METHODS.get() {
            let _ = env.call_method_unchecked(
                inst.host_ref.as_obj(),
                m.on_commit,
                ReturnType::Primitive(Primitive::Void),
                &[],
            );
        }
    }
}

#[cfg(feature = "hermes")]
unsafe fn find_node_by_key(node: *mut Node, target_key: u64) -> *mut Node {
    if node.is_null() {
        return std::ptr::null_mut();
    }
    if ((node as usize as u64) & 0x0000_FFFF_FFFF_FFFF) == target_key {
        return node;
    }
    for &c in &(*node).children {
        let found = find_node_by_key(c, target_key);
        if !found.is_null() {
            return found;
        }
    }
    std::ptr::null_mut()
}

unsafe fn find_node_by_view(env: &JNIEnv, node: *mut Node, target: &JObject) -> *mut Node {
    if node.is_null() {
        return std::ptr::null_mut();
    }
    let view = (*node).view;
    if !view.is_null() {
        let gref = &(*(view as *const AndroidViewHandle)).gref;
        if env.is_same_object(gref.as_obj(), target).unwrap_or(false) {
            return node;
        }
    }
    for &c in &(*node).children {
        let found = find_node_by_view(env, c, target);
        if !found.is_null() {
            return found;
        }
    }
    std::ptr::null_mut()
}

#[cfg(feature = "hermes")]
fn jsi_value_to_jobject<'local>(env: &mut JNIEnv<'local>, val: &JsiValue, depth: u32) -> JObject<'local> {
    if depth > 32 {
        return JObject::null();
    }
    match val {
        JsiValue::Undefined | JsiValue::Null => JObject::null(),
        JsiValue::Bool(b) => env
            .call_static_method(
                "java/lang/Boolean",
                "valueOf",
                "(Z)Ljava/lang/Boolean;",
                &[JValue::Bool(if *b { JNI_TRUE } else { JNI_FALSE })],
            )
            .and_then(|v| v.l())
            .unwrap_or_else(|_| JObject::null()),
        JsiValue::Number(n) => env
            .call_static_method(
                "java/lang/Double",
                "valueOf",
                "(D)Ljava/lang/Double;",
                &[JValue::Double(*n)],
            )
            .and_then(|v| v.l())
            .unwrap_or_else(|_| JObject::null()),
        JsiValue::String(s) => env
            .new_string(s)
            .map(JObject::from)
            .unwrap_or_else(|_| JObject::null()),
        JsiValue::Bytes(bytes) => env
            .byte_array_from_slice(bytes)
            .map(JObject::from)
            .unwrap_or_else(|_| JObject::null()),
        JsiValue::Array(items) => {
            let Ok(list) = env.new_object(
                "java/util/ArrayList",
                "(I)V",
                &[JValue::Int(items.len() as jint)],
            ) else {
                return JObject::null();
            };
            for item in items {
                let elem = jsi_value_to_jobject(env, item, depth + 1);
                let _ = env.call_method(&list, "add", "(Ljava/lang/Object;)Z", &[JValue::Object(&elem)]);
                let _ = env.delete_local_ref(elem);
            }
            list
        }
        JsiValue::Object(entries) => {
            let Ok(map) = env.new_object(
                "java/util/LinkedHashMap",
                "(I)V",
                &[JValue::Int(entries.len().max(1) as jint)],
            ) else {
                return JObject::null();
            };
            for (k, v) in entries {
                let Ok(jk) = env.new_string(k) else { continue };
                let jv = jsi_value_to_jobject(env, v, depth + 1);
                let _ = env.call_method(
                    &map,
                    "put",
                    "(Ljava/lang/Object;Ljava/lang/Object;)Ljava/lang/Object;",
                    &[JValue::Object(&jk), JValue::Object(&jv)],
                );
                let _ = env.delete_local_ref(jk);
                let _ = env.delete_local_ref(jv);
            }
            map
        }
    }
}

#[cfg(feature = "hermes")]
fn jobject_to_jsi_value<'local>(env: &mut JNIEnv<'local>, obj: &JObject<'local>, depth: u32) -> JsiValue {
    if depth > 32 || obj.is_null() {
        return JsiValue::Null;
    }
    if env.is_instance_of(obj, "java/lang/String").unwrap_or(false) {
        let jstr = unsafe { JString::from_raw(obj.as_raw()) };
        let res = env.get_string(&jstr).map(|s| JsiValue::String(s.into())).unwrap_or(JsiValue::Null);
        std::mem::forget(jstr);
        return res;
    }
    if env.is_instance_of(obj, "java/lang/Boolean").unwrap_or(false) {
        let b = env
            .call_method(obj, "booleanValue", "()Z", &[])
            .and_then(|v| v.z())
            .unwrap_or(false);
        return JsiValue::Bool(b);
    }
    if env.is_instance_of(obj, "java/lang/Number").unwrap_or(false) {
        let n = env
            .call_method(obj, "doubleValue", "()D", &[])
            .and_then(|v| v.d())
            .unwrap_or(0.0);
        return JsiValue::Number(n);
    }
    if env.is_instance_of(obj, "[B").unwrap_or(false) {
        let barr = unsafe { JByteArray::from_raw(obj.as_raw()) };
        let bytes = env.convert_byte_array(&barr).unwrap_or_default();
        std::mem::forget(barr);
        return JsiValue::Bytes(bytes);
    }
    if env.is_instance_of(obj, "java/util/List").unwrap_or(false) {
        let size = env
            .call_method(obj, "size", "()I", &[])
            .and_then(|v| v.i())
            .unwrap_or(0)
            .max(0) as usize;
        let mut items = Vec::with_capacity(size);
        for i in 0..size {
            if let Ok(elem) = env.call_method(obj, "get", "(I)Ljava/lang/Object;", &[JValue::Int(i as jint)]).and_then(|v| v.l()) {
                items.push(jobject_to_jsi_value(env, &elem, depth + 1));
                let _ = env.delete_local_ref(elem);
            } else {
                items.push(JsiValue::Null);
            }
        }
        return JsiValue::Array(items);
    }
    if env.is_instance_of(obj, "[Ljava/lang/Object;").unwrap_or(false) {
        let oarr = unsafe { JObjectArray::from_raw(obj.as_raw()) };
        let len = env.get_array_length(&oarr).unwrap_or(0).max(0) as usize;
        let mut items = Vec::with_capacity(len);
        for i in 0..len {
            if let Ok(elem) = env.get_object_array_element(&oarr, i as jint) {
                items.push(jobject_to_jsi_value(env, &elem, depth + 1));
                let _ = env.delete_local_ref(elem);
            } else {
                items.push(JsiValue::Null);
            }
        }
        std::mem::forget(oarr);
        return JsiValue::Array(items);
    }
    if env.is_instance_of(obj, "java/util/Map").unwrap_or(false) {
        let mut entries = Vec::new();
        if let Ok(entry_set) = env.call_method(obj, "entrySet", "()Ljava/util/Set;", &[]).and_then(|v| v.l()) {
            if let Ok(iter) = env.call_method(&entry_set, "iterator", "()Ljava/util/Iterator;", &[]).and_then(|v| v.l()) {
                while env.call_method(&iter, "hasNext", "()Z", &[]).and_then(|v| v.z()).unwrap_or(false) {
                    if let Ok(entry) = env.call_method(&iter, "next", "()Ljava/lang/Object;", &[]).and_then(|v| v.l()) {
                        let k_obj = env.call_method(&entry, "getKey", "()Ljava/lang/Object;", &[]).and_then(|v| v.l()).ok();
                        let v_obj = env.call_method(&entry, "getValue", "()Ljava/lang/Object;", &[]).and_then(|v| v.l()).ok();
                        if let Some(ko) = k_obj {
                            if !ko.is_null() {
                                let k_str = if env.is_instance_of(&ko, "java/lang/String").unwrap_or(false) {
                                    let js = unsafe { JString::from_raw(ko.as_raw()) };
                                    let s = env.get_string(&js).map(String::from).unwrap_or_default();
                                    std::mem::forget(js);
                                    s
                                } else {
                                    env.call_method(&ko, "toString", "()Ljava/lang/String;", &[])
                                        .and_then(|v| v.l())
                                        .ok()
                                        .and_then(|s_obj| {
                                            let js = JString::from(s_obj);
                                            env.get_string(&js).ok().map(String::from)
                                        })
                                        .unwrap_or_default()
                                };
                                let val = match &v_obj {
                                    Some(vo) => jobject_to_jsi_value(env, vo, depth + 1),
                                    None => JsiValue::Null,
                                };
                                entries.push((k_str, val));
                            }
                            let _ = env.delete_local_ref(ko);
                        }
                        if let Some(vo) = v_obj {
                            let _ = env.delete_local_ref(vo);
                        }
                        let _ = env.delete_local_ref(entry);
                    }
                }
                let _ = env.delete_local_ref(iter);
            }
            let _ = env.delete_local_ref(entry_set);
        }
        return JsiValue::Object(entries);
    }
    if let Ok(s_obj) = env.call_method(obj, "toString", "()Ljava/lang/String;", &[]).and_then(|v| v.l()) {
        if !s_obj.is_null() {
            let js = JString::from(s_obj);
            if let Ok(s) = env.get_string(&js) {
                return JsiValue::String(s.into());
            }
        }
    }
    JsiValue::Null
}

#[cfg(feature = "hermes")]
unsafe fn unpack_jsi_call_result<'local>(
    env: &mut JNIEnv<'local>,
    res: jni::errors::Result<jni::objects::JValueGen<JObject<'local>>>,
    out_result: *mut *mut BakeJsiValueRaw,
    err_buf: *mut c_char,
    err_cap: usize,
    fallback_err: &[u8],
) -> c_int {
    let write_err = |bytes: &[u8]| {
        if !err_buf.is_null() && err_cap > 0 {
            let n = bytes.len().min(err_cap.saturating_sub(1));
            std::ptr::copy_nonoverlapping(bytes.as_ptr() as *const c_char, err_buf, n);
            *err_buf.add(n) = 0;
        }
    };
    match res.and_then(|v| v.l()) {
        Ok(obj) if !obj.is_null() => {
            let arr = JObjectArray::from(obj);
            let mode = env
                .get_object_array_element(&arr, 0)
                .ok()
                .and_then(|m_obj| {
                    let v = env.call_method(&m_obj, "intValue", "()I", &[]).and_then(|x| x.i()).ok();
                    let _ = env.delete_local_ref(m_obj);
                    v
                })
                .unwrap_or(-1);
            let payload_obj = env.get_object_array_element(&arr, 1).unwrap_or_else(|_| JObject::null());
            let rc = match mode {
                2 => 2,
                1 => {
                    let val = jobject_to_jsi_value(env, &payload_obj, 0);
                    *out_result = val.to_raw();
                    1
                }
                _ => {
                    let err_msg = match jobject_to_jsi_value(env, &payload_obj, 0) {
                        JsiValue::String(s) if !s.is_empty() => s,
                        _ => String::from_utf8_lossy(fallback_err).into_owned(),
                    };
                    write_err(err_msg.as_bytes());
                    -1
                }
            };
            let _ = env.delete_local_ref(payload_obj);
            rc
        }
        _ => {
            if env.exception_check().unwrap_or(false) {
                let _ = env.exception_clear();
            }
            write_err(fallback_err);
            -1
        }
    }
}

#[cfg(feature = "hermes")]
unsafe extern "C" fn jsi_invoke_module(
    ctx: *mut c_void,
    req_id: u32,
    mod_name: *const c_char,
    meth_name: *const c_char,
    args: *const BakeJsiValueRaw,
    out_result: *mut *mut BakeJsiValueRaw,
    err_buf: *mut c_char,
    err_cap: usize,
) -> c_int {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return -1 };
    let m = METHODS.get().unwrap();
    let Ok(jm) = env.new_string(CStr::from_ptr(mod_name).to_string_lossy().as_ref()) else { return -1 };
    let Ok(jf) = env.new_string(CStr::from_ptr(meth_name).to_string_lossy().as_ref()) else { return -1 };
    let args_val = JsiValue::from_raw(args);
    let ja = jsi_value_to_jobject(&mut env, &args_val, 0);
    let res = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.invoke_module_jsi,
        ReturnType::Object,
        &[
            JValue::Int(req_id as jint).as_jni(),
            JValue::Object(&jm).as_jni(),
            JValue::Object(&jf).as_jni(),
            JValue::Object(&ja).as_jni(),
        ],
    );
    let _ = env.delete_local_ref(ja);
    unpack_jsi_call_result(&mut env, res, out_result, err_buf, err_cap, b"module call failed")
}

#[cfg(feature = "hermes")]
unsafe extern "C" fn jsi_invoke_view_command(
    ctx: *mut c_void,
    _req_id: u32,
    node_key: f64,
    view_name: *const c_char,
    cmd_name: *const c_char,
    args: *const BakeJsiValueRaw,
    out_result: *mut *mut BakeJsiValueRaw,
    err_buf: *mut c_char,
    err_cap: usize,
) -> c_int {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return -1 };
    let m = METHODS.get().unwrap();
    let target_key = (node_key as u64) & 0x0000_FFFF_FFFF_FFFF;
    let node = if target_key != 0 {
        find_node_by_key(inst.doc.root, target_key)
    } else {
        std::ptr::null_mut()
    };
    let raw_view = if !node.is_null() { view_obj((*node).view) } else { std::ptr::null_mut() };
    let v = JObject::from_raw(raw_view);
    let vn = if view_name.is_null() { "" } else { CStr::from_ptr(view_name).to_str().unwrap_or("") };
    let cn = if cmd_name.is_null() { "" } else { CStr::from_ptr(cmd_name).to_str().unwrap_or("") };
    let Ok(jvn) = env.new_string(vn) else {
        std::mem::forget(v);
        return -1;
    };
    let Ok(jcn) = env.new_string(cn) else {
        std::mem::forget(v);
        return -1;
    };
    let args_val = JsiValue::from_raw(args);
    let ja = jsi_value_to_jobject(&mut env, &args_val, 0);
    let res = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.invoke_view_command_jsi,
        ReturnType::Object,
        &[
            JValue::Object(&v).as_jni(),
            JValue::Long(target_key as jlong).as_jni(),
            JValue::Object(&jvn).as_jni(),
            JValue::Object(&jcn).as_jni(),
            JValue::Object(&ja).as_jni(),
        ],
    );
    std::mem::forget(v);
    let _ = env.delete_local_ref(ja);
    unpack_jsi_call_result(&mut env, res, out_result, err_buf, err_cap, b"view command failed")
}

#[cfg(feature = "hermes")]
unsafe extern "C" fn jsi_fetch_start(
    ctx: *mut c_void,
    req_id: u32,
    url: *const c_char,
    method: *const c_char,
    headers: *const BakeJsiValueRaw,
    body: *const c_char,
) {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let Ok(ju) = env.new_string(CStr::from_ptr(url).to_string_lossy().as_ref()) else { return };
    let Ok(jm) = env.new_string(CStr::from_ptr(method).to_string_lossy().as_ref()) else { return };
    let headers_val = JsiValue::from_raw(headers);
    let jh = jsi_value_to_jobject(&mut env, &headers_val, 0);
    let body_s = if body.is_null() { "" } else { CStr::from_ptr(body).to_str().unwrap_or("") };
    let Ok(jb) = env.new_string(body_s) else {
        let _ = env.delete_local_ref(jh);
        return;
    };
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.fetch_start_jsi,
        ReturnType::Primitive(Primitive::Void),
        &[
            JValue::Int(req_id as jint).as_jni(),
            JValue::Object(&ju).as_jni(),
            JValue::Object(&jm).as_jni(),
            JValue::Object(&jh).as_jni(),
            JValue::Object(&jb).as_jni(),
        ],
    );
    let _ = env.delete_local_ref(jh);
}

// --- Exported JNI entry points for com.bakenative.BakeNativeRootView ---

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeCreate<'local>(
    mut env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    view_host: JObject<'local>,
    root_view: JObject<'local>,
) -> jlong {
    ensure_methods(&mut env);
    let vm = env.get_java_vm().expect("get_java_vm");
    let host_ref = env.new_global_ref(view_host).expect("host_ref");
    let root_view_ref = env.new_global_ref(root_view).expect("root_view_ref");
    let root_box = Box::into_raw(Box::new(AndroidViewHandle {
        gref: root_view_ref.clone(),
        id: -1,
    })) as *mut c_void;

    let mut inst = Box::new(AndroidDirectInstance {
        vm,
        host_ref,
        root_view_ref,
        #[cfg(feature = "hermes")]
        runtime: None,
        doc: Doc::new(HostCallbacks::default(), root_box),
        start_time: Instant::now(),
        _platform_cstr: CString::new("android").unwrap(),
        last_commit: CommitStats::default(),
        pre_eval_scripts: Vec::new(),
        #[cfg(feature = "hermes")]
        pre_eval_globals: Vec::new(),
        screen: None,
        screen_group: None,
        screen_params_json: None,
        has_sticky: AtomicBool::new(false),
        has_non_translate: AtomicBool::new(false),
        batching_translations: Cell::new(false),
        pending_tx_ids: RefCell::new(Vec::new()),
        pending_tx_xy: RefCell::new(Vec::new()),
        scratch_tx_ids: RefCell::new(None),
        scratch_tx_xy: RefCell::new(None),
        scratch_floats: RefCell::new(None),
        effects_cache: RefCell::new(std::collections::HashMap::new()),
        text_extras_cache: RefCell::new(std::collections::HashMap::new()),
        inline_fragments_cache: RefCell::new(std::collections::HashMap::new()),
        backdrop_blur_cache: RefCell::new(std::collections::HashMap::new()),
    });
    let inst_ptr: *mut AndroidDirectInstance = &mut *inst;
    inst.doc.present_canvas = Some(cb_present_canvas);
    inst.doc.styled_measure = Some(crate::css_extras::cb_styled_measure_text);
    inst.doc.styled_font_metrics = Some(crate::css_extras::cb_styled_font_metrics);
    inst.doc.supports_inline_fragments = true;
    inst.doc.host = HostCallbacks {
        ctx: inst_ptr as *mut c_void,
        create_view: Some(cb_create_view),
        create_custom_view: Some(cb_create_custom_view),
        release_view: Some(cb_release_view),
        insert_child: Some(cb_insert_child),
        remove_child: Some(cb_remove_child),
        set_frame: Some(cb_set_frame),
        set_visual: Some(cb_set_visual),
        set_transform: Some(cb_set_transform),
        set_text: Some(cb_set_text),
        set_image: Some(cb_set_image),
        set_custom_floats: Some(cb_set_custom_floats),
        set_custom_payload: Some(cb_set_custom_payload),
        set_control: Some(cb_set_control),
        set_list_config: Some(cb_set_list_config),
        set_sticky: Some(cb_set_sticky),
        set_scroll_to: Some(cb_set_scroll_to),
        set_handlers: Some(cb_set_handlers),
        measure_text: Some(cb_measure_text),
        set_a11y: Some(cb_set_a11y),
        set_focus: Some(cb_set_focus),
        set_background_image: Some(cb_set_background_image),
        on_motion_end: Some(cb_on_motion_end),
        font_metrics: Some(cb_font_metrics),
    };
    Box::into_raw(inst) as usize as jlong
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
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeLoadBaked<'local>(
    env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    baked_arr: JByteArray<'local>,
    hbc_arr: JByteArray<'local>,
) -> jint {
    if handle == 0 || baked_arr.is_null() {
        return -1;
    }
    let inst = &mut *(handle as usize as *mut AndroidDirectInstance);
    let Ok(baked_bytes) = env.convert_byte_array(&baked_arr) else { return -1 };
    let expected = if !hbc_arr.is_null() {
        env.convert_byte_array(&hbc_arr)
            .ok()
            .filter(|b| b.len() >= 20)
            .map(|b| compute_hbc_identity(&b))
    } else {
        None
    };
    match load_baked_with_params(&mut inst.doc, &baked_bytes, expected, inst.screen_params_json.as_deref()) {
        Ok(_) => 0,
        Err(e) => e as jint,
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeCommit<'local>(
    env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    w_dp: jfloat,
    h_dp: jfloat,
    dpr: jfloat,
) -> jlongArray {
    if handle == 0 {
        return std::ptr::null_mut();
    }
    let inst = &mut *(handle as usize as *mut AndroidDirectInstance);
    inst.doc.viewport_w = w_dp;
    inst.doc.viewport_h = h_dp;
    inst.doc.dpr = dpr;
    #[cfg(feature = "hermes")]
    if let Some(rt) = &inst.runtime {
        rt.update_viewport(w_dp, h_dp, dpr);
    }
    let stats = inst.doc.commit(w_dp, h_dp);
    inst.last_commit = stats;
    crate::css_extras::sync_android_css_extras(inst);
    let vals: [jlong; 3] = [
        stats.nodes_visited as jlong,
        stats.host_calls as jlong,
        (stats.layout_ms * 1000.0) as jlong,
    ];
    let Ok(out) = env.new_long_array(3) else { return std::ptr::null_mut() };
    let _ = env.set_long_array_region(&out, 0, &vals);
    out.into_raw()
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeStartHermesAndHydrate<'local>(
    env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    hbc_arr: JByteArray<'local>,
    w_dp: jfloat,
    h_dp: jfloat,
    dpr: jfloat,
) -> jlongArray {
    if handle == 0 || hbc_arr.is_null() {
        return std::ptr::null_mut();
    }
    let inst = &mut *(handle as usize as *mut AndroidDirectInstance);
    let baked_nodes = inst.doc.live_nodes.saturating_sub(1);
    let Ok(hbc_bytes) = env.convert_byte_array(&hbc_arr) else { return std::ptr::null_mut() };

    #[cfg(feature = "hermes")]
    let (create_us, eval_us) = {
        let t0 = Instant::now();
        let inst_ptr: *mut AndroidDirectInstance = inst;
        let jsi_env = JsiEnvC {
            ctx: inst_ptr as *mut c_void,
            schedule_timeout: Some(jsi_schedule_timeout),
            cancel_timeout: Some(jsi_cancel_timeout),
            request_raf: Some(jsi_request_raf),
            cancel_raf: Some(jsi_cancel_raf),
            now_ms: Some(jsi_now_ms),
            console_log: Some(jsi_console_log),
            on_commit: Some(jsi_on_commit),
            invoke_module: Some(jsi_invoke_module),
            invoke_view_command: Some(jsi_invoke_view_command),
            fetch_start: Some(jsi_fetch_start),
            set_screen_group: Some(jsi_set_screen_group),
            platform_os: inst._platform_cstr.as_ptr(),
            load_chunk: Some(jsi_load_chunk),
            ..Default::default()
        };
        let doc_ptr: *mut Doc = &mut *inst.doc;
        let rt = BakeRuntime::new(doc_ptr, &jsi_env, w_dp, h_dp, dpr);
        if let Some(ref screen) = inst.screen {
            rt.set_screen(Some(screen));
        }
        if let Some(ref group) = inst.screen_group {
            rt.set_screen_group(Some(group));
        }
        if let Some(ref params_json) = inst.screen_params_json {
            let parsed = bake_core::screen::parse_screen_params_json(params_json);
            if !parsed.is_empty() {
                let val = JsiValue::Object(
                    parsed
                        .into_iter()
                        .map(|(k, v)| (k, JsiValue::String(v)))
                        .collect(),
                );
                rt.set_screen_params(Some(&val));
            }
        }
        let t1 = Instant::now();
        let pre_globals = std::mem::take(&mut inst.pre_eval_globals);
        for (name, val) in pre_globals {
            rt.set_global(&name, &val);
        }
        let pre_scripts = std::mem::take(&mut inst.pre_eval_scripts);
        for (code, url) in pre_scripts {
            let _ = rt.eval_bundle(code.as_bytes(), &url);
        }
        if let Err(err) = rt.eval_bundle(&hbc_bytes, "app.hbc") {
            let msg = if err.is_empty() {
                "Uncaught error while the bundle ran".to_owned()
            } else {
                format!("Uncaught {}", err.replace('\0', ""))
            };
            if let Ok(c_msg) = CString::new(msg) {
                jsi_console_log(inst_ptr as *mut c_void, 2, c_msg.as_ptr());
            }
        }
        let t2 = Instant::now();
        inst.runtime = Some(rt);
        (
            t1.duration_since(t0).as_micros() as jlong,
            t2.duration_since(t1).as_micros() as jlong,
        )
    };
    #[cfg(not(feature = "hermes"))]
    let (create_us, eval_us) = {
        let _ = (hbc_bytes, w_dp, h_dp, dpr);
        (0i64, 0i64)
    };

    let vals: [jlong; 3] = [create_us, eval_us, baked_nodes as jlong];
    let Ok(out) = env.new_long_array(3) else { return std::ptr::null_mut() };
    let _ = env.set_long_array_region(&out, 0, &vals);
    out.into_raw()
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativePreHermesInput<'local>(
    mut env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    name: JString<'local>,
    queued: jint,
    baked: jboolean,
    held: jboolean,
    pending: jboolean,
) -> jint {
    let Ok(name) = env.get_string(&name) else { return 0 };
    bake_core::events::pre_hermes_input(
        name.to_str().unwrap_or_default(), queued as usize, baked != 0, held != 0, pending != 0,
    ) as jint
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeDispatchEventFlags<'local>(
    mut env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    node_ptr: jlong,
    type_str: JString<'local>,
    payload: jdouble,
    extra_obj: JObject<'local>,
) -> jint {
    if handle == 0 || type_str.is_null() {
        return 0;
    }
    #[cfg(feature = "hermes")]
    {
        let inst = &mut *(handle as usize as *mut AndroidDirectInstance);
        let Some(rt) = &inst.runtime else { return 0 };
        let Ok(ev_type) = env.get_string(&type_str) else { return 0 };
        let extra_val = if !extra_obj.is_null() {
            Some(jobject_to_jsi_value(&mut env, &extra_obj, 0))
        } else {
            None
        };
        rt.dispatch_event_flags(
            node_ptr as usize as *mut Node,
            ev_type.to_str().unwrap_or(""),
            payload,
            extra_val.as_ref(),
        ) as jint
    }
    #[cfg(not(feature = "hermes"))]
    {
        let _ = (&mut env, node_ptr, payload, extra_obj);
        0
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeDispatchEvent<'local>(
    mut env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    node_ptr: jlong,
    type_str: JString<'local>,
    payload: jdouble,
    extra_obj: JObject<'local>,
) -> jboolean {
    if handle == 0 || type_str.is_null() {
        return JNI_FALSE;
    }
    #[cfg(feature = "hermes")]
    {
        let inst = &mut *(handle as usize as *mut AndroidDirectInstance);
        let Some(rt) = &inst.runtime else { return JNI_FALSE };
        let Ok(ev_type) = env.get_string(&type_str) else { return JNI_FALSE };
        let extra_val = if !extra_obj.is_null() {
            Some(jobject_to_jsi_value(&mut env, &extra_obj, 0))
        } else {
            None
        };
        let ok = rt.dispatch_event(
            node_ptr as usize as *mut Node,
            ev_type.to_str().unwrap_or(""),
            payload,
            extra_val.as_ref(),
        );
        if ok { JNI_TRUE } else { JNI_FALSE }
    }
    #[cfg(not(feature = "hermes"))]
    {
        let _ = (&mut env, node_ptr, payload, extra_obj);
        JNI_FALSE
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeFireTimer<'local>(
    mut env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    timer_id: jint,
) {
    if handle == 0 {
        return;
    }
    #[cfg(feature = "hermes")]
    {
        let inst = &*(handle as usize as *const AndroidDirectInstance);
        let prev = inst.batching_translations.replace(true);
        if let Some(rt) = &inst.runtime {
            rt.fire_timer(timer_id as u32);
        }
        inst.batching_translations.set(prev);
        if !prev {
            inst.flush_pending_translations(&mut env);
        }
    }
    #[cfg(not(feature = "hermes"))]
    let _ = (&mut env, timer_id);
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeFireRaf<'local>(
    mut env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    raf_id: jint,
    now_ms: jdouble,
) {
    if handle == 0 {
        return;
    }
    #[cfg(feature = "hermes")]
    {
        let inst = &*(handle as usize as *const AndroidDirectInstance);
        let prev = inst.batching_translations.replace(true);
        if let Some(rt) = &inst.runtime {
            rt.fire_raf(raf_id as u32, now_ms);
        }
        inst.batching_translations.set(prev);
        if !prev {
            inst.flush_pending_translations(&mut env);
        }
    }
    #[cfg(not(feature = "hermes"))]
    let _ = (&mut env, raf_id, now_ms);
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeResolveFetch<'local>(
    mut env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    req_id: jint,
    status: jint,
    headers_obj: JObject<'local>,
    body: JByteArray<'local>,
    err_str: JString<'local>,
) {
    if handle == 0 {
        return;
    }
    #[cfg(feature = "hermes")]
    {
        let inst = &*(handle as usize as *const AndroidDirectInstance);
        let Some(rt) = &inst.runtime else { return };
        let headers = if !headers_obj.is_null() {
            jobject_to_jsi_value(&mut env, &headers_obj, 0)
        } else {
            JsiValue::Object(Vec::new())
        };
        let body_str = if !body.is_null() {
            let bytes = env.convert_byte_array(&body).unwrap_or_default();
            String::from_utf8_lossy(&bytes).into_owned()
        } else {
            String::new()
        };
        let err_opt: Option<String> = if !err_str.is_null() {
            env.get_string(&err_str).ok().map(|s| s.into())
        } else {
            None
        };
        rt.settle_fetch(req_id as u32, status as i32, &headers, &body_str, err_opt.as_deref());
    }
    #[cfg(not(feature = "hermes"))]
    let _ = (&mut env, req_id, status, headers_obj, body, err_str);
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeTrimMemory<'local>(
    _env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
) {
    if handle == 0 {
        return;
    }
    let inst = &mut *(handle as usize as *mut AndroidDirectInstance);
    inst.doc.drain_release_queue();
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeDestroy<'local>(
    _env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
) {
    if handle == 0 {
        return;
    }
    let mut inst = Box::from_raw(handle as usize as *mut AndroidDirectInstance);
    // Drop Hermes runtime BEFORE doc so finalizers push into live release_queue!
    #[cfg(feature = "hermes")]
    {
        inst.runtime = None;
    }
    inst.doc.drain_release_queue();
    inst.doc.host.remove_child = None;
    drop(inst);
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeRasterizeSvgViewport<'local>(
    mut env: JNIEnv<'local>,
    _cls: JClass<'local>,
    xml_j: JString<'local>,
    width_px: jint,
    height_px: jint,
    viewport_width: jfloat,
    viewport_height: jfloat,
    scale: jfloat,
) -> jni::sys::jbyteArray {
    if xml_j.is_null() || width_px <= 0 || height_px <= 0 {
        return std::ptr::null_mut();
    }
    let xml: String = match env.get_string(&xml_j) {
        Ok(s) => s.into(),
        Err(_) => return std::ptr::null_mut(),
    };
    let w = width_px as u32;
    let h = height_px as u32;
    let s = if scale.is_finite() && scale > 0.0 { scale as f64 } else { 1.0 };
    let Some(svg) = bake_svg::SvgElement::parse(&xml) else {
        return std::ptr::null_mut();
    };
    let Some(raster) = bake_svg::rasterize(
        &svg,
        bake_svg::Size::new(viewport_width as f64, viewport_height as f64),
        w,
        h,
        bake_svg::Transform::scale(s, s),
        bake_svg::SvgRgba::new(0.0, 0.0, 0.0, 1.0),
    ) else {
        return std::ptr::null_mut();
    };
    match env.byte_array_from_slice(&raster.data) {
        Ok(arr) => arr.into_raw(),
        Err(_) => std::ptr::null_mut(),
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeBlurBackdropMirror<'local>(
    env: JNIEnv<'local>,
    _cls: JClass<'local>,
    rgba_buf: JByteBuffer<'local>,
    width_px: jint,
    height_px: jint,
    sigma_px: jfloat,
) {
    if rgba_buf.is_null() || width_px <= 0 || height_px <= 0 || !sigma_px.is_finite() || sigma_px <= 0.05 {
        return;
    }
    let Ok(ptr) = env.get_direct_buffer_address(&rgba_buf) else {
        return;
    };
    let Ok(cap) = env.get_direct_buffer_capacity(&rgba_buf) else {
        return;
    };
    let needed = (width_px as usize).saturating_mul(height_px as usize).saturating_mul(4);
    if ptr.is_null() || cap < needed {
        return;
    }
    let slice = std::slice::from_raw_parts_mut(ptr, needed);
    bake_core::paint_effects::blur_premul_rgba_mirror(
        slice,
        width_px as u32,
        height_px as u32,
        sigma_px,
    );
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeTickMotion<'local>(
    _env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    now_ms: jdouble,
) -> jint {
    if handle == 0 {
        return 0;
    }
    let (completions, on_end, host_ctx) = {
        let inst = &mut *(handle as usize as *mut AndroidDirectInstance);
        let completions = inst.doc.tick_motion(now_ms);
        let w = inst.doc.viewport_w;
        let h = inst.doc.viewport_h;
        inst.doc.commit(w, h);
        crate::css_extras::sync_android_css_extras(inst);
        (completions, inst.doc.host.on_motion_end, inst.doc.host.ctx)
    };
    if let Some(cb) = on_end {
        for c in &completions {
            if !c.node.is_null() && !(*c.node).removed {
                cb(
                    host_ctx,
                    c.node,
                    u8::from(c.is_animation),
                    c.name.as_ptr(),
                    c.name.len(),
                    c.elapsed_ms,
                );
            }
        }
    }
    let inst = &*(handle as usize as *const AndroidDirectInstance);
    inst.doc.motion.active_count() as jint
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeHasActiveMotion<'local>(
    _env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
) -> jboolean {
    if handle == 0 {
        return JNI_FALSE;
    }
    let inst = &*(handle as usize as *const AndroidDirectInstance);
    if inst.doc.motion.is_empty() { JNI_FALSE } else { JNI_TRUE }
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
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeLoadStylesheet<'local>(
    mut env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    css_str: JString<'local>,
) -> jboolean {
    if handle == 0 || css_str.is_null() {
        return JNI_FALSE;
    }
    let inst = &mut *(handle as usize as *mut AndroidDirectInstance);
    let Ok(css) = env.get_string(&css_str) else { return JNI_FALSE };
    let css_rust: String = css.into();
    inst.doc.load_stylesheet(&css_rust);
    JNI_TRUE
}

/// Sets the stylesheet stored under `key` (`Doc::set_stylesheet`): new text replaces the sheet
/// where it stands in the cascade, empty text removes it. The next commit restyles.
#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeSetStylesheet<'local>(
    mut env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    key_str: JString<'local>,
    css_str: JString<'local>,
) -> jboolean {
    if handle == 0 || key_str.is_null() || css_str.is_null() {
        return JNI_FALSE;
    }
    let inst = &mut *(handle as usize as *mut AndroidDirectInstance);
    let Ok(key) = env.get_string(&key_str) else { return JNI_FALSE };
    let key: String = key.into();
    let Ok(css) = env.get_string(&css_str) else { return JNI_FALSE };
    let css: String = css.into();
    inst.doc.set_stylesheet(&key, &css);
    JNI_TRUE
}

/// Evaluates a hot update (Hermes bytecode or source) on the live runtime, which keeps its
/// state. Returns null when it ran, else what it threw.
#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeEvalPatch<'local>(
    mut env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    code_arr: JByteArray<'local>,
    url_str: JString<'local>,
) -> jobject {
    let error: Option<String> = 'eval: {
        if handle == 0 || code_arr.is_null() {
            break 'eval Some("no document".to_owned());
        }
        let Ok(code) = env.convert_byte_array(&code_arr) else {
            break 'eval Some("unreadable update".to_owned());
        };
        let url: String = if url_str.is_null() {
            "hmr.hbc".to_owned()
        } else {
            env.get_string(&url_str).map(|s| s.into()).unwrap_or_else(|_| "hmr.hbc".to_owned())
        };
        #[cfg(feature = "hermes")]
        {
            let inst = &*(handle as usize as *const AndroidDirectInstance);
            let Some(rt) = &inst.runtime else {
                break 'eval Some("the JS runtime has not started".to_owned());
            };
            let prev = inst.batching_translations.replace(true);
            let result = rt.eval_bundle(&code, &url);
            inst.batching_translations.set(prev);
            if !prev {
                inst.flush_pending_translations(&mut env);
            }
            result.err()
        }
        #[cfg(not(feature = "hermes"))]
        {
            let _ = (code, url);
            Some("this build has no JS runtime".to_owned())
        }
    };
    match error {
        None => std::ptr::null_mut(),
        Some(message) => env
            .new_string(if message.is_empty() { "the update failed" } else { message.as_str() })
            .map(|s| s.into_raw())
            .unwrap_or(std::ptr::null_mut()),
    }
}

/// The number the global `name` holds, which is then cleared, or `fallback`: what a script this
/// host evaluated left for it (HMR: `__bakeHmrLastLevel`).
#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeTakeGlobalNumber<'local>(
    mut env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    name_str: JString<'local>,
    fallback: jdouble,
) -> jdouble {
    if handle == 0 || name_str.is_null() {
        return fallback;
    }
    #[cfg(feature = "hermes")]
    {
        let inst = &*(handle as usize as *const AndroidDirectInstance);
        let Some(rt) = &inst.runtime else { return fallback };
        let Ok(name) = env.get_string(&name_str) else { return fallback };
        let name: String = name.into();
        rt.take_global_number(&name).unwrap_or(fallback)
    }
    #[cfg(not(feature = "hermes"))]
    {
        let _ = &mut env;
        fallback
    }
}

/// Empties the instance for another bundle, under the same handle and root view: the JS runtime
/// goes first (its finalizers release into the live document), then the document, whose views
/// leave the root view through the host's own removal calls.
#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeReset<'local>(
    _env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
) {
    if handle == 0 {
        return;
    }
    let inst = &mut *(handle as usize as *mut AndroidDirectInstance);
    #[cfg(feature = "hermes")]
    {
        inst.runtime = None;
    }
    let root_box = Box::into_raw(Box::new(AndroidViewHandle {
        gref: inst.root_view_ref.clone(),
        id: -1,
    })) as *mut c_void;
    let mut fresh = Doc::new(inst.doc.host, root_box);
    fresh.present_canvas = Some(cb_present_canvas);
    fresh.styled_measure = Some(crate::css_extras::cb_styled_measure_text);
    fresh.styled_font_metrics = Some(crate::css_extras::cb_styled_font_metrics);
    fresh.supports_inline_fragments = true;
    drop(std::mem::replace(&mut inst.doc, fresh));
    inst.effects_cache.borrow_mut().clear();
    inst.text_extras_cache.borrow_mut().clear();
    inst.inline_fragments_cache.borrow_mut().clear();
    inst.backdrop_blur_cache.borrow_mut().clear();
    inst.start_time = Instant::now();
    inst.last_commit = CommitStats::default();
    inst.pre_eval_scripts.clear();
    #[cfg(feature = "hermes")]
    inst.pre_eval_globals.clear();
    inst.screen = None;
    inst.screen_group = None;
    inst.screen_params_json = None;
    inst.has_sticky.store(false, Ordering::Relaxed);
    inst.has_non_translate.store(false, Ordering::Relaxed);
    inst.batching_translations.set(false);
    inst.pending_tx_ids.borrow_mut().clear();
    inst.pending_tx_xy.borrow_mut().clear();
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
    let (_, (x, y)) = (*(*node).doc).node_scroll_metrics(node);
    if horizontal == JNI_TRUE { x } else { y }
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeSetScrollOffset<'local>(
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
        (*(*node).doc).set_scroll_offset(node, x, y);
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
    if let Some(&child) = usize::try_from(slot).ok().and_then(|i| (&(*list).children).get(i)) {
        (*(*list).doc).set_list_slot_row(child, u32::try_from(row).ok());
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeSetIntrinsicSize<'local>(
    _env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    node_ptr: jlong,
    w_dp: jfloat,
    h_dp: jfloat,
) {
    if node_ptr == 0 || !w_dp.is_finite() || !h_dp.is_finite() || w_dp <= 0.0 || h_dp <= 0.0 {
        return;
    }
    let node = node_ptr as usize as *mut Node;
    if !node.is_null() && !(*node).removed && !(*node).doc.is_null() {
        (*(*node).doc).set_intrinsic_size(node, w_dp, h_dp);
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeSetViewIntrinsicSize<'local>(
    env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    view: JObject<'local>,
    w_dp: jfloat,
    h_dp: jfloat,
) {
    if handle == 0 || view.is_null() || !w_dp.is_finite() || !h_dp.is_finite() || w_dp <= 0.0 || h_dp <= 0.0 {
        return;
    }
    let inst = &mut *(handle as usize as *mut AndroidDirectInstance);
    let node = find_node_by_view(&env, inst.doc.root, &view);
    if !node.is_null() && !(*node).removed {
        inst.doc.set_intrinsic_size(node, w_dp, h_dp);
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeDispatchHostEvent<'local>(
    mut env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    name_str: JString<'local>,
    payload_obj: JObject<'local>,
) {
    if handle == 0 || name_str.is_null() {
        return;
    }
    #[cfg(feature = "hermes")]
    {
        let inst = &*(handle as usize as *const AndroidDirectInstance);
        let Some(rt) = &inst.runtime else { return };
        let Ok(name_j) = env.get_string(&name_str) else { return };
        let name: String = name_j.into();
        let payload = jobject_to_jsi_value(&mut env, &payload_obj, 0);
        rt.dispatch_host_event(&name, &payload);
    }
    #[cfg(not(feature = "hermes"))]
    let _ = (&mut env, payload_obj);
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeSettlePromise<'local>(
    mut env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    promise_id: jlong,
    ok: jboolean,
    value_obj: JObject<'local>,
) {
    if handle == 0 {
        return;
    }
    #[cfg(feature = "hermes")]
    {
        let inst = &*(handle as usize as *const AndroidDirectInstance);
        let Some(rt) = &inst.runtime else { return };
        if ok != JNI_FALSE {
            let val = jobject_to_jsi_value(&mut env, &value_obj, 0);
            rt.settle_promise(promise_id as u32, Ok(&val));
        } else {
            let err = match jobject_to_jsi_value(&mut env, &value_obj, 0) {
                JsiValue::String(s) if !s.is_empty() => s,
                other => {
                    let s = other.to_lossy_string();
                    if s.is_empty() { "error".to_owned() } else { s }
                }
            };
            rt.settle_promise(promise_id as u32, Err(&err));
        }
    }
    #[cfg(not(feature = "hermes"))]
    let _ = (&mut env, promise_id, ok, value_obj);
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeSetGlobal<'local>(
    mut env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    name_str: JString<'local>,
    value_obj: JObject<'local>,
) {
    if handle == 0 || name_str.is_null() {
        return;
    }
    #[cfg(feature = "hermes")]
    {
        let inst = &mut *(handle as usize as *mut AndroidDirectInstance);
        let Ok(name_j) = env.get_string(&name_str) else { return };
        let name: String = name_j.into();
        let val = jobject_to_jsi_value(&mut env, &value_obj, 0);
        if let Some(rt) = &inst.runtime {
            rt.set_global(&name, &val);
        } else {
            inst.pre_eval_globals.push((name, val));
        }
    }
    #[cfg(not(feature = "hermes"))]
    {
        let _ = (&mut env, name_str, value_obj);
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeEvalScript<'local>(
    mut env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    code_str: JString<'local>,
    url_str: JString<'local>,
) {
    if handle == 0 || code_str.is_null() {
        return;
    }
    let inst = &mut *(handle as usize as *mut AndroidDirectInstance);
    let Ok(code_j) = env.get_string(&code_str) else { return };
    let code: String = code_j.into();
    let url: String = if !url_str.is_null() {
        env.get_string(&url_str).map(|s| s.into()).unwrap_or_else(|_| "eval.js".to_owned())
    } else {
        "eval.js".to_owned()
    };
    #[cfg(feature = "hermes")]
    {
        if let Some(rt) = &inst.runtime {
            let _ = rt.eval_bundle(code.as_bytes(), &url);
        } else {
            inst.pre_eval_scripts.push((code, url));
        }
    }
    #[cfg(not(feature = "hermes"))]
    {
        inst.pre_eval_scripts.push((code, url));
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
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeRootScrollLocked<'local>(
    _env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
) -> jboolean {
    if handle == 0 {
        return JNI_FALSE;
    }
    let inst = &*(handle as usize as *const AndroidDirectInstance);
    if inst.doc.root_scroll_locked() { JNI_TRUE } else { JNI_FALSE }
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeOverlayBackdropArgb<'local>(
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
    if inst.doc.has_modal() { JNI_TRUE } else { JNI_FALSE }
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
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeTopOverlayIsModal<'local>(
    _env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
) -> jboolean {
    if handle == 0 {
        return JNI_FALSE;
    }
    let inst = &*(handle as usize as *const AndroidDirectInstance);
    if inst.doc.top_overlay_is_modal() { JNI_TRUE } else { JNI_FALSE }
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
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeSetModalViewport<'local>(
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
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeClearModalViewport<'local>(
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
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeDismissTopOverlay<'local>(
    _env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
) -> jboolean {
    if handle == 0 {
        return JNI_FALSE;
    }
    let inst = &mut *(handle as usize as *mut AndroidDirectInstance);
    if inst.doc.dismiss_top_overlay() { JNI_TRUE } else { JNI_FALSE }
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
    let Ok(jstr) = env.get_string(&id) else { return std::ptr::null_mut() };
    let s: String = jstr.into();
    let view = inst.doc.view_by_id(&s);
    if view.is_null() {
        return std::ptr::null_mut();
    }
    let gref = &(*(view as *const AndroidViewHandle)).gref;
    env.new_local_ref(gref.as_obj())
        .map(|o| o.into_raw())
        .unwrap_or(std::ptr::null_mut())
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeSetExternalChrome<'local>(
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
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeSetRootScrollOffset<'local>(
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
    let loc: String = if !locale.is_null() {
        env.get_string(&locale).map(|s| s.into()).unwrap_or_else(|_| "en-US".to_owned())
    } else {
        "en-US".to_owned()
    };
    inst.doc.set_environment(dark != JNI_FALSE, dpr, rtl != JNI_FALSE, &loc);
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
    let val: Option<String> = if !screen.is_null() {
        env.get_string(&screen)
            .ok()
            .map(|s| String::from(s).trim().to_owned())
            .filter(|s| !s.is_empty())
    } else {
        None
    };
    inst.screen = val;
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
    let val: Option<String> = if !group.is_null() {
        env.get_string(&group)
            .ok()
            .map(|s| String::from(s).trim().to_owned())
            .filter(|s| !s.is_empty())
    } else {
        None
    };
    inst.screen_group = val;
    #[cfg(feature = "hermes")]
    if let Some(ref rt) = inst.runtime {
        rt.set_screen_group(inst.screen_group.as_deref());
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeSetScreenParams<'local>(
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
    } else if env.is_instance_of(&params_obj, "java/lang/String").unwrap_or(false) {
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
    let raw_query = if !explicit_params_json.is_null() {
        env.get_string(&explicit_params_json)
            .ok()
            .map(String::from)
            .as_deref()
            .map(bake_core::screen::parse_screen_params_json)
            .unwrap_or_default()
    } else {
        Vec::new()
    };
    let resolved = bake_core::screen::resolve_screen(
        explicit.as_deref(),
        saved_grp.as_deref(),
        manifest.as_deref(),
    );
    let merged = bake_core::screen::build_frame_params(&resolved, &raw_query);
    let resolved_params_json = if merged.is_empty() {
        None
    } else {
        Some(bake_core::screen::params_to_json(&merged))
    };
    let Ok(str_cls) = env.find_class("java/lang/String") else {
        return std::ptr::null_mut();
    };
    let Ok(arr) = env.new_object_array(4, str_cls, JObject::null()) else {
        return std::ptr::null_mut();
    };
    if let Some(ref s) = resolved.screen {
        if let Ok(js) = env.new_string(s) {
            let _ = env.set_object_array_element(&arr, 0, js);
        }
    }
    if let Some(ref p) = resolved.frame_rel_path {
        if let Ok(jp) = env.new_string(p) {
            let _ = env.set_object_array_element(&arr, 1, jp);
        }
    }
    if let Some(ref g) = resolved.group {
        if let Ok(jg) = env.new_string(g) {
            let _ = env.set_object_array_element(&arr, 2, jg);
        }
    }
    if let Some(ref pj) = resolved_params_json {
        if let Ok(jpj) = env.new_string(pj) {
            let _ = env.set_object_array_element(&arr, 3, jpj);
        }
    }
    arr.into_raw()
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeLayoutDumpJson<'local>(
    env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
) -> jobject {
    if handle == 0 {
        return std::ptr::null_mut();
    }
    let inst = &*(handle as usize as *const AndroidDirectInstance);
    let json = inst.doc.layout_dump_json();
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
    if (*node).doc != doc_ptr || (*node).removed || (*node).view.is_null() {
        return std::ptr::null_mut();
    }
    let gref = &(*((*node).view as *const AndroidViewHandle)).gref;
    env.new_local_ref(gref.as_obj())
        .map(|o| o.into_raw())
        .unwrap_or(std::ptr::null_mut())
}
