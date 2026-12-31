//! Titlebar placement, colors and platform window controls.
use gpui::{
    AnyElement, FontWeight, Hsla, InteractiveElement, IntoElement, MouseButton, ParentElement,
    SharedString, Styled, Window, WindowControlArea, div, px, rgb, rgba,
};

/// Height of the integrated custom desktop titlebar strip in logical pixels.
pub const TITLEBAR_HEIGHT: f32 = 34.0;
const BUTTON_WIDTH: f32 = 46.0;
pub(super) const CONTROLS_WIDTH: f32 = 3.0 * BUTTON_WIDTH;

/// Only the system title bar consumes a row outside the app viewport.
pub(super) fn page_origin(visible: bool, overlay: bool) -> f32 {
    if visible && !overlay { TITLEBAR_HEIGHT } else { 0.0 }
}

/// The safe-area insets (top, right, bottom, left) of the modal layer. It covers the whole window,
/// title bar included, like an iOS modal under the status bar, so a modal that pads by
/// `env(safe-area-inset-top)` starts below the window controls: the macOS traffic lights, and the
/// Windows caption buttons, which the window paints above the modal layer.
pub fn desktop_modal_insets(show_titlebar: bool) -> [f32; 4] {
    [
        if show_titlebar { TITLEBAR_HEIGHT } else { 0.0 },
        0.0,
        0.0,
        0.0,
    ]
}

/// Whether the window paints its title bar above the modal layer: on Windows, where the caption
/// buttons are part of the title bar the window draws. macOS draws its traffic lights itself,
/// above any content.
pub(super) fn titlebar_above_modal(has_modal: bool) -> bool {
    has_modal && !cfg!(target_os = "macos")
}

#[inline]
fn is_dark_argb(argb: u32) -> bool {
    let r = ((argb >> 16) & 0xFF) as f32 / 255.0;
    let g = ((argb >> 8) & 0xFF) as f32 / 255.0;
    let b = (argb & 0xFF) as f32 / 255.0;
    (0.299 * r + 0.587 * g + 0.114 * b) < 0.5
}

pub(super) fn render_titlebar(
    title: SharedString,
    page_bg: u32,
    bar_bg: Hsla,
    window: &Window,
    overlay: bool,
) -> AnyElement {
    let dark = is_dark_argb(page_bg);
    let light: Hsla = rgb(0xE4E4E7).into();
    let shade: Hsla = rgb(0x27272A).into();
    let (title_fg, divider) = if dark { (light, shade) } else { (shade, light) };
    let bar = div()
        .w_full()
        .h(px(TITLEBAR_HEIGHT))
        .flex_shrink_0()
        .flex()
        .flex_row()
        .items_center()
        .bg(bar_bg)
        .border_b_1()
        .border_color(divider);
    if cfg!(target_os = "macos") {
        return bar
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
                    .child(title),
            )
            // Symmetric right spacer keeps title visually centered
            .child(div().w(px(76.0)).h_full().flex_shrink_0())
            .into_any_element();
    }
    let btn_hover = if dark {
        rgba(0xFFFFFF18)
    } else {
        rgba(0x00000010)
    };
    let max_glyph = if window.is_maximized() { "❐" } else { "□" };

    let button = || {
        div()
            .w(px(BUTTON_WIDTH))
            .h_full()
            .flex()
            .items_center()
            .justify_center()
            .text_size(px(12.0))
            .text_color(title_fg)
    };
    let mut min_btn = button()
        .hover(move |s| s.bg(btn_hover))
        .window_control_area(WindowControlArea::Min)
        .child("─");
    if !cfg!(target_os = "windows") {
        min_btn = min_btn.on_mouse_down(MouseButton::Left, |_, window, _| {
            window.minimize_window();
        });
    }

    let mut max_btn = button()
        .hover(move |s| s.bg(btn_hover))
        .window_control_area(WindowControlArea::Max)
        .child(max_glyph);
    if !cfg!(target_os = "windows") {
        max_btn = max_btn.on_mouse_down(MouseButton::Left, |_, window, _| {
            window.zoom_window();
        });
    }

    let mut close_btn = button()
        .hover(|s| s.bg(rgb(0xE81123)).text_color(rgb(0xFFFFFF)))
        .window_control_area(WindowControlArea::Close)
        .child("✕");
    if !cfg!(target_os = "windows") {
        close_btn = close_btn.on_mouse_down(MouseButton::Left, |_, window, _| {
            window.remove_window();
        });
    }

    let controls = div()
        .flex()
        .flex_row()
        .h_full()
        .items_center()
        .flex_shrink_0()
        .child(min_btn)
        .child(max_btn)
        .child(close_btn);
    if overlay {
        return div().h(px(TITLEBAR_HEIGHT)).child(controls).into_any_element();
    }

    bar.child(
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
            .child(title),
    )
    .child(controls)
    .into_any_element()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn titlebar_overlay_leaves_the_origin_at_zero_and_reserves_modal_controls() {
        assert_eq!(page_origin(true, false), 34.);
        assert_eq!(page_origin(true, true), 0.);
        assert_eq!(page_origin(false, false), 0.);
        assert_eq!(page_origin(false, true), 0.);
        assert_eq!(desktop_modal_insets(true)[0], 34.);
    }

    #[test]
    fn modal_reserves_only_visible_caption_controls() {
        assert_eq!(desktop_modal_insets(false), [0.; 4]);
        assert_eq!(desktop_modal_insets(true), [TITLEBAR_HEIGHT, 0., 0., 0.]);
        assert!(!titlebar_above_modal(false));
        assert_eq!(titlebar_above_modal(true), !cfg!(target_os = "macos"));
    }

    #[test]
    fn title_contrast_uses_luminance_independent_of_alpha() {
        assert!(is_dark_argb(0xff7f7f7f));
        assert!(!is_dark_argb(0x00808080));
    }
}
