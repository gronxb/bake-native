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
fn macos_button_exposes_independent_targets_through_wrappers() {
    use bake_core::style_keys::{HANDLER_POINTER, HANDLER_PRESS};

    autoreleasepool(|| unsafe {
        let mut host = crate::host::BakeDesktopHost::new(390.0, 844.0, 1.0);
        let doc = &mut host.doc;
        let parent = doc.create_node(Tag::View);
        doc.set_handlers(parent, HANDLER_PRESS);
        doc.set_attr(parent, "data-testid", Some("pointer-parent"));
        doc.insert_node(doc.root, parent, std::ptr::null_mut());
        let label = doc.create_node(Tag::Text);
        doc.set_text(label, "Actions");
        doc.insert_node(parent, label, std::ptr::null_mut());
        let wrapper = doc.create_node(Tag::View);
        doc.set_attr(wrapper, "data-testid", Some("wrapper"));
        doc.insert_node(parent, wrapper, std::ptr::null_mut());
        let pointer = doc.create_node(Tag::View);
        doc.set_handlers(pointer, HANDLER_POINTER);
        doc.set_attr(pointer, "data-testid", Some("pointer-child"));
        let click = doc.create_node(Tag::View);
        doc.set_handlers(click, HANDLER_PRESS);
        let focus = doc.create_node(Tag::View);
        doc.set_attr(focus, "tabindex", Some("0"));
        for child in [pointer, click, focus] {
            doc.insert_node(wrapper, child, std::ptr::null_mut());
        }
        host.commit_current();

        let tree = host.a11y_tree().unwrap();
        let button = tree.find_by_test_id("pointer-parent").unwrap();
        assert_eq!(button.role, "button");
        let ax = TestAxTree::build(button, &host.host_handle());
        let element = ax.roots[0] as *mut Object;
        let children = ns_array_objects(msg_send![element, accessibilityChildren]);
        assert_eq!(children.len(), 3);
        assert_eq!(
            ns_str_to_option(msg_send![children[0], accessibilityIdentifier]).as_deref(),
            Some("pointer-child")
        );
        for (child, node) in children.iter().zip([pointer, click, focus]) {
            assert_eq!(*child as usize, ax.cache.element_of(crate::a11y::node_key_of(node as usize)));
            let owner: *mut Object = msg_send![*child, accessibilityParent];
            assert_eq!(owner, element);
        }
    });
}

#[test]
fn macos_button_owns_its_label_and_icon() {
    autoreleasepool(|| unsafe {
        let host = crate::host::BakeDesktopHost::new(390.0, 844.0, 1.0);
        let mut button = test_node(1, "button");
        button.label = "Save".into();
        let mut icon = test_node(2, "img");
        icon.test_id = "save-icon".into();
        let mut text = test_node(3, "text");
        text.label = button.label.clone();
        button.children = vec![icon, text];
        let ax = TestAxTree::build(&button, &host.host_handle());
        let element = ax.roots[0] as *mut Object;
        assert_eq!(ns_str_to_option(msg_send![element, accessibilityRole]).as_deref(), Some("AXButton"));
        assert_eq!(ns_str_to_option(msg_send![element, accessibilityTitle]).as_deref(), Some("Save"));
        assert!(ns_array_objects(msg_send![element, accessibilityChildren]).is_empty());
    });
}

