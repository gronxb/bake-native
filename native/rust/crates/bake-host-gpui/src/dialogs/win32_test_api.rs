//! Win32 call boundary for running the real Windows dialog worker on other
//! build hosts. Window 11 is behind 22, 33 is hidden, 44 has been destroyed.
#![allow(non_snake_case)]
use super::*;
use crate::host::HostCommand;
use std::sync::atomic::{AtomicUsize, Ordering};

static OWNER: AtomicUsize = AtomicUsize::new(0);
static CLOSED: AtomicUsize = AtomicUsize::new(0);

pub(super) fn IsWindow(hwnd: HWND) -> BOOL {
    i32::from(matches!(hwnd as usize, 11 | 22 | 33 | 55))
}
pub(super) fn IsWindowVisible(hwnd: HWND) -> BOOL {
    i32::from(matches!(hwnd as usize, 11 | 22 | 55))
}
pub(super) fn GetWindowTextLengthW(_: HWND) -> i32 {
    0
}
pub(super) fn GetWindowTextW(_: HWND, _: *mut u16, _: i32) -> i32 {
    unreachable!()
}
pub(super) fn LoadLibraryW(_: *const u16) -> HINSTANCE {
    std::ptr::dangling_mut()
}
pub(super) fn GetProcAddress(_: HINSTANCE, _: *const u8) -> *const c_void {
    task as *const c_void
}
pub(super) fn PostMessageW(hwnd: HWND, _: u32, _: WPARAM, _: LPARAM) -> BOOL {
    CLOSED.store(hwnd as usize, Ordering::Release);
    1
}

unsafe extern "system" fn task(
    config: *const TaskDialogConfig,
    result: *mut i32,
    _: *mut i32,
    _: *mut BOOL,
) -> HRESULT {
    let owner = (*config).hwnd_parent as usize;
    OWNER.store(owner, Ordering::Release);
    if owner == 55 {
        return -1;
    }
    let callback: unsafe extern "system" fn(HWND, u32, WPARAM, LPARAM, isize) -> HRESULT =
        std::mem::transmute((*config).pf_callback);
    callback((owner + 100) as HWND, 0, 0, 0, (*config).lp_callback_data);
    *result = (*config).n_default_button;
    0
}

#[test]
fn win32_dialogs_use_the_requesting_hwnd_even_when_b_is_frontmost() {
    use crate::dialogs::{Dialogs, parse_show_alert_spec};
    let a = Dialogs::default();
    let b = Dialogs::default();
    let front = b.reserve(22, "B".into());
    assert!(available(22));
    assert!(!available(0));
    assert!(!available(33));
    assert!(!available(44));
    for kind in [
        DialogKind::Alert,
        DialogKind::ShowAlert(parse_show_alert_spec("{}")),
    ] {
        for (owner, closed) in [(11, false), (11, true), (44, false), (55, false)] {
            OWNER.store(0, Ordering::Release);
            let (handle, rx) = DesktopHostHandle::new_for_test();
            let ticket = a.reserve(owner, "A".into());
            if closed {
                a.dismiss(None);
            }
            assert_eq!(
                present_dialog(
                    1,
                    kind.clone(),
                    String::new(),
                    String::new(),
                    ticket.clone(),
                    handle
                ),
                DesktopModuleResult::AsyncPending
            );
            let HostCommand::SettlePromise { result, .. } =
                rx.recv_timeout(std::time::Duration::from_secs(2)).unwrap()
            else {
                panic!()
            };
            assert_eq!(result.is_ok(), owner == 11 && !closed);
            assert_eq!(
                OWNER.load(Ordering::Acquire),
                if closed || owner == 44 { 0 } else { owner }
            );
            if result.is_ok() {
                a.dismiss(Some("A"));
                assert_eq!(CLOSED.swap(0, Ordering::AcqRel), 111);
            }
            assert!(front.pending());
        }
    }
}
