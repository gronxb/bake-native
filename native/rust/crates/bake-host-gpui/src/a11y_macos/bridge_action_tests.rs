//! Action round trips through a live desktop document.
use super::*;

#[test]
fn macos_nsaccessibility_actions_mutate_live_bake_core_document() {
    autoreleasepool(|| {
        let mut host = crate::host::BakeDesktopHost::new(390.0, 844.0, 1.0);
        unsafe {
            let root = host.doc.root;

            let cb = host.doc.create_custom_node(bake_core::custom_view::CUSTOM_TYPE_CHECKBOX);
            host.doc.set_attr(cb, "aria-label", Some("Remember me"));
            host.doc.set_attr(cb, "data-testid", Some("remember"));
            host.doc.insert_node(root, cb, std::ptr::null_mut());

            let sw = host.doc.create_node(Tag::Switch);
            host.doc.set_attr(sw, "aria-label", Some("Fast mode"));
            host.doc.set_attr(sw, "data-testid", Some("fast-switch"));
            host.doc.insert_node(root, sw, std::ptr::null_mut());

            let search = host.doc.create_node(Tag::TextInput);
            host.doc.set_attr(search, "type", Some("search"));
            host.doc.set_attr(search, "aria-label", Some("Search"));
            host.doc.set_attr(search, "data-testid", Some("search"));
            host.doc.insert_node(root, search, std::ptr::null_mut());

            let email = host.doc.create_node(Tag::TextInput);
            host.doc.set_attr(email, "type", Some("text"));
            host.doc.set_attr(email, "aria-label", Some("Email"));
            host.doc.set_attr(email, "data-testid", Some("email"));
            host.doc.insert_node(root, email, std::ptr::null_mut());
        }
        host.commit_current();

        let tree = host.a11y_tree().expect("live a11y tree");
        let ax_tree = TestAxTree::build(&tree, &host.host_handle());
        assert_eq!(ax_tree.roots.len(), 4);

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

            let search_el = ax_tree.roots[2] as *mut Object;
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

            let email_el = ax_tree.roots[3] as *mut Object;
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
        assert_eq!(processed, 5);

        let updated = host.a11y_tree().expect("updated a11y tree");
        let cb_after = updated.find_by_test_id("remember").unwrap();
        assert_eq!(cb_after.checked, Some(true));

        let sw_after = updated.find_by_test_id("fast-switch").unwrap();
        assert_eq!(sw_after.checked, Some(true));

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

            let search_el = ax_after.roots[2] as *mut Object;
            assert_eq!(
                ns_str_to_option(msg_send![search_el, accessibilityValue]).as_deref(),
                Some("rust")
            );

            let email_el = ax_after.roots[3] as *mut Object;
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
fn macos_nsaccessibility_slider_set_value_drives_role_slider_keydown() {
    autoreleasepool(|| {
        let mut host = crate::host::BakeDesktopHost::new(390.0, 844.0, 1.0);
        let js = format!(
            r#"
            var root = __bn.root();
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
            view = Tag::View as u32,
            keys = bake_core::style_keys::HANDLER_KEY,
        );
        host.boot_hermes_and_eval(js.as_bytes(), "ax_role_slider.js").expect("eval");

        let tree = host.a11y_tree().expect("live a11y tree");
        let ax_tree = TestAxTree::build(&tree, &host.host_handle());
        unsafe {
            let slider_el = ax_tree.roots[0] as *mut Object;
            assert_eq!(
                ns_str_to_option(msg_send![slider_el, accessibilityRole]).as_deref(),
                Some("AXSlider")
            );
            assert_eq!(ns_num_f64(msg_send![slider_el, accessibilityValue]), 4.0);
            let seven: *mut Object = msg_send![class!(NSNumber), numberWithDouble: 7.0f64];
            let _: () = msg_send![slider_el, setAccessibilityValue: seven];
        }

        let (processed, should_quit) = host.drain_host_commands();
        assert!(!should_quit);
        assert_eq!(processed, 1);

        let updated = host.a11y_tree().expect("updated a11y tree");
        let slider_after = updated.find_by_test_id("volume").unwrap();
        assert_eq!(slider_after.range_now, Some(7.0));
    });
}

#[test]
fn attached_ax_actions_commit_before_frame_publication_and_queue_when_borrowed() {
    autoreleasepool(|| {
        use std::rc::Rc;

        let mut raw_host = crate::host::BakeDesktopHost::new(320.0, 200.0, 1.0);
        unsafe {
            let root = raw_host.doc.root;
            raw_host.doc.set_stylesheet(
                "sync.css",
                "#cb { height: 40px } #spacer { height: 220px } #bottom { height: 40px }",
            );
            let cb = raw_host.doc.create_custom_node(bake_core::custom_view::CUSTOM_TYPE_CHECKBOX);
            raw_host.doc.set_attr(cb, "id", Some("cb"));
            raw_host.doc.set_attr(cb, "aria-label", Some("Remember me"));
            raw_host.doc.set_attr(cb, "data-testid", Some("sync-cb"));
            raw_host.doc.insert_node(root, cb, std::ptr::null_mut());

            // Tall spacer + offscreen item so AXScrollDownByPage scrolls the page.
            let spacer = raw_host.doc.create_node(Tag::View);
            raw_host.doc.set_attr(spacer, "id", Some("spacer"));
            raw_host.doc.insert_node(root, spacer, std::ptr::null_mut());

            let bottom = raw_host.doc.create_node(Tag::View);
            raw_host.doc.set_attr(bottom, "role", Some("button"));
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
        register_main_thread_host(view_key, Rc::downgrade(&host));
        // Use a null notification target with the real cache and frame handoff.
        let mut bridge = MacA11yBridge { ns_view: 0, state: state.clone(), pending: None };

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

            // 1. Press commits immediately. Cached elements follow the displayed frame.
            assert_eq!(ns_num_i64(msg_send![cb_el, accessibilityValue]), 0);
            let ok: BOOL = msg_send![cb_el, accessibilityPerformPress];
            assert_eq!(ok, YES);
            assert!(host.borrow_mut().take_visual_dirty());
            let tree = host.borrow().a11y_tree_in_window(0.);
            assert_eq!(tree.as_ref().unwrap().find_by_test_id("sync-cb").unwrap().checked, Some(true));
            bridge.stage(tree, vec![]);
            host.borrow_mut().build_scene(320., 200., 1.);
            assert_eq!(ns_num_i64(msg_send![cb_el, accessibilityValue]), 0, "AX must wait for paint");
            bridge.publish_frame();
            assert_eq!(ns_num_i64(msg_send![cb_el, accessibilityValue]), 1);
            assert_eq!(host.borrow_mut().drain_host_commands().0, 0);

            // 2. Page scroll moves the document before the AX frame changes.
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
            bridge.stage(host.borrow().a11y_tree_in_window(0.), vec![]);
            bridge.publish_frame();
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
