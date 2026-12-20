//! Cached `JMethodID` table for `com.bakenative.BakeViewHost`.

use std::sync::OnceLock;

use jni::JNIEnv;
use jni::objects::JMethodID;

include!("method_ids.rs");

pub(crate) static METHODS: OnceLock<HostMethodIds> = OnceLock::new();

pub(super) fn ensure_methods(env: &mut JNIEnv) -> jni::errors::Result<()> {
    if env.exception_check()? {
        return Err(jni::errors::Error::JavaException);
    }
    if METHODS.get().is_some() {
        return Ok(());
    }
    let cls = env.find_class("com/bakenative/BakeViewHost")?;
    #[cfg(all(feature = "hermes", target_os = "android"))]
    crate::intl::install(env);
    let methods = HostMethodIds::lookup(env, &cls)?;
    let _ = METHODS.set(methods);
    Ok(())
}
