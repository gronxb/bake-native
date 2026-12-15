//! Desktop hit-testing (virtual lists, top-layer overlays, non-modal sheets), OS cursor
//! resolution, pointer/mouse/click dispatch, and scroll-wheel / touch-action routing.

#![allow(unsafe_op_in_unsafe_fn)]

use bake_core::controls::ControlKind;
use bake_core::doc::Doc;
use bake_core::events::bounding_client_rect;
use bake_core::node::{DIRTY_A11Y, DIRTY_CONTROL, Node, mark_dirty};
use bake_core::style::Frame;
use bake_core::style_keys::{
    HANDLER_POINTER, HANDLER_PRESS, HANDLER_TOUCH_ACTION_NONE, HANDLER_TOUCH_ACTION_PAN_X,
    HANDLER_TOUCH_ACTION_PAN_Y, HANDLER_WHEEL,
};
use bake_core::tags::{Tag, VIEW_KIND_LIST, VIEW_KIND_SCROLL};
use bake_jsi::JsiValue;
use gpui::CursorStyle;

use crate::a11y::ChromeInvoke;
use crate::scene::{collect_chrome_from_doc, compute_sheet_bounds, find_open_sheet_node};
use crate::virtual_list::SlotEvent;

use super::BakeDesktopHost;
use super::pointer_stream::{PointerRecipient, pointer_recipient};
use super::test_bridge::find_live_node;

/// What a click at a point reaches (`BakeDesktopHost::click_route`).
#[derive(Debug, Clone)]
pub(super) enum ClickRoute {
    /// Outside the presented sheet: the click dismisses it.
    DismissSheet(*mut Node),
    /// A bar button or tab of a painted header or tab bar.
    Chrome(ChromeInvoke),
    /// A node of the page (null: none), after closing the light-dismiss popover the click is
    /// outside of, if there is one.
    Node {
        hit: *mut Node,
        light_dismiss: Option<*mut Node>,
    },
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
    fn pointer_event_value(&self, x: f32, y: f32, buttons: u8) -> JsiValue {
        self.button_event_value(x, y, 0, buttons)
    }

