//! Native macOS `NSAccessibility` bridge for `bake-host-gpui`.
//!
//! GPUI `0.2.2` does not expose an `NSAccessibility` element tree on its `GPUIView`, so VoiceOver
//! and macOS Accessibility Inspector otherwise see an empty view. This module installs the
//! standard `NSAccessibility` container methods (`accessibilityChildren`,
//! `accessibilityFocusedUIElement`, `accessibilityHitTest:`, `isAccessibilityElement`,
//! `accessibilityRole`) onto `GPUIView` once and serves live `BakeA11yElement` nodes backed by
//! `bake-core`'s [`DesktopA11yNode`] tree, routing press / focus / setValue actions back through
//! [`DesktopHostHandle`] and posting focus & `aria-live` announcement notifications.

#![allow(unsafe_op_in_unsafe_fn, unexpected_cfgs)]

use crate::a11y::DesktopA11yNode;

/// Map a WAI-ARIA role string to its W3C Core-AAM macOS `NSAccessibilityRole`.
pub fn mac_ax_role(role: &str) -> &'static str {
    match role {
        "button" => "AXButton",
        "link" => "AXLink",
        "text" | "option" => "AXStaticText",
        "heading" => "AXHeading",
        "img" => "AXImage",
        "textbox" | "searchbox" => "AXTextField",
        "checkbox" | "switch" => "AXCheckBox",
        "radio" | "tab" => "AXRadioButton",
        "radiogroup" => "AXRadioGroup",
        "slider" => "AXSlider",
        "spinbutton" => "AXIncrementor",
        "combobox" => "AXPopUpButton",
        "date" | "time" | "datetime" => "AXDateField",
        "color" => "AXColorWell",
        "progressbar" => "AXProgressIndicator",
        "meter" => "AXLevelIndicator",
        "list" | "listbox" => "AXList",
        "listitem" => "AXGroup",
        "dialog" | "alertdialog" => "AXGroup",
        "tablist" => "AXTabGroup",
        "menu" => "AXMenu",
        "menubar" => "AXMenuBar",
        "menuitem" | "menuitemcheckbox" | "menuitemradio" => "AXMenuItem",
        "toolbar" => "AXToolbar",
        "table" | "grid" => "AXTable",
        "row" => "AXRow",
        "cell" | "gridcell" | "columnheader" => "AXCell",
        "separator" => "AXSplitter",
        _ => "AXGroup",
    }
}

/// Map a WAI-ARIA role string to its W3C Core-AAM macOS `NSAccessibilitySubrole`.
pub fn mac_ax_subrole(role: &str) -> Option<&'static str> {
    match role {
        "switch" => Some("AXSwitch"),
        "searchbox" => Some("AXSearchField"),
        "dialog" | "alertdialog" => Some("AXDialog"),
        "tab" => Some("AXTabButton"),
        "tabpanel" => Some("AXTabPanel"),
        "navigation" => Some("AXLandmarkNavigation"),
        "main" => Some("AXLandmarkMain"),
        "banner" => Some("AXLandmarkBanner"),
        "contentinfo" => Some("AXLandmarkContentInfo"),
        "region" => Some("AXLandmarkRegion"),
        "complementary" => Some("AXLandmarkComplementary"),
        "search" => Some("AXLandmarkSearch"),
        "form" => Some("AXLandmarkForm"),
        "article" => Some("AXDocumentArticle"),
        "note" => Some("AXDocumentNote"),
        "status" => Some("AXApplicationStatus"),
        "alert" => Some("AXApplicationAlert"),
        "log" => Some("AXApplicationLog"),
        "tooltip" => Some("AXUserInterfaceTooltip"),
        _ => None,
    }
}

/// Whether a node should be materialized in the macOS `NSAccessibility` tree (eliding transparent
/// anonymous `generic` wrappers while preserving their meaningful children).
pub fn is_meaningful_mac_node(node: &DesktopA11yNode) -> bool {
    node.role != "generic"
        || !node.label.is_empty()
        || !node.value.is_empty()
        || !node.test_id.is_empty()
        || node.focused
        || node.modal
        || node.live_region.is_some()
        || node.expanded.is_some()
        || node.pressed.is_some()
        || node.checked.is_some()
}

#[cfg(target_os = "macos")]
mod mac {
    use std::collections::HashMap;
    use std::ffi::{CStr, CString, c_char, c_void};
    use std::sync::{Arc, Mutex, Once, OnceLock};

