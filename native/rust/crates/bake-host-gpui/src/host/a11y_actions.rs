//! Actions assistive technology asks for on a node of the accessibility tree: focus, invoke,
//! toggle, set value and scroll. Each goes down the path the same act of a user takes, so the app
//! hears the events it would hear from a mouse, a wheel or a keyboard.

#![allow(unsafe_op_in_unsafe_fn)]

use bake_core::a11y::{AxRole, effective_role};
use bake_core::controls::{ControlKind, SelectOptions};
use bake_core::node::{DIRTY_A11Y, DIRTY_CONTROL, Node, mark_dirty};
use bake_jsi::JsiValue;

use crate::a11y::{ChromeInvoke, is_chrome_part_key, node_key_of, resolve_chrome_invoke};
use crate::scene::collect_chrome_from_doc;

use crate::text_edit::{TextEditState, utf16_to_utf8_offset};

use super::BakeDesktopHost;
use super::slider_seek::SliderSeek;
use super::test_bridge::find_live_node;

impl BakeDesktopHost {
    #[cfg(target_os = "macos")]
    pub(crate) fn select_payload(&self, key: u64) -> Option<String> {
        unsafe {
            let node = find_live_node(self.doc.root, |n| node_key_of(n as *const Node as usize) == key);
            let n = node.as_ref()?;
            if n.control.as_ref()?.kind != ControlKind::Select {
                return None;
            }
            n.custom.as_ref()?.payload.as_deref().map(str::to_owned)
        }
    }

    /// Perform a semantic accessibility action (`"invoke"`, `"toggle"`, `"focus"`, `"setValue"`,
    /// a page step `"scrollUp"` / `"scrollDown"` / `"scrollLeft"` / `"scrollRight"`, or
    /// `"scrollIntoView"`) on a live node identified by its `node_key` from [`Self::a11y_tree`].
    pub fn a11y_perform_action(
        &mut self,
        node_key: u64,
        action: &str,
        value: Option<&str>,
    ) -> bool {
        // A title, a bar button or a tab of a native header or tab bar: not a node, a part of one.
        // A client that reads a tab as a toggle presses it with `toggle`.
        if is_chrome_part_key(node_key) {
            return matches!(action, "invoke" | "toggle") && self.invoke_chrome_part(node_key);
        }
        let target = unsafe {
            find_live_node(self.doc.root, |n| {
                node_key_of(n as *const Node as usize) == node_key
            })
        };
        if target.is_null() {
            return false;
        }
        // Scrolling shows a node, it does not use it: a disabled one scrolls like any other.
        if let Some(moved) = self.a11y_scroll(target, action) {
            return moved;
        }
        if unsafe {
            (*target).a11y.disabled || (*target).control.as_ref().is_some_and(|c| c.disabled)
        } {
            return false;
        }
        match action {
            "showMenu" => self.a11y_context_menu(target),
            "focus" => {
                self.set_focus_with_events(target, true);
                self.commit_current();
                true
            }
            "setValue" => {
                let text = value.unwrap_or("");
                let id = unsafe { u64::from((*target).layout_id) };
                self.set_focus_with_events(target, false);
                let Some(target) = self.live_node(id) else { return false };
                let ctrl_kind = unsafe { (*target).control.as_ref().map(|c| c.kind) };
                match ctrl_kind {
                    Some(ControlKind::Select) => {
                        let Some(value) = value else { return false };
                        // Focus may have changed the control, its options or its disabled state.
                        unsafe {
                            let node = &mut *target;
                            let Some(ctrl) = &mut node.control else { return false };
                            if node.a11y.disabled || ctrl.disabled {
                                return false;
                            }
                            let Some(options) = node.custom.as_ref()
                                .and_then(|c| c.payload.as_deref())
                                .and_then(SelectOptions::parse_enabled)
                            else { return false };
                            if !options.options.iter().any(|(v, _)| v == value) {
                                return false;
                            }
                            if ctrl.value == value {
                                return true;
                            }
                            value.clone_into(&mut ctrl.value);
                            mark_dirty(target, DIRTY_CONTROL | DIRTY_A11Y);
                        }
                        if let Some(rt) = &self.runtime {
                            let extra = JsiValue::String(value.to_owned());
                            rt.dispatch_event(target, "input", 0.0, Some(&extra));
                            if let Some(node) = self.live_node(id) {
                                rt.dispatch_event(node, "change", 0.0, Some(&extra));
                            }
                        }
                        self.commit_current();
                        true
                    }
                    Some(ControlKind::Slider) => {
                        if let Ok(num) = text.trim().parse::<f64>() {
                            unsafe {
                                if let Some(ctrl) = &mut (*target).control {
                                    let clamped = num.clamp(ctrl.min, ctrl.max);
                                    ctrl.numeric_value = clamped;
                                    let s = if clamped.fract() == 0.0 {
                                        format!("{}", clamped as i64)
                                    } else {
                                        format!("{clamped}")
                                    };
                                    ctrl.value = s.clone();
                                    mark_dirty(target, DIRTY_CONTROL | DIRTY_A11Y);
                                    if let Some(rt) = &self.runtime {
                                        let extra = JsiValue::String(s);
                                        rt.dispatch_event(target, "input", clamped, Some(&extra));
                                        if let Some(node) = self.live_node(id) {
                                            rt.dispatch_event(node, "change", clamped, Some(&extra));
                                        }
                                    }
                                    self.commit_current();
                                    return true;
                                }
                            }
                        }
                        false
                    }
                    None if unsafe { effective_role(target) } == AxRole::Slider => {
                        match text.trim().parse::<f64>() {
                            Ok(num) if num.is_finite() => self.seek_role_slider(target, num),
                            _ => false,
                        }
                    }
                    _ => self.handle_text_input(text),
                }
            }
            // A text field's selection, `"start,end"` in UTF-16 units, and typing over it.
            "setSelection" => self.a11y_set_selection(target, value.unwrap_or("")),
            "replaceSelection" => {
                if !self.focus_text_field(target) {
                    return false;
                }
                self.insert_text_at_cursor(value.unwrap_or(""))
            }
            "toggle" => {
                if self.activate_checkable_control(target, false).is_some() {
                    return true;
                }
                // A menu item, a pressed button or any role that toggles without a native
                // control toggles on a click.
                self.a11y_click(target)
            }
            "invoke" => self.a11y_click(target),
            _ => false,
        }
    }

