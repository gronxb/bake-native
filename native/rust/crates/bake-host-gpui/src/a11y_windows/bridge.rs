//! Windows HWND `SetWindowSubclass` hook (`WM_GETOBJECT`), `WinA11yBridge` event sync, and
//! Windows COM provider integration tests.

#![allow(non_upper_case_globals)]

use std::ffi::c_void;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use gpui::Window;
use raw_window_handle::{HasWindowHandle, RawWindowHandle};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::System::Variant::VARIANT;
use windows::Win32::UI::Accessibility::{
    IRawElementProviderSimple, StructureChangeType_ChildrenInvalidated,
    UIA_AutomationFocusChangedEventId, UIA_ExpandCollapseExpandCollapseStatePropertyId,
    UIA_LiveRegionChangedEventId, UIA_PROPERTY_ID, UIA_RangeValueValuePropertyId,
    UIA_SelectionItemIsSelectedPropertyId, UIA_ToggleToggleStatePropertyId,
    UIA_ValueValuePropertyId, UiaClientsAreListening, UiaDisconnectProvider,
    UiaRaiseAutomationEvent, UiaRaiseAutomationPropertyChangedEvent,
    UiaRaiseStructureChangedEvent, UiaReturnRawElementProvider, UiaRootObjectId,
};
use windows::Win32::UI::Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass};
use windows::Win32::UI::WindowsAndMessaging::{WM_GETOBJECT, WM_NCDESTROY};
use windows_core::BSTR;

use super::providers::{BakeUiaNodeProvider, BakeUiaRootProvider, WinA11yShared};
use super::tree::{
    FlattenedUiaTree, UiaPropertyChange, diff_property_changes, has_structure_changed,
};
use crate::a11y::{A11yAnnouncement, DesktopA11yNode};
use crate::host::DesktopHostHandle;

const UIA_SUBCLASS_ID: usize = 0x4241_4B41; // "BAKA"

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
                    return UiaReturnRawElementProvider(hwnd, wparam, lparam, &data.root_provider);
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
    shared: Arc<WinA11yShared>,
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
        open_select_key: Arc<AtomicU64>,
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
        let shared = Arc::new(WinA11yShared {
            hwnd: hwnd_raw,
            content_y_offset,
            scale_factor: window.scale_factor(),
            host_handle,
            open_select_key,
            tree: Mutex::default(),
        });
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

    pub fn sync(&mut self, tree: Option<DesktopA11yNode>, announcements: &[A11yAnnouncement]) {
        let next_flat = tree
            .as_ref()
            .map(FlattenedUiaTree::from_root)
            .unwrap_or_default();
        let next_focused = next_flat.focused_key;

        let next_flat = Arc::new(next_flat);
        let prev_flat = {
            let Ok(mut current) = self.shared.tree.lock() else {
                return;
            };
            std::mem::replace(&mut *current, next_flat.clone())
        };

        let clients = unsafe { UiaClientsAreListening().as_bool() };
        if !clients {
            self.last_focused_key = next_focused;
            self.last_announcement_count = announcements.len();
            return;
        }

        // 1. Property-changed events on surviving nodes (value, toggle, expand, selection, range).
        let prop_changes = diff_property_changes(&prev_flat, &next_flat);

        for (key, change) in prop_changes {
            let (prop_id, old_v, new_v): (UIA_PROPERTY_ID, VARIANT, VARIANT) = match change {
                UiaPropertyChange::Value { old, new } => (
                    UIA_ValueValuePropertyId,
                    VARIANT::from(BSTR::from(old.as_str())),
                    VARIANT::from(BSTR::from(new.as_str())),
                ),
                UiaPropertyChange::ToggleState { old, new } => (
                    UIA_ToggleToggleStatePropertyId,
                    VARIANT::from(old),
                    VARIANT::from(new),
                ),
                UiaPropertyChange::ExpandCollapseState { old, new } => (
                    UIA_ExpandCollapseExpandCollapseStatePropertyId,
                    VARIANT::from(old),
                    VARIANT::from(new),
                ),
                UiaPropertyChange::IsSelected { old, new } => (
                    UIA_SelectionItemIsSelectedPropertyId,
                    VARIANT::from(old),
                    VARIANT::from(new),
                ),
                UiaPropertyChange::RangeValue { old, new } => (
                    UIA_RangeValueValuePropertyId,
                    VARIANT::from(old),
                    VARIANT::from(new),
                ),
            };
            let prov: IRawElementProviderSimple = BakeUiaNodeProvider {
                shared: self.shared.clone(),
                node_key: key,
            }
            .into();
            let _ =
                unsafe { UiaRaiseAutomationPropertyChangedEvent(&prov, prop_id, &old_v, &new_v) };
        }

        // 2. Structure change event if nodes were added/removed/reparented.
        if has_structure_changed(&prev_flat, &next_flat) {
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
                let _ = unsafe { UiaRaiseAutomationEvent(&prov, UIA_AutomationFocusChangedEventId) };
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
                    let _ = unsafe { UiaRaiseAutomationEvent(&prov, UIA_LiveRegionChangedEventId) };
                }
            }
            self.last_announcement_count = announcements.len();
        }
    }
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

