//! GPUI desktop window shell (`BakeGpuiView` + `run_desktop_window`) for macOS (Metal) & Windows (DirectX 11).
//!
//! Renders either a sleek integrated custom titlebar (`TITLEBAR_HEIGHT` = 34px) that adapts to the
//! page's top background color, OR a full-bleed frameless tray/popover panel (`show_titlebar = false`,
//! `DesktopWindowKind::PopUp`), mounting `BakeGpuiRootElement` with live OS appearance (Light/Dark)
//! sync and thread-safe async module / host event command draining.

use std::cell::{Cell, RefCell};
use std::fmt;
use std::ops::Range;
use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::time::{Duration, Instant};

use gpui::{
    AnyElement, App, AppContext, Application, Bounds, Context, ElementInputHandler,
    EntityInputHandler, FocusHandle, Focusable, FontWeight, Hsla, InteractiveElement, IntoElement,
    KeyDownEvent, KeyUpEvent, MouseButton, ParentElement, Pixels, Point, Render, SharedString,
    Styled, Subscription, Task, TitlebarOptions, UTF16Selection, Window, WindowAppearance,
    WindowBounds, WindowControlArea, WindowDecorations, WindowKind, WindowOptions, div, point, px,
    rgb, rgba, size,
};

use crate::a11y_macos::MacA11yBridge;
use crate::a11y_windows::WinA11yBridge;
use crate::element::{BakeGpuiModalOverlayElement, BakeGpuiRootElement, SvgImageCache};
use crate::host::{BakeDesktopHost, BundleSource, DesktopHostHandle, DesktopModuleHandler};
use crate::visibility::{WindowVisibilityObserver, extract_native_window_handle};

/// Height of the integrated custom desktop titlebar strip in logical pixels.
pub const TITLEBAR_HEIGHT: f32 = 34.0;

/// The safe-area insets (top, right, bottom, left) of the modal layer. It covers the whole window,
/// title bar included, like an iOS modal under the status bar, so a modal that pads by
/// `env(safe-area-inset-top)` starts below the window controls: the macOS traffic lights, and the
/// Windows caption buttons, which the window paints above the modal layer.
pub fn desktop_modal_insets(show_titlebar: bool) -> [f32; 4] {
    [if show_titlebar { TITLEBAR_HEIGHT } else { 0.0 }, 0.0, 0.0, 0.0]
}

/// Whether the window paints its title bar above the modal layer: on Windows, where the caption
/// buttons are part of the title bar the window draws. macOS draws its traffic lights itself,
/// above any content.
fn titlebar_above_modal(has_modal: bool) -> bool {
    has_modal && !cfg!(target_os = "macos")
}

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
            .field("window_kind", &self.window_kind)
            .field("start_visible", &self.start_visible)
            .field("resizable", &self.resizable)
            .field("has_module_handler", &self.module_handler.is_some())
            .field("has_on_window_ready", &self.on_window_ready.is_some())
            .field("dev_server", &self.dev_server)
            .field("fresh_state", &self.fresh_state)
            .finish()
    }
}

#[inline]
fn argb_to_hsla(argb: u32) -> Hsla {
    let a = (argb >> 24) & 0xFF;
    let r = (argb >> 16) & 0xFF;
    let g = (argb >> 8) & 0xFF;
    let b = argb & 0xFF;
    let rgba_u32 = (r << 24) | (g << 16) | (b << 8) | a;
    rgba(rgba_u32).into()
}

#[inline]
fn is_dark_argb(argb: u32) -> bool {
    let r = ((argb >> 16) & 0xFF) as f32 / 255.0;
    let g = ((argb >> 8) & 0xFF) as f32 / 255.0;
    let b = (argb & 0xFF) as f32 / 255.0;
    (0.299 * r + 0.587 * g + 0.114 * b) < 0.5
}

#[inline]
fn appearance_is_dark(appearance: WindowAppearance) -> bool {
    matches!(appearance, WindowAppearance::Dark | WindowAppearance::VibrantDark)
}

