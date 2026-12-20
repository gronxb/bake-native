//! Platform-independent W3C Core-AAM Windows UI Automation (UIA) constants, control-type /
//! landmark / heading / live-region / pattern mappings, and pure DPI / coordinate helpers.

use bake_core::a11y::TriState;
use bake_core::style::Frame;

use crate::a11y::DesktopA11yNode;

// ---- Standard UIA numeric constants (kept platform-independent for unit testing) ----

pub const UIA_BUTTON_CONTROL_TYPE: i32 = 50000;
pub const UIA_CHECKBOX_CONTROL_TYPE: i32 = 50002;
pub const UIA_COMBOBOX_CONTROL_TYPE: i32 = 50003;
pub const UIA_EDIT_CONTROL_TYPE: i32 = 50004;
pub const UIA_HYPERLINK_CONTROL_TYPE: i32 = 50005;
pub const UIA_IMAGE_CONTROL_TYPE: i32 = 50006;
pub const UIA_LISTITEM_CONTROL_TYPE: i32 = 50007;
pub const UIA_LIST_CONTROL_TYPE: i32 = 50008;
pub const UIA_MENU_CONTROL_TYPE: i32 = 50009;
pub const UIA_MENUBAR_CONTROL_TYPE: i32 = 50010;
pub const UIA_MENUITEM_CONTROL_TYPE: i32 = 50011;
pub const UIA_PROGRESSBAR_CONTROL_TYPE: i32 = 50012;
pub const UIA_RADIOBUTTON_CONTROL_TYPE: i32 = 50013;
pub const UIA_SLIDER_CONTROL_TYPE: i32 = 50015;
pub const UIA_SPINNER_CONTROL_TYPE: i32 = 50016;
pub const UIA_TAB_CONTROL_TYPE: i32 = 50018;
pub const UIA_TABITEM_CONTROL_TYPE: i32 = 50019;
pub const UIA_TEXT_CONTROL_TYPE: i32 = 50020;
pub const UIA_TOOLBAR_CONTROL_TYPE: i32 = 50021;
pub const UIA_TOOLTIP_CONTROL_TYPE: i32 = 50022;
pub const UIA_TREE_CONTROL_TYPE: i32 = 50023;
pub const UIA_TREEITEM_CONTROL_TYPE: i32 = 50024;
pub const UIA_GROUP_CONTROL_TYPE: i32 = 50026;
pub const UIA_DATAGRID_CONTROL_TYPE: i32 = 50028;
pub const UIA_DATAITEM_CONTROL_TYPE: i32 = 50029;
pub const UIA_DOCUMENT_CONTROL_TYPE: i32 = 50030;
pub const UIA_PANE_CONTROL_TYPE: i32 = 50033;
pub const UIA_HEADERITEM_CONTROL_TYPE: i32 = 50035;
pub const UIA_TABLE_CONTROL_TYPE: i32 = 50036;
pub const UIA_SEPARATOR_CONTROL_TYPE: i32 = 50038;

pub const UIA_CUSTOM_LANDMARK_TYPE: i32 = 80000;
pub const UIA_FORM_LANDMARK_TYPE: i32 = 80001;
pub const UIA_MAIN_LANDMARK_TYPE: i32 = 80002;
pub const UIA_NAVIGATION_LANDMARK_TYPE: i32 = 80003;
pub const UIA_SEARCH_LANDMARK_TYPE: i32 = 80004;

pub const UIA_HEADING_LEVEL_NONE: i32 = 80050;

pub const UIA_LIVE_OFF: i32 = 0;
pub const UIA_LIVE_POLITE: i32 = 1;
pub const UIA_LIVE_ASSERTIVE: i32 = 2;

pub const UIA_INVOKE_PATTERN: i32 = 10000;
pub const UIA_SELECTION_PATTERN: i32 = 10001;
pub const UIA_VALUE_PATTERN: i32 = 10002;
pub const UIA_RANGEVALUE_PATTERN: i32 = 10003;
pub const UIA_EXPANDCOLLAPSE_PATTERN: i32 = 10005;
pub const UIA_SELECTIONITEM_PATTERN: i32 = 10010;
pub const UIA_TOGGLE_PATTERN: i32 = 10015;

