//! Desktop hit-testing (virtual lists, top-layer overlays, non-modal sheets), OS cursor
//! resolution, pointer/mouse/click dispatch, and scroll-wheel / touch-action routing.

#![allow(unsafe_op_in_unsafe_fn)]

use bake_core::node::Node;
use bake_core::style::Frame;
use bake_core::style_keys::{
    HANDLER_POINTER, HANDLER_PRESS,
    HANDLER_TOUCH_ACTION_NONE, HANDLER_TOUCH_ACTION_PAN_X, HANDLER_TOUCH_ACTION_PAN_Y,
};
use bake_core::a11y::{AxRole, effective_role};
use bake_jsi::JsiValue;
use gpui::CursorStyle;

use crate::a11y::ChromeInvoke;
use crate::scene::{collect_chrome_from_doc, compute_sheet_bounds, find_open_sheet_node};
mod scroll;
mod click;

use super::BakeDesktopHost;
use super::pointer_stream::{PointerRecipient, pointer_recipient};

/// The part of the window itself that a press reached: a sheet's backdrop, or the item of a bar. The node goes by
/// its layout ID, which no later node gets. A pointer can come back with another node.
type PressedControl = (u64, Option<String>);

/// What the click of a primary press needs to know about its start, besides the pressed node.
pub(super) struct PressStart {
    origin: (f32, f32),
    /// Where it was released. A click at another point is not the click of this press.
    released: Option<(f32, f32)>,
    /// The open Modal that kept the press from the page, by its show.
    show: Option<u64>,
    /// The bar item or backdrop that is pressed. `Press` cannot tell a backdrop from a press that ended.
    control: Option<PressedControl>,
    /// For `onPressOutside` only: "Drags and cancelled taps trigger neither callback."
    dragged: bool,
}

const DRAG_DISTANCE: f32 = 6.0;

fn is_drag(start: (f32, f32), end: (f32, f32)) -> bool {
    (end.0 - start.0).hypot(end.1 - start.1) > DRAG_DISTANCE
}

fn id_of(node: *const Node) -> Option<u64> {
    unsafe { node.as_ref() }.map(|n| u64::from(n.layout_id))
}

enum SheetHit {
    Target(*mut Node),
    Backdrop(*mut Node),
}

/// What a click at a point reaches (`BakeDesktopHost::click_route`).
#[derive(Debug, Clone)]
pub(super) enum ClickRoute {
    /// Outside the presented sheet: the click dismisses it.
    DismissSheet(*mut Node),
    /// A bar button or tab of a painted header or tab bar.
    Chrome(ChromeInvoke),
    Node { hit: *mut Node },
}

/// Map CSS cursor byte (`computed.inherited.cursor`) on a non-disabled node to `CursorStyle`.
pub(super) fn css_cursor_to_style(css_cursor: u8, is_text_control: bool) -> Option<CursorStyle> {
    match css_cursor {
        1 => Some(CursorStyle::PointingHand),
        2 => Some(CursorStyle::IBeam),
        4 => Some(if is_text_control { CursorStyle::IBeam } else { CursorStyle::Arrow }),
        5 => Some(CursorStyle::OpenHand),
        6 => Some(CursorStyle::ClosedHand),
        7 => Some(CursorStyle::Crosshair),
        8 => Some(CursorStyle::ResizeLeftRight),
        9 => Some(CursorStyle::ResizeUpDown),
        10 => Some(CursorStyle::None),
        11 => Some(CursorStyle::ClosedHand),
        12 => Some(CursorStyle::DragCopy),
        13 => Some(CursorStyle::DragLink),
        14 => Some(CursorStyle::ContextualMenu),
        _ => None,
    }
}

/// Filter wheel scroll deltas according to active CSS `touch-action` lock while pointer is down.
/// Returns `None` when scrolling should be suppressed.
pub(super) fn filter_scroll_for_touch_action(
    pointer_down: bool,
    touch_action_lock: u8,
    delta_x: f32,
    delta_y: f32,
) -> Option<(f32, f32)> {
    if !pointer_down {
        return Some((delta_x, delta_y));
    }
    match touch_action_lock {
        1 => None,
        2 => (delta_x.abs() >= 0.01).then_some((delta_x, 0.0)),
        3 => (delta_y.abs() >= 0.01).then_some((0.0, delta_y)),
        _ => Some((delta_x, delta_y)),
    }
}

