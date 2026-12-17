//! Desktop window visibility observers for `document.visibilityState` & `visibilitychange` (#242).
//!
//! - **Windows**: Installs a `SetWindowSubclass` hook (`comctl32.dll`) on the GPUI `HWND`
//!   tracking `WM_SIZE` (`SIZE_MINIMIZED` vs `SIZE_RESTORED`/`SIZE_MAXIMIZED`) and
//!   `WM_ACTIVATEAPP` (`wParam != 0`), computing `visible = !minimized && app_active`.
//! - **macOS**: Registers an `NSNotificationCenter` observer on the GPUI `NSWindow` for
//!   `NSWindowDidChangeOcclusionStateNotification`, `NSApplicationDidHideNotification`, and
//!   `NSApplicationDidUnhideNotification`, computing
//!   `visible = (occlusionState & NSWindowOcclusionStateVisible) != 0 && ![NSApp isHidden]`.

#![allow(unsafe_op_in_unsafe_fn)]

use gpui::Window;
use raw_window_handle::{HasWindowHandle, RawWindowHandle};

use crate::host::DesktopHostHandle;

/// Extract the platform native window pointer (`HWND` on Windows, `NSWindow *` on macOS)
/// as a `usize` (`0` if unavailable).
pub fn extract_native_window_handle(window: &Window) -> usize {
    let Ok(wh) = HasWindowHandle::window_handle(window) else {
        return 0;
    };
    match wh.as_raw() {
        #[cfg(target_os = "windows")]
        RawWindowHandle::Win32(h) => h.hwnd.get() as usize,
        #[cfg(target_os = "macos")]
        RawWindowHandle::AppKit(h) => unsafe {
            use objc::runtime::Object;
            use objc::{msg_send, sel, sel_impl};
            let ns_view = h.ns_view.as_ptr() as *mut Object;
            if ns_view.is_null() {
                0
            } else {
                let ns_win: *mut Object = msg_send![ns_view, window];
                ns_win as usize
            }
        },
        _ => 0,
    }
}

/// Disable AppKit's open-zoom spring animation (`NSWindowAnimationBehaviorNone`) and order the
/// window front immediately so the very first rendered frame is at exact 1.0x geometry.
#[cfg(target_os = "macos")]
pub(crate) fn show_macos_window_without_animation(window: &Window) {
    let raw = extract_native_window_handle(window);
    if raw == 0 {
        return;
    }
    unsafe {
        use objc::runtime::Object;
        use objc::{msg_send, sel, sel_impl};
        const NS_WINDOW_ANIMATION_BEHAVIOR_NONE: isize = 2;
        let ns_win = raw as *mut Object;
        let _: () = msg_send![ns_win, setAnimationBehavior: NS_WINDOW_ANIMATION_BEHAVIOR_NONE];
        let _: () = msg_send![ns_win, makeKeyAndOrderFront: std::ptr::null_mut::<Object>()];
    }
}

pub struct WindowVisibilityObserver {
    #[cfg(target_os = "windows")]
    _inner: win32::WinVisibilityObserver,
    #[cfg(target_os = "macos")]
    _inner: macos::MacVisibilityObserver,
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    _marker: (),
}

impl WindowVisibilityObserver {
    pub fn attach(
        window: &Window,
        handle: DesktopHostHandle,
        start_visible: bool,
    ) -> Option<Self> {
        let raw = extract_native_window_handle(window);
        if raw == 0 {
            return None;
        }
        #[cfg(target_os = "windows")]
        {
            let _inner = win32::WinVisibilityObserver::attach(raw, handle, start_visible)?;
            Some(Self { _inner })
        }
        #[cfg(target_os = "macos")]
        {
            let _inner = macos::MacVisibilityObserver::attach(raw, handle, start_visible)?;
            Some(Self { _inner })
        }
        #[cfg(not(any(target_os = "windows", target_os = "macos")))]
        {
            let _ = (handle, start_visible);
            None
        }
    }
}

#[cfg(target_os = "windows")]
mod win32 {
    use std::ffi::c_void;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use crate::host::DesktopHostHandle;

    type HWND = *mut c_void;
    type WPARAM = usize;
    type LPARAM = isize;
    type LRESULT = isize;
    type BOOL = i32;

    const WM_SIZE: u32 = 0x0005;
    const WM_ACTIVATEAPP: u32 = 0x001C;
    const WM_NCDESTROY: u32 = 0x0082;

    const SIZE_RESTORED: usize = 0;
    const SIZE_MINIMIZED: usize = 1;
    const SIZE_MAXIMIZED: usize = 2;

