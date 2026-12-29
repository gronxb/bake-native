//! Native window gestures for the unclaimed part of an app-drawn title bar.
//! Called during primary mouse down, after releasing the host borrow.

#[cfg(target_os = "macos")]
pub(crate) fn begin(window: &mut gpui::Window, clicks: usize) {
    use objc::runtime::Object;
    use objc::{msg_send, sel, sel_impl};

    if window.is_fullscreen() {
        return;
    }
    if clicks == 2 {
        // GPUI honors the user's AppKit preference (zoom, minimize or do nothing).
        window.titlebar_double_click();
        return;
    }
    let native = crate::visibility::extract_native_window_handle(window) as *mut Object;
    if native.is_null() {
        return;
    }
    // SAFETY: GPUI is dispatching this window's mouse down on the AppKit thread.
    // NSWindow needs the original left mouse event, not a synthesized location.
    unsafe {
        let event: *mut Object = msg_send![native, currentEvent];
        if !event.is_null() {
            let owner: *mut Object = msg_send![event, window];
            let kind: usize = msg_send![event, type];
            if owner == native && kind == 1 {
                let _: () = msg_send![native, performWindowDragWithEvent: event];
            }
        }
    }
}

#[cfg(target_os = "macos")]
pub(crate) fn suppress_native_move(window: &gpui::Window) {
    use objc::runtime::{Object, BOOL, NO, YES};
    use objc::{class, msg_send, sel, sel_impl};

    let native = crate::visibility::extract_native_window_handle(window) as *mut Object;
    if native.is_null() {
        return;
    }
    // SAFETY: AppKit dispatches the press on the main thread. Restore on the next
    // main-queue turn even if a modal or window close swallows mouse-up.
    unsafe {
        let movable: BOOL = msg_send![native, isMovable];
        if movable == NO {
            return;
        }
        let retained = objc::rc::StrongPtr::retain(native);
        let _: () = msg_send![native, setMovable: NO];
        let restore = block::ConcreteBlock::new(move || {
            let _: () = msg_send![*retained, setMovable: YES];
        }).copy();
        let queue: *mut Object = msg_send![class!(NSOperationQueue), mainQueue];
        let _: () = msg_send![queue, addOperationWithBlock: &*restore];
    }
}

#[cfg(target_os = "windows")]
fn caption_command(clicks: usize, maximized: bool) -> u32 {
    use windows::Win32::UI::WindowsAndMessaging::{HTCAPTION, SC_MAXIMIZE, SC_MOVE, SC_RESTORE};
    match (clicks, maximized) {
        (2, true) => SC_RESTORE,
        (2, false) => SC_MAXIMIZE,
        _ => SC_MOVE | HTCAPTION,
    }
}

#[cfg(target_os = "windows")]
pub(crate) fn begin(window: &mut gpui::Window, clicks: usize) {
    use std::ffi::c_void;
    use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{GetMessagePos, PostMessageW, WM_SYSCOMMAND};

    #[link(name = "user32")]
    unsafe extern "system" {
        fn GetCapture() -> *mut c_void;
        fn ReleaseCapture() -> i32;
    }

    let hwnd = HWND(crate::visibility::extract_native_window_handle(window) as *mut c_void);
    if hwnd.0.is_null() || window.is_fullscreen() {
        return;
    }
    let command = caption_command(clicks, window.is_maximized());
    // SAFETY: the HWND belongs to this UI thread. GPUI captures on WM_LBUTTONDOWN.
    // Release only our capture, then let GPUI restore its input callback before the
    // system enters its move loop. WM_NCLBUTTONDOWN would redispatch a second press.
    unsafe {
        let point = GetMessagePos();
        if GetCapture() == hwnd.0 && ReleaseCapture() == 0 {
            return;
        }
        let _ = PostMessageW(
            Some(hwnd),
            WM_SYSCOMMAND,
            WPARAM(command as usize),
            LPARAM(point as isize),
        );
    }
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
pub(crate) fn begin(window: &mut gpui::Window, clicks: usize) {
    if !window.is_fullscreen() {
        if clicks == 2 {
            window.zoom_window();
        } else {
            window.start_window_move();
        }
    }
}

#[cfg(all(test, target_os = "windows"))]
#[test]
fn caption_drags_and_double_clicks_use_native_commands() {
    use windows::Win32::UI::WindowsAndMessaging::{HTCAPTION, SC_MAXIMIZE, SC_MOVE, SC_RESTORE};
    assert_eq!(caption_command(1, false), SC_MOVE | HTCAPTION);
    assert_eq!(caption_command(1, true), SC_MOVE | HTCAPTION);
    assert_eq!(caption_command(2, false), SC_MAXIMIZE);
    assert_eq!(caption_command(2, true), SC_RESTORE);
}
