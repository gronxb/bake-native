//! Native desktop `<select>` / `<Picker>` popup menu model, pure option/keyboard/anchor logic,
//! and cross-platform [`SelectMenuPresenter`] hook.
//!
//! - **Pure logic** (platform-independent, zero OS dependencies): option payload parsing,
//!   keyboard key classification and closed-select stepping, 1-based command-ID mapping,
//!   snapshot-to-live selection validation, Win32 mnemonic escaping, and DPI-aware screen
//!   anchor + exclusion-rect calculation.
//! - **Windows**: presents a native Win32 popup menu (`CreatePopupMenu` + `AppendMenuW` +
//!   `TrackPopupMenuEx`) on the GPUI window's UI thread via a `SetWindowSubclass` `WM_APP`
//!   message so GPUI's `RefCell` borrows are never re-entered while tracking.
//! - **macOS**: leaves the identical [`SelectMenuPresenter::present`] hook so the macOS leg can
//!   wire `a11y_macos::select` (`NSMenu`) onto the same click and keyboard triggers.

use std::sync::Arc;
use std::sync::atomic::AtomicU64;

use bake_core::style::Frame;
use gpui::Window;

use crate::host::DesktopHostHandle;

#[cfg(target_os = "windows")]
mod win32;

/// One item in a native `<select>` popup menu.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SelectMenuOption {
    pub value: String,
    pub label: String,
    pub disabled: bool,
    pub selected: bool,
}

/// Identity of the currently open native `<select>` control across layout generations and
/// document reloads.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct OpenSelectIdentity {
    pub node_key: u64,
    pub layout_id: u64,
    pub document_epoch: u64,
}

/// Cross-platform request emitted by [`crate::host::BakeDesktopHost`] when a user clicks or
/// keyboard-activates an enabled `<select>` control.
#[derive(Debug, Clone, PartialEq)]
pub struct SelectMenuRequest {
    pub node_key: u64,
    pub layout_id: u64,
    pub document_epoch: u64,
    /// Viewport-relative logical bounding box of the `<select>` control.
    pub frame: Frame,
    pub current_value: String,
    pub options: Vec<SelectMenuOption>,
}

impl SelectMenuRequest {
    pub fn identity(&self) -> OpenSelectIdentity {
        OpenSelectIdentity {
            node_key: self.node_key,
            layout_id: self.layout_id,
            document_epoch: self.document_epoch,
        }
    }
}

/// Navigation step for keyboard selection on a closed `<select>`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SelectStep {
    Next,
    Prev,
    First,
    Last,
}

/// Keyboard action for a focused `<select>` control.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SelectKeyAction {
    OpenMenu,
    Step(SelectStep),
}

/// Screen-space pixel anchor and exclusion rectangle for a native popup menu.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MenuAnchor {
    pub x: i32,
    pub y: i32,
    pub exclude_left: i32,
    pub exclude_top: i32,
    pub exclude_right: i32,
    pub exclude_bottom: i32,
}

fn json_scalar(v: &serde_json::Value) -> Option<String> {
    match v {
        serde_json::Value::String(s) => Some(s.clone()),
        serde_json::Value::Number(n) => Some(n.to_string()),
        serde_json::Value::Bool(b) => Some(b.to_string()),
        _ => None,
    }
}

/// Parse a `<select>` JSON payload (`{"options":[{"value":…,"label":…,"disabled":…}],"value":…}`)
/// into ordered [`SelectMenuOption`] entries, marking the currently selected option.
/// Returns `None` when the payload is not a valid non-empty select payload.
pub fn parse_select_menu_options(
    payload: &str,
    current_value: &str,
) -> Option<Vec<SelectMenuOption>> {
    let parsed: serde_json::Value = serde_json::from_str(payload).ok()?;
    let obj = parsed.as_object()?;
    let raw_options = obj.get("options")?.as_array()?;
    if raw_options.is_empty() {
        return None;
    }

    let payload_value = obj.get("value").and_then(json_scalar).unwrap_or_default();
    let effective_value = if current_value.is_empty() {
        payload_value.as_str()
    } else {
        current_value
    };

    let mut options = Vec::with_capacity(raw_options.len());
    for item in raw_options {
        let entry = item.as_object()?;
        let label = entry.get("label").and_then(json_scalar).unwrap_or_default();
        let value = entry
            .get("value")
            .and_then(json_scalar)
            .unwrap_or_else(|| label.clone());
        let disabled = match entry.get("disabled") {
            Some(serde_json::Value::Bool(b)) => *b,
            Some(serde_json::Value::String(s)) => s == "true",
            _ => false,
        };
        options.push(SelectMenuOption {
            value,
            label,
            disabled,
            selected: false,
        });
    }

    let selected_idx = options
        .iter()
        .position(|opt| opt.value == effective_value)
        .unwrap_or(0);
    options[selected_idx].selected = true;
    Some(options)
}

