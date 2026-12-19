//! BakeNative Signal Engine C ABI static library (`bn_*`, `bake_jsi_*`, `bake_text_*`, `bake_svg_*`).

pub use bake_core;
pub use bake_core::ffi::{
    bake_doc_dismiss_top_overlay, bake_doc_has_active_motion, bake_doc_measure_text,
    bake_doc_overlay_backdrop_argb, bake_doc_root_bg_argb, bake_doc_root_scroll_locked,
    bake_doc_tick_motion, bake_doc_top_overlay_view, bake_node_computed_style, bake_node_content_height,
};
#[cfg(feature = "hermes")]
pub use bake_jsi;
#[cfg(feature = "hermes")]
pub use bake_jsi::bake_jsi_settle_promise;
/// The text system the engine measures with; hosts install their backend through its C ABI.
pub use bake_text;
/// The Apple hosts' SVG C ABI (`bake_svg.h`).
#[cfg(any(target_vendor = "apple", test))]
pub mod svg;
/// The Apple hosts' private CSS paint effects & styled text C ABI (`bake_apple_extras.h`).
#[cfg(any(target_vendor = "apple", test))]
pub mod apple_extras;
pub mod native_host;
pub mod prefetch;
