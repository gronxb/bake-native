//! Platform-independent W3C Core-AAM macOS `NSAccessibility` role, subrole, attribute, value,
//! range, action, and coordinate-mapping logic.

#![cfg_attr(not(target_os = "macos"), allow(dead_code))]

use bake_core::a11y::TriState;
use bake_core::style::Frame;

use crate::a11y::DesktopA11yNode;

/// Map a WAI-ARIA role string to its W3C Core-AAM macOS `NSAccessibilityRole`.
pub fn mac_ax_role(role: &str) -> &'static str {
    match role {
        "button" => "AXButton",
        "link" => "AXLink",
        "text" | "option" => "AXStaticText",
        "heading" => "AXHeading",
        "img" => "AXImage",
        "textbox" | "searchbox" => "AXTextField",
        "checkbox" | "switch" => "AXCheckBox",
        "radio" | "tab" => "AXRadioButton",
        "radiogroup" => "AXRadioGroup",
        "slider" => "AXSlider",
        "spinbutton" => "AXIncrementor",
        "combobox" => "AXPopUpButton",
        "date" | "time" | "datetime" => "AXDateField",
        "color" => "AXColorWell",
        "progressbar" => "AXProgressIndicator",
        "meter" => "AXLevelIndicator",
        "list" | "listbox" => "AXList",
        "listitem" => "AXGroup",
        "dialog" | "alertdialog" => "AXGroup",
        "tablist" => "AXTabGroup",
        "menu" => "AXMenu",
        "menubar" => "AXMenuBar",
        "menuitem" | "menuitemcheckbox" | "menuitemradio" => "AXMenuItem",
        "toolbar" => "AXToolbar",
        "table" | "grid" => "AXTable",
        "row" => "AXRow",
        "cell" | "gridcell" | "columnheader" => "AXCell",
        "separator" => "AXSplitter",
        _ => "AXGroup",
    }
}

/// Map a WAI-ARIA role string to its W3C Core-AAM macOS `NSAccessibilitySubrole`.
pub fn mac_ax_subrole(role: &str) -> Option<&'static str> {
    match role {
        "switch" => Some("AXSwitch"),
        "searchbox" => Some("AXSearchField"),
        "dialog" | "alertdialog" => Some("AXDialog"),
        "tab" => Some("AXTabButton"),
        "tabpanel" => Some("AXTabPanel"),
        "navigation" => Some("AXLandmarkNavigation"),
        "main" => Some("AXLandmarkMain"),
        "banner" => Some("AXLandmarkBanner"),
        "contentinfo" => Some("AXLandmarkContentInfo"),
        "region" => Some("AXLandmarkRegion"),
        "complementary" => Some("AXLandmarkComplementary"),
        "search" => Some("AXLandmarkSearch"),
        "form" => Some("AXLandmarkForm"),
        "article" => Some("AXDocumentArticle"),
        "note" => Some("AXDocumentNote"),
        "status" => Some("AXApplicationStatus"),
        "alert" => Some("AXApplicationAlert"),
        "log" => Some("AXApplicationLog"),
        "tooltip" => Some("AXUserInterfaceTooltip"),
        _ => None,
    }
}

/// Whether a node should be materialized in the macOS `NSAccessibility` tree (eliding transparent
/// anonymous `generic` wrappers while preserving their meaningful children).
pub fn is_meaningful_mac_node(node: &DesktopA11yNode) -> bool {
    node.role != "generic"
        || !node.label.is_empty()
        || !node.value.is_empty()
        || !node.test_id.is_empty()
        || node.focused
        || node.modal
        || node.live_region.is_some()
        || node.expanded.is_some()
        || node.pressed.is_some()
        || node.checked.is_some()
        || node.scrolls_x
        || node.scrolls_y
}

/// The accessibility actions of an element, as the accessibility API names them.
///
/// Every element takes a press and a show-menu (the app decides what they do), and can be
/// brought into view. A range control steps, and a node that scrolls takes page steps along the
/// axes it scrolls: the page itself is one, so a client scrolls the window by asking its root.
pub(super) fn mac_ax_action_names(role: &str, scrolls_x: bool, scrolls_y: bool) -> Vec<&'static str> {
    let mut names = vec!["AXPress", "AXShowMenu"];
    if matches!(role, "slider" | "spinbutton") {
        names.extend(["AXIncrement", "AXDecrement"]);
    }
    if scrolls_y {
        names.extend(["AXScrollUpByPage", "AXScrollDownByPage"]);
    }
    if scrolls_x {
        names.extend(["AXScrollLeftByPage", "AXScrollRightByPage"]);
    }
    names.push("AXScrollToVisible");
    names
}

