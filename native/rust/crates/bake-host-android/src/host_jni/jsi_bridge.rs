//! Direct `bake-jsi` (`JsiEnvC`) callbacks and `JsiValue` <-> `JObject` marshalling for Hermes.

use std::ffi::{CStr, c_char, c_int, c_void};

use bake_core::doc::CommitStats;
use bake_host::NativeHostConfig;
use bake_jsi::{BakeJsiValueRaw, JsiEnvC, JsiValue};
use jni::objects::{JByteArray, JMethodID, JObject, JObjectArray, JValue};
use jni::signature::{Primitive, ReturnType};
use jni::sys::{JNI_FALSE, JNI_TRUE, jint, jlong};
use jni::{JNIEnv, errors::Result};

use super::encode::{find_node_by_key, format_jsi_call_error, node_key_from_f64, write_c_err_buf};
use super::instance::{AndroidDirectInstance, AndroidWakeTarget};
use super::jsi_values::{jobject_to_jsi_value, jsi_value_to_jobject};
use super::methods::METHODS;

pub(super) fn build_jsi_env(
    inst_ptr: *mut AndroidDirectInstance,
    wake_ctx: *mut c_void,
    platform_os: *const c_char,
) -> JsiEnvC {
    JsiEnvC {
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
        save_locale: Some(jsi_save_locale),
        platform_os,
        load_chunk: Some(jsi_load_chunk),
        wake_main: Some(jsi_wake_main),
        wake_ctx,
        root_window_origin: Some(jsi_root_window_origin),
        ..Default::default()
    }
}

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

unsafe extern "C" fn jsi_now_ms(ctx: *mut c_void) -> f64 {
    let inst = &*(ctx as *const AndroidDirectInstance);
    inst.start_time.elapsed().as_secs_f64() * 1000.0
}

pub(super) unsafe extern "C" fn jsi_console_log(
    ctx: *mut c_void,
    level: c_int,
    msg: *const c_char,
) {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let s = if msg.is_null() {
        ""
    } else {
        CStr::from_ptr(msg).to_str().unwrap_or("")
    };
    let _ = env.with_local_frame(4, |env| -> Result<()> {
        let jstr = env.new_string(s)?;
        env.call_method_unchecked(
            inst.host_ref.as_obj(),
            m.log_js,
            ReturnType::Primitive(Primitive::Void),
            &[JValue::Int(level).as_jni(), JValue::Object(&jstr).as_jni()],
        )?;
        Ok(())
    });
}

unsafe extern "C" fn jsi_set_screen_group(ctx: *mut c_void, group: *const c_char) {
    call_with_string(ctx, group, METHODS.get().unwrap().set_screen_group);
}

unsafe extern "C" fn jsi_save_locale(ctx: *mut c_void, tag: *const c_char) {
    call_with_string(ctx, tag, METHODS.get().unwrap().save_locale);
}

/// Call the view host's `method(String)`; null is the empty string.
unsafe fn call_with_string(ctx: *mut c_void, value: *const c_char, method: JMethodID) {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let s = if value.is_null() {
        ""
    } else {
        CStr::from_ptr(value).to_str().unwrap_or("")
    };
    let _ = env.with_local_frame(4, |env| -> Result<()> {
        let jstr = env.new_string(s)?;
        env.call_method_unchecked(
            inst.host_ref.as_obj(),
            method,
            ReturnType::Primitive(Primitive::Void),
            &[JValue::Object(&jstr).as_jni()],
        )?;
        Ok(())
    });
}

