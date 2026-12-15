//! Mouse, pointer, click, and scroll-wheel event registration shared by the root and modal
//! overlay GPUI elements.

use std::cell::RefCell;
use std::rc::Rc;

use gpui::{
    Bounds, DispatchPhase, FocusHandle, Hitbox, MouseButton, MouseDownEvent, MouseExitEvent,
    MouseMoveEvent, MouseUpEvent, Pixels, Point, ScrollDelta, ScrollWheelEvent, Window,
};

use crate::host::BakeDesktopHost;

const CLICK_SLOP_SQ: f32 = 36.0;
const SCROLL_LINE_PX: f32 = 24.0;

#[inline]
pub(super) fn is_within_click_slop(start: (f32, f32), end: (f32, f32)) -> bool {
    let dx = end.0 - start.0;
    let dy = end.1 - start.1;
    dx * dx + dy * dy <= CLICK_SLOP_SQ
}

#[inline]
pub(super) fn scroll_delta_to_px(delta: ScrollDelta) -> (f32, f32) {
    match delta {
        ScrollDelta::Pixels(p) => (f32::from(p.x), f32::from(p.y)),
        ScrollDelta::Lines(p) => (p.x * SCROLL_LINE_PX, p.y * SCROLL_LINE_PX),
    }
}

#[allow(clippy::too_many_arguments)]
pub(super) fn register_pointer_handlers(
    host: &Rc<RefCell<BakeDesktopHost>>,
    hitbox: &Hitbox,
    drag_origin: &Rc<RefCell<Option<(f32, f32)>>>,
    focus_handle: &Option<FocusHandle>,
    bounds: Bounds<Pixels>,
    origin: Point<Pixels>,
    clamp_non_negative_y: bool,
    window: &mut Window,
) {
    // Mouse down -> focus GPUI window handle, pointerdown, double/triple-click selection
    let host_down = host.clone();
    let hitbox_down = hitbox.clone();
    let drag_down = drag_origin.clone();
    let focus_down = focus_handle.clone();
    window.on_mouse_event(move |ev: &MouseDownEvent, phase, window, _cx| {
        if phase == DispatchPhase::Bubble
            && ev.button == MouseButton::Left
            && hitbox_down.is_hovered(window)
        {
            if let Some(fh) = &focus_down {
                window.focus(fh);
            }
            let x: f32 = (ev.position.x - origin.x).into();
            let y: f32 = (ev.position.y - origin.y).into();
            if clamp_non_negative_y && y < 0.0 {
                return;
            }
            *drag_down.borrow_mut() = Some((x, y));
            let mut h = host_down.borrow_mut();
            let mut changed = h.handle_pointer_down(x, y);
            if ev.click_count >= 2 && h.place_caret_at_point(x, y, false, ev.click_count) {
                changed = true;
            }
            if changed {
                window.refresh();
            }
        }
    });

    // Secondary (right) button down / up -> pointerdown / pointerup with `button: 2`: no focus,
    // no click, no drag.
    let host_secondary_down = host.clone();
    let hitbox_secondary = hitbox.clone();
    window.on_mouse_event(move |ev: &MouseDownEvent, phase, window, _cx| {
        if phase == DispatchPhase::Bubble
            && ev.button == MouseButton::Right
            && hitbox_secondary.is_hovered(window)
        {
            let x: f32 = (ev.position.x - origin.x).into();
            let y: f32 = (ev.position.y - origin.y).into();
            if clamp_non_negative_y && y < 0.0 {
                return;
            }
            if host_secondary_down.borrow_mut().handle_secondary_button(x, y, true) {
                window.refresh();
            }
        }
    });
    let host_secondary_up = host.clone();
    window.on_mouse_event(move |ev: &MouseUpEvent, phase, window, _cx| {
        if phase == DispatchPhase::Bubble && ev.button == MouseButton::Right {
            let x: f32 = (ev.position.x - origin.x).into();
            let y: f32 = (ev.position.y - origin.y).into();
            if clamp_non_negative_y && y < 0.0 {
                return;
            }
            if host_secondary_up.borrow_mut().handle_secondary_button(x, y, false) {
                window.refresh();
            }
        }
    });

    // Mouse move -> bake-core hover (:hover / CSS transitions), pointermove, & drag text selection
    let host_move = host.clone();
    let hitbox_move = hitbox.clone();
    let drag_move = drag_origin.clone();
    window.on_mouse_event(move |ev: &MouseMoveEvent, phase, window, _cx| {
        if clamp_non_negative_y && phase == DispatchPhase::Bubble && !bounds.contains(&ev.position) {
            // Over the window but off the page (a title bar): the mouse left the page.
            let x: f32 = (ev.position.x - origin.x).into();
            let y: f32 = (ev.position.y - origin.y).into();
            if host_move.borrow_mut().handle_pointer_exit(x, y) {
                window.refresh();
            }
            return;
        }
        if phase == DispatchPhase::Bubble && hitbox_move.is_hovered(window) {
            let x: f32 = (ev.position.x - origin.x).into();
            let y: f32 = (ev.position.y - origin.y).into();
            if clamp_non_negative_y && y < 0.0 {
                return;
            }
            let pressed = ev.pressed_button.is_some();
            let mut h = host_move.borrow_mut();
            let mut changed = h.handle_pointer_move(x, y, pressed);
            if pressed && drag_move.borrow().is_some() && h.focused_is_text_input() {
                if h.place_caret_at_point(x, y, true, 1) {
                    changed = true;
                }
            }
            if changed {
                window.refresh();
            }
        }
    });

    // Mouse leaves the window -> :hover clears, pointerout/pointerleave
    let host_exit = host.clone();
    window.on_mouse_event(move |ev: &MouseExitEvent, phase, window, _cx| {
        if phase == DispatchPhase::Bubble {
            let x: f32 = (ev.position.x - origin.x).into();
            let y: f32 = (ev.position.y - origin.y).into();
            if host_exit.borrow_mut().handle_pointer_exit(x, y) {
                window.refresh();
            }
        }
    });

    // Mouse up -> bake-core pointerup + click when travel <= 6px
    let host_up = host.clone();
    let drag_up = drag_origin.clone();
    window.on_mouse_event(move |ev: &MouseUpEvent, phase, window, _cx| {
        if phase == DispatchPhase::Bubble && ev.button == MouseButton::Left {
            let x: f32 = (ev.position.x - origin.x).into();
            let y: f32 = (ev.position.y - origin.y).into();
            let start = drag_up.borrow_mut().take();
            let mut h = host_up.borrow_mut();
            let mut changed = h.handle_pointer_up(x, y);
            if let Some(s) = start {
                if (!clamp_non_negative_y || y >= 0.0)
                    && is_within_click_slop(s, (x, y))
                    && h.handle_click(x, y)
                {
                    changed = true;
                }
            }
            if changed {
                window.refresh();
            }
        }
    });

    // Scroll wheel -> bake-core virtualized List / ScrollView
    let host_scroll = host.clone();
    let hitbox_scroll = hitbox.clone();
    window.on_mouse_event(move |ev: &ScrollWheelEvent, phase, window, _cx| {
        if phase == DispatchPhase::Bubble && hitbox_scroll.is_hovered(window) {
            let x: f32 = (ev.position.x - origin.x).into();
            let y: f32 = (ev.position.y - origin.y).into();
            if clamp_non_negative_y && y < 0.0 {
                return;
            }
            let (dx, dy) = scroll_delta_to_px(ev.delta);
            if host_scroll.borrow_mut().handle_scroll(x, y, -dx, -dy) {
                window.refresh();
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use gpui::{point, px};

    #[test]
    fn click_slop_accepts_6px_and_rejects_larger_drags() {
        assert!(is_within_click_slop((10.0, 10.0), (16.0, 10.0)));
        assert!(is_within_click_slop((10.0, 10.0), (14.0, 14.0)));
        assert!(!is_within_click_slop((10.0, 10.0), (16.1, 10.0)));
        assert!(!is_within_click_slop((0.0, 0.0), (5.0, 5.0)));
    }

    #[test]
    fn scroll_delta_converts_lines_and_pixels() {
        assert_eq!(scroll_delta_to_px(ScrollDelta::Pixels(point(px(3.5), px(-12.0)))), (3.5, -12.0));
        assert_eq!(scroll_delta_to_px(ScrollDelta::Lines(point(1.0, -2.0))), (24.0, -48.0));
    }
}