/// Map a WAI-ARIA role string to its W3C Core-AAM UIA `ControlTypeId`.
pub fn uia_control_type_id(role: &str) -> i32 {
    match role {
        "button" | "color" => UIA_BUTTON_CONTROL_TYPE,
        "checkbox" | "switch" | "menuitemcheckbox" => UIA_CHECKBOX_CONTROL_TYPE,
        "combobox" => UIA_COMBOBOX_CONTROL_TYPE,
        "textbox" | "searchbox" | "date" | "time" | "datetime" => UIA_EDIT_CONTROL_TYPE,
        "link" => UIA_HYPERLINK_CONTROL_TYPE,
        "img" => UIA_IMAGE_CONTROL_TYPE,
        "listitem" | "option" => UIA_LISTITEM_CONTROL_TYPE,
        "list" | "listbox" => UIA_LIST_CONTROL_TYPE,
        "menu" => UIA_MENU_CONTROL_TYPE,
        "menubar" => UIA_MENUBAR_CONTROL_TYPE,
        "menuitem" => UIA_MENUITEM_CONTROL_TYPE,
        "progressbar" => UIA_PROGRESSBAR_CONTROL_TYPE,
        "radio" | "menuitemradio" => UIA_RADIOBUTTON_CONTROL_TYPE,
        "slider" => UIA_SLIDER_CONTROL_TYPE,
        "spinbutton" => UIA_SPINNER_CONTROL_TYPE,
        "tablist" => UIA_TAB_CONTROL_TYPE,
        "tab" => UIA_TABITEM_CONTROL_TYPE,
        "text" | "heading" => UIA_TEXT_CONTROL_TYPE,
        "toolbar" => UIA_TOOLBAR_CONTROL_TYPE,
        "tooltip" => UIA_TOOLTIP_CONTROL_TYPE,
        "tree" => UIA_TREE_CONTROL_TYPE,
        "treeitem" => UIA_TREEITEM_CONTROL_TYPE,
        "grid" => UIA_DATAGRID_CONTROL_TYPE,
        "table" => UIA_TABLE_CONTROL_TYPE,
        "row" | "cell" => UIA_DATAITEM_CONTROL_TYPE,
        "columnheader" | "rowheader" => UIA_HEADERITEM_CONTROL_TYPE,
        "document" => UIA_DOCUMENT_CONTROL_TYPE,
        "dialog" | "alertdialog" => UIA_PANE_CONTROL_TYPE,
        "separator" => UIA_SEPARATOR_CONTROL_TYPE,
        _ => UIA_GROUP_CONTROL_TYPE,
    }
}

/// Map a WAI-ARIA landmark role to its UIA `LandmarkTypeId`.
pub fn uia_landmark_type_id(role: &str) -> Option<i32> {
    match role {
        "region" | "banner" | "complementary" | "contentinfo" => Some(UIA_CUSTOM_LANDMARK_TYPE),
        "form" => Some(UIA_FORM_LANDMARK_TYPE),
        "main" => Some(UIA_MAIN_LANDMARK_TYPE),
        "navigation" => Some(UIA_NAVIGATION_LANDMARK_TYPE),
        "search" => Some(UIA_SEARCH_LANDMARK_TYPE),
        _ => None,
    }
}

/// Map an ARIA heading level (`1..=6`) to its UIA `HeadingLevelId` (`80051..=80056`).
pub fn uia_heading_level_id(level: u8) -> Option<i32> {
    if (1..=6).contains(&level) {
        Some(UIA_HEADING_LEVEL_NONE + level as i32)
    } else {
        None
    }
}

