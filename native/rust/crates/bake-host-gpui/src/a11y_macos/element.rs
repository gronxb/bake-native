//! Base NSAccessibility element, attributes and hit testing.

use std::ffi::{CStr, c_char, c_void};
use std::sync::OnceLock;

use objc::declare::ClassDecl;
use objc::runtime::{BOOL, Class, NO, Object, Sel, YES};
use objc::{class, msg_send, sel, sel_impl};

use super::actions::register_actions;
use super::mapping::{
    AxValueKind, exposes_ax_title, format_range_value, mac_ax_role, mac_ax_selected,
    mac_ax_subrole, mac_role_description, point_in_frame, resolve_ax_value,
};
use super::objc_ffi::{
    AxElementData, NSAccessibilityRoleDescription, NSPoint, NSRect, dispatch_a11y_action,
    ns_string, refresh_view_elements, screen_point_to_view_top_left, view_rect_to_screen,
};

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
pub(super) unsafe fn get_data(this: &Object) -> Option<&AxElementData> {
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
        super::select::register(&mut decl);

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
                if d.role == "combobox" && let Some(options) = super::select::options(d) {
                    return ns_string(options.selected_label(&d.value));
                }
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
                    "textbox" | "searchbox" => {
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
                let menu: *mut Object = *this.get_ivar("_menu");
                if !menu.is_null() {
                    return msg_send![class!(NSArray), arrayWithObject: menu];
                }
                if d.children.is_empty() {
                    return msg_send![class!(NSArray), array];
                }
                let ptrs: Vec<*mut Object> = d.children.iter().map(|&p| p as *mut Object).collect();
                msg_send![class!(NSArray), arrayWithObjects: ptrs.as_ptr() count: ptrs.len()]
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

        // `NSAccessibilityElement` declares the text-range
        // selectors on the base class, so non-text elements decline them here so AppKit only
        // exposes text attributes on actual text fields.
        extern "C" fn ax_responds_to(this: &Object, _sel: Sel, selector: Sel) -> BOOL {
            unsafe {
                // AppKit derives AXValue writability from the presence of the setter.
                if selector == sel!(setAccessibilityValue:) && get_data(this).is_some_and(|d| d.role == "combobox") {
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

        register_actions(&mut decl);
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
            sel!(accessibilityHitTest:),
            ax_hit_test as extern "C" fn(&Object, Sel, NSPoint) -> *mut Object,
        );
        decl.register()
    })
}
