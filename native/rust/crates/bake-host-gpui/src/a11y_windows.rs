//! Native Windows UI Automation (UIA) bridge for `bake-host-gpui`.
//!
//! GPUI `0.2.2` does not expose a UI Automation provider tree on its Win32 `HWND`, so Narrator,
//! NVDA, and UIA test clients otherwise see an empty window. This module installs a
//! `SetWindowSubclass` hook handling `WM_GETOBJECT` (`UiaRootObjectId`) and serves live COM
//! `IRawElementProviderFragmentRoot` / `IRawElementProviderFragment` nodes backed by `bake-core`'s
//! [`DesktopA11yNode`] tree, implementing `Invoke`, `Toggle`, `ExpandCollapse`, `Selection`,
//! `SelectionItem`, `RangeValue`, `Value`, and `SetFocus` patterns routed back through
//! [`DesktopHostHandle`], plus focus, property-change, live-region, and structure-change events.

#![allow(unsafe_op_in_unsafe_fn)]

use std::collections::HashMap;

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
            matches!(node.role, "combobox" | "tablist" | "listbox" | "radiogroup")
        }
        UIA_SELECTIONITEM_PATTERN => {
            matches!(node.role, "tab" | "radio" | "option" | "menuitemradio")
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

/// Whether a node is keyboard-focusable in UIA.
pub fn uia_is_focusable(node: &DesktopA11yNode) -> bool {
    if node.disabled {
        return false;
    }
    node.focused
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

#[derive(Debug, Clone)]
pub(crate) struct FlatUiaNode {
    pub node: DesktopA11yNode,
    pub parent_key: Option<u64>,
    pub child_keys: Vec<u64>,
}

#[derive(Debug, Clone, Default)]
pub(crate) struct FlattenedUiaTree {
    pub roots: Vec<u64>,
    pub nodes: HashMap<u64, FlatUiaNode>,
    pub focused_key: Option<u64>,
}

impl FlattenedUiaTree {
    pub fn from_root(root: &DesktopA11yNode) -> Self {
        let mut out = Self::default();
        fn collect(
            node: &DesktopA11yNode,
            parent_key: Option<u64>,
            out: &mut FlattenedUiaTree,
        ) -> Vec<u64> {
            if !is_meaningful_uia_node(node) {
                let mut promoted = Vec::new();
                for c in &node.children {
                    promoted.extend(collect(c, parent_key, out));
                }
                return promoted;
            }
            if node.focused {
                out.focused_key = Some(node.node_key);
            }
            let mut child_keys = Vec::new();
            for c in &node.children {
                child_keys.extend(collect(c, Some(node.node_key), out));
            }
            let mut stripped = node.clone();
            stripped.children.clear();
            out.nodes.insert(
                node.node_key,
                FlatUiaNode {
                    node: stripped,
                    parent_key,
                    child_keys,
                },
            );
            vec![node.node_key]
        }
        out.roots = collect(root, None, &mut out);
        out
    }

    pub fn sibling_next(&self, key: u64) -> Option<u64> {
        let parent_key = self.nodes.get(&key)?.parent_key;
        let siblings = match parent_key {
            Some(pk) => &self.nodes.get(&pk)?.child_keys,
            None => &self.roots,
        };
        let pos = siblings.iter().position(|&k| k == key)?;
        siblings.get(pos + 1).copied()
    }

    pub fn sibling_prev(&self, key: u64) -> Option<u64> {
        let parent_key = self.nodes.get(&key)?.parent_key;
        let siblings = match parent_key {
            Some(pk) => &self.nodes.get(&pk)?.child_keys,
            None => &self.roots,
        };
        let pos = siblings.iter().position(|&k| k == key)?;
        if pos == 0 {
            None
        } else {
            siblings.get(pos - 1).copied()
        }
    }

    /// Deepest node whose bounding box contains `(x, y)` in logical CSS pixels.
    pub fn hit_test(&self, x: f32, y: f32) -> Option<u64> {
        fn hit_frame(f: Frame, x: f32, y: f32) -> bool {
            f.w > 0.0 && f.h > 0.0 && x >= f.x && y >= f.y && x <= f.x + f.w && y <= f.y + f.h
        }
        fn walk(tree: &FlattenedUiaTree, key: u64, x: f32, y: f32) -> Option<u64> {
            let entry = tree.nodes.get(&key)?;
            // Search children in reverse paint order so top-most overlays win.
            for &ck in entry.child_keys.iter().rev() {
                if let Some(hit) = walk(tree, ck, x, y) {
                    return Some(hit);
                }
            }
            if hit_frame(entry.node.frame, x, y) {
                Some(key)
            } else {
                None
            }
        }
        for &rk in self.roots.iter().rev() {
            if let Some(hit) = walk(self, rk, x, y) {
                return Some(hit);
            }
        }
        None
    }
}

#[cfg(target_os = "windows")]
#[allow(non_upper_case_globals)]
mod win {
    use std::ffi::c_void;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{Arc, Mutex};

    use bake_core::style::Frame;
    use gpui::Window;
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
    use windows::Win32::Graphics::Gdi::{ClientToScreen, ScreenToClient};
    use windows::Win32::System::Com::SAFEARRAY;
    use windows::Win32::System::Ole::{SafeArrayCreateVector, SafeArrayPutElement};
    use windows::Win32::System::Variant::{VARIANT, VT_I4};
    use windows::Win32::UI::Accessibility::{
        ExpandCollapseState, IExpandCollapseProvider, IExpandCollapseProvider_Impl, IInvokeProvider,
        IInvokeProvider_Impl, IRangeValueProvider, IRangeValueProvider_Impl,
        IRawElementProviderFragment, IRawElementProviderFragment_Impl,
        IRawElementProviderFragmentRoot, IRawElementProviderFragmentRoot_Impl,
        IRawElementProviderSimple, IRawElementProviderSimple_Impl, ISelectionItemProvider,
        ISelectionItemProvider_Impl, ISelectionProvider, ISelectionProvider_Impl, IToggleProvider,
        IToggleProvider_Impl, IValueProvider, IValueProvider_Impl, NavigateDirection,
        NavigateDirection_FirstChild, NavigateDirection_LastChild, NavigateDirection_NextSibling,
        NavigateDirection_Parent, NavigateDirection_PreviousSibling, ProviderOptions,
        ProviderOptions_ServerSideProvider, ProviderOptions_UseComThreading, StructureChangeType_ChildrenInvalidated,
        ToggleState, UIA_AriaRolePropertyId, UIA_AutomationFocusChangedEventId,
        UIA_AutomationIdPropertyId, UIA_ControlTypePropertyId,
        UIA_ExpandCollapseExpandCollapseStatePropertyId, UIA_HasKeyboardFocusPropertyId,
        UIA_HeadingLevelPropertyId, UIA_HelpTextPropertyId, UIA_IsContentElementPropertyId,
        UIA_IsControlElementPropertyId, UIA_IsDataValidForFormPropertyId, UIA_IsDialogPropertyId,
        UIA_IsEnabledPropertyId, UIA_IsKeyboardFocusablePropertyId, UIA_IsOffscreenPropertyId,
        UIA_IsRequiredForFormPropertyId, UIA_LandmarkTypePropertyId, UIA_LiveRegionChangedEventId,
        UIA_LiveSettingPropertyId, UIA_NamePropertyId, UIA_PATTERN_ID, UIA_PROPERTY_ID,
        UIA_RangeValueValuePropertyId, UIA_SelectionItemIsSelectedPropertyId,
        UIA_ToggleToggleStatePropertyId, UIA_ValueValuePropertyId, UiaAppendRuntimeId,
        UiaClientsAreListening, UiaDisconnectProvider, UiaHostProviderFromHwnd,
        UiaRaiseAutomationEvent, UiaRaiseAutomationPropertyChangedEvent,
        UiaRaiseStructureChangedEvent, UiaRect, UiaReturnRawElementProvider, UiaRootObjectId,
    };
    use windows::Win32::UI::Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass};
    use windows::Win32::UI::WindowsAndMessaging::{GetClientRect, WM_GETOBJECT, WM_NCDESTROY};
    use windows_core::{BOOL, BSTR, IUnknown, IUnknownImpl, Interface, Result as WinResult, implement};

    #[link(name = "user32")]
    unsafe extern "system" {
        fn GetDpiForWindow(hwnd: *mut c_void) -> u32;
    }

    use super::{
        FlattenedUiaTree, UIA_DOCUMENT_CONTROL_TYPE, uia_control_type_id,
        uia_expand_collapse_state, uia_heading_level_id, uia_is_focusable, uia_landmark_type_id,
        uia_live_setting, uia_supports_pattern, uia_toggle_state,
    };
    use crate::a11y::{A11yAnnouncement, DesktopA11yNode};
    use crate::host::DesktopHostHandle;

    const UIA_SUBCLASS_ID: usize = 0x4241_4B41; // "BAKA"

    struct WinA11yShared {
        hwnd: usize,
        content_y_offset: f32,
        scale_factor: f32,
        host_handle: DesktopHostHandle,
        tree: FlattenedUiaTree,
    }

    impl WinA11yShared {
        fn hwnd(&self) -> HWND {
            HWND(self.hwnd as *mut c_void)
        }

        fn effective_scale(&self) -> f64 {
            let dpi = unsafe { GetDpiForWindow(self.hwnd as *mut c_void) };
            if dpi > 0 {
                dpi as f64 / 96.0
            } else {
                (self.scale_factor.max(1.0)) as f64
            }
        }

        fn frame_to_screen_rect(&self, frame: Frame) -> UiaRect {
            let hwnd = self.hwnd();
            let scale = self.effective_scale();
            let left = (frame.x as f64 * scale).round() as i32;
            let top = ((frame.y + self.content_y_offset) as f64 * scale).round() as i32;
            let width = (frame.w.max(0.0) as f64 * scale).round();
            let height = (frame.h.max(0.0) as f64 * scale).round();
            let mut pt = POINT { x: left, y: top };
            let _ = unsafe { ClientToScreen(hwnd, &mut pt) };
            UiaRect {
                left: pt.x as f64,
                top: pt.y as f64,
                width,
                height,
            }
        }

        fn client_screen_rect(&self) -> UiaRect {
            let hwnd = self.hwnd();
            let mut cr = RECT::default();
            let _ = unsafe { GetClientRect(hwnd, &mut cr) };
            let mut tl = POINT { x: cr.left, y: cr.top };
            let mut br = POINT { x: cr.right, y: cr.bottom };
            let _ = unsafe { ClientToScreen(hwnd, &mut tl) };
            let _ = unsafe { ClientToScreen(hwnd, &mut br) };
            UiaRect {
                left: tl.x as f64,
                top: tl.y as f64,
                width: (br.x - tl.x).max(0) as f64,
                height: (br.y - tl.y).max(0) as f64,
            }
        }

        fn screen_point_to_logical(&self, x: f64, y: f64) -> (f32, f32) {
            let hwnd = self.hwnd();
            let mut pt = POINT {
                x: x.round() as i32,
                y: y.round() as i32,
            };
            let _ = unsafe { ScreenToClient(hwnd, &mut pt) };
            let scale = self.effective_scale();
            let lx = (pt.x as f64 / scale) as f32;
            let ly = (pt.y as f64 / scale) as f32 - self.content_y_offset;
            (lx, ly)
        }
    }

    fn make_runtime_id(node_key: u64) -> WinResult<*mut SAFEARRAY> {
        let ids: [i32; 3] = [
            UiaAppendRuntimeId as i32,
            ((node_key >> 32) & 0xFFFF_FFFF) as i32,
            (node_key & 0xFFFF_FFFF) as i32,
        ];
        unsafe {
            let psa = SafeArrayCreateVector(VT_I4, 0, ids.len() as u32);
            if psa.is_null() {
                return Err(windows_core::Error::from_hresult(
                    windows::Win32::Foundation::E_OUTOFMEMORY,
                ));
            }
            for (idx, &val) in ids.iter().enumerate() {
                let i = idx as i32;
                SafeArrayPutElement(psa, &i, &val as *const i32 as *const c_void)?;
            }
            Ok(psa)
        }
    }

    #[implement(
        IRawElementProviderSimple,
        IRawElementProviderFragment,
        IRawElementProviderFragmentRoot
    )]
    struct BakeUiaRootProvider {
        shared: Arc<Mutex<WinA11yShared>>,
    }

    impl BakeUiaRootProvider {
        fn new(shared: Arc<Mutex<WinA11yShared>>) -> Self {
            Self { shared }
        }

        fn node_provider(&self, key: u64) -> IRawElementProviderFragment {
            BakeUiaNodeProvider {
                shared: self.shared.clone(),
                node_key: key,
            }
            .into()
        }
    }

    impl IRawElementProviderSimple_Impl for BakeUiaRootProvider_Impl {
        fn ProviderOptions(&self) -> WinResult<ProviderOptions> {
            Ok(ProviderOptions_ServerSideProvider | ProviderOptions_UseComThreading)
        }

        fn GetPatternProvider(&self, _patternid: UIA_PATTERN_ID) -> WinResult<IUnknown> {
            Err(windows_core::Error::empty())
        }

        fn GetPropertyValue(&self, propertyid: UIA_PROPERTY_ID) -> WinResult<VARIANT> {
            match propertyid {
                UIA_ControlTypePropertyId => Ok(VARIANT::from(UIA_DOCUMENT_CONTROL_TYPE)),
                UIA_IsControlElementPropertyId | UIA_IsContentElementPropertyId => {
                    Ok(VARIANT::from(true))
                }
                UIA_IsEnabledPropertyId => Ok(VARIANT::from(true)),
                UIA_IsKeyboardFocusablePropertyId => Ok(VARIANT::from(true)),
                _ => Ok(VARIANT::default()),
            }
        }

        fn HostRawElementProvider(&self) -> WinResult<IRawElementProviderSimple> {
            let hwnd = self.shared.lock().map(|s| s.hwnd()).unwrap_or_default();
            unsafe { UiaHostProviderFromHwnd(hwnd) }
        }
    }

    impl IRawElementProviderFragment_Impl for BakeUiaRootProvider_Impl {
        fn Navigate(&self, direction: NavigateDirection) -> WinResult<IRawElementProviderFragment> {
            let Ok(st) = self.shared.lock() else {
                return Err(windows_core::Error::empty());
            };
            let target = match direction {
                NavigateDirection_FirstChild => st.tree.roots.first().copied(),
                NavigateDirection_LastChild => st.tree.roots.last().copied(),
                _ => None,
            };
            match target {
                Some(k) => Ok(self.node_provider(k)),
                None => Err(windows_core::Error::empty()),
            }
        }

        fn GetRuntimeId(&self) -> WinResult<*mut SAFEARRAY> {
            // FragmentRoot returns NULL runtime ID so UIA uses the HWND's native runtime ID.
            Ok(std::ptr::null_mut())
        }

        fn BoundingRectangle(&self) -> WinResult<UiaRect> {
            let Ok(st) = self.shared.lock() else {
                return Ok(UiaRect::default());
            };
            Ok(st.client_screen_rect())
        }

        fn GetEmbeddedFragmentRoots(&self) -> WinResult<*mut SAFEARRAY> {
            Ok(std::ptr::null_mut())
        }

        fn SetFocus(&self) -> WinResult<()> {
            Ok(())
        }

        fn FragmentRoot(&self) -> WinResult<IRawElementProviderFragmentRoot> {
            Ok(self.to_interface())
        }
    }

    impl IRawElementProviderFragmentRoot_Impl for BakeUiaRootProvider_Impl {
        fn ElementProviderFromPoint(&self, x: f64, y: f64) -> WinResult<IRawElementProviderFragment> {
            let hit = {
                let Ok(st) = self.shared.lock() else {
                    return Ok(self.to_interface());
                };
                let (lx, ly) = st.screen_point_to_logical(x, y);
                st.tree.hit_test(lx, ly)
            };
            match hit {
                Some(k) => Ok(self.node_provider(k)),
                None => Ok(self.to_interface()),
            }
        }

        fn GetFocus(&self) -> WinResult<IRawElementProviderFragment> {
            let focused = self.shared.lock().ok().and_then(|s| s.tree.focused_key);
            match focused {
                Some(k) => Ok(self.node_provider(k)),
                None => Err(windows_core::Error::empty()),
            }
        }
    }

    #[implement(
        IRawElementProviderSimple,
        IRawElementProviderFragment,
        IInvokeProvider,
        IToggleProvider,
        IExpandCollapseProvider,
        ISelectionProvider,
        ISelectionItemProvider,
        IRangeValueProvider,
        IValueProvider
    )]
    struct BakeUiaNodeProvider {
        shared: Arc<Mutex<WinA11yShared>>,
        node_key: u64,
    }

    impl BakeUiaNodeProvider {
        fn snapshot(&self) -> Option<DesktopA11yNode> {
            let st = self.shared.lock().ok()?;
            st.tree.nodes.get(&self.node_key).map(|f| f.node.clone())
        }

        fn node_provider(&self, key: u64) -> IRawElementProviderFragment {
            BakeUiaNodeProvider {
                shared: self.shared.clone(),
                node_key: key,
            }
            .into()
        }

        fn root_provider(&self) -> IRawElementProviderFragmentRoot {
            BakeUiaRootProvider::new(self.shared.clone()).into()
        }

        fn dispatch_action(&self, action: &str, value: Option<String>) {
            if let Ok(st) = self.shared.lock() {
                st.host_handle.perform_a11y_action(self.node_key, action, value);
            }
        }
    }

    impl IRawElementProviderSimple_Impl for BakeUiaNodeProvider_Impl {
        fn ProviderOptions(&self) -> WinResult<ProviderOptions> {
            Ok(ProviderOptions_ServerSideProvider | ProviderOptions_UseComThreading)
        }

        fn GetPatternProvider(&self, patternid: UIA_PATTERN_ID) -> WinResult<IUnknown> {
            let Some(node) = self.snapshot() else {
                return Err(windows_core::Error::empty());
            };
            if !uia_supports_pattern(&node, patternid.0) {
                return Err(windows_core::Error::empty());
            }
            let simple: IRawElementProviderSimple = self.to_interface();
            simple.cast()
        }

        fn GetPropertyValue(&self, propertyid: UIA_PROPERTY_ID) -> WinResult<VARIANT> {
            let Some(node) = self.snapshot() else {
                return Ok(VARIANT::default());
            };
            match propertyid {
                UIA_ControlTypePropertyId => Ok(VARIANT::from(uia_control_type_id(node.role))),
                UIA_NamePropertyId => {
                    if node.label.is_empty() {
                        Ok(VARIANT::default())
                    } else {
                        Ok(VARIANT::from(BSTR::from(node.label.as_str())))
                    }
                }
                UIA_AutomationIdPropertyId => {
                    if node.test_id.is_empty() {
                        Ok(VARIANT::default())
                    } else {
                        Ok(VARIANT::from(BSTR::from(node.test_id.as_str())))
                    }
                }
                UIA_AriaRolePropertyId => Ok(VARIANT::from(BSTR::from(node.role))),
                UIA_HelpTextPropertyId => {
                    if node.hint.is_empty() {
                        Ok(VARIANT::default())
                    } else {
                        Ok(VARIANT::from(BSTR::from(node.hint.as_str())))
                    }
                }
                UIA_IsEnabledPropertyId => Ok(VARIANT::from(!node.disabled)),
                UIA_HasKeyboardFocusPropertyId => Ok(VARIANT::from(node.focused)),
                UIA_IsKeyboardFocusablePropertyId => Ok(VARIANT::from(uia_is_focusable(&node))),
                UIA_IsControlElementPropertyId | UIA_IsContentElementPropertyId => {
                    Ok(VARIANT::from(true))
                }
                UIA_IsOffscreenPropertyId => {
                    Ok(VARIANT::from(node.frame.w <= 0.0 || node.frame.h <= 0.0))
                }
                UIA_IsDialogPropertyId => Ok(VARIANT::from(
                    node.modal || matches!(node.role, "dialog" | "alertdialog"),
                )),
                UIA_IsRequiredForFormPropertyId => Ok(VARIANT::from(node.required)),
                UIA_IsDataValidForFormPropertyId => Ok(VARIANT::from(!node.invalid)),
                UIA_LandmarkTypePropertyId => match uia_landmark_type_id(node.role) {
                    Some(lm) => Ok(VARIANT::from(lm)),
                    None => Ok(VARIANT::default()),
                },
                UIA_HeadingLevelPropertyId => match uia_heading_level_id(node.heading_level) {
                    Some(lvl) => Ok(VARIANT::from(lvl)),
                    None => Ok(VARIANT::default()),
                },
                UIA_LiveSettingPropertyId => {
                    Ok(VARIANT::from(uia_live_setting(node.live_region)))
                }
                _ => Ok(VARIANT::default()),
            }
        }

        fn HostRawElementProvider(&self) -> WinResult<IRawElementProviderSimple> {
            Err(windows_core::Error::empty())
        }
    }

    impl IRawElementProviderFragment_Impl for BakeUiaNodeProvider_Impl {
        fn Navigate(&self, direction: NavigateDirection) -> WinResult<IRawElementProviderFragment> {
            let Ok(st) = self.shared.lock() else {
                return Err(windows_core::Error::empty());
            };
            let Some(entry) = st.tree.nodes.get(&self.node_key) else {
                return Err(windows_core::Error::empty());
            };
            match direction {
                NavigateDirection_Parent => match entry.parent_key {
                    Some(pk) => Ok(self.node_provider(pk)),
                    None => self.root_provider().cast(),
                },
                NavigateDirection_FirstChild => match entry.child_keys.first().copied() {
                    Some(ck) => Ok(self.node_provider(ck)),
                    None => Err(windows_core::Error::empty()),
                },
                NavigateDirection_LastChild => match entry.child_keys.last().copied() {
                    Some(ck) => Ok(self.node_provider(ck)),
                    None => Err(windows_core::Error::empty()),
                },
                NavigateDirection_NextSibling => match st.tree.sibling_next(self.node_key) {
                    Some(nk) => Ok(self.node_provider(nk)),
                    None => Err(windows_core::Error::empty()),
                },
                NavigateDirection_PreviousSibling => match st.tree.sibling_prev(self.node_key) {
                    Some(pk) => Ok(self.node_provider(pk)),
                    None => Err(windows_core::Error::empty()),
                },
                _ => Err(windows_core::Error::empty()),
            }
        }

        fn GetRuntimeId(&self) -> WinResult<*mut SAFEARRAY> {
            make_runtime_id(self.node_key)
        }

        fn BoundingRectangle(&self) -> WinResult<UiaRect> {
            let Ok(st) = self.shared.lock() else {
                return Ok(UiaRect::default());
            };
            let Some(entry) = st.tree.nodes.get(&self.node_key) else {
                return Ok(UiaRect::default());
            };
            Ok(st.frame_to_screen_rect(entry.node.frame))
        }

        fn GetEmbeddedFragmentRoots(&self) -> WinResult<*mut SAFEARRAY> {
            Ok(std::ptr::null_mut())
        }

        fn SetFocus(&self) -> WinResult<()> {
            self.dispatch_action("focus", None);
            Ok(())
        }

        fn FragmentRoot(&self) -> WinResult<IRawElementProviderFragmentRoot> {
            Ok(self.root_provider())
        }
    }

    impl IInvokeProvider_Impl for BakeUiaNodeProvider_Impl {
        fn Invoke(&self) -> WinResult<()> {
            self.dispatch_action("invoke", None);
            Ok(())
        }
    }

    impl IToggleProvider_Impl for BakeUiaNodeProvider_Impl {
        fn Toggle(&self) -> WinResult<()> {
            self.dispatch_action("toggle", None);
            Ok(())
        }

        fn ToggleState(&self) -> WinResult<ToggleState> {
            let state = self.snapshot().map(|n| uia_toggle_state(&n)).unwrap_or(0);
            Ok(ToggleState(state))
        }
    }

    impl IExpandCollapseProvider_Impl for BakeUiaNodeProvider_Impl {
        fn Expand(&self) -> WinResult<()> {
            if self.snapshot().and_then(|n| n.expanded) != Some(true) {
                self.dispatch_action("invoke", None);
            }
            Ok(())
        }

        fn Collapse(&self) -> WinResult<()> {
            if self.snapshot().and_then(|n| n.expanded) == Some(true) {
                self.dispatch_action("invoke", None);
            }
            Ok(())
        }

        fn ExpandCollapseState(&self) -> WinResult<ExpandCollapseState> {
            let state = self
                .snapshot()
                .map(|n| uia_expand_collapse_state(&n))
                .unwrap_or(0);
            Ok(ExpandCollapseState(state))
        }
    }

    impl ISelectionProvider_Impl for BakeUiaNodeProvider_Impl {
        fn GetSelection(&self) -> WinResult<*mut SAFEARRAY> {
            Ok(std::ptr::null_mut())
        }

        fn CanSelectMultiple(&self) -> WinResult<BOOL> {
            Ok(BOOL(0))
        }

        fn IsSelectionRequired(&self) -> WinResult<BOOL> {
            Ok(BOOL(1))
        }
    }

    impl ISelectionItemProvider_Impl for BakeUiaNodeProvider_Impl {
        fn Select(&self) -> WinResult<()> {
            if self.snapshot().is_some_and(|n| n.role == "radio") {
                self.dispatch_action("toggle", None);
            } else {
                self.dispatch_action("invoke", None);
            }
            Ok(())
        }

        fn AddToSelection(&self) -> WinResult<()> {
            self.Select()
        }

        fn RemoveFromSelection(&self) -> WinResult<()> {
            Ok(())
        }

        fn IsSelected(&self) -> WinResult<BOOL> {
            let sel = self
                .snapshot()
                .is_some_and(|n| n.selected || n.checked == Some(true));
            Ok(BOOL(if sel { 1 } else { 0 }))
        }

        fn SelectionContainer(&self) -> WinResult<IRawElementProviderSimple> {
            let parent_key = self
                .shared
                .lock()
                .ok()
                .and_then(|st| st.tree.nodes.get(&self.node_key)?.parent_key);
            match parent_key {
                Some(pk) => self.node_provider(pk).cast(),
                None => self.root_provider().cast(),
            }
        }
    }

    impl IRangeValueProvider_Impl for BakeUiaNodeProvider_Impl {
        fn SetValue(&self, val: f64) -> WinResult<()> {
            let s = if val.fract() == 0.0 {
                format!("{}", val as i64)
            } else {
                format!("{val}")
            };
            self.dispatch_action("setValue", Some(s));
            Ok(())
        }

        fn Value(&self) -> WinResult<f64> {
            Ok(self
                .snapshot()
                .and_then(|n| n.range_now.or_else(|| n.value.trim().parse::<f64>().ok()))
                .unwrap_or(0.0))
        }

        fn IsReadOnly(&self) -> WinResult<BOOL> {
            let ro = self
                .snapshot()
                .is_some_and(|n| n.disabled || n.role == "progressbar");
            Ok(BOOL(if ro { 1 } else { 0 }))
        }

        fn Maximum(&self) -> WinResult<f64> {
            Ok(self.snapshot().and_then(|n| n.range_max).unwrap_or(100.0))
        }

        fn Minimum(&self) -> WinResult<f64> {
            Ok(self.snapshot().and_then(|n| n.range_min).unwrap_or(0.0))
        }

        fn LargeChange(&self) -> WinResult<f64> {
            Ok(10.0)
        }

        fn SmallChange(&self) -> WinResult<f64> {
            Ok(1.0)
        }
    }

    impl IValueProvider_Impl for BakeUiaNodeProvider_Impl {
        fn SetValue(&self, val: &windows_core::PCWSTR) -> WinResult<()> {
            let text = unsafe { val.to_string().unwrap_or_default() };
            self.dispatch_action("setValue", Some(text));
            Ok(())
        }

        fn Value(&self) -> WinResult<BSTR> {
            let val = self.snapshot().map(|n| n.value).unwrap_or_default();
            Ok(BSTR::from(val.as_str()))
        }

        fn IsReadOnly(&self) -> WinResult<BOOL> {
            let ro = self.snapshot().is_some_and(|n| n.disabled);
            Ok(BOOL(if ro { 1 } else { 0 }))
        }
    }

    struct SubclassData {
        root_provider: IRawElementProviderSimple,
        owner_ptr: Arc<AtomicUsize>,
    }

    unsafe extern "system" fn uia_subclass_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
        subclass_id: usize,
        ref_data: usize,
    ) -> LRESULT {
        let data_ptr = ref_data as *mut SubclassData;
        if !data_ptr.is_null() {
            match msg {
                WM_GETOBJECT => {
                    if lparam.0 as i32 == UiaRootObjectId {
                        let data = &*data_ptr;
                        return UiaReturnRawElementProvider(
                            hwnd,
                            wparam,
                            lparam,
                            &data.root_provider,
                        );
                    }
                }
                WM_NCDESTROY => {
                    let _ = RemoveWindowSubclass(hwnd, Some(uia_subclass_proc), subclass_id);
                    let owner = (&*data_ptr).owner_ptr.clone();
                    let raw = owner.swap(0, Ordering::AcqRel);
                    if raw != 0 {
                        let boxed = Box::from_raw(raw as *mut SubclassData);
                        let _ = UiaDisconnectProvider(&boxed.root_provider);
                        drop(boxed);
                    }
                }
                _ => {}
            }
        }
        DefSubclassProc(hwnd, msg, wparam, lparam)
    }

    pub struct WinA11yBridge {
        hwnd: usize,
        shared: Arc<Mutex<WinA11yShared>>,
        root_provider: IRawElementProviderSimple,
        subclass_ptr: Arc<AtomicUsize>,
        last_focused_key: Option<u64>,
        last_announcement_count: usize,
    }

    impl WinA11yBridge {
        pub fn attach(
            window: &Window,
            host_handle: DesktopHostHandle,
            content_y_offset: f32,
        ) -> Option<Self> {
            let Ok(wh) = HasWindowHandle::window_handle(window) else {
                return None;
            };
            let RawWindowHandle::Win32(h) = wh.as_raw() else {
                return None;
            };
            let hwnd_raw = h.hwnd.get() as usize;
            if hwnd_raw == 0 {
                return None;
            }
            let shared = Arc::new(Mutex::new(WinA11yShared {
                hwnd: hwnd_raw,
                content_y_offset,
                scale_factor: window.scale_factor(),
                host_handle,
                tree: FlattenedUiaTree::default(),
            }));
            let root_provider: IRawElementProviderSimple =
                BakeUiaRootProvider::new(shared.clone()).into();
            let owner_ptr = Arc::new(AtomicUsize::new(0));
            let data = Box::new(SubclassData {
                root_provider: root_provider.clone(),
                owner_ptr: owner_ptr.clone(),
            });
            let raw = Box::into_raw(data) as usize;
            owner_ptr.store(raw, Ordering::Release);

            let ok = unsafe {
                SetWindowSubclass(
                    HWND(hwnd_raw as *mut c_void),
                    Some(uia_subclass_proc),
                    UIA_SUBCLASS_ID,
                    raw,
                )
            };
            if !ok.as_bool() {
                let ptr = owner_ptr.swap(0, Ordering::AcqRel);
                if ptr != 0 {
                    unsafe { drop(Box::from_raw(ptr as *mut SubclassData)) };
                }
                return None;
            }

            Some(Self {
                hwnd: hwnd_raw,
                shared,
                root_provider,
                subclass_ptr: owner_ptr,
                last_focused_key: None,
                last_announcement_count: 0,
            })
        }

        pub fn sync(
            &mut self,
            tree: Option<DesktopA11yNode>,
            announcements: &[A11yAnnouncement],
        ) {
            let next_flat = tree
                .as_ref()
                .map(FlattenedUiaTree::from_root)
                .unwrap_or_default();
            let next_focused = next_flat.focused_key;

            let (prev_flat, structure_changed) = {
                let Ok(mut st) = self.shared.lock() else {
                    return;
                };
                let prev = std::mem::replace(&mut st.tree, next_flat);
                let struct_diff = prev.roots != st.tree.roots
                    || prev.nodes.len() != st.tree.nodes.len()
                    || st.tree.nodes.iter().any(|(k, v)| {
                        prev.nodes
                            .get(k)
                            .is_none_or(|p| p.child_keys != v.child_keys || p.parent_key != v.parent_key)
                    });
                (prev, struct_diff)
            };

            let clients = unsafe { UiaClientsAreListening().as_bool() };
            if !clients {
                self.last_focused_key = next_focused;
                self.last_announcement_count = announcements.len();
                return;
            }

            // 1. Property-changed events on surviving nodes (value, toggle, expand, selection, range).
            let prop_events: Vec<(u64, UIA_PROPERTY_ID, VARIANT, VARIANT)> = {
                let Ok(st) = self.shared.lock() else {
                    return;
                };
                let mut evs = Vec::new();
                for (&key, cur) in &st.tree.nodes {
                    let Some(prev) = prev_flat.nodes.get(&key) else {
                        continue;
                    };
                    if prev.node.value != cur.node.value {
                        evs.push((
                            key,
                            UIA_ValueValuePropertyId,
                            VARIANT::from(BSTR::from(prev.node.value.as_str())),
                            VARIANT::from(BSTR::from(cur.node.value.as_str())),
                        ));
                    }
                    let pt = uia_toggle_state(&prev.node);
                    let ct = uia_toggle_state(&cur.node);
                    if pt != ct {
                        evs.push((
                            key,
                            UIA_ToggleToggleStatePropertyId,
                            VARIANT::from(pt),
                            VARIANT::from(ct),
                        ));
                    }
                    if prev.node.expanded != cur.node.expanded {
                        evs.push((
                            key,
                            UIA_ExpandCollapseExpandCollapseStatePropertyId,
                            VARIANT::from(uia_expand_collapse_state(&prev.node)),
                            VARIANT::from(uia_expand_collapse_state(&cur.node)),
                        ));
                    }
                    if prev.node.selected != cur.node.selected {
                        evs.push((
                            key,
                            UIA_SelectionItemIsSelectedPropertyId,
                            VARIANT::from(prev.node.selected),
                            VARIANT::from(cur.node.selected),
                        ));
                    }
                    if prev.node.range_now != cur.node.range_now {
                        if let (Some(old_v), Some(new_v)) = (prev.node.range_now, cur.node.range_now)
                        {
                            evs.push((
                                key,
                                UIA_RangeValueValuePropertyId,
                                VARIANT::from(old_v),
                                VARIANT::from(new_v),
                            ));
                        }
                    }
                }
                evs
            };

            for (key, prop_id, old_v, new_v) in prop_events {
                let prov: IRawElementProviderSimple = BakeUiaNodeProvider {
                    shared: self.shared.clone(),
                    node_key: key,
                }
                .into();
                let _ = unsafe {
                    UiaRaiseAutomationPropertyChangedEvent(&prov, prop_id, &old_v, &new_v)
                };
            }

            // 2. Structure change event if nodes were added/removed/reparented.
            if structure_changed {
                let _ = unsafe {
                    UiaRaiseStructureChangedEvent(
                        &self.root_provider,
                        StructureChangeType_ChildrenInvalidated,
                        std::ptr::null_mut(),
                        0,
                    )
                };
            }

            // 3. Focus change event.
            if next_focused != self.last_focused_key {
                self.last_focused_key = next_focused;
                if let Some(key) = next_focused {
                    let prov: IRawElementProviderSimple = BakeUiaNodeProvider {
                        shared: self.shared.clone(),
                        node_key: key,
                    }
                    .into();
                    let _ = unsafe {
                        UiaRaiseAutomationEvent(&prov, UIA_AutomationFocusChangedEventId)
                    };
                }
            }

            // 4. Live-region announcements.
            if announcements.len() < self.last_announcement_count {
                self.last_announcement_count = 0;
            }
            if announcements.len() > self.last_announcement_count {
                for ann in &announcements[self.last_announcement_count..] {
                    if !ann.text.is_empty() {
                        let prov: IRawElementProviderSimple = BakeUiaNodeProvider {
                            shared: self.shared.clone(),
                            node_key: ann.node_key,
                        }
                        .into();
                        let _ = unsafe {
                            UiaRaiseAutomationEvent(&prov, UIA_LiveRegionChangedEventId)
                        };
                    }
                }
                self.last_announcement_count = announcements.len();
            }
        }
    }

    #[cfg(test)]
    pub(super) fn test_root_provider(
        tree: FlattenedUiaTree,
        host_handle: DesktopHostHandle,
    ) -> IRawElementProviderFragmentRoot {
        let shared = Arc::new(Mutex::new(WinA11yShared {
            hwnd: 0,
            content_y_offset: 0.0,
            scale_factor: 1.0,
            host_handle,
            tree,
        }));
        BakeUiaRootProvider::new(shared).into()
    }

    impl Drop for WinA11yBridge {
        fn drop(&mut self) {
            let raw = self.subclass_ptr.swap(0, Ordering::AcqRel);
            if raw != 0 {
                unsafe {
                    let _ = RemoveWindowSubclass(
                        HWND(self.hwnd as *mut c_void),
                        Some(uia_subclass_proc),
                        UIA_SUBCLASS_ID,
                    );
                    let boxed = Box::from_raw(raw as *mut SubclassData);
                    let _ = UiaDisconnectProvider(&boxed.root_provider);
                    drop(boxed);
                }
            }
        }
    }
}

