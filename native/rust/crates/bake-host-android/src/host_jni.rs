//! BakeNative direct Android JNI host bridge (`com.bakenative.BakeNativeRootView` + `BakeViewHost`).
//!
//! Commits use the packed Android batch. Direct overrides, services and
//! supplemental content use dedicated JNI calls.
//! All callbacks run on the Android main thread.

#![allow(unsafe_op_in_unsafe_fn)]
#![allow(non_snake_case)]

#[cfg(feature = "hermes")]
mod collections;
pub(crate) mod encode;
mod instance;
mod jni_events;
mod jni_fonts;
mod jni_geometry;
mod jni_lifecycle;
mod jni_list_goal;
mod jni_list_masonry;
mod jni_list_slot_need;
mod jni_screen;
mod jni_text;
mod jni_views;
#[cfg(feature = "hermes")]
mod jsi_bridge;
#[cfg(feature = "hermes")]
mod jsi_values;
pub(crate) mod media;
mod methods;
mod node_ops;

pub(crate) use instance::AndroidDirectInstance;
pub(crate) use methods::METHODS;

pub use jni_events::*;
pub use jni_fonts::*;
pub use jni_geometry::*;
pub use jni_lifecycle::*;
pub use jni_list_goal::*;
pub use jni_list_masonry::*;
pub use jni_list_slot_need::*;
pub use jni_screen::*;
pub use jni_text::*;
pub use jni_views::*;

// jni 0.21 copies the region with an unchecked JNI call. A failed copy
// must stop the caller before it looks up a second array or allocates a string.
fn read_bytes(env: &jni::JNIEnv, array: &jni::objects::JByteArray) -> jni::errors::Result<Vec<u8>> {
    let bytes = env.convert_byte_array(array)?;
    if env.exception_check()? {
        return Err(jni::errors::Error::JavaException);
    }
    Ok(bytes)
}

#[cfg(all(
    test,
    any(
        windows,
        all(feature = "jvm-test", any(target_os = "linux", target_os = "macos"))
    )
))]
mod jvm_test;