/// Classify a normalized key press on a focused `<select>` control.
///
/// - `Space`, `Enter`, `Alt+ArrowDown`, `Alt+ArrowUp` -> open the native popup menu.
/// - `ArrowDown`, `ArrowUp`, `Home`, `End` (without modifiers) -> step through enabled options.
/// - Any `Ctrl` or `Meta` chord -> `None` (never swallow OS shortcuts).
pub fn classify_select_key(
    norm_key: &str,
    alt: bool,
    ctrl: bool,
    meta: bool,
) -> Option<SelectKeyAction> {
    if ctrl || meta {
        return None;
    }
    if alt {
        return match norm_key {
            "ArrowDown" | "ArrowUp" => Some(SelectKeyAction::OpenMenu),
            _ => None,
        };
    }
    match norm_key {
        " " | "Enter" => Some(SelectKeyAction::OpenMenu),
        "ArrowDown" => Some(SelectKeyAction::Step(SelectStep::Next)),
        "ArrowUp" => Some(SelectKeyAction::Step(SelectStep::Prev)),
        "Home" => Some(SelectKeyAction::Step(SelectStep::First)),
        "End" => Some(SelectKeyAction::Step(SelectStep::Last)),
        _ => None,
    }
}

/// Compute the next enabled option's value for keyboard navigation on a closed `<select>`.
/// Skips disabled options, clamps at list ends, and returns `None` if no different enabled option
/// exists in the requested direction.
pub fn step_select_option(options: &[SelectMenuOption], step: SelectStep) -> Option<&str> {
    let current_idx = options.iter().position(|opt| opt.selected);
    let target_idx = match step {
        SelectStep::Next => {
            let start = current_idx.map_or(0, |i| i + 1);
            options
                .iter()
                .enumerate()
                .skip(start)
                .find(|(_, opt)| !opt.disabled)
                .map(|(idx, _)| idx)
        }
        SelectStep::Prev => match current_idx {
            Some(cur) => options[..cur]
                .iter()
                .enumerate()
                .rev()
                .find(|(_, opt)| !opt.disabled)
                .map(|(idx, _)| idx),
            None => options
                .iter()
                .enumerate()
                .rev()
                .find(|(_, opt)| !opt.disabled)
                .map(|(idx, _)| idx),
        },
        SelectStep::First => options
            .iter()
            .enumerate()
            .find(|(_, opt)| !opt.disabled)
            .map(|(idx, _)| idx),
        SelectStep::Last => options
            .iter()
            .enumerate()
            .rev()
            .find(|(_, opt)| !opt.disabled)
            .map(|(idx, _)| idx),
    }?;

    if current_idx == Some(target_idx) {
        return None;
    }
    let next = &options[target_idx];
    if current_idx.is_some_and(|cur| options[cur].value == next.value) {
        return None;
    }
    Some(next.value.as_str())
}

/// Map a 0-based option index to a 1-based Win32 popup menu command ID (`1..=65535`).
/// Returns `None` when the index exceeds Win32's 16-bit command ID range.
pub fn menu_command_id(index: usize) -> Option<usize> {
    index.checked_add(1).filter(|&id| id <= usize::from(u16::MAX))
}

/// Resolve a 1-based Win32 `TrackPopupMenuEx(..., TPM_RETURNCMD)` return value back to the
/// snapshot [`SelectMenuOption`] (both `value` and `label`). Returns `None` on cancel (`0`),
/// out-of-range IDs, or disabled options.
pub fn resolve_menu_option(
    options: &[SelectMenuOption],
    command_id: u32,
) -> Option<&SelectMenuOption> {
    let idx = command_id.checked_sub(1)? as usize;
    let opt = options.get(idx)?;
    (!opt.disabled).then_some(opt)
}

/// Resolve a 1-based Win32 `TrackPopupMenuEx(..., TPM_RETURNCMD)` return value back to an enabled
/// option's value. Returns `None` on cancel (`0`), out-of-range IDs, or disabled options.
pub fn resolve_menu_selection(options: &[SelectMenuOption], command_id: u32) -> Option<&str> {
    resolve_menu_option(options, command_id).map(|opt| opt.value.as_str())
}

