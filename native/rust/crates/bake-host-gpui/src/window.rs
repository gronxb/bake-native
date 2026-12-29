//! GPUI desktop window shell (`BakeGpuiView` + `run_desktop_window`) for macOS (Metal) & Windows (DirectX 11).
//!
//! Renders either a sleek integrated custom titlebar (`TITLEBAR_HEIGHT` = 34px) that adapts to the
//! page's top background color, OR a full-bleed frameless tray/popover panel (`show_titlebar = false`,
//! `DesktopWindowKind::PopUp`), mounting `BakeGpuiRootElement` with live OS appearance (Light/Dark)
//! sync and thread-safe async module / host event command draining.

use std::cell::{Cell, RefCell};
use std::ops::Range;
use std::path::PathBuf;
use std::rc::Rc;
use std::sync::Arc;
use std::sync::atomic::AtomicU64;
use std::time::{Duration, Instant};

use gpui::{
    App, Bounds, Context, ElementInputHandler, EntityInputHandler, FocusHandle,
    Focusable, InteractiveElement, IntoElement, KeyDownEvent, KeyUpEvent, ParentElement, Pixels,
    Point, Render, SharedString, Styled, Subscription, Task, UTF16Selection, Window,
    div, point, px, size,
};

use crate::a11y_macos::MacA11yBridge;
use crate::a11y_windows::WinA11yBridge;
use crate::element::{BakeGpuiModalOverlayElement, BakeGpuiRootElement, SvgImageCache};
use crate::host::BakeDesktopHost;
use crate::select_menu::SelectMenuPresenter;
use crate::visibility::{WindowVisibilityObserver, extract_native_window_handle};

mod launch;
mod session_end;
mod titlebar;
pub use launch::{DesktopAppConfig, DesktopWindowKind, run_desktop_window};
pub use titlebar::{TITLEBAR_HEIGHT, desktop_modal_insets};
use titlebar::{render_titlebar, titlebar_above_modal};

#[derive(Debug, PartialEq, Eq)]
enum Redraw {
    Idle,
    Notify,
    NotifyAndDisplayLayer,
}

