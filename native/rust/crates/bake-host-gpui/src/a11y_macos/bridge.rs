//! `GPUIView` `NSAccessibility` container installation, `MacA11yBridge` lifecycle/notifications,
//! and macOS live `BakeA11yElement` integration tests.

use std::cell::RefCell;
use std::ffi::c_void;
use std::rc::Weak;
use std::sync::{Arc, Mutex, Once};

use gpui::Window;
use objc::runtime::{BOOL, NO, Object, Sel};
use objc::{class, msg_send, sel, sel_impl};
use raw_window_handle::{HasWindowHandle, RawWindowHandle};

use super::element::AxElementCache;
use super::mapping::point_in_frame;
use super::objc_ffi::{
    AxElementData, MainThreadA11yHost, NSPoint, ViewA11yState, class_addMethod, ns_string,
    object_getClass, register_main_thread_host, registry, screen_point_to_view_top_left,
    sync_view_state, unregister_main_thread_host,
};
use crate::a11y::{A11yAnnouncement, DesktopA11yNode};
use crate::host::{BakeDesktopHost, DesktopHostHandle};

extern "C" fn view_is_a11y_element(_this: &Object, _sel: Sel) -> BOOL {
    NO
}

extern "C" fn view_ax_role(_this: &Object, _sel: Sel) -> *mut Object {
    unsafe { ns_string("AXGroup") }
}

extern "C" fn view_ax_children(this: &Object, _sel: Sel) -> *mut Object {
    unsafe {
        let key = this as *const Object as usize;
        let state = registry().lock().ok().and_then(|m| m.get(&key).cloned());
        let Some(state) = state else {
            return msg_send![class!(NSArray), array];
        };
        let Ok(mut st) = state.lock() else {
            return msg_send![class!(NSArray), array];
        };
        st.ensure_elements();
        if st.elements.roots.is_empty() {
            return msg_send![class!(NSArray), array];
        }
        let ptrs: Vec<*mut Object> = st.elements.roots.iter().map(|&p| p as *mut Object).collect();
        msg_send![class!(NSArray), arrayWithObjects: ptrs.as_ptr() count: ptrs.len()]
    }
}

extern "C" fn view_ax_focused_element(this: &Object, _sel: Sel) -> *mut Object {
    unsafe {
        let key = this as *const Object as usize;
        let state = registry().lock().ok().and_then(|m| m.get(&key).cloned());
        if let Some(state) = state {
            if let Ok(mut st) = state.lock() {
                st.ensure_elements();
                if st.elements.focused != 0 {
                    return st.elements.focused as *mut Object;
                }
            }
        }
        this as *const Object as *mut Object
    }
}

extern "C" fn view_ax_hit_test(this: &Object, _sel: Sel, pt: NSPoint) -> *mut Object {
    unsafe {
        let key = this as *const Object as usize;
        let state = registry().lock().ok().and_then(|m| m.get(&key).cloned());
        // The elements answer for themselves once the view's lock is let go: they take it too.
        let roots = state.and_then(|state| {
            let mut st = state.lock().ok()?;
            st.ensure_elements();
            Some(st.elements.roots.clone())
        });
        if let (Some(roots), Some((vx, vy))) = (
            roots,
            screen_point_to_view_top_left(this as *const Object as *mut Object, pt),
        ) {
            for &root_ptr in roots.iter().rev() {
                let raw: *mut c_void = *(*(root_ptr as *const Object)).get_ivar("_data");
                if raw.is_null() {
                    continue;
                }
                let inside = point_in_frame(vx, vy, (*(raw as *const AxElementData)).frame);
                if inside {
                    let hit: *mut Object =
                        msg_send![root_ptr as *mut Object, accessibilityHitTest: pt];
                    if !hit.is_null() {
                        return hit;
                    }
                }
            }
        }
        this as *const Object as *mut Object
    }
}

unsafe fn install_gpui_view_a11y_methods(ns_view: *mut Object) {
    static INSTALL: Once = Once::new();
    INSTALL.call_once(|| {
        let cls = object_getClass(ns_view);
        if cls.is_null() {
            return;
        }
        let _ = class_addMethod(
            cls,
            sel!(isAccessibilityElement),
            view_is_a11y_element as *const c_void,
            c"c@:".as_ptr(),
        );
        let _ = class_addMethod(
            cls,
            sel!(accessibilityRole),
            view_ax_role as *const c_void,
            c"@@:".as_ptr(),
        );
        let _ = class_addMethod(
            cls,
            sel!(accessibilityChildren),
            view_ax_children as *const c_void,
            c"@@:".as_ptr(),
        );
        let _ = class_addMethod(
            cls,
            sel!(accessibilityFocusedUIElement),
            view_ax_focused_element as *const c_void,
            c"@@:".as_ptr(),
        );
        let _ = class_addMethod(
            cls,
            sel!(accessibilityHitTest:),
            view_ax_hit_test as *const c_void,
            c"@@:{CGPoint=dd}".as_ptr(),
        );
    });
}

pub struct MacA11yBridge {
    ns_view: usize,
    state: Arc<Mutex<ViewA11yState>>,
}