/// Tracks whether host mutations processed in `tick_task` still need an accessibility tree sync
/// because `Render::render` has not run since the mutation (for example while an OS window is
/// occluded or backgrounded and vsync redraws pause).
#[derive(Default)]
struct TickA11ySyncTracker {
    last_render_at: Option<Instant>,
    pending: bool,
}

impl TickA11ySyncTracker {
    fn observe_render(&mut self, render_at: Option<Instant>) {
        if render_at != self.last_render_at {
            self.last_render_at = render_at;
            self.pending = false;
        }
    }

    fn note_host_change(&mut self, changed: bool) {
        if changed {
            self.pending = true;
        }
    }

    fn should_sync_now(&mut self, rendered_recently: bool) -> bool {
        if self.pending && !rendered_recently {
            self.pending = false;
            true
        } else {
            false
        }
    }

    fn is_pending(&self) -> bool {
        self.pending
    }
}

pub struct BakeGpuiView {
    title: SharedString,
    show_titlebar: bool,
    host: Rc<RefCell<BakeDesktopHost>>,
    svg_cache: Rc<RefCell<SvgImageCache>>,
    /// The host document `svg_cache` was built for (`BakeDesktopHost::document_epoch`).
    document_epoch: u64,
    drag_origin: Rc<RefCell<Option<(f32, f32)>>>,
    modal_drag_origin: Rc<RefCell<Option<(f32, f32)>>>,
    _visibility_observer: Option<WindowVisibilityObserver>,
    a11y_bridge: Option<MacA11yBridge>,
    win_a11y_bridge: Option<WinA11yBridge>,
    last_render_at: Rc<Cell<Option<Instant>>>,
    focus_handle: FocusHandle,
    _appearance_sub: Subscription,
    _tick_task: Task<()>,
}

impl Drop for BakeGpuiView {
    fn drop(&mut self) {
        self.host.borrow().clear_native_window();
    }
}

impl BakeGpuiView {
    pub fn new(
        host: BakeDesktopHost,
        title: String,
        bundle_dir: Option<PathBuf>,
        show_titlebar: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        Self::new_with_visibility(host, title, bundle_dir, show_titlebar, true, false, window, cx)
    }

