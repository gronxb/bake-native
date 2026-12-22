//! Native `<select>` (`ControlKind::Select`) pointer click, keyboard activation (`Space`,
//! `Enter`, `Alt+ArrowDown`/`ArrowUp` to open the native popup menu; `ArrowDown`/`ArrowUp`/`Home`/
//! `End` to step through enabled options), and value commit (`input` -> `change`).

#![allow(unsafe_op_in_unsafe_fn)]

use bake_core::controls::{ControlKind, SelectOptions};
use bake_core::node::{DIRTY_A11Y, DIRTY_CONTROL, Node, mark_dirty};
use bake_core::style::Frame;
use bake_core::style_keys::HANDLER_PRESS;
use bake_jsi::JsiValue;

use crate::a11y::{DesktopA11yNode, node_key_of};
use crate::select_menu::{
    SelectKeyAction, SelectMenuRequest, classify_select_key, parse_select_menu_options,
    step_select_option,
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
        let (node_key, current_value, options) = unsafe {
            let node = &*target;
            let ctrl = node.control.as_ref()?;
            if ctrl.kind != ControlKind::Select || node.a11y.disabled || ctrl.disabled {
                return None;
            }
            let payload = node.custom.as_ref()?.payload.as_deref()?;
            let options = parse_select_menu_options(payload, &ctrl.value)?;
            (
                node_key_of(target as usize),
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
            let Some(ctrl_state) = node.control.as_ref() else {
                return None;
            };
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
mod tests {
    use bake_core::style_keys::{HANDLER_KEY, HANDLER_PRESS};

    use crate::host::BakeDesktopHost;

    fn events(host: &BakeDesktopHost) -> Vec<String> {
        host.logs()
            .iter()
            .filter_map(|(_, m)| m.strip_prefix("ev=").map(str::to_owned))
            .collect()
    }

    fn host_with_select(prevent_key: bool, prevent_press: bool) -> (BakeDesktopHost, u64) {
        let mut host = BakeDesktopHost::new(400.0, 600.0, 1.0);
        host.load_stylesheet(
            "body { margin: 0 } .sel { display: block; width: 160px; height: 36px }",
        );
        let js = format!(
            r#"
            var root = __bn.root();
            var sel = __bn.createCustom({kind});
            __bn.className(sel, "sel");
            __bn.attr(sel, "aria-label", "Color theme");
            __bn.attr(sel, "value", "system");
            __bn.handlers(sel, {handlers});
            __bn.customPayload(sel, JSON.stringify({{
                options: [
                    {{ value: "system", label: "System" }},
                    {{ value: "locked", label: "Locked", disabled: true }},
                    {{ value: "dark", label: "Dark mode" }},
                    {{ value: "light", label: "Light mode" }}
                ],
                value: "system"
            }}));
            __bn.insert(root, sel, null);
            globalThis.__bnDispatch = function(key, type, payload, extra) {{
                if (type === "input" || type === "change") {{
                    console.log("ev=" + type + ":" + extra);
                }} else if (type === "keydown" && {prevent_key}) {{
                    return 3;
                }} else if (type === "press" && {prevent_press}) {{
                    return 3;
                }}
                return 1;
            }};
            __bn.commit();
            "#,
            kind = bake_core::custom_view::CUSTOM_TYPE_SELECT,
            handlers = HANDLER_KEY | if prevent_press { HANDLER_PRESS } else { 0 },
        );
        host.boot_hermes_and_eval(js.as_bytes(), "select_activation.js")
            .expect("eval");
        host.build_scene(400.0, 600.0, 1.0);
        let node = unsafe { (&(*host.doc.root).children)[0] };
        (host, crate::a11y::node_key_of(node as usize))
    }

    #[test]
    fn clicking_enabled_select_focuses_and_queues_popup_menu_request() {
        let (mut host, key) = host_with_select(false, false);
        assert!(host.handle_click(40.0, 18.0));

        let req = host
            .take_pending_select_menu()
            .expect("click should queue select menu");
        assert_eq!(req.node_key, key);
        assert_eq!(req.current_value, "system");
        assert_eq!(req.frame.w, 160.0);
        assert_eq!(req.frame.h, 36.0);
        assert_eq!(req.options.len(), 4);
        assert!(req.options[0].selected);
        assert!(req.options[1].disabled);
        assert_eq!(req.options[2].label, "Dark mode");
        assert!(host.take_pending_select_menu().is_none());
        assert!(!host.doc.input.focused.is_null());
    }

    #[test]
    fn disabled_select_ignores_click_and_keyboard_activation() {
        let (mut host, _key) = host_with_select(false, false);
        let node = unsafe { (&(*host.doc.root).children)[0] };
        unsafe { host.doc.set_attr(node, "disabled", Some("true")) };
        host.commit_current();

        assert!(!host.handle_click(40.0, 18.0));
        assert!(host.take_pending_select_menu().is_none());

        // Even if focused directly, a disabled select refuses keyboard menu open or stepping.
        host.doc.input.focused = node;
        for key in [" ", "Enter", "ArrowDown", "ArrowUp", "Home", "End"] {
            let outcome = host.handle_key_down_outcome(key, false, false, false, false, None, false);
            assert!(outcome.stop_propagation);
            assert!(host.take_pending_select_menu().is_none());
        }
        assert!(events(&host).is_empty());
    }

    #[test]
    fn space_enter_and_alt_arrows_open_menu_while_arrows_home_end_step_enabled_options() {
        let (mut host, key) = host_with_select(false, false);
        // Focus the select via a11y focus.
        assert!(host.a11y_perform_action(key, "focus", None));

        // Space, Enter, Alt+ArrowDown, Alt+ArrowUp all open the popup menu.
        for (k, alt) in [
            (" ", false),
            ("Enter", false),
            ("ArrowDown", true),
            ("ArrowUp", true),
        ] {
            let out = host.handle_key_down_outcome(k, false, false, alt, false, None, false);
            assert!(out.dirty && out.stop_propagation, "key={k} alt={alt}");
            assert_eq!(
                host.take_pending_select_menu().map(|r| r.node_key),
                Some(key),
                "key={k} alt={alt}"
            );
        }

        // Ctrl+ArrowDown is not swallowed by select.
        let _ = host.handle_key_down_outcome("ArrowDown", false, true, false, false, None, false);
        assert!(host.take_pending_select_menu().is_none());
        assert!(events(&host).is_empty());

        // ArrowDown skips disabled "locked" and selects "dark", emitting input then change.
        let out = host.handle_key_down_outcome("ArrowDown", false, false, false, false, None, false);
        assert!(out.dirty && out.stop_propagation);
        assert_eq!(events(&host), ["input:dark", "change:dark"]);

        // End jumps to "light".
        let before = events(&host).len();
        host.handle_key_down("End", false);
        assert_eq!(&events(&host)[before..], ["input:light", "change:light"]);

        // ArrowDown at end is a no-op (no duplicate input/change).
        let before = events(&host).len();
        host.handle_key_down("ArrowDown", false);
        assert!(events(&host)[before..].is_empty());

        // ArrowUp moves back to "dark".
        host.handle_key_down("ArrowUp", false);
        assert_eq!(&events(&host)[before..], ["input:dark", "change:dark"]);

        // Home jumps back to "system".
        let before = events(&host).len();
        host.handle_key_down("Home", false);
        assert_eq!(&events(&host)[before..], ["input:system", "change:system"]);
    }

    #[test]
    fn prevent_default_on_keydown_or_press_suppresses_select_menu_and_stepping() {
        let (mut host, key) = host_with_select(true, false);
        assert!(host.a11y_perform_action(key, "focus", None));
        host.handle_key_down(" ", false);
        host.handle_key_down("ArrowDown", false);
        assert!(host.take_pending_select_menu().is_none());
        assert!(events(&host).is_empty());

        let (mut host, _key) = host_with_select(false, true);
        assert!(host.handle_click(40.0, 18.0));
        assert!(host.take_pending_select_menu().is_none());
    }

    #[test]
    fn a11y_invoke_on_select_queues_popup_menu_request() {
        let (mut host, key) = host_with_select(false, false);
        assert!(host.a11y_perform_action(key, "invoke", None));
        assert_eq!(
            host.take_pending_select_menu().map(|r| r.node_key),
            Some(key)
        );
    }
}
