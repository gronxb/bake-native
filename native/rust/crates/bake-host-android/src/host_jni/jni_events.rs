//! Exported JNI input, event dispatch, timer/rAF, fetch/promise settlement, and motion entry
//! points for `com.bakenative.BakeNativeRootView`.

#[cfg(feature = "hermes")]
use bake_jsi::JsiValue;
use jni::JNIEnv;
use jni::objects::{JByteArray, JClass, JObject, JString};
use jni::sys::{JNI_FALSE, JNI_TRUE, jboolean, jdouble, jint, jlong};

#[cfg(feature = "hermes")]
use super::encode::format_promise_rejection;
use super::instance::{hold, hold_mut, try_hold};
#[cfg(feature = "hermes")]
use super::jsi_values::jobject_to_jsi_value;

/// One step of the primary touch, see `DocCore::touch_step`. `step` carries the facts from bit 4 on.
/// Returns the flags in bits 0..8 and the wake-up delay from bit 8 on, so a touch costs one JNI call
/// and no allocation. The node of the events stays here: Kotlin sends them to node 0.
#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeTouch(
    _env: JNIEnv<'_>,
    _thiz: JClass<'_>,
    handle: jlong,
    x: f32,
    y: f32,
    step: jint,
    time_ms: jlong,
) -> jint {
    let Some((_held, inst)) = try_hold(handle) else {
        return 0;
    };
    let kind = (step & 0xf) as u8;
    let report = inst.doc.touch_step(x, y, kind, (step >> 4) as u8, time_ms as u64);
    if matches!(kind, 1..=3) {
        // Android can post performClick after the touch ended.
        let hit = inst.doc.touch_target();
        inst.text_press.set((!hit.is_null() && (*hit).kind.is_text_host())
            .then(|| u64::from((*hit).layout_id)));
    }
    if let Some(node) = report.node.as_ref() {
        inst.touch_node.set(u64::from(node.layout_id));
    }
    (jint::from(report.wake_ms) << 8) | jint::from(report.flags)
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeNoteKeyDown(
    _env: JNIEnv<'_>,
    _thiz: JClass<'_>,
    handle: jlong,
    shortcut: jboolean,
) {
    let Some((_held, inst)) = try_hold(handle) else { return };
    inst.doc.note_key_down(shortcut != JNI_FALSE);
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativePreHermesInput<
    'local,
>(
    mut env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    name: JString<'local>,
    queued: jint,
    baked: jboolean,
    held: jboolean,
    pending: jboolean,
) -> jint {
    let Ok(name) = env.get_string(&name) else {
        return 0;
    };
    bake_core::events::pre_hermes_input(
        name.to_str().unwrap_or_default(),
        queued as usize,
        baked != 0,
        held != 0,
        pending != 0,
    ) as jint
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeDispatchEventFlags<
    'local,
>(
    mut env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    node_id: jlong,
    type_str: JString<'local>,
    payload: jdouble,
    extra_obj: JObject<'local>,
) -> jint {
    if handle == 0 || type_str.is_null() {
        return 0;
    }
    #[cfg(feature = "hermes")]
    {
        let (_held, inst) = hold(handle);
        let _fonts = inst.services.enter();
        let Some(rt) = &inst.runtime else { return 0 };
        let Ok(ev_type) = env.get_string(&type_str) else {
            return 0;
        };
        // Hover exit and window close requests have no target. Stale IDs still fail closed.
        let node_id = if node_id == 0 && matches!(ev_type.to_bytes(), b"pressin" | b"pressout" | b"pressoutside") {
            inst.touch_node.get() as jlong
        } else {
            node_id
        };
        let node = if node_id == 0 {
            if !matches!(ev_type.to_bytes(), b"pointerover" | b"closerequest") {
                return 0;
            }
            std::ptr::null_mut()
        } else {
            let node = super::node_ops::live_node(&inst.doc, node_id);
            if node.is_null() {
                return 0;
            }
            node
        };
        let node = if ev_type.to_bytes() == b"press" {
            let hit = inst.text_press.take().map_or(std::ptr::null_mut(), |id| inst.doc.node_by_id(id));
            let mut parent = hit;
            while !parent.is_null() && parent != node && (*parent).kind.is_text_host() {
                parent = (*parent).parent;
            }
            // A relay needs the binding's ID at the shared click dispatch point.
            if payload >= 0. && parent == node && (*node).kind.is_text_host() { hit } else { node }
        } else { node };
        let extra_val = if !extra_obj.is_null() {
            let Ok(extra) = jobject_to_jsi_value(&mut env, &extra_obj, 0) else {
                return 0;
            };
            Some(extra)
        } else {
            None
        };
        rt.dispatch_event_flags(
            node,
            ev_type.to_str().unwrap_or(""),
            payload,
            extra_val.as_ref(),
        ) as jint
    }
    #[cfg(not(feature = "hermes"))]
    {
        let _ = (&mut env, node_id, payload, extra_obj);
        0
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeDispatchEvent<'local>(
    env: JNIEnv<'local>,
    thiz: JClass<'local>,
    handle: jlong,
    node_id: jlong,
    type_str: JString<'local>,
    payload: jdouble,
    extra_obj: JObject<'local>,
) -> jboolean {
    u8::from(
        Java_com_bakenative_BakeNativeRootView_nativeDispatchEventFlags(
            env, thiz, handle, node_id, type_str, payload, extra_obj,
        ) != 0,
    )
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeFireTimer<'local>(
    _env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    timer_id: jint,
) {
    if handle == 0 {
        return;
    }
    #[cfg(feature = "hermes")]
    {
        let (_held, inst) = hold(handle);
        let _fonts = inst.services.enter();
        if let Some(rt) = &inst.runtime {
            rt.fire_timer(timer_id as u32);
        }
    }
    #[cfg(not(feature = "hermes"))]
    let _ = timer_id;
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeFireRaf<'local>(
    _env: JNIEnv<'local>,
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
        let (_held, inst) = hold(handle);
        let _fonts = inst.services.enter();
        if let Some(rt) = &inst.runtime {
            rt.fire_raf(raf_id as u32, now_ms);
        }
    }
    #[cfg(not(feature = "hermes"))]
    let _ = (raf_id, now_ms);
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
        let (_held, inst) = hold(handle);
        let _fonts = inst.services.enter();
        let Some(rt) = &inst.runtime else { return };
        let headers = if !headers_obj.is_null() {
            let Ok(headers) = jobject_to_jsi_value(&mut env, &headers_obj, 0) else {
                return;
            };
            headers
        } else {
            JsiValue::Object(Vec::new())
        };
        let body_str = if !body.is_null() {
            let Ok(bytes) = super::read_bytes(&env, &body) else {
                return;
            };
            String::from_utf8_lossy(&bytes).into_owned()
        } else {
            String::new()
        };
        let err_opt: Option<String> = if !err_str.is_null() {
            let Ok(s) = env.get_string(&err_str) else {
                return;
            };
            Some(s.into())
        } else {
            None
        };
        rt.settle_fetch(
            req_id as u32,
            status as i32,
            &headers,
            &body_str,
            err_opt.as_deref(),
        );
    }
    #[cfg(not(feature = "hermes"))]
    let _ = (&mut env, req_id, status, headers_obj, body, err_str);
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeDispatchHostEvent<
    'local,
>(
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
        let (_held, inst) = hold(handle);
        let _fonts = inst.services.enter();
        let Some(rt) = &inst.runtime else { return };
        let Ok(name_j) = env.get_string(&name_str) else {
            return;
        };
        let name: String = name_j.into();
        let Ok(payload) = jobject_to_jsi_value(&mut env, &payload_obj, 0) else {
            return;
        };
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
        let (_held, inst) = hold(handle);
        let _fonts = inst.services.enter();
        let Some(rt) = &inst.runtime else { return };
        let Ok(val) = jobject_to_jsi_value(&mut env, &value_obj, 0) else {
            return;
        };
        if ok != JNI_FALSE {
            rt.settle_promise(promise_id as u32, Ok(&val));
        } else {
            let err = format_promise_rejection(val);
            rt.settle_promise(promise_id as u32, Err(&err));
        }
    }
    #[cfg(not(feature = "hermes"))]
    let _ = (&mut env, promise_id, ok, value_obj);
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeDrainWorkerEvents<
    'local,
>(
    _env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
) -> jint {
    if handle == 0 {
        return 0;
    }
    let (held, inst) = hold_mut(handle);
    // Nodes that Hermes gave back after a trim. A function further out can still use one: then the next commit frees it.
    if !held.is_shared() {
        inst.doc.drain_release_queue();
    }
    #[cfg(feature = "hermes")]
    {
        let _fonts = inst.services.enter();
        let Some(rt) = &inst.runtime else { return 0 };
        rt.drain_worker_events() as jint
    }
    #[cfg(not(feature = "hermes"))]
    {
        0
    }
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
    let _outer = hold(handle).0;
    let completions = {
        let (_held, inst) = hold_mut(handle);
        let _fonts = inst.services.enter();
        let completions = inst.doc.tick_motion(now_ms);
        let w = inst.doc.viewport_w;
        let h = inst.doc.viewport_h;
        inst.commit(w, h);
        completions
            .into_iter()
            .filter_map(|c| {
                if !inst.doc.owns_node(c.node) || (*c.node).removed {
                    return None;
                }
                Some((u64::from((*c.node).layout_id), c))
            })
            .collect::<Vec<_>>()
    };
    {
        let (_held, inst) = hold(handle);
        crate::css_extras::sync_android_css_extras(inst);
    }
    for (id, c) in completions {
        let (_held, inst) = hold(handle);
        if inst.doc.node_by_id(id).is_null() {
            continue;
        }
        let Some(mut env) = inst.env() else { break };
        let Ok(name) = env.new_string(&c.name) else {
            break;
        };
        let name = env.auto_local(name);
        use jni::{
            objects::JValue,
            signature::{Primitive, ReturnType},
        };
        let _ = env.call_method_unchecked(
            inst.host_ref.as_obj(),
            super::METHODS.get().unwrap().on_motion_end,
            ReturnType::Primitive(Primitive::Void),
            &[
                JValue::Long(id as i64).as_jni(),
                JValue::Bool(c.is_animation.into()).as_jni(),
                JValue::Object(&name).as_jni(),
                JValue::Double(c.elapsed_ms).as_jni(),
            ],
        );
    }
    #[cfg(feature = "hermes")]
    super::instance::report_layout(&_outer);
    let (_held, inst) = hold_mut(handle);
    let glass = if inst.doc.take_glass_refresh() { bake_core::doc::MOTION_GLASS_REFRESH } else { 0 };
    (inst.doc.motion.active_count() | glass) as jint
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeHasActiveMotion<
    'local,
>(
    _env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
) -> jboolean {
    if handle == 0 {
        return JNI_FALSE;
    }
    let (_held, inst) = hold(handle);
    if inst.doc.motion.is_empty() {
        JNI_FALSE
    } else {
        JNI_TRUE
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeKeyboardFrame<'local>(
    _env: JNIEnv<'local>, _thiz: JClass<'local>, handle: jlong, height: jdouble, target: jdouble,
    pan: jdouble, inset: jdouble, progress: jdouble, duration: jdouble, phase: jint, visible: jboolean,
) -> jboolean {
    let Some((_held, inst)) = try_hold(handle) else { return JNI_FALSE };
    let _fonts = inst.services.enter();
    inst.doc.keyboard_frame(bake_core::doc::KeyboardFrame {
        height, target, pan, inset, progress, duration, phase: phase as u8, visible: visible != JNI_FALSE,
    }).into()
}