    pub fn new_with_visibility(
        mut host: BakeDesktopHost,
        title: String,
        bundle_dir: Option<PathBuf>,
        show_titlebar: bool,
        start_visible: bool,
        font_scale_locked: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let raw_win = extract_native_window_handle(window);
        if raw_win != 0 {
            host.set_native_window(raw_win);
        }
        let visibility_observer =
            WindowVisibilityObserver::attach(window, host.host_handle(), start_visible);
        host.set_modal_insets(desktop_modal_insets(show_titlebar));
        let titlebar_offset = if show_titlebar { TITLEBAR_HEIGHT } else { 0.0 };
        let host_handle = host.host_handle();
        let win_a11y_bridge = WinA11yBridge::attach(window, host_handle.clone(), titlebar_offset);
        let shared_media = host.shared_media_cache();
        let document_epoch = host.document_epoch();
        let wake = host.wake_signal();
        let host = Rc::new(RefCell::new(host));
        let a11y_bridge = MacA11yBridge::attach(
            window,
            host_handle,
            Rc::downgrade(&host),
            titlebar_offset,
            show_titlebar,
        );
        let svg_cache = Rc::new(RefCell::new(SvgImageCache::with_shared(
            bundle_dir,
            shared_media,
        )));
        let focus_handle = cx.focus_handle();
        window.focus(&focus_handle);

        // Live sync OS Dark / Light appearance changes into CSS `@media (prefers-color-scheme: dark)`.
        let appearance_sub = cx.observe_window_appearance(window, move |view, window, cx| {
            let dark = appearance_is_dark(window.appearance());
            let scale = window.scale_factor();
            {
                let mut h = view.host.borrow_mut();
                h.set_environment(dark, scale, false, "en-US");
                if !font_scale_locked {
                    h.set_font_scale(crate::font_scale::read_system_font_scale());
                }
                h.commit_current();
            }
            cx.notify();
        });

        let last_render_at: Rc<Cell<Option<Instant>>> = Rc::new(Cell::new(None));
        let last_render_for_tick = last_render_at.clone();

        // Background command / timer / rAF / MotionEngine wake-up loop so async promises, host
        // events (e.g. tray clicks), live ticks, and CSS animations update promptly without input.
        // While vsync-driven `render()` is actively advancing animations via
        // `window.request_animation_frame()`, avoid double-ticking motion out-of-phase here.
        let tick_task = cx.spawn(async move |this, cx| {
            let mut was_animating = false;
            let mut a11y_sync_tracker = TickA11ySyncTracker::default();
            let mut last_font_scale_poll = Instant::now();
            loop {
                let delay = match this.update(cx, |view, cx| {
                    let (should_notify, a11y_sync, delay) = {
                        let mut h = view.host.borrow_mut();
                        let mut font_scale_changed = false;
                        if cfg!(target_os = "windows")
                            && !font_scale_locked
                            && last_font_scale_poll.elapsed() >= Duration::from_secs(1)
                        {
                            last_font_scale_poll = Instant::now();
                            font_scale_changed =
                                h.set_font_scale(crate::font_scale::read_system_font_scale());
                        }
                        let (cmds, should_quit) = h.drain_host_commands();
                        if should_quit {
                            cx.quit();
                            return Duration::from_millis(16);
                        }
                        h.present_image_picker(cx);
                        Self::sync_document(&h, &view.svg_cache, &mut view.document_epoch);
                        let fired = h.flush_due_timers() + h.flush_rafs();
                        if fired > 0 {
                            h.commit_current();
                        }
                        let last_render = last_render_for_tick.get();
                        a11y_sync_tracker.observe_render(last_render);
                        let rendered_recently =
                            last_render.is_some_and(|t| t.elapsed() < Duration::from_millis(40));
                        let (ticked_motion, motion_remaining) = if rendered_recently {
                            let active = h.has_active_motion();
                            let newly_started = active && !was_animating;
                            (newly_started, if active { 1 } else { 0 })
                        } else {
                            let motion_before = h.has_active_motion();
                            let remaining = h.tick_motion();
                            (motion_before || remaining > 0, remaining)
                        };
                        let visual_dirty = h.take_visual_dirty();
                        was_animating = motion_remaining > 0;
                        let host_changed = cmds > 0 || fired > 0 || ticked_motion || font_scale_changed;
                        a11y_sync_tracker.note_host_change(host_changed);
                        let a11y_sync = if (view.a11y_bridge.is_some()
                            || view.win_a11y_bridge.is_some())
                            && a11y_sync_tracker.should_sync_now(rendered_recently)
                        {
                            let page_top = if view.show_titlebar {
                                TITLEBAR_HEIGHT
                            } else {
                                0.0
                            };
                            let win_w = h.doc.viewport_w;
                            let win_h = h.doc.viewport_h + page_top;
                            let was_separate = h.separate_modal_layer();
                            let modal_open = h.sync_modal_layer(win_w, win_h, view.show_titlebar);
                            if modal_open || was_separate != h.separate_modal_layer() {
                                h.commit_current();
                            }
                            Some((
                                h.a11y_tree_in_window(page_top),
                                h.a11y_announcements().to_vec(),
                            ))
                        } else {
                            None
                        };
                        let mut delay = if h.has_pending_rafs() || h.has_pending_host_commands() {
                            Duration::from_millis(8)
                        } else if motion_remaining > 0 {
                            if rendered_recently {
                                Duration::from_millis(32)
                            } else {
                                Duration::from_millis(16)
                            }
                        } else if h.has_custom_module_handler()
                            || h.has_active_network_or_image_work()
                        {
                            Duration::from_millis(16)
                        } else if let Some(next_ms) = h.ms_until_next_timer() {
                            Duration::from_millis(next_ms.clamp(16.0, 250.0) as u64)
                        } else {
                            Duration::from_millis(50)
                        };
                        if a11y_sync_tracker.is_pending() {
                            delay = delay.min(Duration::from_millis(40));
                        }
                        (host_changed || visual_dirty, a11y_sync, delay)
                    };
                    if let Some((tree, announcements)) = a11y_sync {
                        if let Some(bridge) = view.a11y_bridge.as_mut() {
                            bridge.sync(tree.clone(), &announcements);
                        }
                        if let Some(bridge) = view.win_a11y_bridge.as_mut() {
                            bridge.sync(tree, &announcements);
                        }
                    }
                    if should_notify {
                        cx.notify();
                    }
                    delay
                }) {
                    Ok(d) => d,
                    Err(_) => break,
                };
                // A dev server frame wakes the loop at once; everything else at its next tick.
                wake.notified_or(cx.background_executor().timer(delay)).await;
            }
        });

        Self {
            title: SharedString::from(title),
            show_titlebar,
            host,
            svg_cache,
            document_epoch,
            drag_origin: Rc::new(RefCell::new(None)),
            modal_drag_origin: Rc::new(RefCell::new(None)),
            _visibility_observer: visibility_observer,
            a11y_bridge,
            win_a11y_bridge,
            last_render_at,
            focus_handle,
            _appearance_sub: appearance_sub,
            _tick_task: tick_task,
        }
    }

