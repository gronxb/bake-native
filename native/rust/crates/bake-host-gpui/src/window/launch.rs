//! Desktop startup configuration, bundle loading and GPUI window creation.
use std::cell::RefCell;
use std::fmt;
use std::path::{Path, PathBuf};
use std::rc::Rc;

use gpui::{
    App, AppContext, Application, Bounds, TitlebarOptions, Window, WindowBounds, WindowDecorations,
    WindowKind, WindowOptions, point, px, size,
};

use super::{BakeGpuiView, titlebar::page_origin};
use crate::host::{BakeDesktopHost, BundleSource, DesktopHostHandle, DesktopModuleHandler};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum DesktopWindowKind {
    #[default]
    Normal,
    PopUp,
}

pub struct DesktopAppConfig {
    pub title: String,
    pub width: f32,
    pub height: f32,
    pub bundle_bytes: Vec<u8>,
    pub source_url: String,
    pub baked_bytes: Option<Vec<u8>>,
    pub bundle_dir: Option<PathBuf>,
    pub screen: Option<String>,
    pub screen_params: Option<String>,
    pub show_titlebar: bool,
    /// Keep the platform controls and let the page draw the title bar at y=0.
    pub titlebar_overlay: bool,
    pub window_kind: DesktopWindowKind,
    pub start_visible: bool,
    pub resizable: bool,
    /// Native modules to register before the bundle runs.
    pub modules: Vec<crate::ModuleDefinition>,
    pub views: Vec<crate::ViewDefinition>,
    pub module_handler: Option<DesktopModuleHandler>,
    pub on_window_ready: Option<Box<dyn FnOnce(&mut Window, &mut App, DesktopHostHandle)>>,
    /// The `bake dev` server to connect to (`host:port`): it sends changed stylesheets, JS
    /// patches and new builds, which the window applies in place. `None`: no dev connection.
    pub dev_server: Option<String>,
    /// Forget what earlier launches of this bundle saved on this machine before loading it, so
    /// the app starts as it does on a first launch.
    pub fresh_state: bool,
    /// Optional explicit system text-size multiplier override (`--font-scale`).
    /// When `None`, resolves from `BAKE_FONT_SCALE` or the OS text-size setting.
    pub font_scale: Option<f32>,
    /// `Some(true)`: this window is dark, `Some(false)`: light. `None` follows the system.
    pub dark: Option<bool>,
    /// The language this app gives the bundle, before the choice the bundle saved (`setLocale`) and
    /// the system's languages. `None`: those decide. Choices are among `locales` in bake.config.ts.
    pub language: Option<String>,
}

impl Default for DesktopAppConfig {
    fn default() -> Self {
        Self {
            title: String::from("BakeNative Desktop"),
            width: 1024.0,
            height: 768.0,
            bundle_bytes: Vec::new(),
            source_url: String::from("app.hbc"),
            baked_bytes: None,
            bundle_dir: None,
            screen: None,
            screen_params: None,
            show_titlebar: true,
            titlebar_overlay: false,
            window_kind: DesktopWindowKind::Normal,
            start_visible: true,
            resizable: true,
            modules: Vec::new(),
            views: Vec::new(),
            module_handler: None,
            on_window_ready: None,
            dev_server: None,
            fresh_state: false,
            font_scale: None,
            dark: None,
            language: None,
        }
    }
}

impl fmt::Debug for DesktopAppConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("DesktopAppConfig")
            .field("title", &self.title)
            .field("width", &self.width)
            .field("height", &self.height)
            .field("bundle_bytes_len", &self.bundle_bytes.len())
            .field("source_url", &self.source_url)
            .field("has_baked_bytes", &self.baked_bytes.is_some())
            .field("bundle_dir", &self.bundle_dir)
            .field("screen", &self.screen)
            .field("screen_params", &self.screen_params)
            .field("show_titlebar", &self.show_titlebar)
            .field("titlebar_overlay", &self.titlebar_overlay)
            .field("window_kind", &self.window_kind)
            .field("start_visible", &self.start_visible)
            .field("resizable", &self.resizable)
            .field("has_module_handler", &self.module_handler.is_some())
            .field("has_on_window_ready", &self.on_window_ready.is_some())
            .field("dev_server", &self.dev_server)
            .field("fresh_state", &self.fresh_state)
            .field("dark", &self.dark)
            .field("language", &self.language)
            .finish()
    }
}

