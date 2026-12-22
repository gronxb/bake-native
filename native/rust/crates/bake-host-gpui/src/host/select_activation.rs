//! Native `<select>` (`ControlKind::Select`) pointer click, keyboard activation (`Space`,
//! `Enter`, `Alt+ArrowDown`/`ArrowUp` to open the native popup menu; `ArrowDown`/`ArrowUp`/`Home`/
//! `End` to step through enabled options), live liveness checks for open menus, and value commit
//! (`input` -> `change`).

#![allow(unsafe_op_in_unsafe_fn)]

use bake_core::controls::{ControlKind, SelectOptions};
use bake_core::node::{DIRTY_A11Y, DIRTY_CONTROL, Node, mark_dirty};
use bake_core::style::Frame;
use bake_core::style_keys::HANDLER_PRESS;
use bake_jsi::JsiValue;

use crate::a11y::{DesktopA11yNode, node_key_of};
use crate::select_menu::{
    OpenSelectIdentity, SelectKeyAction, SelectMenuRequest, classify_select_key,
    parse_select_menu_options, step_select_option, validate_menu_selection,
};

use super::BakeDesktopHost;
use super::handle::KeyDownOutcome;
use super::test_bridge::find_live_node;

fn frame_of(tree: &DesktopA11yNode, key: u64) -> Option<Frame> {
    if tree.node_key == key {
        return Some(tree.frame);
    }
    tree.children.iter().find_map(|c| frame_of(c, key))
}

impl BakeDesktopHost {
    /// Take the pending native select menu request queued by pointer click, keyboard activation,
    /// or accessibility invoke.
    pub fn take_pending_select_menu(&mut self) -> Option<SelectMenuRequest> {
        self.pending_select_menu.take()
    }

    /// Returns `true` when `target` still refers to the same live, attached, enabled
    /// `ControlKind::Select` node in the current document epoch.
    pub fn is_live_enabled_select(&self, target: OpenSelectIdentity) -> bool {
        if target.node_key == 0 || target.document_epoch != self.document_epoch {
            return false;
        }
        let Some(node) = self.live_node(target.layout_id) else {
            return false;
        };
        if node_key_of(node as usize) != target.node_key {
            return false;
        }
        unsafe {
            let n = &*node;
            let Some(ctrl) = n.control.as_ref() else {
                return false;
            };
            ctrl.kind == ControlKind::Select && !n.a11y.disabled && !ctrl.disabled
        }
    }

    /// Returns `true` when an open native select popup menu must be dismissed because its owning
    /// `<select>` control was unmounted, disabled, or replaced by a document reload.
    pub fn should_dismiss_open_select(&self, open: Option<OpenSelectIdentity>) -> bool {
        open.is_some_and(|id| !self.is_live_enabled_select(id))
    }

    /// Drop any queued-but-not-yet-presented select menu request whose owning control is no longer
    /// live and enabled.
    pub(super) fn prune_stale_pending_select_menu(&mut self) {
        if let Some(req) = &self.pending_select_menu
            && !self.is_live_enabled_select(req.identity())
        {
            self.pending_select_menu = None;
        }
    }

    /// Find the nearest live `ControlKind::Select` ancestor (including `target` itself),
    /// stopping at a modal boundary.
    fn find_select_control(&self, mut target: *mut Node) -> Option<*mut Node> {
        while !target.is_null() {
            if unsafe {
                !(*target).removed
                    && (*target)
                        .control
                        .as_ref()
                        .is_some_and(|c| c.kind == ControlKind::Select)
            } {
                if unsafe {
                    !find_live_node(self.doc.root, |n| std::ptr::eq(n, target)).is_null()
                } {
                    return Some(target);
                }
                return None;
            }
            if self.doc.overlays.is_modal(target) {
                break;
            }
            target = unsafe { (*target).parent };
        }
        None
    }

    /// Build a [`SelectMenuRequest`] for an enabled `ControlKind::Select` node.
    fn build_select_menu_request(&self, target: *mut Node) -> Option<SelectMenuRequest> {
        let (node_key, layout_id, current_value, options) = unsafe {
            let node = &*target;
            let ctrl = node.control.as_ref()?;
            if ctrl.kind != ControlKind::Select || node.a11y.disabled || ctrl.disabled {
                return None;
            }
            let payload = node.custom.as_ref()?.payload.as_deref()?;
            let options = parse_select_menu_options(payload, &ctrl.value)?;
            (
                node_key_of(target as usize),
                u64::from(node.layout_id),
                ctrl.value.clone(),
                options,
            )
        };
        let frame = self
            .a11y_tree()
            .and_then(|tree| frame_of(&tree, node_key))
            .unwrap_or_else(|| unsafe { (*target).applied.frame.unwrap_or_default() });
        Some(SelectMenuRequest {
            node_key,
            layout_id,
            document_epoch: self.document_epoch,
            frame,
            current_value,
            options,
        })
    }