    /// After the host drained its commands: a dev reload replaced its document, and the
    /// images cached for the old one (resolved against the old bundle directory) go with it.
    fn sync_document(host: &BakeDesktopHost, svg_cache: &RefCell<SvgImageCache>, seen: &mut u64) {
        if *seen != host.document_epoch() {
            *seen = host.document_epoch();
            *svg_cache.borrow_mut() =
                SvgImageCache::with_shared(host.bundle_dir.clone(), host.shared_media_cache());
        }
    }

    fn render_macos_titlebar(&self, bar_bg: Hsla, title_fg: Hsla, divider: Hsla, show_title: bool) -> AnyElement {
        div()
            .w_full()
            .h(px(TITLEBAR_HEIGHT))
            .flex_shrink_0()
            .flex()
            .flex_row()
            .items_center()
            .bg(bar_bg)
            .border_b_1()
            .border_color(divider)
            .window_control_area(WindowControlArea::Drag)
            .on_mouse_down(MouseButton::Left, |ev, window, _cx| {
                if ev.click_count == 2 {
                    window.titlebar_double_click();
                }
            })
            // Reserve 76px on the left for native macOS traffic lights
            .child(div().w(px(76.0)).h_full().flex_shrink_0())
            .child(
                div()
                    .flex_1()
                    .h_full()
                    .flex()
                    .items_center()
                    .justify_center()
                    .text_size(px(13.0))
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(title_fg)
                    .child(if show_title { self.title.clone() } else { SharedString::from("") }),
            )
            // Symmetric right spacer keeps title visually centered
            .child(div().w(px(76.0)).h_full().flex_shrink_0())
            .into_any_element()
    }