/// The secondary (right) mouse button: its `button` number and its bit in `buttons`, as on the web.
const SECONDARY_BUTTON: u8 = 2;
const SECONDARY_BUTTONS: u8 = 2;

/// A mouse pointer event's fields at logical `(x, y)`, with the page scrolled by `scroll`:
/// `button` is the button the event is about (0 primary, 2 secondary) and `buttons` the bits of
/// those held (1 primary, 2 secondary).
pub(super) fn mouse_pointer_fields(
    x: f32,
    y: f32,
    scroll: (f32, f32),
    button: u8,
    buttons: u8,
) -> Vec<(String, JsiValue)> {
    vec![
        ("pointerId".to_owned(), JsiValue::Number(1.0)),
        ("clientX".to_owned(), JsiValue::Number(x as f64)),
        ("clientY".to_owned(), JsiValue::Number(y as f64)),
        ("pageX".to_owned(), JsiValue::Number((x + scroll.0) as f64)),
        ("pageY".to_owned(), JsiValue::Number((y + scroll.1) as f64)),
        ("x".to_owned(), JsiValue::Number(x as f64)),
        ("y".to_owned(), JsiValue::Number(y as f64)),
        ("button".to_owned(), JsiValue::Number(button as f64)),
        ("buttons".to_owned(), JsiValue::Number(buttons as f64)),
        ("pointerType".to_owned(), JsiValue::String("mouse".to_owned())),
    ]
}

impl BakeDesktopHost {
    /// Convert a surface-local hit-test point `(x, y)` into OS window coordinates for JS
    /// `clientX`/`clientY`. When a separate modal overlay layer is active, `BakeGpuiModalOverlayElement`
    /// already covers the full window from `(0, 0)`; on the page, add `root_window_origin` (e.g.
    /// `(0, TITLEBAR_HEIGHT)`). Internal hit-testing stays surface/root-local.
    #[inline]
    pub(super) fn pointer_window_coords(&self, x: f32, y: f32) -> (f32, f32) {
        if self.separate_modal_layer() {
            (x, y)
        } else {
            let (ox, oy) = self.state.root_window_origin;
            (x + ox, y + oy)
        }
    }

    pub(super) fn pointer_event_value(&self, x: f32, y: f32, buttons: u8) -> JsiValue {
        self.button_event_value(x, y, 0, buttons)
    }

    fn button_event_value(&self, x: f32, y: f32, button: u8, buttons: u8) -> JsiValue {
        let (wx, wy) = self.pointer_window_coords(x, y);
        let scroll = if self.doc.root.is_null() {
            (0.0, 0.0)
        } else {
            unsafe { ((*self.doc.root).scroll_x, (*self.doc.root).scroll_y) }
        };
        JsiValue::Object(mouse_pointer_fields(wx, wy, scroll, button, buttons))
    }

    fn resolve_touch_action_lock(hit: *mut Node) -> u8 {
        let mut cur = hit;
        while !cur.is_null() {
            let m = unsafe { (*cur).applied.handlers.unwrap_or((*cur).handlers) };
            if (m & HANDLER_TOUCH_ACTION_NONE) != 0 {
                return 1;
            }
            if (m & HANDLER_TOUCH_ACTION_PAN_X) != 0 {
                return 2;
            }
            if (m & HANDLER_TOUCH_ACTION_PAN_Y) != 0 {
                return 3;
            }
            cur = unsafe { (*cur).parent };
        }
        0
    }

    unsafe fn hit_test_desktop(&self, x: f32, y: f32) -> *mut Node {
        match self.sheet_hit(x, y) {
            Some(SheetHit::Target(hit)) => return hit,
            Some(SheetHit::Backdrop(_)) => return std::ptr::null_mut(),
            None => {}
        }
        // `sync_virtual_lists()` pushes exact bound slot `(x, y)` content offsets and marks
        // unbound slots `Unbound` in `bake-core`, and `bake_core::events::hit_test` clips
        // `VIEW_KIND_LIST` to its viewport while respecting transforms, z-index, pointer-events,
        // and nested scroll views.
        self.doc.hit_test(x, y)
    }

