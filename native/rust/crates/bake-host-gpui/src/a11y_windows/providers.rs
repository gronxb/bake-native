//! Windows UI Automation COM providers (`BakeUiaRootProvider` and `BakeUiaNodeProvider`) and
//! shared HWND coordinate / tree state (`WinA11yShared`).

#![allow(non_upper_case_globals)]

use std::ffi::c_void;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use bake_core::style::Frame;
use windows::Win32::Foundation::{HWND, POINT, RECT};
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
    ProviderOptions_ServerSideProvider, ProviderOptions_UseComThreading, ToggleState,
    UIA_AriaRolePropertyId, UIA_AutomationIdPropertyId, UIA_ControlTypePropertyId,
    UIA_E_ELEMENTNOTAVAILABLE, UIA_HasKeyboardFocusPropertyId, UIA_HeadingLevelPropertyId,
    UIA_HelpTextPropertyId,
    UIA_IsContentElementPropertyId, UIA_IsControlElementPropertyId,
    UIA_IsDataValidForFormPropertyId, UIA_IsDialogPropertyId, UIA_IsEnabledPropertyId,
    UIA_IsKeyboardFocusablePropertyId, UIA_IsOffscreenPropertyId, UIA_IsPasswordPropertyId,
    UIA_IsRequiredForFormPropertyId, UIA_LandmarkTypePropertyId, UIA_LiveSettingPropertyId,
    UIA_NamePropertyId, UIA_PATTERN_ID, UIA_PROPERTY_ID, UiaAppendRuntimeId,
    UiaHostProviderFromHwnd, UiaRect,
};
use windows::Win32::UI::WindowsAndMessaging::{EndMenu, GetClientRect};
use windows_core::{BOOL, BSTR, HRESULT, IUnknown, IUnknownImpl, Interface, Result as WinResult, implement};

use super::mapping::{
    UIA_DOCUMENT_CONTROL_TYPE, client_point_to_logical, content_area_px, dpi_to_scale,
    format_uia_range_value, frame_to_client_rect_px, uia_control_type_id,
    uia_expand_collapse_state, uia_heading_level_id, uia_is_focusable, uia_landmark_type_id,
    uia_live_setting, uia_name, uia_range_large_change, uia_range_small_change,
    uia_runtime_id_parts, uia_supports_pattern, uia_toggle_state,
};
use super::tree::FlattenedUiaTree;
use crate::a11y::DesktopA11yNode;
use crate::host::DesktopHostHandle;

#[link(name = "user32")]
unsafe extern "system" {
    fn GetDpiForWindow(hwnd: *mut c_void) -> u32;
}

pub(super) struct WinA11yShared {
    pub hwnd: usize,
    pub content_y_offset: f32,
    pub scale_factor: f32,
    pub host_handle: DesktopHostHandle,
    pub open_select_key: Arc<AtomicU64>,
    // Hold the mutex only to publish or acquire a snapshot. Win32, COM and
    // waking the host can all re-enter the provider on the window thread.
    pub tree: Mutex<Arc<FlattenedUiaTree>>,
}

impl WinA11yShared {
    fn snapshot(&self) -> Option<Arc<FlattenedUiaTree>> {
        self.tree.lock().ok().map(|tree| tree.clone())
    }

    pub(super) fn hwnd(&self) -> HWND {
        HWND(self.hwnd as *mut c_void)
    }

    fn effective_scale(&self) -> f64 {
        let dpi = unsafe { GetDpiForWindow(self.hwnd as *mut c_void) };
        dpi_to_scale(dpi, self.scale_factor)
    }

    fn frame_to_screen_rect(&self, frame: Frame) -> UiaRect {
        let hwnd = self.hwnd();
        let scale = self.effective_scale();
        let (left, top, width, height) =
            frame_to_client_rect_px(frame, self.content_y_offset, scale);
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
        // The page's area: the host's title strip above it is not the page.
        let (left, top, right, bottom) = content_area_px(
            (cr.left, cr.top, cr.right, cr.bottom),
            self.content_y_offset,
            self.effective_scale(),
        );
        let mut tl = POINT { x: left, y: top };
        let mut br = POINT {
            x: right,
            y: bottom,
        };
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
        client_point_to_logical(pt.x, pt.y, self.content_y_offset, scale)
    }
}

