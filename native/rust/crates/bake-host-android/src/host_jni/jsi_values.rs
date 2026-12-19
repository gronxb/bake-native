//! Conversion between Kotlin values and the Hermes bridge. Only Rust values
//! leave a nested local frame. JNI exceptions propagate to the outer caller.
use super::encode::MAX_JSI_CONVERSION_DEPTH;
use bake_jsi::JsiValue;
use jni::{
    JNIEnv,
    errors::{Error, Result},
    objects::{JByteArray, JObject, JObjectArray, JString, JValue},
};

pub(super) fn jsi_value_to_jobject<'local>(
    env: &mut JNIEnv<'local>,
    val: &JsiValue,
    depth: u32,
) -> Result<JObject<'local>> {
    if depth > MAX_JSI_CONVERSION_DEPTH {
        return Ok(JObject::null());
    }
    Ok(match val {
        JsiValue::Undefined | JsiValue::Null => JObject::null(),
        JsiValue::Bool(b) => env
            .call_static_method(
                "java/lang/Boolean",
                "valueOf",
                "(Z)Ljava/lang/Boolean;",
                &[JValue::Bool((*b).into())],
            )?
            .l()?,
        JsiValue::Number(n) => env
            .call_static_method(
                "java/lang/Double",
                "valueOf",
                "(D)Ljava/lang/Double;",
                &[JValue::Double(*n)],
            )?
            .l()?,
        JsiValue::String(s) => env.new_string(s)?.into(),
        JsiValue::Bytes(bytes) => {
            let array = env.byte_array_from_slice(bytes)?;
            if env.exception_check()? {
                return Err(Error::JavaException);
            }
            array.into()
        }
        JsiValue::Array(items) => {
            let list = env.new_object(
                "java/util/ArrayList",
                "(I)V",
                &[JValue::Int(items.len() as i32)],
            )?;
            for item in items {
                env.with_local_frame(12, |env| -> Result<()> {
                    let elem = jsi_value_to_jobject(env, item, depth + 1)?;
                    env.call_method(
                        &list,
                        "add",
                        "(Ljava/lang/Object;)Z",
                        &[JValue::Object(&elem)],
                    )?;
                    Ok(())
                })?;
            }
            list
        }
        JsiValue::Object(entries) => {
            let map = env.new_object(
                "java/util/LinkedHashMap",
                "(I)V",
                &[JValue::Int(entries.len() as i32)],
            )?;
            for (key, value) in entries {
                env.with_local_frame(12, |env| -> Result<()> {
                    let key = env.new_string(key)?;
                    let value = jsi_value_to_jobject(env, value, depth + 1)?;
                    env.call_method(
                        &map,
                        "put",
                        "(Ljava/lang/Object;Ljava/lang/Object;)Ljava/lang/Object;",
                        &[JValue::Object(&key), JValue::Object(&value)],
                    )?;
                    Ok(())
                })?;
            }
            map
        }
    })
}

fn string_value(env: &mut JNIEnv, obj: &JObject) -> Result<String> {
    if env.is_instance_of(obj, "java/lang/String")? {
        return Ok(env.get_string(<&JString>::from(obj))?.into());
    }
    let value = env
        .call_method(obj, "toString", "()Ljava/lang/String;", &[])?
        .l()?;
    Ok(env.get_string(<&JString>::from(&value))?.into())
}

pub(super) fn jobject_to_jsi_value(
    env: &mut JNIEnv,
    obj: &JObject,
    depth: u32,
) -> Result<JsiValue> {
    if depth > MAX_JSI_CONVERSION_DEPTH || obj.is_null() {
        return Ok(JsiValue::Null);
    }
    if env.is_instance_of(obj, "java/lang/String")? {
        return Ok(JsiValue::String(
            env.get_string(<&JString>::from(obj))?.into(),
        ));
    }
    if env.is_instance_of(obj, "java/lang/Boolean")? {
        return Ok(JsiValue::Bool(
            env.call_method(obj, "booleanValue", "()Z", &[])?.z()?,
        ));
    }
    if env.is_instance_of(obj, "java/lang/Number")? {
        return Ok(JsiValue::Number(
            env.call_method(obj, "doubleValue", "()D", &[])?.d()?,
        ));
    }
    if env.is_instance_of(obj, "[B")? {
        return Ok(JsiValue::Bytes(super::read_bytes(
            env,
            <&JByteArray>::from(obj),
        )?));
    }
    if env.is_instance_of(obj, "java/util/List")? {
        let size = env.call_method(obj, "size", "()I", &[])?.i()?;
        let mut items = Vec::new();
        for i in 0..size {
            items.push(env.with_local_frame(16, |env| {
                let elem = env
                    .call_method(obj, "get", "(I)Ljava/lang/Object;", &[JValue::Int(i)])?
                    .l()?;
                jobject_to_jsi_value(env, &elem, depth + 1)
            })?);
        }
        return Ok(JsiValue::Array(items));
    }
    if env.is_instance_of(obj, "[Ljava/lang/Object;")? {
        let array = <&JObjectArray>::from(obj);
        let len = env.get_array_length(array)?;
        let mut items = Vec::with_capacity(len as usize);
        for i in 0..len {
            items.push(env.with_local_frame(16, |env| {
                let elem = env.get_object_array_element(array, i)?;
                jobject_to_jsi_value(env, &elem, depth + 1)
            })?);
        }
        return Ok(JsiValue::Array(items));
    }
    if env.is_instance_of(obj, "java/util/Map")? {
        let set = env
            .call_method(obj, "entrySet", "()Ljava/util/Set;", &[])?
            .l()?;
        let iter = env
            .call_method(set, "iterator", "()Ljava/util/Iterator;", &[])?
            .l()?;
        let mut entries = Vec::new();
        while env.call_method(&iter, "hasNext", "()Z", &[])?.z()? {
            env.with_local_frame(20, |env| -> Result<()> {
                let entry = env
                    .call_method(&iter, "next", "()Ljava/lang/Object;", &[])?
                    .l()?;
                let key = env
                    .call_method(&entry, "getKey", "()Ljava/lang/Object;", &[])?
                    .l()?;
                if !key.is_null() {
                    let name = string_value(env, &key)?;
                    let value = env
                        .call_method(&entry, "getValue", "()Ljava/lang/Object;", &[])?
                        .l()?;
                    entries.push((name, jobject_to_jsi_value(env, &value, depth + 1)?));
                }
                Ok(())
            })?;
        }
        return Ok(JsiValue::Object(entries));
    }
    Ok(JsiValue::String(string_value(env, obj)?))
}