impl MacA11yBridge {
    pub fn attach(
        window: &Window,
        host_handle: DesktopHostHandle,
        host: Weak<RefCell<BakeDesktopHost>>,
        content_y_offset: f32,
        show_titlebar: bool,
    ) -> Option<Self> {
        let Ok(wh) = HasWindowHandle::window_handle(window) else {
            return None;
        };
        let RawWindowHandle::AppKit(h) = wh.as_raw() else {
            return None;
        };
        let ns_view = h.ns_view.as_ptr() as *mut Object;
        if ns_view.is_null() {
            return None;
        }
        unsafe { install_gpui_view_a11y_methods(ns_view) };
        let key = ns_view as usize;
        let state = Arc::new(Mutex::new(ViewA11yState {
            ns_view: key,
            content_y_offset,
            host_handle,
            tree: None,
            elements: AxElementCache::default(),
            dirty: true,
            last_focused_key: None,
            last_announcement_count: 0,
        }));
        if let Ok(mut reg) = registry().lock() {
            reg.insert(key, state.clone());
        }
        register_main_thread_host(
            key,
            MainThreadA11yHost {
                host,
                content_y_offset,
                show_titlebar,
                post_notifications: true,
            },
        );
        Some(Self {
            ns_view: key,
            state,
        })
    }

    pub fn sync(
        &mut self,
        tree: Option<DesktopA11yNode>,
        announcements: &[A11yAnnouncement],
    ) {
        sync_view_state(self.ns_view, &self.state, tree, announcements, false, true);
    }
}

impl Drop for MacA11yBridge {
    fn drop(&mut self) {
        unregister_main_thread_host(self.ns_view);
        if let Ok(mut reg) = registry().lock() {
            reg.remove(&self.ns_view);
        }
    }
}

#[cfg(test)]
mod tests {
    use std::ffi::{CStr, c_char};

    use bake_core::a11y::TriState;
    use bake_core::tags::Tag;
    use objc::rc::autoreleasepool;
    use objc::runtime::{BOOL, NO, Object, YES};
    use objc::{class, msg_send, sel, sel_impl};

    use super::*;
    use crate::a11y_macos::mapping::test_node;

    /// The elements of a tree outside any view.
    struct TestAxTree {
        cache: AxElementCache,
        roots: Vec<usize>,
        focused: usize,
    }

    impl TestAxTree {
        fn build(tree: &DesktopA11yNode, host_handle: &DesktopHostHandle) -> Self {
            let mut built = Self { cache: AxElementCache::default(), roots: Vec::new(), focused: 0 };
            built.update(tree, host_handle);
            built
        }

        /// The same elements, now for `tree`.
        fn update(&mut self, tree: &DesktopA11yNode, host_handle: &DesktopHostHandle) {
            unsafe { self.cache.rebuild(Some(tree), 0, 0.0, host_handle) };
            self.roots = self.cache.roots.clone();
            self.focused = self.cache.focused;
        }
    }

    unsafe fn ns_str_to_option(obj: *mut Object) -> Option<String> {
        if obj.is_null() {
            return None;
        }
        let is_str: BOOL = msg_send![obj, isKindOfClass: class!(NSString)];
        assert_eq!(is_str, YES, "expected NSString");
        let utf8: *const c_char = msg_send![obj, UTF8String];
        if utf8.is_null() {
            None
        } else {
            Some(CStr::from_ptr(utf8).to_string_lossy().into_owned())
        }
    }

    unsafe fn ns_num_i64(obj: *mut Object) -> i64 {
        assert!(!obj.is_null(), "expected non-null NSNumber");
        let is_num: BOOL = msg_send![obj, isKindOfClass: class!(NSNumber)];
        assert_eq!(is_num, YES, "expected NSNumber");
        msg_send![obj, longLongValue]
    }

    unsafe fn ns_num_f64(obj: *mut Object) -> f64 {
        assert!(!obj.is_null(), "expected non-null NSNumber");
        let is_num: BOOL = msg_send![obj, isKindOfClass: class!(NSNumber)];
        assert_eq!(is_num, YES, "expected NSNumber");
        msg_send![obj, doubleValue]
    }

    unsafe fn ns_array_objects(arr: *mut Object) -> Vec<*mut Object> {
        if arr.is_null() {
            return Vec::new();
        }
        let count: usize = msg_send![arr, count];
        let mut out = Vec::with_capacity(count);
        for idx in 0..count {
            let item: *mut Object = msg_send![arr, objectAtIndex: idx];
            out.push(item);
        }
        out
    }