/// Map an `aria-live` politeness string to its UIA `LiveSetting` enum value.
pub fn uia_live_setting(live: Option<&str>) -> i32 {
    match live {
        Some("polite") => UIA_LIVE_POLITE,
        Some("assertive") => UIA_LIVE_ASSERTIVE,
        _ => UIA_LIVE_OFF,
    }
}

/// Compute the UIA `ToggleState` (`0` = Off, `1` = On, `2` = Indeterminate) for a toggleable node.
pub fn uia_toggle_state(node: &DesktopA11yNode) -> i32 {
    if node.checked_mixed {
        return 2;
    }
    if let Some(c) = node.checked {
        return if c { 1 } else { 0 };
    }
    if let Some(p) = node.pressed {
        return match p {
            TriState::True => 1,
            TriState::False => 0,
            TriState::Mixed => 2,
        };
    }
    0
}

/// Compute the UIA `ExpandCollapseState` (`0` = Collapsed, `1` = Expanded, `3` = LeafNode).
pub fn uia_expand_collapse_state(node: &DesktopA11yNode) -> i32 {
    match node.expanded {
        Some(true) => 1,
        Some(false) => 0,
        None => 0,
    }
}

/// Return whether a `DesktopA11yNode` supports a given UIA control pattern ID.
pub fn uia_supports_pattern(node: &DesktopA11yNode, pattern_id: i32) -> bool {
    match pattern_id {
        UIA_TOGGLE_PATTERN => {
            matches!(node.role, "checkbox" | "switch" | "menuitemcheckbox")
                || (node.role == "button" && node.pressed.is_some())
        }
        UIA_EXPANDCOLLAPSE_PATTERN => node.role == "combobox" || node.expanded.is_some(),
        UIA_INVOKE_PATTERN => match node.role {
            "button" => node.pressed.is_none(),
            "link" | "menuitem" => true,
            _ => false,
        },
        UIA_SELECTION_PATTERN => {
            matches!(
                node.role,
                "combobox" | "tablist" | "listbox" | "radiogroup" | "grid"
            )
        }
        UIA_SELECTIONITEM_PATTERN => {
            matches!(
                node.role,
                "tab" | "radio" | "option" | "menuitemradio" | "gridcell"
            )
        }
        UIA_RANGEVALUE_PATTERN => {
            matches!(node.role, "slider" | "spinbutton")
                || (node.role == "progressbar"
                    && (node.range_min.is_some()
                        || node.range_max.is_some()
                        || node.range_now.is_some()))
        }
        UIA_VALUE_PATTERN => matches!(node.role, "textbox" | "searchbox" | "combobox"),
        _ => false,
    }
}

/// Return all UIA pattern IDs supported by `node` in deterministic order.
pub fn uia_supported_patterns(node: &DesktopA11yNode) -> Vec<i32> {
    const ALL: [i32; 7] = [
        UIA_INVOKE_PATTERN,
        UIA_TOGGLE_PATTERN,
        UIA_EXPANDCOLLAPSE_PATTERN,
        UIA_SELECTION_PATTERN,
        UIA_SELECTIONITEM_PATTERN,
        UIA_RANGEVALUE_PATTERN,
        UIA_VALUE_PATTERN,
    ];
    ALL.into_iter()
        .filter(|&p| uia_supports_pattern(node, p))
        .collect()
}

/// The UIA `Name` of a node: its accessible name, else the text it holds when no pattern reads
/// that text. A paragraph or a status line is not named by its content and has no `Value`
/// pattern, so a screen reader would otherwise find nothing to say for it.
pub fn uia_name(node: &DesktopA11yNode) -> &str {
    if node.label.is_empty() && uia_supported_patterns(node).is_empty() {
        &node.value
    } else {
        &node.label
    }
}

/// The UIA `SmallChange` of a range control: its step, and 1 when it states none.
pub fn uia_range_small_change(node: &DesktopA11yNode) -> f64 {
    node.range_step
        .filter(|step| step.is_finite() && *step > 0.0)
        .unwrap_or(1.0)
}