    const SUBCLASS_ID: usize = 0x4241_4B45; // "BAKE"

    type SubclassProc =
        unsafe extern "system" fn(HWND, u32, WPARAM, LPARAM, usize, usize) -> LRESULT;

    #[link(name = "comctl32")]
    unsafe extern "system" {
        fn SetWindowSubclass(
            hwnd: HWND,
            pfn_subclass: SubclassProc,
            u_id_subclass: usize,
            dw_ref_data: usize,
        ) -> BOOL;
        fn RemoveWindowSubclass(
            hwnd: HWND,
            pfn_subclass: SubclassProc,
            u_id_subclass: usize,
        ) -> BOOL;
        fn DefSubclassProc(hwnd: HWND, u_msg: u32, w_param: WPARAM, l_param: LPARAM) -> LRESULT;
    }

    #[link(name = "user32")]
    unsafe extern "system" {
        fn IsIconic(hwnd: HWND) -> BOOL;
    }

    struct WinVisState {
        handle: DesktopHostHandle,
        minimized: bool,
        app_active: bool,
        last_visible: bool,
        owner_ptr: Arc<AtomicUsize>,
    }

    impl WinVisState {
        fn update_visibility(&mut self) {
            let visible = !self.minimized && self.app_active;
            if visible != self.last_visible {
                self.last_visible = visible;
                self.handle.set_visibility(visible);
            }
        }
    }

