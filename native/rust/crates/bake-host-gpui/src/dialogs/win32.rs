use std::ffi::c_void;
use std::mem::size_of;
use std::ptr::{null, null_mut};

use super::win32_template::{CTRL_EDIT, IDCANCEL, IDOK, build_prompt_template};
use super::{DialogKind, ERR_NO_WINDOW, owner::Presentation};
use crate::host::{DesktopHostHandle, DesktopModuleResult};

#[cfg(test)]
#[cfg(not(windows))]
#[path = "win32_test_api.rs"]
mod test_api;
#[cfg(test)]
#[cfg(not(windows))]
use test_api::*;

type HWND = *mut c_void;
type HINSTANCE = *mut c_void;
type HICON = *mut c_void;
type LPARAM = isize;
type WPARAM = usize;
type LRESULT = isize;
type HRESULT = i32;
type BOOL = i32;

const TDF_ALLOW_DIALOG_CANCELLATION: i32 = 0x0008;
const TDF_POSITION_RELATIVE_TO_WINDOW: i32 = 0x1000;
const TDCBF_OK_BUTTON: i32 = 0x0001;
const TDCBF_CANCEL_BUTTON: i32 = 0x0008;

const WM_CLOSE: u32 = 0x0010;
const WM_INITDIALOG: u32 = 0x0110;
const WM_COMMAND: u32 = 0x0111;
const EM_SETSEL: u32 = 0x00B1;
const GWLP_USERDATA: i32 = -21;

const SPI_GETNONCLIENTMETRICS: u32 = 0x0029;
const LOGPIXELSY: i32 = 90;

#[repr(C, packed(1))]
struct TaskDialogButton {
    n_button_id: i32,
    psz_button_text: *const u16,
}

