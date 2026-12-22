//! The UI Automation client: the window's control view as a screen reader gets it, read in one
//! cached call, and the patterns that drive a node.
#![allow(non_upper_case_globals)]

use serde_json::{Value, json};
use windows::Win32::System::Com::{CLSCTX_INPROC_SERVER, CoCreateInstance};
use windows::Win32::System::Ole::{SafeArrayAccessData, SafeArrayDestroy, SafeArrayGetLBound, SafeArrayGetUBound, SafeArrayUnaccessData};
use windows::Win32::System::Variant::VARIANT;
use windows::Win32::UI::Accessibility::*;
use windows::core::BSTR;

use super::window;
use crate::geometry::to_dips;
use crate::protocol::{Failure, Reply, Request};
use crate::uia_retry::{MAX_UIA_TREE_ATTEMPTS, WalkError, walk_uia_tree_with_retry};

/// What `uia-tree` reads of every node, fetched with the tree in one call to the window.
const CACHED: &[UIA_PROPERTY_ID] = &[
    UIA_RuntimeIdPropertyId,
    UIA_ControlTypePropertyId,
    UIA_NamePropertyId,
    UIA_AutomationIdPropertyId,
    UIA_AriaRolePropertyId,
    UIA_HelpTextPropertyId,
    UIA_BoundingRectanglePropertyId,
    UIA_IsEnabledPropertyId,
    UIA_IsOffscreenPropertyId,
    UIA_HasKeyboardFocusPropertyId,
    UIA_IsKeyboardFocusablePropertyId,
    UIA_IsRequiredForFormPropertyId,
    UIA_IsDataValidForFormPropertyId,
    UIA_IsDialogPropertyId,
    UIA_HeadingLevelPropertyId,
    UIA_LandmarkTypePropertyId,
    UIA_LiveSettingPropertyId,
    UIA_ToggleToggleStatePropertyId,
    UIA_ExpandCollapseExpandCollapseStatePropertyId,
    UIA_SelectionItemIsSelectedPropertyId,
    UIA_ValueValuePropertyId,
    UIA_ValueIsReadOnlyPropertyId,
    UIA_RangeValueValuePropertyId,
    UIA_RangeValueMinimumPropertyId,
    UIA_RangeValueMaximumPropertyId,
    UIA_RangeValueSmallChangePropertyId,
];

/// The patterns reported per node, in this order, and the property that says a node has one.
const PATTERNS: [(UIA_PATTERN_ID, UIA_PROPERTY_ID, &str); 9] = [
    (UIA_InvokePatternId, UIA_IsInvokePatternAvailablePropertyId, "Invoke"),
    (UIA_TogglePatternId, UIA_IsTogglePatternAvailablePropertyId, "Toggle"),
    (UIA_ExpandCollapsePatternId, UIA_IsExpandCollapsePatternAvailablePropertyId, "ExpandCollapse"),
    (UIA_SelectionItemPatternId, UIA_IsSelectionItemPatternAvailablePropertyId, "SelectionItem"),
    (UIA_SelectionPatternId, UIA_IsSelectionPatternAvailablePropertyId, "Selection"),
    (UIA_ValuePatternId, UIA_IsValuePatternAvailablePropertyId, "Value"),
    (UIA_RangeValuePatternId, UIA_IsRangeValuePatternAvailablePropertyId, "RangeValue"),
    (UIA_ScrollPatternId, UIA_IsScrollPatternAvailablePropertyId, "Scroll"),
    (UIA_ScrollItemPatternId, UIA_IsScrollItemPatternAvailablePropertyId, "ScrollItem"),
];

/// What `tap` tries, in order: how a person activates a control with the keyboard.
const TAP_PATTERNS: [&str; 4] = ["Invoke", "Toggle", "SelectionItem", "ExpandCollapse"];

/// Deeper than any real tree: a provider that loops does not hang the probe.
const MAX_DEPTH: usize = 96;

