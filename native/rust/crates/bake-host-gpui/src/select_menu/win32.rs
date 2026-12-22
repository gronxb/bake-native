//! Win32 native popup menu presenter (`CreatePopupMenu` + `AppendMenuW` + `TrackPopupMenuEx`)
//! attached to the GPUI `HWND` via `SetWindowSubclass`.
//!
//! Presenting through a posted `WM_APP` message guarantees `TrackPopupMenuEx` runs on the window's
//! own UI thread at the top level of the Win32 message loop — never nested inside a GPUI
//! `RefCell<BakeDesktopHost>` or `AppCell` borrow — so painting, UI Automation (`WM_GETOBJECT`),
//! and posted keyboard messages (`ArrowUp`/`ArrowDown`/`Enter`/`Escape`) work cleanly without
//! deadlocks or re-entrancy panics.

#![allow(unsafe_op_in_unsafe_fn)]

use std::ffi::c_void;
use std::mem::size_of;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use gpui::Window;
use raw_window_handle::{HasWindowHandle, RawWindowHandle};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
use windows::Win32::Graphics::Gdi::ClientToScreen;
use windows::Win32::UI::Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass};
use windows::Win32::UI::WindowsAndMessaging::{
    AppendMenuW, CreatePopupMenu, DestroyMenu, MF_CHECKED, MF_DISABLED, MF_ENABLED, MF_GRAYED,
    MF_STRING, MF_UNCHECKED, PostMessageW, SetForegroundWindow, TPM_LEFTALIGN, TPM_LEFTBUTTON,
    TPM_RETURNCMD, TPM_TOPALIGN, TPM_VERTICAL, TPMPARAMS, TrackPopupMenuEx, WM_APP, WM_NCDESTROY,
    WM_NULL,
};
use windows_core::PCWSTR;

use super::{
    SelectMenuRequest, compute_menu_anchor, escape_win32_menu_label, menu_command_id,
    resolve_menu_selection,
};
use crate::host::DesktopHostHandle;

const SELECT_MENU_SUBCLASS_ID: usize = 0x4241_4B53; // "BAKS"
const WM_BAKE_SHOW_SELECT_MENU: u32 = WM_APP + 0x42;

#[link(name = "user32")]
unsafe extern "system" {
    fn GetDpiForWindow(hwnd: *mut c_void) -> u32;
}

struct SubclassState {
    host_handle: DesktopHostHandle,
    content_y_offset: f32,
    scale_factor: f32,
    open_select_key: Arc<AtomicU64>,
    pending: Arc<Mutex<Option<SelectMenuRequest>>>,
    owner_ptr: Arc<AtomicUsize>,
}

fn to_wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

unsafe fn show_popup_menu(hwnd: HWND, state: &SubclassState, request: SelectMenuRequest) {
    if request.options.is_empty() {
        return;
    }
    let Ok(hmenu) = CreatePopupMenu() else {
        return;
    };

    for (idx, opt) in request.options.iter().enumerate() {
        let Some(cmd_id) = menu_command_id(idx) else {
            break;
        };
        let mut flags = MF_STRING
            | if opt.selected {
                MF_CHECKED
            } else {
                MF_UNCHECKED
            };
        if opt.disabled {
            flags |= MF_GRAYED | MF_DISABLED;
        } else {
            flags |= MF_ENABLED;
        }
        let label = to_wide(&escape_win32_menu_label(&opt.label));
        let _ = AppendMenuW(hmenu, flags, cmd_id, PCWSTR(label.as_ptr()));
    }

    let dpi = GetDpiForWindow(hwnd.0);
    let scale = if dpi > 0 {
        f64::from(dpi) / 96.0
    } else {
        f64::from(state.scale_factor.max(1.0))
    };
    let mut origin = POINT { x: 0, y: 0 };
    let _ = ClientToScreen(hwnd, &mut origin);
    let anchor = compute_menu_anchor(
        request.frame,
        state.content_y_offset,
        scale,
        (origin.x, origin.y),
    );
    let tpm = TPMPARAMS {
        cbSize: size_of::<TPMPARAMS>() as u32,
        rcExclude: RECT {
            left: anchor.exclude_left,
            top: anchor.exclude_top,
            right: anchor.exclude_right,
            bottom: anchor.exclude_bottom,
        },
    };

    state
        .open_select_key
        .store(request.node_key, Ordering::Release);
    let _ = SetForegroundWindow(hwnd);
    let flags =
        (TPM_LEFTALIGN | TPM_TOPALIGN | TPM_VERTICAL | TPM_RETURNCMD | TPM_LEFTBUTTON).0;
    let chosen = TrackPopupMenuEx(hmenu, flags, anchor.x, anchor.y, hwnd, Some(&tpm));
    state.open_select_key.store(0, Ordering::Release);
    // MSDN Q135788: ensure the menu closes cleanly after modal tracking returns.
    let _ = PostMessageW(Some(hwnd), WM_NULL, WPARAM(0), LPARAM(0));
    let _ = DestroyMenu(hmenu);

    if chosen.0 > 0 {
        if let Some(value) = resolve_menu_selection(&request.options, chosen.0 as u32) {
            state.host_handle.perform_a11y_action(
                request.node_key,
                "setValue",
                Some(value.to_owned()),
            );
        }
    }
}

