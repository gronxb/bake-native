//! Native Windows UI Automation (UIA) bridge for `bake-host-gpui`.
//!
//! GPUI `0.2.2` does not expose a UI Automation provider tree on its Win32 `HWND`, so Narrator,
//! NVDA, and UIA test clients otherwise see an empty window. This module installs a
//! `SetWindowSubclass` hook handling `WM_GETOBJECT` (`UiaRootObjectId`) and serves live COM
//! `IRawElementProviderFragmentRoot` / `IRawElementProviderFragment` nodes backed by `bake-core`'s
//! [`crate::a11y::DesktopA11yNode`] tree, implementing `Invoke`, `Toggle`, `ExpandCollapse`,
//! `Selection`, `SelectionItem`, `RangeValue`, `Value`, and `SetFocus` patterns routed back
//! through [`crate::host::DesktopHostHandle`], plus focus, property-change, live-region, and
//! structure-change events.

#![allow(unsafe_op_in_unsafe_fn)]

#[cfg(target_os = "windows")]
mod bridge;
mod mapping;
#[cfg(all(test, target_os = "windows"))]
mod provider_tests;
#[cfg(target_os = "windows")]
mod providers;
mod tree;

#[cfg(test)]
pub(crate) use mapping::frame_to_client_rect_px;

pub use mapping::{
    UIA_BUTTON_CONTROL_TYPE, UIA_CHECKBOX_CONTROL_TYPE, UIA_COMBOBOX_CONTROL_TYPE,
    UIA_CUSTOM_LANDMARK_TYPE, UIA_DATAGRID_CONTROL_TYPE, UIA_DATAITEM_CONTROL_TYPE,
    UIA_DOCUMENT_CONTROL_TYPE, UIA_EDIT_CONTROL_TYPE, UIA_EXPANDCOLLAPSE_PATTERN,
    UIA_FORM_LANDMARK_TYPE, UIA_GROUP_CONTROL_TYPE, UIA_HEADERITEM_CONTROL_TYPE,
    UIA_HEADING_LEVEL_NONE, UIA_HYPERLINK_CONTROL_TYPE, UIA_IMAGE_CONTROL_TYPE,
    UIA_INVOKE_PATTERN, UIA_LISTITEM_CONTROL_TYPE, UIA_LIST_CONTROL_TYPE, UIA_LIVE_ASSERTIVE,
    UIA_LIVE_OFF, UIA_LIVE_POLITE, UIA_MAIN_LANDMARK_TYPE, UIA_MENUBAR_CONTROL_TYPE,
    UIA_MENUITEM_CONTROL_TYPE, UIA_MENU_CONTROL_TYPE, UIA_NAVIGATION_LANDMARK_TYPE,
    UIA_PANE_CONTROL_TYPE, UIA_PROGRESSBAR_CONTROL_TYPE, UIA_RADIOBUTTON_CONTROL_TYPE,
    UIA_RANGEVALUE_PATTERN, UIA_SEARCH_LANDMARK_TYPE, UIA_SELECTIONITEM_PATTERN,
    UIA_SELECTION_PATTERN, UIA_SEPARATOR_CONTROL_TYPE, UIA_SLIDER_CONTROL_TYPE,
    UIA_SPINNER_CONTROL_TYPE, UIA_TABITEM_CONTROL_TYPE, UIA_TABLE_CONTROL_TYPE,
    UIA_TAB_CONTROL_TYPE, UIA_TEXT_CONTROL_TYPE, UIA_TOGGLE_PATTERN, UIA_TOOLBAR_CONTROL_TYPE,
    UIA_TOOLTIP_CONTROL_TYPE, UIA_TREEITEM_CONTROL_TYPE, UIA_TREE_CONTROL_TYPE, UIA_VALUE_PATTERN,
    is_meaningful_uia_node, uia_control_type_id, uia_expand_collapse_state, uia_heading_level_id,
    uia_is_focusable, uia_landmark_type_id, uia_live_setting, uia_range_large_change,
    uia_range_small_change, uia_supported_patterns, uia_supports_pattern, uia_toggle_state,
};

#[cfg(target_os = "windows")]
pub use bridge::WinA11yBridge;

#[cfg(not(target_os = "windows"))]
pub struct WinA11yBridge;

#[cfg(not(target_os = "windows"))]
impl WinA11yBridge {
    pub fn attach(
        _window: &gpui::Window,
        _host_handle: crate::host::DesktopHostHandle,
        _content_y_offset: f32,
        _open_select_key: std::sync::Arc<std::sync::atomic::AtomicU64>,
    ) -> Option<Self> {
        None
    }

    pub fn sync(
        &mut self,
        _tree: Option<crate::a11y::DesktopA11yNode>,
        _announcements: &[crate::a11y::A11yAnnouncement],
    ) {
    }
}