/// The ControlType's programmatic name without `ControlTypeId`.
fn control_type(id: UIA_CONTROLTYPE_ID) -> &'static str {
    match id {
        UIA_ButtonControlTypeId => "Button",
        UIA_CheckBoxControlTypeId => "CheckBox",
        UIA_ComboBoxControlTypeId => "ComboBox",
        UIA_DataGridControlTypeId => "DataGrid",
        UIA_DataItemControlTypeId => "DataItem",
        UIA_DocumentControlTypeId => "Document",
        UIA_EditControlTypeId => "Edit",
        UIA_GroupControlTypeId => "Group",
        UIA_HeaderItemControlTypeId => "HeaderItem",
        UIA_HyperlinkControlTypeId => "Hyperlink",
        UIA_ImageControlTypeId => "Image",
        UIA_ListControlTypeId => "List",
        UIA_ListItemControlTypeId => "ListItem",
        UIA_MenuBarControlTypeId => "MenuBar",
        UIA_MenuControlTypeId => "Menu",
        UIA_MenuItemControlTypeId => "MenuItem",
        UIA_PaneControlTypeId => "Pane",
        UIA_ProgressBarControlTypeId => "ProgressBar",
        UIA_RadioButtonControlTypeId => "RadioButton",
        UIA_SeparatorControlTypeId => "Separator",
        UIA_SliderControlTypeId => "Slider",
        UIA_SpinnerControlTypeId => "Spinner",
        UIA_TabControlTypeId => "Tab",
        UIA_TabItemControlTypeId => "TabItem",
        UIA_TableControlTypeId => "Table",
        UIA_TextControlTypeId => "Text",
        UIA_TitleBarControlTypeId => "TitleBar",
        UIA_ToolBarControlTypeId => "ToolBar",
        UIA_ToolTipControlTypeId => "ToolTip",
        UIA_TreeControlTypeId => "Tree",
        UIA_TreeItemControlTypeId => "TreeItem",
        UIA_WindowControlTypeId => "Window",
        _ => "Other",
    }
}

fn text(value: windows::core::Result<BSTR>) -> String {
    value.map(|b| b.to_string()).unwrap_or_default()
}

/// A property `uia-tree` cached, or `None` when the node does not have it.
fn cached<T: for<'a> TryFrom<&'a VARIANT>>(element: &IUIAutomationElement, property: UIA_PROPERTY_ID) -> Option<T> {
    let value = unsafe { element.GetCachedPropertyValue(property) }.ok()?;
    T::try_from(&value).ok()
}

fn flag(element: &IUIAutomationElement, property: UIA_PROPERTY_ID) -> bool {
    cached::<bool>(element, property).unwrap_or(false)
}

/// The id UI Automation keeps for a node for as long as the node lives.
fn runtime_id(element: &IUIAutomationElement) -> Vec<i32> {
    unsafe {
        let Ok(array) = element.GetRuntimeId() else { return Vec::new() };
        if array.is_null() {
            return Vec::new();
        }
        let read = || {
            let (low, high) = (SafeArrayGetLBound(array, 1).ok()?, SafeArrayGetUBound(array, 1).ok()?);
            let mut data = std::ptr::null_mut();
            SafeArrayAccessData(array, &mut data).ok()?;
            let ids = std::slice::from_raw_parts(data as *const i32, (high - low + 1).max(0) as usize).to_vec();
            let _ = SafeArrayUnaccessData(array);
            Some(ids)
        };
        let ids = read().unwrap_or_default();
        let _ = SafeArrayDestroy(array);
        ids
    }
}

/// Where a window's client area is on the screen, to turn screen rectangles into its DIPs.
struct ClientArea {
    origin: (i32, i32),
    scale: f64,
}

/// One UI Automation client, its control view walker and the cache request `uia-tree` reads with.
pub struct Uia {
    client: IUIAutomation,
    walker: IUIAutomationTreeWalker,
    cache: IUIAutomationCacheRequest,
}

