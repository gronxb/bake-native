//! `libbakenative.so`, the native half of the Android Direct host.
//!
//! Connects `bake-core` + `bake-jsi` (Hermes) directly to Android `View`s via
//! `com.bakenative.BakeNativeRootView` and `com.bakenative.BakeViewHost`.

pub mod batch;
mod css_effects;
mod css_extras;
/// BakeNative direct JNI host bridge (`bake-core` + `bake-jsi` -> `com.bakenative.BakeNativeRootView`).
pub mod host_jni;

#[cfg(all(feature = "hermes", target_os = "android"))]
mod intl;

/// The runtime AAR's single library (`runtime-aar`): `JNI_OnLoad` registers every `Java_*`
/// function from the table, since the library exports nothing else.
#[cfg(feature = "runtime-aar")]
mod natives;
#[cfg(feature = "runtime-aar")]
mod onload;

#[cfg(all(target_os = "android", not(test)))]
#[path = "../../../alloc514.rs"]
mod alloc514;