fn make_runtime_id(node_key: u64) -> WinResult<*mut SAFEARRAY> {
    let ids = uia_runtime_id_parts(UiaAppendRuntimeId as i32, node_key);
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
pub(super) struct BakeUiaRootProvider {
    shared: Arc<WinA11yShared>,
}

impl BakeUiaRootProvider {
    pub(super) fn new(shared: Arc<WinA11yShared>) -> Self {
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
        let hwnd = self.shared.hwnd();
        unsafe { UiaHostProviderFromHwnd(hwnd) }
    }
}

impl IRawElementProviderFragment_Impl for BakeUiaRootProvider_Impl {
    fn Navigate(&self, direction: NavigateDirection) -> WinResult<IRawElementProviderFragment> {
        let Some(tree) = self.shared.snapshot() else {
            return Err(windows_core::Error::empty());
        };
        let target = match direction {
            NavigateDirection_FirstChild => tree.roots.first().copied(),
            NavigateDirection_LastChild => tree.roots.last().copied(),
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
        Ok(self.shared.client_screen_rect())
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
            let Some(tree) = self.shared.snapshot() else {
                return Ok(self.to_interface());
            };
            let (lx, ly) = self.shared.screen_point_to_logical(x, y);
            tree.hit_test(lx, ly)
        };
        match hit {
            Some(k) => Ok(self.node_provider(k)),
            None => Ok(self.to_interface()),
        }
    }

    fn GetFocus(&self) -> WinResult<IRawElementProviderFragment> {
        let focused = self.shared.snapshot().and_then(|tree| tree.focused_key);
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
pub(super) struct BakeUiaNodeProvider {
    pub shared: Arc<WinA11yShared>,
    pub node_key: u64,
}

impl BakeUiaNodeProvider {
    fn snapshot(&self) -> Option<DesktopA11yNode> {
        let tree = self.shared.snapshot()?;
        tree.nodes.get(&self.node_key).map(|f| f.node.clone())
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

    /// Fails for a node that is not in the tree any more, or that a modal covers.
    fn dispatch_action(&self, action: &str, value: Option<String>) -> WinResult<()> {
        if !self.shared.snapshot().is_some_and(|tree| tree.nodes.contains_key(&self.node_key)) {
            return Err(HRESULT(UIA_E_ELEMENTNOTAVAILABLE as i32).into());
        }
        self.shared.host_handle.perform_a11y_action(self.node_key, action, value);
        Ok(())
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
            UIA_NamePropertyId => match uia_name(&node) {
                "" => Ok(VARIANT::default()),
                name => Ok(VARIANT::from(BSTR::from(name))),
            },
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
                Ok(VARIANT::from(
                    node.offscreen || node.frame.w <= 0.0 || node.frame.h <= 0.0,
                ))
            }
            UIA_IsDialogPropertyId => Ok(VARIANT::from(
                node.modal || matches!(node.role, "dialog" | "alertdialog"),
            )),
            UIA_IsRequiredForFormPropertyId => Ok(VARIANT::from(node.required)),
            UIA_IsPasswordPropertyId => Ok(VARIANT::from(node.secure)),
            UIA_IsDataValidForFormPropertyId => Ok(VARIANT::from(!node.invalid)),
            UIA_LandmarkTypePropertyId => match uia_landmark_type_id(node.role) {
                Some(lm) => Ok(VARIANT::from(lm)),
                None => Ok(VARIANT::default()),
            },
            UIA_HeadingLevelPropertyId => match uia_heading_level_id(node.heading_level) {
                Some(lvl) => Ok(VARIANT::from(lvl)),
                None => Ok(VARIANT::default()),
            },
            UIA_LiveSettingPropertyId => Ok(VARIANT::from(uia_live_setting(node.live_region))),
            _ => Ok(VARIANT::default()),
        }
    }

    fn HostRawElementProvider(&self) -> WinResult<IRawElementProviderSimple> {
        Err(windows_core::Error::empty())
    }
}

impl IRawElementProviderFragment_Impl for BakeUiaNodeProvider_Impl {
    fn Navigate(&self, direction: NavigateDirection) -> WinResult<IRawElementProviderFragment> {
        let Some(tree) = self.shared.snapshot() else {
            return Err(windows_core::Error::empty());
        };
        let Some(entry) = tree.nodes.get(&self.node_key) else {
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
            NavigateDirection_NextSibling => match tree.sibling_next(self.node_key) {
                Some(nk) => Ok(self.node_provider(nk)),
                None => Err(windows_core::Error::empty()),
            },
            NavigateDirection_PreviousSibling => match tree.sibling_prev(self.node_key) {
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
        let Some(tree) = self.shared.snapshot() else {
            return Ok(UiaRect::default());
        };
        let Some(entry) = tree.nodes.get(&self.node_key) else {
            return Ok(UiaRect::default());
        };
        Ok(self.shared.frame_to_screen_rect(entry.node.frame))
    }

    fn GetEmbeddedFragmentRoots(&self) -> WinResult<*mut SAFEARRAY> {
        Ok(std::ptr::null_mut())
    }

    fn SetFocus(&self) -> WinResult<()> {
        self.dispatch_action("focus", None)
    }

    fn FragmentRoot(&self) -> WinResult<IRawElementProviderFragmentRoot> {
        Ok(self.root_provider())
    }
}

impl IInvokeProvider_Impl for BakeUiaNodeProvider_Impl {
    fn Invoke(&self) -> WinResult<()> {
        self.dispatch_action("invoke", None)
    }
}

impl IToggleProvider_Impl for BakeUiaNodeProvider_Impl {
    fn Toggle(&self) -> WinResult<()> {
        self.dispatch_action("toggle", None)
    }

    fn ToggleState(&self) -> WinResult<ToggleState> {
        let state = self.snapshot().map(|n| uia_toggle_state(&n)).unwrap_or(0);
        Ok(ToggleState(state))
    }
}

impl IExpandCollapseProvider_Impl for BakeUiaNodeProvider_Impl {
    fn Expand(&self) -> WinResult<()> {
        if self.shared.open_select_key.load(Ordering::Acquire) == self.node_key {
            return Ok(());
        }
        if self.snapshot().and_then(|n| n.expanded) != Some(true) {
            self.dispatch_action("invoke", None)?;
        }
        Ok(())
    }

    fn Collapse(&self) -> WinResult<()> {
        if self.shared.open_select_key.load(Ordering::Acquire) == self.node_key {
            let _ = unsafe { EndMenu() };
            return Ok(());
        }
        if self.snapshot().and_then(|n| n.expanded) == Some(true) {
            self.dispatch_action("invoke", None)?;
        }
        Ok(())
    }

    fn ExpandCollapseState(&self) -> WinResult<ExpandCollapseState> {
        if self.shared.open_select_key.load(Ordering::Acquire) == self.node_key {
            return Ok(ExpandCollapseState(1));
        }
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
            self.dispatch_action("toggle", None)?;
        } else {
            self.dispatch_action("invoke", None)?;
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
            .snapshot()
            .and_then(|tree| tree.nodes.get(&self.node_key)?.parent_key);
        match parent_key {
            Some(pk) => self.node_provider(pk).cast(),
            None => self.root_provider().cast(),
        }
    }
}

impl IRangeValueProvider_Impl for BakeUiaNodeProvider_Impl {
    fn SetValue(&self, val: f64) -> WinResult<()> {
        self.dispatch_action("setValue", Some(format_uia_range_value(val)))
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
        Ok(self.snapshot().map_or(10.0, |n| uia_range_large_change(&n)))
    }

    fn SmallChange(&self) -> WinResult<f64> {
        Ok(self.snapshot().map_or(1.0, |n| uia_range_small_change(&n)))
    }
}

impl IValueProvider_Impl for BakeUiaNodeProvider_Impl {
    fn SetValue(&self, val: &windows_core::PCWSTR) -> WinResult<()> {
        let text = unsafe { val.to_string().unwrap_or_default() };
        self.dispatch_action("setValue", Some(text))
    }

    fn Value(&self) -> WinResult<BSTR> {
        // A password field's value is its mask: the tree never holds its text.
        let val = self.snapshot().map(|n| n.value).unwrap_or_default();
        Ok(BSTR::from(val.as_str()))
    }

    fn IsReadOnly(&self) -> WinResult<BOOL> {
        let ro = self.snapshot().is_some_and(|n| n.disabled);
        Ok(BOOL(if ro { 1 } else { 0 }))
    }
}

#[cfg(test)]
pub(super) fn test_root_provider(
    tree: FlattenedUiaTree,
    host_handle: DesktopHostHandle,
) -> IRawElementProviderFragmentRoot {
    let shared = Arc::new(WinA11yShared {
        hwnd: 0,
        content_y_offset: 0.0,
        scale_factor: 1.0,
        host_handle,
        open_select_key: Arc::new(AtomicU64::new(0)),
        tree: Mutex::new(Arc::new(tree)),
    });
    BakeUiaRootProvider::new(shared).into()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::a11y_windows::mapping::test_node;

    #[test]
    fn an_action_on_a_node_that_left_the_tree_says_that_it_is_not_available() {
        let (handle, commands) = DesktopHostHandle::new_for_test();
        let mut root = test_node(1, "generic");
        root.children.push(test_node(2, "button"));
        let shared = Arc::new(WinA11yShared {
            hwnd: 0,
            content_y_offset: 0.0,
            scale_factor: 1.0,
            host_handle: handle,
            open_select_key: Arc::new(AtomicU64::new(0)),
            tree: Mutex::new(Arc::new(FlattenedUiaTree::from_root(&root))),
        });
        let button: IInvokeProvider = BakeUiaNodeProvider { shared: shared.clone(), node_key: 2 }.into();
        let invoke = || unsafe { button.Invoke() }.map_err(|e| e.code().0 as u32);
        assert_eq!(invoke(), Ok(()));
        assert_eq!(commands.try_iter().count(), 1);

        // A modal opened: the client still holds the button.
        root.children.clear();
        *shared.tree.lock().unwrap() = Arc::new(FlattenedUiaTree::from_root(&root));
        assert_eq!(invoke(), Err(UIA_E_ELEMENTNOTAVAILABLE));
        assert_eq!(commands.try_iter().count(), 0);
    }
}