    /// Walks the real paint/stacking-order hit-test target at window coordinates `(vx, vy)`
    /// (with the page starting `page_top` below the window top) up through its ancestors,
    /// returning accessibility `node_key`s from deepest hit to root. When a separate modal layer
    /// is active (`separate_modal_layer()`), overlays are laid out in full-window coordinates
    /// from `y = 0`; otherwise page content starts at `y = page_top`.
    pub(crate) fn hit_test_a11y_keys_in_window(&self, vx: f32, vy: f32, page_top: f32) -> Vec<u64> {
        let hit_y = if self.separate_modal_layer() {
            vy
        } else {
            if vy < page_top {
                return Vec::new();
            }
            vy - page_top
        };
        let mut keys = Vec::new();
        let mut cur = match self.click_route(vx, hit_y) {
            ClickRoute::Chrome(invoke) => invoke.node_ptr as *mut Node,
            ClickRoute::DismissSheet(_) => std::ptr::null_mut(),
            ClickRoute::Node { hit } => hit,
        };
        while !cur.is_null() {
            keys.push(crate::a11y::node_key_of(cur as usize));
            cur = unsafe { (*cur).parent };
        }
        keys
    }

    unsafe fn is_point_inside_top_layer_frame(node: *const Node, x: f32, y: f32) -> bool {
        if node.is_null() || (*node).removed {
            return false;
        }
        let mut ox = 0.0f32;
        let mut oy = 0.0f32;
        let mut cur = (*node).parent;
        while !cur.is_null() && !(*cur).is_root {
            let pf = (*cur).applied.frame.unwrap_or_default();
            ox += pf.x;
            oy += pf.y;
            cur = (*cur).parent;
        }
        let f = (*node).applied.frame.unwrap_or_default();
        let nx = ox + f.x + (*node).computed.transform.tx;
        let ny = oy + f.y + (*node).computed.transform.ty;
        x >= nx && y >= ny && x < nx + f.w && y < ny + f.h
    }

    pub(super) unsafe fn is_descendant_of(mut node: *const Node, ancestor: *const Node) -> bool {
        while !node.is_null() {
            if node == ancestor {
                return true;
            }
            node = (*node).parent;
        }
        false
    }

    /// Pointer streams and clicks use the same host-placed sheet. Test overflowing children
    /// before treating an outside point as the backdrop. Only a click dismisses the sheet.
    fn sheet_hit(&self, x: f32, y: f32) -> Option<SheetHit> {
        if self.doc.has_modal() {
            return None;
        }
        let sheet = unsafe { find_open_sheet_node(&self.doc)? };
        // Top-layer popovers paint above the host-positioned sheet. Do not hit the page behind it.
        let top = unsafe { bake_core::events::hit_test(std::ptr::null_mut(), &self.doc.overlays, x, y) };
        if !top.is_null() {
            return Some(SheetHit::Target(top));
        }
        let vp = Frame { x: 0.0, y: 0.0, w: self.doc.viewport_w, h: self.doc.viewport_h };
        let bounds = unsafe { compute_sheet_bounds(sheet, vp) };
        let (lx, ly) = (x - bounds.x, y - bounds.y);
        let hit = unsafe { bake_core::events::hit_test_subtree_local(sheet, lx, ly, &self.doc.overlays) };
        Some(if !hit.is_null() {
            SheetHit::Target(hit)
        } else if lx >= 0.0 && ly >= 0.0 && lx < bounds.w && ly < bounds.h {
            SheetHit::Target(sheet)
        } else {
            SheetHit::Backdrop(sheet)
        })
    }

