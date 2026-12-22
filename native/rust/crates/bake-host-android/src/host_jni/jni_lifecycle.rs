//! Exported JNI lifecycle, bundle, stylesheet, HMR, script/global, and layout-dump entry points
//! for `com.bakenative.BakeNativeRootView`.

#[cfg(feature = "hermes")]
use std::{
    ffi::{CString, c_void},
    time::Instant,
};

use bake_core::baked::load_baked_with_params;
#[cfg(feature = "hermes")]
use bake_jsi::{BakeRuntime, JsiValue};
use jni::JNIEnv;
use jni::objects::{JByteArray, JClass, JObject, JString};
use jni::sys::{JNI_FALSE, JNI_TRUE, jboolean, jdouble, jfloat, jint, jlong, jlongArray, jobject};

use super::encode::{
    baked_node_count, encode_commit_stats, expected_hbc_identity, normalize_eval_url,
    normalize_patch_error_message,
};
use super::instance::{AndroidDirectInstance, create_instance};
#[cfg(feature = "hermes")]
use super::instance::{AndroidHost, AndroidWakeTarget};
#[cfg(feature = "hermes")]
use super::jsi_bridge::{build_jsi_env, jsi_console_log};
#[cfg(feature = "hermes")]
use super::jsi_values::jobject_to_jsi_value;
use super::methods::ensure_methods;