    #[test]
    fn macos_nsaccessibility_elements_expose_tree_properties_and_dispatch_actions() {
        autoreleasepool(|| {
            let mut host = crate::host::BakeDesktopHost::new(390.0, 844.0, 1.0);
            let handle = host.host_handle();

            let mut root = test_node(1, "generic");
            let mut anon_wrapper = test_node(2, "generic");

            let mut main = test_node(3, "main");
            main.test_id = "main-area".into();

            let mut heading = test_node(4, "heading");
            heading.label = "Accessibility".into();
            heading.test_id = "page-heading".into();
            heading.heading_level = 2;
            let mut heading_text = test_node(5, "text");
            heading_text.label = "Accessibility".into();
            heading.children.push(heading_text);

            let mut toggle_btn = test_node(6, "button");
            toggle_btn.label = "Bold".into();
            toggle_btn.test_id = "bold".into();
            toggle_btn.hint = "Toggles bold text".into();
            toggle_btn.pressed = Some(TriState::True);

            let mut disclosure = test_node(7, "button");
            disclosure.label = "Model".into();
            disclosure.test_id = "model-btn".into();
            disclosure.expanded = Some(false);
            disclosure.has_popup = Some("dialog".into());

            let mut switch = test_node(8, "switch");
            switch.label = "Fast mode".into();
            switch.test_id = "fast-toggle".into();
            switch.checked = Some(true);

            let mut search = test_node(9, "searchbox");
            search.label = "Search threads".into();
            search.test_id = "thread-search".into();
            search.value = "relay".into();
            search.focused = true;
            search.required = true;

            let mut slider = test_node(10, "slider");
            slider.label = "Volume".into();
            slider.test_id = "volume".into();
            slider.range_min = Some(0.0);
            slider.range_max = Some(10.0);
            slider.range_now = Some(4.0);
            slider.value_text = "40 percent".into();

            let mut tablist = test_node(11, "tablist");
            tablist.test_id = "tabs".into();
            let mut tab = test_node(12, "tab");
            tab.label = "Chat".into();
            tab.test_id = "tab-chat".into();
            tab.selected = true;
            tablist.children.push(tab);

            let mut dialog = test_node(13, "dialog");
            dialog.label = "Choose model".into();
            dialog.test_id = "model-dialog".into();
            dialog.modal = true;

            let mut status = test_node(14, "status");
            status.test_id = "conn-status".into();
            status.live_region = Some("polite");

            let mut toolbar = test_node(15, "toolbar");
            toolbar.test_id = "control-rail".into();

            main.children = vec![
                heading,
                toggle_btn,
                disclosure,
                switch,
                search,
                slider,
                tablist,
                dialog,
                status,
                toolbar,
            ];
            anon_wrapper.children.push(main);
            root.children.push(anon_wrapper);

            let ax_tree = TestAxTree::build(&root, &handle);
            assert_eq!(ax_tree.roots.len(), 1);
            assert_ne!(ax_tree.focused, 0);

            unsafe {
                let main_el = ax_tree.roots[0] as *mut Object;
                let is_el: BOOL = msg_send![main_el, isAccessibilityElement];
                assert_eq!(is_el, YES);
                assert_eq!(
                    ns_str_to_option(msg_send![main_el, accessibilityRole]).as_deref(),
                    Some("AXGroup")
                );
                assert_eq!(
                    ns_str_to_option(msg_send![main_el, accessibilitySubrole]).as_deref(),
                    Some("AXLandmarkMain")
                );
                assert_eq!(
                    ns_str_to_option(msg_send![main_el, accessibilityIdentifier]).as_deref(),
                    Some("main-area")
                );

                let children = ns_array_objects(msg_send![main_el, accessibilityChildren]);
                assert_eq!(children.len(), 10);

                let h_el = children[0];
                assert_eq!(
                    ns_str_to_option(msg_send![h_el, accessibilityRole]).as_deref(),
                    Some("AXHeading")
                );
                assert_eq!(
                    ns_str_to_option(msg_send![h_el, accessibilityTitle]).as_deref(),
                    Some("Accessibility")
                );
                assert_eq!(
                    ns_str_to_option(msg_send![h_el, accessibilityIdentifier]).as_deref(),
                    Some("page-heading")
                );
                assert_eq!(ns_num_i64(msg_send![h_el, accessibilityValue]), 2);
                assert!(ns_array_objects(msg_send![h_el, accessibilityChildren]).is_empty());
                let h_parent: *mut Object = msg_send![h_el, accessibilityParent];
                assert_eq!(h_parent, main_el);

                let bold_el = children[1];
                assert_eq!(
                    ns_str_to_option(msg_send![bold_el, accessibilityRole]).as_deref(),
                    Some("AXButton")
                );
                // A toggle button is a button on every platform: it says it toggles, and that it is on.
                assert_eq!(ns_str_to_option(msg_send![bold_el, accessibilitySubrole]), None);
                assert_eq!(
                    ns_str_to_option(msg_send![bold_el, accessibilityRoleDescription]).as_deref(),
                    Some("toggle button")
                );
                let bold_selected: BOOL = msg_send![bold_el, isAccessibilitySelected];
                assert_eq!(bold_selected, YES);
                assert_eq!(
                    ns_str_to_option(msg_send![h_el, accessibilityRoleDescription]).as_deref(),
                    Some("heading")
                );
                assert_eq!(
                    ns_str_to_option(msg_send![bold_el, accessibilityHelp]).as_deref(),
                    Some("Toggles bold text")
                );
                assert_eq!(ns_num_i64(msg_send![bold_el, accessibilityValue]), 1);
                let pressed: BOOL = msg_send![bold_el, accessibilityPerformPress];
                assert_eq!(pressed, YES);

                let disc_el = children[2];
                let disc_expanded: BOOL = msg_send![disc_el, isAccessibilityExpanded];
                assert_eq!(disc_expanded, NO);
                let shown: BOOL = msg_send![disc_el, accessibilityPerformShowMenu];
                assert_eq!(shown, YES);

                let sw_el = children[3];
                assert_eq!(
                    ns_str_to_option(msg_send![sw_el, accessibilityRole]).as_deref(),
                    Some("AXCheckBox")
                );
                assert_eq!(
                    ns_str_to_option(msg_send![sw_el, accessibilitySubrole]).as_deref(),
                    Some("AXSwitch")
                );
                assert_eq!(ns_num_i64(msg_send![sw_el, accessibilityValue]), 1);

                let search_el = children[4];
                assert_eq!(search_el as usize, ax_tree.focused);
                assert_eq!(
                    ns_str_to_option(msg_send![search_el, accessibilityRole]).as_deref(),
                    Some("AXTextField")
                );
                assert_eq!(
                    ns_str_to_option(msg_send![search_el, accessibilitySubrole]).as_deref(),
                    Some("AXSearchField")
                );
                assert_eq!(
                    ns_str_to_option(msg_send![search_el, accessibilityValue]).as_deref(),
                    Some("relay")
                );
                let search_focused: BOOL = msg_send![search_el, isAccessibilityFocused];
                let search_required: BOOL = msg_send![search_el, isAccessibilityRequired];
                assert_eq!(search_focused, YES);
                assert_eq!(search_required, YES);
                let next_q = ns_string("codex");
                let _: () = msg_send![search_el, setAccessibilityValue: next_q];

                let slider_el = children[5];
                assert_eq!(
                    ns_str_to_option(msg_send![slider_el, accessibilityRole]).as_deref(),
                    Some("AXSlider")
                );
                assert_eq!(ns_num_f64(msg_send![slider_el, accessibilityMinValue]), 0.0);
                assert_eq!(ns_num_f64(msg_send![slider_el, accessibilityMaxValue]), 10.0);
                assert_eq!(ns_num_f64(msg_send![slider_el, accessibilityValue]), 4.0);
                assert_eq!(
                    ns_str_to_option(msg_send![slider_el, accessibilityValueDescription]).as_deref(),
                    Some("40 percent")
                );
                let inc_ok: BOOL = msg_send![slider_el, accessibilityPerformIncrement];
                assert_eq!(inc_ok, YES);
                let dec_ok: BOOL = msg_send![slider_el, accessibilityPerformDecrement];
                assert_eq!(dec_ok, YES);
                let num_val: *mut Object = msg_send![class!(NSNumber), numberWithDouble: 8.0f64];
                let _: () = msg_send![slider_el, setAccessibilityValue: num_val];

                let tablist_el = children[6];
                assert_eq!(
                    ns_str_to_option(msg_send![tablist_el, accessibilityRole]).as_deref(),
                    Some("AXTabGroup")
                );
                let tab_children = ns_array_objects(msg_send![tablist_el, accessibilityChildren]);
                assert_eq!(tab_children.len(), 1);
                let tab_el = tab_children[0];
                assert_eq!(
                    ns_str_to_option(msg_send![tab_el, accessibilityRole]).as_deref(),
                    Some("AXRadioButton")
                );
                assert_eq!(
                    ns_str_to_option(msg_send![tab_el, accessibilitySubrole]).as_deref(),
                    Some("AXTabButton")
                );
                let tab_selected: BOOL = msg_send![tab_el, isAccessibilitySelected];
                assert_eq!(tab_selected, YES);

                let dialog_el = children[7];
                assert_eq!(
                    ns_str_to_option(msg_send![dialog_el, accessibilitySubrole]).as_deref(),
                    Some("AXDialog")
                );
                let dialog_modal: BOOL = msg_send![dialog_el, isAccessibilityModal];
                assert_eq!(dialog_modal, YES);

                let status_el = children[8];
                assert_eq!(
                    ns_str_to_option(msg_send![status_el, accessibilitySubrole]).as_deref(),
                    Some("AXApplicationStatus")
                );

                let toolbar_el = children[9];
                assert_eq!(
                    ns_str_to_option(msg_send![toolbar_el, accessibilityRole]).as_deref(),
                    Some("AXToolbar")
                );
            }

            assert!(host.has_pending_host_commands());
            let (_drained, should_quit) = host.drain_host_commands();
            assert!(!should_quit);
        });
    }