impl Uia {
    /// `CUIAutomation8` in this thread's apartment (the caller initialized COM).
    pub fn new() -> Result<Self, String> {
        let failed = |e: windows::core::Error| format!("UI Automation is not available: {e}");
        unsafe {
            let client: IUIAutomation = CoCreateInstance(&CUIAutomation8, None, CLSCTX_INPROC_SERVER).map_err(failed)?;
            let walker = client.ControlViewWalker().map_err(failed)?;
            let cache = client.CreateCacheRequest().map_err(failed)?;
            for property in CACHED.iter().copied().chain(PATTERNS.iter().map(|(_, available, _)| *available)) {
                cache.AddProperty(property).map_err(failed)?;
            }
            cache.SetTreeScope(TreeScope_Subtree).map_err(failed)?;
            cache.SetTreeFilter(&client.ControlViewCondition().map_err(failed)?).map_err(failed)?;
            Ok(Self { client, walker, cache })
        }
    }

    /// `uia-tree`: the window's element and everything under it.
    pub fn tree(&self, request: &Request) -> Reply {
        let hwnd = window::of(request)?;
        let root = walk_uia_tree_with_retry(
            hwnd,
            MAX_UIA_TREE_ATTEMPTS,
            window::related_child_windows,
            |main| unsafe { self.client.ElementFromHandleBuildCache(main, &self.cache) }.map_err(|e| (e.code().0, e)),
            window::is_alive,
        )
        .map_err(|err| match err {
            WalkError::MainWindowGone(_) => {
                Failure::new("no-window", "`hwnd`: no such window (the app closed it or exited)")
            }
            WalkError::Failed(e) => Failure::from(format!("the window did not answer UI Automation: {e}")),
        })?;
        let area = ClientArea { origin: window::client_origin(hwnd), scale: window::scale(hwnd) };
        let (width, height) = window::client_size(hwnd);
        Ok(json!({
            "root": node(&root, &area, 0),
            "scale": area.scale,
            "client": { "width": f64::from(width) / area.scale, "height": f64::from(height) / area.scale },
        }))
    }

    /// `uia-act`: one pattern of the node at `path`.
    pub fn act(&self, request: &Request) -> Reply {
        let hwnd = window::of(request)?;
        let path = request.indexes("path")?.ok_or("`path`: the node's child indexes are required")?;
        let root = unsafe { self.client.ElementFromHandle(hwnd) }.map_err(|e| format!("the window did not answer UI Automation: {e}"))?;
        let element = self.at_path(&root, &path)?;
        if let Some(expected) = request.indexes("rid")? {
            let actual = runtime_id(&element);
            if !actual.iter().map(|&id| i64::from(id)).eq(expected.iter().copied()) {
                return Err(Failure::new("stale", format!("the node at path {path:?} is another node now: the tree changed")));
            }
        }
        act(&element, request.opt_text("pattern")?.unwrap_or("tap"), request.value("value"))
    }

    /// The node at `path`: control view child indexes from `root`.
    fn at_path(&self, root: &IUIAutomationElement, path: &[i64]) -> Result<IUIAutomationElement, Failure> {
        let mut element = root.clone();
        for &index in path {
            let mut child = unsafe { self.walker.GetFirstChildElement(&element) }.ok();
            for _ in 0..index {
                let Some(current) = child else { break };
                child = unsafe { self.walker.GetNextSiblingElement(&current) }.ok();
            }
            element = child.ok_or_else(|| Failure::new("stale", format!("no node at path {path:?}: the tree changed")))?;
        }
        Ok(element)
    }
}

