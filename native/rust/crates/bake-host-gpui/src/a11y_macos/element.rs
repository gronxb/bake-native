//! Dynamic Objective-C `BakeA11yElement` subclass (`NSAccessibility` methods) and the cache that
//! keeps one live `BakeA11yElement` per `DesktopA11yNode` across updates of the tree.

use std::collections::HashMap;
use std::ffi::{CStr, c_char, c_void};
use std::sync::OnceLock;

use objc::declare::ClassDecl;
use objc::runtime::{BOOL, Class, NO, Object, Sel, YES};
use objc::{class, msg_send, sel, sel_impl};

use super::mapping::{
    AxTextField, AxValueKind, exposes_ax_title, format_range_value, is_meaningful_mac_node,
    lists_children, mac_ax_action_names, mac_ax_role, mac_ax_selected, mac_ax_subrole,
    mac_label_and_value, mac_role_description, mac_scroll_action, point_in_frame, press_action_for,
    resolve_ax_value, selection_action_value, step_range_value, supports_show_menu,
};
use super::objc_ffi::{
    AxElementData, NSAccessibilityActionDescription, NSAccessibilityRoleDescription, NSPoint,
    NSRange, NSRect, dispatch_a11y_action, ns_string, ns_string_text, refresh_view_elements,
    screen_point_to_view_top_left, view_rect_to_screen,
};
use crate::a11y::DesktopA11yNode;
use crate::host::DesktopHostHandle;

/// The data the element holds now.
unsafe fn stored(this: &Object) -> Option<&AxElementData> {
    let raw: *mut c_void = *this.get_ivar("_data");
    if raw.is_null() {
        None
    } else {
        Some(&*(raw as *const AxElementData))
    }
}

/// The element's data, once the view's elements are up to date with its tree. A client
/// keeps an element and asks it again (after it scrolled it into view: where is it now?),
/// so every answer is read after the tree's latest state reached the elements. Nothing
/// read through an earlier call may be used after this one.
unsafe fn get_data(this: &Object) -> Option<&AxElementData> {
    let ns_view = stored(this)?.ns_view;
    if ns_view != 0 {
        // The update releases an element whose node is gone: this one outlives the call.
        let this_ptr = this as *const Object as *mut Object;
        let _: *mut Object = msg_send![this_ptr, retain];
        let _: *mut Object = msg_send![this_ptr, autorelease];
        refresh_view_elements(ns_view);
    }
    stored(this)
}