/// The UIA `LargeChange` of a range control: ten small changes, no more than the whole range
/// and no less than one small change.
pub fn uia_range_large_change(node: &DesktopA11yNode) -> f64 {
    let small = uia_range_small_change(node);
    let span = match (node.range_min, node.range_max) {
        (Some(min), Some(max)) if max > min => max - min,
        _ => f64::INFINITY,
    };
    (small * 10.0).min(span).max(small)
}

/// Whether a node is keyboard-focusable in UIA: what the core can focus (a `tabindex` of 0
/// or more included, as on a resizable panel's separator), and the controls by role.
pub fn uia_is_focusable(node: &DesktopA11yNode) -> bool {
    if node.disabled {
        return false;
    }
    node.focused
        || node.focusable
        || matches!(
            node.role,
            "button"
                | "link"
                | "textbox"
                | "searchbox"
                | "checkbox"
                | "switch"
                | "radio"
                | "slider"
                | "spinbutton"
                | "combobox"
                | "tab"
                | "menuitem"
                | "menuitemcheckbox"
                | "menuitemradio"
                | "option"
                | "listbox"
                | "treeitem"
        )
}

/// Whether a node should be materialized in the UIA control tree (eliding transparent
/// anonymous `generic` wrappers while preserving their meaningful children).
pub fn is_meaningful_uia_node(node: &DesktopA11yNode) -> bool {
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
}

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub(super) fn dpi_to_scale(dpi: u32, fallback_scale: f32) -> f64 {
    if dpi > 0 {
        dpi as f64 / 96.0
    } else {
        (fallback_scale.max(1.0)) as f64
    }
}

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub(super) fn frame_to_client_rect_px(
    frame: Frame,
    content_y_offset: f32,
    scale: f64,
) -> (i32, i32, f64, f64) {
    let left = (frame.x as f64 * scale).round() as i32;
    let top = ((frame.y + content_y_offset) as f64 * scale).round() as i32;
    let width = (frame.w.max(0.0) as f64 * scale).round();
    let height = (frame.h.max(0.0) as f64 * scale).round();
    (left, top, width, height)
}