    fn render_windows_titlebar(
        &self,
        bar_bg: Hsla,
        title_fg: Hsla,
        divider: Hsla,
        dark: bool,
        show_title: bool,
        window: &Window,
    ) -> AnyElement {
        let btn_hover = if dark {
            rgba(0xFFFFFF18)
        } else {
            rgba(0x00000010)
        };
        let max_glyph = if window.is_maximized() { "❐" } else { "□" };

        let mut min_btn = div()
            .w(px(46.0))
            .h_full()
            .flex()
            .items_center()
            .justify_center()
            .text_size(px(12.0))
            .text_color(title_fg)
            .hover(move |s| s.bg(btn_hover))
            .window_control_area(WindowControlArea::Min)
            .child("─");
        if !cfg!(target_os = "windows") {
            min_btn = min_btn.on_mouse_down(MouseButton::Left, |_, window, _| {
                window.minimize_window();
            });
        }

        let mut max_btn = div()
            .w(px(46.0))
            .h_full()
            .flex()
            .items_center()
            .justify_center()
            .text_size(px(12.0))
            .text_color(title_fg)
            .hover(move |s| s.bg(btn_hover))
            .window_control_area(WindowControlArea::Max)
            .child(max_glyph);
        if !cfg!(target_os = "windows") {
            max_btn = max_btn.on_mouse_down(MouseButton::Left, |_, window, _| {
                window.zoom_window();
            });
        }

        let mut close_btn = div()
            .w(px(46.0))
            .h_full()
            .flex()
            .items_center()
            .justify_center()
            .text_size(px(12.0))
            .text_color(title_fg)
            .hover(|s| s.bg(rgb(0xE81123)).text_color(rgb(0xFFFFFF)))
            .window_control_area(WindowControlArea::Close)
            .child("✕");
        if !cfg!(target_os = "windows") {
            close_btn = close_btn.on_mouse_down(MouseButton::Left, |_, window, _| {
                window.remove_window();
            });
        }

        div()
            .w_full()
            .h(px(TITLEBAR_HEIGHT))
            .flex_shrink_0()
            .flex()
            .flex_row()
            .items_center()
            .bg(bar_bg)
            .border_b_1()
            .border_color(divider)
            .child(
                div()
                    .flex_1()
                    .h_full()
                    .pl(px(14.0))
                    .flex()
                    .items_center()
                    .text_size(px(13.0))
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(title_fg)
                    .window_control_area(WindowControlArea::Drag)
                    .child(if show_title { self.title.clone() } else { SharedString::from("") }),
            )
            .child(
                div()
                    .flex()
                    .flex_row()
                    .h_full()
                    .items_center()
                    .flex_shrink_0()
                    .child(min_btn)
                    .child(max_btn)
                    .child(close_btn),
            )
            .into_any_element()
    }
}

impl Focusable for BakeGpuiView {
    fn focus_handle(&self, _cx: &App) -> FocusHandle {
        self.focus_handle.clone()
    }
}

impl EntityInputHandler for BakeGpuiView {
    fn text_for_range(
        &mut self,
        range: Range<usize>,
        adjusted_range: &mut Option<Range<usize>>,
        _window: &mut Window,
        _cx: &mut Context<Self>,
    ) -> Option<String> {
        let h = self.host.borrow();
        let (text, adj) = h.ime_text_for_range(range)?;
        *adjusted_range = Some(adj);
        Some(text)
    }

    fn selected_text_range(
        &mut self,
        _ignore_disabled_input: bool,
        _window: &mut Window,
        _cx: &mut Context<Self>,
    ) -> Option<UTF16Selection> {
        let h = self.host.borrow();
        let (range, reversed) = h.ime_selected_text_range()?;
        Some(UTF16Selection { range, reversed })
    }

    fn marked_text_range(
        &self,
        _window: &mut Window,
        _cx: &mut Context<Self>,
    ) -> Option<Range<usize>> {
        self.host.borrow().ime_marked_text_range()
    }

    fn unmark_text(&mut self, _window: &mut Window, cx: &mut Context<Self>) {
        if self.host.borrow_mut().ime_unmark_text() {
            cx.notify();
        }
    }

    fn replace_text_in_range(
        &mut self,
        range: Option<Range<usize>>,
        text: &str,
        _window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if self.host.borrow_mut().ime_replace_text_in_range(range, text) {
            cx.notify();
        }
    }

