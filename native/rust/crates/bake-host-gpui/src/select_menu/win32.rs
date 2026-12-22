//! Win32 native popup menu presenter (`CreatePopupMenu` + `AppendMenuW` + `TrackPopupMenuEx`)
//! attached to the GPUI `HWND` via `SetWindowSubclass`.
//!
//! Presenting through a posted `WM_APP` message guarantees `TrackPopupMenuEx` runs on the window's
//! own UI thread at the top level of the Win32 message loop — never nested inside a GPUI
//! `RefCell<BakeDesktopHost>` or `AppCell` borrow — so painting, UI Automation (`WM_GETOBJECT`),
//! and posted keyboard messages (`ArrowUp`/`ArrowDown`/`Enter`/`Escape`) work cleanly without
//! deadlocks or re-entrancy panics.
//!
//! **Lifetime invariant (zero UAF across modal tracking):** `TrackPopupMenuEx` runs a nested Win32
//! message loop during which `WM_NCDESTROY` or `WinSelectMenuPresenter::drop` may free
//! `Box<SubclassState>`. `select_menu_subclass_proc` extracts all needed values into owned locals
//! and ends its borrow of `state_ptr` completely before calling `show_popup_menu` /
//! `TrackPopupMenuEx`, and never dereferences `state_ptr` again after tracking returns.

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
    AppendMenuW, CreatePopupMenu, DestroyMenu, EndMenu, HMENU, IsWindow, MF_CHECKED, MF_DISABLED,
    MF_ENABLED, MF_GRAYED, MF_STRING, MF_UNCHECKED, PostMessageW, SetForegroundWindow,
    TPM_LEFTALIGN, TPM_LEFTBUTTON, TPM_RETURNCMD, TPM_TOPALIGN, TPM_VERTICAL, TPMPARAMS,
    TrackPopupMenuEx, WM_APP, WM_NCDESTROY, WM_NULL,
};
use windows_core::PCWSTR;

use super::{
    MenuAnchor, OpenSelectIdentity, SelectMenuRequest, compute_menu_anchor,
    escape_win32_menu_label, menu_command_id, resolve_menu_option,
};
use crate::host::DesktopHostHandle;

const SELECT_MENU_SUBCLASS_ID: usize = 0x4241_4B53; // "BAKS"
const WM_BAKE_SHOW_SELECT_MENU: u32 = WM_APP + 0x42;

#[link(name = "user32")]
unsafe extern "system" {
    fn GetDpiForWindow(hwnd: *mut c_void) -> u32;
}

#[cfg(test)]
type MenuTrackHook = Arc<dyn Fn(HWND, HMENU, MenuAnchor) -> i32 + Send + Sync>;

struct SubclassState {
    host_handle: DesktopHostHandle,
    content_y_offset: f32,
    scale_factor: f32,
    open_select_key: Arc<AtomicU64>,
    open_identity: Arc<Mutex<Option<OpenSelectIdentity>>>,
    pending: Arc<Mutex<Option<SelectMenuRequest>>>,
    owner_ptr: Arc<AtomicUsize>,
    #[cfg(test)]
    track_hook: Option<MenuTrackHook>,
}

/// Owned snapshot extracted from `SubclassState` before entering `TrackPopupMenuEx` so zero
/// borrows of `SubclassState` remain live across the nested Win32 modal loop.
struct PreparedPopup {
    request: SelectMenuRequest,
    host_handle: DesktopHostHandle,
    open_select_key: Arc<AtomicU64>,
    open_identity: Arc<Mutex<Option<OpenSelectIdentity>>>,
    content_y_offset: f32,
    scale_factor: f32,
    #[cfg(test)]
    track_hook: Option<MenuTrackHook>,
}

fn to_wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