/// The number of the build a host is started with, for the dev server's `hello`:
/// `$BAKE_DEV_BUILD`, else the bundle directory's name when it is a number (`bake dev` writes
/// build `n` to `.bake/dev/n`), else 0.
fn dev_build_number(configured: Option<&str>, bundle_dir: Option<&Path>) -> u32 {
    configured
        .and_then(|v| v.trim().parse().ok())
        .or_else(|| bundle_dir?.file_name()?.to_str()?.parse().ok())
        .unwrap_or(0)
}

/// Launch a native GPUI desktop window (Metal on macOS, DirectX 11 on Windows).
pub fn run_desktop_window(mut config: DesktopAppConfig) -> Result<(), String> {
    let bundle_dir = config.bundle_dir.clone().or_else(|| {
        Path::new(&config.source_url)
            .parent()
            .filter(|p| !p.as_os_str().is_empty())
            .map(PathBuf::from)
    });

    let mut host = BakeDesktopHost::new(config.width, config.height, 2.0);
    host.fixed_dark = config.dark;
    let starts_dark = config.dark.unwrap_or_else(crate::color_scheme::system_is_dark);
    host.set_environment(starts_dark, 2.0, false, "en-US");
    let font_scale_locked = crate::font_scale::has_explicit_font_scale(config.font_scale);
    let initial_font_scale = crate::font_scale::resolve_font_scale(config.font_scale);
    host.set_font_scale(initial_font_scale);
    for view in config.views {
        host.register_view(view)?;
    }
    for module in config.modules {
        host.register_module(module)?;
    }
    if let Some(handler) = config.module_handler.take() {
        host.set_module_handler(handler);
    }
    // A release app has no dev server: its console and uncaught errors go to stderr / the OS log.
    host.set_console_sink(Some(crate::system_console_sink()));
    // Connected before the bundle runs, so the dev server sees its first console lines.
    if let Some(addr) = config.dev_server.as_deref() {
        host.connect_dev_server(
            addr,
            dev_build_number(
                std::env::var("BAKE_DEV_BUILD").ok().as_deref(),
                bundle_dir.as_deref(),
            ),
        );
    }
    if let Some(dir) = bundle_dir.as_deref().filter(|_| config.fresh_state) {
        BakeDesktopHost::clear_persisted_state(dir);
    }
    host.set_language(config.language.take());
    host.titlebar_overlay = config.show_titlebar && config.titlebar_overlay;
    let page_top = page_origin(config.show_titlebar, host.titlebar_overlay);
    host.set_root_window_origin(0.0, page_top);
    let source = BundleSource {
        bundle_bytes: std::mem::take(&mut config.bundle_bytes),
        source_url: config.source_url.clone(),
        baked_bytes: config.baked_bytes.take(),
        bundle_dir: bundle_dir.clone(),
        screen: config.screen.clone(),
        screen_params: config.screen_params.clone(),
    };

    let host_handle = host.host_handle();
    let title = config.title.clone();
    let w = config.width;
    let h = config.height;
    let show_titlebar = config.show_titlebar;
    let window_kind = config.window_kind;
    let start_visible = config.start_visible;
    let resizable = config.resizable;
    let launch_error = Rc::new(RefCell::new(None));
    let result = launch_error.clone();
    let on_window_ready_slot = Rc::new(RefCell::new(config.on_window_ready.take()));

    let last_calls = host_handle.clone();
    Application::new().run(move |cx: &mut App| {
        // AppKit exits the process at the end of `terminate:` ("Quit", Cmd+Q, sign-out): `run` does
        // not return there. The windows are still open at this point, so hide them for the wait.
        #[cfg(target_os = "macos")]
        {
            let handle = host_handle.clone();
            cx.on_app_quit(move |cx| {
                cx.hide();
                handle.finish_module_calls();
                async {}
            })
            .detach();
        }
        let win_h = h + page_top;
        let bounds = Bounds::centered(None, size(px(w), px(win_h)), cx);
        let load_error = launch_error.clone();
        let title_for_view = title.clone();
        let dir_for_view = bundle_dir.clone();
        let titlebar = if show_titlebar {
            Some(TitlebarOptions {
                title: Some(title.clone().into()),
                appears_transparent: true,
                traffic_light_position: Some(point(px(12.0), px(12.0))),
            })
        } else {
            None
        };
        let kind = match window_kind {
            DesktopWindowKind::Normal => WindowKind::Normal,
            DesktopWindowKind::PopUp => WindowKind::PopUp,
        };
        let decorations = if !show_titlebar {
            Some(WindowDecorations::Client)
        } else if cfg!(any(target_os = "macos", target_os = "windows")) {
            None
        } else {
            Some(WindowDecorations::Client)
        };
        // On macOS, open hidden first so we can set `NSWindowAnimationBehaviorNone` before
        // `makeKeyAndOrderFront:` (avoids AppKit's ~250ms open-zoom spring overshoot).
        let open_visible = start_visible && !cfg!(target_os = "macos");
        let handle_res = cx.open_window(
            WindowOptions {
                window_bounds: Some(WindowBounds::Windowed(bounds)),
                titlebar,
                window_decorations: decorations,
                kind,
                show: open_visible,
                focus: open_visible,
                is_resizable: resizable,
                ..Default::default()
            },
            move |window, cx| {
                #[cfg(target_os = "macos")]
                if start_visible {
                    crate::visibility::show_macos_window_without_animation(window);
                }
                // Mount effects measure immediately. Start JS only once the window supplies
                // its actual scale and text system, before GPUI draws the first frame.
                let dark = host.fixed_dark.unwrap_or_else(|| crate::color_scheme::window_is_dark(window));
                let scale = window.scale_factor();
                host.ensure_text_system(window.text_system().clone());
                host.set_environment(dark, scale, host.is_right_to_left(), "en-US");
                host.set_viewport(w, h, scale);
                match host.load_bundle(&source) {
                    Ok(()) => {
                        host.commit_current();
                        host.report_dev_shown();
                    }
                    Err(error) => *load_error.borrow_mut() = Some(error),
                }
                cx.new(|cx| {
                    BakeGpuiView::new_with_visibility(
                        host,
                        title_for_view,
                        dir_for_view,
                        show_titlebar,
                        start_visible,
                        font_scale_locked,
                        window,
                        cx,
                    )
                })
            },
        );
        if let Err(error) = &handle_res {
            *launch_error.borrow_mut() = Some(error.to_string());
        }
        if launch_error.borrow().is_some() {
            cx.quit();
            return;
        }
        if let Ok(window_handle) = handle_res {
            #[cfg(target_os = "windows")]
            {
                let handle = host_handle.clone();
                let _ = cx.update_window(window_handle.into(), |_, window, _| {
                    super::session_end::attach(crate::visibility::extract_native_window_handle(window), handle);
                });
            }
            if let Some(hook) = on_window_ready_slot.borrow_mut().take() {
                let _ = cx.update_window(window_handle.into(), |_, window, cx| {
                    hook(window, cx, host_handle);
                });
            }
        }
        if start_visible {
            cx.activate(true);
        }
    });
    // Windows: the last window is closed, or the app was asked to quit. No window is left to freeze.
    last_calls.finish_module_calls();
    result.take().map_or(Ok(()), Err)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn build_number_prefers_explicit_value_then_numeric_directory() {
        let dir = Some(Path::new("build/17"));
        assert_eq!(dev_build_number(Some(" 21 "), dir), 21);
        assert_eq!(dev_build_number(Some("invalid"), dir), 17);
        assert_eq!(dev_build_number(None, Some(Path::new("release"))), 0);
    }
}
