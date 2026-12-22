use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use bake_core::style::Frame;
use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DestroyWindow, DispatchMessageW, GetMenuItemCount, HWND_MESSAGE, IsWindow,
    MSG, PM_REMOVE, PeekMessageW, SendMessageW, WINDOW_EX_STYLE, WINDOW_STYLE,
};
use windows_core::w;

use super::*;
use crate::host::{DesktopHostHandle, HostCommand};
use crate::select_menu::SelectMenuOption;

fn make_test_hwnd() -> HWND {
    unsafe {
        CreateWindowExW(
            WINDOW_EX_STYLE(0),
            w!("STATIC"),
            w!("bake-select-menu-test"),
            WINDOW_STYLE(0),
            0,
            0,
            100,
            100,
            Some(HWND_MESSAGE),
            None,
            None,
            None,
        )
        .expect("create message-only test HWND")
    }
}

fn sample_request(node_key: u64) -> SelectMenuRequest {
    SelectMenuRequest {
        node_key,
        layout_id: 42,
        document_epoch: 3,
        frame: Frame {
            x: 10.0,
            y: 20.0,
            w: 140.0,
            h: 32.0,
        },
        current_value: "system".into(),
        options: vec![
            SelectMenuOption {
                value: "system".into(),
                label: "System".into(),
                disabled: false,
                selected: true,
            },
            SelectMenuOption {
                value: "dark".into(),
                label: "Dark & Dim".into(),
                disabled: false,
                selected: false,
            },
            SelectMenuOption {
                value: "locked".into(),
                label: "Locked".into(),
                disabled: true,
                selected: false,
            },
        ],
    }
}

fn drain_messages(hwnd: HWND) {
    let mut msg = MSG::default();
    unsafe {
        while PeekMessageW(&mut msg, Some(hwnd), 0, 0, PM_REMOVE).as_bool() {
            DispatchMessageW(&msg);
        }
    }
}

#[test]
fn destroying_window_while_popup_menu_is_open_frees_subclass_cleanly_without_uaf() {
    let hwnd = make_test_hwnd();
    let (handle, rx) = DesktopHostHandle::new_for_test();
    let open_key = Arc::new(AtomicU64::new(0));
    let destroyed_mid_menu = Arc::new(AtomicBool::new(false));
    let saw_open_key = Arc::new(AtomicU64::new(0));

    let destroyed_flag = destroyed_mid_menu.clone();
    let open_key_in_hook = open_key.clone();
    let saw_open_in_hook = saw_open_key.clone();

    let presenter = WinSelectMenuPresenter::attach_hwnd_internal(
        hwnd.0 as usize,
        handle,
        34.0,
        1.0,
        open_key.clone(),
        Some(Arc::new(move |win_hwnd, hmenu, _anchor| {
            // Menu is genuinely populated and marked open while modal tracking is active.
            assert_eq!(unsafe { GetMenuItemCount(Some(hmenu)) }, 3);
            saw_open_in_hook.store(open_key_in_hook.load(Ordering::Acquire), Ordering::Release);
            // Destroy the HWND while `show_popup_menu` is on the call stack, triggering
            // `WM_NCDESTROY` on `select_menu_subclass_proc` which frees `Box<SubclassState>`.
            unsafe {
                let _ = DestroyWindow(win_hwnd);
            }
            assert!(!unsafe { IsWindow(Some(win_hwnd)).as_bool() });
            destroyed_flag.store(true, Ordering::Release);
            // Return a non-zero command ID to verify destroyed windows never commit stale choices.
            2
        })),
    )
    .expect("attach subclass");

    let ptr_ref = presenter.subclass_ptr.clone();
    assert!(presenter.present(sample_request(0xBEEF)));
    drain_messages(hwnd);

    assert!(destroyed_mid_menu.load(Ordering::Acquire));
    assert_eq!(saw_open_key.load(Ordering::Acquire), 0xBEEF);
    assert_eq!(
        ptr_ref.load(Ordering::Acquire),
        0,
        "WM_NCDESTROY freed SubclassState mid-menu"
    );
    assert_eq!(open_key.load(Ordering::Acquire), 0);
    assert_eq!(presenter.open_identity(), None);
    assert!(
        rx.try_recv().is_err(),
        "closing window during open menu must commit no selection"
    );
    drop(presenter);
}

