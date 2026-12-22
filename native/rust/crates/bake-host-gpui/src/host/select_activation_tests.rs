use bake_core::style_keys::{HANDLER_KEY, HANDLER_PRESS};

use crate::host::BakeDesktopHost;
use crate::select_menu::resolve_menu_option;

fn events(host: &BakeDesktopHost) -> Vec<String> {
    host.logs()
        .iter()
        .filter_map(|(_, m)| m.strip_prefix("ev=").map(str::to_owned))
        .collect()
}

fn select_value(host: &BakeDesktopHost) -> String {
    unsafe {
        let node = (&(*host.doc.root).children)[0];
        (*node)
            .control
            .as_ref()
            .map(|c| c.value.clone())
            .unwrap_or_default()
    }
}

fn host_with_select(prevent_key: bool, prevent_press: bool) -> (BakeDesktopHost, u64) {
    let mut host = BakeDesktopHost::new(400.0, 600.0, 1.0);
    host.load_stylesheet("body { margin: 0 } .sel { display: block; width: 160px; height: 36px }");
    let js = format!(
        r#"
        var root = __bn.root();
        var sel = __bn.createCustom({kind});
        globalThis.__sel = sel;
        __bn.className(sel, "sel");
        __bn.attr(sel, "aria-label", "Color theme");
        __bn.attr(sel, "value", "system");
        __bn.handlers(sel, {handlers});
        __bn.customPayload(sel, JSON.stringify({{
            options: [
                {{ value: "system", label: "System" }},
                {{ value: "locked", label: "Locked", disabled: true }},
                {{ value: "dark", label: "Dark mode" }},
                {{ value: "light", label: "Light mode" }}
            ],
            value: "system"
        }}));
        __bn.insert(root, sel, null);
        globalThis.__bnDispatch = function(key, type, payload, extra) {{
            if (type === "input" || type === "change") {{
                console.log("ev=" + type + ":" + extra);
            }} else if (type === "keydown" && {prevent_key}) {{
                return 3;
            }} else if (type === "press" && {prevent_press}) {{
                return 3;
            }}
            return 1;
        }};
        __bn.commit();
        "#,
        kind = bake_core::custom_view::CUSTOM_TYPE_SELECT,
        handlers = HANDLER_KEY | if prevent_press { HANDLER_PRESS } else { 0 },
    );
    host.boot_hermes_and_eval(js.as_bytes(), "select_activation.js")
        .expect("eval");
    host.build_scene(400.0, 600.0, 1.0);
    let node = unsafe { (&(*host.doc.root).children)[0] };
    (host, crate::a11y::node_key_of(node as usize))
}

#[test]
fn clicking_enabled_select_focuses_and_queues_popup_menu_request() {
    let (mut host, key) = host_with_select(false, false);
    assert!(host.handle_click(40.0, 18.0));

    let req = host
        .take_pending_select_menu()
        .expect("click should queue select menu");
    assert_eq!(req.node_key, key);
    assert_eq!(req.current_value, "system");
    assert_eq!(req.frame.w, 160.0);
    assert_eq!(req.frame.h, 36.0);
    assert_eq!(req.options.len(), 4);
    assert!(req.options[0].selected);
    assert!(req.options[1].disabled);
    assert_eq!(req.options[2].label, "Dark mode");
    assert!(host.take_pending_select_menu().is_none());
    assert!(!host.doc.input.focused.is_null());
}

#[test]
fn disabled_select_ignores_click_and_keyboard_activation() {
    let (mut host, _key) = host_with_select(false, false);
    let node = unsafe { (&(*host.doc.root).children)[0] };
    unsafe { host.doc.set_attr(node, "disabled", Some("true")) };
    host.commit_current();

    assert!(!host.handle_click(40.0, 18.0));
    assert!(host.take_pending_select_menu().is_none());

    // Even if focused directly, a disabled select refuses keyboard menu open or stepping.
    host.doc.input.focused = node;
    for key in [" ", "Enter", "ArrowDown", "ArrowUp", "Home", "End"] {
        let outcome = host.handle_key_down_outcome(key, false, false, false, false, None, false);
        assert!(outcome.stop_propagation);
        assert!(host.take_pending_select_menu().is_none());
    }
    assert!(events(&host).is_empty());
}

