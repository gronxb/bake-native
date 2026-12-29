//! `bake-host-gpui`: BakeNative unified Rust GPUI desktop host (macOS Metal + Windows DX11).
//!
//! Renders `bake-core`'s laid-out `Node` tree directly via a custom `gpui::Element`
//! (`BakeGpuiRootElement`) without duplicating GPUI's internal Taffy layout pass, guaranteeing
//! identical layout geometry across iOS, Android, macOS, Windows, and Web.

pub mod a11y;
pub mod a11y_macos;
pub mod a11y_windows;
mod dev_client;
#[cfg(test)]
mod dev_tests;
pub mod dialogs;
pub mod element;
pub mod console;
pub mod color_scheme;
mod control_paint;
mod decorations;
pub mod drawn_text;
mod effects;
mod enlarged_copies;
mod enlarged_pictures;
pub mod font_scale;
mod fonts;
mod backdrop;
mod gradients;
pub mod host;
mod image_picker;
pub mod images;
#[cfg(target_os = "macos")]
mod mac_glyphs;
#[cfg(any(target_os = "macos", test))]
mod glyph_batch;
mod modules;
pub mod native_host;
pub mod net;
mod pictures;
pub mod platform;
pub mod plugin;
pub mod prefetch;
use bake_core::paint_effects::radii;
pub mod scene;
pub mod select_menu;
pub mod text_edit;
pub mod text_field;
pub mod text_measure;
mod text_ink;
mod text_lines;
mod text_shadows;
mod surface;
mod views;
pub mod virtual_list;
pub mod visibility;
mod websocket;
pub mod window;

pub use a11y::{A11yAnnouncement, DesktopA11yNode};
pub use bake_jsi::JsiValue;
pub use gpui;
pub use host::{
    BakeDesktopHost, ConsoleSink, DesktopHostHandle, DesktopModuleHandler, DesktopModuleResult,
    system_console_sink,
};
pub use images::SharedMediaCache;
pub use modules::ModuleDefinition;
pub use plugin::load_plugin_modules;
pub use scene::{BgImagePaint, OpacityGroup, PaintContent, PaintRecord, SceneFrame};
pub use text_edit::TextEditState;
pub use views::{ViewDefinition, ViewEvents};
pub use virtual_list::{GpuiVirtualListState, SlotEvent};
pub use window::{DesktopAppConfig, DesktopWindowKind, TITLEBAR_HEIGHT, desktop_modal_insets, run_desktop_window};

fn async_runtime() -> Result<&'static tokio::runtime::Runtime, String> {
    static RUNTIME: std::sync::OnceLock<Result<tokio::runtime::Runtime, String>> = std::sync::OnceLock::new();
    RUNTIME
        .get_or_init(|| {
            tokio::runtime::Builder::new_multi_thread()
                .worker_threads(1)
                .enable_all()
                .build()
                .map_err(|e| e.to_string())
        })
        .as_ref()
        .map_err(Clone::clone)
}