    /// Focuses `target` when it is a text field, as a click into it would. Returns whether it is one.
    fn focus_text_field(&mut self, target: *mut Node) -> bool {
        if unsafe { !Self::is_text_control(target) } {
            return false;
        }
        let id = unsafe { u64::from((*target).layout_id) };
        if self.doc.input.focused != target {
            self.set_focus_with_events(target, false);
        }
        self.live_node(id) == Some(self.doc.input.focused)
    }

    /// Selects `"start,end"` (UTF-16 units, either order) of a text field, focusing it first.
    fn a11y_set_selection(&mut self, target: *mut Node, range: &str) -> bool {
        let Some((start, end)) = parse_utf16_range(range) else {
            return false;
        };
        if !self.focus_text_field(target) {
            return false;
        }
        let target = self.doc.input.focused;
        let text = unsafe {
            (*target)
                .control
                .as_ref()
                .map(|c| c.value.clone())
                .unwrap_or_default()
        };
        let (anchor, cursor) = (
            utf16_to_utf8_offset(&text, start),
            utf16_to_utf8_offset(&text, end),
        );
        self.text_edits
            .entry(unsafe { u64::from((*target).layout_id) })
            .or_insert_with(|| TextEditState::at_end(&text))
            .set_selection(&text, anchor, cursor);
        self.sync_control_selection(target);
        unsafe { mark_dirty(target, DIRTY_A11Y) };
        self.commit_current();
        true
    }

    /// Invoke a header's bar button or a tab bar's tab: the event a click on it sends.
    fn invoke_chrome_part(&mut self, part_key: u64) -> bool {
        let (headers, tab_bars) = unsafe { collect_chrome_from_doc(&self.doc) };
        match resolve_chrome_invoke(&headers, &tab_bars, part_key) {
            Some(invoke) => self.dispatch_chrome_invoke(invoke),
            None => false,
        }
    }

    /// Send a painted bar's event (`headeritem`, `tabselect`) for one of its items to the bar's
    /// node. A click on the item and assistive technology both take this one path.
    pub(super) fn dispatch_chrome_invoke(&mut self, invoke: ChromeInvoke) -> bool {
        let Some(rt) = &self.runtime else {
            return false;
        };
        let extra = JsiValue::String(invoke.item_id);
        let ok = rt.dispatch_event(
            invoke.node_ptr as *mut Node,
            invoke.event,
            0.0,
            Some(&extra),
        );
        self.commit_current();
        ok
    }

    /// Bring a slider that is only a role to `value` with the keys its user would press, each a
    /// `keydown` and `keyup` on the focused slider. Returns whether the slider's value moved.
    fn seek_role_slider(&mut self, slider: *mut Node, value: f64) -> bool {
        let read = |node: *mut Node| unsafe {
            if (*node).removed {
                return None;
            }
            let a11y = &(*node).a11y;
            Some((a11y.range_now?, a11y.range_min, a11y.range_max))
        };
        let Some((start, min, max)) = read(slider) else {
            return false;
        };
        let id = unsafe { u64::from((*slider).layout_id) };
        let mut seek = SliderSeek::new(value, min, max);
        let mut now = start;
        while let Some(key) = seek.next_key(now) {
            if self.doc.input.focused != slider {
                break;
            }
            self.handle_key_down_full(key.name(), false, false, false, false, None, false);
            self.handle_key_up(key.name(), None);
            match self.live_node(id).and_then(read) {
                Some((after, _, _)) => now = after,
                None => break,
            }
        }
        self.commit_current();
        now != start
    }
}

/// `"start,end"`: two UTF-16 offsets.
fn parse_utf16_range(range: &str) -> Option<(usize, usize)> {
    let (start, end) = range.split_once(',')?;
    Some((start.trim().parse().ok()?, end.trim().parse().ok()?))
}

#[cfg(test)]
#[path = "a11y_actions_tests.rs"]
mod tests;