fn redraw(changed: bool, mac_bridge: bool, visible: bool) -> Redraw {
    if !changed {
        Redraw::Idle
    } else if mac_bridge && !visible {
        // GPUI stops its display link while occluded. Forcing displayLayer while
        // visible would stop and restart that link in the middle of an animation.
        Redraw::NotifyAndDisplayLayer
    } else {
        Redraw::Notify
    }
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

    fn should_sync_now(&mut self, wait_for_frame: bool) -> bool {
        if self.pending && !wait_for_frame {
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
    select_menu: Rc<SelectMenuPresenter>,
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
        host.set_root_window_origin(0.0, titlebar_offset);
        let host_handle = host.host_handle();
        let open_select_key = Arc::new(AtomicU64::new(0));
        let win_a11y_bridge = WinA11yBridge::attach(
            window,
            host_handle.clone(),
            titlebar_offset,
            open_select_key.clone(),
        );
        let select_menu = Rc::new(SelectMenuPresenter::attach(
            window,
            host_handle.clone(),
            titlebar_offset,
            open_select_key,
        ));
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
            let scale = window.scale_factor();
            {
                let mut h = view.host.borrow_mut();
                let dark = h.fixed_dark.unwrap_or_else(|| crate::color_scheme::window_is_dark(window));
                let rtl = h.is_right_to_left();
                h.set_environment(dark, scale, rtl, "en-US");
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
                    let (redraw, a11y_sync, dismiss_select, pending_select, delay) = {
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
                        let last_render = last_render_for_tick.get();
                        a11y_sync_tracker.observe_render(last_render);
                        let rendered_recently =
                            last_render.is_some_and(|t| t.elapsed() < Duration::from_millis(40));
                        let (fired, frame_waits) = h.tick_timers_and_frame(rendered_recently);
                        if fired > 0 {
                            h.commit_current();
                        }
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
                        let dismiss_select =
                            h.should_dismiss_open_select(view.select_menu.open_identity());
                        was_animating = motion_remaining > 0;
                        let host_changed = cmds > 0
                            || fired > 0
                            || frame_waits
                            || ticked_motion
                            || font_scale_changed
                            || dismiss_select;
                        a11y_sync_tracker.note_host_change(host_changed || visual_dirty);
                        // An idle visible window may not have drawn for seconds.
                        // Only occlusion permits publishing ahead of a Mac frame.
                        let wait_for_frame = view.a11y_bridge.is_some() && h.window_visible();
                        let a11y_sync = if (view.a11y_bridge.is_some()
                            || view.win_a11y_bridge.is_some())
                            && a11y_sync_tracker.should_sync_now(rendered_recently || wait_for_frame)
                        {
                            let page_top = if view.show_titlebar {
                                TITLEBAR_HEIGHT
                            } else {
                                0.0
                            };
                            let win_w = h.doc.viewport_w;
                            let win_h = h.doc.viewport_h + page_top;
                            let _ = h.sync_modal_layer(win_w, win_h, view.show_titlebar);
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
                        let pending_select = h.take_pending_select_menu();
                        (
                            redraw(host_changed || visual_dirty, view.a11y_bridge.is_some(), h.window_visible()),
                            a11y_sync,
                            dismiss_select,
                            pending_select,
                            delay,
                        )
                    };
                    if dismiss_select {
                        view.select_menu.dismiss();
                    }
                    if let Some(req) = pending_select {
                        view.select_menu.present(req);
                    }
                    if let Some((tree, announcements)) = a11y_sync {
                        if let Some(bridge) = view.a11y_bridge.as_mut() {
                            bridge.sync(tree, &announcements);
                        } else if let Some(bridge) = view.win_a11y_bridge.as_mut() {
                            bridge.sync(tree, &announcements);
                        }
                    }
                    if redraw != Redraw::Idle {
                        cx.notify();
                        #[cfg(target_os = "macos")]
                        if redraw == Redraw::NotifyAndDisplayLayer
                            && let Some(bridge) = &view.a11y_bridge
                        {
                            bridge.request_display();
                        }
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
            select_menu,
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
            svg_cache
                .borrow_mut()
                .start_document(host.bundle_dir.clone(), host.shared_media_cache());
        }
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

        let (page_bg_argb, show_titlebar_text, should_quit, needs_next_frame, focus_text_input, has_modal, a11y_sync, dismiss_select, pending_select) = {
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
            let dismiss_select = h.should_dismiss_open_select(self.select_menu.open_identity());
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
                !h.doc.has_visible_banner(),
                quit,
                needs_next,
                h.focused_is_text_input(),
                modal_open,
                a11y_payload,
                dismiss_select,
                h.take_pending_select_menu(),
            )
        };
        if dismiss_select {
            self.select_menu.dismiss();
        }
        if let Some(req) = pending_select {
            self.select_menu.present(req);
        }
        if let Some((tree, announcements)) = a11y_sync {
            if let Some(bridge) = self.win_a11y_bridge.as_mut() {
                bridge.sync(tree, &announcements);
            } else {
                #[cfg(target_os = "macos")]
                if let Some(bridge) = &mut self.a11y_bridge {
                    // GPUI drains deferred effects after drawing and submitting
                    // the frame, even when there is no following display tick.
                    bridge.stage(tree, announcements);
                    cx.defer_in(window, |view, _, _| {
                        if let Some(bridge) = &mut view.a11y_bridge {
                            bridge.publish_frame();
                        }
                    });
                }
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
            let (outcome, pending_select) = {
                let mut h = this.host.borrow_mut();
                let has_ime = h.focused_is_text_input();
                let outcome = h.handle_key_down_outcome(
                    key,
                    mods.shift,
                    mods.control,
                    mods.alt,
                    mods.platform,
                    printable,
                    !has_ime,
                );
                (outcome, h.take_pending_select_menu())
            };
            if outcome.stop_propagation {
                cx.stop_propagation();
            }
            if outcome.dirty {
                window.refresh();
                cx.notify();
            }
            if let Some(req) = pending_select {
                this.select_menu.present(req);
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

        let bar_bg = crate::element::argb_to_hsla(page_bg_argb, 1.0);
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
                    select_menu: Some(self.select_menu.clone()),
                });
        }

        let title = if show_titlebar_text { self.title.clone() } else { SharedString::from("") };
        let titlebar = render_titlebar(title, page_bg_argb, bar_bg, window);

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
                        select_menu: Some(self.select_menu.clone()),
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
                    select_menu: Some(self.select_menu.clone()),
                }),
            );
        }
        if let Some(titlebar) = titlebar_over_modal {
            root_div = root_div.child(div().absolute().top_0().left_0().w_full().child(titlebar));
        }

        root_div
    }
}

#[cfg(test)]
mod tests {
    use super::{Redraw, TickA11ySyncTracker, redraw};
    use std::time::{Duration, Instant};

    #[test]
    fn only_an_occluded_mac_window_needs_a_forced_layer_display() {
        for visible in [true, false] {
            assert_eq!(redraw(false, true, visible), Redraw::Idle);
            assert_eq!(redraw(true, false, visible), Redraw::Notify);
        }
        assert_eq!(redraw(true, true, true), Redraw::Notify);
        assert_eq!(redraw(true, true, false), Redraw::NotifyAndDisplayLayer);
    }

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