#[cfg(test)]
mod tests {
    use bake_core::a11y::TriState;
    use bake_core::tags::Tag;
    use windows::Win32::UI::Accessibility::{
        ExpandCollapseState_Collapsed, IExpandCollapseProvider, IInvokeProvider,
        IRangeValueProvider, IRawElementProviderFragment, IRawElementProviderFragmentRoot,
        IRawElementProviderSimple, ISelectionItemProvider, IToggleProvider, IValueProvider,
        NavigateDirection_FirstChild, NavigateDirection_NextSibling, NavigateDirection_Parent,
        ToggleState_Off, ToggleState_On, UIA_AriaRolePropertyId, UIA_AutomationIdPropertyId,
        UIA_ControlTypePropertyId, UIA_ExpandCollapsePatternId, UIA_HeadingLevelPropertyId,
        UIA_HelpTextPropertyId, UIA_InvokePatternId, UIA_LandmarkTypePropertyId,
        UIA_LiveSettingPropertyId, UIA_NamePropertyId, UIA_RangeValuePatternId,
        UIA_SelectionItemPatternId, UIA_TogglePatternId, UIA_ValuePatternId,
    };
    use windows_core::Interface;

    use crate::a11y_windows::mapping::{
        UIA_LIVE_POLITE, UIA_MAIN_LANDMARK_TYPE, UIA_TEXT_CONTROL_TYPE, test_node, uia_toggle_state,
    };
    use crate::a11y_windows::providers::test_root_provider;
    use crate::a11y_windows::tree::FlattenedUiaTree;