    /// The frame an element answers with, as the view shows it (no window in a test).
    unsafe fn stored_frame(element: usize) -> bake_core::style::Frame {
        let raw: *mut c_void = *(*(element as *const Object)).get_ivar("_data");
        assert!(!raw.is_null(), "a live element has data");
        (*(raw as *const AxElementData)).frame
    }

    unsafe fn action_names(element: usize) -> Vec<String> {
        ns_array_objects(msg_send![element as *mut Object, accessibilityActionNames])
            .into_iter()
            .filter_map(|name| ns_str_to_option(name))
            .collect()
    }

    unsafe fn perform(element: usize, action: &str) {
        let _: () = msg_send![element as *mut Object, accessibilityPerformAction: ns_string(action)];
    }

    #[test]
    fn a_select_is_a_pop_up_button_whose_value_cannot_be_typed() {
        autoreleasepool(|| {
            let host = crate::host::BakeDesktopHost::new(390.0, 844.0, 1.0);
            let handle = host.host_handle();
            let mut root = test_node(1, "generic");
            let mut select = test_node(2, "combobox");
            select.options = vec!["Small".into(), "Medium".into()];
            root.children = vec![select, test_node(3, "textbox")];
            let ax = TestAxTree::build(&root, &handle);
            let (select, field) = (ax.cache.element_of(2), ax.cache.element_of(3));
            unsafe {
                assert_eq!(
                    ns_str_to_option(msg_send![select as *mut Object, accessibilityRole]).as_deref(),
                    Some("AXPopUpButton")
                );
                let typed: BOOL = msg_send![select as *mut Object, respondsToSelector: sel!(setAccessibilityValue:)];
                assert_eq!(typed, NO, "AppKit reads a value without a setter as one that cannot be set");
                let typed: BOOL = msg_send![field as *mut Object, respondsToSelector: sel!(setAccessibilityValue:)];
                assert_eq!(typed, YES, "a text field still takes text");
                let pressable: BOOL = msg_send![select as *mut Object, respondsToSelector: sel!(accessibilityPerformPress)];
                assert_eq!(pressable, YES);
            }
        });
    }

