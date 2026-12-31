//! Mouse, pointer, click, and scroll-wheel event registration shared by the root and modal
//! overlay GPUI elements.

use std::cell::RefCell;
use std::rc::Rc;

use gpui::{
    Bounds, DispatchPhase, FocusHandle, Hitbox, MouseButton, MouseDownEvent, MouseExitEvent,
    MouseMoveEvent, MouseUpEvent, Pixels, Point, ScrollDelta, ScrollWheelEvent, Window,
};

use crate::host::BakeDesktopHost;
use crate::select_menu::SelectMenuPresenter;

const SCROLL_LINE_PX: f32 = 24.0;

#[inline]
pub(super) fn scroll_delta_to_px(delta: ScrollDelta) -> (f32, f32) {
    match delta {
        ScrollDelta::Pixels(p) => (f32::from(p.x), f32::from(p.y)),
        ScrollDelta::Lines(p) => (p.x * SCROLL_LINE_PX, p.y * SCROLL_LINE_PX),
    }
}

/// What the page knows about one mouse move.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct MouseMove {
    /// The primary button is held in a press that began on the page.
    pub dragging: bool,
    /// The mouse is outside the page's area (over the title bar, or past the page's edges).
    pub off_page: bool,
    /// Being off the page counts as leaving it: the page reports the mouse over no node.
    pub leaves_when_off_page: bool,
    /// Nothing covers the page at the mouse.
    pub hovered: bool,
}

/// What the page does with a mouse move.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum MouseMoveRoute {
    /// A `pointermove` at the mouse's position.
    Move,
    /// The mouse left the page.
    Leave,
    Ignore,
}

/// Route a mouse move. A press that began on the page keeps its moves until the button is
/// released, wherever the mouse goes, as a browser keeps sending a dragged pointer's moves:
/// a node that captured the pointer follows it over the title bar and outside the window.
/// Without such a press, a move off the page is the mouse leaving, and a move over the page
/// counts only where nothing covers it.
pub(super) fn route_mouse_move(m: MouseMove) -> MouseMoveRoute {
    if m.dragging {
        MouseMoveRoute::Move
    } else if m.off_page {
        if m.leaves_when_off_page {
            MouseMoveRoute::Leave
        } else {
            MouseMoveRoute::Ignore
        }
    } else if m.hovered {
        MouseMoveRoute::Move
    } else {
        MouseMoveRoute::Ignore
    }
}

/// The primary button went up at `(x, y)`: pointerup, and a click if its press began on the page.
/// `drag_origin` holds that press until here, so one press makes one click.
pub(crate) fn release_primary(
    host: &mut BakeDesktopHost,
    drag_origin: &RefCell<Option<(f32, f32)>>,
    x: f32,
    y: f32,
    clamp_non_negative_y: bool,
) -> bool {
    let pressed = drag_origin.borrow_mut().take().is_some();
    let changed = host.handle_mouse_release(x, y);
    let clicked = pressed && (!clamp_non_negative_y || y >= 0.0) && host.handle_click(x, y);
    changed || clicked
}