#[test]
fn a_combobox_is_pressable_and_a_text_field_accepts_values() {
    autoreleasepool(|| {
        let host = crate::host::BakeDesktopHost::new(390.0, 844.0, 1.0);
        let handle = host.host_handle();
        let mut root = test_node(1, "generic");
        root.children = vec![test_node(2, "combobox"), test_node(3, "textbox")];
        let ax = TestAxTree::build(&root, &handle);
        let (select, field) = (ax.cache.element_of(2), ax.cache.element_of(3));
        unsafe {
            assert_eq!(
                ns_str_to_option(msg_send![select as *mut Object, accessibilityRole]).as_deref(),
                Some("AXPopUpButton")
            );
            let editable: BOOL = msg_send![select as *mut Object, respondsToSelector: sel!(setAccessibilityValue:)];
            assert_eq!(editable, NO, "a pop-up only accepts its menu options");
            let writable: BOOL = msg_send![field as *mut Object, respondsToSelector: sel!(setAccessibilityValue:)];
            assert_eq!(writable, YES);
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
                let filler = host.doc.create_node(Tag::View);
                host.doc.set_attr(filler, "id", Some(id));
                host.doc.insert_node(root, filler, std::ptr::null_mut());
            }
            let button = host.doc.create_node(Tag::View);
            host.doc.set_attr(button, "role", Some("button"));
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
            let field = host.doc.create_node(Tag::TextInput);
            host.doc.set_attr(field, "type", Some("text"));
            host.doc.set_attr(field, "data-testid", Some("city"));
            host.doc.set_attr(field, "value", Some("Seoul"));
            host.doc.insert_node(root, field, std::ptr::null_mut());
            let button = host.doc.create_node(Tag::View);
            host.doc.set_attr(button, "role", Some("button"));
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

#[path = "bridge_action_tests.rs"]
mod actions;

#[test]
fn macos_button_exposes_each_single_axis_scroll_target() {
    autoreleasepool(|| unsafe {
        let host = crate::host::BakeDesktopHost::new(390.0, 844.0, 1.0);
        let mut group = test_node(1, "group");
        let mut button = test_node(2, "button");
        let mut horizontal = test_node(3, "generic");
        horizontal.scrolls_x = true;
        let mut vertical = test_node(4, "generic");
        vertical.scrolls_y = true;
        button.children = vec![horizontal, vertical];
        group.children.push(button);

        let ax = TestAxTree::build(&group, &host.host_handle());
        let element = ax.cache.element_of(2) as *mut Object;
        assert!(!element.is_null());
        let children = ns_array_objects(msg_send![element, accessibilityChildren]);
        assert_eq!(children.len(), 2);
        for (child, key) in children.iter().zip([3, 4]) {
            assert_eq!(*child as usize, ax.cache.element_of(key));
            let parent: *mut Object = msg_send![*child, accessibilityParent];
            assert_eq!(parent, element);
        }
    });
}

#[test]
fn unlabeled_box_covering_button_does_not_return_covered_button() {
    use std::cell::RefCell;
    use std::rc::Rc;
    use std::sync::{Arc, Mutex};

    use super::{resolve_view_ax_hit, register_main_thread_host, unregister_main_thread_host};
    use crate::a11y::node_key_of;
    use crate::a11y_macos::cache::AxElementCache;
    use crate::a11y_macos::objc_ffi::{NSPoint, ViewA11yState};

    autoreleasepool(|| {
        let host = Rc::new(RefCell::new(crate::host::BakeDesktopHost::new(320.0, 240.0, 1.0)));
        let (button_key, cover_key) = {
            let mut h = host.borrow_mut();
            h.load_stylesheet(
                "body { margin: 0 } \
                 .btn { position: absolute; left: 0; top: 0; width: 200px; height: 48px } \
                 .cover { position: absolute; left: 0; top: 0; width: 100px; height: 48px }",
            );
            unsafe {
                let root = h.doc.root;
                let button = h.doc.create_node(Tag::View);
                h.doc.set_attr(button, "role", Some("button"));
                h.doc.set_attr(button, "aria-label", Some("Submit"));
                h.doc.set_attr(button, "data-testid", Some("submit-btn"));
                h.doc.set_class_list(button, "btn");
                h.doc.insert_node(root, button, std::ptr::null_mut());

                // Unlabeled generic box covering the left half of the button: elided from AX tree.
                let cover = h.doc.create_node(Tag::View);
                h.doc.set_class_list(cover, "cover");
                h.doc.insert_node(root, cover, std::ptr::null_mut());

                h.commit_current();
                h.build_scene(320.0, 240.0, 1.0);
                (node_key_of(button as usize), node_key_of(cover as usize))
            }
        };

        let (handle, tree) = {
            let h = host.borrow();
            (h.host_handle(), h.a11y_tree().expect("live a11y tree"))
        };
        let fake_view_ptr = 0x1234_5678usize as *mut Object;
        let state = Arc::new(Mutex::new(ViewA11yState {
            ns_view: fake_view_ptr as usize,
            content_y_offset: 0.0,
            host_handle: handle,
            tree: Some(tree),
            elements: AxElementCache::default(),
            dirty: true,
            last_focused_key: None,
            last_announcement_count: 0,
        }));
        register_main_thread_host(fake_view_ptr as usize, Rc::downgrade(&host));

        let button_el = {
            let mut st = state.lock().unwrap();
            unsafe { st.ensure_elements() };
            assert_eq!(
                st.elements.element_of(cover_key),
                0,
                "unlabeled cover box must have no accessibility element",
            );
            let el = st.elements.element_of(button_key);
            assert_ne!(el, 0, "covered button must have a live accessibility element");
            assert!(
                st.elements.roots.contains(&el),
                "covered button is in roots (legacy frame search would have returned it)",
            );
            el as *mut Object
        };

        unsafe {
            // Covered point (50, 24) hits the unlabeled cover box: host answers the hit test,
            // so resolve_view_ax_hit must return the view itself — NEVER the covered button.
            let covered_hit = resolve_view_ax_hit(fake_view_ptr, NSPoint::default(), 50.0, 24.0, &state);
            assert_eq!(covered_hit, fake_view_ptr);
            assert_ne!(covered_hit, button_el);

            // Uncovered point (150, 24) on the right half of the button still returns the button.
            let uncovered_hit = resolve_view_ax_hit(fake_view_ptr, NSPoint::default(), 150.0, 24.0, &state);
            assert_eq!(uncovered_hit, button_el);
        }

        unregister_main_thread_host(fake_view_ptr as usize);
    });
}