unsafe extern "system" fn select_menu_subclass_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    subclass_id: usize,
    ref_data: usize,
) -> LRESULT {
    let state_ptr = ref_data as *mut SubclassState;
    if !state_ptr.is_null() {
        match msg {
            WM_BAKE_SHOW_SELECT_MENU => {
                let state = &*state_ptr;
                let request = state.pending.lock().ok().and_then(|mut slot| slot.take());
                if let Some(request) = request {
                    show_popup_menu(hwnd, state, request);
                }
                return LRESULT(0);
            }
            WM_NCDESTROY => {
                let _ = RemoveWindowSubclass(hwnd, Some(select_menu_subclass_proc), subclass_id);
                let owner = (&*state_ptr).owner_ptr.clone();
                let raw = owner.swap(0, Ordering::AcqRel);
                if raw != 0 {
                    drop(Box::from_raw(raw as *mut SubclassState));
                }
            }
            _ => {}
        }
    }
    DefSubclassProc(hwnd, msg, wparam, lparam)
}

pub(super) struct WinSelectMenuPresenter {
    hwnd: usize,
    open_select_key: Arc<AtomicU64>,
    pending: Arc<Mutex<Option<SelectMenuRequest>>>,
    subclass_ptr: Arc<AtomicUsize>,
}

impl WinSelectMenuPresenter {
    pub(super) fn attach(
        window: &Window,
        host_handle: DesktopHostHandle,
        content_y_offset: f32,
        open_select_key: Arc<AtomicU64>,
    ) -> Option<Self> {
        let Ok(wh) = HasWindowHandle::window_handle(window) else {
            return None;
        };
        let RawWindowHandle::Win32(h) = wh.as_raw() else {
            return None;
        };
        let hwnd_raw = h.hwnd.get() as usize;
        if hwnd_raw == 0 {
            return None;
        }
        let pending = Arc::new(Mutex::new(None));
        let owner_ptr = Arc::new(AtomicUsize::new(0));
        let state = Box::new(SubclassState {
            host_handle,
            content_y_offset,
            scale_factor: window.scale_factor(),
            open_select_key: open_select_key.clone(),
            pending: pending.clone(),
            owner_ptr: owner_ptr.clone(),
        });
        let raw = Box::into_raw(state) as usize;
        owner_ptr.store(raw, Ordering::Release);

        let ok = unsafe {
            SetWindowSubclass(
                HWND(hwnd_raw as *mut c_void),
                Some(select_menu_subclass_proc),
                SELECT_MENU_SUBCLASS_ID,
                raw,
            )
        };
        if !ok.as_bool() {
            let ptr = owner_ptr.swap(0, Ordering::AcqRel);
            if ptr != 0 {
                unsafe { drop(Box::from_raw(ptr as *mut SubclassState)) };
            }
            return None;
        }

        Some(Self {
            hwnd: hwnd_raw,
            open_select_key,
            pending,
            subclass_ptr: owner_ptr,
        })
    }

    pub(super) fn present(&self, request: SelectMenuRequest) -> bool {
        if request.options.is_empty() || self.open_select_key.load(Ordering::Acquire) != 0 {
            return false;
        }
        let Ok(mut slot) = self.pending.lock() else {
            return false;
        };
        *slot = Some(request);
        drop(slot);
        let posted = unsafe {
            PostMessageW(
                Some(HWND(self.hwnd as *mut c_void)),
                WM_BAKE_SHOW_SELECT_MENU,
                WPARAM(0),
                LPARAM(0),
            )
        };
        if posted.is_err() {
            if let Ok(mut slot) = self.pending.lock() {
                slot.take();
            }
            return false;
        }
        true
    }
}

impl Drop for WinSelectMenuPresenter {
    fn drop(&mut self) {
        self.open_select_key.store(0, Ordering::Release);
        let raw = self.subclass_ptr.swap(0, Ordering::AcqRel);
        if raw != 0 {
            unsafe {
                let _ = RemoveWindowSubclass(
                    HWND(self.hwnd as *mut c_void),
                    Some(select_menu_subclass_proc),
                    SELECT_MENU_SUBCLASS_ID,
                );
                drop(Box::from_raw(raw as *mut SubclassState));
            }
        }
    }
}