#[allow(clippy::too_many_arguments)]
pub(super) fn register_pointer_handlers(
    host: &Rc<RefCell<BakeDesktopHost>>,
    hitbox: &Hitbox,
    drag_origin: &Rc<RefCell<Option<(f32, f32)>>>,
    focus_handle: &Option<FocusHandle>,
    select_menu: &Option<Rc<SelectMenuPresenter>>,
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
    window.on_mouse_event(move |ev: &MouseDownEvent, phase, window, cx| {
        if phase == DispatchPhase::Bubble
            && ev.button == MouseButton::Left
            && hitbox_down.is_hovered(window)
        {
            let x: f32 = (ev.position.x - origin.x).into();
            let y: f32 = (ev.position.y - origin.y).into();
            if clamp_non_negative_y && y < 0.0 {
                return;
            }
            if clamp_non_negative_y && host_down.borrow().titlebar_overlay
                && (0.0..crate::window::TITLEBAR_HEIGHT).contains(&y) && !window.is_fullscreen()
            {
                if host_down.borrow().can_drag_titlebar(x, y) {
                    drag_down.borrow_mut().take();
                    cx.stop_propagation();
                    crate::window::titlebar_drag::begin(window, ev.click_count);
                    return;
                }
                #[cfg(target_os = "macos")]
                crate::window::titlebar_drag::suppress_native_move(window);
            }
            if let Some(fh) = &focus_down {
                window.focus(fh);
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
    let hitbox_secondary_up = hitbox.clone();
    window.on_mouse_event(move |ev: &MouseUpEvent, phase, window, _cx| {
        if phase == DispatchPhase::Bubble && ev.button == MouseButton::Right {
            let x: f32 = (ev.position.x - origin.x).into();
            let y: f32 = (ev.position.y - origin.y).into();
            if clamp_non_negative_y && y < 0.0 {
                return;
            }
            if host_secondary_up.borrow().titlebar_overlay && !hitbox_secondary_up.is_hovered(window) {
                return;
            }
            if host_secondary_up.borrow_mut().handle_secondary_button(x, y, false) {
                window.refresh();
            }
        }
    });

    // Middle button: no event of its own, but it takes over a primary press, as on the web.
    let host_middle_down = host.clone();
    let hitbox_middle = hitbox.clone();
    window.on_mouse_event(move |ev: &MouseDownEvent, phase, window, _cx| {
        if phase == DispatchPhase::Bubble
            && ev.button == MouseButton::Middle
            && hitbox_middle.is_hovered(window)
        {
            let x: f32 = (ev.position.x - origin.x).into();
            let y: f32 = (ev.position.y - origin.y).into();
            host_middle_down.borrow_mut().handle_middle_button(x, y, true);
        }
    });
    let host_middle_up = host.clone();
    window.on_mouse_event(move |ev: &MouseUpEvent, phase, _window, _cx| {
        if phase == DispatchPhase::Bubble && ev.button == MouseButton::Middle {
            let x: f32 = (ev.position.x - origin.x).into();
            let y: f32 = (ev.position.y - origin.y).into();
            host_middle_up.borrow_mut().handle_middle_button(x, y, false);
        }
    });

    // Mouse move -> bake-core hover (:hover / CSS transitions), pointermove, & drag text selection
    let host_move = host.clone();
    let hitbox_move = hitbox.clone();
    let drag_move = drag_origin.clone();
    window.on_mouse_event(move |ev: &MouseMoveEvent, phase, window, _cx| {
        if phase != DispatchPhase::Bubble {
            return;
        }
        let x: f32 = (ev.position.x - origin.x).into();
        let y: f32 = (ev.position.y - origin.y).into();
        let route = route_mouse_move(MouseMove {
            dragging: ev.pressed_button == Some(MouseButton::Left) && drag_move.borrow().is_some(),
            off_page: clamp_non_negative_y && (!bounds.contains(&ev.position) || y < 0.0),
            leaves_when_off_page: clamp_non_negative_y && !bounds.contains(&ev.position),
            hovered: hitbox_move.is_hovered(window),
        });
        match route {
            MouseMoveRoute::Ignore => {}
            MouseMoveRoute::Leave => {
                // Over the window but off the page (a title bar): the mouse left the page.
                if host_move.borrow_mut().handle_pointer_exit(x, y) {
                    window.refresh();
                }
            }
            MouseMoveRoute::Move => {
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

    // Mouse up -> bake-core pointerup + click
    let host_up = host.clone();
    let drag_up = drag_origin.clone();
    let hitbox_up = hitbox.clone();
    let select_menu_up = select_menu.clone();
    window.on_mouse_event(move |ev: &MouseUpEvent, phase, window, _cx| {
        if phase == DispatchPhase::Bubble && ev.button == MouseButton::Left {
            let x: f32 = (ev.position.x - origin.x).into();
            let y: f32 = (ev.position.y - origin.y).into();
            // GPUI broadcasts non-client mouse-up even for caption buttons.
            // A page press still owns its release if dragged across those buttons.
            if host_up.borrow().titlebar_overlay && drag_up.borrow().is_none() && !hitbox_up.is_hovered(window) {
                return;
            }
            let (changed, pending_select) = {
                let mut h = host_up.borrow_mut();
                let changed = release_primary(&mut h, &drag_up, x, y, clamp_non_negative_y);
                (changed, h.take_pending_select_menu())
            };
            if changed {
                window.refresh();
            }
            if let (Some(presenter), Some(req)) = (&select_menu_up, pending_select) {
                presenter.present(req);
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
            if host_scroll.borrow_mut().handle_wheel(ev.touch_phase, x, y, -dx, -dy) {
                window.refresh();
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use gpui::{point, px};

    const OVER_PAGE: MouseMove = MouseMove {
        dragging: false,
        off_page: false,
        leaves_when_off_page: false,
        hovered: true,
    };

    #[test]
    fn a_plain_move_counts_over_the_uncovered_page_only() {
        assert_eq!(route_mouse_move(OVER_PAGE), MouseMoveRoute::Move);
        // Something covers the page at the mouse (a modal layer above it).
        assert_eq!(
            route_mouse_move(MouseMove {
                hovered: false,
                ..OVER_PAGE
            }),
            MouseMoveRoute::Ignore
        );
        // Over the title bar: the mouse left the page.
        let title_bar = MouseMove {
            off_page: true,
            leaves_when_off_page: true,
            hovered: false,
            ..OVER_PAGE
        };
        assert_eq!(route_mouse_move(title_bar), MouseMoveRoute::Leave);
        // Off the page where that is not a leave (the row above the page's first pixel).
        let above = MouseMove {
            off_page: true,
            ..OVER_PAGE
        };
        assert_eq!(route_mouse_move(above), MouseMoveRoute::Ignore);
    }

    #[test]
    fn a_drag_that_began_on_the_page_keeps_its_moves_wherever_the_mouse_goes() {
        for off_page in [false, true] {
            for leaves_when_off_page in [false, true] {
                for hovered in [false, true] {
                    let m = MouseMove {
                        dragging: true,
                        off_page,
                        leaves_when_off_page,
                        hovered,
                    };
                    assert_eq!(route_mouse_move(m), MouseMoveRoute::Move, "{m:?}");
                }
            }
        }
    }

    #[test]
    fn scroll_delta_converts_lines_and_pixels() {
        assert_eq!(scroll_delta_to_px(ScrollDelta::Pixels(point(px(3.5), px(-12.0)))), (3.5, -12.0));
        assert_eq!(scroll_delta_to_px(ScrollDelta::Lines(point(1.0, -2.0))), (24.0, -48.0));
    }
}
