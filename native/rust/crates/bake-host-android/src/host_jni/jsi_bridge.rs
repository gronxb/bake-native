//! Direct `bake-jsi` (`JsiEnvC`) callbacks and `JsiValue` <-> `JObject` marshalling for Hermes.

use std::ffi::{CStr, c_char, c_int, c_void};

use bake_core::doc::CommitStats;
use bake_jsi::{BakeJsiValueRaw, JsiEnvC, JsiValue};
use jni::JNIEnv;
use jni::objects::{JByteArray, JObject, JObjectArray, JString, JValue, JValueOwned};
use jni::signature::{Primitive, ReturnType};
use jni::sys::{JNI_FALSE, JNI_TRUE, jint, jlong};

use super::encode::{
    MAX_JSI_CONVERSION_DEPTH, find_node_by_key, format_jsi_call_error, node_key_from_f64,
    write_c_err_buf,
};
use super::instance::{AndroidDirectInstance, AndroidWakeTarget, view_obj};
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
        platform_os,
        load_chunk: Some(jsi_load_chunk),
        wake_main: Some(jsi_wake_main),
        wake_ctx,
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

pub(super) unsafe extern "C" fn jsi_console_log(ctx: *mut c_void, level: c_int, msg: *const c_char) {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let s = if msg.is_null() {
        ""
    } else {
        CStr::from_ptr(msg).to_str().unwrap_or("")
    };
    let Ok(jstr) = env.new_string(s) else { return };
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.log_js,
        ReturnType::Primitive(Primitive::Void),
        &[JValue::Int(level).as_jni(), JValue::Object(&jstr).as_jni()],
    );
}

