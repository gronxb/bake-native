//! BakeNative direct Android JNI host bridge (`com.bakenative.BakeNativeRootView` + `BakeViewHost`).
//!
//! Connects `bake-core` + `bake-jsi` (Hermes) directly to Android `View`s via cached `JMethodID`s
//! without a serialized op-stream or shadow tree diff.
//! All callbacks run on the Android main thread.

#![allow(unsafe_op_in_unsafe_fn)]
#![allow(non_snake_case)]

pub(crate) mod encode;
mod instance;
mod jni_events;
mod jni_geometry;
mod jni_lifecycle;
mod jni_screen;
mod jni_views;
#[cfg(feature = "hermes")]
mod jsi_bridge;
#[cfg(feature = "hermes")]
mod jsi_values;
pub(crate) mod media;
mod methods;

pub(crate) use instance::AndroidDirectInstance;
pub(crate) use methods::METHODS;

pub use jni_events::*;
pub use jni_geometry::*;
pub use jni_lifecycle::*;
pub use jni_screen::*;
pub use jni_views::*;

#[cfg(all(test, windows))]
mod jvm_test;