    use bake_core::a11y::TriState;
    use bake_core::style::Frame;
    use gpui::Window;
    use objc::declare::ClassDecl;
    use objc::runtime::{BOOL, Class, NO, Object, Sel, YES};
    use objc::{Encode, Encoding, class, msg_send, sel, sel_impl};
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};

    use super::{is_meaningful_mac_node, mac_ax_role, mac_ax_subrole};
    use crate::a11y::{A11yAnnouncement, DesktopA11yNode};
    use crate::host::DesktopHostHandle;

    #[repr(C)]
    #[derive(Copy, Clone, Debug, Default)]
    struct NSPoint {
        x: f64,
        y: f64,
    }

    #[repr(C)]
    #[derive(Copy, Clone, Debug, Default)]
    struct NSSize {
        width: f64,
        height: f64,
    }

    #[repr(C)]
    #[derive(Copy, Clone, Debug, Default)]
    struct NSRect {
        origin: NSPoint,
        size: NSSize,
    }

    unsafe impl Encode for NSPoint {
        fn encode() -> Encoding {
            unsafe { Encoding::from_str("{CGPoint=dd}") }
        }
    }

    unsafe impl Encode for NSSize {
        fn encode() -> Encoding {
            unsafe { Encoding::from_str("{CGSize=dd}") }
        }
    }

    unsafe impl Encode for NSRect {
        fn encode() -> Encoding {
            unsafe { Encoding::from_str("{CGRect={CGPoint=dd}{CGSize=dd}}") }
        }
    }

    #[link(name = "objc")]
    unsafe extern "C" {
        fn object_getClass(obj: *mut Object) -> *mut Class;
        fn class_addMethod(
            cls: *mut Class,
            name: Sel,
            imp: *const c_void,
            types: *const c_char,
        ) -> BOOL;
    }

    #[link(name = "AppKit", kind = "framework")]
    unsafe extern "C" {
        fn NSAccessibilityPostNotification(element: *mut Object, notification: *mut Object);
        fn NSAccessibilityPostNotificationWithUserInfo(
            element: *mut Object,
            notification: *mut Object,
            user_info: *mut Object,
        );
    }

    struct AxElementData {
        ns_view: usize,
        parent: usize,
        node_key: u64,
        role: &'static str,
        label: String,
        value: String,
        value_text: String,
        hint: String,
        test_id: String,
        frame: Frame,
        disabled: bool,
        focused: bool,
        selected: bool,
        modal: bool,
        required: bool,
        has_popup: Option<String>,
        checked: Option<bool>,
        checked_mixed: bool,
        pressed: Option<TriState>,
        expanded: Option<bool>,
        heading_level: u8,
        range_min: Option<f64>,
        range_max: Option<f64>,
        range_now: Option<f64>,
        children: Vec<usize>,
        host_handle: DesktopHostHandle,
    }

    struct ViewA11yState {
        ns_view: usize,
        content_y_offset: f32,
        host_handle: DesktopHostHandle,
        tree: Option<DesktopA11yNode>,
        cached_roots: Vec<usize>,
        focused_element: usize,
        dirty: bool,
    }

    impl ViewA11yState {
        unsafe fn clear_cached(&mut self) {
            for ptr in self.cached_roots.drain(..) {
                if ptr != 0 {
                    let _: () = msg_send![ptr as *mut Object, release];
                }
            }
            self.focused_element = 0;
        }
    }

    impl Drop for ViewA11yState {
        fn drop(&mut self) {
            unsafe { self.clear_cached() };
        }
    }

    fn registry() -> &'static Mutex<HashMap<usize, Arc<Mutex<ViewA11yState>>>> {
        static REG: OnceLock<Mutex<HashMap<usize, Arc<Mutex<ViewA11yState>>>>> = OnceLock::new();
        REG.get_or_init(|| Mutex::new(HashMap::new()))
    }

    unsafe fn ns_string(s: &str) -> *mut Object {
        let safe = s.replace('\0', "");
        let Ok(cstr) = CString::new(safe) else {
            return std::ptr::null_mut();
        };
        msg_send![class!(NSString), stringWithUTF8String: cstr.as_ptr()]
    }

    fn format_range_value(v: f64) -> String {
        if v.fract() == 0.0 {
            format!("{}", v as i64)
        } else {
            format!("{v}")
        }
    }

    unsafe fn view_rect_to_screen(ns_view: *mut Object, frame: Frame) -> NSRect {
        if ns_view.is_null() {
            return NSRect::default();
        }
        let win: *mut Object = msg_send![ns_view, window];
        if win.is_null() {
            return NSRect::default();
        }
        let bounds: NSRect = msg_send![ns_view, bounds];
        let flipped: BOOL = msg_send![ns_view, isFlipped];
        let y = if flipped == YES {
            frame.y as f64
        } else {
            bounds.size.height - (frame.y as f64) - (frame.h as f64)
        };
        let local = NSRect {
            origin: NSPoint {
                x: frame.x as f64,
                y,
            },
            size: NSSize {
                width: (frame.w.max(0.0)) as f64,
                height: (frame.h.max(0.0)) as f64,
            },
        };
        let win_rect: NSRect = msg_send![ns_view, convertRect: local toView: std::ptr::null_mut::<Object>()];
        msg_send![win, convertRectToScreen: win_rect]
    }

    unsafe fn screen_point_to_view_top_left(ns_view: *mut Object, pt: NSPoint) -> Option<(f32, f32)> {
        if ns_view.is_null() {
            return None;
        }
        let win: *mut Object = msg_send![ns_view, window];
        if win.is_null() {
            return None;
        }
        let win_rect: NSRect = msg_send![
            win,
            convertRectFromScreen: NSRect {
                origin: pt,
                size: NSSize { width: 0.0, height: 0.0 }
            }
        ];
        let local: NSPoint = msg_send![ns_view, convertPoint: win_rect.origin fromView: std::ptr::null_mut::<Object>()];
        let bounds: NSRect = msg_send![ns_view, bounds];
        let flipped: BOOL = msg_send![ns_view, isFlipped];
        let y = if flipped == YES {
            local.y
        } else {
            bounds.size.height - local.y
        };
        Some((local.x as f32, y as f32))
    }

    fn bake_a11y_element_class() -> &'static Class {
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
                    let subrole = mac_ax_subrole(d.role).or_else(|| {
                        if d.role == "button" && d.pressed.is_some() {
                            Some("AXToggle")
                        } else {
                            None
                        }
                    });
                    match subrole {
                        Some(sr) => ns_string(sr),
                        None => std::ptr::null_mut(),
                    }
                }
            }

            extern "C" fn ax_title(this: &Object, _sel: Sel) -> *mut Object {
                unsafe {
                    let Some(d) = get_data(this) else {
                        return std::ptr::null_mut();
                    };
                    if d.label.is_empty() {
                        return std::ptr::null_mut();
                    }
                    match d.role {
                        "button" | "link" | "heading" | "checkbox" | "switch" | "radio" | "tab"
                        | "menuitem" | "menuitemcheckbox" | "menuitemradio" | "combobox"
                        | "option" => ns_string(&d.label),
                        _ => std::ptr::null_mut(),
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
                    match d.role {
                        "textbox" | "searchbox" => ns_string(&d.value),
                        "text" | "option" => {
                            if !d.value.is_empty() {
                                ns_string(&d.value)
                            } else {
                                ns_string(&d.label)
                            }
                        }
                        "heading" => {
                            if d.heading_level > 0 {
                                let v = d.heading_level as i64;
                                msg_send![class!(NSNumber), numberWithLongLong: v]
                            } else if !d.value.is_empty() {
                                ns_string(&d.value)
                            } else {
                                ns_string(&d.label)
                            }
                        }
                        "checkbox" | "switch" | "radio" | "menuitemcheckbox" | "menuitemradio" => {
                            let v: i64 = if d.checked_mixed {
                                2
                            } else if d.checked.unwrap_or(false) {
                                1
                            } else {
                                0
                            };
                            msg_send![class!(NSNumber), numberWithLongLong: v]
                        }
                        "button" if d.pressed.is_some() => {
                            let v: i64 = match d.pressed {
                                Some(TriState::True) => 1,
                                Some(TriState::Mixed) => 2,
                                _ => 0,
                            };
                            msg_send![class!(NSNumber), numberWithLongLong: v]
                        }
                        "slider" | "spinbutton" | "progressbar" | "meter" => {
                            if let Some(now) = d
                                .range_now
                                .or_else(|| d.value.trim().parse::<f64>().ok())
                            {
                                msg_send![class!(NSNumber), numberWithDouble: now]
                            } else if !d.value.is_empty() {
                                ns_string(&d.value)
                            } else {
                                std::ptr::null_mut()
                            }
                        }
                        _ => {
                            if !d.value.is_empty() {
                                ns_string(&d.value)
                            } else {
                                std::ptr::null_mut()
                            }
                        }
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
                    if get_data(this).is_some_and(|d| d.selected) {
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
                    let ptrs: Vec<*mut Object> =
                        d.children.iter().map(|&p| p as *mut Object).collect();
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
                    let action = match d.role {
                        "checkbox" | "switch" | "radio" | "menuitemcheckbox" | "menuitemradio" => {
                            "toggle"
                        }
                        "button" if d.pressed.is_some() => "toggle",
                        _ => "invoke",
                    };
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
                    if d.role == "combobox" || d.has_popup.is_some() || d.expanded.is_some() {
                        d.host_handle.perform_a11y_action(d.node_key, "invoke", None);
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
                    let now = d
                        .range_now
                        .or_else(|| d.value.trim().parse::<f64>().ok())
                        .unwrap_or(0.0);
                    let min = d.range_min.unwrap_or(0.0);
                    let max = d.range_max.unwrap_or(100.0);
                    let next = (now + 1.0).clamp(min, max);
                    d.host_handle.perform_a11y_action(
                        d.node_key,
                        "setValue",
                        Some(format_range_value(next)),
                    );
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
                    let now = d
                        .range_now
                        .or_else(|| d.value.trim().parse::<f64>().ok())
                        .unwrap_or(0.0);
                    let min = d.range_min.unwrap_or(0.0);
                    let max = d.range_max.unwrap_or(100.0);
                    let next = (now - 1.0).clamp(min, max);
                    d.host_handle.perform_a11y_action(
                        d.node_key,
                        "setValue",
                        Some(format_range_value(next)),
                    );
                    YES
                }
            }

            extern "C" fn ax_hit_test(this: &Object, _sel: Sel, pt: NSPoint) -> *mut Object {
                unsafe {
                    let Some(d) = get_data(this) else {
                        return this as *const Object as *mut Object;
                    };
                    if let Some((vx, vy)) =
                        screen_point_to_view_top_left(d.ns_view as *mut Object, pt)
                    {
                        for &child in d.children.iter().rev() {
                            if let Some(cd) = get_data(&*(child as *const Object)) {
                                if vx >= cd.frame.x
                                    && vy >= cd.frame.y
                                    && vx <= cd.frame.x + cd.frame.w
                                    && vy <= cd.frame.y + cd.frame.h
                                {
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

    unsafe fn build_ax_elements(
        node: &DesktopA11yNode,
        ns_view: usize,
        parent: usize,
        y_offset: f32,
        host_handle: &DesktopHostHandle,
        focused_out: &mut usize,
    ) -> Vec<usize> {
        // Flatten pure wrapper `generic` nodes with no label/value/test_id/state into their parent
        // so VoiceOver navigation is concise and mirrors Safari/AppKit semantics.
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
        // Leaf controls (buttons/checkboxes/textboxes/headings/sliders) own their accessible name
        // directly; avoid exposing redundant AXStaticText children inside them.
        let emit_children = !matches!(
            node.role,
            "button"
                | "textbox"
                | "searchbox"
                | "checkbox"
                | "switch"
                | "radio"
                | "tab"
                | "slider"
                | "spinbutton"
                | "heading"
        );
        if emit_children {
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
        let data = Box::new(AxElementData {
            ns_view,
            parent,
            node_key: node.node_key,
            role: node.role,
            label: node.label.clone(),
            value: node.value.clone(),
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

    unsafe fn ensure_cached_elements(st: &mut ViewA11yState) {
        if !st.dirty {
            return;
        }
        st.clear_cached();
        st.dirty = false;
        if let Some(tree) = &st.tree {
            let mut focused = 0usize;
            st.cached_roots = build_ax_elements(
                tree,
                st.ns_view,
                st.ns_view,
                st.content_y_offset,
                &st.host_handle,
                &mut focused,
            );
            st.focused_element = focused;
        }
    }

    extern "C" fn view_is_a11y_element(_this: &Object, _sel: Sel) -> BOOL {
        NO
    }

    extern "C" fn view_ax_role(_this: &Object, _sel: Sel) -> *mut Object {
        unsafe { ns_string("AXGroup") }
    }

    extern "C" fn view_ax_children(this: &Object, _sel: Sel) -> *mut Object {
        unsafe {
            let key = this as *const Object as usize;
            let state = registry().lock().ok().and_then(|m| m.get(&key).cloned());
            let Some(state) = state else {
                return msg_send![class!(NSArray), array];
            };
            let Ok(mut st) = state.lock() else {
                return msg_send![class!(NSArray), array];
            };
            ensure_cached_elements(&mut st);
            if st.cached_roots.is_empty() {
                return msg_send![class!(NSArray), array];
            }
            let ptrs: Vec<*mut Object> = st.cached_roots.iter().map(|&p| p as *mut Object).collect();
            msg_send![class!(NSArray), arrayWithObjects: ptrs.as_ptr() count: ptrs.len()]
        }
    }

    extern "C" fn view_ax_focused_element(this: &Object, _sel: Sel) -> *mut Object {
        unsafe {
            let key = this as *const Object as usize;
            let state = registry().lock().ok().and_then(|m| m.get(&key).cloned());
            if let Some(state) = state {
                if let Ok(mut st) = state.lock() {
                    ensure_cached_elements(&mut st);
                    if st.focused_element != 0 {
                        return st.focused_element as *mut Object;
                    }
                }
            }
            this as *const Object as *mut Object
        }
    }

    extern "C" fn view_ax_hit_test(this: &Object, _sel: Sel, pt: NSPoint) -> *mut Object {
        unsafe {
            let key = this as *const Object as usize;
            let state = registry().lock().ok().and_then(|m| m.get(&key).cloned());
            if let Some(state) = state {
                if let Ok(mut st) = state.lock() {
                    ensure_cached_elements(&mut st);
                    if let Some((vx, vy)) =
                        screen_point_to_view_top_left(this as *const Object as *mut Object, pt)
                    {
                        for &root_ptr in st.cached_roots.iter().rev() {
                            let raw: *mut c_void = *(*(root_ptr as *const Object)).get_ivar("_data");
                            if !raw.is_null() {
                                let d = &*(raw as *const AxElementData);
                                if vx >= d.frame.x
                                    && vy >= d.frame.y
                                    && vx <= d.frame.x + d.frame.w
                                    && vy <= d.frame.y + d.frame.h
                                {
                                    let hit: *mut Object =
                                        msg_send![root_ptr as *mut Object, accessibilityHitTest: pt];
                                    if !hit.is_null() {
                                        return hit;
                                    }
                                }
                            }
                        }
                    }
                }
            }
            this as *const Object as *mut Object
        }
    }

    unsafe fn install_gpui_view_a11y_methods(ns_view: *mut Object) {
        static INSTALL: Once = Once::new();
        INSTALL.call_once(|| {
            let cls = object_getClass(ns_view);
            if cls.is_null() {
                return;
            }
            let _ = class_addMethod(
                cls,
                sel!(isAccessibilityElement),
                view_is_a11y_element as *const c_void,
                c"c@:".as_ptr(),
            );
            let _ = class_addMethod(
                cls,
                sel!(accessibilityRole),
                view_ax_role as *const c_void,
                c"@@:".as_ptr(),
            );
            let _ = class_addMethod(
                cls,
                sel!(accessibilityChildren),
                view_ax_children as *const c_void,
                c"@@:".as_ptr(),
            );
            let _ = class_addMethod(
                cls,
                sel!(accessibilityFocusedUIElement),
                view_ax_focused_element as *const c_void,
                c"@@:".as_ptr(),
            );
            let _ = class_addMethod(
                cls,
                sel!(accessibilityHitTest:),
                view_ax_hit_test as *const c_void,
                c"@@:{CGPoint=dd}".as_ptr(),
            );
        });
    }

    fn find_focused_key(node: &DesktopA11yNode) -> Option<u64> {
        if node.focused {
            return Some(node.node_key);
        }
        for c in &node.children {
            if let Some(k) = find_focused_key(c) {
                return Some(k);
            }
        }
        None
    }

    pub struct MacA11yBridge {
        ns_view: usize,
        state: Arc<Mutex<ViewA11yState>>,
        last_focused_key: Option<u64>,
        last_announcement_count: usize,
    }

    impl MacA11yBridge {
        pub fn attach(
            window: &Window,
            host_handle: DesktopHostHandle,
            content_y_offset: f32,
        ) -> Option<Self> {
            let Ok(wh) = HasWindowHandle::window_handle(window) else {
                return None;
            };
            let RawWindowHandle::AppKit(h) = wh.as_raw() else {
                return None;
            };
            let ns_view = h.ns_view.as_ptr() as *mut Object;
            if ns_view.is_null() {
                return None;
            }
            unsafe { install_gpui_view_a11y_methods(ns_view) };
            let key = ns_view as usize;
            let state = Arc::new(Mutex::new(ViewA11yState {
                ns_view: key,
                content_y_offset,
                host_handle,
                tree: None,
                cached_roots: Vec::new(),
                focused_element: 0,
                dirty: true,
            }));
            if let Ok(mut reg) = registry().lock() {
                reg.insert(key, state.clone());
            }
            Some(Self {
                ns_view: key,
                state,
                last_focused_key: None,
                last_announcement_count: 0,
            })
        }

        pub fn sync(
            &mut self,
            tree: Option<DesktopA11yNode>,
            announcements: &[A11yAnnouncement],
        ) {
            let next_focused = tree.as_ref().and_then(find_focused_key);
            let mut tree_changed = false;
            if let Ok(mut st) = self.state.lock() {
                if st.tree != tree {
                    st.tree = tree;
                    st.dirty = true;
                    tree_changed = true;
                }
            }
            let ns_view = self.ns_view as *mut Object;
            if !ns_view.is_null() {
                unsafe {
                    if next_focused != self.last_focused_key {
                        self.last_focused_key = next_focused;
                        let win: *mut Object = msg_send![ns_view, window];
                        if !win.is_null() {
                            let notif = ns_string("AXFocusedUIElementChanged");
                            if !notif.is_null() {
                                NSAccessibilityPostNotification(win, notif);
                            }
                        }
                    } else if tree_changed {
                        let notif = ns_string("AXLayoutChanged");
                        if !notif.is_null() {
                            NSAccessibilityPostNotification(ns_view, notif);
                        }
                    }

                    if announcements.len() < self.last_announcement_count {
                        self.last_announcement_count = 0;
                    }
                    if announcements.len() > self.last_announcement_count {
                        let win: *mut Object = msg_send![ns_view, window];
                        let target = if !win.is_null() { win } else { ns_view };
                        let notif = ns_string("AXAnnouncementRequested");
                        let key_ann = ns_string("AXAnnouncementKey");
                        let key_prio = ns_string("AXPriorityKey");
                        for ann in &announcements[self.last_announcement_count..] {
                            if !ann.text.is_empty() && !notif.is_null() {
                                let msg = ns_string(&ann.text);
                                let prio_val: i64 =
                                    if ann.politeness == "assertive" { 90 } else { 50 };
                                let prio: *mut Object =
                                    msg_send![class!(NSNumber), numberWithLongLong: prio_val];
                                let keys = [key_ann, key_prio];
                                let vals = [msg, prio];
                                let info: *mut Object = msg_send![
                                    class!(NSDictionary),
                                    dictionaryWithObjects: vals.as_ptr()
                                    forKeys: keys.as_ptr()
                                    count: 2usize
                                ];
                                NSAccessibilityPostNotificationWithUserInfo(target, notif, info);
                            }
                        }
                        self.last_announcement_count = announcements.len();
                    }
                }
            }
        }
    }

    impl Drop for MacA11yBridge {
        fn drop(&mut self) {
            if let Ok(mut reg) = registry().lock() {
                reg.remove(&self.ns_view);
            }
        }
    }

    #[cfg(test)]
    pub(super) struct TestAxTree {
        pub roots: Vec<usize>,
        pub focused: usize,
    }

    #[cfg(test)]
    impl TestAxTree {
        pub(super) fn build(tree: &DesktopA11yNode, host_handle: &DesktopHostHandle) -> Self {
            let mut focused = 0usize;
            let roots = unsafe { build_ax_elements(tree, 0, 0, 0.0, host_handle, &mut focused) };
            Self { roots, focused }
        }
    }

    #[cfg(test)]
    impl Drop for TestAxTree {
        fn drop(&mut self) {
            unsafe {
                for ptr in self.roots.drain(..) {
                    if ptr != 0 {
                        let _: () = msg_send![ptr as *mut Object, release];
                    }
                }
            }
        }
    }

    #[cfg(test)]
    pub(super) unsafe fn make_ns_string(s: &str) -> *mut Object {
        ns_string(s)
    }
}

#[cfg(target_os = "macos")]
pub use mac::MacA11yBridge;

#[cfg(not(target_os = "macos"))]
pub struct MacA11yBridge;

#[cfg(not(target_os = "macos"))]
impl MacA11yBridge {
    pub fn attach(
        _window: &gpui::Window,
        _host_handle: crate::host::DesktopHostHandle,
        _content_y_offset: f32,
    ) -> Option<Self> {
        None
    }

    pub fn sync(
        &mut self,
        _tree: Option<crate::a11y::DesktopA11yNode>,
        _announcements: &[crate::a11y::A11yAnnouncement],
    ) {
    }
}

#[cfg(test)]
mod tests {
    use bake_core::a11y::TriState;
    use bake_core::style::Frame;

    use super::*;

    fn node(key: u64, role: &'static str) -> DesktopA11yNode {
        DesktopA11yNode {
            node_key: key,
            role,
            label: String::new(),
            value: String::new(),
            value_text: String::new(),
            hint: String::new(),
            test_id: String::new(),
            frame: Frame {
                x: 0.0,
                y: 0.0,
                w: 100.0,
                h: 32.0,
            },
            disabled: false,
            focused: false,
            selected: false,
            modal: false,
            busy: false,
            invalid: false,
            required: false,
            has_popup: None,
            checked: None,
            checked_mixed: false,
            pressed: None,
            expanded: None,
            heading_level: 0,
            live_region: None,
            range_min: None,
            range_max: None,
            range_now: None,
            actions: Vec::new(),
            children: Vec::new(),
        }
    }

    #[test]
    fn mac_ax_roles_and_subroles_match_core_aam_and_e2e_contract() {
        // Core interactive controls
        assert_eq!(mac_ax_role("button"), "AXButton");
        assert_eq!(mac_ax_subrole("button"), None);
        assert_eq!(mac_ax_role("link"), "AXLink");
        assert_eq!(mac_ax_role("text"), "AXStaticText");
        assert_eq!(mac_ax_role("heading"), "AXHeading");
        assert_eq!(mac_ax_role("img"), "AXImage");

        // Text & search fields
        assert_eq!(mac_ax_role("textbox"), "AXTextField");
        assert_eq!(mac_ax_subrole("textbox"), None);
        assert_eq!(mac_ax_role("searchbox"), "AXTextField");
        assert_eq!(mac_ax_subrole("searchbox"), Some("AXSearchField"));

        // Toggles, checkboxes, radios, tabs
        assert_eq!(mac_ax_role("checkbox"), "AXCheckBox");
        assert_eq!(mac_ax_subrole("checkbox"), None);
        assert_eq!(mac_ax_role("switch"), "AXCheckBox");
        assert_eq!(mac_ax_subrole("switch"), Some("AXSwitch"));
        assert_eq!(mac_ax_role("radio"), "AXRadioButton");
        assert_eq!(mac_ax_role("radiogroup"), "AXRadioGroup");
        assert_eq!(mac_ax_role("tab"), "AXRadioButton");
        assert_eq!(mac_ax_subrole("tab"), Some("AXTabButton"));
        assert_eq!(mac_ax_role("tablist"), "AXTabGroup");
        assert_eq!(mac_ax_role("tabpanel"), "AXGroup");
        assert_eq!(mac_ax_subrole("tabpanel"), Some("AXTabPanel"));

        // Ranges, selects, lists, menus, tables, toolbars
        assert_eq!(mac_ax_role("slider"), "AXSlider");
        assert_eq!(mac_ax_role("spinbutton"), "AXIncrementor");
        assert_eq!(mac_ax_role("combobox"), "AXPopUpButton");
        assert_eq!(mac_ax_role("progressbar"), "AXProgressIndicator");
        assert_eq!(mac_ax_role("meter"), "AXLevelIndicator");
        assert_eq!(mac_ax_role("list"), "AXList");
        assert_eq!(mac_ax_role("listbox"), "AXList");
        assert_eq!(mac_ax_role("option"), "AXStaticText");
        assert_eq!(mac_ax_role("menu"), "AXMenu");
        assert_eq!(mac_ax_role("menubar"), "AXMenuBar");
        assert_eq!(mac_ax_role("menuitem"), "AXMenuItem");
        assert_eq!(mac_ax_role("menuitemcheckbox"), "AXMenuItem");
        assert_eq!(mac_ax_role("menuitemradio"), "AXMenuItem");
        assert_eq!(mac_ax_role("toolbar"), "AXToolbar");
        assert_eq!(mac_ax_role("table"), "AXTable");
        assert_eq!(mac_ax_role("grid"), "AXTable");
        assert_eq!(mac_ax_role("row"), "AXRow");
        assert_eq!(mac_ax_role("cell"), "AXCell");
        assert_eq!(mac_ax_role("gridcell"), "AXCell");
        assert_eq!(mac_ax_role("columnheader"), "AXCell");
        assert_eq!(mac_ax_role("separator"), "AXSplitter");

        // Dialogs
        assert_eq!(mac_ax_role("dialog"), "AXGroup");
        assert_eq!(mac_ax_subrole("dialog"), Some("AXDialog"));
        assert_eq!(mac_ax_role("alertdialog"), "AXGroup");
        assert_eq!(mac_ax_subrole("alertdialog"), Some("AXDialog"));

        // Landmarks
        assert_eq!(mac_ax_role("navigation"), "AXGroup");
        assert_eq!(mac_ax_subrole("navigation"), Some("AXLandmarkNavigation"));
        assert_eq!(mac_ax_role("main"), "AXGroup");
        assert_eq!(mac_ax_subrole("main"), Some("AXLandmarkMain"));
        assert_eq!(mac_ax_role("banner"), "AXGroup");
        assert_eq!(mac_ax_subrole("banner"), Some("AXLandmarkBanner"));
        assert_eq!(mac_ax_role("contentinfo"), "AXGroup");
        assert_eq!(mac_ax_subrole("contentinfo"), Some("AXLandmarkContentInfo"));
        assert_eq!(mac_ax_role("region"), "AXGroup");
        assert_eq!(mac_ax_subrole("region"), Some("AXLandmarkRegion"));
        assert_eq!(mac_ax_role("complementary"), "AXGroup");
        assert_eq!(
            mac_ax_subrole("complementary"),
            Some("AXLandmarkComplementary")
        );
        assert_eq!(mac_ax_role("search"), "AXGroup");
        assert_eq!(mac_ax_subrole("search"), Some("AXLandmarkSearch"));
        assert_eq!(mac_ax_role("form"), "AXGroup");
        assert_eq!(mac_ax_subrole("form"), Some("AXLandmarkForm"));

        // Live regions & document semantics
        assert_eq!(mac_ax_role("status"), "AXGroup");
        assert_eq!(mac_ax_subrole("status"), Some("AXApplicationStatus"));
        assert_eq!(mac_ax_role("alert"), "AXGroup");
        assert_eq!(mac_ax_subrole("alert"), Some("AXApplicationAlert"));
        assert_eq!(mac_ax_role("log"), "AXGroup");
        assert_eq!(mac_ax_subrole("log"), Some("AXApplicationLog"));
        assert_eq!(mac_ax_subrole("tooltip"), Some("AXUserInterfaceTooltip"));
        assert_eq!(mac_ax_subrole("article"), Some("AXDocumentArticle"));
        assert_eq!(mac_ax_subrole("note"), Some("AXDocumentNote"));
    }

    #[test]
    fn is_meaningful_mac_node_elides_anonymous_generics_and_keeps_attributed_nodes() {
        let plain_generic = node(1, "generic");
        assert!(!is_meaningful_mac_node(&plain_generic));

        let mut with_test_id = node(2, "generic");
        with_test_id.test_id = "chat-shell".into();
        assert!(is_meaningful_mac_node(&with_test_id));

        let mut with_live = node(3, "generic");
        with_live.live_region = Some("polite");
        assert!(is_meaningful_mac_node(&with_live));

        let mut with_expanded = node(4, "generic");
        with_expanded.expanded = Some(false);
        assert!(is_meaningful_mac_node(&with_expanded));

        let mut with_pressed = node(5, "generic");
        with_pressed.pressed = Some(TriState::False);
        assert!(is_meaningful_mac_node(&with_pressed));

        let mut with_checked = node(6, "generic");
        with_checked.checked = Some(false);
        assert!(is_meaningful_mac_node(&with_checked));

        assert!(is_meaningful_mac_node(&node(7, "main")));
        assert!(is_meaningful_mac_node(&node(8, "status")));
    }

    #[cfg(target_os = "macos")]
    unsafe fn ns_str_to_option(obj: *mut objc::runtime::Object) -> Option<String> {
        use std::ffi::{CStr, c_char};
        use objc::{class, msg_send, runtime::BOOL, runtime::YES, sel, sel_impl};

        if obj.is_null() {
            return None;
        }
        let is_str: BOOL = msg_send![obj, isKindOfClass: class!(NSString)];
        assert_eq!(is_str, YES, "expected NSString");
        let utf8: *const c_char = msg_send![obj, UTF8String];
        if utf8.is_null() {
            None
        } else {
            Some(CStr::from_ptr(utf8).to_string_lossy().into_owned())
        }
    }

    #[cfg(target_os = "macos")]
    unsafe fn ns_num_i64(obj: *mut objc::runtime::Object) -> i64 {
        use objc::{class, msg_send, runtime::BOOL, runtime::YES, sel, sel_impl};

        assert!(!obj.is_null(), "expected non-null NSNumber");
        let is_num: BOOL = msg_send![obj, isKindOfClass: class!(NSNumber)];
        assert_eq!(is_num, YES, "expected NSNumber");
        msg_send![obj, longLongValue]
    }

    #[cfg(target_os = "macos")]
    unsafe fn ns_num_f64(obj: *mut objc::runtime::Object) -> f64 {
        use objc::{class, msg_send, runtime::BOOL, runtime::YES, sel, sel_impl};

        assert!(!obj.is_null(), "expected non-null NSNumber");
        let is_num: BOOL = msg_send![obj, isKindOfClass: class!(NSNumber)];
        assert_eq!(is_num, YES, "expected NSNumber");
        msg_send![obj, doubleValue]
    }

    #[cfg(target_os = "macos")]
    unsafe fn ns_array_objects(arr: *mut objc::runtime::Object) -> Vec<*mut objc::runtime::Object> {
        use objc::{msg_send, sel, sel_impl};

        if arr.is_null() {
            return Vec::new();
        }
        let count: usize = msg_send![arr, count];
        let mut out = Vec::with_capacity(count);
        for idx in 0..count {
            let item: *mut objc::runtime::Object = msg_send![arr, objectAtIndex: idx];
            out.push(item);
        }
        out
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_nsaccessibility_elements_expose_tree_properties_and_dispatch_actions() {
        use objc::rc::autoreleasepool;
        use objc::runtime::{BOOL, NO, Object, YES};
        use objc::{class, msg_send, sel, sel_impl};

        autoreleasepool(|| {
            let mut host = crate::host::BakeDesktopHost::new(390.0, 844.0, 1.0);
            let handle = host.host_handle();

            let mut root = node(1, "generic");
            let mut anon_wrapper = node(2, "generic");

            let mut main = node(3, "main");
            main.test_id = "main-area".into();

            let mut heading = node(4, "heading");
            heading.label = "Accessibility".into();
            heading.test_id = "page-heading".into();
            heading.heading_level = 2;
            let mut heading_text = node(5, "text");
            heading_text.label = "Accessibility".into();
            heading.children.push(heading_text);

            let mut toggle_btn = node(6, "button");
            toggle_btn.label = "Bold".into();
            toggle_btn.test_id = "bold".into();
            toggle_btn.hint = "Toggles bold text".into();
            toggle_btn.pressed = Some(TriState::True);

            let mut disclosure = node(7, "button");
            disclosure.label = "Model".into();
            disclosure.test_id = "model-btn".into();
            disclosure.expanded = Some(false);
            disclosure.has_popup = Some("dialog".into());

            let mut switch = node(8, "switch");
            switch.label = "Fast mode".into();
            switch.test_id = "fast-toggle".into();
            switch.checked = Some(true);

            let mut search = node(9, "searchbox");
            search.label = "Search threads".into();
            search.test_id = "thread-search".into();
            search.value = "relay".into();
            search.focused = true;
            search.required = true;

            let mut slider = node(10, "slider");
            slider.label = "Volume".into();
            slider.test_id = "volume".into();
            slider.range_min = Some(0.0);
            slider.range_max = Some(10.0);
            slider.range_now = Some(4.0);
            slider.value_text = "40 percent".into();

            let mut tablist = node(11, "tablist");
            tablist.test_id = "tabs".into();
            let mut tab = node(12, "tab");
            tab.label = "Chat".into();
            tab.test_id = "tab-chat".into();
            tab.selected = true;
            tablist.children.push(tab);

            let mut dialog = node(13, "dialog");
            dialog.label = "Choose model".into();
            dialog.test_id = "model-dialog".into();
            dialog.modal = true;

            let mut status = node(14, "status");
            status.test_id = "conn-status".into();
            status.live_region = Some("polite");

            let mut toolbar = node(15, "toolbar");
            toolbar.test_id = "control-rail".into();

            main.children = vec![
                heading,
                toggle_btn,
                disclosure,
                switch,
                search,
                slider,
                tablist,
                dialog,
                status,
                toolbar,
            ];
            anon_wrapper.children.push(main);
            root.children.push(anon_wrapper);

            let ax_tree = mac::TestAxTree::build(&root, &handle);
            // Anonymous generic wrappers (keys 1 and 2) were elided, promoting `main`.
            assert_eq!(ax_tree.roots.len(), 1);
            assert_ne!(ax_tree.focused, 0);

            unsafe {
                let main_el = ax_tree.roots[0] as *mut Object;
                let is_el: BOOL = msg_send![main_el, isAccessibilityElement];
                assert_eq!(is_el, YES);
                assert_eq!(
                    ns_str_to_option(msg_send![main_el, accessibilityRole]).as_deref(),
                    Some("AXGroup")
                );
                assert_eq!(
                    ns_str_to_option(msg_send![main_el, accessibilitySubrole]).as_deref(),
                    Some("AXLandmarkMain")
                );
                assert_eq!(
                    ns_str_to_option(msg_send![main_el, accessibilityIdentifier]).as_deref(),
                    Some("main-area")
                );

                let children = ns_array_objects(msg_send![main_el, accessibilityChildren]);
                assert_eq!(children.len(), 10);

                // 0: Heading (AXHeading, level 2, title="Accessibility", child text elided)
                let h_el = children[0];
                assert_eq!(
                    ns_str_to_option(msg_send![h_el, accessibilityRole]).as_deref(),
                    Some("AXHeading")
                );
                assert_eq!(
                    ns_str_to_option(msg_send![h_el, accessibilityTitle]).as_deref(),
                    Some("Accessibility")
                );
                assert_eq!(
                    ns_str_to_option(msg_send![h_el, accessibilityIdentifier]).as_deref(),
                    Some("page-heading")
                );
                assert_eq!(ns_num_i64(msg_send![h_el, accessibilityValue]), 2);
                assert!(ns_array_objects(msg_send![h_el, accessibilityChildren]).is_empty());
                let h_parent: *mut Object = msg_send![h_el, accessibilityParent];
                assert_eq!(h_parent, main_el);

                // 1: Toggle button (AXButton + AXToggle subrole + value 1 + help text)
                let bold_el = children[1];
                assert_eq!(
                    ns_str_to_option(msg_send![bold_el, accessibilityRole]).as_deref(),
                    Some("AXButton")
                );
                assert_eq!(
                    ns_str_to_option(msg_send![bold_el, accessibilitySubrole]).as_deref(),
                    Some("AXToggle")
                );
                assert_eq!(
                    ns_str_to_option(msg_send![bold_el, accessibilityHelp]).as_deref(),
                    Some("Toggles bold text")
                );
                assert_eq!(ns_num_i64(msg_send![bold_el, accessibilityValue]), 1);
                let pressed: BOOL = msg_send![bold_el, accessibilityPerformPress];
                assert_eq!(pressed, YES);

                // 2: Disclosure button with hasPopup -> showMenu succeeds, expanded=NO
                let disc_el = children[2];
                let disc_expanded: BOOL = msg_send![disc_el, isAccessibilityExpanded];
                assert_eq!(disc_expanded, NO);
                let shown: BOOL = msg_send![disc_el, accessibilityPerformShowMenu];
                assert_eq!(shown, YES);

                // 3: Switch (AXCheckBox + AXSwitch + value 1)
                let sw_el = children[3];
                assert_eq!(
                    ns_str_to_option(msg_send![sw_el, accessibilityRole]).as_deref(),
                    Some("AXCheckBox")
                );
                assert_eq!(
                    ns_str_to_option(msg_send![sw_el, accessibilitySubrole]).as_deref(),
                    Some("AXSwitch")
                );
                assert_eq!(ns_num_i64(msg_send![sw_el, accessibilityValue]), 1);

                // 4: Searchbox (AXTextField + AXSearchField + focused + required + value)
                let search_el = children[4];
                assert_eq!(search_el as usize, ax_tree.focused);
                assert_eq!(
                    ns_str_to_option(msg_send![search_el, accessibilityRole]).as_deref(),
                    Some("AXTextField")
                );
                assert_eq!(
                    ns_str_to_option(msg_send![search_el, accessibilitySubrole]).as_deref(),
                    Some("AXSearchField")
                );
                assert_eq!(
                    ns_str_to_option(msg_send![search_el, accessibilityValue]).as_deref(),
                    Some("relay")
                );
                let search_focused: BOOL = msg_send![search_el, isAccessibilityFocused];
                let search_required: BOOL = msg_send![search_el, isAccessibilityRequired];
                assert_eq!(search_focused, YES);
                assert_eq!(search_required, YES);
                let next_q = mac::make_ns_string("codex");
                let _: () = msg_send![search_el, setAccessibilityValue: next_q];

                // 5: Slider (AXSlider, min=0, max=10, value=4.0, valueDescription, increment/decrement)
                let slider_el = children[5];
                assert_eq!(
                    ns_str_to_option(msg_send![slider_el, accessibilityRole]).as_deref(),
                    Some("AXSlider")
                );
                assert_eq!(ns_num_f64(msg_send![slider_el, accessibilityMinValue]), 0.0);
                assert_eq!(ns_num_f64(msg_send![slider_el, accessibilityMaxValue]), 10.0);
                assert_eq!(ns_num_f64(msg_send![slider_el, accessibilityValue]), 4.0);
                assert_eq!(
                    ns_str_to_option(msg_send![slider_el, accessibilityValueDescription]).as_deref(),
                    Some("40 percent")
                );
                let inc_ok: BOOL = msg_send![slider_el, accessibilityPerformIncrement];
                assert_eq!(inc_ok, YES);
                let dec_ok: BOOL = msg_send![slider_el, accessibilityPerformDecrement];
                assert_eq!(dec_ok, YES);
                let num_val: *mut Object = msg_send![class!(NSNumber), numberWithDouble: 8.0f64];
                let _: () = msg_send![slider_el, setAccessibilityValue: num_val];

                // 6: TabList -> Tab (AXTabGroup -> AXRadioButton / AXTabButton, selected=YES)
                let tablist_el = children[6];
                assert_eq!(
                    ns_str_to_option(msg_send![tablist_el, accessibilityRole]).as_deref(),
                    Some("AXTabGroup")
                );
                let tab_children = ns_array_objects(msg_send![tablist_el, accessibilityChildren]);
                assert_eq!(tab_children.len(), 1);
                let tab_el = tab_children[0];
                assert_eq!(
                    ns_str_to_option(msg_send![tab_el, accessibilityRole]).as_deref(),
                    Some("AXRadioButton")
                );
                assert_eq!(
                    ns_str_to_option(msg_send![tab_el, accessibilitySubrole]).as_deref(),
                    Some("AXTabButton")
                );
                let tab_selected: BOOL = msg_send![tab_el, isAccessibilitySelected];
                assert_eq!(tab_selected, YES);

                // 7: Dialog (AXGroup + AXDialog + isAccessibilityModal=YES)
                let dialog_el = children[7];
                assert_eq!(
                    ns_str_to_option(msg_send![dialog_el, accessibilitySubrole]).as_deref(),
                    Some("AXDialog")
                );
                let dialog_modal: BOOL = msg_send![dialog_el, isAccessibilityModal];
                assert_eq!(dialog_modal, YES);

                // 8: Status live region (AXGroup + AXApplicationStatus)
                let status_el = children[8];
                assert_eq!(
                    ns_str_to_option(msg_send![status_el, accessibilitySubrole]).as_deref(),
                    Some("AXApplicationStatus")
                );

                // 9: Toolbar (AXToolbar)
                let toolbar_el = children[9];
                assert_eq!(
                    ns_str_to_option(msg_send![toolbar_el, accessibilityRole]).as_deref(),
                    Some("AXToolbar")
                );
            }

            assert!(host.has_pending_host_commands());
            let (_drained, should_quit) = host.drain_host_commands();
            assert!(!should_quit);
        });
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_nsaccessibility_actions_mutate_live_bake_core_document() {
        use bake_core::tags::Tag;
        use objc::rc::autoreleasepool;
        use objc::runtime::{BOOL, Object, YES};
        use objc::{class, msg_send, sel, sel_impl};

        autoreleasepool(|| {
            let mut host = crate::host::BakeDesktopHost::new(390.0, 844.0, 1.0);
            unsafe {
                let root = host.doc.root;

                let cb = host.doc.create_node(Tag::Input);
                host.doc.set_attr(cb, "type", Some("checkbox"));
                host.doc.set_attr(cb, "aria-label", Some("Remember me"));
                host.doc.set_attr(cb, "data-testid", Some("remember"));
                host.doc.insert_node(root, cb, std::ptr::null_mut());

                let sw = host.doc.create_node(Tag::Switch);
                host.doc.set_attr(sw, "aria-label", Some("Fast mode"));
                host.doc.set_attr(sw, "data-testid", Some("fast-switch"));
                host.doc.insert_node(root, sw, std::ptr::null_mut());

                let slider = host.doc.create_node(Tag::Input);
                host.doc.set_attr(slider, "type", Some("range"));
                host.doc.set_attr(slider, "aria-label", Some("Volume"));
                host.doc.set_attr(slider, "min", Some("0"));
                host.doc.set_attr(slider, "max", Some("10"));
                host.doc.set_attr(slider, "value", Some("4"));
                host.doc.set_attr(slider, "data-testid", Some("volume"));
                host.doc.insert_node(root, slider, std::ptr::null_mut());

                let search = host.doc.create_node(Tag::Input);
                host.doc.set_attr(search, "type", Some("search"));
                host.doc.set_attr(search, "aria-label", Some("Search"));
                host.doc.set_attr(search, "data-testid", Some("search"));
                host.doc.insert_node(root, search, std::ptr::null_mut());

                let email = host.doc.create_node(Tag::Input);
                host.doc.set_attr(email, "type", Some("text"));
                host.doc.set_attr(email, "aria-label", Some("Email"));
                host.doc.set_attr(email, "data-testid", Some("email"));
                host.doc.insert_node(root, email, std::ptr::null_mut());
            }
            host.commit_current();

            let tree = host.a11y_tree().expect("live a11y tree");
            let ax_tree = mac::TestAxTree::build(&tree, &host.host_handle());
            assert_eq!(ax_tree.roots.len(), 5);

            unsafe {
                // 0: Checkbox -> press toggles checked false -> true
                let cb_el = ax_tree.roots[0] as *mut Object;
                assert_eq!(
                    ns_str_to_option(msg_send![cb_el, accessibilityRole]).as_deref(),
                    Some("AXCheckBox")
                );
                assert_eq!(
                    ns_str_to_option(msg_send![cb_el, accessibilityIdentifier]).as_deref(),
                    Some("remember")
                );
                assert_eq!(ns_num_i64(msg_send![cb_el, accessibilityValue]), 0);
                let cb_ok: BOOL = msg_send![cb_el, accessibilityPerformPress];
                assert_eq!(cb_ok, YES);

                // 1: Switch -> press toggles checked false -> true
                let sw_el = ax_tree.roots[1] as *mut Object;
                assert_eq!(
                    ns_str_to_option(msg_send![sw_el, accessibilityRole]).as_deref(),
                    Some("AXCheckBox")
                );
                assert_eq!(
                    ns_str_to_option(msg_send![sw_el, accessibilitySubrole]).as_deref(),
                    Some("AXSwitch")
                );
                assert_eq!(ns_num_i64(msg_send![sw_el, accessibilityValue]), 0);
                let sw_ok: BOOL = msg_send![sw_el, accessibilityPerformPress];
                assert_eq!(sw_ok, YES);

                // 2: Slider -> setAccessibilityValue:(NSNumber 7.0) updates range_now 4.0 -> 7.0
                let slider_el = ax_tree.roots[2] as *mut Object;
                assert_eq!(
                    ns_str_to_option(msg_send![slider_el, accessibilityRole]).as_deref(),
                    Some("AXSlider")
                );
                assert_eq!(ns_num_f64(msg_send![slider_el, accessibilityValue]), 4.0);
                let seven: *mut Object = msg_send![class!(NSNumber), numberWithDouble: 7.0f64];
                let _: () = msg_send![slider_el, setAccessibilityValue: seven];

                // 3: Searchbox -> setAccessibilityValue:("rust") updates value
                let search_el = ax_tree.roots[3] as *mut Object;
                assert_eq!(
                    ns_str_to_option(msg_send![search_el, accessibilityRole]).as_deref(),
                    Some("AXTextField")
                );
                assert_eq!(
                    ns_str_to_option(msg_send![search_el, accessibilitySubrole]).as_deref(),
                    Some("AXSearchField")
                );
                let rust_str = mac::make_ns_string("rust");
                let _: () = msg_send![search_el, setAccessibilityValue: rust_str];

                // 4: Email textbox -> setAccessibilityValue:("a@b.c") + setAccessibilityFocused:(YES)
                let email_el = ax_tree.roots[4] as *mut Object;
                assert_eq!(
                    ns_str_to_option(msg_send![email_el, accessibilityRole]).as_deref(),
                    Some("AXTextField")
                );
                let email_str = mac::make_ns_string("a@b.c");
                let _: () = msg_send![email_el, setAccessibilityValue: email_str];
                let _: () = msg_send![email_el, setAccessibilityFocused: YES];
            }

            let (processed, should_quit) = host.drain_host_commands();
            assert!(!should_quit);
            assert_eq!(processed, 6);

            let updated = host.a11y_tree().expect("updated a11y tree");
            let cb_after = updated.find_by_test_id("remember").unwrap();
            assert_eq!(cb_after.checked, Some(true));

            let sw_after = updated.find_by_test_id("fast-switch").unwrap();
            assert_eq!(sw_after.checked, Some(true));

            let slider_after = updated.find_by_test_id("volume").unwrap();
            assert_eq!(slider_after.range_now, Some(7.0));

            let search_after = updated.find_by_test_id("search").unwrap();
            assert_eq!(search_after.value, "rust");

            let email_after = updated.find_by_test_id("email").unwrap();
            assert_eq!(email_after.value, "a@b.c");
            assert!(email_after.focused);

            // Rebuild live BakeA11yElement tree from mutated doc and verify updated NSAccessibility reads.
            let ax_after = mac::TestAxTree::build(&updated, &host.host_handle());
            unsafe {
                let cb_el = ax_after.roots[0] as *mut Object;
                assert_eq!(ns_num_i64(msg_send![cb_el, accessibilityValue]), 1);

                let sw_el = ax_after.roots[1] as *mut Object;
                assert_eq!(ns_num_i64(msg_send![sw_el, accessibilityValue]), 1);

                let slider_el = ax_after.roots[2] as *mut Object;
                assert_eq!(ns_num_f64(msg_send![slider_el, accessibilityValue]), 7.0);

                let search_el = ax_after.roots[3] as *mut Object;
                assert_eq!(
                    ns_str_to_option(msg_send![search_el, accessibilityValue]).as_deref(),
                    Some("rust")
                );

                let email_el = ax_after.roots[4] as *mut Object;
                assert_eq!(
                    ns_str_to_option(msg_send![email_el, accessibilityValue]).as_deref(),
                    Some("a@b.c")
                );
                let email_focused: BOOL = msg_send![email_el, isAccessibilityFocused];
                assert_eq!(email_focused, YES);
                assert_eq!(email_el as usize, ax_after.focused);
            }
        });
    }
}
