//! BakeNative Signal Engine mutable-tree core (`bake-core`).
//!
//! Combines:
//! - Stable-address `Box<Node>` tree with atomic refcounts & thread-safe `release_queue`
//! - Vendored Taffy 0.16.0 layout (`disable_rounding()`, 13 Blink patches) + fixed-box `<Text>` skip
//! - Numeric `StyleKey` fast path (RN + Web) + zero-clone `bake-css` cascade (inline wins)
//! - Extensible `CustomView(type_id)` registry (charts, video, SVG, controls, native views)
//! - Binary `.baked` fail-closed reader/writer
//! - Controls, popovers/dialogs/anchor positioning, sticky, a11y, motion, 2D hit-testing & focus

#![allow(unsafe_op_in_unsafe_fn)]

pub mod a11y;
pub mod baked;
mod border;
pub mod controls;
pub mod css_bridge;
pub mod custom_view;
pub mod doc;

/// BENCH ONLY, never to land: a small known cost, each step waits for the one before.
#[inline(never)]
pub(crate) fn planted(steps: u64) {
    let mut x = steps;
    for _ in 0..steps {
        x = std::hint::black_box(x.wrapping_mul(31).wrapping_add(1));
    }
}
pub mod events;
pub mod focus_visible;
pub mod gesture;
pub mod ffi;
pub mod ffi_node_inspect;
mod host_compat;
mod host_values;
pub use doc::NativeDoc;
pub mod layout;
pub mod list_empty_rows;
pub mod list_goal;
pub mod list_place;
pub mod list_slot_need;
pub mod locale;
pub(crate) mod line_height;
pub mod motion;
pub(crate) mod motion_interp;
pub mod motion_policy;
pub mod node;
mod node_release;
pub mod overlay;
pub(crate) mod page_appearance;
pub mod paint_effects;
pub mod paint_order;
pub mod place;
pub mod prefetch;
pub mod press;
pub mod press_intent;
mod reading_order;
pub mod screen;
pub mod sticky;
pub mod style;
pub mod style_keys;
pub mod tags;
pub mod text_extras;
mod text_field_size;
pub mod transform;
#[cfg(feature = "url-ffi")]
pub mod url_ffi;
#[cfg(feature = "url-ffi")]
mod url_whatwg;
