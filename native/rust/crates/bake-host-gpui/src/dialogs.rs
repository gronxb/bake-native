//! Native desktop system dialogs (`alert`, `confirm`, `prompt`) for `native.BakeDialogs`.
//!
//! - **Windows**: `TaskDialogIndirect` (`comctl32.dll`, Common Controls v6) for `alert`/`confirm`,
//!   and an in-memory `DLGTEMPLATE` modal dialog via `DialogBoxIndirectParamW` for `prompt`,
//!   all presented on a worker thread so the GPUI UI thread never deadlocks while the dialog is open.
//! - **macOS**: `NSAlert` (`beginSheetModalForWindow:completionHandler:`) dispatched asynchronously
//!   on the main queue via `dispatch_async_f` so JSI is never re-entered synchronously.
//! - **Headless** (no attached desktop window): returns `Err("E_UNAVAILABLE: no window to present dialog")`
//!   so `dialogs.js` warns once and resolves cleanly as Cancel.

#![allow(unsafe_op_in_unsafe_fn)]

use bake_jsi::JsiValue;

use crate::host::{DesktopHostHandle, DesktopModuleResult};

pub const ERR_NO_WINDOW: &str = "E_UNAVAILABLE: no window to present dialog";

#[derive(Debug, Clone, PartialEq, Eq)]
struct AlertButtonSpec {
    text: String,
    style: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct ShowAlertSpec {
    title: String,
    message: String,
    buttons: Vec<AlertButtonSpec>,
    cancelable: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum DialogKind {
    Alert,
    Confirm,
    Prompt,
    ShowAlert(ShowAlertSpec),
}

fn parse_dialog_args(args: &[JsiValue]) -> (String, String) {
    let msg = args.first().map(JsiValue::to_lossy_string).unwrap_or_default();
    let def = args.get(1).map(JsiValue::to_lossy_string).unwrap_or_default();
    (msg, def)
}

fn parse_show_alert_spec(payload_json: &str) -> ShowAlertSpec {
    let parsed = serde_json::from_str::<serde_json::Value>(payload_json).ok();
    let obj = parsed.as_ref().and_then(|v| v.as_object());
    let title = obj
        .and_then(|o| o.get("title"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_owned();
    let message = obj
        .and_then(|o| o.get("message"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_owned();
    let cancelable = obj
        .and_then(|o| o.get("cancelable"))
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let mut buttons = Vec::new();
    if let Some(arr) = obj.and_then(|o| o.get("buttons")).and_then(|v| v.as_array()) {
        for item in arr.iter().take(3) {
            let text = item
                .get("text")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .unwrap_or("OK")
                .to_owned();
            let style = item
                .get("style")
                .and_then(|v| v.as_str())
                .unwrap_or("default")
                .to_owned();
            buttons.push(AlertButtonSpec { text, style });
        }
    }
    ShowAlertSpec {
        title,
        message,
        buttons,
        cancelable,
    }
}

/// Dispatch a `native.BakeDialogs.{alert,confirm,prompt,showAlert}` call.
pub fn invoke_dialog(
    req_id: u32,
    method: &str,
    args: &[JsiValue],
    native_window: usize,
    handle: DesktopHostHandle,
) -> DesktopModuleResult {
    let (message, default_value) = parse_dialog_args(args);
    let kind = match method {
        "alert" => DialogKind::Alert,
        "confirm" => DialogKind::Confirm,
        "prompt" => DialogKind::Prompt,
        "showAlert" => DialogKind::ShowAlert(parse_show_alert_spec(&message)),
        other => {
            return DesktopModuleResult::Sync(Err(format!("unknown BakeDialogs method: {other}")));
        }
    };

    #[cfg(target_os = "windows")]
    {
        win32::present_dialog(req_id, kind, message, default_value, native_window, handle)
    }

    #[cfg(target_os = "macos")]
    {
        macos::present_dialog(req_id, kind, message, default_value, native_window, handle)
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let _ = (req_id, kind, message, default_value, native_window, handle);
        DesktopModuleResult::Sync(Err(ERR_NO_WINDOW.to_owned()))
    }
}

#[cfg(target_os = "windows")]
mod win32 {
    use std::ffi::c_void;
    use std::mem::size_of;
    use std::ptr::{null, null_mut};

    use super::{DialogKind, ERR_NO_WINDOW};
    use crate::host::{DesktopHostHandle, DesktopModuleResult};

    type HWND = *mut c_void;
    type HINSTANCE = *mut c_void;
    type HICON = *mut c_void;
    type LPARAM = isize;
    type WPARAM = usize;
    type LRESULT = isize;
    type HRESULT = i32;
    type BOOL = i32;

    const IDOK: i32 = 1;
    const IDCANCEL: i32 = 2;

    const TDF_ALLOW_DIALOG_CANCELLATION: i32 = 0x0008;
    const TDF_POSITION_RELATIVE_TO_WINDOW: i32 = 0x1000;
    const TDCBF_OK_BUTTON: i32 = 0x0001;
    const TDCBF_CANCEL_BUTTON: i32 = 0x0008;

    const MB_OK: u32 = 0x0000_0000;
    const MB_OKCANCEL: u32 = 0x0000_0001;

    const WS_POPUP: u32 = 0x8000_0000;
    const WS_CHILD: u32 = 0x4000_0000;
    const WS_VISIBLE: u32 = 0x1000_0000;
    const WS_CAPTION: u32 = 0x00C0_0000;
    const WS_BORDER: u32 = 0x0080_0000;
    const WS_SYSMENU: u32 = 0x0008_0000;
    const WS_TABSTOP: u32 = 0x0001_0000;
    const WS_EX_CLIENTEDGE: u32 = 0x0000_0200;

    const DS_SETFONT: u32 = 0x0040;
    const DS_MODALFRAME: u32 = 0x0080;
    const DS_CENTER: u32 = 0x0800;

    const SS_LEFT: u32 = 0x0000;
    const SS_NOPREFIX: u32 = 0x0080;
    const ES_AUTOHSCROLL: u32 = 0x0080;
    const BS_PUSHBUTTON: u32 = 0x0000;
    const BS_DEFPUSHBUTTON: u32 = 0x0001;

    const WM_CLOSE: u32 = 0x0010;
    const WM_INITDIALOG: u32 = 0x0110;
    const WM_COMMAND: u32 = 0x0111;
    const EM_SETSEL: u32 = 0x00B1;
    const GWLP_USERDATA: i32 = -21;

    const SPI_GETNONCLIENTMETRICS: u32 = 0x0029;
    const LOGPIXELSY: i32 = 90;

    const CTRL_LABEL: u16 = 101;
    const CTRL_EDIT: u16 = 102;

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
    #[derive(Clone, Copy)]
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

    impl Default for LogFontW {
        fn default() -> Self {
            Self {
                lf_height: 0,
                lf_width: 0,
                lf_escapement: 0,
                lf_orientation: 0,
                lf_weight: 0,
                lf_italic: 0,
                lf_underline: 0,
                lf_strike_out: 0,
                lf_char_set: 0,
                lf_out_precision: 0,
                lf_clip_precision: 0,
                lf_quality: 0,
                lf_pitch_and_family: 0,
                lf_face_name: [0; 32],
            }
        }
    }

    #[repr(C)]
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

    type EnumWindowsProc = unsafe extern "system" fn(HWND, LPARAM) -> BOOL;
    type DlgProc = unsafe extern "system" fn(HWND, u32, WPARAM, LPARAM) -> isize;

    type TaskDialogIndirectFn = unsafe extern "system" fn(
        *const TaskDialogConfig,
        *mut i32,
        *mut i32,
        *mut BOOL,
    ) -> HRESULT;

    #[link(name = "user32")]
    unsafe extern "system" {
        fn EnumWindows(lp_enum_func: EnumWindowsProc, l_param: LPARAM) -> BOOL;
        fn GetWindowThreadProcessId(hwnd: HWND, lpdw_process_id: *mut u32) -> u32;
        fn IsWindowVisible(hwnd: HWND) -> BOOL;
        fn IsWindow(hwnd: HWND) -> BOOL;
        fn GetClassNameW(hwnd: HWND, lp_class_name: *mut u16, n_max_count: i32) -> i32;
        fn GetWindowTextLengthW(hwnd: HWND) -> i32;
        fn GetWindowTextW(hwnd: HWND, lp_string: *mut u16, n_max_count: i32) -> i32;
        fn MessageBoxW(hwnd: HWND, text: *const u16, caption: *const u16, u_type: u32) -> i32;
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

    #[link(name = "gdi32")]
    unsafe extern "system" {
        fn GetDeviceCaps(hdc: *mut c_void, index: i32) -> i32;
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetCurrentProcessId() -> u32;
        fn LoadLibraryW(lp_lib_file_name: *const u16) -> *mut c_void;
        fn GetProcAddress(h_module: *mut c_void, lp_proc_name: *const u8) -> *const c_void;
    }

    /// Resolve `TaskDialogIndirect` dynamically from `comctl32.dll` so binaries without a
    /// Common Controls v6 manifest (such as test harnesses) still load cleanly and fall back
    /// to `MessageBoxW`, while binaries with the v6 manifest use native `TaskDialogIndirect`.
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
        Some(std::mem::transmute::<*const c_void, TaskDialogIndirectFn>(proc))
    }

    fn to_wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn find_process_visible_window() -> usize {
        struct Search {
            pid: u32,
            found: usize,
        }
        unsafe extern "system" fn enum_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
            let s = &mut *(lparam as *mut Search);
            let mut wpid: u32 = 0;
            GetWindowThreadProcessId(hwnd, &mut wpid);
            if wpid == s.pid && IsWindowVisible(hwnd) != 0 {
                let mut cls = [0u16; 64];
                let n = GetClassNameW(hwnd, cls.as_mut_ptr(), cls.len() as i32);
                let name = if n > 0 {
                    String::from_utf16_lossy(&cls[..n as usize])
                } else {
                    String::new()
                };
                if name != "ConsoleWindowClass" {
                    s.found = hwnd as usize;
                    return 0;
                }
            }
            1
        }
        let mut search = Search {
            pid: unsafe { GetCurrentProcessId() },
            found: 0,
        };
        unsafe {
            EnumWindows(enum_proc, (&mut search as *mut Search) as LPARAM);
        }
        search.found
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

    fn system_message_font() -> (u16, String) {
        unsafe {
            let mut ncm = NonClientMetricsW {
                cb_size: size_of::<NonClientMetricsW>() as u32,
                i_border_width: 0,
                i_scroll_width: 0,
                i_scroll_height: 0,
                i_caption_width: 0,
                i_caption_height: 0,
                lf_caption_font: LogFontW::default(),
                i_sm_caption_width: 0,
                i_sm_caption_height: 0,
                lf_sm_caption_font: LogFontW::default(),
                i_menu_width: 0,
                i_menu_height: 0,
                lf_menu_font: LogFontW::default(),
                lf_status_font: LogFontW::default(),
                lf_message_font: LogFontW::default(),
                i_padded_border_width: 0,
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

    fn push_u16(buf: &mut Vec<u16>, v: u16) {
        buf.push(v);
    }

    fn push_i16(buf: &mut Vec<u16>, v: i16) {
        buf.push(v as u16);
    }

    fn push_u32(buf: &mut Vec<u16>, v: u32) {
        buf.push((v & 0xFFFF) as u16);
        buf.push(((v >> 16) & 0xFFFF) as u16);
    }

    fn push_wstr(buf: &mut Vec<u16>, s: &str) {
        for cu in s.encode_utf16() {
            buf.push(cu);
        }
        buf.push(0);
    }

    fn align_dword(buf: &mut Vec<u16>) {
        if buf.len() % 2 != 0 {
            buf.push(0);
        }
    }

    fn push_dlg_item(
        buf: &mut Vec<u16>,
        style: u32,
        ex_style: u32,
        x: i16,
        y: i16,
        cx: i16,
        cy: i16,
        id: u16,
        class_atom: u16,
        title: &str,
    ) {
        align_dword(buf);
        push_u32(buf, style);
        push_u32(buf, ex_style);
        push_i16(buf, x);
        push_i16(buf, y);
        push_i16(buf, cx);
        push_i16(buf, cy);
        push_u16(buf, id);
        push_u16(buf, 0xFFFF);
        push_u16(buf, class_atom);
        push_wstr(buf, title);
        push_u16(buf, 0); // creationData length = 0
    }

    fn build_prompt_template(title: &str, message: &str) -> Vec<u16> {
        let (pt_size, font_face) = system_message_font();
        let mut buf: Vec<u16> = Vec::with_capacity(256);

        let dlg_style = WS_POPUP | WS_CAPTION | WS_SYSMENU | DS_MODALFRAME | DS_CENTER | DS_SETFONT;
        push_u32(&mut buf, dlg_style);
        push_u32(&mut buf, 0); // dwExtendedStyle
        push_u16(&mut buf, 4); // cdit (label, edit, OK, Cancel)
        push_i16(&mut buf, 0);
        push_i16(&mut buf, 0);
        push_i16(&mut buf, 232); // cx (DLUs)
        push_i16(&mut buf, 86); // cy (DLUs)
        push_u16(&mut buf, 0); // no menu
        push_u16(&mut buf, 0); // default dialog class
        push_wstr(&mut buf, title);
        push_u16(&mut buf, pt_size);
        push_wstr(&mut buf, &font_face);

        // 1. Static message label (class atom 0x0082 = Static)
        push_dlg_item(
            &mut buf,
            WS_CHILD | WS_VISIBLE | SS_LEFT | SS_NOPREFIX,
            0,
            10,
            10,
            212,
            26,
            CTRL_LABEL,
            0x0082,
            message,
        );
        // 2. Single-line EDIT box (class atom 0x0081 = Edit)
        push_dlg_item(
            &mut buf,
            WS_CHILD | WS_VISIBLE | WS_BORDER | WS_TABSTOP | ES_AUTOHSCROLL,
            WS_EX_CLIENTEDGE,
            10,
            40,
            212,
            14,
            CTRL_EDIT,
            0x0081,
            "",
        );
        // 3. Default OK button (class atom 0x0080 = Button)
        push_dlg_item(
            &mut buf,
            WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_DEFPUSHBUTTON,
            0,
            116,
            62,
            50,
            14,
            IDOK as u16,
            0x0080,
            "OK",
        );
        // 4. Cancel button (class atom 0x0080 = Button)
        push_dlg_item(
            &mut buf,
            WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_PUSHBUTTON,
            0,
            172,
            62,
            50,
            14,
            IDCANCEL as u16,
            0x0080,
            "Cancel",
        );

        buf
    }

    struct PromptState {
        default_value: Vec<u16>,
        result: Option<String>,
    }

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
        native_window: usize,
        handle: DesktopHostHandle,
    ) -> DesktopModuleResult {
        let hwnd_raw = if native_window != 0 && unsafe { IsWindow(native_window as HWND) != 0 } {
            native_window
        } else {
            find_process_visible_window()
        };
        if hwnd_raw == 0 {
            return DesktopModuleResult::Sync(Err(ERR_NO_WINDOW.to_owned()));
        }

        std::thread::spawn(move || {
            let owner = hwnd_raw as HWND;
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
                        pf_callback: null(),
                        lp_callback_data: 0,
                        cx_width: 0,
                    };
                    let mut pressed_btn: i32 = 0;
                    let hr = unsafe {
                        match load_task_dialog_indirect() {
                            Some(td_fn) => td_fn(&cfg, &mut pressed_btn, null_mut(), null_mut()),
                            None => -1,
                        }
                    };
                    if hr < 0 {
                        // Fallback when Common Controls v6 manifest isn't active in a custom host binary.
                        let flags = if kind == DialogKind::Confirm {
                            MB_OKCANCEL
                        } else {
                            MB_OK
                        };
                        pressed_btn = unsafe {
                            MessageBoxW(owner, content_w.as_ptr(), title_w.as_ptr(), flags)
                        };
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
                    let cfg = TaskDialogConfig {
                        cb_size: size_of::<TaskDialogConfig>() as u32,
                        hwnd_parent: owner,
                        h_instance: null_mut(),
                        dw_flags: flags,
                        dw_common_buttons: 0,
                        psz_window_title: window_title_w.as_ptr(),
                        h_main_icon: null_mut(),
                        psz_main_instruction: main_instr_w
                            .as_ref()
                            .map_or(null(), |w| w.as_ptr()),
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
                        pf_callback: null(),
                        lp_callback_data: 0,
                        cx_width: 0,
                    };
                    let mut pressed_btn: i32 = 0;
                    let hr = unsafe {
                        match load_task_dialog_indirect() {
                            Some(td_fn) => td_fn(&cfg, &mut pressed_btn, null_mut(), null_mut()),
                            None => -1,
                        }
                    };
                    if hr < 0 {
                        let fallback_text = if !spec.title.is_empty() && !spec.message.is_empty() {
                            format!("{}\n{}", spec.title, spec.message)
                        } else if !spec.message.is_empty() {
                            spec.message.clone()
                        } else {
                            spec.title.clone()
                        };
                        let fallback_w = to_wide(&fallback_text);
                        let mb_flags = if spec.buttons.len() >= 2 { MB_OKCANCEL } else { MB_OK };
                        let rc = unsafe {
                            MessageBoxW(owner, fallback_w.as_ptr(), window_title_w.as_ptr(), mb_flags)
                        };
                        if spec.buttons.is_empty() {
                            bake_jsi::JsiValue::Number(0.0)
                        } else if rc == IDOK {
                            let confirm_idx = spec
                                .buttons
                                .iter()
                                .position(|b| b.style != "cancel")
                                .unwrap_or(0);
                            bake_jsi::JsiValue::Number(confirm_idx as f64)
                        } else if let Some(ci) = cancel_idx {
                            bake_jsi::JsiValue::Number(ci as f64)
                        } else {
                            bake_jsi::JsiValue::Number(-1.0)
                        }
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
                DialogKind::Prompt => {
                    let template = build_prompt_template(&title, &message);
                    let mut state = PromptState {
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
}

#[cfg(target_os = "macos")]
mod macos {
    use std::ffi::{CStr, CString, c_char, c_void};

    use block::ConcreteBlock;
    use objc::runtime::Object;
    use objc::{Encode, Encoding, class, msg_send, rc::autoreleasepool, sel, sel_impl};

    use super::{DialogKind, ERR_NO_WINDOW};
    use crate::host::{DesktopHostHandle, DesktopModuleResult};

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct NSPoint {
        x: f64,
        y: f64,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct NSSize {
        width: f64,
        height: f64,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct NSRect {
        origin: NSPoint,
        size: NSSize,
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

    #[repr(C)]
    struct DispatchQueueS {
        _private: [u8; 0],
    }

    unsafe extern "C" {
        static mut _dispatch_main_q: DispatchQueueS;
        fn dispatch_async_f(
            queue: *mut DispatchQueueS,
            context: *mut c_void,
            work: extern "C" fn(*mut c_void),
        );
    }

    struct DialogRequest {
        req_id: u32,
        kind: DialogKind,
        message: String,
        default_value: String,
        ns_window: usize,
        handle: DesktopHostHandle,
    }

    unsafe fn nsstring(s: &str) -> *mut Object {
        let cstr = CString::new(s.replace('\0', "")).unwrap_or_else(|_| CString::new("").unwrap());
        msg_send![class!(NSString), stringWithUTF8String: cstr.as_ptr()]
    }

    unsafe fn nsstring_to_rust(ns: *mut Object) -> String {
        if ns.is_null() {
            return String::new();
        }
        let utf8: *const c_char = msg_send![ns, UTF8String];
        if utf8.is_null() {
            return String::new();
        }
        CStr::from_ptr(utf8).to_string_lossy().into_owned()
    }

    extern "C" fn present_on_main_queue(ctx: *mut c_void) {
        let req = unsafe { Box::from_raw(ctx as *mut DialogRequest) };
        autoreleasepool(|| unsafe {
            let mut win = req.ns_window as *mut Object;
            if win.is_null() {
                let app: *mut Object = msg_send![class!(NSApplication), sharedApplication];
                if !app.is_null() {
                    let key_w: *mut Object = msg_send![app, keyWindow];
                    win = if !key_w.is_null() {
                        key_w
                    } else {
                        msg_send![app, mainWindow]
                    };
                }
            }
            if win.is_null() {
                req.handle
                    .settle_promise(req.req_id, Err(ERR_NO_WINDOW.to_owned()));
                return;
            }

            let alert: *mut Object = msg_send![class!(NSAlert), new];
            let mut show_alert_button_count: usize = 0;
            if let DialogKind::ShowAlert(ref spec) = req.kind {
                let primary = if !spec.title.is_empty() {
                    spec.title.as_str()
                } else {
                    spec.message.as_str()
                };
                let msg_ns = nsstring(primary);
                let _: () = msg_send![alert, setMessageText: msg_ns];
                if !spec.title.is_empty() && !spec.message.is_empty() {
                    let info_ns = nsstring(&spec.message);
                    let _: () = msg_send![alert, setInformativeText: info_ns];
                }
                if spec.buttons.is_empty() {
                    let ok_ns = nsstring("OK");
                    let _: *mut Object = msg_send![alert, addButtonWithTitle: ok_ns];
                    show_alert_button_count = 1;
                } else {
                    show_alert_button_count = spec.buttons.len();
                    for b in &spec.buttons {
                        let label_ns = nsstring(&b.text);
                        let btn: *mut Object = msg_send![alert, addButtonWithTitle: label_ns];
                        if !btn.is_null() {
                            if b.style == "cancel" {
                                let esc_ns = nsstring("\x1b");
                                let _: () = msg_send![btn, setKeyEquivalent: esc_ns];
                            } else if b.style == "destructive" {
                                let responds: bool = msg_send![btn, respondsToSelector: sel!(setHasDestructiveAction:)];
                                if responds {
                                    let _: () = msg_send![btn, setHasDestructiveAction: true];
                                }
                            }
                        }
                    }
                }
            } else {
                let msg_ns = nsstring(&req.message);
                let _: () = msg_send![alert, setMessageText: msg_ns];

                let ok_ns = nsstring("OK");
                let _: *mut Object = msg_send![alert, addButtonWithTitle: ok_ns];

                if matches!(req.kind, DialogKind::Confirm | DialogKind::Prompt) {
                    let cancel_ns = nsstring("Cancel");
                    let cancel_btn: *mut Object = msg_send![alert, addButtonWithTitle: cancel_ns];
                    if !cancel_btn.is_null() {
                        let esc_ns = nsstring("\x1b");
                        let _: () = msg_send![cancel_btn, setKeyEquivalent: esc_ns];
                    }
                }
            }

            let mut field_ptr: usize = 0;
            if req.kind == DialogKind::Prompt {
                let frame = NSRect {
                    origin: NSPoint { x: 0.0, y: 0.0 },
                    size: NSSize {
                        width: 260.0,
                        height: 24.0,
                    },
                };
                let field_alloc: *mut Object = msg_send![class!(NSTextField), alloc];
                let field: *mut Object = msg_send![field_alloc, initWithFrame: frame];
                let def_ns = nsstring(&req.default_value);
                let _: () = msg_send![field, setStringValue: def_ns];
                let _: () = msg_send![alert, setAccessoryView: field];
                let alert_win: *mut Object = msg_send![alert, window];
                if !alert_win.is_null() {
                    let _: () = msg_send![alert_win, setInitialFirstResponder: field];
                }
                field_ptr = field as usize;
            }

            let _: () = msg_send![alert, layout];

            const NS_ALERT_FIRST_BUTTON_RETURN: isize = 1000;
            let alert_ptr = alert as usize;
            let req_id = req.req_id;
            let kind = req.kind;
            let handle = req.handle;
            let completion = ConcreteBlock::new(move |response: isize| {
                let ok = response == NS_ALERT_FIRST_BUTTON_RETURN;
                let result_val = match &kind {
                    DialogKind::Alert => bake_jsi::JsiValue::Null,
                    DialogKind::Confirm => bake_jsi::JsiValue::Bool(ok),
                    DialogKind::Prompt => {
                        if ok && field_ptr != 0 {
                            let f = field_ptr as *mut Object;
                            let ns_str: *mut Object = msg_send![f, stringValue];
                            let s = nsstring_to_rust(ns_str);
                            bake_jsi::JsiValue::String(s)
                        } else {
                            bake_jsi::JsiValue::Null
                        }
                    }
                    DialogKind::ShowAlert(_) => {
                        let idx = response - NS_ALERT_FIRST_BUTTON_RETURN;
                        if idx >= 0 && (idx as usize) < show_alert_button_count {
                            bake_jsi::JsiValue::Number(idx as f64)
                        } else {
                            bake_jsi::JsiValue::Number(-1.0)
                        }
                    }
                };
                if field_ptr != 0 {
                    let _: () = msg_send![field_ptr as *mut Object, release];
                }
                let _: () = msg_send![alert_ptr as *mut Object, release];
                handle.settle_promise(req_id, Ok(result_val));
            })
            .copy();

            let completion_ptr = &*completion as *const _ as *mut Object;
            let _: () = msg_send![
                alert,
                beginSheetModalForWindow: win
                completionHandler: completion_ptr
            ];
        });
    }

    pub fn present_dialog(
        req_id: u32,
        kind: DialogKind,
        message: String,
        default_value: String,
        native_window: usize,
        handle: DesktopHostHandle,
    ) -> DesktopModuleResult {
        if native_window == 0 {
            return DesktopModuleResult::Sync(Err(ERR_NO_WINDOW.to_owned()));
        }
        let boxed = Box::new(DialogRequest {
            req_id,
            kind,
            message,
            default_value,
            ns_window: native_window,
            handle,
        });
        unsafe {
            dispatch_async_f(
                &raw mut _dispatch_main_q,
                Box::into_raw(boxed) as *mut c_void,
                present_on_main_queue,
            );
        }
        DesktopModuleResult::AsyncPending
    }
}