    #[test]
    fn an_element_stays_the_same_object_and_answers_with_the_latest_tree() {
        autoreleasepool(|| {
            let mut host = crate::host::BakeDesktopHost::new(390.0, 844.0, 1.0);
            let button = unsafe {
                let root = host.doc.root;
                host.doc.set_stylesheet("page.css", "#gap { height: 300px } #tall { height: 2000px }");
                for id in ["gap", "tall"] {
                    let filler = host.doc.create_node(Tag::Div);
                    host.doc.set_attr(filler, "id", Some(id));
                    host.doc.insert_node(root, filler, std::ptr::null_mut());
                }
                let button = host.doc.create_node(Tag::Button);
                host.doc.set_attr(button, "aria-label", Some("Save"));
                host.doc.set_attr(button, "data-testid", Some("save"));
                host.doc.insert_node(root, button, std::ptr::null_mut());
                button
            };
            host.commit_current();
            let handle = host.host_handle();
            let tree = host.a11y_tree().expect("live a11y tree");
            let save_key = tree.find_by_test_id("save").expect("the button").node_key;
            let gap_key = tree.find_by_test_id("gap").expect("the gap").node_key;
            let mut ax = TestAxTree::build(&tree, &handle);

            // The page scrolls, so it is an element a client can scroll, with the page under it.
            assert_eq!(ax.roots.len(), 1);
            let page = ax.roots[0];
            assert_eq!(page, ax.cache.element_of(tree.node_key));
            let (save, gap) = (ax.cache.element_of(save_key), ax.cache.element_of(gap_key));
            assert!(save != 0 && gap != 0);
            unsafe {
                assert_eq!(
                    action_names(page),
                    ["AXPress", "AXShowMenu", "AXScrollUpByPage", "AXScrollDownByPage", "AXScrollToVisible"]
                );
                assert_eq!(action_names(save), ["AXPress", "AXShowMenu", "AXScrollToVisible"]);
                assert!(stored_frame(save).y > 844.0, "the button starts below the window");

                // Asked to show itself, the element tells the host, and then says where it is now.
                perform(save, "AXScrollToVisible");
            }
            assert_eq!(host.drain_host_commands().0, 1);
            ax.update(&host.a11y_tree().expect("scrolled tree"), &handle);
            assert_eq!(ax.cache.element_of(save_key), save, "the same element stands for the button");
            assert_eq!(ax.roots, [page], "and the same one for the page");
            let shown = unsafe { stored_frame(save) };
            assert!(shown.y >= 0.0 && shown.y + shown.h <= 844.0, "in the window: {shown:?}");

            // A page step on the page's element scrolls the page back.
            let scrolled = unsafe { (*host.doc.root).scroll_y };
            unsafe { perform(page, "AXScrollUpByPage") };
            assert_eq!(host.drain_host_commands().0, 1);
            assert!(unsafe { (*host.doc.root).scroll_y } < scrolled);

            // An action an element does not know reaches nobody.
            unsafe { perform(save, "AXNoSuchAction") };
            assert_eq!(host.drain_host_commands().0, 0);

            // A node that goes takes its element with it; the others stay who they were.
            unsafe { host.doc.remove_node(host.doc.root, button) };
            host.commit_current();
            ax.update(&host.a11y_tree().expect("tree without the button"), &handle);
            assert_eq!(ax.cache.element_of(save_key), 0);
            assert_eq!(ax.cache.element_of(gap_key), gap);
            assert_eq!(ax.roots, [page]);
            unsafe {
                let children = ns_array_objects(msg_send![page as *mut Object, accessibilityChildren]);
                assert!(children.iter().all(|&child| child as usize != save));
                assert!(children.iter().any(|&child| child as usize == gap));
            }
        });
    }

