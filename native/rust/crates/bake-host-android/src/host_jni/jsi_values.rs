//! Conversion between Kotlin values and the Hermes bridge.
use super::encode::MAX_JSI_CONVERSION_DEPTH;
use bake_jsi::JsiValue;
use jni::JNIEnv;
use jni::objects::{JByteArray, JObject, JObjectArray, JString, JValue};
use jni::sys::{JNI_FALSE, JNI_TRUE, jint};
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
    if env
        .is_instance_of(obj, "java/lang/Boolean")
        .unwrap_or(false)
    {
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
                .call_method(
                    obj,
                    "get",
                    "(I)Ljava/lang/Object;",
                    &[JValue::Int(i as jint)],
                )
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