    fn replace_and_mark_text_in_range(
        &mut self,
        range: Option<Range<usize>>,
        new_text: &str,
        new_selected_range: Option<Range<usize>>,
        _window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if self
            .host
            .borrow_mut()
            .ime_replace_and_mark_text_in_range(range, new_text, new_selected_range)
        {
            cx.notify();
        }
    }

    fn bounds_for_range(
        &mut self,
        range_utf16: Range<usize>,
        element_bounds: Bounds<Pixels>,
        _window: &mut Window,
        _cx: &mut Context<Self>,
    ) -> Option<Bounds<Pixels>> {
        let h = self.host.borrow();
        let f = h.ime_bounds_for_utf16_range(range_utf16)?;
        Some(Bounds {
            origin: point(
                element_bounds.origin.x + px(f.x),
                element_bounds.origin.y + px(f.y),
            ),
            size: size(px(f.w), px(f.h)),
        })
    }

    fn character_index_for_point(
        &mut self,
        pt: Point<Pixels>,
        _window: &mut Window,
        _cx: &mut Context<Self>,
    ) -> Option<usize> {
        let mut h = self.host.borrow_mut();
        let x: f32 = pt.x.into();
        let y: f32 = pt.y.into();
        if !h.place_caret_at_point(x, y, false, 1) {
            return None;
        }
        let (range, _) = h.ime_selected_text_range()?;
        Some(range.start)
    }
}

impl Render for BakeGpuiView {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let win_sz = window.viewport_size();
        let win_w: f32 = win_sz.width.into();
        let win_h: f32 = win_sz.height.into();
        self.last_render_at.set(Some(Instant::now()));

        let (page_bg_argb, show_titlebar_text, should_quit, needs_next_frame, focus_text_input, has_modal, a11y_sync) = {
            let mut h = self.host.borrow_mut();
            let (_cmds, quit) = h.drain_host_commands();
            Self::sync_document(&h, &self.svg_cache, &mut self.document_epoch);
            let _fired = h.flush_due_timers() + h.flush_rafs();
            // Tick CSS transitions/animations AFTER draining commands/timers/rAFs so any newly
            // mounted animated node immediately samples its 0% keyframe before its first paint.
            let motion_active = h.tick_motion();
            let _ = h.take_visual_dirty();
            let modal_open = h.sync_modal_layer(win_w, win_h, self.show_titlebar);
            let needs_next = motion_active > 0
                || h.has_pending_rafs()
                || h.has_pending_host_commands();
            let a11y_payload = if self.a11y_bridge.is_some() || self.win_a11y_bridge.is_some() {
                let page_top = if self.show_titlebar {
                    TITLEBAR_HEIGHT
                } else {
                    0.0
                };
                Some((
                    h.a11y_tree_in_window(page_top),
                    h.a11y_announcements().to_vec(),
                ))
            } else {
                None
            };
            (
                h.detect_page_background_argb(),
                !h.has_visible_native_header(),
                quit,
                needs_next,
                h.focused_is_text_input(),
                modal_open,
                a11y_payload,
            )
        };
        if let Some((tree, announcements)) = a11y_sync {
            if let Some(bridge) = self.a11y_bridge.as_mut() {
                bridge.sync(tree.clone(), &announcements);
            }
            if let Some(bridge) = self.win_a11y_bridge.as_mut() {
                bridge.sync(tree, &announcements);
            }
        }
        if should_quit {
            cx.quit();
        } else {
            // Keep GPUI's window focus handle attached whenever JS programmatically focuses a
            // control or nothing in the window is focused yet, so keyboard navigation (Tab, Esc,
            // Backspace, arrows, shortcuts) always dispatches into `BakeGpuiView`.
            if !self.focus_handle.is_focused(window)
                && (focus_text_input || window.focused(cx).is_none())
            {
                window.focus(&self.focus_handle);
            }
            if needs_next_frame {
                // Schedule the next draw directly on the display vsync (CVDisplayLink / DWM) rather
                // than calling `window.refresh()`, which is a no-op during drawing.
                window.request_animation_frame();
            }
        }