    #[test]
    fn a_text_field_element_answers_the_text_attributes_and_a_button_has_none() {
        use crate::a11y_macos::objc_ffi::NSRange;
        autoreleasepool(|| {
            let mut host = crate::host::BakeDesktopHost::new(390.0, 844.0, 1.0);
            unsafe {
                let root = host.doc.root;
                let field = host.doc.create_node(Tag::Input);
                host.doc.set_attr(field, "type", Some("text"));
                host.doc.set_attr(field, "data-testid", Some("city"));
                host.doc.set_attr(field, "value", Some("Seoul"));
                host.doc.insert_node(root, field, std::ptr::null_mut());
                let button = host.doc.create_node(Tag::Button);
                host.doc.set_attr(button, "data-testid", Some("save"));
                host.doc.insert_node(root, button, std::ptr::null_mut());
            }
            host.commit_current();
            let handle = host.host_handle();
            let tree = host.a11y_tree().expect("live a11y tree");
            let city_key = tree.find_by_test_id("city").expect("the field").node_key;
            let save_key = tree.find_by_test_id("save").expect("the button").node_key;
            let ax = TestAxTree::build(&tree, &handle);
            let (city, save) = (ax.cache.element_of(city_key), ax.cache.element_of(save_key));
            unsafe {
                let responds = |element: usize, selector: Sel| -> bool {
                    let yes: BOOL = msg_send![element as *mut Object, respondsToSelector: selector];
                    yes == YES
                };
                for selector in [
                    sel!(accessibilityNumberOfCharacters),
                    sel!(accessibilitySelectedTextRange),
                    sel!(setAccessibilitySelectedTextRange:),
                    sel!(accessibilitySelectedText),
                    sel!(setAccessibilitySelectedText:),
                ] {
                    assert!(responds(city, selector), "the field answers {selector:?}");
                    assert!(!responds(save, selector), "the button does not {selector:?}");
                }
                let count: isize = msg_send![city as *mut Object, accessibilityNumberOfCharacters];
                assert_eq!(count, 5);

                // Setting the selection and the selected text goes to the host, in that order.
                let all = NSRange { location: 0, length: 5 };
                let city = city as *mut Object;
                let _: () = msg_send![city, setAccessibilitySelectedTextRange: all];
                let _: () = msg_send![city, setAccessibilitySelectedText: ns_string("Busan")];
            }
            assert_eq!(host.drain_host_commands().0, 2);
            let after = host.a11y_tree().expect("edited tree");
            let city = after.find_by_test_id("city").expect("the field");
            assert_eq!(city.value, "Busan");
            assert_eq!(city.text_selection, Some((5, 5)));
        });
    }