/// The host's scroll action (`BakeDesktopHost::a11y_perform_action`) for an accessibility one.
pub(super) fn mac_scroll_action(ax_action: &str) -> Option<&'static str> {
    match ax_action {
        "AXScrollUpByPage" => Some("scrollUp"),
        "AXScrollDownByPage" => Some("scrollDown"),
        "AXScrollLeftByPage" => Some("scrollLeft"),
        "AXScrollRightByPage" => Some("scrollRight"),
        "AXScrollToVisible" => Some("scrollIntoView"),
        _ => None,
    }
}

/// Whether a button has a pressed state (`aria-pressed`): a toggle button.
fn is_toggle_button(role: &str, pressed: Option<TriState>) -> bool {
    role == "button" && pressed.is_some()
}

/// What an element is called when its role does not say it; `None` leaves AppKit's own words.
///
/// A toggle button stays an `AXButton`, as it is a `button` on every other platform. Core-AAM's
/// `AXCheckBox` with `AXToggle` reads as a switch to a client that takes roles from AppKit (the
/// desktop test engine), so its role would differ between macOS and the web. What it is, and
/// whether it is on, are said here and by [`mac_ax_selected`].
pub(super) fn mac_role_description(role: &str, pressed: Option<TriState>) -> Option<&'static str> {
    is_toggle_button(role, pressed).then_some("toggle button")
}

/// `AXSelected`: the node's own selected state, and a toggle button that is pressed.
pub(super) fn mac_ax_selected(role: &str, selected: bool, pressed: Option<TriState>) -> bool {
    selected || (is_toggle_button(role, pressed) && pressed == Some(TriState::True))
}

/// Whether a node's `value` is what a control holds or the state it is in (a field's text, a
/// slider's position, a checked box): `AXValue` reads it, and it is never the node's name.
fn value_is_control_state(node: &DesktopA11yNode) -> bool {
    matches!(
        node.role,
        "textbox"
            | "searchbox"
            | "combobox"
            | "listbox"
            | "checkbox"
            | "switch"
            | "radio"
            | "menuitemcheckbox"
            | "menuitemradio"
            | "slider"
            | "spinbutton"
            | "progressbar"
            | "meter"
            | "date"
            | "time"
            | "datetime"
            | "color"
    ) || node.checked.is_some()
        || node.pressed.is_some()
        || node.expanded.is_some()
        || node.range_now.is_some()
}

/// The accessible label of a node and the text its `AXValue` holds.
///
/// An element that only shows text (a paragraph, a status line) carries that text as `value` and
/// has no name of its own. AppKit clients read a group by its label and pass over its value, so
/// the text is the label there, as it is the UIA `Name` on Windows (`uia_name`). Static text and
/// headings keep their text as `AXValue`, where AppKit clients read it.
pub(super) fn mac_label_and_value(node: &DesktopA11yNode) -> (&str, &str) {
    let shown_text = node.label.is_empty()
        && !node.value.is_empty()
        && !matches!(node.role, "text" | "option" | "heading")
        && !value_is_control_state(node);
    if shown_text {
        (&node.value, "")
    } else {
        (&node.label, &node.value)
    }
}

pub(super) fn exposes_ax_title(role: &str) -> bool {
    matches!(
        role,
        "button"
            | "link"
            | "heading"
            | "checkbox"
            | "switch"
            | "radio"
            | "tab"
            | "menuitem"
            | "menuitemcheckbox"
            | "menuitemradio"
            | "combobox"
            | "option"
    )
}

/// Leaf controls own their accessible name directly; avoid exposing redundant AXStaticText
/// children inside them.
pub(super) fn is_leaf_control_role(role: &str) -> bool {
    matches!(
        role,
        "button"
            | "textbox"
            | "searchbox"
            | "checkbox"
            | "switch"
            | "radio"
            | "tab"
            | "slider"
            | "spinbutton"
            | "heading"
            | "option"
    )
}