/// `TASKDIALOGCONFIG` in Windows SDK `CommCtrl.h` uses `#include <pshpack1.h>`.
#[repr(C, packed(1))]
struct TaskDialogConfig {
    cb_size: u32,
    hwnd_parent: HWND,
    h_instance: HINSTANCE,
    dw_flags: i32,
    dw_common_buttons: i32,
    psz_window_title: *const u16,
    h_main_icon: HICON,
    psz_main_instruction: *const u16,
    psz_content: *const u16,
    c_buttons: u32,
    p_buttons: *const c_void,
    n_default_button: i32,
    c_radio_buttons: u32,
    p_radio_buttons: *const c_void,
    n_default_radio_button: i32,
    psz_verification_text: *const u16,
    psz_expanded_information: *const u16,
    psz_expanded_control_text: *const u16,
    psz_collapsed_control_text: *const u16,
    h_footer_icon: HICON,
    psz_footer: *const u16,
    pf_callback: *const c_void,
    lp_callback_data: isize,
    cx_width: u32,
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct LogFontW {
    lf_height: i32,
    lf_width: i32,
    lf_escapement: i32,
    lf_orientation: i32,
    lf_weight: i32,
    lf_italic: u8,
    lf_underline: u8,
    lf_strike_out: u8,
    lf_char_set: u8,
    lf_out_precision: u8,
    lf_clip_precision: u8,
    lf_quality: u8,
    lf_pitch_and_family: u8,
    lf_face_name: [u16; 32],
}

#[repr(C)]
#[derive(Default)]
struct NonClientMetricsW {
    cb_size: u32,
    i_border_width: i32,
    i_scroll_width: i32,
    i_scroll_height: i32,
    i_caption_width: i32,
    i_caption_height: i32,
    lf_caption_font: LogFontW,
    i_sm_caption_width: i32,
    i_sm_caption_height: i32,
    lf_sm_caption_font: LogFontW,
    i_menu_width: i32,
    i_menu_height: i32,
    lf_menu_font: LogFontW,
    lf_status_font: LogFontW,
    lf_message_font: LogFontW,
    i_padded_border_width: i32,
}

type DlgProc = unsafe extern "system" fn(HWND, u32, WPARAM, LPARAM) -> isize;

type TaskDialogIndirectFn =
    unsafe extern "system" fn(*const TaskDialogConfig, *mut i32, *mut i32, *mut BOOL) -> HRESULT;

#[cfg(windows)]
#[link(name = "user32")]
unsafe extern "system" {
    fn PostMessageW(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> BOOL;
    fn IsWindowVisible(hwnd: HWND) -> BOOL;
    fn IsWindow(hwnd: HWND) -> BOOL;
    fn GetWindowTextLengthW(hwnd: HWND) -> i32;
    fn GetWindowTextW(hwnd: HWND, lp_string: *mut u16, n_max_count: i32) -> i32;
    fn DialogBoxIndirectParamW(
        h_instance: HINSTANCE,
        h_dialog_template: *const c_void,
        hwnd_parent: HWND,
        lp_dialog_func: Option<DlgProc>,
        dw_init_param: LPARAM,
    ) -> isize;
    fn EndDialog(h_dlg: HWND, n_result: isize) -> BOOL;
    fn GetDlgItem(h_dlg: HWND, n_id_dlg_item: i32) -> HWND;
    fn SetDlgItemTextW(h_dlg: HWND, n_id_dlg_item: i32, lp_string: *const u16) -> BOOL;
    fn SetFocus(hwnd: HWND) -> HWND;
    fn SendMessageW(hwnd: HWND, msg: u32, w_param: WPARAM, l_param: LPARAM) -> LRESULT;
    fn SetWindowLongPtrW(hwnd: HWND, n_index: i32, dw_new_long: isize) -> isize;
    fn GetWindowLongPtrW(hwnd: HWND, n_index: i32) -> isize;
    fn SystemParametersInfoW(
        ui_action: u32,
        ui_param: u32,
        pv_param: *mut c_void,
        f_win_ini: u32,
    ) -> BOOL;
    fn GetDC(hwnd: HWND) -> *mut c_void;
    fn ReleaseDC(hwnd: HWND, hdc: *mut c_void) -> i32;
}

#[cfg(windows)]
#[link(name = "gdi32")]
unsafe extern "system" {
    fn GetDeviceCaps(hdc: *mut c_void, index: i32) -> i32;
}

#[cfg(windows)]
#[link(name = "kernel32")]
unsafe extern "system" {
    fn LoadLibraryW(lp_lib_file_name: *const u16) -> *mut c_void;
    fn GetProcAddress(h_module: *mut c_void, lp_proc_name: *const u8) -> *const c_void;
}

/// Cache the Common Controls v6 entry point for synchronous availability checks.
fn task_dialog() -> Option<TaskDialogIndirectFn> {
    static ENTRY: std::sync::OnceLock<Option<TaskDialogIndirectFn>> = std::sync::OnceLock::new();
    *ENTRY.get_or_init(|| unsafe { load_task_dialog_indirect() })
}

unsafe fn load_task_dialog_indirect() -> Option<TaskDialogIndirectFn> {
    let dll = to_wide("comctl32.dll");
    let hmod = LoadLibraryW(dll.as_ptr());
    if hmod.is_null() {
        return None;
    }
    let proc = GetProcAddress(hmod, b"TaskDialogIndirect\0".as_ptr());
    if proc.is_null() {
        return None;
    }
    Some(std::mem::transmute::<*const c_void, TaskDialogIndirectFn>(
        proc,
    ))
}

fn to_wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

pub(super) fn available(window: usize) -> bool {
    let hwnd = window as HWND;
    unsafe { IsWindow(hwnd) != 0 && IsWindowVisible(hwnd) != 0 && task_dialog().is_some() }
}

struct TaskOwner<'a> {
    ticket: &'a Presentation,
    button: usize,
}

// TaskDialogIndirect reports the exact dialog HWND in TDN_CREATED. A
// non-cancelable panel ignores WM_CLOSE, so click its default button.
// The disposed queue has already released the corresponding JS callback.
unsafe extern "system" fn task_callback(
    hwnd: HWND,
    notification: u32,
    _: WPARAM,
    _: LPARAM,
    data: isize,
) -> HRESULT {
    if notification == 0 {
        let task = &*(data as *const TaskOwner);
        let window = hwnd as usize;
        let button = task.button;
        task.ticket.attach(move || {
            PostMessageW(window as HWND, 0x0400 + 102, button, 0);
        });
    }
    0
}

fn read_window_title(hwnd: HWND) -> String {
    if hwnd.is_null() {
        return "BakeNative".to_owned();
    }
    unsafe {
        let len = GetWindowTextLengthW(hwnd);
        if len <= 0 {
            return "BakeNative".to_owned();
        }
        let mut buf = vec![0u16; (len as usize) + 1];
        let got = GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32);
        if got > 0 {
            let s = String::from_utf16_lossy(&buf[..got as usize]);
            if !s.trim().is_empty() {
                return s;
            }
        }
    }
    "BakeNative".to_owned()
}