/// The part of a client area `(left, top, right, bottom)` (device pixels) the page is shown
/// in: below the host's own title strip, `content_y_offset` logical pixels tall.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub(super) fn content_area_px(
    client: (i32, i32, i32, i32),
    content_y_offset: f32,
    scale: f64,
) -> (i32, i32, i32, i32) {
    let (left, top, right, bottom) = client;
    let strip = (content_y_offset.max(0.0) as f64 * scale).round() as i32;
    let top = (top + strip).min(bottom);
    (left, top, right.max(left), bottom)
}

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub(super) fn client_point_to_logical(
    px: i32,
    py: i32,
    content_y_offset: f32,
    scale: f64,
) -> (f32, f32) {
    let lx = (px as f64 / scale) as f32;
    let ly = (py as f64 / scale) as f32 - content_y_offset;
    (lx, ly)
}

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub(super) fn uia_runtime_id_parts(append_id: i32, node_key: u64) -> [i32; 3] {
    [
        append_id,
        ((node_key >> 32) & 0xFFFF_FFFF) as i32,
        (node_key & 0xFFFF_FFFF) as i32,
    ]
}

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub(super) fn format_uia_range_value(val: f64) -> String {
    if val.fract() == 0.0 {
        format!("{}", val as i64)
    } else {
        format!("{val}")
    }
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
mod tests {

    #[test]
    fn the_page_area_is_the_client_area_below_the_title_strip() {
        // 402x908 client at 1x with a 34 strip: the page is 402x874 from y 34.
        assert_eq!(
            content_area_px((0, 0, 402, 908), 34.0, 1.0),
            (0, 34, 402, 908)
        );
        // At 150%: the strip is 51 device pixels.
        assert_eq!(
            content_area_px((0, 0, 603, 1362), 34.0, 1.5),
            (0, 51, 603, 1362)
        );
        // No strip, and a client area shorter than the strip.
        assert_eq!(
            content_area_px((0, 0, 402, 874), 0.0, 1.0),
            (0, 0, 402, 874)
        );
        assert_eq!(
            content_area_px((0, 0, 402, 20), 34.0, 1.0),
            (0, 20, 402, 20)
        );
    }

    use super::*;

    #[test]
    fn a_node_the_core_can_focus_is_keyboard_focusable_whatever_its_role() {
        // A resizable panel's separator: tabindex=0, stepped by the arrow keys.
        let mut separator = test_node(1, "separator");
        assert!(!uia_is_focusable(&separator));
        separator.focusable = true;
        assert!(uia_is_focusable(&separator));
        separator.disabled = true;
        assert!(!uia_is_focusable(&separator));
        assert!(uia_is_focusable(&test_node(2, "button")));
    }

    #[test]
    fn uia_name_is_the_label_else_the_text_no_pattern_reads() {
        let mut status = test_node(1, "status");
        assert_eq!(uia_name(&status), "");
        status.value = "2 of 4 shipped".into();
        assert_eq!(uia_name(&status), "2 of 4 shipped");
        status.label = "Progress".into();
        assert_eq!(uia_name(&status), "Progress");

        let mut paragraph = test_node(2, "paragraph");
        paragraph.value = "Sprint 08".into();
        assert_eq!(uia_name(&paragraph), "Sprint 08");

        // A control's value is read through its pattern and never becomes its name.
        let mut field = test_node(3, "textbox");
        field.value = "a@b.c".into();
        assert_eq!(uia_name(&field), "");
        let mut slider = test_node(4, "slider");
        slider.value = "4".into();
        assert_eq!(uia_name(&slider), "");
        let mut checkbox = test_node(5, "checkbox");
        checkbox.value = "on".into();
        assert_eq!(uia_name(&checkbox), "");
        let mut disclosure = test_node(6, "group");
        disclosure.value = "Details".into();
        disclosure.expanded = Some(false);
        assert_eq!(uia_name(&disclosure), "");
    }

    #[test]
    fn status_with_child_text_node_exposes_text_as_uia_name() {
        let mut host = crate::host::BakeDesktopHost::new(390.0, 200.0, 1.0);
        unsafe {
            let status = host.doc.create_node(bake_core::tags::Tag::View);
            host.doc.set_attr(status, "role", Some("status"));
            host.doc.set_attr(status, "aria-live", Some("polite"));
            host.doc.set_attr(status, "data-testid", Some("live-status"));
            let txt = host.doc.create_node(bake_core::tags::Tag::Text);
            host.doc.set_text(txt, "Ready");
            host.doc.insert_node(status, txt, std::ptr::null_mut());
            host.doc.insert_node(host.doc.root, status, std::ptr::null_mut());
        }
        host.commit_current();

        let tree = host.a11y_tree().expect("live a11y tree");
        let status_node = tree.find_by_test_id("live-status").expect("status node");
        assert_eq!(uia_name(status_node), "Ready");
    }

    #[test]
    fn uia_control_types_and_landmarks_match_core_aam_and_e2e_contract() {
        assert_eq!(uia_control_type_id("heading"), UIA_TEXT_CONTROL_TYPE);
        assert_eq!(uia_heading_level_id(2), Some(80052));
        assert_eq!(uia_heading_level_id(0), None);

        assert_eq!(uia_control_type_id("region"), UIA_GROUP_CONTROL_TYPE);
        assert_eq!(uia_landmark_type_id("region"), Some(80000));
        assert_eq!(uia_landmark_type_id("main"), Some(80002));
        assert_eq!(uia_landmark_type_id("navigation"), Some(80003));
        assert_eq!(uia_landmark_type_id("search"), Some(80004));
        assert_eq!(uia_landmark_type_id("button"), None);

        assert_eq!(uia_control_type_id("textbox"), UIA_EDIT_CONTROL_TYPE);
        assert_eq!(uia_control_type_id("searchbox"), UIA_EDIT_CONTROL_TYPE);
        assert_eq!(uia_control_type_id("checkbox"), UIA_CHECKBOX_CONTROL_TYPE);
        assert_eq!(uia_control_type_id("switch"), UIA_CHECKBOX_CONTROL_TYPE);
        assert_eq!(uia_control_type_id("combobox"), UIA_COMBOBOX_CONTROL_TYPE);
        assert_eq!(uia_control_type_id("slider"), UIA_SLIDER_CONTROL_TYPE);
        assert_eq!(uia_control_type_id("tablist"), UIA_TAB_CONTROL_TYPE);
        assert_eq!(uia_control_type_id("tab"), UIA_TABITEM_CONTROL_TYPE);
        assert_eq!(uia_control_type_id("dialog"), UIA_PANE_CONTROL_TYPE);

        assert_eq!(uia_live_setting(Some("polite")), UIA_LIVE_POLITE);
        assert_eq!(uia_live_setting(Some("assertive")), UIA_LIVE_ASSERTIVE);
        assert_eq!(uia_live_setting(None), UIA_LIVE_OFF);
    }

    #[test]
    fn uia_patterns_match_windows_e2e_matrix() {
        let plain_btn = test_node(1, "button");
        assert_eq!(uia_supported_patterns(&plain_btn), vec![UIA_INVOKE_PATTERN]);

        let mut toggle_btn = test_node(2, "button");
        toggle_btn.pressed = Some(TriState::True);
        assert_eq!(
            uia_supported_patterns(&toggle_btn),
            vec![UIA_TOGGLE_PATTERN]
        );
        assert_eq!(uia_toggle_state(&toggle_btn), 1);

        let mut disclosure_btn = test_node(3, "button");
        disclosure_btn.expanded = Some(false);
        assert_eq!(
            uia_supported_patterns(&disclosure_btn),
            vec![UIA_INVOKE_PATTERN, UIA_EXPANDCOLLAPSE_PATTERN]
        );
        assert_eq!(uia_expand_collapse_state(&disclosure_btn), 0);

        let mut cb = test_node(4, "checkbox");
        cb.checked = Some(true);
        assert_eq!(uia_supported_patterns(&cb), vec![UIA_TOGGLE_PATTERN]);
        assert_eq!(uia_toggle_state(&cb), 1);

        let combo = test_node(5, "combobox");
        assert_eq!(
            uia_supported_patterns(&combo),
            vec![
                UIA_EXPANDCOLLAPSE_PATTERN,
                UIA_SELECTION_PATTERN,
                UIA_VALUE_PATTERN,
            ]
        );

        let mut slider = test_node(6, "slider");
        slider.range_min = Some(1.0);
        slider.range_max = Some(5.0);
        slider.range_now = Some(4.0);
        assert_eq!(
            uia_supported_patterns(&slider),
            vec![UIA_RANGEVALUE_PATTERN]
        );

        let tab = test_node(7, "tab");
        assert_eq!(
            uia_supported_patterns(&tab),
            vec![UIA_SELECTIONITEM_PATTERN]
        );
    }

    #[test]
    fn grid_and_gridcell_expose_selection_patterns_and_preserve_uia_name() {
        let grid = test_node(1, "grid");
        assert_eq!(uia_supported_patterns(&grid), vec![UIA_SELECTION_PATTERN]);

        let mut cell = test_node(2, "gridcell");
        cell.label = "November 1".into();
        cell.selected = true;
        assert_eq!(
            uia_supported_patterns(&cell),
            vec![UIA_SELECTIONITEM_PATTERN]
        );
        assert_eq!(uia_name(&cell), "November 1");

        let mut host = crate::host::BakeDesktopHost::new(390.0, 200.0, 1.0);
        unsafe {
            let g = host.doc.create_node(bake_core::tags::Tag::View);
            host.doc.set_attr(g, "role", Some("grid"));
            host.doc.set_attr(g, "aria-label", Some("Calendar"));
            host.doc.set_attr(g, "data-testid", Some("cal-grid"));
            let c = host.doc.create_node(bake_core::tags::Tag::View);
            host.doc.set_attr(c, "role", Some("gridcell"));
            host.doc.set_attr(c, "aria-selected", Some("true"));
            host.doc.set_attr(c, "data-testid", Some("day-1"));
            let btn = host.doc.create_node(bake_core::tags::Tag::View);
            host.doc.set_attr(btn, "role", Some("button"));
            host.doc.set_attr(btn, "aria-label", Some("November 1"));
            let txt = host.doc.create_node(bake_core::tags::Tag::Text);
            host.doc.set_text(txt, "1");
            host.doc.insert_node(btn, txt, std::ptr::null_mut());
            host.doc.insert_node(c, btn, std::ptr::null_mut());
            host.doc.insert_node(g, c, std::ptr::null_mut());
            host.doc.insert_node(host.doc.root, g, std::ptr::null_mut());
        }
        host.commit_current();

        let tree = host.a11y_tree().expect("live a11y tree");
        let grid_node = tree.find_by_test_id("cal-grid").expect("grid node");
        assert_eq!(
            uia_supported_patterns(grid_node),
            vec![UIA_SELECTION_PATTERN]
        );
        assert_eq!(uia_name(grid_node), "Calendar");

        let cell_node = tree.find_by_test_id("day-1").expect("gridcell node");
        assert!(cell_node.selected);
        assert_eq!(
            uia_supported_patterns(cell_node),
            vec![UIA_SELECTIONITEM_PATTERN]
        );
        assert_eq!(uia_name(cell_node), "November 1");
    }

    #[test]
    fn range_changes_follow_the_step_and_stay_within_the_range() {
        /// (SmallChange, LargeChange).
        fn changes(node: &DesktopA11yNode) -> (f64, f64) {
            (uia_range_small_change(node), uia_range_large_change(node))
        }
        let mut slider = test_node(1, "slider");
        // No step stated (a slider that is only a role): one, and ten.
        assert_eq!(changes(&slider), (1.0, 10.0));
        slider.range_min = Some(0.0);
        slider.range_max = Some(100.0);
        assert_eq!(changes(&slider), (1.0, 10.0));
        slider.range_step = Some(0.25);
        assert_eq!(changes(&slider), (0.25, 2.5));
        // Ten steps would pass the end of a short range.
        slider.range_min = Some(0.5);
        slider.range_max = Some(2.0);
        assert_eq!(changes(&slider), (0.25, 1.5));
        // A step wider than the range is still one step.
        slider.range_step = Some(25.0);
        assert_eq!(changes(&slider), (25.0, 25.0));
        // A step that is no positive number is no step.
        for bad in [0.0, -1.0, f64::NAN, f64::INFINITY] {
            slider.range_step = Some(bad);
            assert_eq!(uia_range_small_change(&slider), 1.0);
        }
    }

    #[test]
    fn dpi_geometry_runtime_id_and_range_formatting_helpers_work() {
        assert_eq!(dpi_to_scale(144, 1.0), 1.5);
        assert_eq!(dpi_to_scale(0, 2.0), 2.0);
        assert_eq!(dpi_to_scale(0, 0.5), 1.0);

        let frame = Frame {
            x: 10.0,
            y: 20.0,
            w: 100.0,
            h: 40.0,
        };
        assert_eq!(
            frame_to_client_rect_px(frame, 30.0, 1.5),
            (15, 75, 150.0, 60.0)
        );
        assert_eq!(client_point_to_logical(15, 75, 30.0, 1.5), (10.0, 20.0));
        assert_eq!(
            uia_runtime_id_parts(42, 0x0000_0002_0000_0007),
            [42, 2, 7]
        );
        assert_eq!(format_uia_range_value(7.0), "7");
        assert_eq!(format_uia_range_value(7.25), "7.25");
    }
}