#[cfg(target_os = "windows")]
pub use win::WinA11yBridge;

#[cfg(not(target_os = "windows"))]
pub struct WinA11yBridge;

#[cfg(not(target_os = "windows"))]
impl WinA11yBridge {
    pub fn attach(
        _window: &gpui::Window,
        _host_handle: crate::host::DesktopHostHandle,
        _content_y_offset: f32,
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

#[cfg(test)]
mod tests {
    use super::*;

    fn node(key: u64, role: &'static str) -> DesktopA11yNode {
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
            selected: false,
            modal: false,
            busy: false,
            invalid: false,
            required: false,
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
            actions: Vec::new(),
            children: Vec::new(),
        }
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
        // Plain button -> Invoke only
        let plain_btn = node(1, "button");
        assert_eq!(uia_supported_patterns(&plain_btn), vec![UIA_INVOKE_PATTERN]);

        // Toggle button (aria-pressed) -> Toggle (not plain Invoke)
        let mut toggle_btn = node(2, "button");
        toggle_btn.pressed = Some(TriState::True);
        assert_eq!(uia_supported_patterns(&toggle_btn), vec![UIA_TOGGLE_PATTERN]);
        assert_eq!(uia_toggle_state(&toggle_btn), 1);

        // Disclosure button (aria-expanded) -> Invoke + ExpandCollapse
        let mut disclosure_btn = node(3, "button");
        disclosure_btn.expanded = Some(false);
        assert_eq!(
            uia_supported_patterns(&disclosure_btn),
            vec![UIA_INVOKE_PATTERN, UIA_EXPANDCOLLAPSE_PATTERN]
        );
        assert_eq!(uia_expand_collapse_state(&disclosure_btn), 0);

        // Checkbox -> Toggle
        let mut cb = node(4, "checkbox");
        cb.checked = Some(true);
        assert_eq!(uia_supported_patterns(&cb), vec![UIA_TOGGLE_PATTERN]);
        assert_eq!(uia_toggle_state(&cb), 1);

        // ComboBox -> ExpandCollapse + Selection + Value
        let combo = node(5, "combobox");
        assert_eq!(
            uia_supported_patterns(&combo),
            vec![
                UIA_EXPANDCOLLAPSE_PATTERN,
                UIA_SELECTION_PATTERN,
                UIA_VALUE_PATTERN,
            ]
        );

        // Slider -> RangeValue
        let mut slider = node(6, "slider");
        slider.range_min = Some(1.0);
        slider.range_max = Some(5.0);
        slider.range_now = Some(4.0);
        assert_eq!(uia_supported_patterns(&slider), vec![UIA_RANGEVALUE_PATTERN]);

        // Tab -> SelectionItem
        let tab = node(7, "tab");
        assert_eq!(uia_supported_patterns(&tab), vec![UIA_SELECTIONITEM_PATTERN]);
    }

    #[test]
    fn flattened_tree_elides_anonymous_generics_and_hit_tests_deepest_overlay() {
        let mut root = node(1, "generic");
        let mut wrapper = node(2, "generic");
        let mut btn = node(3, "button");
        btn.label = "Save".into();
        btn.frame = Frame {
            x: 10.0,
            y: 20.0,
            w: 80.0,
            h: 32.0,
        };
        let mut dialog_btn = node(4, "button");
        dialog_btn.label = "Confirm".into();
        dialog_btn.focused = true;
        dialog_btn.frame = Frame {
            x: 20.0,
            y: 25.0,
            w: 60.0,
            h: 24.0,
        };
        wrapper.children.push(btn);
        root.children.push(wrapper);
        root.children.push(dialog_btn);

        let flat = FlattenedUiaTree::from_root(&root);
        assert_eq!(flat.roots, vec![3, 4]);
        assert!(!flat.nodes.contains_key(&1));
        assert!(!flat.nodes.contains_key(&2));
        assert_eq!(flat.focused_key, Some(4));
        assert_eq!(flat.sibling_next(3), Some(4));
        assert_eq!(flat.sibling_prev(4), Some(3));
        assert_eq!(flat.sibling_prev(3), None);
        // Overlapping point hits top-most (later in paint order) button 4.
        assert_eq!(flat.hit_test(30.0, 30.0), Some(4));
        // Non-overlapping edge hits button 3.
        assert_eq!(flat.hit_test(12.0, 22.0), Some(3));
        assert_eq!(flat.hit_test(200.0, 200.0), None);
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn windows_com_providers_expose_tree_properties_and_dispatch_patterns() {
        use windows::Win32::UI::Accessibility::{
            ExpandCollapseState_Collapsed, IExpandCollapseProvider, IInvokeProvider,
            IRangeValueProvider, IRawElementProviderFragment, IRawElementProviderFragmentRoot,
            IRawElementProviderSimple, ISelectionItemProvider, IToggleProvider, IValueProvider,
            NavigateDirection_FirstChild, NavigateDirection_NextSibling, NavigateDirection_Parent,
            ToggleState_On, UIA_AriaRolePropertyId, UIA_AutomationIdPropertyId,
            UIA_ControlTypePropertyId, UIA_ExpandCollapsePatternId, UIA_HeadingLevelPropertyId,
            UIA_HelpTextPropertyId, UIA_InvokePatternId, UIA_LandmarkTypePropertyId,
            UIA_LiveSettingPropertyId, UIA_NamePropertyId, UIA_RangeValuePatternId,
            UIA_SelectionItemPatternId, UIA_TogglePatternId, UIA_ValuePatternId,
        };
        use windows_core::Interface;

        let mut host = crate::host::BakeDesktopHost::new(390.0, 844.0, 1.0);
        let handle = host.host_handle();

        let mut root = node(1, "generic");
        let mut main = node(2, "main");
        main.test_id = "main-area".into();

        let mut heading = node(3, "heading");
        heading.label = "Accessibility".into();
        heading.heading_level = 2;

        let mut toggle_btn = node(4, "button");
        toggle_btn.label = "Bold".into();
        toggle_btn.test_id = "bold".into();
        toggle_btn.hint = "Toggles bold text".into();
        toggle_btn.pressed = Some(TriState::True);

        let mut disclosure = node(5, "button");
        disclosure.label = "More options".into();
        disclosure.test_id = "more".into();
        disclosure.expanded = Some(false);

        let mut slider = node(6, "slider");
        slider.label = "Volume".into();
        slider.test_id = "volume".into();
        slider.range_min = Some(0.0);
        slider.range_max = Some(10.0);
        slider.range_now = Some(4.0);

        let mut email = node(7, "textbox");
        email.label = "Email".into();
        email.test_id = "email".into();
        email.value = "a@b.c".into();
        email.focused = true;

        let mut tab = node(8, "tab");
        tab.label = "Two".into();
        tab.test_id = "tab-two".into();
        tab.selected = true;

        let mut status = node(9, "status");
        status.test_id = "status".into();
        status.live_region = Some("polite");

        main.children = vec![heading, toggle_btn, disclosure, slider, email, tab, status];
        root.children = vec![main];

        let root_prov: IRawElementProviderFragmentRoot =
            win::test_root_provider(FlattenedUiaTree::from_root(&root), handle);

        let var_str = |v: &windows::Win32::System::Variant::VARIANT| -> String {
            unsafe { v.Anonymous.Anonymous.Anonymous.bstrVal.to_string() }
        };

        unsafe {
            let root_frag: IRawElementProviderFragment = root_prov.cast().unwrap();
            let main_frag = root_frag.Navigate(NavigateDirection_FirstChild).unwrap();
            let main_simple: IRawElementProviderSimple = main_frag.cast().unwrap();
            assert_eq!(
                i32::try_from(&main_simple.GetPropertyValue(UIA_LandmarkTypePropertyId).unwrap()).unwrap(),
                UIA_MAIN_LANDMARK_TYPE
            );
            assert_eq!(
                var_str(&main_simple.GetPropertyValue(UIA_AutomationIdPropertyId).unwrap()),
                "main-area"
            );

            // Walk children of main: heading -> bold -> more -> volume -> email -> tab -> status
            let h_frag = main_frag.Navigate(NavigateDirection_FirstChild).unwrap();
            let h_simple: IRawElementProviderSimple = h_frag.cast().unwrap();
            assert_eq!(
                i32::try_from(&h_simple.GetPropertyValue(UIA_ControlTypePropertyId).unwrap()).unwrap(),
                UIA_TEXT_CONTROL_TYPE
            );
            assert_eq!(
                i32::try_from(&h_simple.GetPropertyValue(UIA_HeadingLevelPropertyId).unwrap()).unwrap(),
                80052
            );
            assert_eq!(
                var_str(&h_simple.GetPropertyValue(UIA_NamePropertyId).unwrap()),
                "Accessibility"
            );
            assert_eq!(
                var_str(&h_simple.GetPropertyValue(UIA_AriaRolePropertyId).unwrap()),
                "heading"
            );
            // Parent navigation returns main
            let back_to_main = h_frag.Navigate(NavigateDirection_Parent).unwrap();
            let back_simple: IRawElementProviderSimple = back_to_main.cast().unwrap();
            assert_eq!(
                var_str(&back_simple.GetPropertyValue(UIA_AutomationIdPropertyId).unwrap()),
                "main-area"
            );

            // Toggle button (Bold): Toggle pattern + HelpText, no Invoke pattern
            let bold_frag = h_frag.Navigate(NavigateDirection_NextSibling).unwrap();
            let bold_simple: IRawElementProviderSimple = bold_frag.cast().unwrap();
            assert_eq!(
                var_str(&bold_simple.GetPropertyValue(UIA_HelpTextPropertyId).unwrap()),
                "Toggles bold text"
            );
            assert!(bold_simple.GetPatternProvider(UIA_InvokePatternId).is_err());
            let bold_toggle: IToggleProvider = bold_simple
                .GetPatternProvider(UIA_TogglePatternId)
                .unwrap()
                .cast()
                .unwrap();
            assert_eq!(bold_toggle.ToggleState().unwrap(), ToggleState_On);
            bold_toggle.Toggle().unwrap();

            // Disclosure button (More): both Invoke and ExpandCollapse
            let more_frag = bold_frag.Navigate(NavigateDirection_NextSibling).unwrap();
            let more_simple: IRawElementProviderSimple = more_frag.cast().unwrap();
            let more_ec: IExpandCollapseProvider = more_simple
                .GetPatternProvider(UIA_ExpandCollapsePatternId)
                .unwrap()
                .cast()
                .unwrap();
            assert_eq!(
                more_ec.ExpandCollapseState().unwrap(),
                ExpandCollapseState_Collapsed
            );
            more_ec.Expand().unwrap();
            let more_inv: IInvokeProvider = more_simple
                .GetPatternProvider(UIA_InvokePatternId)
                .unwrap()
                .cast()
                .unwrap();
            more_inv.Invoke().unwrap();

            // Slider (Volume): RangeValue
            let slider_frag = more_frag.Navigate(NavigateDirection_NextSibling).unwrap();
            let slider_simple: IRawElementProviderSimple = slider_frag.cast().unwrap();
            let rv: IRangeValueProvider = slider_simple
                .GetPatternProvider(UIA_RangeValuePatternId)
                .unwrap()
                .cast()
                .unwrap();
            assert_eq!(rv.Minimum().unwrap(), 0.0);
            assert_eq!(rv.Maximum().unwrap(), 10.0);
            assert_eq!(rv.Value().unwrap(), 4.0);
            rv.SetValue(7.0).unwrap();

            // Textbox (Email): Value + GetFocus
            let email_frag = slider_frag.Navigate(NavigateDirection_NextSibling).unwrap();
            let email_simple: IRawElementProviderSimple = email_frag.cast().unwrap();
            let val_pat: IValueProvider = email_simple
                .GetPatternProvider(UIA_ValuePatternId)
                .unwrap()
                .cast()
                .unwrap();
            assert_eq!(val_pat.Value().unwrap().to_string(), "a@b.c");
            val_pat.SetValue(&windows_core::BSTR::from("x@y.z")).unwrap();

            let focused = root_prov.GetFocus().unwrap();
            let focused_simple: IRawElementProviderSimple = focused.cast().unwrap();
            assert_eq!(
                var_str(&focused_simple.GetPropertyValue(UIA_AutomationIdPropertyId).unwrap()),
                "email"
            );

            // Tab (Two): SelectionItem
            let tab_frag = email_frag.Navigate(NavigateDirection_NextSibling).unwrap();
            let tab_simple: IRawElementProviderSimple = tab_frag.cast().unwrap();
            let sel: ISelectionItemProvider = tab_simple
                .GetPatternProvider(UIA_SelectionItemPatternId)
                .unwrap()
                .cast()
                .unwrap();
            assert!(sel.IsSelected().unwrap().as_bool());
            sel.Select().unwrap();

            // Status: LiveSetting = Polite (1)
            let status_frag = tab_frag.Navigate(NavigateDirection_NextSibling).unwrap();
            let status_simple: IRawElementProviderSimple = status_frag.cast().unwrap();
            assert_eq!(
                i32::try_from(&status_simple.GetPropertyValue(UIA_LiveSettingPropertyId).unwrap()).unwrap(),
                UIA_LIVE_POLITE
            );

            // Confirm commands arrived in host's pending queue (synthetic keys have no DOM nodes).
            assert!(host.has_pending_host_commands());
            let (_drained, should_quit) = host.drain_host_commands();
            assert!(!should_quit);
        }
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn windows_com_patterns_mutate_live_bake_core_document() {
        use bake_core::tags::Tag;
        use windows::Win32::UI::Accessibility::{
            IRangeValueProvider, IRawElementProviderFragment, IRawElementProviderFragmentRoot,
            IRawElementProviderSimple, IToggleProvider, IValueProvider,
            NavigateDirection_FirstChild, NavigateDirection_NextSibling, ToggleState_Off,
            ToggleState_On, UIA_RangeValuePatternId, UIA_TogglePatternId, UIA_ValuePatternId,
        };
        use windows_core::Interface;

        let mut host = crate::host::BakeDesktopHost::new(390.0, 844.0, 1.0);
        unsafe {
            let root = host.doc.root;

            let cb = host.doc.create_node(Tag::Input);
            host.doc.set_attr(cb, "type", Some("checkbox"));
            host.doc.set_attr(cb, "aria-label", Some("Remember me"));
            host.doc.set_attr(cb, "data-testid", Some("remember"));
            host.doc.insert_node(root, cb, std::ptr::null_mut());

            let slider = host.doc.create_node(Tag::Input);
            host.doc.set_attr(slider, "type", Some("range"));
            host.doc.set_attr(slider, "aria-label", Some("Volume"));
            host.doc.set_attr(slider, "min", Some("0"));
            host.doc.set_attr(slider, "max", Some("10"));
            host.doc.set_attr(slider, "value", Some("4"));
            host.doc.set_attr(slider, "data-testid", Some("volume"));
            host.doc.insert_node(root, slider, std::ptr::null_mut());

            let email = host.doc.create_node(Tag::Input);
            host.doc.set_attr(email, "type", Some("text"));
            host.doc.set_attr(email, "aria-label", Some("Email"));
            host.doc.set_attr(email, "data-testid", Some("email"));
            host.doc.insert_node(root, email, std::ptr::null_mut());
        }
        host.commit_current();

        let tree = host.a11y_tree().expect("live a11y tree");
        let root_prov: IRawElementProviderFragmentRoot =
            win::test_root_provider(FlattenedUiaTree::from_root(&tree), host.host_handle());

        unsafe {
            let root_frag: IRawElementProviderFragment = root_prov.cast().unwrap();
            let cb_frag = root_frag.Navigate(NavigateDirection_FirstChild).unwrap();
            let cb_simple: IRawElementProviderSimple = cb_frag.cast().unwrap();
            let cb_toggle: IToggleProvider = cb_simple
                .GetPatternProvider(UIA_TogglePatternId)
                .unwrap()
                .cast()
                .unwrap();
            assert_eq!(cb_toggle.ToggleState().unwrap(), ToggleState_Off);
            cb_toggle.Toggle().unwrap();

            let slider_frag = cb_frag.Navigate(NavigateDirection_NextSibling).unwrap();
            let slider_simple: IRawElementProviderSimple = slider_frag.cast().unwrap();
            let rv: IRangeValueProvider = slider_simple
                .GetPatternProvider(UIA_RangeValuePatternId)
                .unwrap()
                .cast()
                .unwrap();
            assert_eq!(rv.Value().unwrap(), 4.0);
            rv.SetValue(7.0).unwrap();

            let email_frag = slider_frag.Navigate(NavigateDirection_NextSibling).unwrap();
            let email_simple: IRawElementProviderSimple = email_frag.cast().unwrap();
            let vp: IValueProvider = email_simple
                .GetPatternProvider(UIA_ValuePatternId)
                .unwrap()
                .cast()
                .unwrap();
            vp.SetValue(&windows_core::BSTR::from("a@b.c")).unwrap();
            email_frag.SetFocus().unwrap();
        }

        let (processed, should_quit) = host.drain_host_commands();
        assert!(!should_quit);
        assert_eq!(processed, 4);

        let updated = host.a11y_tree().expect("updated a11y tree");
        let cb_after = updated.find_by_test_id("remember").unwrap();
        assert_eq!(cb_after.checked, Some(true));
        assert_eq!(uia_toggle_state(cb_after), ToggleState_On.0);

        let slider_after = updated.find_by_test_id("volume").unwrap();
        assert_eq!(slider_after.range_now, Some(7.0));

        let email_after = updated.find_by_test_id("email").unwrap();
        assert_eq!(email_after.value, "a@b.c");
        assert!(email_after.focused);
    }
}