/// Validate a popup menu choice `(picked_value, picked_label)` captured from the menu's open-time
/// snapshot against the live options currently mounted on the `<select>` control.
///
/// Returns `Some(value)` only when an enabled option with BOTH the exact same `value` and `label`
/// is still present in `live_options` — even if its index shifted (e.g. an option was prepended or
/// removed earlier in the list). Returns `None` if the option was removed, disabled, or reassigned
/// to a different label, never silently selecting an unrelated item that shifted into the old index.
pub fn validate_menu_selection<'a>(
    live_options: &'a [SelectMenuOption],
    picked_value: &str,
    picked_label: &str,
) -> Option<&'a str> {
    live_options
        .iter()
        .find(|opt| !opt.disabled && opt.value == picked_value && opt.label == picked_label)
        .map(|opt| opt.value.as_str())
}

/// Escape literal `&` characters as `&&` so Win32 `AppendMenuW` renders them verbatim instead of
/// interpreting them as underlined keyboard accelerator mnemonics.
pub fn escape_win32_menu_label(label: &str) -> String {
    label.replace('&', "&&")
}

/// Convert a `<select>` control's logical viewport frame into a screen-space popup anchor
/// (bottom-left of the control) and exclusion rect (the control itself so Windows flips the menu
/// above the control near the bottom of the screen without obscuring it).
pub fn compute_menu_anchor(
    frame: Frame,
    content_y_offset: f32,
    scale: f64,
    client_origin: (i32, i32),
) -> MenuAnchor {
    let scale = if scale.is_finite() && scale > 0.0 {
        scale
    } else {
        1.0
    };
    let left = client_origin.0 + (f64::from(frame.x) * scale).round() as i32;
    let top = client_origin.1 + (f64::from(frame.y + content_y_offset) * scale).round() as i32;
    let width = (f64::from(frame.w.max(0.0)) * scale).round() as i32;
    let height = (f64::from(frame.h.max(0.0)) * scale).round() as i32;
    let right = left + width;
    let bottom = top + height;
    MenuAnchor {
        x: left,
        y: bottom,
        exclude_left: left,
        exclude_top: top,
        exclude_right: right,
        exclude_bottom: bottom,
    }
}

/// Cross-platform native select-menu presenter attached to a GPUI window.
pub struct SelectMenuPresenter {
    #[cfg(target_os = "windows")]
    inner: Option<win32::WinSelectMenuPresenter>,
    #[cfg(not(target_os = "windows"))]
    _open_select_key: Arc<AtomicU64>,
}

impl SelectMenuPresenter {
    /// Attach the platform select-menu presenter to `window`.
    pub fn attach(
        window: &Window,
        host_handle: DesktopHostHandle,
        content_y_offset: f32,
        open_select_key: Arc<AtomicU64>,
    ) -> Self {
        #[cfg(target_os = "windows")]
        {
            Self {
                inner: win32::WinSelectMenuPresenter::attach(
                    window,
                    host_handle,
                    content_y_offset,
                    open_select_key,
                ),
            }
        }
        #[cfg(not(target_os = "windows"))]
        {
            // macOS leg wires `a11y_macos::select` (`NSMenu`) onto this presenter hook.
            let _ = (window, host_handle, content_y_offset);
            Self {
                _open_select_key: open_select_key,
            }
        }
    }

    /// Schedule presentation of `request` on the native desktop window.
    /// Returns `true` when the request was accepted for presentation.
    pub fn present(&self, request: SelectMenuRequest) -> bool {
        #[cfg(target_os = "windows")]
        {
            self.inner
                .as_ref()
                .is_some_and(|presenter| presenter.present(request))
        }
        #[cfg(not(target_os = "windows"))]
        {
            let _ = request;
            false
        }
    }

    /// Identity of the `<select>` control whose native popup menu is currently open, if any.
    pub fn open_identity(&self) -> Option<OpenSelectIdentity> {
        #[cfg(target_os = "windows")]
        {
            self.inner
                .as_ref()
                .and_then(win32::WinSelectMenuPresenter::open_identity)
        }
        #[cfg(not(target_os = "windows"))]
        {
            None
        }
    }

    /// Dismiss any currently open native popup menu without committing a selection.
    /// Returns `true` when an open popup menu was dismissed.
    pub fn dismiss(&self) -> bool {
        #[cfg(target_os = "windows")]
        {
            self.inner
                .as_ref()
                .is_some_and(win32::WinSelectMenuPresenter::dismiss)
        }
        #[cfg(not(target_os = "windows"))]
        {
            false
        }
    }
}

#[cfg(test)]
#[path = "select_menu/tests.rs"]
mod tests;