#[cfg(windows)]
fn system_message_font() -> (u16, String) {
    unsafe {
        let mut ncm = NonClientMetricsW {
            cb_size: size_of::<NonClientMetricsW>() as u32,
            ..Default::default()
        };
        if SystemParametersInfoW(
            SPI_GETNONCLIENTMETRICS,
            ncm.cb_size,
            (&mut ncm as *mut NonClientMetricsW) as *mut c_void,
            0,
        ) != 0
        {
            let end = ncm
                .lf_message_font
                .lf_face_name
                .iter()
                .position(|&c| c == 0)
                .unwrap_or(ncm.lf_message_font.lf_face_name.len());
            let face = String::from_utf16_lossy(&ncm.lf_message_font.lf_face_name[..end]);
            let hdc = GetDC(null_mut());
            let dpi = if !hdc.is_null() {
                let d = GetDeviceCaps(hdc, LOGPIXELSY);
                ReleaseDC(null_mut(), hdc);
                if d > 0 { d } else { 96 }
            } else {
                96
            };
            let pt = if ncm.lf_message_font.lf_height != 0 {
                ((ncm.lf_message_font.lf_height.unsigned_abs() * 72 + (dpi as u32 / 2))
                    / (dpi as u32))
                    .clamp(8, 14) as u16
            } else {
                9
            };
            if !face.trim().is_empty() {
                return (pt, face);
            }
        }
    }
    (9, "Segoe UI".to_owned())
}

#[cfg(windows)]
struct PromptState {
    ticket: std::sync::Arc<Presentation>,
    default_value: Vec<u16>,
    result: Option<String>,
}

#[cfg(windows)]
unsafe extern "system" fn prompt_dlg_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> isize {
    match msg {
        WM_INITDIALOG => {
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, lparam);
            let state = &*(lparam as *const PromptState);
            let window = hwnd as usize;
            state.ticket.attach(move || {
                PostMessageW(window as HWND, WM_CLOSE, 0, 0);
            });
            SetDlgItemTextW(hwnd, CTRL_EDIT as i32, state.default_value.as_ptr());
            let edit = GetDlgItem(hwnd, CTRL_EDIT as i32);
            if !edit.is_null() {
                SetFocus(edit);
                SendMessageW(edit, EM_SETSEL, 0, -1);
            }
            // Return FALSE so Windows preserves our SetFocus(edit).
            0
        }
        WM_COMMAND => {
            let id = (wparam & 0xFFFF) as i32;
            let ptr = GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *mut PromptState;
            if id == IDOK {
                if !ptr.is_null() {
                    let edit = GetDlgItem(hwnd, CTRL_EDIT as i32);
                    let text = if !edit.is_null() {
                        let len = GetWindowTextLengthW(edit);
                        if len > 0 {
                            let mut buf = vec![0u16; (len as usize) + 1];
                            let got = GetWindowTextW(edit, buf.as_mut_ptr(), buf.len() as i32);
                            String::from_utf16_lossy(&buf[..got.max(0) as usize])
                        } else {
                            String::new()
                        }
                    } else {
                        String::new()
                    };
                    (*ptr).result = Some(text);
                }
                EndDialog(hwnd, IDOK as isize);
                return 1;
            }
            if id == IDCANCEL {
                if !ptr.is_null() {
                    (*ptr).result = None;
                }
                EndDialog(hwnd, IDCANCEL as isize);
                return 1;
            }
            0
        }
        WM_CLOSE => {
            let ptr = GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *mut PromptState;
            if !ptr.is_null() {
                (*ptr).result = None;
            }
            EndDialog(hwnd, IDCANCEL as isize);
            1
        }
        _ => 0,
    }
}