    /// Commit a new enabled option value on a live `ControlKind::Select`, marking dirty and
    /// dispatching `input` then `change` (re-checking liveness between events).
    pub(super) fn commit_select_value(&mut self, target: *mut Node, value: &str) -> bool {
        let id = unsafe { u64::from((*target).layout_id) };
        unsafe {
            let node = &mut *target;
            let Some(ctrl) = &mut node.control else {
                return false;
            };
            if ctrl.kind != ControlKind::Select || node.a11y.disabled || ctrl.disabled {
                return false;
            }
            let Some(options) = node
                .custom
                .as_ref()
                .and_then(|c| c.payload.as_deref())
                .and_then(SelectOptions::parse_enabled)
            else {
                return false;
            };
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

    /// Commit an item chosen from a native popup menu snapshot `(picked_value, picked_label)`,
    /// validating that the same `<select>` node is still live, enabled, and still contains an
    /// enabled option matching BOTH `picked_value` and `picked_label` (regardless of index shifts).
    pub fn commit_select_menu_selection(
        &mut self,
        node_key: u64,
        layout_id: u64,
        document_epoch: u64,
        picked_value: &str,
        picked_label: &str,
    ) -> bool {
        let identity = OpenSelectIdentity {
            node_key,
            layout_id,
            document_epoch,
        };
        if !self.is_live_enabled_select(identity) {
            return false;
        }
        let Some(target) = self.live_node(layout_id) else {
            return false;
        };
        if self.doc.input.focused != target {
            self.set_focus_with_events(target, false);
        }
        if !self.is_live_enabled_select(identity) {
            return false;
        }
        let Some(target) = self.live_node(layout_id) else {
            return false;
        };
        let validated = unsafe {
            let node = &*target;
            let Some(ctrl) = node.control.as_ref() else {
                return false;
            };
            let Some(payload) = node.custom.as_ref().and_then(|c| c.payload.as_deref()) else {
                return false;
            };
            let Some(live_options) = parse_select_menu_options(payload, &ctrl.value) else {
                return false;
            };
            validate_menu_selection(&live_options, picked_value, picked_label).map(str::to_owned)
        };
        let Some(valid_value) = validated else {
            return false;
        };
        self.commit_select_value(target, &valid_value)
    }

    /// Activate `target` when it is (or is inside) a `ControlKind::Select`.
    ///
    /// Returns `None` if `target` is not a `<select>` control.
    /// Returns `Some(dirty)` when `target` IS a `<select>`:
    /// - Disabled selects do nothing and return `Some(false)`.
    /// - Enabled selects dispatch `"press"` when a press listener is attached, skip opening if
    ///   `preventDefault()` was called, and otherwise queue [`Self::pending_select_menu`] for the
    ///   attached desktop window presenter.
    pub(super) fn activate_select_control(
        &mut self,
        target: *mut Node,
        keyboard: bool,
    ) -> Option<bool> {
        let select = self.find_select_control(target)?;
        let (id, disabled, has_press) = unsafe {
            let node = &*select;
            let ctrl = node.control.as_ref()?;
            (
                u64::from(node.layout_id),
                node.a11y.disabled || ctrl.disabled,
                (node.handlers & HANDLER_PRESS) != 0,
            )
        };
        if disabled {
            self.commit_current();
            return Some(false);
        }

        if has_press {
            let extra = keyboard.then(|| {
                JsiValue::Object(vec![("detail".to_owned(), JsiValue::Number(0.0))])
            });
            let flags = match &self.runtime {
                Some(rt) => rt.dispatch_event_flags(select, "press", 0.0, extra.as_ref()),
                None => 0,
            };
            let default_prevented = (flags & 2) != 0;
            if default_prevented {
                self.commit_current();
                return Some(true);
            }
        }

        let Some(select) = self.live_node(id) else {
            self.commit_current();
            return Some(true);
        };
        let Some(request) = self.build_select_menu_request(select) else {
            self.commit_current();
            return Some(false);
        };
        self.pending_select_menu = Some(request);
        self.state.host_handle.wake();
        self.commit_current();
        Some(true)
    }

    /// Handle keyboard interaction on a focused `ControlKind::Select`.
    /// Returns `None` if `focused` is not a `<select>` or `norm_key` is not a select key.
    pub(super) fn handle_select_key(
        &mut self,
        focused: *mut Node,
        norm_key: &str,
        alt: bool,
        ctrl: bool,
        meta: bool,
        js_handled: bool,
    ) -> Option<KeyDownOutcome> {
        let (is_select, disabled) = unsafe {
            let node = &*focused;
            let ctrl_state = node.control.as_ref()?;
            (
                ctrl_state.kind == ControlKind::Select,
                node.a11y.disabled || ctrl_state.disabled,
            )
        };
        if !is_select {
            return None;
        }
        let action = classify_select_key(norm_key, alt, ctrl, meta)?;
        if disabled {
            if js_handled {
                self.commit_current();
            }
            return Some(KeyDownOutcome {
                dirty: js_handled,
                stop_propagation: true,
            });
        }
        match action {
            SelectKeyAction::OpenMenu => {
                let opened = self.activate_select_control(focused, true).unwrap_or(false);
                Some(KeyDownOutcome {
                    dirty: opened || js_handled,
                    stop_propagation: true,
                })
            }
            SelectKeyAction::Step(step) => {
                let next_value = unsafe {
                    let node = &*focused;
                    let ctrl_state = node.control.as_ref()?;
                    let payload = node.custom.as_ref()?.payload.as_deref()?;
                    let options = parse_select_menu_options(payload, &ctrl_state.value)?;
                    step_select_option(&options, step).map(str::to_owned)
                };
                let changed = next_value
                    .as_deref()
                    .is_some_and(|val| self.commit_select_value(focused, val));
                if !changed && js_handled {
                    self.commit_current();
                }
                Some(KeyDownOutcome {
                    dirty: changed || js_handled,
                    stop_propagation: true,
                })
            }
        }
    }
}

#[cfg(test)]
#[path = "select_activation_tests.rs"]
mod tests;
