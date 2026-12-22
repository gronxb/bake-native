//! `GPUIView` `NSAccessibility` container installation, `MacA11yBridge` lifecycle/notifications,
//! and macOS live `BakeA11yElement` integration tests.

use std::cell::RefCell;
use std::ffi::c_void;
use std::rc::Weak;
use std::sync::{Arc, Mutex, Once};

use gpui::Window;
use objc::runtime::{BOOL, NO, Object, Sel};
use objc::{class, msg_send, sel, sel_impl};
use raw_window_handle::{HasWindowHandle, RawWindowHandle};

use super::cache::AxElementCache;
use super::mapping::point_in_frame;
use super::objc_ffi::{
    AxElementData, NSPoint, ViewA11yState, class_addMethod, host_hit_test_keys, ns_string,
    object_getClass, register_main_thread_host, registry, screen_point_to_view_top_left,
    sync_view_state, unregister_main_thread_host,
};
use crate::a11y::{A11yAnnouncement, DesktopA11yNode, is_chrome_part_key};
use crate::host::{BakeDesktopHost, DesktopHostHandle};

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
        st.ensure_elements();
        if st.elements.roots.is_empty() {
            return msg_send![class!(NSArray), array];
        }
        let ptrs: Vec<*mut Object> = st.elements.roots.iter().map(|&p| p as *mut Object).collect();
        msg_send![class!(NSArray), arrayWithObjects: ptrs.as_ptr() count: ptrs.len()]
    }
}

extern "C" fn view_ax_focused_element(this: &Object, _sel: Sel) -> *mut Object {
    unsafe {
        let key = this as *const Object as usize;
        let state = registry().lock().ok().and_then(|m| m.get(&key).cloned());
        if let Some(state) = state {
            if let Ok(mut st) = state.lock() {
                st.ensure_elements();
                if st.elements.focused != 0 {
                    return st.elements.focused as *mut Object;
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
        let Some((vx, vy)) =
            screen_point_to_view_top_left(this as *const Object as *mut Object, pt)
        else {
            return this as *const Object as *mut Object;
        };
        let Some(state) = state else {
            return this as *const Object as *mut Object;
        };
        // The elements answer for themselves once the view's lock is let go: they take it too.
        let (content_y_offset, roots) = match state.lock() {
            Ok(mut st) => {
                st.ensure_elements();
                (st.content_y_offset, st.elements.roots.clone())
            }
            Err(_) => return this as *const Object as *mut Object,
        };
        // Ask the live desktop host for its true CSS stacking-order / overflow-clipped /
        // modal-aware hit-test chain so NSAccessibility hit-testing matches real pointer dispatch.
        if let Some(hit_keys) = host_hit_test_keys(key, vx, vy, content_y_offset) {
            if let Ok(st) = state.lock() {
                for node_key in hit_keys {
                    let elem = st.elements.element_of(node_key);
                    if elem != 0 {
                        let raw: *mut c_void = *(*(elem as *const Object)).get_ivar("_data");
                        if !raw.is_null() {
                            let d = &*(raw as *const AxElementData);
                            for &child in d.children.iter().rev() {
                                let craw: *mut c_void =
                                    *(*(child as *const Object)).get_ivar("_data");
                                if !craw.is_null() {
                                    let cd = &*(craw as *const AxElementData);
                                    if is_chrome_part_key(cd.node_key)
                                        && point_in_frame(vx, vy, cd.frame)
                                    {
                                        return child as *mut Object;
                                    }
                                }
                            }
                        }
                        return elem as *mut Object;
                    }
                }
            }
            // The live host answered the hit test (e.g. backdrop, elided cover, or empty space):
            // never fall back to the legacy DOM-order frame search, which could hit a covered node.
            return this as *const Object as *mut Object;
        }
        for &root_ptr in roots.iter().rev() {
            let raw: *mut c_void = *(*(root_ptr as *const Object)).get_ivar("_data");
            if raw.is_null() {
                continue;
            }
            let inside = point_in_frame(vx, vy, (*(raw as *const AxElementData)).frame);
            if inside {
                let hit: *mut Object =
                    msg_send![root_ptr as *mut Object, accessibilityHitTest: pt];
                if !hit.is_null() {
                    return hit;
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

pub struct MacA11yBridge {
    ns_view: usize,
    state: Arc<Mutex<ViewA11yState>>,
    pending: Option<(Option<DesktopA11yNode>, Vec<A11yAnnouncement>)>,
}

impl MacA11yBridge {
    pub fn attach(
        window: &Window,
        host_handle: DesktopHostHandle,
        host: Weak<RefCell<BakeDesktopHost>>,
        content_y_offset: f32,
        _show_titlebar: bool,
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
            elements: AxElementCache::default(),
            dirty: true,
            last_focused_key: None,
            last_announcement_count: 0,
        }));
        if let Ok(mut reg) = registry().lock() {
            reg.insert(key, state.clone());
        }
        register_main_thread_host(key, host);
        Some(Self { ns_view: key, state, pending: None })
    }

    /// GPUI stops its display link while occluded. Ask the backing layer to
    /// display on the main loop, after GPUI has processed the invalidation.
    pub(crate) fn request_display(&self) {
        unsafe {
            let view = self.ns_view as *mut Object;
            let layer: *mut Object = msg_send![view, layer];
            let _: () = msg_send![layer, setNeedsDisplay];
        }
    }

    pub(crate) fn stage(&mut self, tree: Option<DesktopA11yNode>, announcements: Vec<A11yAnnouncement>) {
        self.pending = Some((tree, announcements));
    }

    pub(crate) fn publish_frame(&mut self) {
        if let Some((tree, announcements)) = self.pending.take() {
            self.sync(tree, &announcements);
        }
    }

    pub fn sync(
        &mut self,
        tree: Option<DesktopA11yNode>,
        announcements: &[A11yAnnouncement],
    ) {
        self.pending = None;
        sync_view_state(self.ns_view, &self.state, tree, announcements);
    }
}

impl Drop for MacA11yBridge {
    fn drop(&mut self) {
        unregister_main_thread_host(self.ns_view);
        if let Ok(mut reg) = registry().lock() {
            reg.remove(&self.ns_view);
        }
    }
}

#[cfg(test)]
#[path = "bridge_tests.rs"]
mod tests;
