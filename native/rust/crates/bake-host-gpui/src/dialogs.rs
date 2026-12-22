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

mod owner;
pub(crate) use owner::Dialogs;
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

impl DialogKind {
    // Only structured alerts carry a cancellation ID. A prompt's initial
    // text can equal that ID and must never be mistaken for it.
    fn split_argument(&self, second: String) -> (String, String) {
        match self {
            Self::ShowAlert(_) => (second, String::new()),
            _ => (String::new(), second),
        }
    }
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
pub(crate) fn invoke_dialog(
    req_id: u32,
    method: &str,
    args: &[JsiValue],
    native_window: usize,
    handle: DesktopHostHandle,
    dialogs: &Dialogs,
) -> DesktopModuleResult {
    let (message, default_value) = parse_dialog_args(args);
    if method == "dismissAlert" {
        dialogs.dismiss(Some(&message));
        return DesktopModuleResult::Sync(Ok(JsiValue::Null));
    }
    #[cfg(not(target_os = "windows"))]
    let available = native_window != 0;
    #[cfg(target_os = "windows")]
    let available = win32::available(native_window);
    if method == "canPresentAlert" {
        return DesktopModuleResult::Sync(Ok(JsiValue::Bool(available)));
    }
    if !available {
        return DesktopModuleResult::Sync(Err(ERR_NO_WINDOW.to_owned()));
    }
    let kind = match method {
        "alert" => DialogKind::Alert,
        "confirm" => DialogKind::Confirm,
        "prompt" => DialogKind::Prompt,
        "showAlert" => DialogKind::ShowAlert(parse_show_alert_spec(&message)),
        other => {
            return DesktopModuleResult::Sync(Err(format!("unknown BakeDialogs method: {other}")));
        }
    };

    let (id, default_value) = kind.split_argument(default_value);
    let ticket = dialogs.reserve(native_window, id);

    #[cfg(target_os = "windows")]
    {
        win32::present_dialog(req_id, kind, message, default_value, ticket, handle)
    }

    #[cfg(target_os = "macos")]
    {
        macos::present_dialog(req_id, kind, message, default_value, ticket, handle)
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let _ = (req_id, kind, message, default_value, ticket, handle);
        DesktopModuleResult::Sync(Err(ERR_NO_WINDOW.to_owned()))
    }
}

#[cfg(any(target_os = "windows", test))]
mod win32;
#[cfg(any(target_os = "windows", test))]
mod win32_template;
#[cfg(target_os = "macos")]
mod macos;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prompt_text_cannot_be_used_as_an_alert_cancellation_id() {
        let alert = DialogKind::ShowAlert(parse_show_alert_spec("{}"));
        assert_eq!(alert.split_argument("1".into()), ("1".into(), String::new()));
        assert_eq!(DialogKind::Prompt.split_argument("1".into()), (String::new(), "1".into()));
    }

    #[test]
    fn alert_preserves_button_indices_and_limits_native_choices() {
        let spec = parse_show_alert_spec(r#"{"cancelable":true,"buttons":[
            {"text":"Keep"}, {"text":"","style":"cancel"}, {"text":"Erase"}, {"text":"Extra"}
        ]}"#);
        assert!(spec.cancelable);
        assert_eq!(spec.buttons.len(), 3);
        assert_eq!(spec.buttons[0].text, "Keep");
        assert_eq!(spec.buttons[1].text, "OK");
        assert_eq!(spec.buttons[1].style, "cancel");
        assert_eq!(spec.buttons[2].text, "Erase");
        assert_eq!(parse_show_alert_spec("invalid"), parse_show_alert_spec("{}"));
    }
}
