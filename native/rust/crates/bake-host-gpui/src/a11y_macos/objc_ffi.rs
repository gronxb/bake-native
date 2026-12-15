//! Objective-C / AppKit FFI types, geometry conversions, element backing data, and per-NSView
//! accessibility registry.

use std::collections::HashMap;
use std::ffi::{CString, c_char, c_void};
use std::sync::{Arc, Mutex, OnceLock};

use bake_core::a11y::TriState;
use bake_core::style::Frame;
use objc::runtime::{BOOL, Class, Object, Sel, YES};
use objc::{Encode, Encoding, class, msg_send, sel, sel_impl};

use super::element::AxElementCache;
use super::mapping::{AxTextField, view_local_y, view_point_y_top_left};
use crate::a11y::DesktopA11yNode;
use crate::host::DesktopHostHandle;

#[repr(C)]
#[derive(Copy, Clone, Debug, Default)]
pub(super) struct NSPoint {
    pub x: f64,
    pub y: f64,
}

#[repr(C)]
#[derive(Copy, Clone, Debug, Default)]
pub(super) struct NSSize {
    pub width: f64,
    pub height: f64,
}

#[repr(C)]
#[derive(Copy, Clone, Debug, Default)]
pub(super) struct NSRect {
    pub origin: NSPoint,
    pub size: NSSize,
}

/// `NSRange`: a location and a length, in UTF-16 units of a string.
#[repr(C)]
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq)]
pub(super) struct NSRange {
    pub location: usize,
    pub length: usize,
}

unsafe impl Encode for NSRange {
    fn encode() -> Encoding {
        unsafe { Encoding::from_str("{_NSRange=QQ}") }
    }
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
    pub(super) fn object_getClass(obj: *mut Object) -> *mut Class;
    pub(super) fn class_addMethod(
        cls: *mut Class,
        name: Sel,
        imp: *const c_void,
        types: *const c_char,
    ) -> BOOL;
}

#[link(name = "AppKit", kind = "framework")]
unsafe extern "C" {
    pub(super) fn NSAccessibilityPostNotification(element: *mut Object, notification: *mut Object);
    /// AppKit's words for a role and subrole (`"button"`, `"switch"`); `subrole` may be nil.
    pub(super) fn NSAccessibilityRoleDescription(
        role: *mut Object,
        subrole: *mut Object,
    ) -> *mut Object;
    pub(super) fn NSAccessibilityPostNotificationWithUserInfo(
        element: *mut Object,
        notification: *mut Object,
        user_info: *mut Object,
    );
    /// AppKit's words for an action (`"press"`); nil for one it does not know.
    pub(super) fn NSAccessibilityActionDescription(action: *mut Object) -> *mut Object;
}

pub(super) struct AxElementData {
    pub ns_view: usize,
    pub parent: usize,
    pub node_key: u64,
    pub role: &'static str,
    pub label: String,
    pub value: String,
    pub value_text: String,
    pub hint: String,
    pub test_id: String,
    pub frame: Frame,
    pub disabled: bool,
    pub focused: bool,
    pub selected: bool,
    pub modal: bool,
    pub required: bool,
    pub has_popup: Option<String>,
    pub checked: Option<bool>,
    pub checked_mixed: bool,
    pub pressed: Option<TriState>,
    pub expanded: Option<bool>,
    pub heading_level: u8,
    pub range_min: Option<f64>,
    pub range_max: Option<f64>,
    pub range_now: Option<f64>,
    pub scrolls_x: bool,
    pub scrolls_y: bool,
    /// A text field's text and selection, for AppKit's text attributes.
    pub text_field: Option<AxTextField>,
    /// A native select: a pop-up button whose options a press shows, and whose value is chosen
    /// from them, never typed.
    pub select: bool,
    pub children: Vec<usize>,
    pub host_handle: DesktopHostHandle,
}

pub(super) struct ViewA11yState {
    pub ns_view: usize,
    pub content_y_offset: f32,
    pub host_handle: DesktopHostHandle,
    pub tree: Option<DesktopA11yNode>,
    /// The elements that stand for `tree`, once `dirty` is cleared.
    pub elements: AxElementCache,
    pub dirty: bool,
}

impl ViewA11yState {
    /// Brings the elements up to date with the tree, when it changed since they were built.
    pub(super) unsafe fn ensure_elements(&mut self) {
        if !self.dirty {
            return;
        }
        self.dirty = false;
        self.elements.rebuild(
            self.tree.as_ref(),
            self.ns_view,
            self.content_y_offset,
            &self.host_handle,
        );
    }
}

/// Brings the elements of the view `ns_view` up to date with its tree. Nothing happens for a view
/// that is gone, or while this thread is already at work on that view's elements.
pub(super) unsafe fn refresh_view_elements(ns_view: usize) {
    let state = registry().lock().ok().and_then(|views| views.get(&ns_view).cloned());
    if let Some(state) = state {
        if let Ok(mut st) = state.try_lock() {
            st.ensure_elements();
        }
    }
}

/// An `NSString` as text.
pub(super) unsafe fn ns_string_text(string: *mut Object) -> Option<String> {
    if string.is_null() {
        return None;
    }
    let is_string: BOOL = msg_send![string, isKindOfClass: class!(NSString)];
    if is_string != YES {
        return None;
    }
    let utf8: *const c_char = msg_send![string, UTF8String];
    if utf8.is_null() {
        return None;
    }
    Some(std::ffi::CStr::from_ptr(utf8).to_string_lossy().into_owned())
}

pub(super) fn registry() -> &'static Mutex<HashMap<usize, Arc<Mutex<ViewA11yState>>>> {
    static REG: OnceLock<Mutex<HashMap<usize, Arc<Mutex<ViewA11yState>>>>> = OnceLock::new();
    REG.get_or_init(|| Mutex::new(HashMap::new()))
}

pub(super) unsafe fn ns_string(s: &str) -> *mut Object {
    let safe = s.replace('\0', "");
    let Ok(cstr) = CString::new(safe) else {
        return std::ptr::null_mut();
    };
    msg_send![class!(NSString), stringWithUTF8String: cstr.as_ptr()]
}

pub(super) unsafe fn view_rect_to_screen(ns_view: *mut Object, frame: Frame) -> NSRect {
    if ns_view.is_null() {
        return NSRect::default();
    }
    let win: *mut Object = msg_send![ns_view, window];
    if win.is_null() {
        return NSRect::default();
    }
    let bounds: NSRect = msg_send![ns_view, bounds];
    let flipped: BOOL = msg_send![ns_view, isFlipped];
    let y = view_local_y(frame.y, frame.h, bounds.size.height, flipped == YES);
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
    let win_rect: NSRect =
        msg_send![ns_view, convertRect: local toView: std::ptr::null_mut::<Object>()];
    msg_send![win, convertRectToScreen: win_rect]
}

pub(super) unsafe fn screen_point_to_view_top_left(
    ns_view: *mut Object,
    pt: NSPoint,
) -> Option<(f32, f32)> {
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
    let local: NSPoint =
        msg_send![ns_view, convertPoint: win_rect.origin fromView: std::ptr::null_mut::<Object>()];
    let bounds: NSRect = msg_send![ns_view, bounds];
    let flipped: BOOL = msg_send![ns_view, isFlipped];
    let y = view_point_y_top_left(local.y, bounds.size.height, flipped == YES);
    Some((local.x as f32, y))
}