/// One cached node and its subtree as JSON. Rectangles are DIPs of the window's client area.
fn node(element: &IUIAutomationElement, area: &ClientArea, depth: usize) -> Value {
    let mut out = json!({
        "type": control_type(unsafe { element.CachedControlType() }.unwrap_or_default()),
        "name": text(unsafe { element.CachedName() }),
    });
    let strings = unsafe {
        [("id", text(element.CachedAutomationId())), ("aria", text(element.CachedAriaRole())), ("help", text(element.CachedHelpText()))]
    };
    for (key, value) in strings {
        if !value.is_empty() {
            out[key] = json!(value);
        }
    }
    let rid = runtime_id(element);
    if !rid.is_empty() {
        out["rid"] = json!(rid);
    }
    if let Ok(r) = unsafe { element.CachedBoundingRectangle() } {
        let rect = to_dips((r.left, r.top, r.right, r.bottom), area.origin, area.scale);
        out["rect"] = json!({ "x": rect.x, "y": rect.y, "width": rect.width, "height": rect.height });
    }
    let level = cached::<i32>(element, UIA_HeadingLevelPropertyId).unwrap_or(0) - HeadingLevel_None.0;
    if (1..=9).contains(&level) {
        out["level"] = json!(level);
    }
    let landmark = cached::<i32>(element, UIA_LandmarkTypePropertyId).unwrap_or(0);
    if landmark != 0 {
        out["landmark"] = json!(landmark);
    }
    match cached::<i32>(element, UIA_LiveSettingPropertyId) {
        Some(1) => out["live"] = json!("polite"),
        Some(2) => out["live"] = json!("assertive"),
        _ => {}
    }
    let states = [
        ("disabled", !cached::<bool>(element, UIA_IsEnabledPropertyId).unwrap_or(true)),
        ("offscreen", flag(element, UIA_IsOffscreenPropertyId)),
        ("focused", flag(element, UIA_HasKeyboardFocusPropertyId)),
        ("focusable", flag(element, UIA_IsKeyboardFocusablePropertyId)),
        ("required", flag(element, UIA_IsRequiredForFormPropertyId)),
        ("invalid", !cached::<bool>(element, UIA_IsDataValidForFormPropertyId).unwrap_or(true)),
        ("dialog", flag(element, UIA_IsDialogPropertyId)),
    ];
    for (key, on) in states {
        if on {
            out[key] = json!(true);
        }
    }
    let patterns: Vec<&str> = PATTERNS.iter().filter(|(_, available, _)| flag(element, *available)).map(|(_, _, name)| *name).collect();
    let has = |name: &str| patterns.contains(&name);
    if has("Toggle") {
        out["toggle"] = json!(cached::<i32>(element, UIA_ToggleToggleStatePropertyId).unwrap_or(0));
    }
    if has("ExpandCollapse") {
        let state = cached::<i32>(element, UIA_ExpandCollapseExpandCollapseStatePropertyId).unwrap_or(0);
        out["expanded"] = json!(state == ExpandCollapseState_Expanded.0 || state == ExpandCollapseState_PartiallyExpanded.0);
    }
    if has("SelectionItem") {
        out["selected"] = json!(flag(element, UIA_SelectionItemIsSelectedPropertyId));
    }
    if has("Value") {
        out["value"] = json!(cached::<BSTR>(element, UIA_ValueValuePropertyId).map(|b| b.to_string()).unwrap_or_default());
        if flag(element, UIA_ValueIsReadOnlyPropertyId) {
            out["readonly"] = json!(true);
        }
    }
    if has("RangeValue") {
        let number = |property| cached::<f64>(element, property);
        out["range"] = json!({
            "value": number(UIA_RangeValueValuePropertyId),
            "min": number(UIA_RangeValueMinimumPropertyId),
            "max": number(UIA_RangeValueMaximumPropertyId),
            "step": number(UIA_RangeValueSmallChangePropertyId),
        });
    }
    if !patterns.is_empty() {
        out["patterns"] = json!(patterns);
    }
    if depth < MAX_DEPTH {
        let children = cached_children(element);
        if !children.is_empty() {
            out["children"] = children.iter().map(|child| node(child, area, depth + 1)).collect();
        }
    }
    out
}

fn cached_children(element: &IUIAutomationElement) -> Vec<IUIAutomationElement> {
    unsafe {
        // A node with no children has no array.
        let Ok(children) = element.GetCachedChildren() else { return Vec::new() };
        (0..children.Length().unwrap_or(0)).filter_map(|index| children.GetElement(index).ok()).collect()
    }
}