pub(super) fn bake_a11y_element_class() -> &'static Class {
    static CLS: OnceLock<&'static Class> = OnceLock::new();
    CLS.get_or_init(|| unsafe {
        let mut decl = ClassDecl::new("BakeA11yElement", class!(NSAccessibilityElement))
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
                let _: () = msg_send![super(this, class!(NSAccessibilityElement)), dealloc];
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
            unsafe {
                if get_data(this).is_some_and(|d| d.disabled) {
                    NO
                } else {
                    YES
                }
            }
        }

        extern "C" fn ax_focused(this: &Object, _sel: Sel) -> BOOL {
            unsafe {
                if get_data(this).is_some_and(|d| d.focused) {
                    YES
                } else {
                    NO
                }
            }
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
            unsafe {
                if get_data(this).is_some_and(|d| d.required) {
                    YES
                } else {
                    NO
                }
            }
        }

        extern "C" fn ax_set_focused(this: &Object, _sel: Sel, focused: BOOL) {
            unsafe {
                if focused == YES {
                    if let Some((ns_view, host_handle, node_key)) = get_data(this)
                        .filter(|d| !d.disabled)
                        .map(|d| (d.ns_view, d.host_handle.clone(), d.node_key))
                    {
                        dispatch_a11y_action(ns_view, &host_handle, node_key, "focus", None);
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
                let ns_view = d.ns_view;
                let host_handle = d.host_handle.clone();
                let node_key = d.node_key;
                let role = d.role;
                let next = match role {
                    "textbox" | "searchbox" | "combobox" => {
                        let is_str: BOOL = msg_send![val, isKindOfClass: class!(NSString)];
                        if is_str == YES {
                            let utf8: *const c_char = msg_send![val, UTF8String];
                            if !utf8.is_null() {
                                Some(CStr::from_ptr(utf8).to_string_lossy().into_owned())
                            } else {
                                None
                            }
                        } else {
                            None
                        }
                    }
                    "slider" | "spinbutton" => {
                        let is_num: BOOL = msg_send![val, isKindOfClass: class!(NSNumber)];
                        if is_num == YES {
                            let num: f64 = msg_send![val, doubleValue];
                            Some(format_range_value(num))
                        } else {
                            let is_str: BOOL = msg_send![val, isKindOfClass: class!(NSString)];
                            if is_str == YES {
                                let utf8: *const c_char = msg_send![val, UTF8String];
                                if !utf8.is_null() {
                                    Some(CStr::from_ptr(utf8).to_string_lossy().into_owned())
                                } else {
                                    None
                                }
                            } else {
                                None
                            }
                        }
                    }
                    _ => None,
                };
                if let Some(s) = next {
                    dispatch_a11y_action(ns_view, &host_handle, node_key, "setValue", Some(s));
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
                let Some((ns_view, host_handle, node_key, action)) = get_data(this)
                    .filter(|d| !d.disabled)
                    .map(|d| {
                        let action = if d.select {
                            "showOptions"
                        } else {
                            press_action_for(d.role, d.pressed)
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

        extern "C" fn ax_perform_show_menu(this: &Object, _sel: Sel) -> BOOL {
            unsafe {
                let Some((ns_view, host_handle, node_key, action)) = get_data(this)
                    .filter(|d| !d.disabled)
                    .map(|d| {
                        // A control that pops a menu up opens it; any other node opens its context
                        // menu, as a secondary click on it does.
                        let action = if d.select {
                            "showOptions"
                        } else if supports_show_menu(d.role, d.has_popup.as_deref(), d.expanded) {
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
            unsafe {
                let Some((ns_view, host_handle, node_key, next)) = get_data(this)
                    .filter(|d| !d.disabled && matches!(d.role, "slider" | "spinbutton"))
                    .map(|d| {
                        let next =
                            step_range_value(d.range_now, &d.value, d.range_min, d.range_max, 1.0);
                        (d.ns_view, d.host_handle.clone(), d.node_key, next)
                    })
                else {
                    return NO;
                };
                dispatch_a11y_action(ns_view, &host_handle, node_key, "setValue", Some(next));
                YES
            }
        }

        extern "C" fn ax_perform_decrement(this: &Object, _sel: Sel) -> BOOL {
            unsafe {
                let Some((ns_view, host_handle, node_key, next)) = get_data(this)
                    .filter(|d| !d.disabled && matches!(d.role, "slider" | "spinbutton"))
                    .map(|d| {
                        let next =
                            step_range_value(d.range_now, &d.value, d.range_min, d.range_max, -1.0);
                        (d.ns_view, d.host_handle.clone(), d.node_key, next)
                    })
                else {
                    return NO;
                };
                dispatch_a11y_action(ns_view, &host_handle, node_key, "setValue", Some(next));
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
                        if let Some(cd) = stored(&*(child as *const Object)) {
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

        // A select's value is chosen from its options, so assistive technology cannot set it as
        // text: its element does not answer to the value's setter, which AppKit reads as a value
        // that cannot be set. Likewise, `NSAccessibilityElement` declares the text-range
        // selectors on the base class, so non-text elements decline them here so AppKit only
        // exposes text attributes on actual text fields.
        extern "C" fn ax_responds_to(this: &Object, _sel: Sel, selector: Sel) -> BOOL {
            unsafe {
                if selector == sel!(setAccessibilityValue:) && get_data(this).is_some_and(|d| d.select) {
                    return NO;
                }
                if (selector == sel!(accessibilityNumberOfCharacters)
                    || selector == sel!(accessibilitySelectedTextRange)
                    || selector == sel!(setAccessibilitySelectedTextRange:)
                    || selector == sel!(accessibilityVisibleCharacterRange)
                    || selector == sel!(accessibilitySelectedText)
                    || selector == sel!(setAccessibilitySelectedText:)
                    || selector == sel!(accessibilityInsertionPointLineNumber))
                    && !get_data(this).is_some_and(|d| d.text_field.is_some())
                {
                    return NO;
                }
                msg_send![super(this, class!(NSAccessibilityElement)), respondsToSelector: selector]
            }
        }

        decl.add_method(sel!(dealloc), dealloc as extern "C" fn(&mut Object, Sel));
        decl.add_method(
            sel!(respondsToSelector:),
            ax_responds_to as extern "C" fn(&Object, Sel, Sel) -> BOOL,
        );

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

/// The element of a text field: a `BakeA11yElement` that also answers AppKit's text attributes
/// (`AXNumberOfCharacters`, `AXSelectedTextRange`, `AXSelectedText`, ...), which a client reads
/// to know the field takes typing and where it goes. AppKit lists an attribute for each method
/// an element implements, so only a text field's element has them.
pub(super) fn bake_a11y_text_element_class() -> &'static Class {
    static CLS: OnceLock<&'static Class> = OnceLock::new();
    CLS.get_or_init(|| unsafe {
        let mut decl = ClassDecl::new("BakeA11yTextElement", bake_a11y_element_class())
            .expect("register BakeA11yTextElement");

        unsafe fn text_field(this: &Object) -> Option<&AxTextField> {
            get_data(this)?.text_field.as_ref()
        }

        extern "C" fn ax_number_of_characters(this: &Object, _sel: Sel) -> isize {
            unsafe { text_field(this).map_or(0, |t| t.length() as isize) }
        }

        extern "C" fn ax_selected_text_range(this: &Object, _sel: Sel) -> NSRange {
            unsafe {
                text_field(this).map_or(NSRange::default(), |t| {
                    let (location, length) = t.selected_range();
                    NSRange { location, length }
                })
            }
        }

        extern "C" fn ax_visible_character_range(this: &Object, _sel: Sel) -> NSRange {
            unsafe {
                NSRange {
                    location: 0,
                    length: text_field(this).map_or(0, AxTextField::length),
                }
            }
        }

        extern "C" fn ax_selected_text(this: &Object, _sel: Sel) -> *mut Object {
            unsafe {
                match text_field(this) {
                    Some(t) => ns_string(&t.selected_text()),
                    None => std::ptr::null_mut(),
                }
            }
        }

        extern "C" fn ax_insertion_point_line_number(this: &Object, _sel: Sel) -> isize {
            unsafe { text_field(this).map_or(0, |t| t.insertion_line() as isize) }
        }

        extern "C" fn ax_set_selected_text_range(this: &Object, _sel: Sel, range: NSRange) {
            unsafe {
                let Some((ns_view, host_handle, node_key)) = get_data(this)
                    .filter(|d| !d.disabled && d.text_field.is_some())
                    .map(|d| (d.ns_view, d.host_handle.clone(), d.node_key))
                else {
                    return;
                };
                dispatch_a11y_action(
                    ns_view,
                    &host_handle,
                    node_key,
                    "setSelection",
                    Some(selection_action_value(range.location, range.length)),
                );
            }
        }

        extern "C" fn ax_set_selected_text(this: &Object, _sel: Sel, text: *mut Object) {
            unsafe {
                let Some((ns_view, host_handle, node_key)) = get_data(this)
                    .filter(|d| !d.disabled && d.text_field.is_some())
                    .map(|d| (d.ns_view, d.host_handle.clone(), d.node_key))
                else {
                    return;
                };
                if let Some(text) = ns_string_text(text) {
                    dispatch_a11y_action(
                        ns_view,
                        &host_handle,
                        node_key,
                        "replaceSelection",
                        Some(text),
                    );
                }
            }
        }

        decl.add_method(
            sel!(accessibilityNumberOfCharacters),
            ax_number_of_characters as extern "C" fn(&Object, Sel) -> isize,
        );
        decl.add_method(
            sel!(accessibilitySelectedTextRange),
            ax_selected_text_range as extern "C" fn(&Object, Sel) -> NSRange,
        );
        decl.add_method(
            sel!(setAccessibilitySelectedTextRange:),
            ax_set_selected_text_range as extern "C" fn(&Object, Sel, NSRange),
        );
        decl.add_method(
            sel!(accessibilityVisibleCharacterRange),
            ax_visible_character_range as extern "C" fn(&Object, Sel) -> NSRange,
        );
        decl.add_method(
            sel!(accessibilitySelectedText),
            ax_selected_text as extern "C" fn(&Object, Sel) -> *mut Object,
        );
        decl.add_method(
            sel!(setAccessibilitySelectedText:),
            ax_set_selected_text as extern "C" fn(&Object, Sel, *mut Object),
        );
        decl.add_method(
            sel!(accessibilityInsertionPointLineNumber),
            ax_insertion_point_line_number as extern "C" fn(&Object, Sel) -> isize,
        );
        decl.register()
    })
}

/// The live elements of one view: the ones it lists as its children, and every element by the
/// node it stands for.
#[derive(Default)]
pub(super) struct AxElementCache {
    /// The view's children, each owned here.
    pub roots: Vec<usize>,
    /// The element of the focused node, or 0.
    pub focused: usize,
    /// Every live element by `DesktopA11yNode::node_key`. An element is owned by its parent's
    /// data (or by `roots`), not by this map.
    by_key: HashMap<u64, usize>,
}

impl AxElementCache {
    /// Makes the elements stand for `tree`.
    ///
    /// A node that had an element keeps it, with new data: an accessibility client holds an
    /// element across updates and asks it again, and a new object for each update would leave it
    /// holding one that answers with the past (VoiceOver's cursor would lose its place too).
    /// Elements of nodes that are gone are released.
    pub(super) unsafe fn rebuild(
        &mut self,
        tree: Option<&DesktopA11yNode>,
        ns_view: usize,
        y_offset: f32,
        host_handle: &DesktopHostHandle,
    ) {
        let old_roots = std::mem::take(&mut self.roots);
        let old = std::mem::take(&mut self.by_key);
        let mut build = Build {
            ns_view,
            y_offset,
            host_handle,
            old: &old,
            by_key: HashMap::new(),
            replaced: Vec::new(),
            focused: 0,
        };
        if let Some(tree) = tree {
            self.roots = build.elements(tree, ns_view);
        }
        self.focused = build.focused;
        self.by_key = build.by_key;
        // What the elements were goes last: until here it kept every element to keep alive.
        for data in build.replaced {
            release_all(&data.children);
        }
        release_all(&old_roots);
    }

    /// The element that stands for the node `node_key`, or 0.
    #[cfg(test)]
    pub(super) fn element_of(&self, node_key: u64) -> usize {
        self.by_key.get(&node_key).copied().unwrap_or(0)
    }
}

impl Drop for AxElementCache {
    fn drop(&mut self) {
        unsafe { release_all(&std::mem::take(&mut self.roots)) };
        self.by_key.clear();
        self.focused = 0;
    }
}

unsafe fn release_all(elements: &[usize]) {
    for &element in elements {
        if element != 0 {
            let _: () = msg_send![element as *mut Object, release];
        }
    }
}

/// One rebuild: the elements there were, and the ones there are now.
struct Build<'a> {
    ns_view: usize,
    y_offset: f32,
    host_handle: &'a DesktopHostHandle,
    old: &'a HashMap<u64, usize>,
    by_key: HashMap<u64, usize>,
    /// The data the kept elements had: its references to their old children are dropped last.
    replaced: Vec<Box<AxElementData>>,
    focused: usize,
}

impl Build<'_> {
    /// The elements of `node` under the element (or view) `parent`, each with a reference for
    /// the caller: one element, or its children's when the node itself is left out.
    unsafe fn elements(&mut self, node: &DesktopA11yNode, parent: usize) -> Vec<usize> {
        if !is_meaningful_mac_node(node) {
            let mut flattened = Vec::new();
            for c in &node.children {
                flattened.extend(self.elements(c, parent));
            }
            return flattened;
        }

        // A node that became a text field, or stopped being one, gets an element of the other class.
        let class = if node.text_selection.is_some() {
            bake_a11y_text_element_class()
        } else {
            bake_a11y_element_class()
        };
        let kept = self.old.get(&node.node_key).copied().filter(|&element| {
            let kind: *const Class = msg_send![element as *mut Object, class];
            std::ptr::eq(kind, class)
        });
        let obj: *mut Object = match kept {
            Some(element) => msg_send![element as *mut Object, retain],
            None => {
                let fresh: *mut Object = msg_send![class, alloc];
                msg_send![fresh, init]
            }
        };
        let obj_addr = obj as usize;

        let mut child_objs = Vec::new();
        if lists_children(node) {
            for c in &node.children {
                child_objs.extend(self.elements(c, obj_addr));
            }
        }

        let mut frame = node.frame;
        frame.y += self.y_offset;
        if node.focused {
            self.focused = obj_addr;
        }
        let (label, value) = mac_label_and_value(node);
        let data = Box::new(AxElementData {
            ns_view: self.ns_view,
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
            scrolls_x: node.scrolls_x,
            scrolls_y: node.scrolls_y,
            text_field: AxTextField::of(node),
            select: !node.options.is_empty(),
            children: child_objs,
            host_handle: self.host_handle.clone(),
        });
        let before: *mut c_void = *(*obj).get_ivar("_data");
        (*obj).set_ivar("_data", Box::into_raw(data) as *mut c_void);
        if !before.is_null() {
            self.replaced.push(Box::from_raw(before as *mut AxElementData));
        }
        self.by_key.insert(node.node_key, obj_addr);
        vec![obj_addr]
    }
}
