//! Native desktop `<select>` / `<Picker>` popup menu model, pure option/keyboard/anchor logic,
//! and cross-platform [`SelectMenuPresenter`] hook.
//!
//! - **Pure logic** (platform-independent, zero OS dependencies): option payload parsing,
//!   keyboard key classification and closed-select stepping, 1-based command-ID mapping,
//!   Win32 mnemonic escaping, and DPI-aware screen anchor + exclusion-rect calculation.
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

/// Cross-platform request emitted by [`crate::host::BakeDesktopHost`] when a user clicks or
/// keyboard-activates an enabled `<select>` control.
#[derive(Debug, Clone, PartialEq)]
pub struct SelectMenuRequest {
    pub node_key: u64,
    /// Viewport-relative logical bounding box of the `<select>` control.
    pub frame: Frame,
    pub current_value: String,
    pub options: Vec<SelectMenuOption>,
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

/// Resolve a 1-based Win32 `TrackPopupMenuEx(..., TPM_RETURNCMD)` return value back to an enabled
/// option's value. Returns `None` on cancel (`0`), out-of-range IDs, or disabled options.
pub fn resolve_menu_selection(options: &[SelectMenuOption], command_id: u32) -> Option<&str> {
    let idx = command_id.checked_sub(1)? as usize;
    let opt = options.get(idx)?;
    (!opt.disabled).then_some(opt.value.as_str())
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
}

#[cfg(test)]
mod tests {
    use super::*;

    fn opt(value: &str, label: &str, disabled: bool, selected: bool) -> SelectMenuOption {
        SelectMenuOption {
            value: value.into(),
            label: label.into(),
            disabled,
            selected,
        }
    }

    #[test]
    fn parse_select_menu_options_handles_values_labels_disabled_and_fallback_selection() {
        let payload = r#"{
            "options": [
                {"value": "system", "label": "System"},
                {"value": "dark", "label": "Dark mode"},
                {"value": "locked", "label": "Locked", "disabled": true},
                {"label": "Auto"},
                {"value": 42, "label": 42, "disabled": "true"},
                {"value": "ok", "label": "Ok", "disabled": "false"}
            ],
            "value": "dark"
        }"#;

        // Empty ctrl.value falls back to payload.value ("dark").
        let opts = parse_select_menu_options(payload, "").expect("parsed");
        assert_eq!(
            opts,
            vec![
                opt("system", "System", false, false),
                opt("dark", "Dark mode", false, true),
                opt("locked", "Locked", true, false),
                opt("Auto", "Auto", false, false),
                opt("42", "42", true, false),
                opt("ok", "Ok", false, false),
            ]
        );

        // Explicit ctrl.value overrides payload.value.
        let opts = parse_select_menu_options(payload, "system").expect("parsed");
        assert!(opts[0].selected);
        assert!(!opts[1].selected);

        // Unmatched value falls back to index 0 (matching SelectOptions::selected_label).
        let opts = parse_select_menu_options(payload, "missing").expect("parsed");
        assert!(opts[0].selected);

        // Boolean scalar values work too.
        let bool_payload = r#"{"options":[{"value":true,"label":false}]}"#;
        assert_eq!(
            parse_select_menu_options(bool_payload, "true"),
            Some(vec![opt("true", "false", false, true)])
        );