fn has_pattern(element: &IUIAutomationElement, name: &str) -> bool {
    PATTERNS.iter().any(|(id, _, pattern)| *pattern == name && unsafe { element.GetCurrentPattern(*id) }.is_ok())
}

/// Drive one pattern of `element`: `Invoke`; `Toggle` (`value`: the wanted state, none flips it);
/// `ExpandCollapse` (`value` true expands, false collapses, none flips); `SelectionItem` (select);
/// `Value` (set the string `value`); `RangeValue` (set the number `value`); `ScrollItem` (scroll
/// into view); `SetFocus`; or `tap`, the first of `TAP_PATTERNS` the node has.
fn act(element: &IUIAutomationElement, pattern: &str, value: Option<&Value>) -> Reply {
    let pattern = if pattern == "tap" {
        TAP_PATTERNS
            .into_iter()
            .find(|name| has_pattern(element, name))
            .ok_or_else(|| Failure::new("no-pattern", format!("the node has none of {}", TAP_PATTERNS.join(", "))))?
    } else {
        pattern
    };
    let missing = |_| Failure::new("no-pattern", format!("the node has no {pattern} pattern"));
    let refused = |e: windows::core::Error| Failure::from(format!("{pattern} failed: {e}"));
    unsafe {
        match pattern {
            "Invoke" => {
                let p: IUIAutomationInvokePattern = element.GetCurrentPatternAs(UIA_InvokePatternId).map_err(missing)?;
                p.Invoke().map_err(refused)?;
            }
            "Toggle" => {
                let p: IUIAutomationTogglePattern = element.GetCurrentPatternAs(UIA_TogglePatternId).map_err(missing)?;
                let on = p.CurrentToggleState().unwrap_or_default() == ToggleState_On;
                if value.and_then(Value::as_bool).is_none_or(|wanted| wanted != on) {
                    p.Toggle().map_err(refused)?;
                }
            }
            "ExpandCollapse" => {
                let p: IUIAutomationExpandCollapsePattern = element.GetCurrentPatternAs(UIA_ExpandCollapsePatternId).map_err(missing)?;
                let expanded = p.CurrentExpandCollapseState().unwrap_or_default() != ExpandCollapseState_Collapsed;
                if value.and_then(Value::as_bool).unwrap_or(!expanded) { p.Expand() } else { p.Collapse() }.map_err(refused)?;
            }
            "SelectionItem" => {
                let p: IUIAutomationSelectionItemPattern = element.GetCurrentPatternAs(UIA_SelectionItemPatternId).map_err(missing)?;
                p.Select().map_err(refused)?;
            }
            "Value" => {
                let p: IUIAutomationValuePattern = element.GetCurrentPatternAs(UIA_ValuePatternId).map_err(missing)?;
                let text = value.and_then(Value::as_str).ok_or("Value: a string `value` is required")?;
                p.SetValue(&BSTR::from(text)).map_err(refused)?;
            }
            "RangeValue" => {
                let p: IUIAutomationRangeValuePattern = element.GetCurrentPatternAs(UIA_RangeValuePatternId).map_err(missing)?;
                let number = value.and_then(Value::as_f64).ok_or("RangeValue: a number `value` is required")?;
                p.SetValue(number).map_err(refused)?;
            }
            "ScrollItem" => {
                let p: IUIAutomationScrollItemPattern = element.GetCurrentPatternAs(UIA_ScrollItemPatternId).map_err(missing)?;
                p.ScrollIntoView().map_err(refused)?;
            }
            "SetFocus" => element.SetFocus().map_err(refused)?,
            other => {
                return Err(format!(
                    "unknown pattern {other:?} (Invoke, Toggle, ExpandCollapse, SelectionItem, Value, RangeValue, ScrollItem, SetFocus, tap)"
                )
                .into());
            }
        }
    }
    Ok(json!({ "pattern": pattern }))
}