    #[test]
    fn macos_nsaccessibility_actions_mutate_live_bake_core_document() {
        autoreleasepool(|| {
            let mut host = crate::host::BakeDesktopHost::new(390.0, 844.0, 1.0);
            unsafe {
                let root = host.doc.root;

                let cb = host.doc.create_node(Tag::Input);
                host.doc.set_attr(cb, "type", Some("checkbox"));
                host.doc.set_attr(cb, "aria-label", Some("Remember me"));
                host.doc.set_attr(cb, "data-testid", Some("remember"));
                host.doc.insert_node(root, cb, std::ptr::null_mut());

                let sw = host.doc.create_node(Tag::Switch);
                host.doc.set_attr(sw, "aria-label", Some("Fast mode"));
                host.doc.set_attr(sw, "data-testid", Some("fast-switch"));
                host.doc.insert_node(root, sw, std::ptr::null_mut());

                let slider = host.doc.create_node(Tag::Input);
                host.doc.set_attr(slider, "type", Some("range"));
                host.doc.set_attr(slider, "aria-label", Some("Volume"));
                host.doc.set_attr(slider, "min", Some("0"));
                host.doc.set_attr(slider, "max", Some("10"));
                host.doc.set_attr(slider, "value", Some("4"));
                host.doc.set_attr(slider, "data-testid", Some("volume"));
                host.doc.insert_node(root, slider, std::ptr::null_mut());

                let search = host.doc.create_node(Tag::Input);
                host.doc.set_attr(search, "type", Some("search"));
                host.doc.set_attr(search, "aria-label", Some("Search"));
                host.doc.set_attr(search, "data-testid", Some("search"));
                host.doc.insert_node(root, search, std::ptr::null_mut());

                let email = host.doc.create_node(Tag::Input);
                host.doc.set_attr(email, "type", Some("text"));
                host.doc.set_attr(email, "aria-label", Some("Email"));
                host.doc.set_attr(email, "data-testid", Some("email"));
                host.doc.insert_node(root, email, std::ptr::null_mut());
            }
            host.commit_current();

            let tree = host.a11y_tree().expect("live a11y tree");
            let ax_tree = TestAxTree::build(&tree, &host.host_handle());
            assert_eq!(ax_tree.roots.len(), 5);

            unsafe {
                let cb_el = ax_tree.roots[0] as *mut Object;
                assert_eq!(
                    ns_str_to_option(msg_send![cb_el, accessibilityRole]).as_deref(),
                    Some("AXCheckBox")
                );
                assert_eq!(
                    ns_str_to_option(msg_send![cb_el, accessibilityIdentifier]).as_deref(),
                    Some("remember")
                );
                assert_eq!(ns_num_i64(msg_send![cb_el, accessibilityValue]), 0);
                let cb_ok: BOOL = msg_send![cb_el, accessibilityPerformPress];
                assert_eq!(cb_ok, YES);

                let sw_el = ax_tree.roots[1] as *mut Object;
                assert_eq!(
                    ns_str_to_option(msg_send![sw_el, accessibilityRole]).as_deref(),
                    Some("AXCheckBox")
                );
                assert_eq!(
                    ns_str_to_option(msg_send![sw_el, accessibilitySubrole]).as_deref(),
                    Some("AXSwitch")
                );
                assert_eq!(ns_num_i64(msg_send![sw_el, accessibilityValue]), 0);
                let sw_ok: BOOL = msg_send![sw_el, accessibilityPerformPress];
                assert_eq!(sw_ok, YES);

                let slider_el = ax_tree.roots[2] as *mut Object;
                assert_eq!(
                    ns_str_to_option(msg_send![slider_el, accessibilityRole]).as_deref(),
                    Some("AXSlider")
                );
                assert_eq!(ns_num_f64(msg_send![slider_el, accessibilityValue]), 4.0);
                let seven: *mut Object = msg_send![class!(NSNumber), numberWithDouble: 7.0f64];
                let _: () = msg_send![slider_el, setAccessibilityValue: seven];

                let search_el = ax_tree.roots[3] as *mut Object;
                assert_eq!(
                    ns_str_to_option(msg_send![search_el, accessibilityRole]).as_deref(),
                    Some("AXTextField")
                );
                assert_eq!(
                    ns_str_to_option(msg_send![search_el, accessibilitySubrole]).as_deref(),
                    Some("AXSearchField")
                );
                let rust_str = ns_string("rust");
                let _: () = msg_send![search_el, setAccessibilityValue: rust_str];

                let email_el = ax_tree.roots[4] as *mut Object;
                assert_eq!(
                    ns_str_to_option(msg_send![email_el, accessibilityRole]).as_deref(),
                    Some("AXTextField")
                );
                let email_str = ns_string("a@b.c");
                let _: () = msg_send![email_el, setAccessibilityValue: email_str];
                let _: () = msg_send![email_el, setAccessibilityFocused: YES];
            }

            let (processed, should_quit) = host.drain_host_commands();
            assert!(!should_quit);
            assert_eq!(processed, 6);

            let updated = host.a11y_tree().expect("updated a11y tree");
            let cb_after = updated.find_by_test_id("remember").unwrap();
            assert_eq!(cb_after.checked, Some(true));

            let sw_after = updated.find_by_test_id("fast-switch").unwrap();
            assert_eq!(sw_after.checked, Some(true));

            let slider_after = updated.find_by_test_id("volume").unwrap();
            assert_eq!(slider_after.range_now, Some(7.0));

            let search_after = updated.find_by_test_id("search").unwrap();
            assert_eq!(search_after.value, "rust");

            let email_after = updated.find_by_test_id("email").unwrap();
            assert_eq!(email_after.value, "a@b.c");
            assert!(email_after.focused);

            let ax_after = TestAxTree::build(&updated, &host.host_handle());
            unsafe {
                let cb_el = ax_after.roots[0] as *mut Object;
                assert_eq!(ns_num_i64(msg_send![cb_el, accessibilityValue]), 1);

                let sw_el = ax_after.roots[1] as *mut Object;
                assert_eq!(ns_num_i64(msg_send![sw_el, accessibilityValue]), 1);

                let slider_el = ax_after.roots[2] as *mut Object;
                assert_eq!(ns_num_f64(msg_send![slider_el, accessibilityValue]), 7.0);

                let search_el = ax_after.roots[3] as *mut Object;
                assert_eq!(
                    ns_str_to_option(msg_send![search_el, accessibilityValue]).as_deref(),
                    Some("rust")
                );

                let email_el = ax_after.roots[4] as *mut Object;
                assert_eq!(
                    ns_str_to_option(msg_send![email_el, accessibilityValue]).as_deref(),
                    Some("a@b.c")
                );
                let email_focused: BOOL = msg_send![email_el, isAccessibilityFocused];
                assert_eq!(email_focused, YES);
                assert_eq!(email_el as usize, ax_after.focused);
            }
        });
    }

