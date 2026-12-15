//! Dynamic Objective-C `BakeA11yElement` subclass (`NSAccessibility` methods) and recursive tree
//! builder turning `DesktopA11yNode` into live `BakeA11yElement` instances.

use std::ffi::{CStr, c_char, c_void};
use std::sync::OnceLock;

use objc::declare::ClassDecl;
use objc::runtime::{BOOL, Class, NO, Object, Sel, YES};
use objc::{class, msg_send, sel, sel_impl};

use super::mapping::{
    AxValueKind, exposes_ax_title, format_range_value, is_leaf_control_role,
    is_meaningful_mac_node, mac_ax_role, mac_ax_selected, mac_ax_subrole, mac_label_and_value,
    mac_role_description, point_in_frame, press_action_for, resolve_ax_value, step_range_value,
    supports_show_menu,
};
use super::objc_ffi::{
    AxElementData, NSAccessibilityRoleDescription, NSPoint, NSRect, ns_string,
    screen_point_to_view_top_left, view_rect_to_screen,
};
use crate::a11y::DesktopA11yNode;
use crate::host::DesktopHostHandle;

pub(super) fn bake_a11y_element_class() -> &'static Class {
    static CLS: OnceLock<&'static Class> = OnceLock::new();
    CLS.get_or_init(|| unsafe {
        let mut decl = ClassDecl::new("BakeA11yElement", class!(NSObject))
            .expect("register BakeA11yElement");
        decl.add_ivar::<*mut c_void>("_data");

        extern "C" fn dealloc(this: &mut Object, _sel: Sel) {
            unsafe {
                let raw: *mut c_void = *this.get_ivar("_data");
                if !raw.is_null() {
                    let data = Box::from_raw(raw as *mut AxElementData);
                    for child in data.children {
                        if child != 0 {
                            let _: () = msg_send![child as *mut Object, release];
                        }
                    }
                    this.set_ivar("_data", std::ptr::null_mut::<c_void>());
                }
                let _: () = msg_send![super(this, class!(NSObject)), dealloc];
            }
        }

        unsafe fn get_data(this: &Object) -> Option<&AxElementData> {
            let raw: *mut c_void = *this.get_ivar("_data");
            if raw.is_null() {
                None
            } else {
                Some(&*(raw as *const AxElementData))
            }
        }

        extern "C" fn is_a11y_element(_this: &Object, _sel: Sel) -> BOOL {
            YES
        }

        extern "C" fn ax_role(this: &Object, _sel: Sel) -> *mut Object {
            unsafe {
                let role = get_data(this).map_or("AXGroup", |d| mac_ax_role(d.role));
                ns_string(role)
            }
        }

        extern "C" fn ax_subrole(this: &Object, _sel: Sel) -> *mut Object {
            unsafe {
                let Some(d) = get_data(this) else {
                    return std::ptr::null_mut();
                };
                match mac_ax_subrole(d.role) {
                    Some(sr) => ns_string(sr),
                    None => std::ptr::null_mut(),
                }
            }
        }

        extern "C" fn ax_role_description(this: &Object, _sel: Sel) -> *mut Object {
            unsafe {
                let Some(d) = get_data(this) else {
                    return std::ptr::null_mut();
                };
                if let Some(words) = mac_role_description(d.role, d.pressed) {
                    return ns_string(words);
                }
                let subrole = match mac_ax_subrole(d.role) {
                    Some(sr) => ns_string(sr),
                    None => std::ptr::null_mut(),
                };
                NSAccessibilityRoleDescription(ns_string(mac_ax_role(d.role)), subrole)
            }
        }

        extern "C" fn ax_title(this: &Object, _sel: Sel) -> *mut Object {
            unsafe {
                let Some(d) = get_data(this) else {
                    return std::ptr::null_mut();
                };
                if !d.label.is_empty() && exposes_ax_title(d.role) {
                    ns_string(&d.label)
                } else {
                    std::ptr::null_mut()
                }
            }
        }

        extern "C" fn ax_label(this: &Object, _sel: Sel) -> *mut Object {
            unsafe {
                let Some(d) = get_data(this) else {
                    return std::ptr::null_mut();
                };
                if d.label.is_empty() {
                    std::ptr::null_mut()
                } else {
                    ns_string(&d.label)
                }
            }
        }

        extern "C" fn ax_identifier(this: &Object, _sel: Sel) -> *mut Object {
            unsafe {
                let Some(d) = get_data(this) else {
                    return std::ptr::null_mut();
                };
                if d.test_id.is_empty() {
                    std::ptr::null_mut()
                } else {
                    ns_string(&d.test_id)
                }
            }
        }

        extern "C" fn ax_value(this: &Object, _sel: Sel) -> *mut Object {
            unsafe {
                let Some(d) = get_data(this) else {
                    return std::ptr::null_mut();
                };
                match resolve_ax_value(
                    d.role,
                    &d.label,
                    &d.value,
                    d.heading_level,
                    d.checked,
                    d.checked_mixed,
                    d.pressed,
                    d.range_now,
                ) {
                    AxValueKind::None => std::ptr::null_mut(),
                    AxValueKind::Str(s) => ns_string(s),
                    AxValueKind::Int(v) => msg_send![class!(NSNumber), numberWithLongLong: v],
                    AxValueKind::Float(v) => msg_send![class!(NSNumber), numberWithDouble: v],
                }
            }
        }

        extern "C" fn ax_value_description(this: &Object, _sel: Sel) -> *mut Object {
            unsafe {
                let Some(d) = get_data(this) else {
                    return std::ptr::null_mut();
                };
                if d.value_text.is_empty() {
                    std::ptr::null_mut()
                } else {
                    ns_string(&d.value_text)
                }
            }
        }

        extern "C" fn ax_min_value(this: &Object, _sel: Sel) -> *mut Object {
            unsafe {
                match get_data(this).and_then(|d| d.range_min) {
                    Some(min) => msg_send![class!(NSNumber), numberWithDouble: min],
                    None => std::ptr::null_mut(),
                }
            }
        }

        extern "C" fn ax_max_value(this: &Object, _sel: Sel) -> *mut Object {
            unsafe {
                match get_data(this).and_then(|d| d.range_max) {
                    Some(max) => msg_send![class!(NSNumber), numberWithDouble: max],
                    None => std::ptr::null_mut(),
                }
            }
        }

        extern "C" fn ax_help(this: &Object, _sel: Sel) -> *mut Object {
            unsafe {
                let Some(d) = get_data(this) else {
                    return std::ptr::null_mut();
                };
                if d.hint.is_empty() {
                    std::ptr::null_mut()
                } else {
                    ns_string(&d.hint)
                }
            }
        }

        extern "C" fn ax_enabled(this: &Object, _sel: Sel) -> BOOL {
            unsafe { if get_data(this).is_some_and(|d| d.disabled) { NO } else { YES } }
        }

        extern "C" fn ax_focused(this: &Object, _sel: Sel) -> BOOL {
            unsafe { if get_data(this).is_some_and(|d| d.focused) { YES } else { NO } }
        }

        extern "C" fn ax_selected(this: &Object, _sel: Sel) -> BOOL {
            unsafe {
                if get_data(this).is_some_and(|d| mac_ax_selected(d.role, d.selected, d.pressed)) {
                    YES
                } else {
                    NO
                }
            }
        }

        extern "C" fn ax_expanded(this: &Object, _sel: Sel) -> BOOL {
            unsafe {
                if get_data(this).is_some_and(|d| d.expanded == Some(true)) {
                    YES
                } else {
                    NO
                }
            }
        }

        extern "C" fn ax_modal(this: &Object, _sel: Sel) -> BOOL {
            unsafe {
                if get_data(this)
                    .is_some_and(|d| d.modal || matches!(d.role, "dialog" | "alertdialog"))
                {
                    YES
                } else {
                    NO
                }
            }
        }

        extern "C" fn ax_required(this: &Object, _sel: Sel) -> BOOL {
            unsafe { if get_data(this).is_some_and(|d| d.required) { YES } else { NO } }
        }

        extern "C" fn ax_set_focused(this: &Object, _sel: Sel, focused: BOOL) {
            unsafe {
                if focused == YES {
                    if let Some(d) = get_data(this) {
                        if !d.disabled {
                            d.host_handle
                                .perform_a11y_action(d.node_key, "focus", None);
                        }
                    }
                }
            }
        }

        extern "C" fn ax_set_value(this: &Object, _sel: Sel, val: *mut Object) {
            unsafe {
                let Some(d) = get_data(this) else { return };
                if d.disabled || val.is_null() {
                    return;
                }
                match d.role {
                    "textbox" | "searchbox" | "combobox" => {
                        let is_str: BOOL = msg_send![val, isKindOfClass: class!(NSString)];
                        if is_str == YES {
                            let utf8: *const c_char = msg_send![val, UTF8String];
                            if !utf8.is_null() {
                                let s = CStr::from_ptr(utf8).to_string_lossy().into_owned();
                                d.host_handle
                                    .perform_a11y_action(d.node_key, "setValue", Some(s));
                            }
                        }
                    }
                    "slider" | "spinbutton" => {
                        let is_num: BOOL = msg_send![val, isKindOfClass: class!(NSNumber)];
                        if is_num == YES {
                            let num: f64 = msg_send![val, doubleValue];
                            d.host_handle.perform_a11y_action(
                                d.node_key,
                                "setValue",
                                Some(format_range_value(num)),
                            );
                            return;
                        }
                        let is_str: BOOL = msg_send![val, isKindOfClass: class!(NSString)];
                        if is_str == YES {
                            let utf8: *const c_char = msg_send![val, UTF8String];
                            if !utf8.is_null() {
                                let s = CStr::from_ptr(utf8).to_string_lossy().into_owned();
                                d.host_handle
                                    .perform_a11y_action(d.node_key, "setValue", Some(s));
                            }
                        }
                    }
                    _ => {}
                }
            }
        }

        extern "C" fn ax_frame(this: &Object, _sel: Sel) -> NSRect {
            unsafe {
                let Some(d) = get_data(this) else {
                    return NSRect::default();
                };
                view_rect_to_screen(d.ns_view as *mut Object, d.frame)
            }
        }

        extern "C" fn ax_parent(this: &Object, _sel: Sel) -> *mut Object {
            unsafe {
                let Some(d) = get_data(this) else {
                    return std::ptr::null_mut();
                };
                d.parent as *mut Object
            }
        }

        extern "C" fn ax_children(this: &Object, _sel: Sel) -> *mut Object {
            unsafe {
                let Some(d) = get_data(this) else {
                    return msg_send![class!(NSArray), array];
                };
                if d.children.is_empty() {
                    return msg_send![class!(NSArray), array];
                }
                let ptrs: Vec<*mut Object> = d.children.iter().map(|&p| p as *mut Object).collect();
                msg_send![class!(NSArray), arrayWithObjects: ptrs.as_ptr() count: ptrs.len()]
            }
        }

        extern "C" fn ax_perform_press(this: &Object, _sel: Sel) -> BOOL {
            unsafe {
                let Some(d) = get_data(this) else {
                    return NO;
                };
                if d.disabled {
                    return NO;
                }
                let action = press_action_for(d.role, d.pressed);
                d.host_handle.perform_a11y_action(d.node_key, action, None);
                YES
            }
        }

        extern "C" fn ax_perform_show_menu(this: &Object, _sel: Sel) -> BOOL {
            unsafe {
                let Some(d) = get_data(this) else {
                    return NO;
                };
                if d.disabled {
                    return NO;
                }
                if supports_show_menu(d.role, d.has_popup.as_deref(), d.expanded) {
                    d.host_handle
                        .perform_a11y_action(d.node_key, "invoke", None);
                    YES
                } else {
                    NO
                }
            }
        }

        extern "C" fn ax_perform_increment(this: &Object, _sel: Sel) -> BOOL {
            unsafe {
                let Some(d) = get_data(this) else {
                    return NO;
                };
                if d.disabled || !matches!(d.role, "slider" | "spinbutton") {
                    return NO;
                }
                let next = step_range_value(d.range_now, &d.value, d.range_min, d.range_max, 1.0);
                d.host_handle
                    .perform_a11y_action(d.node_key, "setValue", Some(next));
                YES
            }
        }

        extern "C" fn ax_perform_decrement(this: &Object, _sel: Sel) -> BOOL {
            unsafe {
                let Some(d) = get_data(this) else {
                    return NO;
                };
                if d.disabled || !matches!(d.role, "slider" | "spinbutton") {
                    return NO;
                }
                let next = step_range_value(d.range_now, &d.value, d.range_min, d.range_max, -1.0);
                d.host_handle
                    .perform_a11y_action(d.node_key, "setValue", Some(next));
                YES
            }
        }

        extern "C" fn ax_hit_test(this: &Object, _sel: Sel, pt: NSPoint) -> *mut Object {
            unsafe {
                let Some(d) = get_data(this) else {
                    return this as *const Object as *mut Object;
                };
                if let Some((vx, vy)) = screen_point_to_view_top_left(d.ns_view as *mut Object, pt)
                {
                    for &child in d.children.iter().rev() {
                        if let Some(cd) = get_data(&*(child as *const Object)) {
                            if point_in_frame(vx, vy, cd.frame) {
                                let hit: *mut Object =
                                    msg_send![child as *mut Object, accessibilityHitTest: pt];
                                if !hit.is_null() {
                                    return hit;
                                }
                            }
                        }
                    }
                }
                this as *const Object as *mut Object
            }
        }

        decl.add_method(sel!(dealloc), dealloc as extern "C" fn(&mut Object, Sel));
        decl.add_method(
            sel!(isAccessibilityElement),
            is_a11y_element as extern "C" fn(&Object, Sel) -> BOOL,
        );
        decl.add_method(
            sel!(accessibilityRole),
            ax_role as extern "C" fn(&Object, Sel) -> *mut Object,
        );
        decl.add_method(
            sel!(accessibilitySubrole),
            ax_subrole as extern "C" fn(&Object, Sel) -> *mut Object,
        );
        decl.add_method(
            sel!(accessibilityRoleDescription),
            ax_role_description as extern "C" fn(&Object, Sel) -> *mut Object,
        );
        decl.add_method(
            sel!(accessibilityTitle),
            ax_title as extern "C" fn(&Object, Sel) -> *mut Object,
        );
        decl.add_method(
            sel!(accessibilityLabel),
            ax_label as extern "C" fn(&Object, Sel) -> *mut Object,
        );
        decl.add_method(
            sel!(accessibilityIdentifier),
            ax_identifier as extern "C" fn(&Object, Sel) -> *mut Object,
        );
        decl.add_method(
            sel!(accessibilityValue),
            ax_value as extern "C" fn(&Object, Sel) -> *mut Object,
        );
        decl.add_method(
            sel!(accessibilityValueDescription),
            ax_value_description as extern "C" fn(&Object, Sel) -> *mut Object,
        );
        decl.add_method(
            sel!(accessibilityMinValue),
            ax_min_value as extern "C" fn(&Object, Sel) -> *mut Object,
        );
        decl.add_method(
            sel!(accessibilityMaxValue),
            ax_max_value as extern "C" fn(&Object, Sel) -> *mut Object,
        );
        decl.add_method(
            sel!(accessibilityHelp),
            ax_help as extern "C" fn(&Object, Sel) -> *mut Object,
        );
        decl.add_method(
            sel!(isAccessibilityEnabled),
            ax_enabled as extern "C" fn(&Object, Sel) -> BOOL,
        );
        decl.add_method(
            sel!(isAccessibilityFocused),
            ax_focused as extern "C" fn(&Object, Sel) -> BOOL,
        );
        decl.add_method(
            sel!(isAccessibilitySelected),
            ax_selected as extern "C" fn(&Object, Sel) -> BOOL,
        );
        decl.add_method(
            sel!(isAccessibilityExpanded),
            ax_expanded as extern "C" fn(&Object, Sel) -> BOOL,
        );
        decl.add_method(
            sel!(isAccessibilityModal),
            ax_modal as extern "C" fn(&Object, Sel) -> BOOL,
        );
        decl.add_method(
            sel!(isAccessibilityRequired),
            ax_required as extern "C" fn(&Object, Sel) -> BOOL,
        );
        decl.add_method(
            sel!(setAccessibilityFocused:),
            ax_set_focused as extern "C" fn(&Object, Sel, BOOL),
        );
        decl.add_method(
            sel!(setAccessibilityValue:),
            ax_set_value as extern "C" fn(&Object, Sel, *mut Object),
        );
        decl.add_method(
            sel!(accessibilityFrame),
            ax_frame as extern "C" fn(&Object, Sel) -> NSRect,
        );
        decl.add_method(
            sel!(accessibilityParent),
            ax_parent as extern "C" fn(&Object, Sel) -> *mut Object,
        );
        decl.add_method(
            sel!(accessibilityChildren),
            ax_children as extern "C" fn(&Object, Sel) -> *mut Object,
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
        decl.add_method(
            sel!(accessibilityHitTest:),
            ax_hit_test as extern "C" fn(&Object, Sel, NSPoint) -> *mut Object,
        );
        decl.register()
    })
}