    /// Resolve the GPUI OS mouse cursor for the currently hovered node.
    pub fn hovered_cursor_style(&self) -> CursorStyle {
        let hit = self.doc.input.hovered;
        if hit.is_null() || unsafe { (*hit).removed } {
            return CursorStyle::Arrow;
        }
        unsafe {
            let is_disabled_node = |n: *const Node| -> bool {
                (*n).a11y.disabled || (*n).control.as_ref().is_some_and(|c| c.disabled)
            };
            let css_cursor = (*hit).computed.inherited.cursor;
            if css_cursor == 3 {
                return CursorStyle::OperationNotAllowed;
            }
            let mut cur = hit;
            let mut disabled_hit = false;
            while !cur.is_null() {
                if is_disabled_node(cur) {
                    disabled_hit = true;
                    break;
                }
                if self.doc.overlays.is_modal(cur) {
                    break;
                }
                cur = (*cur).parent;
            }
            if !disabled_hit {
                if let Some(style) = css_cursor_to_style(css_cursor, Self::is_text_control(hit)) {
                    return style;
                }
            }
            let mut anc = hit;
            while !anc.is_null() {
                if Self::is_text_control(anc) {
                    return if is_disabled_node(anc) {
                        CursorStyle::Arrow
                    } else {
                        CursorStyle::IBeam
                    };
                }
                if effective_role(anc) == AxRole::Link {
                    return if is_disabled_node(anc) {
                        CursorStyle::Arrow
                    } else {
                        CursorStyle::PointingHand
                    };
                }
                if self.doc.overlays.is_modal(anc) {
                    break;
                }
                anc = (*anc).parent;
            }
        }
        CursorStyle::Arrow
    }

    pub(super) unsafe fn nearest_focusable_ancestor(&self, mut cur: *mut Node) -> *mut Node {
        while !cur.is_null() {
            if !(*cur).removed && !(*cur).computed.is_hidden() {
                let disabled = (*cur).a11y.disabled
                    || (*cur).control.as_ref().is_some_and(|c| c.disabled);
                if !disabled && ((*cur).tab_index.is_some()
                    || ((*cur).control.is_some() && bake_core::events::is_focusable(cur))
                    // A press handler infers an AX button but does not request pointer focus.
                    || matches!((*cur).a11y.role_override, Some(AxRole::Button | AxRole::Link)))
                {
                    return cur;
                }
            }
            if self.doc.overlays.is_modal(cur) {
                break;
            }
            cur = (*cur).parent;
        }
        std::ptr::null_mut()
    }

    fn focus_pointer_hit(&mut self, hit: *mut Node, x: f32, y: f32) -> Option<*mut Node> {
        let id = unsafe { u64::from((*hit).layout_id) };
        let target = unsafe { self.nearest_focusable_ancestor(hit) };
        let focus_id = unsafe { target.as_ref().map(|n| u64::from(n.layout_id)) };
        self.set_focus_with_events(target, false);
        let hit = self.live_node(id)?;
        if let Some(field) = focus_id.and_then(|id| self.live_node(id))
            && field == self.doc.input.focused && unsafe { Self::is_text_control(field) }
        {
            self.place_caret_at_point_on_node(field, x, y, false, 1);
        }
        Some(hit)
    }

    /// Route a pointer-down at logical `(x, y)`.
    pub fn handle_pointer_down(&mut self, x: f32, y: f32) -> bool {
        self.pressed_at = Some((x, y));
        let route = self.click_route(x, y);
        let control = route.control();
        let hit = match route {
            ClickRoute::Node { hit } => hit,
            ClickRoute::DismissSheet(_) => std::ptr::null_mut(),
            ClickRoute::Chrome(_) => unsafe { self.hit_test_desktop(x, y) },
        };
        self.touch_action_lock = Self::resolve_touch_action_lock(hit);
        let prev_active = self.doc.input.active;
        let prev_focused = self.doc.input.focused;
        unsafe { self.doc.input.set_active(hit) };
        let mut changed = prev_active != hit;
        let id = id_of(hit);
        self.doc.overlays.begin_outside(hit);
        self.doc.input.press.down(id);
        self.press_start = Some(PressStart {
            origin: (x, y),
            released: None,
            show: self.modal_show(),
            control,
            dragged: false,
        });
        let over = self.nearest_pointer_node(hit);
        changed |= self.report_pointer_over(over, x, y, false).unwrap_or(false);
        if let Some(id) = id {
            let Some(hit) = self.live_node(id).and_then(|hit| self.focus_pointer_hit(hit, x, y)) else {
                self.commit_current();
                return true;
            };
            changed |= self.doc.input.focused != prev_focused || self.focused_is_text_input();
            let listening = self.nearest_pointer_node(hit);
            if self.send_pointer_stream_event("pointerdown", listening, false, x, y, 1) {
                changed = true;
            }
            changed |= self.press_in(id, x, y);
        } else if !prev_focused.is_null() {
            self.set_focus_with_events(std::ptr::null_mut(), false);
            changed = true;
        }
        if changed {
            self.commit_current();
        }
        changed
    }