    unsafe extern "system" fn vis_subclass_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
        subclass_id: usize,
        ref_data: usize,
    ) -> LRESULT {
        let state_ptr = ref_data as *mut WinVisState;
        if !state_ptr.is_null() {
            match msg {
                WM_SIZE => {
                    let st = &mut *state_ptr;
                    match wparam {
                        SIZE_MINIMIZED => {
                            st.minimized = true;
                            st.update_visibility();
                        }
                        SIZE_RESTORED | SIZE_MAXIMIZED => {
                            st.minimized = false;
                            st.update_visibility();
                        }
                        _ => {}
                    }
                }
                WM_ACTIVATEAPP => {
                    let st = &mut *state_ptr;
                    st.app_active = wparam != 0;
                    st.update_visibility();
                }
                WM_NCDESTROY => {
                    let _ = RemoveWindowSubclass(hwnd, vis_subclass_proc, subclass_id);
                    let owner = (&*state_ptr).owner_ptr.clone();
                    let raw = owner.swap(0, Ordering::AcqRel);
                    if raw != 0 {
                        drop(Box::from_raw(raw as *mut WinVisState));
                    }
                }
                _ => {}
            }
        }
        DefSubclassProc(hwnd, msg, wparam, lparam)
    }

    pub struct WinVisibilityObserver {
        hwnd: usize,
        state_ptr: Arc<AtomicUsize>,
    }

    impl WinVisibilityObserver {
        pub fn attach(
            hwnd_raw: usize,
            handle: DesktopHostHandle,
            start_visible: bool,
        ) -> Option<Self> {
            let hwnd = hwnd_raw as HWND;
            let iconic = unsafe { IsIconic(hwnd) != 0 };
            let initial_visible = start_visible && !iconic;
            if !initial_visible {
                handle.set_visibility(false);
            }

            let owner_ptr = Arc::new(AtomicUsize::new(0));
            let state = Box::new(WinVisState {
                handle,
                minimized: iconic,
                app_active: start_visible,
                last_visible: initial_visible,
                owner_ptr: owner_ptr.clone(),
            });
            let raw = Box::into_raw(state) as usize;
            owner_ptr.store(raw, Ordering::Release);

            let ok = unsafe { SetWindowSubclass(hwnd, vis_subclass_proc, SUBCLASS_ID, raw) };
            if ok == 0 {
                let ptr = owner_ptr.swap(0, Ordering::AcqRel);
                if ptr != 0 {
                    unsafe { drop(Box::from_raw(ptr as *mut WinVisState)) };
                }
                return None;
            }

            Some(Self {
                hwnd: hwnd_raw,
                state_ptr: owner_ptr,
            })
        }
    }

    impl Drop for WinVisibilityObserver {
        fn drop(&mut self) {
            let raw = self.state_ptr.swap(0, Ordering::AcqRel);
            if raw != 0 {
                unsafe {
                    let _ = RemoveWindowSubclass(
                        self.hwnd as HWND,
                        vis_subclass_proc,
                        SUBCLASS_ID,
                    );
                    drop(Box::from_raw(raw as *mut WinVisState));
                }
            }
        }
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use std::ffi::{CString, c_void};
    use std::sync::OnceLock;

    use objc::declare::ClassDecl;
    use objc::runtime::{BOOL, Class, NO, Object, Sel};
    use objc::{class, msg_send, sel, sel_impl};

    use crate::host::DesktopHostHandle;

    const NS_WINDOW_OCCLUSION_STATE_VISIBLE: usize = 1 << 1;

    struct MacVisState {
        window: usize,
        handle: DesktopHostHandle,
    }

    unsafe fn nsstring(s: &str) -> *mut Object {
        let cstr = CString::new(s).unwrap();
        msg_send![class!(NSString), stringWithUTF8String: cstr.as_ptr()]
    }

    extern "C" fn on_visibility_changed(this: &Object, _cmd: Sel, _notif: *mut Object) {
        unsafe {
            let ptr: *mut c_void = *this.get_ivar("_state");
            if ptr.is_null() {
                return;
            }
            let st = &*(ptr as *const MacVisState);
            let win = st.window as *mut Object;
            if win.is_null() {
                return;
            }
            let occ: usize = msg_send![win, occlusionState];
            let app: *mut Object = msg_send![class!(NSApplication), sharedApplication];
            let hidden = if !app.is_null() {
                let h: BOOL = msg_send![app, isHidden];
                h != NO
            } else {
                false
            };
            let visible = (occ & NS_WINDOW_OCCLUSION_STATE_VISIBLE) != 0 && !hidden;
            st.handle.set_visibility(visible);
        }
    }

    fn observer_class() -> &'static Class {
        static CLS: OnceLock<&'static Class> = OnceLock::new();
        *CLS.get_or_init(|| {
            let mut decl = ClassDecl::new("BakeVisibilityObserver", class!(NSObject))
                .expect("failed to declare BakeVisibilityObserver");
            decl.add_ivar::<*mut c_void>("_state");
            unsafe {
                decl.add_method(
                    sel!(onVisibilityChanged:),
                    on_visibility_changed as extern "C" fn(&Object, Sel, *mut Object),
                );
            }
            decl.register()
        })
    }

    pub struct MacVisibilityObserver {
        observer: *mut Object,
        state_ptr: *mut MacVisState,
    }

    impl MacVisibilityObserver {
        pub fn attach(
            ns_window_raw: usize,
            handle: DesktopHostHandle,
            start_visible: bool,
        ) -> Option<Self> {
            let ns_window = ns_window_raw as *mut Object;
            if ns_window.is_null() {
                return None;
            }
            if !start_visible {
                handle.set_visibility(false);
            }
            unsafe {
                let cls = observer_class();
                let obs: *mut Object = msg_send![cls, new];
                if obs.is_null() {
                    return None;
                }
                let state_ptr = Box::into_raw(Box::new(MacVisState {
                    window: ns_window_raw,
                    handle,
                }));
                (*obs).set_ivar::<*mut c_void>("_state", state_ptr as *mut c_void);

                let center: *mut Object = msg_send![class!(NSNotificationCenter), defaultCenter];
                let n_occ = nsstring("NSWindowDidChangeOcclusionStateNotification");
                let n_hide = nsstring("NSApplicationDidHideNotification");
                let n_unhide = nsstring("NSApplicationDidUnhideNotification");

                let _: () = msg_send![
                    center,
                    addObserver: obs
                    selector: sel!(onVisibilityChanged:)
                    name: n_occ
                    object: ns_window
                ];
                let nil_obj: *mut Object = std::ptr::null_mut();
                let _: () = msg_send![
                    center,
                    addObserver: obs
                    selector: sel!(onVisibilityChanged:)
                    name: n_hide
                    object: nil_obj
                ];
                let _: () = msg_send![
                    center,
                    addObserver: obs
                    selector: sel!(onVisibilityChanged:)
                    name: n_unhide
                    object: nil_obj
                ];

                Some(Self {
                    observer: obs,
                    state_ptr,
                })
            }
        }
    }

    impl Drop for MacVisibilityObserver {
        fn drop(&mut self) {
            unsafe {
                if !self.observer.is_null() {
                    let center: *mut Object =
                        msg_send![class!(NSNotificationCenter), defaultCenter];
                    let _: () = msg_send![center, removeObserver: self.observer];
                    (*self.observer).set_ivar::<*mut c_void>("_state", std::ptr::null_mut());
                    let _: () = msg_send![self.observer, release];
                    self.observer = std::ptr::null_mut();
                }
                if !self.state_ptr.is_null() {
                    drop(Box::from_raw(self.state_ptr));
                    self.state_ptr = std::ptr::null_mut();
                }
            }
        }
    }
}