        let on_key_down = cx.listener(|this, ev: &KeyDownEvent, window, cx| {
            let key = ev.keystroke.key.as_str();
            let mods = ev.keystroke.modifiers;
            let printable = if !mods.control && !mods.platform {
                ev.keystroke
                    .key_char
                    .as_deref()
                    .filter(|s| !s.is_empty() && !s.chars().all(|c| c.is_control()))
            } else {
                None
            };
            let outcome = {
                let mut h = this.host.borrow_mut();
                let has_ime = h.focused_is_text_input();
                h.handle_key_down_outcome(
                    key,
                    mods.shift,
                    mods.control,
                    mods.alt,
                    mods.platform,
                    printable,
                    !has_ime,
                )
            };
            if outcome.stop_propagation {
                cx.stop_propagation();
            }
            if outcome.dirty {
                window.refresh();
                cx.notify();
            }
        });

        let on_key_up = cx.listener(|this, ev: &KeyUpEvent, window, cx| {
            let key = ev.keystroke.key.as_str();
            let key_char = ev.keystroke.key_char.as_deref();
            if this.host.borrow_mut().handle_key_up(key, key_char) {
                window.refresh();
                cx.notify();
            }
        });

        let bar_bg = argb_to_hsla(page_bg_argb);
        let view_entity = cx.entity().clone();
        let fh_for_ime = self.focus_handle.clone();
        let ime_register = Rc::new(move |bounds: Bounds<Pixels>, window: &mut Window, cx: &mut App| {
            window.handle_input(
                &fh_for_ime,
                ElementInputHandler::new(bounds, view_entity.clone()),
                cx,
            );
        });

        if !self.show_titlebar {
            return div()
                .size_full()
                .track_focus(&self.focus_handle)
                .on_key_down(on_key_down)
                .on_key_up(on_key_up)
                .overflow_hidden()
                .bg(bar_bg)
                .child(BakeGpuiRootElement {
                    host: self.host.clone(),
                    svg_cache: self.svg_cache.clone(),
                    drag_origin: self.drag_origin.clone(),
                    focus_handle: Some(self.focus_handle.clone()),
                    ime_register: Some(ime_register),
                });
        }

        let dark = is_dark_argb(page_bg_argb);
        let title_fg = if dark {
            argb_to_hsla(0xFFE4E4E7)
        } else {
            argb_to_hsla(0xFF27272A)
        };
        let divider = if dark {
            argb_to_hsla(0xFF27272A)
        } else {
            argb_to_hsla(0xFFE4E4E7)
        };

        let titlebar = if cfg!(target_os = "macos") {
            self.render_macos_titlebar(bar_bg, title_fg, divider, show_titlebar_text)
        } else {
            self.render_windows_titlebar(bar_bg, title_fg, divider, dark, show_titlebar_text, window)
        };

        // Above a modal the title bar moves to the end of the children, so it paints (and takes
        // clicks) over the modal layer; a spacer keeps the page where it was.
        let (titlebar, titlebar_over_modal) = if titlebar_above_modal(has_modal) {
            (div().w_full().h(px(TITLEBAR_HEIGHT)).flex_shrink_0().into_any_element(), Some(titlebar))
        } else {
            (titlebar, None)
        };
        let mut root_div = div()
            .relative()
            .size_full()
            .track_focus(&self.focus_handle)
            .on_key_down(on_key_down)
            .on_key_up(on_key_up)
            .flex()
            .flex_col()
            .bg(bar_bg)
            .child(titlebar)
            .child(
                div()
                    .flex_1()
                    .w_full()
                    .min_h(px(0.0))
                    .overflow_hidden()
                    .child(BakeGpuiRootElement {
                        host: self.host.clone(),
                        svg_cache: self.svg_cache.clone(),
                        drag_origin: self.drag_origin.clone(),
                        focus_handle: Some(self.focus_handle.clone()),
                        ime_register: Some(ime_register.clone()),
                    }),
            );