        // Invalid or empty payloads return None.
        assert_eq!(parse_select_menu_options("not json", ""), None);
        assert_eq!(parse_select_menu_options(r#"{"options":[]}"#, ""), None);
        assert_eq!(parse_select_menu_options(r#"{"value":"a"}"#, ""), None);
        assert_eq!(parse_select_menu_options(r#"{"options":["bad"]}"#, ""), None);
    }

    #[test]
    fn classify_select_key_maps_open_step_and_modifier_rules() {
        assert_eq!(
            classify_select_key(" ", false, false, false),
            Some(SelectKeyAction::OpenMenu)
        );
        assert_eq!(
            classify_select_key("Enter", false, false, false),
            Some(SelectKeyAction::OpenMenu)
        );
        assert_eq!(
            classify_select_key("ArrowDown", true, false, false),
            Some(SelectKeyAction::OpenMenu)
        );
        assert_eq!(
            classify_select_key("ArrowUp", true, false, false),
            Some(SelectKeyAction::OpenMenu)
        );
        assert_eq!(classify_select_key(" ", true, false, false), None);

        assert_eq!(
            classify_select_key("ArrowDown", false, false, false),
            Some(SelectKeyAction::Step(SelectStep::Next))
        );
        assert_eq!(
            classify_select_key("ArrowUp", false, false, false),
            Some(SelectKeyAction::Step(SelectStep::Prev))
        );
        assert_eq!(
            classify_select_key("Home", false, false, false),
            Some(SelectKeyAction::Step(SelectStep::First))
        );
        assert_eq!(
            classify_select_key("End", false, false, false),
            Some(SelectKeyAction::Step(SelectStep::Last))
        );

        // Ctrl and Meta shortcuts are never consumed by select.
        assert_eq!(classify_select_key("ArrowDown", false, true, false), None);
        assert_eq!(classify_select_key("Enter", false, false, true), None);
        assert_eq!(classify_select_key("a", false, false, false), None);
    }

    #[test]
    fn step_select_option_skips_disabled_clamps_bounds_and_handles_unselected() {
        let opts = vec![
            opt("a", "A", false, true),
            opt("b", "B", true, false),
            opt("c", "C", false, false),
            opt("d", "D", true, false),
        ];

        assert_eq!(step_select_option(&opts, SelectStep::Next), Some("c"));
        assert_eq!(step_select_option(&opts, SelectStep::Prev), None);
        assert_eq!(step_select_option(&opts, SelectStep::First), None);
        assert_eq!(step_select_option(&opts, SelectStep::Last), Some("c"));

        let at_c = vec![
            opt("a", "A", false, false),
            opt("b", "B", true, false),
            opt("c", "C", false, true),
            opt("d", "D", true, false),
        ];
        assert_eq!(step_select_option(&at_c, SelectStep::Next), None);
        assert_eq!(step_select_option(&at_c, SelectStep::Prev), Some("a"));
        assert_eq!(step_select_option(&at_c, SelectStep::First), Some("a"));
        assert_eq!(step_select_option(&at_c, SelectStep::Last), None);

        // No option marked selected yet: Next/First pick first enabled, Prev/Last pick last enabled.
        let none_selected = vec![
            opt("x", "X", true, false),
            opt("a", "A", false, false),
            opt("b", "B", false, false),
        ];
        assert_eq!(
            step_select_option(&none_selected, SelectStep::Next),
            Some("a")
        );
        assert_eq!(
            step_select_option(&none_selected, SelectStep::Prev),
            Some("b")
        );
        assert_eq!(
            step_select_option(&none_selected, SelectStep::First),
            Some("a")
        );
        assert_eq!(
            step_select_option(&none_selected, SelectStep::Last),
            Some("b")
        );

        // Step Next from index 1 to index 2 (kills i + 1 -> i * 1 and i - 1).
        let mid = vec![
            opt("a", "A", false, false),
            opt("b", "B", false, true),
            opt("c", "C", false, false),
        ];
        assert_eq!(step_select_option(&mid, SelectStep::Next), Some("c"));

        // Duplicate value produces no change.
        let dup = vec![opt("same", "One", false, true), opt("same", "Two", false, false)];
        assert_eq!(step_select_option(&dup, SelectStep::Next), None);

        // All disabled produces no change.
        let all_disabled = vec![opt("a", "A", true, true), opt("b", "B", true, false)];
        assert_eq!(step_select_option(&all_disabled, SelectStep::Next), None);
    }

    #[test]
    fn command_id_mapping_selection_resolution_and_mnemonic_escaping() {
        assert_eq!(menu_command_id(0), Some(1));
        assert_eq!(menu_command_id(65534), Some(65535));
        assert_eq!(menu_command_id(65535), None);

        let opts = vec![
            opt("system", "System", false, true),
            opt("dark", "Dark & Dim", false, false),
            opt("locked", "Locked", true, false),
        ];
        assert_eq!(resolve_menu_selection(&opts, 0), None);
        assert_eq!(resolve_menu_selection(&opts, 1), Some("system"));
        assert_eq!(resolve_menu_selection(&opts, 2), Some("dark"));
        assert_eq!(resolve_menu_selection(&opts, 3), None);
        assert_eq!(resolve_menu_selection(&opts, 4), None);

        assert_eq!(escape_win32_menu_label("Plain"), "Plain");
        assert_eq!(escape_win32_menu_label("Black & White"), "Black && White");
        assert_eq!(escape_win32_menu_label("A&B&C"), "A&&B&&C");
    }

    #[test]
    fn compute_menu_anchor_applies_titlebar_offset_dpi_scale_and_client_origin() {
        let frame = Frame {
            x: 20.0,
            y: 100.0,
            w: 140.0,
            h: 34.0,
        };
        assert_eq!(
            compute_menu_anchor(frame, 34.0, 1.5, (300, 200)),
            MenuAnchor {
                x: 330,
                y: 452,
                exclude_left: 330,
                exclude_top: 401,
                exclude_right: 540,
                exclude_bottom: 452,
            }
        );

        // Non-positive or non-finite scale falls back to 1.0, negative dimensions clamp to 0.
        assert_eq!(
            compute_menu_anchor(
                Frame {
                    x: 10.0,
                    y: 20.0,
                    w: -5.0,
                    h: -2.0,
                },
                0.0,
                0.0,
                (100, 50)
            ),
            MenuAnchor {
                x: 110,
                y: 70,
                exclude_left: 110,
                exclude_top: 70,
                exclude_right: 110,
                exclude_bottom: 70,
            }
        );
        assert_eq!(
            compute_menu_anchor(frame, 0.0, f64::NAN, (0, 0)),
            MenuAnchor {
                x: 20,
                y: 134,
                exclude_left: 20,
                exclude_top: 100,
                exclude_right: 160,
                exclude_bottom: 134,
            }
        );
        assert_eq!(
            compute_menu_anchor(frame, 0.0, -2.0, (0, 0)),
            MenuAnchor {
                x: 20,
                y: 134,
                exclude_left: 20,
                exclude_top: 100,
                exclude_right: 160,
                exclude_bottom: 134,
            }
        );
        assert_eq!(
            compute_menu_anchor(frame, 0.0, f64::INFINITY, (0, 0)),
            MenuAnchor {
                x: 20,
                y: 134,
                exclude_left: 20,
                exclude_top: 100,
                exclude_right: 160,
                exclude_bottom: 134,
            }
        );
    }
}