pub fn present_dialog(
    req_id: u32,
    kind: DialogKind,
    message: String,
    default_value: String,
    ticket: std::sync::Arc<Presentation>,
    handle: DesktopHostHandle,
) -> DesktopModuleResult {
    std::thread::spawn(move || {
        if !ticket.pending() || !available(ticket.window) {
            handle.settle_promise(req_id, Err(ERR_NO_WINDOW.to_owned()));
            return;
        }
        let owner = ticket.window as HWND;
        let title = read_window_title(owner);
        let result_val = match kind {
            DialogKind::Alert | DialogKind::Confirm => {
                let title_w = to_wide(&title);
                let content_w = to_wide(&message);
                let buttons = if kind == DialogKind::Confirm {
                    TDCBF_OK_BUTTON | TDCBF_CANCEL_BUTTON
                } else {
                    TDCBF_OK_BUTTON
                };
                let task = TaskOwner {
                    ticket: &ticket,
                    button: IDOK as usize,
                };
                let cfg = TaskDialogConfig {
                    cb_size: size_of::<TaskDialogConfig>() as u32,
                    hwnd_parent: owner,
                    h_instance: null_mut(),
                    dw_flags: TDF_ALLOW_DIALOG_CANCELLATION | TDF_POSITION_RELATIVE_TO_WINDOW,
                    dw_common_buttons: buttons,
                    psz_window_title: title_w.as_ptr(),
                    h_main_icon: null_mut(),
                    psz_main_instruction: null(),
                    psz_content: content_w.as_ptr(),
                    c_buttons: 0,
                    p_buttons: null(),
                    n_default_button: IDOK,
                    c_radio_buttons: 0,
                    p_radio_buttons: null(),
                    n_default_radio_button: 0,
                    psz_verification_text: null(),
                    psz_expanded_information: null(),
                    psz_expanded_control_text: null(),
                    psz_collapsed_control_text: null(),
                    h_footer_icon: null_mut(),
                    psz_footer: null(),
                    pf_callback: task_callback as *const c_void,
                    lp_callback_data: (&task as *const TaskOwner) as isize,
                    cx_width: 0,
                };
                let mut pressed_btn: i32 = 0;
                let hr = unsafe {
                    match task_dialog() {
                        Some(td_fn) => td_fn(&cfg, &mut pressed_btn, null_mut(), null_mut()),
                        None => -1,
                    }
                };
                if hr < 0 {
                    handle.settle_promise(req_id, Err(ERR_NO_WINDOW.to_owned()));
                    return;
                }
                match kind {
                    DialogKind::Alert => bake_jsi::JsiValue::Null,
                    DialogKind::Confirm => bake_jsi::JsiValue::Bool(pressed_btn == IDOK),
                    DialogKind::Prompt | DialogKind::ShowAlert(_) => unreachable!(),
                }
            }
            DialogKind::ShowAlert(spec) => {
                let window_title_w = to_wide(&title);
                let main_instr_w = if !spec.title.is_empty() {
                    Some(to_wide(&spec.title))
                } else {
                    None
                };
                let content_w = if !spec.message.is_empty() {
                    Some(to_wide(&spec.message))
                } else {
                    None
                };
                let labels: Vec<Vec<u16>> = if spec.buttons.is_empty() {
                    vec![to_wide("OK")]
                } else {
                    spec.buttons.iter().map(|b| to_wide(&b.text)).collect()
                };
                let td_buttons: Vec<TaskDialogButton> = labels
                    .iter()
                    .enumerate()
                    .map(|(i, label)| TaskDialogButton {
                        n_button_id: 1000 + i as i32,
                        psz_button_text: label.as_ptr(),
                    })
                    .collect();
                let cancel_idx = spec.buttons.iter().position(|b| b.style == "cancel");
                let flags = TDF_POSITION_RELATIVE_TO_WINDOW
                    | if spec.cancelable || cancel_idx.is_some() {
                        TDF_ALLOW_DIALOG_CANCELLATION
                    } else {
                        0
                    };
                let task = TaskOwner {
                    ticket: &ticket,
                    button: 1000,
                };
                let cfg = TaskDialogConfig {
                    cb_size: size_of::<TaskDialogConfig>() as u32,
                    hwnd_parent: owner,
                    h_instance: null_mut(),
                    dw_flags: flags,
                    dw_common_buttons: 0,
                    psz_window_title: window_title_w.as_ptr(),
                    h_main_icon: null_mut(),
                    psz_main_instruction: main_instr_w.as_ref().map_or(null(), |w| w.as_ptr()),
                    psz_content: content_w.as_ref().map_or(null(), |w| w.as_ptr()),
                    c_buttons: td_buttons.len() as u32,
                    p_buttons: td_buttons.as_ptr() as *const c_void,
                    n_default_button: 1000,
                    c_radio_buttons: 0,
                    p_radio_buttons: null(),
                    n_default_radio_button: 0,
                    psz_verification_text: null(),
                    psz_expanded_information: null(),
                    psz_expanded_control_text: null(),
                    psz_collapsed_control_text: null(),
                    h_footer_icon: null_mut(),
                    psz_footer: null(),
                    pf_callback: task_callback as *const c_void,
                    lp_callback_data: (&task as *const TaskOwner) as isize,
                    cx_width: 0,
                };
                let mut pressed_btn: i32 = 0;
                let hr = unsafe {
                    match task_dialog() {
                        Some(td_fn) => td_fn(&cfg, &mut pressed_btn, null_mut(), null_mut()),
                        None => -1,
                    }
                };
                if hr < 0 {
                    handle.settle_promise(req_id, Err(ERR_NO_WINDOW.to_owned()));
                    return;
                } else if pressed_btn >= 1000 && ((pressed_btn - 1000) as usize) < labels.len() {
                    bake_jsi::JsiValue::Number((pressed_btn - 1000) as f64)
                } else if pressed_btn == IDCANCEL {
                    if let Some(ci) = cancel_idx {
                        bake_jsi::JsiValue::Number(ci as f64)
                    } else {
                        bake_jsi::JsiValue::Number(-1.0)
                    }
                } else {
                    bake_jsi::JsiValue::Number(-1.0)
                }
            }
            #[cfg(not(windows))]
            DialogKind::Prompt => unreachable!("only Windows can host an edit control"),
            #[cfg(windows)]
            DialogKind::Prompt => {
                let (size, face) = system_message_font();
                let template = build_prompt_template(&title, &message, size, &face);
                let mut state = PromptState {
                    ticket: ticket.clone(),
                    default_value: to_wide(&default_value),
                    result: None,
                };
                let rc = unsafe {
                    DialogBoxIndirectParamW(
                        null_mut(),
                        template.as_ptr() as *const c_void,
                        owner,
                        Some(prompt_dlg_proc),
                        (&mut state as *mut PromptState) as LPARAM,
                    )
                };
                if rc == IDOK as isize {
                    match state.result {
                        Some(text) => bake_jsi::JsiValue::String(text),
                        None => bake_jsi::JsiValue::Null,
                    }
                } else {
                    bake_jsi::JsiValue::Null
                }
            }
        };
        handle.settle_promise(req_id, Ok(result_val));
    });

    DesktopModuleResult::AsyncPending
}