#[test]
fn dropping_presenter_while_popup_menu_is_open_frees_subclass_cleanly_without_uaf() {
    let hwnd = make_test_hwnd();
    let (handle, rx) = DesktopHostHandle::new_for_test();
    let open_key = Arc::new(AtomicU64::new(0));
    let presenter_slot: Arc<Mutex<Option<WinSelectMenuPresenter>>> = Arc::new(Mutex::new(None));
    let ptr_slot: Arc<Mutex<Option<Arc<AtomicUsize>>>> = Arc::new(Mutex::new(None));
    let dropped_mid_menu = Arc::new(AtomicBool::new(false));

    let presenter_in_hook = presenter_slot.clone();
    let ptr_in_hook = ptr_slot.clone();
    let dropped_flag = dropped_mid_menu.clone();

    let presenter = WinSelectMenuPresenter::attach_hwnd_internal(
        hwnd.0 as usize,
        handle,
        0.0,
        1.0,
        open_key.clone(),
        Some(Arc::new(move |_win_hwnd, _hmenu, _anchor| {
            // Drop `WinSelectMenuPresenter` on the UI thread while `show_popup_menu` is still
            // suspended in modal tracking, freeing `Box<SubclassState>` mid-call.
            let taken = presenter_in_hook.lock().unwrap().take();
            drop(taken);
            let freed_ptr = ptr_in_hook
                .lock()
                .unwrap()
                .as_ref()
                .unwrap()
                .load(Ordering::Acquire);
            assert_eq!(freed_ptr, 0, "Drop freed SubclassState mid-menu");
            dropped_flag.store(true, Ordering::Release);
            2
        })),
    )
    .expect("attach subclass");

    *ptr_slot.lock().unwrap() = Some(presenter.subclass_ptr.clone());
    assert!(presenter.present(sample_request(0xCAFE)));
    *presenter_slot.lock().unwrap() = Some(presenter);

    // Deliver `WM_BAKE_SHOW_SELECT_MENU` synchronously on the UI thread.
    drain_messages(hwnd);

    assert!(dropped_mid_menu.load(Ordering::Acquire));
    assert_eq!(open_key.load(Ordering::Acquire), 0);
    assert!(
        rx.try_recv().is_err(),
        "dropping presenter mid-menu must commit no selection"
    );
    unsafe {
        let _ = DestroyWindow(hwnd);
    }
}

#[test]
fn dismissing_open_popup_menu_on_unmount_clears_state_and_commits_nothing() {
    let hwnd = make_test_hwnd();
    let (handle, rx) = DesktopHostHandle::new_for_test();
    let open_key = Arc::new(AtomicU64::new(0));
    let dismissed_in_hook = Arc::new(AtomicBool::new(false));

    // Share the presenter through a channel/Arc<Mutex> so the Send+Sync hook can invoke `dismiss`.
    let presenter_shared: Arc<Mutex<Option<WinSelectMenuPresenter>>> = Arc::new(Mutex::new(None));
    let presenter_in_hook = presenter_shared.clone();
    let dismissed_flag = dismissed_in_hook.clone();

    let presenter = WinSelectMenuPresenter::attach_hwnd_internal(
        hwnd.0 as usize,
        handle,
        34.0,
        1.0,
        open_key.clone(),
        Some(Arc::new(move |_win_hwnd, _hmenu, _anchor| {
            let guard = presenter_in_hook.lock().unwrap();
            let p = guard.as_ref().unwrap();
            assert_eq!(
                p.open_identity(),
                Some(OpenSelectIdentity {
                    node_key: 0xFACE,
                    layout_id: 42,
                    document_epoch: 3,
                })
            );
            assert!(p.dismiss(), "dismiss must report that the open menu was closed");
            assert_eq!(p.open_identity(), None);
            dismissed_flag.store(true, Ordering::Release);
            // Even if tracking returned a command ID, a dismissed menu must not apply it.
            2
        })),
    )
    .expect("attach subclass");

    assert!(presenter.present(sample_request(0xFACE)));
    *presenter_shared.lock().unwrap() = Some(presenter);
    drain_messages(hwnd);

    assert!(dismissed_in_hook.load(Ordering::Acquire));
    assert_eq!(open_key.load(Ordering::Acquire), 0);
    assert!(
        rx.try_recv().is_err(),
        "dismissed menu must commit no selection"
    );

    drop(presenter_shared.lock().unwrap().take());
    unsafe {
        let _ = DestroyWindow(hwnd);
    }
}

#[test]
fn choosing_enabled_menu_item_dispatches_snapshot_value_and_label_commit() {
    let hwnd = make_test_hwnd();
    let (handle, rx) = DesktopHostHandle::new_for_test();
    let open_key = Arc::new(AtomicU64::new(0));

    let presenter = WinSelectMenuPresenter::attach_hwnd_internal(
        hwnd.0 as usize,
        handle,
        34.0,
        1.0,
        open_key.clone(),
        Some(Arc::new(|_win_hwnd, hmenu, _anchor| {
            assert_eq!(unsafe { GetMenuItemCount(Some(hmenu)) }, 3);
            2
        })),
    )
    .expect("attach subclass");

    assert!(presenter.present(sample_request(0x1234)));
    unsafe {
        let _ = SendMessageW(hwnd, WM_BAKE_SHOW_SELECT_MENU, Some(WPARAM(0)), Some(LPARAM(0)));
    }

    assert_eq!(open_key.load(Ordering::Acquire), 0);
    assert_eq!(presenter.open_identity(), None);
    let cmd = rx.try_recv().expect("commit command queued");
    match cmd {
        HostCommand::CommitSelectMenu {
            node_key,
            layout_id,
            document_epoch,
            value,
            label,
        } => {
            assert_eq!(node_key, 0x1234);
            assert_eq!(layout_id, 42);
            assert_eq!(document_epoch, 3);
            assert_eq!(value, "dark");
            assert_eq!(label, "Dark & Dim");
        }
        _ => panic!("expected HostCommand::CommitSelectMenu"),
    }

    drop(presenter);
    unsafe {
        let _ = DestroyWindow(hwnd);
    }
}