pub(super) unsafe fn build_ax_elements(
    node: &DesktopA11yNode,
    ns_view: usize,
    parent: usize,
    y_offset: f32,
    host_handle: &DesktopHostHandle,
    focused_out: &mut usize,
) -> Vec<usize> {
    if !is_meaningful_mac_node(node) {
        let mut flattened = Vec::new();
        for c in &node.children {
            flattened.extend(build_ax_elements(
                c,
                ns_view,
                parent,
                y_offset,
                host_handle,
                focused_out,
            ));
        }
        return flattened;
    }

    let cls = bake_a11y_element_class();
    let obj: *mut Object = msg_send![cls, alloc];
    let obj: *mut Object = msg_send![obj, init];
    let obj_addr = obj as usize;

    let mut child_objs = Vec::new();
    if !is_leaf_control_role(node.role) {
        for c in &node.children {
            child_objs.extend(build_ax_elements(
                c,
                ns_view,
                obj_addr,
                y_offset,
                host_handle,
                focused_out,
            ));
        }
    }

    let mut frame = node.frame;
    frame.y += y_offset;
    if node.focused {
        *focused_out = obj_addr;
    }
    let (label, value) = mac_label_and_value(node);
    let data = Box::new(AxElementData {
        ns_view,
        parent,
        node_key: node.node_key,
        role: node.role,
        label: label.to_owned(),
        value: value.to_owned(),
        value_text: node.value_text.clone(),
        hint: node.hint.clone(),
        test_id: node.test_id.clone(),
        frame,
        disabled: node.disabled,
        focused: node.focused,
        selected: node.selected,
        modal: node.modal,
        required: node.required,
        has_popup: node.has_popup.clone(),
        checked: node.checked,
        checked_mixed: node.checked_mixed,
        pressed: node.pressed,
        expanded: node.expanded,
        heading_level: node.heading_level,
        range_min: node.range_min,
        range_max: node.range_max,
        range_now: node.range_now,
        children: child_objs,
        host_handle: host_handle.clone(),
    });
    (*obj).set_ivar("_data", Box::into_raw(data) as *mut c_void);
    vec![obj_addr]
}
