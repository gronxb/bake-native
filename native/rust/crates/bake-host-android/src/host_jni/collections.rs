//! Reads Java collections through their public interfaces.
//!
//! `JNIEnv::call_method` looks a method up on the class of the object. For the iterator of a `HashMap`
//! that finds `HashMap$HashIterator.hasNext`, which Android 9 reports as a hidden method. The interface
//! methods are public on every version, and their IDs are valid for the life of the process.
use jni::{
    JNIEnv,
    errors::{Error, Result},
    objects::{JMethodID, JObject},
    signature::{Primitive, ReturnType},
    sys::jvalue,
};
use std::sync::OnceLock;

static METHODS: OnceLock<Collections> = OnceLock::new();

pub(super) struct Collections {
    list_size: JMethodID,
    list_get: JMethodID,
    map_entries: JMethodID,
    set_iterator: JMethodID,
    has_next: JMethodID,
    next: JMethodID,
    entry_key: JMethodID,
    entry_value: JMethodID,
}

impl Collections {
    pub(super) fn get(env: &mut JNIEnv) -> Result<&'static Self> {
        if let Some(methods) = METHODS.get() {
            return Ok(methods);
        }
        let object = "()Ljava/lang/Object;";
        let methods = Self {
            list_size: env.get_method_id("java/util/List", "size", "()I")?,
            list_get: env.get_method_id("java/util/List", "get", "(I)Ljava/lang/Object;")?,
            map_entries: env.get_method_id("java/util/Map", "entrySet", "()Ljava/util/Set;")?,
            set_iterator: env.get_method_id(
                "java/util/Set",
                "iterator",
                "()Ljava/util/Iterator;",
            )?,
            has_next: env.get_method_id("java/util/Iterator", "hasNext", "()Z")?,
            next: env.get_method_id("java/util/Iterator", "next", object)?,
            entry_key: env.get_method_id("java/util/Map$Entry", "getKey", object)?,
            entry_value: env.get_method_id("java/util/Map$Entry", "getValue", object)?,
        };
        Ok(METHODS.get_or_init(|| methods))
    }

    /// `list` must be a `java.util.List`, as for `item`.
    pub(super) fn size(&self, env: &mut JNIEnv, list: &JObject) -> Result<i32> {
        non_null(list)?;
        // SAFETY: a non-null List, and the ID, arguments and return type of List.size.
        unsafe {
            env.call_method_unchecked(
                list,
                self.list_size,
                ReturnType::Primitive(Primitive::Int),
                &[],
            )
        }?
        .i()
    }

    pub(super) fn item<'local>(
        &self,
        env: &mut JNIEnv<'local>,
        list: &JObject,
        index: i32,
    ) -> Result<JObject<'local>> {
        object(env, list, self.list_get, &[jvalue { i: index }])
    }

    /// The iterator over the entries of `map`, which must be a `java.util.Map`.
    pub(super) fn entries<'local>(
        &self,
        env: &mut JNIEnv<'local>,
        map: &JObject,
    ) -> Result<JObject<'local>> {
        let set = object(env, map, self.map_entries, &[])?;
        object(env, &set, self.set_iterator, &[])
    }

    /// `iterator` must come from `entries`, as for `next`.
    pub(super) fn has_next(&self, env: &mut JNIEnv, iterator: &JObject) -> Result<bool> {
        non_null(iterator)?;
        // SAFETY: a non-null Iterator, and the ID, arguments and return type of Iterator.hasNext.
        unsafe {
            env.call_method_unchecked(
                iterator,
                self.has_next,
                ReturnType::Primitive(Primitive::Boolean),
                &[],
            )
        }?
        .z()
    }

    pub(super) fn next<'local>(
        &self,
        env: &mut JNIEnv<'local>,
        iterator: &JObject,
    ) -> Result<JObject<'local>> {
        object(env, iterator, self.next, &[])
    }

    /// `entry` must come from `next`, as for `value`.
    pub(super) fn key<'local>(
        &self,
        env: &mut JNIEnv<'local>,
        entry: &JObject,
    ) -> Result<JObject<'local>> {
        object(env, entry, self.entry_key, &[])
    }

    pub(super) fn value<'local>(
        &self,
        env: &mut JNIEnv<'local>,
        entry: &JObject,
    ) -> Result<JObject<'local>> {
        object(env, entry, self.entry_value, &[])
    }
}

/// Calls one of the methods above that returns an object. `receiver` implements its interface.
fn object<'local>(
    env: &mut JNIEnv<'local>,
    receiver: &JObject,
    method: JMethodID,
    args: &[jvalue],
) -> Result<JObject<'local>> {
    non_null(receiver)?;
    // SAFETY: the receiver is non-null and implements the interface of `method`; each caller passes
    // the arguments of that method, and all of them return an object.
    unsafe { env.call_method_unchecked(receiver, method, ReturnType::Object, args) }?.l()
}

// The unchecked call would crash on a null receiver, where `call_method` returns this error.
fn non_null(receiver: &JObject) -> Result<()> {
    if receiver.is_null() {
        return Err(Error::NullPtr("collection"));
    }
    Ok(())
}