unsafe fn track_win32_popup_menu(hwnd: HWND, hmenu: HMENU, anchor: MenuAnchor) -> i32 {
    let tpm = TPMPARAMS {
        cbSize: size_of::<TPMPARAMS>() as u32,
        rcExclude: RECT {
            left: anchor.exclude_left,
            top: anchor.exclude_top,
            right: anchor.exclude_right,
            bottom: anchor.exclude_bottom,
        },
    };
    let _ = SetForegroundWindow(hwnd);
    let flags =
        (TPM_LEFTALIGN | TPM_TOPALIGN | TPM_VERTICAL | TPM_RETURNCMD | TPM_LEFTBUTTON).0;
    TrackPopupMenuEx(hmenu, flags, anchor.x, anchor.y, hwnd, Some(&tpm)).0
}

unsafe fn show_popup_menu(hwnd: HWND, prepared: PreparedPopup) {
    let PreparedPopup {
        request,
        host_handle,
        open_select_key,
        open_identity,
        content_y_offset,
        scale_factor,
        #[cfg(test)]
        track_hook,
    } = prepared;

    if request.options.is_empty() || !IsWindow(Some(hwnd)).as_bool() {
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
        f64::from(scale_factor.max(1.0))
    };
    let mut origin = POINT { x: 0, y: 0 };
    let _ = ClientToScreen(hwnd, &mut origin);
    let anchor = compute_menu_anchor(
        request.frame,
        content_y_offset,
        scale,
        (origin.x, origin.y),
    );

    if open_select_key
        .compare_exchange(0, request.node_key, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        let _ = DestroyMenu(hmenu);
        return;
    }
    let identity = request.identity();
    if let Ok(mut slot) = open_identity.lock() {
        *slot = Some(identity);
    }

    #[cfg(test)]
    let chosen = match track_hook {
        Some(hook) => hook(hwnd, hmenu, anchor),
        None => track_win32_popup_menu(hwnd, hmenu, anchor),
    };
    #[cfg(not(test))]
    let chosen = track_win32_popup_menu(hwnd, hmenu, anchor);

    let was_active = open_select_key
        .compare_exchange(request.node_key, 0, Ordering::AcqRel, Ordering::Acquire)
        .is_ok();
    if let Ok(mut slot) = open_identity.lock()
        && *slot == Some(identity)
    {
        *slot = None;
    }

    let window_alive = IsWindow(Some(hwnd)).as_bool();
    if window_alive {
        // MSDN Q135788: ensure the menu closes cleanly after modal tracking returns.
        let _ = PostMessageW(Some(hwnd), WM_NULL, WPARAM(0), LPARAM(0));
    }
    let _ = DestroyMenu(hmenu);

    if was_active
        && window_alive
        && chosen > 0
        && let Some(picked) = resolve_menu_option(&request.options, chosen as u32)
    {
        host_handle.commit_select_menu(
            request.node_key,
            request.layout_id,
            request.document_epoch,
            picked.value.clone(),
            picked.label.clone(),
        );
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
                // End the borrow of `state_ptr` completely before entering `show_popup_menu` /
                // `TrackPopupMenuEx`, where `WM_NCDESTROY` or `Drop` may free `SubclassState`.
                let prepared = {
                    let state = &*state_ptr;
                    let request = state.pending.lock().ok().and_then(|mut slot| slot.take());
                    request.map(|request| PreparedPopup {
                        request,
                        host_handle: state.host_handle.clone(),
                        open_select_key: state.open_select_key.clone(),
                        open_identity: state.open_identity.clone(),
                        content_y_offset: state.content_y_offset,
                        scale_factor: state.scale_factor,
                        #[cfg(test)]
                        track_hook: state.track_hook.clone(),
                    })
                };
                if let Some(prepared) = prepared {
                    show_popup_menu(hwnd, prepared);
                }
                return LRESULT(0);
            }
            WM_NCDESTROY => {
                let _ = RemoveWindowSubclass(hwnd, Some(select_menu_subclass_proc), subclass_id);
                let raw = {
                    let state = &*state_ptr;
                    state.open_select_key.store(0, Ordering::Release);
                    if let Ok(mut id) = state.open_identity.lock() {
                        *id = None;
                    }
                    if let Ok(mut pending) = state.pending.lock() {
                        *pending = None;
                    }
                    state.owner_ptr.swap(0, Ordering::AcqRel)
                };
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
    open_identity: Arc<Mutex<Option<OpenSelectIdentity>>>,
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
        Self::attach_hwnd_internal(
            h.hwnd.get() as usize,
            host_handle,
            content_y_offset,
            window.scale_factor(),
            open_select_key,
            #[cfg(test)]
            None,
        )
    }

    fn attach_hwnd_internal(
        hwnd_raw: usize,
        host_handle: DesktopHostHandle,
        content_y_offset: f32,
        scale_factor: f32,
        open_select_key: Arc<AtomicU64>,
        #[cfg(test)] track_hook: Option<MenuTrackHook>,
    ) -> Option<Self> {
        if hwnd_raw == 0 {
            return None;
        }
        let pending = Arc::new(Mutex::new(None));
        let open_identity = Arc::new(Mutex::new(None));
        let owner_ptr = Arc::new(AtomicUsize::new(0));
        let state = Box::new(SubclassState {
            host_handle,
            content_y_offset,
            scale_factor,
            open_select_key: open_select_key.clone(),
            open_identity: open_identity.clone(),
            pending: pending.clone(),
            owner_ptr: owner_ptr.clone(),
            #[cfg(test)]
            track_hook,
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
            open_identity,
            pending,
            subclass_ptr: owner_ptr,
        })
    }

    pub(super) fn present(&self, request: SelectMenuRequest) -> bool {
        if request.options.is_empty() || self.open_select_key.load(Ordering::Acquire) != 0 {
            return false;
        }
        let hwnd = HWND(self.hwnd as *mut c_void);
        if !unsafe { IsWindow(Some(hwnd)).as_bool() } {
            return false;
        }
        let Ok(mut slot) = self.pending.lock() else {
            return false;
        };
        *slot = Some(request);
        drop(slot);
        let posted = unsafe { PostMessageW(Some(hwnd), WM_BAKE_SHOW_SELECT_MENU, WPARAM(0), LPARAM(0)) };
        if posted.is_err() {
            if let Ok(mut slot) = self.pending.lock() {
                slot.take();
            }
            return false;
        }
        true
    }

    pub(super) fn open_identity(&self) -> Option<OpenSelectIdentity> {
        if self.open_select_key.load(Ordering::Acquire) == 0 {
            return None;
        }
        self.open_identity.lock().ok().and_then(|slot| *slot)
    }

    pub(super) fn dismiss(&self) -> bool {
        if let Ok(mut pending) = self.pending.lock() {
            pending.take();
        }
        if let Ok(mut id) = self.open_identity.lock() {
            *id = None;
        }
        let was_open = self.open_select_key.swap(0, Ordering::AcqRel) != 0;
        if was_open {
            unsafe {
                let _ = EndMenu();
                let hwnd = HWND(self.hwnd as *mut c_void);
                if IsWindow(Some(hwnd)).as_bool() {
                    let _ = PostMessageW(Some(hwnd), WM_NULL, WPARAM(0), LPARAM(0));
                }
            }
        }
        was_open
    }
}

impl Drop for WinSelectMenuPresenter {
    fn drop(&mut self) {
        let _ = self.dismiss();
        let raw = self.subclass_ptr.swap(0, Ordering::AcqRel);
        if raw != 0 {
            unsafe {
                let hwnd = HWND(self.hwnd as *mut c_void);
                if IsWindow(Some(hwnd)).as_bool() {
                    let _ = RemoveWindowSubclass(
                        hwnd,
                        Some(select_menu_subclass_proc),
                        SELECT_MENU_SUBCLASS_ID,
                    );
                }
                drop(Box::from_raw(raw as *mut SubclassState));
            }
        }
    }
}

#[cfg(test)]
#[path = "win32_tests.rs"]
mod tests;