    #[test]
    fn windows_com_providers_expose_tree_properties_and_dispatch_patterns() {
        let mut host = crate::host::BakeDesktopHost::new(390.0, 844.0, 1.0);
        let handle = host.host_handle();

        let mut root = test_node(1, "generic");
        let mut main = test_node(2, "main");
        main.test_id = "main-area".into();

        let mut heading = test_node(3, "heading");
        heading.label = "Accessibility".into();
        heading.heading_level = 2;

        let mut toggle_btn = test_node(4, "button");
        toggle_btn.label = "Bold".into();
        toggle_btn.test_id = "bold".into();
        toggle_btn.hint = "Toggles bold text".into();
        toggle_btn.pressed = Some(TriState::True);

        let mut disclosure = test_node(5, "button");
        disclosure.label = "More options".into();
        disclosure.test_id = "more".into();
        disclosure.expanded = Some(false);

        let mut slider = test_node(6, "slider");
        slider.label = "Volume".into();
        slider.test_id = "volume".into();
        slider.range_min = Some(0.0);
        slider.range_max = Some(10.0);
        slider.range_now = Some(4.0);

        let mut email = test_node(7, "textbox");
        email.label = "Email".into();
        email.test_id = "email".into();
        email.value = "a@b.c".into();
        email.focused = true;

        let mut tab = test_node(8, "tab");
        tab.label = "Two".into();
        tab.test_id = "tab-two".into();
        tab.selected = true;

        let mut status = test_node(9, "status");
        status.test_id = "status".into();
        status.live_region = Some("polite");

        main.children = vec![heading, toggle_btn, disclosure, slider, email, tab, status];
        root.children = vec![main];

        let root_prov: IRawElementProviderFragmentRoot =
            test_root_provider(FlattenedUiaTree::from_root(&root), handle);

        let var_str = |v: &windows::Win32::System::Variant::VARIANT| -> String {
            unsafe { v.Anonymous.Anonymous.Anonymous.bstrVal.to_string() }
        };

        unsafe {
            let root_frag: IRawElementProviderFragment = root_prov.cast().unwrap();
            let main_frag = root_frag.Navigate(NavigateDirection_FirstChild).unwrap();
            let main_simple: IRawElementProviderSimple = main_frag.cast().unwrap();
            assert_eq!(
                i32::try_from(
                    &main_simple
                        .GetPropertyValue(UIA_LandmarkTypePropertyId)
                        .unwrap()
                )
                .unwrap(),
                UIA_MAIN_LANDMARK_TYPE
            );
            assert_eq!(
                var_str(
                    &main_simple
                        .GetPropertyValue(UIA_AutomationIdPropertyId)
                        .unwrap()
                ),
                "main-area"
            );

            let h_frag = main_frag.Navigate(NavigateDirection_FirstChild).unwrap();
            let h_simple: IRawElementProviderSimple = h_frag.cast().unwrap();
            assert_eq!(
                i32::try_from(
                    &h_simple
                        .GetPropertyValue(UIA_ControlTypePropertyId)
                        .unwrap()
                )
                .unwrap(),
                UIA_TEXT_CONTROL_TYPE
            );
            assert_eq!(
                i32::try_from(
                    &h_simple
                        .GetPropertyValue(UIA_HeadingLevelPropertyId)
                        .unwrap()
                )
                .unwrap(),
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

            let back_to_main = h_frag.Navigate(NavigateDirection_Parent).unwrap();
            let back_simple: IRawElementProviderSimple = back_to_main.cast().unwrap();
            assert_eq!(
                var_str(
                    &back_simple
                        .GetPropertyValue(UIA_AutomationIdPropertyId)
                        .unwrap()
                ),
                "main-area"
            );

            let bold_frag = h_frag.Navigate(NavigateDirection_NextSibling).unwrap();
            let bold_simple: IRawElementProviderSimple = bold_frag.cast().unwrap();
            assert_eq!(
                var_str(
                    &bold_simple
                        .GetPropertyValue(UIA_HelpTextPropertyId)
                        .unwrap()
                ),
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
                var_str(
                    &focused_simple
                        .GetPropertyValue(UIA_AutomationIdPropertyId)
                        .unwrap()
                ),
                "email"
            );

            let tab_frag = email_frag.Navigate(NavigateDirection_NextSibling).unwrap();
            let tab_simple: IRawElementProviderSimple = tab_frag.cast().unwrap();
            let sel: ISelectionItemProvider = tab_simple
                .GetPatternProvider(UIA_SelectionItemPatternId)
                .unwrap()
                .cast()
                .unwrap();
            assert!(sel.IsSelected().unwrap().as_bool());
            sel.Select().unwrap();

            let status_frag = tab_frag.Navigate(NavigateDirection_NextSibling).unwrap();
            let status_simple: IRawElementProviderSimple = status_frag.cast().unwrap();
            assert_eq!(
                i32::try_from(
                    &status_simple
                        .GetPropertyValue(UIA_LiveSettingPropertyId)
                        .unwrap()
                )
                .unwrap(),
                UIA_LIVE_POLITE
            );

            assert!(host.has_pending_host_commands());
            let (_drained, should_quit) = host.drain_host_commands();
            assert!(!should_quit);
        }
    }

    #[test]
    fn windows_com_patterns_mutate_live_bake_core_document() {
        let mut host = crate::host::BakeDesktopHost::new(390.0, 844.0, 1.0);
        let js = format!(
            r#"
            var root = __bn.root();
            var cb = __bn.createCustom({checkbox});
            __bn.attr(cb, "aria-label", "Remember me");
            __bn.attr(cb, "data-testid", "remember");
            __bn.insert(root, cb, null);

            var slider = __bn.create({view});
            __bn.attr(slider, "role", "slider");
            __bn.attr(slider, "tabindex", "0");
            __bn.attr(slider, "aria-label", "Volume");
            __bn.attr(slider, "aria-valuemin", "0");
            __bn.attr(slider, "aria-valuemax", "10");
            __bn.attr(slider, "aria-valuenow", "4");
            __bn.attr(slider, "data-testid", "volume");
            __bn.handlers(slider, {keys});
            __bn.insert(root, slider, null);

            var email = __bn.create({input});
            __bn.attr(email, "type", "text");
            __bn.attr(email, "aria-label", "Email");
            __bn.attr(email, "data-testid", "email");
            __bn.insert(root, email, null);

            var value = 4;
            globalThis.__bnDispatch = function(key, type, payload, extra) {{
                if (type !== "keydown" || key !== __bn.key(slider)) return 0;
                if (extra.key === "ArrowRight") value = Math.min(10, value + 1);
                else if (extra.key === "ArrowLeft") value = Math.max(0, value - 1);
                else if (extra.key === "Home") value = 0;
                else if (extra.key === "End") value = 10;
                else return 0;
                __bn.attr(slider, "aria-valuenow", String(value));
                __bn.commit();
                return 1;
            }};
            __bn.commit();
            "#,
            checkbox = bake_core::custom_view::CUSTOM_TYPE_CHECKBOX,
            view = Tag::View as u32,
            input = Tag::TextInput as u32,
            keys = bake_core::style_keys::HANDLER_KEY,
        );
        host.boot_hermes_and_eval(js.as_bytes(), "uia_patterns.js").expect("eval");

        let tree = host.a11y_tree().expect("live a11y tree");
        let root_prov: IRawElementProviderFragmentRoot =
            test_root_provider(FlattenedUiaTree::from_root(&tree), host.host_handle());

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