        if has_modal {
            root_div = root_div.child(
                div().absolute().inset_0().child(BakeGpuiModalOverlayElement {
                    host: self.host.clone(),
                    svg_cache: self.svg_cache.clone(),
                    drag_origin: self.modal_drag_origin.clone(),
                    focus_handle: Some(self.focus_handle.clone()),
                    ime_register: Some(ime_register),
                }),
            );
        }
        if let Some(titlebar) = titlebar_over_modal {
            root_div = root_div.child(div().absolute().top_0().left_0().w_full().child(titlebar));
        }

        root_div
    }
}

/// The number of the build a host is started with, for the dev server's `hello`:
/// `$BAKE_DEV_BUILD`, else the bundle directory's name when it is a number (`bake dev` writes
/// build `n` to `.bake/dev/n`), else 0.
fn dev_build_number(bundle_dir: Option<&Path>) -> u32 {
    std::env::var("BAKE_DEV_BUILD")
        .ok()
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
        host.connect_dev_server(addr, dev_build_number(bundle_dir.as_deref()));
    }
    if let Some(dir) = bundle_dir.as_deref().filter(|_| config.fresh_state) {
        BakeDesktopHost::clear_persisted_state(dir);
    }
    host.load_bundle(&BundleSource {
        bundle_bytes: std::mem::take(&mut config.bundle_bytes),
        source_url: config.source_url.clone(),
        baked_bytes: config.baked_bytes.take(),
        bundle_dir: bundle_dir.clone(),
        screen: config.screen.clone(),
        screen_params: config.screen_params.clone(),
    })?;

    let host_handle = host.host_handle();
    let title = config.title.clone();
    let w = config.width;
    let h = config.height;
    let show_titlebar = config.show_titlebar;
    let window_kind = config.window_kind;
    let start_visible = config.start_visible;
    let resizable = config.resizable;
    let host_slot = Rc::new(RefCell::new(Some(host)));
    let on_window_ready_slot = Rc::new(RefCell::new(config.on_window_ready.take()));

    Application::new().run(move |cx: &mut App| {
        let win_h = if show_titlebar { h + TITLEBAR_HEIGHT } else { h };
        let bounds = Bounds::centered(None, size(px(w), px(win_h)), cx);
        let host_opt = host_slot.borrow_mut().take();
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
                let mut host = host_opt.expect("host moved once into window");
                let dark = appearance_is_dark(window.appearance());
                let scale = window.scale_factor();
                host.ensure_text_system(window.text_system().clone());
                host.set_environment(dark, scale, false, "en-US");
                host.set_viewport(w, h, scale);
                host.commit_current();
                host.report_dev_shown();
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
        if let Ok(window_handle) = handle_res {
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
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::TickA11ySyncTracker;
    use std::time::{Duration, Instant};

    #[test]
    fn tick_a11y_tracker_defers_while_rendering_and_syncs_when_paused() {
        let mut tracker = TickA11ySyncTracker::default();
        let t0 = Instant::now();
        tracker.observe_render(Some(t0));
        tracker.note_host_change(true);
        assert!(tracker.is_pending());
        // While render() is actively running, let render() do the single a11y sync.
        assert!(!tracker.should_sync_now(true));
        assert!(tracker.is_pending());

        // If render() actually runs, the pending flag clears without extra work.
        let t1 = t0 + Duration::from_millis(16);
        tracker.observe_render(Some(t1));
        assert!(!tracker.is_pending());
        assert!(!tracker.should_sync_now(false));

        // If render() stops running (e.g. window occluded), a host change syncs once render goes stale.
        tracker.note_host_change(true);
        assert!(!tracker.should_sync_now(true));
        tracker.observe_render(Some(t1));
        assert!(tracker.should_sync_now(false));
        assert!(!tracker.is_pending());
        assert!(!tracker.should_sync_now(false));
    }
}