    #[test]
    fn attached_ax_actions_update_elements_synchronously_and_fallback_when_borrowed() {
        autoreleasepool(|| {
            use std::rc::Rc;

            let mut raw_host = crate::host::BakeDesktopHost::new(320.0, 200.0, 1.0);
            unsafe {
                let root = raw_host.doc.root;
                raw_host.doc.set_stylesheet(
                    "sync.css",
                    "#cb { height: 40px } #spacer { height: 220px } #bottom { height: 40px }",
                );
                let cb = raw_host.doc.create_node(Tag::Input);
                raw_host.doc.set_attr(cb, "id", Some("cb"));
                raw_host.doc.set_attr(cb, "type", Some("checkbox"));
                raw_host.doc.set_attr(cb, "aria-label", Some("Remember me"));
                raw_host.doc.set_attr(cb, "data-testid", Some("sync-cb"));
                raw_host.doc.insert_node(root, cb, std::ptr::null_mut());

                // Tall spacer + offscreen item so AXScrollDownByPage scrolls the page.
                let spacer = raw_host.doc.create_node(Tag::Div);
                raw_host.doc.set_attr(spacer, "id", Some("spacer"));
                raw_host.doc.insert_node(root, spacer, std::ptr::null_mut());

                let bottom = raw_host.doc.create_node(Tag::Button);
                raw_host.doc.set_attr(bottom, "id", Some("bottom"));
                raw_host.doc.set_attr(bottom, "aria-label", Some("Bottom"));
                raw_host.doc.set_attr(bottom, "data-testid", Some("sync-bottom"));
                raw_host.doc.insert_node(root, bottom, std::ptr::null_mut());
            }
            raw_host.commit_current();
            let host_handle = raw_host.host_handle();
            let initial_tree = raw_host.a11y_tree_in_window(0.0).expect("initial tree");
            let host = Rc::new(RefCell::new(raw_host));

            // Synthetic non-zero view key with AppKit notifications disabled for headless testing.
            let view_key: usize = 0xDEAD_BEEF_CAFE_0001;
            let state = Arc::new(Mutex::new(ViewA11yState {
                ns_view: view_key,
                content_y_offset: 0.0,
                host_handle: host_handle.clone(),
                tree: Some(initial_tree),
                elements: AxElementCache::default(),
                dirty: true,
                last_focused_key: None,
                last_announcement_count: 0,
            }));
            registry().lock().unwrap().insert(view_key, state.clone());
            register_main_thread_host(
                view_key,
                MainThreadA11yHost {
                    host: Rc::downgrade(&host),
                    content_y_offset: 0.0,
                    show_titlebar: false,
                    post_notifications: false,
                },
            );

            let (root_el, cb_el) = unsafe {
                let mut st = state.lock().unwrap();
                st.ensure_elements();
                let root_el = st.elements.roots[0] as *mut Object;
                let cb_key = st
                    .tree
                    .as_ref()
                    .unwrap()
                    .find_by_test_id("sync-cb")
                    .unwrap()
                    .node_key;
                let cb_el = st.elements.element_of(cb_key) as *mut Object;
                assert_ne!(cb_el as usize, 0);
                let _: *mut Object = msg_send![root_el, retain];
                let _: *mut Object = msg_send![cb_el, retain];
                (root_el, cb_el)
            };

            unsafe {
                // BakeA11yElement must inherit from NSAccessibilityElement so AppKit binds
                // AXUIElement references to object identity rather than child-index paths.
                let is_ax_el: BOOL = msg_send![cb_el, isKindOfClass: class!(NSAccessibilityElement)];
                assert_eq!(is_ax_el, YES);

                // 1. Pressing checkbox updates element state synchronously without draining commands.
                assert_eq!(ns_num_i64(msg_send![cb_el, accessibilityValue]), 0);
                let ok: BOOL = msg_send![cb_el, accessibilityPerformPress];
                assert_eq!(ok, YES);
                assert_eq!(ns_num_i64(msg_send![cb_el, accessibilityValue]), 1);
                assert!(host.borrow_mut().take_visual_dirty());
                assert_eq!(host.borrow_mut().drain_host_commands().0, 0);

                // 2. Page scroll action updates scroll offset and AX tree synchronously.
                let scroll_before = (*host.borrow().doc.root).scroll_y;
                let before_bottom_y = state
                    .lock()
                    .unwrap()
                    .tree
                    .as_ref()
                    .unwrap()
                    .find_by_test_id("sync-bottom")
                    .unwrap()
                    .frame
                    .y;
                assert!(before_bottom_y >= 200.0, "expected item initially offscreen, got y={before_bottom_y}");
                let scroll_action = ns_string("AXScrollDownByPage");
                let _: () = msg_send![root_el, accessibilityPerformAction: scroll_action];
                let scroll_after = (*host.borrow().doc.root).scroll_y;
                assert!(scroll_after > scroll_before);
                let updated_bottom_y = state
                    .lock()
                    .unwrap()
                    .tree
                    .as_ref()
                    .unwrap()
                    .find_by_test_id("sync-bottom")
                    .unwrap()
                    .frame
                    .y;
                assert!(updated_bottom_y < 200.0, "expected scrolled item in view, got y={updated_bottom_y}");
                assert!((before_bottom_y - updated_bottom_y - scroll_after).abs() < 1.0);
                assert!(host.borrow_mut().take_visual_dirty());

                // 3. Re-entrant call while host is mutably borrowed falls back to the async queue.
                {
                    let _borrowed = host.borrow_mut();
                    let ok2: BOOL = msg_send![cb_el, accessibilityPerformPress];
                    assert_eq!(ok2, YES);
                }
                assert_eq!(host.borrow_mut().drain_host_commands().0, 1);
                assert_eq!(
                    host.borrow()
                        .a11y_tree()
                        .unwrap()
                        .find_by_test_id("sync-cb")
                        .unwrap()
                        .checked,
                    Some(false)
                );

                let _: () = msg_send![root_el, release];
                let _: () = msg_send![cb_el, release];
            }

            unregister_main_thread_host(view_key);
            registry().lock().unwrap().remove(&view_key);
        });
    }
}