unsafe extern "C" fn jsi_set_screen_group(ctx: *mut c_void, group: *const c_char) {
    let inst = &*(ctx as *const AndroidDirectInstance);
    let Some(mut env) = inst.env() else { return };
    let m = METHODS.get().unwrap();
    let s = if group.is_null() {
        ""
    } else {
        CStr::from_ptr(group).to_str().unwrap_or("")
    };
    let Ok(jstr) = env.new_string(s) else { return };
    let _ = env.call_method_unchecked(
        inst.host_ref.as_obj(),
        m.set_screen_group,
        ReturnType::Primitive(Primitive::Void),
        &[JValue::Object(&jstr).as_jni()],
    );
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
    let jarr = JByteArray::from(obj);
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

unsafe extern "C" fn jsi_on_commit(ctx: *mut c_void, stats: CommitStats) {
    {
        let inst = &mut *(ctx as *mut AndroidDirectInstance);
        inst.last_commit = stats;
    }
    let inst = &*(ctx as *const AndroidDirectInstance);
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

pub(super) fn jsi_value_to_jobject<'local>(
    env: &mut JNIEnv<'local>,
    val: &JsiValue,
    depth: u32,
) -> JObject<'local> {
    if depth > MAX_JSI_CONVERSION_DEPTH {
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
                let _ = env.call_method(
                    &list,
                    "add",
                    "(Ljava/lang/Object;)Z",
                    &[JValue::Object(&elem)],
                );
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

pub(super) fn jobject_to_jsi_value<'local>(
    env: &mut JNIEnv<'local>,
    obj: &JObject<'local>,
    depth: u32,
) -> JsiValue {
    if depth > MAX_JSI_CONVERSION_DEPTH || obj.is_null() {
        return JsiValue::Null;
    }
    if env.is_instance_of(obj, "java/lang/String").unwrap_or(false) {
        let jstr = unsafe { JString::from_raw(obj.as_raw()) };
        let res = env
            .get_string(&jstr)
            .map(|s| JsiValue::String(s.into()))
            .unwrap_or(JsiValue::Null);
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
            if let Ok(elem) = env
                .call_method(obj, "get", "(I)Ljava/lang/Object;", &[JValue::Int(i as jint)])
                .and_then(|v| v.l())
            {
                items.push(jobject_to_jsi_value(env, &elem, depth + 1));
                let _ = env.delete_local_ref(elem);
            } else {
                items.push(JsiValue::Null);
            }
        }
        return JsiValue::Array(items);
    }
    if env
        .is_instance_of(obj, "[Ljava/lang/Object;")
        .unwrap_or(false)
    {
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
        if let Ok(entry_set) = env
            .call_method(obj, "entrySet", "()Ljava/util/Set;", &[])
            .and_then(|v| v.l())
        {
            if let Ok(iter) = env
                .call_method(&entry_set, "iterator", "()Ljava/util/Iterator;", &[])
                .and_then(|v| v.l())
            {
                while env
                    .call_method(&iter, "hasNext", "()Z", &[])
                    .and_then(|v| v.z())
                    .unwrap_or(false)
                {
                    if let Ok(entry) = env
                        .call_method(&iter, "next", "()Ljava/lang/Object;", &[])
                        .and_then(|v| v.l())
                    {
                        let k_obj = env
                            .call_method(&entry, "getKey", "()Ljava/lang/Object;", &[])
                            .and_then(|v| v.l())
                            .ok();
                        let v_obj = env
                            .call_method(&entry, "getValue", "()Ljava/lang/Object;", &[])
                            .and_then(|v| v.l())
                            .ok();
                        if let Some(ko) = k_obj {
                            if !ko.is_null() {
                                let k_str = if env
                                    .is_instance_of(&ko, "java/lang/String")
                                    .unwrap_or(false)
                                {
                                    let js = unsafe { JString::from_raw(ko.as_raw()) };
                                    let s =
                                        env.get_string(&js).map(String::from).unwrap_or_default();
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
    if let Ok(s_obj) = env
        .call_method(obj, "toString", "()Ljava/lang/String;", &[])
        .and_then(|v| v.l())
    {
        if !s_obj.is_null() {
            let js = JString::from(s_obj);
            if let Ok(s) = env.get_string(&js) {
                return JsiValue::String(s.into());
            }
        }
    }
    JsiValue::Null
}

unsafe fn unpack_jsi_call_result<'local>(
    env: &mut JNIEnv<'local>,
    res: jni::errors::Result<jni::objects::JValueGen<JObject<'local>>>,
    out_result: *mut *mut BakeJsiValueRaw,
    err_buf: *mut c_char,
    err_cap: usize,
    fallback_err: &[u8],
) -> c_int {
    match res.and_then(|v| v.l()) {
        Ok(obj) if !obj.is_null() => {
            let arr = JObjectArray::from(obj);
            let mode = env
                .get_object_array_element(&arr, 0)
                .ok()
                .and_then(|m_obj| {
                    let v = env
                        .call_method(&m_obj, "intValue", "()I", &[])
                        .and_then(|x| x.i())
                        .ok();
                    let _ = env.delete_local_ref(m_obj);
                    v
                })
                .unwrap_or(-1);
            let payload_obj = env
                .get_object_array_element(&arr, 1)
                .unwrap_or_else(|_| JObject::null());
            let rc = match mode {
                2 => 2,
                1 => {
                    let val = jobject_to_jsi_value(env, &payload_obj, 0);
                    *out_result = val.to_raw();
                    1
                }
                _ => {
                    let err_msg = format_jsi_call_error(
                        jobject_to_jsi_value(env, &payload_obj, 0),
                        fallback_err,
                    );
                    write_c_err_buf(err_buf, err_cap, err_msg.as_bytes());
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
    let Ok(jm) = env.new_string(CStr::from_ptr(mod_name).to_string_lossy().as_ref()) else {
        return -1;
    };
    let Ok(jf) = env.new_string(CStr::from_ptr(meth_name).to_string_lossy().as_ref()) else {
        return -1;
    };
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
    let raw_view = if !node.is_null() {
        view_obj((*node).view)
    } else {
        std::ptr::null_mut()
    };
    let v = JObject::from_raw(raw_view);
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
    let body_s = if body.is_null() {
        ""
    } else {
        CStr::from_ptr(body).to_str().unwrap_or("")
    };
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