fn stats_array(env: &JNIEnv, values: [jlong; 3]) -> jlongArray {
    if env.exception_check().unwrap_or(true) {
        return std::ptr::null_mut();
    }
    let Ok(out) = env.new_long_array(3) else {
        return std::ptr::null_mut();
    };
    if env.set_long_array_region(&out, 0, &values).is_err() {
        return std::ptr::null_mut();
    }
    out.into_raw()
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeCreate<'local>(
    mut env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    view_host: JObject<'local>,
) -> jlong {
    if ensure_methods(&mut env).is_err() {
        return 0;
    }
    create_instance(&mut env, &view_host)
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
    let Ok(baked_bytes) = super::read_bytes(&env, &baked_arr) else {
        return -1;
    };
    let hbc_bytes = if !hbc_arr.is_null() {
        let Ok(bytes) = super::read_bytes(&env, &hbc_arr) else {
            return -1;
        };
        Some(bytes)
    } else {
        None
    };
    let expected = expected_hbc_identity(hbc_bytes.as_deref());
    match load_baked_with_params(
        &mut inst.doc,
        &baked_bytes,
        expected,
        inst.screen_params_json.as_deref(),
    ) {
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
    if w_dp < 0. {
        let ns = parts_bench(&mut *(handle as usize as *mut AndroidDirectInstance), h_dp as i32, dpr);
        let array = env.new_long_array(1).unwrap();
        env.set_long_array_region(&array, 0, &[ns]).unwrap();
        return array.into_raw();
    }
    let stats = {
        let inst = &mut *(handle as usize as *mut AndroidDirectInstance);
        let _fonts = inst.services.enter();
        inst.doc.viewport_w = w_dp;
        inst.doc.viewport_h = h_dp;
        inst.doc.dpr = dpr;
        #[cfg(feature = "hermes")]
        if let Some(rt) = &inst.runtime {
            rt.update_viewport(w_dp, h_dp, dpr);
        }
        let stats = inst.commit(w_dp, h_dp);
        inst.last_commit = stats;
        stats
    };
    let inst = &*(handle as usize as *const AndroidDirectInstance);
    crate::css_extras::sync_android_css_extras(inst);
    stats_array(&env, encode_commit_stats(&stats))
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeStartHermesAndHydrate<
    'local,
>(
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
    let _fonts = inst.services.enter();
    let baked_nodes = baked_node_count(inst.doc.live_nodes);
    let Ok(hbc_bytes) = super::read_bytes(&env, &hbc_arr) else {
        return std::ptr::null_mut();
    };

    #[cfg(feature = "hermes")]
    let (create_us, eval_us) = {
        let t0 = Instant::now();
        if inst.runtime.is_some() {
            return std::ptr::null_mut();
        }
        let Ok(wake_vm) = env.get_java_vm() else {
            return std::ptr::null_mut();
        };
        let wake_box = Box::new(AndroidWakeTarget {
            vm: wake_vm,
            host_ref: inst.host_ref.clone(),
        });
        let wake_ctx = (&*wake_box as *const AndroidWakeTarget) as *mut c_void;
        inst.worker_wake_target = Some(wake_box);
        let inst_ptr: *mut AndroidDirectInstance = inst;
        let jsi_env = build_jsi_env(inst_ptr, wake_ctx, c"android".as_ptr());
        let rt = BakeRuntime::new::<AndroidHost>(&mut *inst.doc, &jsi_env, w_dp, h_dp, dpr);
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

    stats_array(&env, [create_us, eval_us, baked_nodes])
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
    let raw = handle as usize as *mut AndroidDirectInstance;
    // Drop Hermes runtime BEFORE Box::from_raw so all worker threads are joined before
    // AndroidDirectInstance or worker_wake_target is reclaimed.
    #[cfg(feature = "hermes")]
    {
        *std::ptr::addr_of_mut!((*raw).runtime) = None;
        *std::ptr::addr_of_mut!((*raw).worker_wake_target) = None;
    }
    let mut inst = Box::from_raw(raw);
    inst.doc.drain_release_queue();
    drop(inst);
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeLoadStylesheet<
    'local,
>(
    mut env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    css_str: JString<'local>,
) -> jboolean {
    if handle == 0 || css_str.is_null() {
        return JNI_FALSE;
    }
    let inst = &mut *(handle as usize as *mut AndroidDirectInstance);
    let Ok(css) = env.get_string(&css_str) else {
        return JNI_FALSE;
    };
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
    let Ok(key) = env.get_string(&key_str) else {
        return JNI_FALSE;
    };
    let key: String = key.into();
    let Ok(css) = env.get_string(&css_str) else {
        return JNI_FALSE;
    };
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
        let Ok(code) = super::read_bytes(&env, &code_arr) else {
            break 'eval Some("unreadable update".to_owned());
        };
        let raw_url = if url_str.is_null() {
            None
        } else {
            let Ok(url) = env.get_string(&url_str) else {
                return std::ptr::null_mut();
            };
            Some(url.into())
        };
        let url = normalize_eval_url(raw_url, "hmr.hbc");
        #[cfg(feature = "hermes")]
        {
            let inst = &*(handle as usize as *const AndroidDirectInstance);
            let _fonts = inst.services.enter();
            let Some(rt) = &inst.runtime else {
                break 'eval Some("the JS runtime has not started".to_owned());
            };
            rt.eval_bundle(&code, &url).err()
        }
        #[cfg(not(feature = "hermes"))]
        {
            let _ = (code, url);
            Some("this build has no JS runtime".to_owned())
        }
    };
    if env.exception_check().unwrap_or(true) {
        return std::ptr::null_mut();
    }
    match error {
        None => std::ptr::null_mut(),
        Some(message) => env
            .new_string(normalize_patch_error_message(&message))
            .map(|s| s.into_raw())
            .unwrap_or(std::ptr::null_mut()),
    }
}

/// The number the global `name` holds, which is then cleared, or `fallback`: what a script this
/// host evaluated left for it (HMR: `__bakeHmrLastLevel`).
#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeTakeGlobalNumber<
    'local,
>(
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
        let _fonts = inst.services.enter();
        let Some(rt) = &inst.runtime else {
            return fallback;
        };
        let Ok(name) = env.get_string(&name_str) else {
            return fallback;
        };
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
    mut env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
) {
    if handle == 0 {
        return;
    }
    let inst = &mut *(handle as usize as *mut AndroidDirectInstance);
    if let Err(err) = inst.reset_document(&mut env) {
        if !env.exception_check().unwrap_or(true) {
            let _ = env.throw_new("java/lang/IllegalStateException", err.to_string());
        }
    }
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
        let _fonts = inst.services.enter();
        let Ok(name_j) = env.get_string(&name_str) else {
            return;
        };
        let name: String = name_j.into();
        let Ok(val) = jobject_to_jsi_value(&mut env, &value_obj, 0) else {
            return;
        };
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
    let _fonts = inst.services.enter();
    let Ok(code_j) = env.get_string(&code_str) else {
        return;
    };
    let code: String = code_j.into();
    let raw_url = if !url_str.is_null() {
        let Ok(url) = env.get_string(&url_str) else {
            return;
        };
        Some(url.into())
    } else {
        None
    };
    let url = normalize_eval_url(raw_url, "eval.js");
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
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeLayoutDumpJson<
    'local,
>(
    env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
) -> jobject {
    if handle == 0 {
        return std::ptr::null_mut();
    }
    let inst = &*(handle as usize as *const AndroidDirectInstance);
    let _fonts = inst.services.enter();
    let json = inst.doc.layout_dump_json();
    env.new_string(json)
        .map(|s| s.into_raw())
        .unwrap_or(std::ptr::null_mut())
}

/// Scratch bench: the list, the spans that change, and which text they have.
type PartsScene = (*mut bake_core::node::Node, Vec<*mut bake_core::node::Node>, bool);
thread_local! {
    static PARTS: std::cell::RefCell<PartsScene> =
        const { std::cell::RefCell::new((std::ptr::null_mut(), Vec::new(), false)) };
}

/// Scratch bench, see `BakeNativeRootView.benchStep`.
unsafe fn parts_bench(inst: &mut AndroidDirectInstance, command: i32, dpr: f32) -> i64 {
    use bake_core::{node::Node, tags::Tag};
    unsafe fn add(inst: &mut AndroidDirectInstance, parent: *mut Node, tag: Tag, class: &str, text: &str) -> *mut Node {
        let node = inst.doc.create_node(tag);
        if !class.is_empty() { inst.doc.set_class_list(node, class) }
        if !text.is_empty() { inst.doc.set_text(node, text) }
        inst.doc.insert_node(parent, node, std::ptr::null_mut());
        node
    }
    unsafe fn commit(inst: &mut AndroidDirectInstance) {
        inst.commit(390., 844.);
        crate::css_extras::sync_android_css_extras(inst);
    }
    let _fonts = inst.services.enter();
    inst.doc.viewport_w = 390.;
    inst.doc.viewport_h = 844.;
    inst.doc.dpr = dpr;
    let root = inst.doc.root;
    PARTS.with_borrow_mut(|(list, spans, flip)| match command {
        0 => {
            inst.doc.remove_node(root, *list);
            spans.clear();
            commit(inst);
            0
        }
        1 => {
            let laid_out = inst.doc.layout_runs;
            let started = std::time::Instant::now();
            *flip = !*flip;
            for span in spans.iter() { inst.doc.set_text(*span, if *flip { "longer" } else { "one" }) }
            commit(inst);
            let ns = started.elapsed().as_nanos() as i64;
            assert!(inst.doc.layout_runs > laid_out, "the commit did not lay out");
            ns
        }
        _ => {
            if command == 10 { inst.doc.load_stylesheet(".list { width: 390px } .q { width: 240px; font-size: 16px; line-height: 24px } .pill { padding: 2px 6px; border: 1px solid #0a84ff; border-radius: 6px; background-color: #eef6ff }"); }
            *list = add(inst, root, Tag::View, "list", "");
            *flip = false;
            for _ in 0..40 {
                let p = add(inst, *list, Tag::Text, "q", "");
                add(inst, p, Tag::Text, "", "Hi ");
                spans.push(add(inst, p, Tag::Text, if command == 11 { "pill" } else { "" }, "one"));
                add(inst, p, Tag::Text, "", " and the end");
            }
            commit(inst);
            0
        }
    })
}