/// Whether a node holds anything but text, at any depth.
fn holds_more_than_text(node: &DesktopA11yNode) -> bool {
    node.children
        .iter()
        .any(|child| !matches!(child.role, "text" | "generic") || holds_more_than_text(child))
}

/// A button owns its label and icons. Walk through that content to the first independent
/// targets on each branch, which AppKit must be able to reach via accessibilityChildren.
pub(super) fn button_targets(node: &DesktopA11yNode, visit: &mut impl FnMut(&DesktopA11yNode)) {
    for child in &node.children {
        if child.focusable || child.focused || !child.actions.is_empty() || child.scrolls_x || child.scrolls_y
        {
            visit(child);
        } else {
            button_targets(child, visit);
        }
    }
}

/// Whether an element lists its node's children. A control is one element: the text in it is
/// its name, not something under it. A heading is too, unless it holds more than text: the
/// heading of an accordion section holds the button that opens the section.
pub(super) fn lists_children(node: &DesktopA11yNode) -> bool {
    if node.role == "heading" {
        holds_more_than_text(node)
    } else {
        !is_leaf_control_role(node.role)
    }
}

#[derive(Debug, PartialEq)]
pub(super) enum AxValueKind<'a> {
    None,
    Str(&'a str),
    Int(i64),
    Float(f64),
}

#[allow(clippy::too_many_arguments)]
pub(super) fn resolve_ax_value<'a>(
    role: &str,
    label: &'a str,
    value: &'a str,
    heading_level: u8,
    checked: Option<bool>,
    checked_mixed: bool,
    pressed: Option<TriState>,
    range_now: Option<f64>,
) -> AxValueKind<'a> {
    match role {
        "textbox" | "searchbox" => AxValueKind::Str(value),
        "text" | "option" => {
            if !value.is_empty() {
                AxValueKind::Str(value)
            } else {
                AxValueKind::Str(label)
            }
        }
        "heading" => {
            if heading_level > 0 {
                AxValueKind::Int(heading_level as i64)
            } else if !value.is_empty() {
                AxValueKind::Str(value)
            } else {
                AxValueKind::Str(label)
            }
        }
        "checkbox" | "switch" | "radio" | "menuitemcheckbox" | "menuitemradio" => {
            let v = if checked_mixed {
                2
            } else if checked.unwrap_or(false) {
                1
            } else {
                0
            };
            AxValueKind::Int(v)
        }
        "button" if pressed.is_some() => {
            let v = match pressed {
                Some(TriState::True) => 1,
                Some(TriState::Mixed) => 2,
                _ => 0,
            };
            AxValueKind::Int(v)
        }
        "slider" | "spinbutton" | "progressbar" | "meter" => {
            if let Some(now) = range_now.or_else(|| value.trim().parse::<f64>().ok()) {
                AxValueKind::Float(now)
            } else if !value.is_empty() {
                AxValueKind::Str(value)
            } else {
                AxValueKind::None
            }
        }
        _ => {
            if !value.is_empty() {
                AxValueKind::Str(value)
            } else {
                AxValueKind::None
            }
        }
    }
}

pub(super) fn press_action_for(role: &str, pressed: Option<TriState>) -> &'static str {
    match role {
        "checkbox" | "switch" | "radio" | "menuitemcheckbox" | "menuitemradio" => "toggle",
        "button" if pressed.is_some() => "toggle",
        _ => "invoke",
    }
}

pub(super) fn supports_show_menu(
    role: &str,
    has_popup: Option<&str>,
    expanded: Option<bool>,
) -> bool {
    role == "combobox" || has_popup.is_some() || expanded.is_some()
}

pub(super) fn format_range_value(v: f64) -> String {
    if v.fract() == 0.0 {
        format!("{}", v as i64)
    } else {
        format!("{v}")
    }
}

pub(super) fn step_range_value(
    range_now: Option<f64>,
    value: &str,
    range_min: Option<f64>,
    range_max: Option<f64>,
    delta: f64,
) -> String {
    let now = range_now
        .or_else(|| value.trim().parse::<f64>().ok())
        .unwrap_or(0.0);
    let min = range_min.unwrap_or(0.0);
    let max = range_max.unwrap_or(100.0);
    format_range_value((now + delta).clamp(min, max))
}