    /// Route a pointer-move at logical `(x, y)`.
    pub fn handle_pointer_move(&mut self, x: f32, y: f32, pressed: bool) -> bool {
        if pressed && let Some(press) = &mut self.press_start {
            press.dragged |= is_drag(press.origin, (x, y));
        }
        let prev_cursor = self.hovered_cursor_style();
        let hit = unsafe { self.hit_test_desktop(x, y) };
        let off_press = self.off_pressed_node(hit);
        let prev_hover = self.doc.input.hovered;
        unsafe { self.doc.input.set_hover(hit) };
        let mut changed = prev_hover != hit || self.hovered_cursor_style() != prev_cursor;
        let over = self.nearest_pointer_node(hit);
        let id = unsafe { hit.as_ref().map(|n| u64::from(n.layout_id)) };
        let dispatched = self.report_pointer_over(over, x, y, pressed);
        changed |= dispatched.unwrap_or(false);

        let target = if !self.doc.input.pointer_capture.is_null() {
            self.doc.input.pointer_capture
        } else if dispatched.is_some() {
            id.and_then(|id| self.live_node(id)).unwrap_or_default()
        } else {
            hit
        };
        let listening = self.nearest_pointer_node(target);
        let in_press = self.pressed_at.is_some() && pressed;
        if let Some(last) = &mut self.pressed_at {
            *last = (x, y);
        }
        if self.send_pointer_stream_event("pointermove", listening, in_press, x, y, if pressed { 1 } else { 0 }) {
            changed = true;
        }
        if off_press {
            changed |= self.press_out(x, y, u8::from(pressed));
        }
        if changed {
            self.commit_current();
        }
        changed
    }

    /// Send a `pointermove` or `pointerup` to its [`pointer_recipient`]: the listening node under
    /// the mouse (null: none), or during a press no node at all, which reaches a node that
    /// captured the pointer.
    fn send_pointer_stream_event(
        &mut self,
        name: &str,
        listening: *mut Node,
        in_press: bool,
        x: f32,
        y: f32,
        buttons: u8,
    ) -> bool {
        let node = match pointer_recipient((!listening.is_null()).then_some(listening), in_press) {
            PointerRecipient::Node(node) => node,
            PointerRecipient::CaptureOnly => std::ptr::null_mut(),
            PointerRecipient::Nobody => return false,
        };
        // A listener can read geometry synchronously. Resolve the new :active state before
        // entering JS without running image/list callbacks that could change the target.
        if matches!(name, "pointerdown" | "pointerup") && self.runtime.is_some() {
            let (w, h) = (self.doc.viewport_w, self.doc.viewport_h);
            unsafe { self.doc.commit(w, h) };
        }
        let payload = self.pointer_event_value(x, y, buttons);
        match &self.runtime {
            Some(rt) => rt.dispatch_event(node, name, 1.0, Some(&payload)),
            None => false,
        }
    }

    fn nearest_pointer_node(&self, hit: *mut Node) -> *mut Node {
        let mut cur = hit;
        while !cur.is_null() {
            if (unsafe { (*cur).handlers } & HANDLER_POINTER) != 0 {
                return cur;
            }
            if self.doc.overlays.is_modal(cur) {
                break;
            }
            cur = unsafe { (*cur).parent };
        }
        std::ptr::null_mut()
    }

    /// None means no JS ran, so an existing hit remains valid.
    fn report_pointer_over(&mut self, over: *mut Node, x: f32, y: f32, pressed: bool) -> Option<bool> {
        let id = unsafe { over.as_ref().map(|n| u64::from(n.layout_id)) };
        if id == self.pointer_over {
            return None;
        }
        self.pointer_over = id;
        let rt = self.runtime.as_ref()?;
        let payload = self.pointer_event_value(x, y, if pressed { 1 } else { 0 });
        Some(rt.dispatch_event(over, "pointerover", 1.0, Some(&payload)))
    }

    /// The mouse left the host's area: `:hover` clears and the pointer is over no node.
    pub fn handle_pointer_exit(&mut self, x: f32, y: f32) -> bool {
        let prev_hover = self.doc.input.hovered;
        unsafe { self.doc.input.set_hover(std::ptr::null_mut()) };
        let mut changed = !prev_hover.is_null();
        changed |= self.report_pointer_over(std::ptr::null_mut(), x, y, false).unwrap_or(false);
        changed |= self.press_out(x, y, 0);
        if changed {
            self.commit_current();
        }
        changed
    }