#[test]
fn space_enter_and_alt_arrows_open_menu_while_arrows_home_end_step_enabled_options() {
    let (mut host, key) = host_with_select(false, false);
    assert!(host.a11y_perform_action(key, "focus", None));

    for (k, alt) in [
        (" ", false),
        ("Enter", false),
        ("ArrowDown", true),
        ("ArrowUp", true),
    ] {
        let out = host.handle_key_down_outcome(k, false, false, alt, false, None, false);
        assert!(out.dirty && out.stop_propagation, "key={k} alt={alt}");
        assert_eq!(
            host.take_pending_select_menu().map(|r| r.node_key),
            Some(key),
            "key={k} alt={alt}"
        );
    }

    let _ = host.handle_key_down_outcome("ArrowDown", false, true, false, false, None, false);
    assert!(host.take_pending_select_menu().is_none());
    assert!(events(&host).is_empty());

    let out = host.handle_key_down_outcome("ArrowDown", false, false, false, false, None, false);
    assert!(out.dirty && out.stop_propagation);
    assert_eq!(events(&host), ["input:dark", "change:dark"]);

    let before = events(&host).len();
    host.handle_key_down("End", false);
    assert_eq!(&events(&host)[before..], ["input:light", "change:light"]);

    let before = events(&host).len();
    host.handle_key_down("ArrowDown", false);
    assert!(events(&host)[before..].is_empty());

    host.handle_key_down("ArrowUp", false);
    assert_eq!(&events(&host)[before..], ["input:dark", "change:dark"]);

    let before = events(&host).len();
    host.handle_key_down("Home", false);
    assert_eq!(&events(&host)[before..], ["input:system", "change:system"]);
}

#[test]
fn prevent_default_on_keydown_or_press_suppresses_select_menu_and_stepping() {
    let (mut host, key) = host_with_select(true, false);
    assert!(host.a11y_perform_action(key, "focus", None));
    host.handle_key_down(" ", false);
    host.handle_key_down("ArrowDown", false);
    assert!(host.take_pending_select_menu().is_none());
    assert!(events(&host).is_empty());

    let (mut host, _key) = host_with_select(false, true);
    assert!(host.handle_click(40.0, 18.0));
    assert!(host.take_pending_select_menu().is_none());
}

#[test]
fn a11y_invoke_on_select_queues_popup_menu_request() {
    let (mut host, key) = host_with_select(false, false);
    assert!(host.a11y_perform_action(key, "invoke", None));
    assert_eq!(
        host.take_pending_select_menu().map(|r| r.node_key),
        Some(key)
    );
}

#[test]
fn unmounting_or_disabling_select_while_open_requests_dismissal_and_keeps_focus_sane() {
    let (mut host, _key) = host_with_select(false, false);
    assert!(host.handle_click(40.0, 18.0));
    let req = host.take_pending_select_menu().expect("opened");
    let open_id = req.identity();

    assert!(host.is_live_enabled_select(open_id));
    assert!(!host.should_dismiss_open_select(Some(open_id)));
    assert!(!host.doc.input.focused.is_null());

    // Unmount the focused select while its popup menu is open.
    let node = unsafe { (&(*host.doc.root).children)[0] };
    unsafe { host.doc.remove_node(host.doc.root, node) };
    host.commit_current();

    assert!(host.should_dismiss_open_select(Some(open_id)));
    assert!(
        host.doc.input.focused.is_null(),
        "focus must clear cleanly when open select unmounts"
    );
    let tree = host.a11y_tree().expect("a11y tree");
    assert!(tree.find_by_role("combobox", Some("Color theme")).is_empty());

    // A late menu commit after unmount must do nothing and fire no events.
    host.host_handle().commit_select_menu(
        req.node_key,
        req.layout_id,
        req.document_epoch,
        "dark".into(),
        "Dark mode".into(),
    );
    let (processed, _) = host.drain_host_commands();
    assert_eq!(processed, 0);
    assert!(events(&host).is_empty());

    // Disabling an open select also demands immediate menu dismissal and rejects late commits.
    let (mut host, _key) = host_with_select(false, false);
    assert!(host.handle_click(40.0, 18.0));
    let req = host.take_pending_select_menu().expect("opened");
    let node = unsafe { (&(*host.doc.root).children)[0] };
    unsafe { host.doc.set_attr(node, "disabled", Some("true")) };
    host.commit_current();
    assert!(host.should_dismiss_open_select(Some(req.identity())));
    assert!(!host.commit_select_menu_selection(
        req.node_key,
        req.layout_id,
        req.document_epoch,
        "dark",
        "Dark mode"
    ));
    assert_eq!(select_value(&host), "system");
    assert!(events(&host).is_empty());
}