pub(super) fn find_focused_key(node: &DesktopA11yNode) -> Option<u64> {
    if node.focused {
        return Some(node.node_key);
    }
    for c in &node.children {
        if let Some(k) = find_focused_key(c) {
            return Some(k);
        }
    }
    None
}

pub(super) fn announcement_priority(politeness: &str) -> i64 {
    if politeness == "assertive" { 90 } else { 50 }
}

pub(super) fn point_in_frame(vx: f32, vy: f32, frame: Frame) -> bool {
    vx >= frame.x && vy >= frame.y && vx <= frame.x + frame.w && vy <= frame.y + frame.h
}

pub(crate) fn view_local_y(frame_y: f32, frame_h: f32, bounds_h: f64, flipped: bool) -> f64 {
    if flipped {
        frame_y as f64
    } else {
        bounds_h - (frame_y as f64) - (frame_h as f64)
    }
}

pub(super) fn view_point_y_top_left(local_y: f64, bounds_h: f64, flipped: bool) -> f32 {
    if flipped {
        local_y as f32
    } else {
        (bounds_h - local_y) as f32
    }
}

/// What a text field answers for AppKit's text attributes (`AXNumberOfCharacters`,
/// `AXSelectedTextRange`, `AXSelectedText`, `AXInsertionPointLineNumber`): its text and its
/// selection in UTF-16 units, as `NSString` counts them.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct AxTextField {
    pub text: String,
    /// `(start, end)`, in order and inside `text`.
    pub selection: (u32, u32),
}

impl AxTextField {
    /// The text attributes of a node that is a text field (it has a selection), else `None`.
    pub(super) fn of(node: &DesktopA11yNode) -> Option<Self> {
        let (start, end) = node.text_selection?;
        Some(Self {
            text: node.value.clone(),
            selection: crate::a11y::text_selection(&node.value, start, end),
        })
    }

    pub(super) fn length(&self) -> usize {
        self.text.encode_utf16().count()
    }

    /// `AXSelectedTextRange`: `(location, length)`.
    pub(super) fn selected_range(&self) -> (usize, usize) {
        let (start, end) = self.selection;
        (start as usize, (end - start) as usize)
    }

    /// `AXSelectedText`.
    pub(super) fn selected_text(&self) -> String {
        let (start, end) = self.selection;
        let units: Vec<u16> = self.text.encode_utf16().collect();
        String::from_utf16_lossy(&units[start as usize..end as usize])
    }

    /// `AXInsertionPointLineNumber`: the line the selection starts on, from 0.
    pub(super) fn insertion_line(&self) -> usize {
        let units: Vec<u16> = self.text.encode_utf16().collect();
        units[..self.selection.0 as usize]
            .iter()
            .filter(|&&unit| unit == u16::from(b'\n'))
            .count()
    }
}

/// The `"start,end"` of the host's `setSelection` for an `NSRange` a client sets.
pub(super) fn selection_action_value(location: usize, length: usize) -> String {
    format!("{location},{}", location.saturating_add(length))
}

#[cfg(test)]
pub(super) fn test_node(key: u64, role: &'static str) -> DesktopA11yNode {
    DesktopA11yNode {
        node_key: key,
        role,
        label: String::new(),
        value: String::new(),
        value_text: String::new(),
        hint: String::new(),
        test_id: String::new(),
        frame: Frame {
            x: 0.0,
            y: 0.0,
            w: 100.0,
            h: 32.0,
        },
        disabled: false,
        focused: false,
        focusable: false,
        selected: false,
        modal: false,
        busy: false,
        invalid: false,
        required: false,
        secure: false,
        has_popup: None,
        checked: None,
        checked_mixed: false,
        pressed: None,
        expanded: None,
        heading_level: 0,
        live_region: None,
        range_min: None,
        range_max: None,
        range_now: None,
        range_step: None,
        scrolls_x: false,
        scrolls_y: false,
        offscreen: false,
        text_selection: None,
        actions: Vec::new(),
        children: Vec::new(),
    }
}

#[cfg(test)]
#[path = "mapping_tests.rs"]
mod tests;