    /// Route a press (`down`) or release of the secondary (right) mouse button at logical
    /// `(x, y)`: the node under the pointer gets `pointerdown` or `pointerup` with `button: 2`,
    /// as on the web, which is where an app opens its context menu. Unlike the primary button it
    /// moves no focus, presses nothing and makes no click.
    pub fn handle_secondary_button(&mut self, x: f32, y: f32, down: bool) -> bool {
        self.take_over_press(x, y, down);
        let hit = unsafe { self.hit_test_desktop(x, y) };
        let target = self.nearest_pointer_node(hit);
        if target.is_null() {
            return false;
        }
        let (name, buttons) = if down { ("pointerdown", SECONDARY_BUTTONS) } else { ("pointerup", 0) };
        let payload = self.button_event_value(x, y, SECONDARY_BUTTON, buttons);
        let changed = match &self.runtime {
            Some(rt) => rt.dispatch_event(target, name, 1.0, Some(&payload)),
            None => false,
        };
        if changed {
            self.commit_current();
        }
        changed
    }

    /// Route a press (`down`) or release of the middle mouse button at logical `(x, y)`. The page
    /// hears no event of it.
    pub fn handle_middle_button(&mut self, x: f32, y: f32, down: bool) {
        self.take_over_press(x, y, down);
    }

    /// As in browsers, a second button that goes `down` at `(x, y)` takes over the primary press,
    /// and its release ends it: the primary release then makes no click.
    fn take_over_press(&mut self, x: f32, y: f32, down: bool) {
        let mut control = None;
        if down {
            let hit = match self.sheet_hit(x, y) {
                Some(SheetHit::Target(hit)) => hit,
                Some(SheetHit::Backdrop(sheet)) => {
                    control = ClickRoute::DismissSheet(sheet).control();
                    std::ptr::null_mut()
                }
                None => unsafe { self.doc.hit_test(x, y) },
            };
            self.doc.input.press.down(id_of(hit));
        } else {
            self.doc.input.press.end();
        }
        if let Some(press) = &mut self.press_start {
            press.control = control;
        }
    }

    /// The show of the open Modal that keeps clicks from the page.
    fn modal_show(&self) -> Option<u64> {
        self.doc.overlays.press_target(None).map(|(show, _)| show)
    }

    /// Win32 can deliver a button-up at a different point from the last mouse move.
    /// Deliver that final position while capture is still active, exactly once.
    pub(crate) fn handle_mouse_release(&mut self, x: f32, y: f32) -> bool {
        let moved = cfg!(target_os = "windows")
            && self.pressed_at.is_some_and(|last| last != (x, y))
            && self.handle_pointer_move(x, y, true);
        self.handle_pointer_up(x, y) || moved
    }

    /// Route a pointer-up at logical `(x, y)`.
    pub fn handle_pointer_up(&mut self, x: f32, y: f32) -> bool {
        // The release ends the press it belongs to: a node that captured the pointer hears it
        // wherever the mouse is.
        let in_press = self.pressed_at.take().is_some();
        self.touch_action_lock = 0;
        let hit = unsafe { self.hit_test_desktop(x, y) };
        // The click goes by the node released here: a listener below may cover or move it.
        self.doc.input.press.up(id_of(hit));
        if let Some(press) = &mut self.press_start {
            press.released = Some((x, y));
            press.dragged |= is_drag(press.origin, (x, y));
        }
        let prev_active = self.doc.input.active;
        unsafe { self.doc.input.set_active(std::ptr::null_mut()) };
        let mut changed = !prev_active.is_null();

        let target = if !self.doc.input.pointer_capture.is_null() {
            self.doc.input.pointer_capture
        } else if !hit.is_null() {
            hit
        } else {
            prev_active
        };
        let listening = self.nearest_pointer_node(target);
        if self.send_pointer_stream_event("pointerup", listening, in_press, x, y, 0) {
            changed = true;
        }
        changed |= self.press_out(x, y, 0);
        if changed {
            self.commit_current();
        }
        changed
    }
}

#[cfg(test)]
#[path = "pointer_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "pointer/inline_link_tests.rs"]
mod inline_link_tests;