#[test]
fn mutating_options_or_value_while_menu_is_open_applies_snapshot_item_never_shifted_index() {
    // 1. Prepending a new option at index 0 shifts "Dark mode" from index 2 to index 3.
    //    Picking command ID 3 ("Dark mode" from the open-time snapshot) still commits "dark".
    let (mut host, _key) = host_with_select(false, false);
    assert!(host.handle_click(40.0, 18.0));
    let req = host.take_pending_select_menu().expect("opened");
    let picked = resolve_menu_option(&req.options, 3).expect("Dark mode at cmd 3");
    assert_eq!((picked.value.as_str(), picked.label.as_str()), ("dark", "Dark mode"));

    let node = unsafe { (&(*host.doc.root).children)[0] };
    unsafe {
        host.doc.set_custom_payload(
            node,
            r#"{"options":[
                {"value":"auto","label":"Auto"},
                {"value":"system","label":"System"},
                {"value":"locked","label":"Locked","disabled":true},
                {"value":"dark","label":"Dark mode"},
                {"value":"light","label":"Light mode"}
            ],"value":"system"}"#,
        );
    }
    host.commit_current();

    host.host_handle().commit_select_menu(
        req.node_key,
        req.layout_id,
        req.document_epoch,
        picked.value.clone(),
        picked.label.clone(),
    );
    let (processed, _) = host.drain_host_commands();
    assert_eq!(processed, 1);
    assert_eq!(select_value(&host), "dark");
    assert_eq!(events(&host), ["input:dark", "change:dark"]);

    // 2. Removing the picked option while open rejects the commit instead of picking whatever
    //    shifted into its old index.
    let (mut host, _key) = host_with_select(false, false);
    assert!(host.handle_click(40.0, 18.0));
    let req = host.take_pending_select_menu().expect("opened");
    let picked = resolve_menu_option(&req.options, 3).expect("Dark mode");
    let node = unsafe { (&(*host.doc.root).children)[0] };
    unsafe {
        host.doc.set_custom_payload(
            node,
            r#"{"options":[
                {"value":"system","label":"System"},
                {"value":"light","label":"Light mode"}
            ],"value":"system"}"#,
        );
    }
    host.commit_current();

    assert!(!host.commit_select_menu_selection(
        req.node_key,
        req.layout_id,
        req.document_epoch,
        &picked.value,
        &picked.label,
    ));
    assert_eq!(select_value(&host), "system");
    assert!(events(&host).is_empty());

    // 3. Re-indexing options so the old value now points to a DIFFERENT label rejects the commit.
    let (mut host, _key) = host_with_select(false, false);
    assert!(host.handle_click(40.0, 18.0));
    let req = host.take_pending_select_menu().expect("opened");
    let picked = resolve_menu_option(&req.options, 3).expect("Dark mode");
    let node = unsafe { (&(*host.doc.root).children)[0] };
    unsafe {
        host.doc.set_custom_payload(
            node,
            r#"{"options":[
                {"value":"system","label":"Auto"},
                {"value":"dark","label":"System"},
                {"value":"light","label":"Dark mode"}
            ],"value":"system"}"#,
        );
    }
    host.commit_current();
    assert!(!host.commit_select_menu_selection(
        req.node_key,
        req.layout_id,
        req.document_epoch,
        &picked.value,
        &picked.label,
    ));
    assert_eq!(select_value(&host), "system");
    assert!(events(&host).is_empty());

    // 4. Value changed programmatically from "system" to "light" while menu was open; picking
    //    "System" (which had been checked at open time) still commits "system" because live value
    //    is now "light".
    let (mut host, _key) = host_with_select(false, false);
    assert!(host.handle_click(40.0, 18.0));
    let req = host.take_pending_select_menu().expect("opened");
    let picked_system = resolve_menu_option(&req.options, 1).expect("System");
    let node = unsafe { (&(*host.doc.root).children)[0] };
    unsafe { host.doc.set_attr(node, "value", Some("light")) };
    host.commit_current();
    assert_eq!(select_value(&host), "light");

    assert!(host.commit_select_menu_selection(
        req.node_key,
        req.layout_id,
        req.document_epoch,
        &picked_system.value,
        &picked_system.label,
    ));
    assert_eq!(select_value(&host), "system");
    assert_eq!(events(&host), ["input:system", "change:system"]);
}
