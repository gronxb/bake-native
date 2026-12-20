//! AppKit action discovery and command dispatch.
use objc::declare::ClassDecl;
use objc::runtime::{BOOL, NO, Object, Sel, YES};
use objc::{class, msg_send, sel, sel_impl};

use super::element::get_data;
use super::mapping::{
    mac_ax_action_names, mac_scroll_action, press_action_for, step_range_value, supports_show_menu,
};
use super::objc_ffi::{
    NSAccessibilityActionDescription, dispatch_a11y_action, ns_string, ns_string_text,
};

pub(super) unsafe fn register_actions(decl: &mut ClassDecl) {
    extern "C" fn ax_perform_press(this: &Object, _sel: Sel) -> BOOL {
        unsafe {
            if get_data(this).is_some_and(|d| super::select::open(this, d)) {
                return YES;
            }
            let Some((ns_view, host_handle, node_key, action)) =
                get_data(this).filter(|d| !d.disabled).map(|d| {
                    let action = press_action_for(d.role, d.pressed);
                    (d.ns_view, d.host_handle.clone(), d.node_key, action)
                })
            else {
                return NO;
            };
            dispatch_a11y_action(ns_view, &host_handle, node_key, action, None);
            YES
        }
    }

    extern "C" fn ax_perform_show_menu(this: &Object, _sel: Sel) -> BOOL {
        unsafe {
            if get_data(this).is_some_and(|d| super::select::open(this, d)) {
                return YES;
            }
            let Some((ns_view, host_handle, node_key, action)) =
                get_data(this).filter(|d| !d.disabled).map(|d| {
                    // A control that pops a menu up opens it; any other node opens its context
                    // menu, as a secondary click on it does.
                    let action = if supports_show_menu(d.role, d.has_popup.as_deref(), d.expanded) {
                        "invoke"
                    } else {
                        "showMenu"
                    };
                    (d.ns_view, d.host_handle.clone(), d.node_key, action)
                })
            else {
                return NO;
            };
            dispatch_a11y_action(ns_view, &host_handle, node_key, action, None);
            YES
        }
    }

    extern "C" fn ax_perform_increment(this: &Object, _sel: Sel) -> BOOL {
        step(this, 1.0)
    }

    extern "C" fn ax_perform_decrement(this: &Object, _sel: Sel) -> BOOL {
        step(this, -1.0)
    }

    fn step(this: &Object, delta: f64) -> BOOL {
        unsafe {
            let Some((ns_view, host_handle, node_key, next)) = get_data(this)
                .filter(|d| !d.disabled && matches!(d.role, "slider" | "spinbutton"))
                .map(|d| {
                    let next =
                        step_range_value(d.range_now, &d.value, d.range_min, d.range_max, delta);
                    (d.ns_view, d.host_handle.clone(), d.node_key, next)
                })
            else {
                return NO;
            };
            dispatch_a11y_action(ns_view, &host_handle, node_key, "setValue", Some(next));
            YES
        }
    }

    extern "C" fn ax_action_names(this: &Object, _sel: Sel) -> *mut Object {
        unsafe {
            let names = get_data(this)
                .map(|d| mac_ax_action_names(d.role, d.scrolls_x, d.scrolls_y))
                .unwrap_or_default();
            let strings: Vec<*mut Object> = names.iter().map(|name| ns_string(name)).collect();
            msg_send![class!(NSArray), arrayWithObjects: strings.as_ptr() count: strings.len()]
        }
    }

    extern "C" fn ax_action_description(
        _this: &Object,
        _sel: Sel,
        action: *mut Object,
    ) -> *mut Object {
        unsafe {
            // AppKit has words for its own actions; a scroll action is named by itself.
            match ns_string_text(action) {
                Some(name) if mac_scroll_action(&name).is_none() => {
                    NSAccessibilityActionDescription(action)
                }
                _ => action,
            }
        }
    }
    extern "C" fn ax_perform_action(this: &Object, _sel: Sel, action: *mut Object) {
        unsafe {
            let Some(name) = ns_string_text(action) else {
                return;
            };
            let this_ptr = this as *const Object as *mut Object;
            match name.as_str() {
                "AXPress" => {
                    let _: BOOL = msg_send![this_ptr, accessibilityPerformPress];
                }
                "AXShowMenu" => {
                    let _: BOOL = msg_send![this_ptr, accessibilityPerformShowMenu];
                }
                "AXIncrement" => {
                    let _: BOOL = msg_send![this_ptr, accessibilityPerformIncrement];
                }
                "AXDecrement" => {
                    let _: BOOL = msg_send![this_ptr, accessibilityPerformDecrement];
                }
                other => {
                    if let (Some(scroll), Some((ns_view, host_handle, node_key))) = (
                        mac_scroll_action(other),
                        get_data(this).map(|d| (d.ns_view, d.host_handle.clone(), d.node_key)),
                    ) {
                        dispatch_a11y_action(ns_view, &host_handle, node_key, scroll, None);
                    }
                }
            }
        }
    }

    decl.add_method(
        sel!(accessibilityActionNames),
        ax_action_names as extern "C" fn(&Object, Sel) -> *mut Object,
    );
    decl.add_method(
        sel!(accessibilityActionDescription:),
        ax_action_description as extern "C" fn(&Object, Sel, *mut Object) -> *mut Object,
    );
    decl.add_method(
        sel!(accessibilityPerformAction:),
        ax_perform_action as extern "C" fn(&Object, Sel, *mut Object),
    );
    decl.add_method(
        sel!(accessibilityPerformPress),
        ax_perform_press as extern "C" fn(&Object, Sel) -> BOOL,
    );
    decl.add_method(
        sel!(accessibilityPerformShowMenu),
        ax_perform_show_menu as extern "C" fn(&Object, Sel) -> BOOL,
    );
    decl.add_method(
        sel!(accessibilityPerformIncrement),
        ax_perform_increment as extern "C" fn(&Object, Sel) -> BOOL,
    );
    decl.add_method(
        sel!(accessibilityPerformDecrement),
        ax_perform_decrement as extern "C" fn(&Object, Sel) -> BOOL,
    );
}
