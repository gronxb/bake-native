//! Screen selection, initial parameters and prefetch manifests.
use super::instance::AndroidDirectInstance;
use jni::JNIEnv;
use jni::objects::{JClass, JObject, JString};
use jni::sys::{jboolean, jlong, jobject};

use super::encode::{normalize_optional_trimmed, resolve_screen_quad};
#[cfg(feature = "hermes")]
use super::jsi_values::jobject_to_jsi_value;
#[cfg(feature = "hermes")]
use bake_jsi::JsiValue;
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
    let _fonts = inst.services.enter();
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
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeSetScreenGroup<
    'local,
>(
    mut env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    group: JString<'local>,
) {
    if handle == 0 {
        return;
    }
    let inst = &mut *(handle as usize as *mut AndroidDirectInstance);
    let _fonts = inst.services.enter();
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
    let _fonts = inst.services.enter();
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
