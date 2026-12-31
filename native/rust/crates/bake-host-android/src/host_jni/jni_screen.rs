//! Screen selection, initial parameters and prefetch manifests.
use super::instance::{hold_mut, try_hold};
use jni::JNIEnv;
use jni::objects::{JClass, JObject, JString};
use jni::sys::{jboolean, jlong, jobject};

use super::encode::{normalize_optional_trimmed, resolve_screen_quad};
#[cfg(feature = "hermes")]
use super::jsi_values::jobject_to_jsi_value;
use bake_core::locale::{AppLocale, Languages};
#[cfg(feature = "hermes")]
use bake_jsi::JsiValue;

fn launch_language(manifest: Option<&str>, saved: Option<String>) -> Option<String> {
    bake_core::locale::saved_for_launch(
        manifest.and_then(bake_core::screen::saved_locale_key),
        || saved,
    )
}

fn optional_string(env: &mut JNIEnv, value: &JString) -> jni::errors::Result<Option<String>> {
    if value.is_null() {
        return Ok(None);
    }
    Ok(Some(env.get_string(value)?.into()))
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
    let (_held, inst) = hold_mut(handle);
    let _fonts = inst.services.enter();
    let Ok(raw) = optional_string(&mut env, &screen) else {
        return;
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
    let (_held, inst) = hold_mut(handle);
    let _fonts = inst.services.enter();
    let Ok(raw) = optional_string(&mut env, &group) else {
        return;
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
    let (_held, inst) = hold_mut(handle);
    let _fonts = inst.services.enter();
    let Ok(is_string) = env.is_instance_of(&params_obj, "java/lang/String") else {
        return;
    };
    let parsed: Vec<(String, String)> = if params_obj.is_null() {
        Vec::new()
    } else if is_string {
        let Ok(json) = env.get_string(<&JString>::from(&params_obj)) else {
            return;
        };
        bake_core::screen::parse_screen_params_json(&String::from(json))
    } else {
        #[cfg(feature = "hermes")]
        {
            let Ok(params) = jobject_to_jsi_value(&mut env, &params_obj, 0) else {
                return;
            };
            params.to_string_pairs()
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

/// The language `nativeResolveScreen` returned, for the runtime that starts later.
/// `host_property`: the property the embedding app gave it with, or null.
#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeSetLocale<'local>(
    mut env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    handle: jlong,
    tag: JString<'local>,
    rtl: jboolean,
    intl: JString<'local>,
    host_unmatched: JString<'local>,
    host_property: JString<'local>,
    can_save: jboolean,
) {
    let Some((_held, inst)) = try_hold(handle) else {
        return;
    };
    let mut text = |value| optional_string(&mut env, value).ok().flatten();
    inst.locale = Some(super::instance::OpenLocale {
        locale: AppLocale {
            tag: text(&tag).unwrap_or_default(),
            dir: if rtl != 0 { "rtl" } else { "ltr" },
            intl: text(&intl).unwrap_or_default(),
            host_unmatched: text(&host_unmatched),
            ..AppLocale::default()
        },
        host_property: text(&host_property).and_then(|name| std::ffi::CString::new(name).ok()),
        can_save: can_save != 0,
    });
}

/// The key `setLocale` saves the app's language under, or null when there is nothing to save.
#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeSavedLocaleKey<
    'local,
>(
    mut env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    manifest_json: JString<'local>,
) -> jobject {
    optional_string(&mut env, &manifest_json)
        .ok()
        .flatten()
        .and_then(|manifest| bake_core::screen::saved_locale_key(&manifest))
        .and_then(|key| env.new_string(key).ok())
        .map_or(std::ptr::null_mut(), |key| key.into_raw())
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeNativeRootView_nativeResolveScreen<'local>(
    mut env: JNIEnv<'local>,
    _thiz: JClass<'local>,
    manifest_json: JString<'local>,
    explicit_screen: JString<'local>,
    saved_group: JString<'local>,
    explicit_params_json: JString<'local>,
    host_language: JString<'local>,
    saved_language: JString<'local>,
    system_languages: JString<'local>,
) -> jobject {
    let Ok(manifest) = optional_string(&mut env, &manifest_json) else {
        return std::ptr::null_mut();
    };
    let Ok(explicit) = optional_string(&mut env, &explicit_screen) else {
        return std::ptr::null_mut();
    };
    let Ok(saved_grp) = optional_string(&mut env, &saved_group) else {
        return std::ptr::null_mut();
    };
    let Ok(params_raw) = optional_string(&mut env, &explicit_params_json) else {
        return std::ptr::null_mut();
    };
    let Ok(host) = optional_string(&mut env, &host_language) else {
        return std::ptr::null_mut();
    };
    let Ok(saved) = optional_string(&mut env, &saved_language) else {
        return std::ptr::null_mut();
    };
    // `LocaleList.toLanguageTags()`: comma-separated, most preferred first.
    let Ok(system) = optional_string(&mut env, &system_languages) else {
        return std::ptr::null_mut();
    };
    let system: Vec<&str> = system.as_deref().unwrap_or("").split(',').collect();
    let saved = launch_language(manifest.as_deref(), saved);
    let (quad, locale) = resolve_screen_quad(
        manifest.as_deref(),
        explicit.as_deref(),
        saved_grp.as_deref(),
        params_raw.as_deref(),
        Languages {
            host: host.as_deref().unwrap_or(""),
            saved: saved.as_deref().unwrap_or(""),
            system: &system,
        },
    );
    let language = [
        Some(locale.tag),
        Some(locale.dir.to_owned()),
        Some(locale.intl),
        locale.host_unmatched,
    ];
    let Ok(str_cls) = env.find_class("java/lang/String") else {
        return std::ptr::null_mut();
    };
    let Ok(arr) = env.new_object_array(8, str_cls, JObject::null()) else {
        return std::ptr::null_mut();
    };
    for (idx, item) in quad.iter().chain(&language).enumerate() {
        if let Some(s) = item {
            let Ok(js) = env.new_string(s) else {
                return std::ptr::null_mut();
            };
            if env.set_object_array_element(&arr, idx as i32, js).is_err() {
                return std::ptr::null_mut();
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
    let Ok(manifest) = optional_string(&mut env, &manifest_json) else {
        return std::ptr::null_mut();
    };
    let Some(manifest_str) = manifest.as_deref().filter(|s| !s.is_empty()) else {
        return std::ptr::null_mut();
    };
    let Ok(screen) = optional_string(&mut env, &resolved_screen) else {
        return std::ptr::null_mut();
    };
    let Some(keys) = bake_core::prefetch::prefetch_input_keys(
        manifest_str,
        screen.as_deref().filter(|s| !s.is_empty()),
    ) else {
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
    let get_opt = |env: &mut JNIEnv, js: &JString| {
        optional_string(env, js).map(|value| value.filter(|s| !s.is_empty()))
    };
    let Ok(Some(manifest_str)) = get_opt(&mut env, &manifest_json) else {
        return std::ptr::null_mut();
    };
    let Ok(screen) = get_opt(&mut env, &resolved_screen) else {
        return std::ptr::null_mut();
    };
    let Ok(params) = get_opt(&mut env, &frame_params_json) else {
        return std::ptr::null_mut();
    };
    let Ok(props) = get_opt(&mut env, &initial_props_json) else {
        return std::ptr::null_mut();
    };
    let Ok(storage) = get_opt(&mut env, &storage_json) else {
        return std::ptr::null_mut();
    };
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

#[test]
fn a_saved_choice_is_read_once_per_process_and_app() {
    let shop = r#"{"app":"android-shop","locales":["ko","en"]}"#;
    let bank = r#"{"app":"android-bank","locales":["ko","en"]}"#;
    let read =
        |manifest, value: Option<&str>| launch_language(Some(manifest), value.map(str::to_owned));
    assert_eq!(read(shop, Some("ko")).as_deref(), Some("ko"));
    assert_eq!(read(bank, None), None);
    assert_eq!(read(shop, Some("en")).as_deref(), Some("ko"));
    assert_eq!(read(bank, Some("en")), None);
    bake_core::locale::forget_saved_locale(&bake_core::screen::saved_locale_key(shop).unwrap());
    assert_eq!(read(shop, Some("en")).as_deref(), Some("en"));
}
