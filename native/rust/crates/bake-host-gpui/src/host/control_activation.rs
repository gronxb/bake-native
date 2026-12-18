//! HTML-ordered activation (`click` -> `input` -> `change`) for checkable and toggleable native
//! controls (`Checkbox`, `Radio`, `Toggle`) shared across mouse click, keyboard activation, and
//! accessibility actions.

#![allow(unsafe_op_in_unsafe_fn)]

use bake_core::controls::ControlKind;
use bake_core::node::{DIRTY_A11Y, DIRTY_CONTROL, Node, mark_dirty};
use bake_jsi::JsiValue;

use super::BakeDesktopHost;
use super::test_bridge::find_live_node;

/// Planned state transition for a user activation on a checkable/toggleable control.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct CheckableActivationPlan {
    pub was_checked: bool,
    pub next_checked: bool,
    pub state_changed: bool,
}

/// Returns whether `kind` participates in HTML checkable/toggleable activation.
pub(super) fn is_checkable_control_kind(kind: ControlKind) -> bool {
    matches!(
        kind,
        ControlKind::Checkbox | ControlKind::Radio | ControlKind::Toggle
    )
}

/// Pure decision helper: returns `None` when `kind` is not checkable/toggleable or is disabled.
/// Radios always transition toward `true`, so an already-checked radio produces
/// `state_changed = false` (fires `press`/`click` without `input`/`change`).
pub(super) fn plan_checkable_activation(
    kind: ControlKind,
    was_checked: bool,
    disabled: bool,
) -> Option<CheckableActivationPlan> {
    if disabled {
        return None;
    }
    match kind {
        ControlKind::Checkbox | ControlKind::Toggle => Some(CheckableActivationPlan {
            was_checked,
            next_checked: !was_checked,
            state_changed: true,
        }),
        ControlKind::Radio => Some(CheckableActivationPlan {
            was_checked,
            next_checked: true,
            state_changed: !was_checked,
        }),
        _ => None,
    }
}

impl BakeDesktopHost {
    /// Attempts to activate `target` as a checkable/toggleable native control (`Checkbox`,
    /// `Radio`, or `Toggle`).
    ///
    /// Returns `None` if `target` is not one of those control kinds (caller should proceed with
    /// normal click/key handling). Returns `Some(dirty)` when `target` IS a checkable control:
    /// - Disabled controls do nothing and return `Some(false)`.
    /// - Enabled controls apply the pre-click toggle, dispatch `"press"` (`click`) FIRST with
    ///   `{ checked: next }` (plus `detail: 0` on keyboard activation), revert the toggle and
    ///   skip `"input"`/`"change"` if `defaultPrevented` (flag bit 2) was set, and otherwise
    ///   dispatch `"input"` then `"change"` whenever `state_changed` is true.
    pub(super) fn activate_checkable_control(
        &mut self,
        target: *mut Node,
        keyboard: bool,
    ) -> Option<bool> {
        let is_live = move |doc_root: *mut Node| -> bool {
            !target.is_null()
                && !unsafe { find_live_node(doc_root, |n| std::ptr::eq(n, target)) }.is_null()
        };
        if !is_live(self.doc.root) {
            return None;
        }
        let (kind, was_checked, disabled, prev_a11y_checked) = unsafe {
            let ctrl = (*target).control.as_ref()?;
            if !is_checkable_control_kind(ctrl.kind) {
                return None;
            }
            (
                ctrl.kind,
                ctrl.checked,
                ctrl.disabled || (*target).a11y.disabled,
                (*target).a11y.checked,
            )
        };
        let Some(plan) = plan_checkable_activation(kind, was_checked, disabled) else {
            return Some(false);
        };

        if plan.state_changed {
            unsafe {
                if let Some(ctrl) = &mut (*target).control {
                    ctrl.checked = plan.next_checked;
                }
                if (*target).a11y.checked.is_some() {
                    (*target).a11y.checked = Some(plan.next_checked);
                }
                mark_dirty(target, DIRTY_CONTROL | DIRTY_A11Y);
            }
        }

        let gen_before = unsafe {
            (*target)
                .control
                .as_ref()
                .map_or(0, |c| c.checked_generation)
        };
        let next_num = if plan.next_checked { 1.0 } else { 0.0 };
        let mut press_fields = vec![("checked".to_owned(), JsiValue::Bool(plan.next_checked))];
        if keyboard {
            press_fields.push(("detail".to_owned(), JsiValue::Number(0.0)));
        }
        let press_extra = JsiValue::Object(press_fields);

        let flags = match &self.runtime {
            Some(rt) => rt.dispatch_event_flags(target, "press", next_num, Some(&press_extra)),
            None => 0,
        };
        let handled = (flags & 1) != 0;
        let default_prevented = (flags & 2) != 0;

        if default_prevented {
            if plan.state_changed && is_live(self.doc.root) {
                let gen_after = unsafe {
                    (*target)
                        .control
                        .as_ref()
                        .map_or(0, |c| c.checked_generation)
                };
                if gen_after == gen_before {
                    unsafe {
                        if let Some(ctrl) = &mut (*target).control {
                            ctrl.checked = plan.was_checked;
                        }
                        (*target).a11y.checked = prev_a11y_checked;
                        mark_dirty(target, DIRTY_CONTROL | DIRTY_A11Y);
                    }
                }
            }
            self.commit_current();
            return Some(true);
        }

        if plan.state_changed && is_live(self.doc.root) {
            let bool_str = JsiValue::String(
                if plan.next_checked { "true" } else { "false" }.to_owned(),
            );
            if let Some(rt) = &self.runtime {
                rt.dispatch_event(target, "input", next_num, Some(&bool_str));
            }
            if is_live(self.doc.root) {
                if let Some(rt) = &self.runtime {
                    rt.dispatch_event(target, "change", next_num, Some(&bool_str));
                }
            }
        }

        self.commit_current();
        Some(handled || plan.state_changed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plan_checkable_activation_matches_html_rules() {
        assert_eq!(
            plan_checkable_activation(ControlKind::Checkbox, false, false),
            Some(CheckableActivationPlan {
                was_checked: false,
                next_checked: true,
                state_changed: true,
            })
        );
        assert_eq!(
            plan_checkable_activation(ControlKind::Checkbox, true, false),
            Some(CheckableActivationPlan {
                was_checked: true,
                next_checked: false,
                state_changed: true,
            })
        );
        assert_eq!(
            plan_checkable_activation(ControlKind::Radio, false, false),
            Some(CheckableActivationPlan {
                was_checked: false,
                next_checked: true,
                state_changed: true,
            })
        );
        assert_eq!(
            plan_checkable_activation(ControlKind::Radio, true, false),
            Some(CheckableActivationPlan {
                was_checked: true,
                next_checked: true,
                state_changed: false,
            })
        );
        assert_eq!(
            plan_checkable_activation(ControlKind::Toggle, false, false),
            Some(CheckableActivationPlan {
                was_checked: false,
                next_checked: true,
                state_changed: true,
            })
        );
        assert_eq!(
            plan_checkable_activation(ControlKind::Checkbox, false, true),
            None
        );
        assert_eq!(
            plan_checkable_activation(ControlKind::Slider, false, false),
            None
        );
    }
}