    fn button_event_value(&self, x: f32, y: f32, button: u8, buttons: u8) -> JsiValue {
        let scroll = if self.doc.root.is_null() {
            (0.0, 0.0)
        } else {
            unsafe { ((*self.doc.root).scroll_x, (*self.doc.root).scroll_y) }
        };
        JsiValue::Object(mouse_pointer_fields(x, y, scroll, button, buttons))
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
        let hit = self.doc.hit_test(x, y);
        if self.virtual_lists.is_empty() {
            return hit;
        }
        let mut cur = hit;
        let mut list_node: *mut Node = std::ptr::null_mut();
        while !cur.is_null() {
            if (*cur).effective_view_kind() == VIEW_KIND_LIST {
                list_node = cur;
                break;
            }
            cur = (*cur).parent;
        }
        if list_node.is_null() {
            return hit;
        }
        let Some(vl) = self.virtual_lists.get(&(list_node as usize)) else {
            return hit;
        };
        let lr = bounding_client_rect(list_node);
        let local_x = x - lr.x;
        let local_y = y - lr.y;
        unsafe fn hit_test_slot_descendant(node: *mut Node, lx: f32, ly: f32) -> *mut Node {
            let n = &*node;
            if n.removed || n.computed.is_hidden() {
                return std::ptr::null_mut();
            }
            for &child in n.children.iter().rev() {
                let cn = &*child;
                if cn.removed || cn.computed.is_hidden() {
                    continue;
                }
                let cf = cn.applied.frame.unwrap_or_default();
                let cx = lx - cf.x;
                let cy = ly - cf.y;
                if cx >= 0.0 && cy >= 0.0 && cx <= cf.w && cy <= cf.h {
                    let deep = hit_test_slot_descendant(child, cx, cy);
                    if !deep.is_null() {
                        return deep;
                    }
                    return child;
                }
            }
            node
        }
        for (slot_idx, &slot_child) in (*list_node).children.iter().enumerate() {
            let Some((sx, sy)) = vl.slot_visual_offset(slot_idx) else {
                continue;
            };
            let sf = (*slot_child).applied.frame.unwrap_or_default();
            if local_x >= sx && local_x <= sx + sf.w && local_y >= sy && local_y <= sy + sf.h {
                return hit_test_slot_descendant(slot_child, local_x - sx, local_y - sy);
            }
        }
        hit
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
        x >= nx && y >= ny && x <= nx + f.w && y <= ny + f.h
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

    unsafe fn hit_test_sheet_descendant(node: *mut Node, lx: f32, ly: f32) -> *mut Node {
        let n = &*node;
        if n.removed || n.computed.is_hidden() {
            return std::ptr::null_mut();
        }
        for &child in n.children.iter().rev() {
            let cn = &*child;
            if cn.removed || cn.computed.is_hidden() {
                continue;
            }
            let cf = cn.applied.frame.unwrap_or_default();
            let cx = lx + n.scroll_x - cf.x;
            let cy = ly + n.scroll_y - cf.y;
            if cx >= 0.0 && cy >= 0.0 && cx <= cf.w && cy <= cf.h {
                let deep = Self::hit_test_sheet_descendant(child, cx, cy);
                if !deep.is_null() {
                    return deep;
                }
                return child;
            }
        }
        node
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
                if (*anc).kind == Tag::A {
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
                let focusable = !disabled
                    && (matches!(
                        (*cur).kind,
                        Tag::TextInput
                            | Tag::Input
                            | Tag::Textarea
                            | Tag::Button
                            | Tag::Pressable
                            | Tag::A
                            | Tag::Select
                            | Tag::Switch
                    ) || (*cur).tab_index.is_some());
                if focusable {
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

    /// Route a pointer-down at logical `(x, y)`.
    pub fn handle_pointer_down(&mut self, x: f32, y: f32) -> bool {
        self.pointer_down = true;
        let hit = unsafe { self.hit_test_desktop(x, y) };
        self.touch_action_lock = Self::resolve_touch_action_lock(hit);
        let prev_active = self.doc.input.active;
        let prev_focused = self.doc.input.focused;
        unsafe { self.doc.input.set_active(hit) };
        let mut changed = prev_active != hit;
        let over = self.nearest_pointer_node(hit);
        if self.report_pointer_over(over, x, y, false) {
            changed = true;
        }
        // The press decides focus here: the click that ends it moves it no further.
        self.focus_decided_by_press = true;
        if !hit.is_null() {
            // As a browser's mousedown: the page hears pointerdown before focus moves, and a
            // pointerdown it cancels keeps focus where it is (a menu trigger that hands focus to
            // the menu it opens). The target is kept alive while the handler may unmount it.
            let focus_target = unsafe { self.nearest_focusable_ancestor(hit) };
            unsafe { Doc::retain_node(focus_target) };
            let payload = self.pointer_event_value(x, y, 1);
            let mut prevented = false;
            let mut cur = hit;
            while !cur.is_null() {
                let mask = unsafe { (*cur).handlers };
                if (mask & HANDLER_POINTER) != 0 {
                    if let Some(rt) = &self.runtime {
                        let flags = rt.dispatch_event_flags(cur, "pointerdown", 1.0, Some(&payload));
                        changed |= flags != 0;
                        prevented = (flags & 2) != 0;
                    }
                    break;
                }
                if self.doc.overlays.is_modal(cur) {
                    break;
                }
                cur = unsafe { (*cur).parent };
            }
            if !prevented {
                if !focus_target.is_null() && unsafe { !(*focus_target).removed } {
                    self.set_focus_with_events(focus_target, false);
                    if unsafe { Self::is_text_control(focus_target) } {
                        self.place_caret_at_point_on_node(focus_target, x, y, false, 1);
                        changed = true;
                    }
                } else if !prev_focused.is_null() {
                    self.set_focus_with_events(std::ptr::null_mut(), false);
                }
            }
            unsafe { Doc::release_node_async(focus_target) };
            if self.doc.input.focused != prev_focused {
                changed = true;
            }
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
        let prev_cursor = self.hovered_cursor_style();
        let hit = unsafe { self.hit_test_desktop(x, y) };
        let prev_hover = self.doc.input.hovered;
        unsafe { self.doc.input.set_hover(hit) };
        let mut changed = prev_hover != hit || self.hovered_cursor_style() != prev_cursor;
        let over = self.nearest_pointer_node(hit);
        if self.report_pointer_over(over, x, y, pressed) {
            changed = true;
        }

        let target = if !self.doc.input.pointer_capture.is_null() {
            self.doc.input.pointer_capture
        } else {
            hit
        };
        let listening = self.nearest_pointer_node(target);
        let in_press = self.pointer_down && pressed;
        if self.send_pointer_stream_event("pointermove", listening, in_press, x, y, if pressed { 1 } else { 0 }) {
            changed = true;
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

    fn report_pointer_over(&mut self, over: *mut Node, x: f32, y: f32, pressed: bool) -> bool {
        if over as usize == self.pointer_over {
            return false;
        }
        self.pointer_over = over as usize;
        let payload = self.pointer_event_value(x, y, if pressed { 1 } else { 0 });
        match &self.runtime {
            Some(rt) => rt.dispatch_event(over, "pointerover", 1.0, Some(&payload)),
            None => false,
        }
    }

    fn dispatch_wheel(&mut self, hit: *mut Node, x: f32, y: f32, delta_x: f32, delta_y: f32) -> bool {
        let Some(rt) = &self.runtime else { return false };
        let mut cur = hit;
        while !cur.is_null() {
            if (unsafe { (*cur).handlers } & HANDLER_WHEEL) != 0 {
                let (sx, sy) = if self.doc.root.is_null() {
                    (0.0, 0.0)
                } else {
                    unsafe { ((*self.doc.root).scroll_x, (*self.doc.root).scroll_y) }
                };
                let payload = JsiValue::Object(vec![
                    ("deltaX".to_owned(), JsiValue::Number(delta_x as f64)),
                    ("deltaY".to_owned(), JsiValue::Number(delta_y as f64)),
                    ("deltaZ".to_owned(), JsiValue::Number(0.0)),
                    ("deltaMode".to_owned(), JsiValue::Number(0.0)),
                    ("clientX".to_owned(), JsiValue::Number(x as f64)),
                    ("clientY".to_owned(), JsiValue::Number(y as f64)),
                    ("pageX".to_owned(), JsiValue::Number((x + sx) as f64)),
                    ("pageY".to_owned(), JsiValue::Number((y + sy) as f64)),
                    ("x".to_owned(), JsiValue::Number(x as f64)),
                    ("y".to_owned(), JsiValue::Number(y as f64)),
                    ("buttons".to_owned(), JsiValue::Number(0.0)),
                    ("cancelable".to_owned(), JsiValue::Bool(true)),
                ]);
                return (rt.dispatch_event_flags(cur, "wheel", 0.0, Some(&payload)) & 2) != 0;
            }
            if self.doc.overlays.is_modal(cur) {
                break;
            }
            cur = unsafe { (*cur).parent };
        }
        false
    }

    /// The mouse left the host's area: `:hover` clears and the pointer is over no node.
    pub fn handle_pointer_exit(&mut self, x: f32, y: f32) -> bool {
        let prev_hover = self.doc.input.hovered;
        unsafe { self.doc.input.set_hover(std::ptr::null_mut()) };
        let mut changed = !prev_hover.is_null();
        if self.report_pointer_over(std::ptr::null_mut(), x, y, false) {
            changed = true;
        }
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

    /// Route a pointer-up at logical `(x, y)`.
    pub fn handle_pointer_up(&mut self, x: f32, y: f32) -> bool {
        // The release ends the press it belongs to: a node that captured the pointer hears it
        // wherever the mouse is.
        let in_press = self.pointer_down;
        self.pointer_down = false;
        self.touch_action_lock = 0;
        let hit = unsafe { self.hit_test_desktop(x, y) };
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
        if changed {
            self.commit_current();
        }
        changed
    }

    /// What a click at logical `(x, y)` reaches. Hit-testing only: nothing changes.
    pub(super) fn click_route(&self, x: f32, y: f32) -> ClickRoute {
        let has_modal = self.doc.has_modal();
        let inside = |f: Frame| x >= f.x && y >= f.y && x <= f.x + f.w && y <= f.y + f.h;

        if !has_modal {
            if let Some(sheet) = unsafe { find_open_sheet_node(&self.doc) } {
                let vp = Frame {
                    x: 0.0,
                    y: 0.0,
                    w: self.doc.viewport_w,
                    h: self.doc.viewport_h,
                };
                let sb = unsafe { compute_sheet_bounds(sheet, vp) };
                if !inside(sb) {
                    return ClickRoute::DismissSheet(sheet);
                }
                return ClickRoute::Node {
                    hit: unsafe { Self::hit_test_sheet_descendant(sheet, x - sb.x, y - sb.y) },
                    light_dismiss: None,
                };
            }

            let (headers, tabbars) = unsafe { collect_chrome_from_doc(&self.doc) };

            for hdr in headers {
                for item in hdr.left_items.into_iter().chain(hdr.right_items.into_iter()) {
                    if !item.disabled && inside(item.hit_bounds) {
                        return ClickRoute::Chrome(ChromeInvoke::header_item(hdr.node_ptr, item.id));
                    }
                }
            }

            for tb in tabbars {
                for item in tb.items {
                    if !item.disabled && inside(item.hit_bounds) {
                        return ClickRoute::Chrome(ChromeInvoke::tab(tb.node_ptr, item.id));
                    }
                }
            }
        }

        let hit = unsafe { self.hit_test_desktop(x, y) };
        // A press outside the top light-dismiss popover (and outside the element that showed it)
        // closes it, and goes on to what is under it, as on the web.
        let light_dismiss = unsafe { self.doc.light_dismiss_target(hit) };
        ClickRoute::Node { hit, light_dismiss }
    }

    /// Route a mouse click at logical `(x, y)`.
    pub fn handle_click(&mut self, x: f32, y: f32) -> bool {
        // A click with no press before it (a host that reports only clicks) moves focus itself.
        let move_focus = !std::mem::take(&mut self.focus_decided_by_press);
        match self.click_route(x, y) {
            ClickRoute::DismissSheet(sheet) => {
                unsafe { self.doc.set_attr(sheet, "open", None) };
                if let Some(rt) = &self.runtime {
                    rt.dispatch_event(sheet, "dismiss", 0.0, None);
                }
                self.commit_current();
                true
            }
            ClickRoute::Chrome(invoke) => self.dispatch_chrome_invoke(invoke),
            ClickRoute::Node { hit, light_dismiss } => {
                if let Some(popover) = light_dismiss {
                    unsafe { self.doc.hide_overlay(popover) };
                    if let Some(rt) = &self.runtime {
                        rt.dispatch_event(popover, "dismiss", 0.0, None);
                    }
                    self.commit_current();
                    // What was under the press is still there unless closing the popover
                    // removed it.
                    let live = !hit.is_null()
                        && !unsafe { find_live_node(self.doc.root, |n| std::ptr::eq(n, hit)) }
                            .is_null();
                    if !live {
                        return true;
                    }
                    self.dispatch_click_on_hit(hit, x, y, move_focus);
                    return true;
                }
                self.dispatch_click_on_hit(hit, x, y, move_focus)
            }
        }
    }

    fn dispatch_click_on_hit(&mut self, hit: *mut Node, x: f32, y: f32, move_focus: bool) -> bool {
        if hit.is_null() {
            if move_focus {
                self.set_focus_with_events(std::ptr::null_mut(), false);
            }
            return false;
        }
        if move_focus {
            let focus_target = unsafe { self.nearest_focusable_ancestor(hit) };
            if !focus_target.is_null() {
                self.set_focus_with_events(focus_target, false);
                if unsafe { Self::is_text_control(focus_target) } {
                    self.place_caret_at_point_on_node(focus_target, x, y, false, 1);
                }
            } else {
                self.set_focus_with_events(std::ptr::null_mut(), false);
            }
        }
        unsafe {
            if let Some(ctrl) = &mut (*hit).control {
                if !ctrl.disabled
                    && matches!(ctrl.kind, ControlKind::Checkbox | ControlKind::Radio | ControlKind::Toggle)
                {
                    let next = match ctrl.kind {
                        ControlKind::Radio => true,
                        _ => !ctrl.checked,
                    };
                    if ctrl.checked != next {
                        ctrl.checked = next;
                        mark_dirty(hit, DIRTY_CONTROL | DIRTY_A11Y);
                        if let Some(rt) = &self.runtime {
                            let s = JsiValue::String(if next { "true" } else { "false" }.to_owned());
                            rt.dispatch_event(hit, "change", if next { 1.0 } else { 0.0 }, Some(&s));
                        }
                    }
                }
            }
        }
        let mut cur = hit;
        while !cur.is_null() {
            let mask = unsafe { (*cur).handlers };
            if (mask & HANDLER_PRESS) != 0 {
                if let Some(rt) = &self.runtime {
                    let ok = rt.dispatch_event(cur, "press", 0.0, None);
                    self.commit_current();
                    return ok;
                }
                return false;
            }
            if self.doc.overlays.is_modal(cur) {
                break;
            }
            cur = unsafe { (*cur).parent };
        }
        self.commit_current();
        false
    }

    /// Route a scroll wheel delta at `(x, y)` to the nearest ancestor `List` or `ScrollView`.
    pub fn handle_scroll(&mut self, x: f32, y: f32, delta_x: f32, delta_y: f32) -> bool {
        let Some((delta_x, delta_y)) =
            filter_scroll_for_touch_action(self.pointer_down, self.touch_action_lock, delta_x, delta_y)
        else {
            return false;
        };

        let mut cur = unsafe { self.hit_test_desktop(x, y) };

        if let Some(top_modal) = self.doc.overlays.top_modal() {
            if cur == top_modal && !unsafe { Self::is_point_inside_top_layer_frame(top_modal, x, y) } {
                return false;
            }
        }

        if self.dispatch_wheel(cur, x, y, delta_x, delta_y) {
            self.commit_current();
            return true;
        }

        while !cur.is_null() {
            if self.scroll_container_by(cur, delta_x, delta_y) {
                return true;
            }
            if self.doc.overlays.is_modal(cur) {
                break;
            }
            cur = unsafe { (*cur).parent };
        }
        self.scroll_page_by(delta_y)
    }

    /// Scroll one `List` or `ScrollView` by a delta, within what it has. `true` when it took the
    /// scroll: a list always does, a scroll view when it moved.
    pub(super) fn scroll_container_by(&mut self, cur: *mut Node, delta_x: f32, delta_y: f32) -> bool {
        let vk = unsafe { (*cur).effective_view_kind() };
        if vk == VIEW_KIND_LIST {
            let key = cur as usize;
            let frame = unsafe { (*cur).applied.frame.unwrap_or_default() };
            let events = if let Some(vl) = self.virtual_lists.get_mut(&key) {
                let vp_len = if vl.horizontal { frame.w } else { frame.h };
                let delta = if vl.horizontal { delta_x } else { delta_y };
                let events = vl.scroll_by(delta, vp_len);
                let (sx, sy) = if vl.horizontal { (vl.scroll_offset, 0.0) } else { (0.0, vl.scroll_offset) };
                unsafe {
                    self.doc.set_scroll_offset(cur, sx, sy);
                    let slots = (*cur).children.clone();
                    for (i, slot) in slots.into_iter().enumerate() {
                        let row = vl.slot_to_row.get(i).copied().flatten().and_then(|r| u32::try_from(r).ok());
                        self.doc.set_list_slot_row(slot, row);
                    }
                }
                events
            } else {
                Vec::new()
            };
            if let Some(rt) = &self.runtime {
                for ev in events {
                    match ev {
                        SlotEvent::Bind { slot_index, row_pos } => {
                            let packed = (slot_index as f64) * 16777216.0 + (row_pos as f64);
                            rt.dispatch_event(cur, "bind", packed, None);
                        }
                        SlotEvent::Unbind { slot_index } => {
                            rt.dispatch_event(cur, "unbind", slot_index as f64, None);
                        }
                    }
                }
            }
            self.commit_current();
            return true;
        }
        if vk == VIEW_KIND_SCROLL {
            let (_, (max_x, max_y)) = unsafe { self.doc.node_scroll_metrics(cur) };
            let (cur_x, cur_y) = unsafe { ((*cur).scroll_x, (*cur).scroll_y) };
            let next_x = (cur_x + delta_x).clamp(0.0, max_x.max(0.0));
            let next_y = (cur_y + delta_y).clamp(0.0, max_y.max(0.0));
            if next_x != cur_x || next_y != cur_y {
                unsafe { self.doc.set_scroll_offset(cur, next_x, next_y) };
                if let Some(rt) = &self.runtime {
                    let payload = JsiValue::Object(vec![
                        ("x".to_owned(), JsiValue::Number(next_x as f64)),
                        ("y".to_owned(), JsiValue::Number(next_y as f64)),
                    ]);
                    rt.dispatch_event(cur, "scroll", next_y as f64, Some(&payload));
                }
                self.commit_current();
                return true;
            }
        }
        false
    }

    /// Scroll the page by a delta, within what it has. `true` when it moved.
    pub(super) fn scroll_page_by(&mut self, delta_y: f32) -> bool {
        if unsafe { self.doc.root_scroll_locked() } {
            return false;
        }

        let root = self.doc.root;
        if !root.is_null() {
            let content_h = unsafe { self.doc.content_height() };
            let max_y = (content_h - self.doc.viewport_h).max(0.0);
            if max_y > 0.5 {
                let prev_y = unsafe { (*root).scroll_y };
                let next_y = (prev_y + delta_y).clamp(0.0, max_y);
                if (next_y - prev_y).abs() > 0.01 {
                    unsafe { self.doc.set_scroll_offset(root, 0.0, next_y) };
                    self.notify_page_scroll(next_y);
                    return true;
                }
            }
        }
        false
    }

    pub(super) fn notify_page_scroll(&mut self, y: f32) {
        if let Some(rt) = &self.runtime {
            let payload = JsiValue::Object(vec![
                ("y".to_owned(), JsiValue::Number(y as f64)),
                ("height".to_owned(), JsiValue::Number(self.doc.viewport_h as f64)),
            ]);
            rt.dispatch_host_event("scroll", &payload);
        }
        self.emit_visual_viewport();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn css_cursor_to_style_maps_standard_values_and_text_default() {
        assert_eq!(css_cursor_to_style(0, false), None);
        assert_eq!(css_cursor_to_style(1, false), Some(CursorStyle::PointingHand));
        assert_eq!(css_cursor_to_style(2, false), Some(CursorStyle::IBeam));
        assert_eq!(css_cursor_to_style(4, false), Some(CursorStyle::Arrow));
        assert_eq!(css_cursor_to_style(4, true), Some(CursorStyle::IBeam));
        assert_eq!(css_cursor_to_style(8, false), Some(CursorStyle::ResizeLeftRight));
    }

    #[test]
    fn mouse_pointer_fields_name_the_button_and_place_the_page_point() {
        let field = |fields: &[(String, JsiValue)], name: &str| {
            fields.iter().find(|(key, _)| key == name).map(|(_, value)| match value {
                JsiValue::Number(n) => n.to_string(),
                JsiValue::String(s) => s.clone(),
                _ => String::new(),
            })
        };
        // A press of the secondary button, with the page scrolled 120 down.
        let fields = mouse_pointer_fields(10.0, 20.0, (0.0, 120.0), SECONDARY_BUTTON, SECONDARY_BUTTONS);
        assert_eq!(field(&fields, "button").as_deref(), Some("2"));
        assert_eq!(field(&fields, "buttons").as_deref(), Some("2"));
        assert_eq!(field(&fields, "clientY").as_deref(), Some("20"));
        assert_eq!(field(&fields, "pageY").as_deref(), Some("140"));
        assert_eq!(field(&fields, "pointerType").as_deref(), Some("mouse"));
        // The primary button held during a move.
        let fields = mouse_pointer_fields(10.0, 20.0, (0.0, 0.0), 0, 1);
        assert_eq!(field(&fields, "button").as_deref(), Some("0"));
        assert_eq!(field(&fields, "buttons").as_deref(), Some("1"));
    }

    #[test]
    fn filter_scroll_for_touch_action_enforces_locks_only_while_pressed() {
        // Not pressed -> passes through unchanged
        assert_eq!(filter_scroll_for_touch_action(false, 1, 10.0, 20.0), Some((10.0, 20.0)));
        // Pressed + none -> blocked
        assert_eq!(filter_scroll_for_touch_action(true, 1, 10.0, 20.0), None);
        // Pressed + pan-x -> zeroes Y, rejects pure Y scroll
        assert_eq!(filter_scroll_for_touch_action(true, 2, 10.0, 20.0), Some((10.0, 0.0)));
        assert_eq!(filter_scroll_for_touch_action(true, 2, 0.0, 20.0), None);
        // Pressed + pan-y -> zeroes X, rejects pure X scroll
        assert_eq!(filter_scroll_for_touch_action(true, 3, 10.0, 20.0), Some((0.0, 20.0)));
        assert_eq!(filter_scroll_for_touch_action(true, 3, 10.0, 0.0), None);
    }
}

#[cfg(test)]
mod light_dismiss_tests {
    use bake_core::style_keys::HANDLER_PRESS;
    use bake_core::tags::Tag;

    use crate::host::BakeDesktopHost;

    #[test]
    fn a_press_outside_an_open_popover_closes_it_and_reaches_what_is_under_it() {
        let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
        host.load_stylesheet(
            "body { margin: 0 } .count { display: block; width: 100px; height: 40px } \
             .menu { width: 100px; height: 100px }",
        );
        let js = format!(
            r#"
            var root = __bn.root();
            var count = __bn.create({button});
            __bn.className(count, "count");
            __bn.handlers(count, {press});
            __bn.insert(root, count, null);
            var menu = __bn.create({div});
            __bn.className(menu, "menu");
            __bn.attr(menu, "popover", "auto");
            __bn.insert(root, menu, null);
            globalThis.__bnDispatch = function(key, type, payload, extra) {{
                if (type === "press" || type === "dismiss")
                    console.log("ev=" + type + "@" + (key === __bn.key(count) ? "count" : "menu"));
                return 1;
            }};
            __bn.commit();
            __bn.showPopover(menu, true);
            __bn.commit();
            "#,
            button = Tag::Button as u32,
            div = Tag::Div as u32,
            press = HANDLER_PRESS,
        );
        host.boot_hermes_and_eval(js.as_bytes(), "light_dismiss.js")
            .expect("eval");
        host.build_scene(320.0, 480.0, 1.0);
        assert_eq!(host.doc.overlays.entries.len(), 1, "the menu is open");

        assert!(host.handle_click(20.0, 20.0));
        let events: Vec<&str> = host
            .logs()
            .iter()
            .filter_map(|(_, m)| m.strip_prefix("ev="))
            .collect();
        assert_eq!(events, ["dismiss@menu", "press@count"]);
        assert!(host.doc.overlays.entries.is_empty(), "the menu closed");
    }

    #[test]
    fn a_press_on_the_element_that_showed_the_popover_reaches_it_without_a_light_dismiss() {
        let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
        host.load_stylesheet(
            "body { margin: 0 } .anchor { display: block; width: 100px; height: 40px } \
             .trigger { display: block; width: 100px; height: 40px } \
             .other { display: block; width: 100px; height: 40px } \
             .menu { width: 100px; height: 100px }",
        );
        // The menu is shown with its trigger's anchor (the trigger's parent) as the source, as
        // `showPopover({ source })` does.
        let js = format!(
            r#"
            var root = __bn.root();
            var anchor = __bn.create({div});
            __bn.className(anchor, "anchor");
            __bn.insert(root, anchor, null);
            var trigger = __bn.create({button});
            __bn.className(trigger, "trigger");
            __bn.handlers(trigger, {press});
            __bn.insert(anchor, trigger, null);
            var other = __bn.create({button});
            __bn.className(other, "other");
            __bn.handlers(other, {press});
            __bn.insert(root, other, null);
            var menu = __bn.create({div});
            __bn.className(menu, "menu");
            __bn.attr(menu, "popover", "auto");
            __bn.insert(root, menu, null);
            globalThis.__bnDispatch = function(key, type, payload, extra) {{
                if (type === "press" || type === "dismiss")
                    console.log("ev=" + type + "@" + (key === __bn.key(trigger) ? "trigger"
                        : key === __bn.key(other) ? "other" : "menu"));
                return 1;
            }};
            __bn.commit();
            __bn.showPopover(menu, true, anchor);
            __bn.commit();
            "#,
            button = Tag::Button as u32,
            div = Tag::Div as u32,
            press = HANDLER_PRESS,
        );
        host.boot_hermes_and_eval(js.as_bytes(), "light_dismiss_source.js")
            .expect("eval");
        host.build_scene(320.0, 480.0, 1.0);
        assert_eq!(host.doc.overlays.entries.len(), 1, "the menu is open");

        // On the trigger: its own handler hears the press, the menu stays for it to toggle.
        assert!(host.handle_click(20.0, 20.0));
        assert_eq!(host.doc.overlays.entries.len(), 1, "the menu is still open");
        // Elsewhere: the light dismiss closes it first.
        assert!(host.handle_click(20.0, 60.0));
        let events: Vec<&str> = host
            .logs()
            .iter()
            .filter_map(|(_, m)| m.strip_prefix("ev="))
            .collect();
        assert_eq!(events, ["press@trigger", "dismiss@menu", "press@other"]);
        assert!(host.doc.overlays.entries.is_empty(), "the menu closed");
    }
}
