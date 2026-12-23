//! Shared fail-closed launch screen & baked frame resolver (`bake-core::screen`).
//!
//! In BakeNative, the native host (Swift / Kotlin / Rust GPUI) acts as the server and decides
//! which `explicit` screen and structured `params` to open. This module resolves `(explicit, manifest)`
//! in O(1) with zero storage I/O before Hermes boots:
//!
//! 1. Target = `explicit` (if non-empty), else `manifest.defaultScreen`.
//! 2. Look up `target` in `manifest.screens`:
//!    - Unknown screen -> terminal `manifest.notFound` (`__notFound`) if declared, else fail-closed
//!      (`screen: None`, `frame_rel_path: None`, `error: Some(UnknownScreen)`).
//!    - Known screen with `"baked": false` -> intentional dynamic opt-out (`screen: Some(target)`,
//!      `frame_rel_path: None`, `error: None`), so the host boots Hermes directly without error.
//!    - Known baked screen -> validates safe relative `.baked` path and returns `frame_rel_path`.
//! 3. Parameters are allowed ONLY when an explicit screen was requested (`allow_params = true`,
//!    filtered by `screens[name].params` when declared). Never forwarded on cold launch or `notFound`.
//! 4. The app's language comes from the same call (`crate::locale`). A language that is not the first
//!    of `manifest.locales` has no baked screen: `frame_rel_path` is `None` without an error.
//! 5. **Fail-closed guarantee:** Whenever `error` is `Some(_)`, both `screen` and `frame_rel_path`
//!    are ALWAYS `None` — an unknown or invalid screen name never leaks into Hermes (`__bnScreen`).

mod json;
mod params;
mod pattern;
mod resolver;

pub use params::{
    build_frame_params, filter_screen_params, params_to_json, parse_screen_params_json,
};
pub use pattern::{is_safe_frame_rel_path, is_valid_screen_id};
pub use resolver::{resolve_screen, saved_locale_key};

/// Reserved screen identifier injected into Hermes when terminal `notFound` is selected.
pub const NOT_FOUND_SCREEN: &str = "__notFound";

/// Reason a baked frame path was withheld fail-closed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ScreenResolveError {
    InvalidManifest,
    UnknownScreen(String),
    InvalidFramePath(String),
    NoFrameDeclared,
    InactiveGroup(String),
}

/// Result of resolving launch screen + active group + baked frame relative path from `manifest.json`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ResolvedScreen {
    /// Active screen/route pattern to inject into Hermes (`globalThis.__bnScreen`), or `None` when fail-closed.
    /// When terminal `notFound` is selected, this is `Some("__notFound")`.
    pub screen: Option<String>,
    /// Active screen group to inject into Hermes (`globalThis.__bnScreenGroup`), or `None` when no groups exist.
    pub group: Option<String>,
    /// Safe relative path to the `.baked` file inside the bundle directory
    /// (e.g. `"frames/main.baked"`, `"frames/thread__param_id.baked"`, `"frames/__notFound.baked"`), or `None`
    /// when the screen opted out (`bake: false`) or failed closed.
    pub frame_rel_path: Option<String>,
    /// True ONLY when an explicit screen/path matched an allowed route (never on cold launch or `notFound`).
    pub allow_params: bool,
    /// Declared path `$param` (or legacy `bakedParam`) allowlist for the resolved route.
    pub allowed_params: Option<Vec<String>>,
    /// Declared query `defaultSearch` allowlist for the resolved route.
    pub allowed_search: Option<Vec<String>>,
    /// Dynamic `$param` segments extracted from the matched path (e.g. `[("id", "42")]` for `"/thread/$id"`).
    pub path_params: Vec<(String, String)>,
    /// Non-`None` when resolution failed closed (`None` for both baked screens and intentional `bake: false`).
    pub error: Option<ScreenResolveError>,
    /// The app's language and writing direction, also when the screen failed closed.
    pub locale: crate::locale::AppLocale,
}
