//! Windows ends the session (sign-out, restart, shutdown): it sends the window `WM_ENDSESSION` and
//! stops the process once that is answered, without `WM_CLOSE` and without the end of the message
//! loop. So the last module calls are finished inside the message.
#![cfg(target_os = "windows")]

use std::ffi::c_void;

use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::UI::Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass};
use windows::Win32::UI::WindowsAndMessaging::{WM_ENDSESSION, WM_NCDESTROY};

use crate::host::DesktopHostHandle;

const SUBCLASS_ID: usize = 0x4241_4B45; // "BAKE"

/// Finish the module calls of `host` when the session ends while `window` is open.
pub(super) fn attach(window: usize, host: DesktopHostHandle) {
    let host = Box::into_raw(Box::new(host));
    // SAFETY: `window` is the live window of this thread; the box goes back in WM_NCDESTROY.
    unsafe {
        if !SetWindowSubclass(HWND(window as *mut c_void), Some(on_message), SUBCLASS_ID, host as usize).as_bool() {
            drop(Box::from_raw(host));
        }
    }
}

unsafe extern "system" fn on_message(
    window: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    id: usize,
    host: usize,
) -> LRESULT {
    let host = host as *mut DesktopHostHandle;
    // SAFETY: `attach` leaked `host` for this subclass, and only the window's last message frees it.
    unsafe {
        match message {
            // 0: another app stopped the sign-out.
            WM_ENDSESSION if wparam.0 != 0 => (*host).finish_module_calls(),
            WM_NCDESTROY => {
                let _ = RemoveWindowSubclass(window, Some(on_message), id);
                drop(Box::from_raw(host));
            }
            _ => {}
        }
        DefSubclassProc(window, message, wparam, lparam)
    }
}