unsafe extern "C" fn jsi_wake_main(wake_ctx: *mut c_void) {
    if wake_ctx.is_null() {
        return;
    }
    let target = &*(wake_ctx as *const AndroidWakeTarget);
    // Scoped attach automatically detaches the worker thread from ART on drop so worker threads
    // neither stall GC checkpoints nor risk pthread TLS destructor ordering aborts.
    let Ok(mut env) = target.vm.attach_current_thread() else {
        return;
    };
    if env.exception_check().unwrap_or(true) {
        return;
    }
    let Some(m) = METHODS.get() else { return };
    if env
        .call_method_unchecked(
            target.host_ref.as_obj(),
            m.wake_main,
            ReturnType::Primitive(Primitive::Void),
            &[],
        )
        .is_err()
        || env.exception_check().unwrap_or(false)
    {
        let _ = env.exception_clear();
    }
}

unsafe extern "C" fn jsi_release_chunk_box(_release_ctx: *mut c_void, ptr: *const u8, len: usize) {
    if !ptr.is_null() && len > 0 {
        let _ = Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr as *mut u8, len));
    }
}

unsafe extern "C" fn jsi_load_chunk(
    ctx: *mut c_void,
    chunk_id: *const c_char,
    out_ptr: *mut *const u8,
    out_len: *mut usize,
    out_release: *mut Option<
        unsafe extern "C" fn(release_ctx: *mut c_void, ptr: *const u8, len: usize),
    >,
    out_release_ctx: *mut *mut c_void,
    err_buf: *mut c_char,
    err_cap: usize,
) -> c_int {
    let write_err = |msg: &str| write_c_err_buf(err_buf, err_cap, msg.as_bytes());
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
    let result = env.with_local_frame(4, |env| -> Result<Option<Vec<u8>>> {
        let jstr = env.new_string(s)?;
        let obj = env
            .call_method_unchecked(
                inst.host_ref.as_obj(),
                m.load_chunk,
                ReturnType::Object,
                &[JValue::Object(&jstr).as_jni()],
            )?
            .l()?;
        if obj.is_null() {
            return Ok(None);
        }
        super::read_bytes(env, <&JByteArray>::from(&obj)).map(Some)
    });
    let bytes = match result {
        Ok(Some(bytes)) => bytes,
        Ok(None) => {
            write_err(&format!("chunk not found: {s}"));
            return -1;
        }
        Err(_) => {
            write_err(&format!("loadChunk failed for {s}"));
            return -1;
        }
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

unsafe extern "C" fn jsi_on_commit(ctx: *mut c_void, stats: CommitStats) {
    {
        let inst = &mut *(ctx as *mut AndroidDirectInstance);
        inst.last_commit = stats;
        // A timer can start a transition without changing its first sample.
        // No packed writes means Kotlin won't receive an onCommit wakeup.
        if stats.host_calls == 0 && !inst.doc.motion.is_empty() {
            inst.doc.host.request_frame();
        }
    }
    let inst = &*(ctx as *const AndroidDirectInstance);
    crate::css_extras::sync_android_css_extras(inst);
}

// A Java exception belongs to the outer JNI entry. inst.env() will reject
// further callbacks until control returns to that caller.
pub(super) unsafe fn invoke_jsi(
    env: &mut JNIEnv,
    out_result: *mut *mut BakeJsiValueRaw,
    err_buf: *mut c_char,
    err_cap: usize,
    fallback_err: &[u8],
    call: impl for<'a> FnOnce(&mut JNIEnv<'a>) -> Result<JObject<'a>>,
) -> c_int {
    let result = env.with_local_frame(24, |env| -> Result<_> {
        let arr = JObjectArray::from(call(env)?);
        let mode = env.get_object_array_element(&arr, 0)?;
        let mode = env.call_method(mode, "intValue", "()I", &[])?.i()?;
        if mode == 2 {
            return Ok((mode, JsiValue::Null));
        }
        let payload = env.get_object_array_element(&arr, 1)?;
        Ok((mode, jobject_to_jsi_value(env, &payload, 0)?))
    });
    match result {
        Ok((2, _)) => 2,
        Ok((1, val)) => {
            *out_result = val.to_raw();
            1
        }
        Ok((_, val)) => {
            let msg = format_jsi_call_error(val, fallback_err);
            write_c_err_buf(err_buf, err_cap, msg.as_bytes());
            -1
        }
        Err(_) => {
            write_c_err_buf(err_buf, err_cap, fallback_err);
            -1
        }
    }
}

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
    invoke_jsi(
        &mut env,
        out_result,
        err_buf,
        err_cap,
        b"module call failed",
        |env| {
            let jm = env.new_string(CStr::from_ptr(mod_name).to_string_lossy().as_ref())?;
            let jf = env.new_string(CStr::from_ptr(meth_name).to_string_lossy().as_ref())?;
            let args_val = JsiValue::from_raw(args);
            let ja = jsi_value_to_jobject(env, &args_val, 0)?;
            env.call_method_unchecked(
                inst.host_ref.as_obj(),
                m.invoke_module_jsi,
                ReturnType::Object,
                &[
                    JValue::Int(req_id as jint).as_jni(),
                    JValue::Object(&jm).as_jni(),
                    JValue::Object(&jf).as_jni(),
                    JValue::Object(&ja).as_jni(),
                ],
            )?
            .l()
        },
    )
}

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
    let target_key = node_key_from_f64(node_key);
    let node = if target_key != 0 {
        find_node_by_key(inst.doc.root, target_key)
    } else {
        std::ptr::null_mut()
    };
    invoke_jsi(
        &mut env,
        out_result,
        err_buf,
        err_cap,
        b"view command failed",
        |env| {
            let view = if node.is_null() {
                JObject::null()
            } else {
                inst.try_view(env, (*node).view)?
            };
            let vn = if view_name.is_null() {
                ""
            } else {
                CStr::from_ptr(view_name).to_str().unwrap_or("")
            };
            let cn = if cmd_name.is_null() {
                ""
            } else {
                CStr::from_ptr(cmd_name).to_str().unwrap_or("")
            };
            let jvn = env.new_string(vn)?;
            let jcn = env.new_string(cn)?;
            let args_val = JsiValue::from_raw(args);
            let ja = jsi_value_to_jobject(env, &args_val, 0)?;
            env.call_method_unchecked(
                inst.host_ref.as_obj(),
                m.invoke_view_command_jsi,
                ReturnType::Object,
                &[
                    JValue::Object(&view).as_jni(),
                    JValue::Long(target_key as jlong).as_jni(),
                    JValue::Object(&jvn).as_jni(),
                    JValue::Object(&jcn).as_jni(),
                    JValue::Object(&ja).as_jni(),
                ],
            )?
            .l()
        },
    )
}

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
    let _ = env.with_local_frame(16, |env| -> Result<()> {
        let ju = env.new_string(CStr::from_ptr(url).to_string_lossy().as_ref())?;
        let jm = env.new_string(CStr::from_ptr(method).to_string_lossy().as_ref())?;
        let headers_val = JsiValue::from_raw(headers);
        let jh = jsi_value_to_jobject(env, &headers_val, 0)?;
        let body_s = if body.is_null() {
            ""
        } else {
            CStr::from_ptr(body).to_str().unwrap_or("")
        };
        let jb = env.new_string(body_s)?;
        env.call_method_unchecked(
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
        )?;
        Ok(())
    });
}

unsafe extern "C" fn jsi_root_window_origin(ctx: *mut c_void, out_x: *mut f32, out_y: *mut f32) {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let _ = env.with_local_frame(8, |env| -> Result<()> {
        let obj = env
            .call_method_unchecked(inst.host_ref.as_obj(), m.root_window_origin, ReturnType::Array, &[])?
            .l()?;
        if obj.is_null() {
            return Ok(());
        }
        let arr: jni::objects::JFloatArray = obj.into();
        let mut buf = [0.0f32; 2];
        if env.get_array_length(&arr)? >= 2 {
            env.get_float_array_region(&arr, 0, &mut buf)?;
            if !out_x.is_null() {
                *out_x = buf[0];
            }
            if !out_y.is_null() {
                *out_y = buf[1];
            }
        }
        Ok(())
    });
}
