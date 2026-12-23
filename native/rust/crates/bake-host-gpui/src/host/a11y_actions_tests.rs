use bake_core::style::Frame;
use bake_core::style_keys::HANDLER_KEY;
use bake_core::tags::Tag;

use crate::a11y::DesktopA11yNode;
use crate::host::BakeDesktopHost;

fn events(host: &BakeDesktopHost) -> Vec<String> {
    host.logs()
        .iter()
        .filter_map(|(_, m)| m.strip_prefix("ev=").map(str::to_owned))
        .collect()
}

fn find<'a>(tree: &'a DesktopA11yNode, role: &str, name: &str) -> &'a DesktopA11yNode {
    let found = tree.find_by_role(role, Some(name));
    assert_eq!(found.len(), 1, "one {role} named {name}");
    found[0]
}

/// A page with a native header (a title, a back button, a star and a disabled add button)
/// whose events are logged as `ev=<type>:<detail>`.
fn host_with_header() -> BakeDesktopHost {
    let mut host = BakeDesktopHost::new(400.0, 800.0, 1.0);
    let js = format!(
        r#"
        var root = __bn.root();
        var header = __bn.createCustom({header});
        __bn.customPayload(header, JSON.stringify({{
            title: "Contacts",
            leftItems: [{{ id: "back", title: "Back" }}],
            rightItems: [
                {{ id: "star", systemImage: "star.fill", badge: 2 }},
                {{ id: "add", systemImage: "plus", disabled: true }}
            ]
        }}));
        __bn.insert(root, header, null);
        var body = __bn.create({button});
        __bn.attr(body, "role", "button");
        __bn.text(body, "Large title");
        __bn.insert(root, body, null);
        globalThis.__bnDispatch = function(key, type, payload, extra) {{
            console.log("ev=" + type + ":" + extra + ":" + (key === __bn.key(header)));
            return 1;
        }};
        __bn.commit();
        "#,
        header = bake_core::custom_view::CUSTOM_TYPE_HEADER,
        button = Tag::View as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "a11y_header.js")
        .expect("eval");
    host.build_scene(400.0, 800.0, 1.0);
    host
}

#[test]
fn a_native_header_is_a_banner_with_its_title_and_bar_buttons() {
    let host = host_with_header();
    let tree = host.a11y_tree().expect("a tree");

    let title = find(&tree, "heading", "Contacts");
    assert_eq!(title.heading_level, 1);
    let star = find(&tree, "button", "star");
    // Its badge is its hint: the value of a button is the state it is in.
    assert_eq!((star.hint.as_str(), star.value.as_str()), ("2", ""));
    assert_eq!(star.actions, ["invoke"]);
    assert!(find(&tree, "button", "add").disabled);
    // The parts are where the bar paints them: along the top of the window, in order.
    let back = find(&tree, "button", "Back");
    assert!(back.frame.x < title.frame.x && title.frame.x < star.frame.x);
    for part in [back, title, star] {
        assert!(
            part.frame.y >= 0.0 && part.frame.y + part.frame.h <= 44.0,
            "{:?}",
            part.frame
        );
        assert!(part.frame.w > 0.0 && part.frame.h > 0.0);
    }
    let bars = tree.find_by_role("banner", None);
    assert_eq!(bars.len(), 1);
    assert_eq!(
        bars[0].frame,
        Frame {
            x: 0.0,
            y: 0.0,
            w: 400.0,
            h: 44.0
        }
    );
    assert_eq!(bars[0].children.len(), 4);
    // The page's own nodes are still there.
    find(&tree, "button", "Large title");
}

#[test]
fn invoking_a_bar_button_sends_the_event_its_click_sends() {
    let mut host = host_with_header();
    let tree = host.a11y_tree().expect("a tree");
    let star = find(&tree, "button", "star").clone();

    assert!(host.a11y_perform_action(star.node_key, "invoke", None));
    assert_eq!(events(&host), ["headeritem:star:true"]);
    // A click in the middle of the same button does the same.
    assert!(host.handle_click(
        star.frame.x + star.frame.w / 2.0,
        star.frame.y + star.frame.h / 2.0
    ));
    assert_eq!(
        events(&host),
        ["headeritem:star:true", "headeritem:star:true"]
    );
    // A client that reads it as a toggle presses it the same way.
    assert!(host.a11y_perform_action(star.node_key, "toggle", None));
    assert_eq!(events(&host).len(), 3);

    // A disabled button, the title and a part that is not there take no press.
    let seen = events(&host).len();
    assert!(!host.a11y_perform_action(find(&tree, "button", "add").node_key, "invoke", None));
    assert!(!host.a11y_perform_action(
        find(&tree, "heading", "Contacts").node_key,
        "invoke",
        None
    ));
    assert!(!host.a11y_perform_action(star.node_key + (40 << 48), "invoke", None));
    assert!(!host.a11y_perform_action(star.node_key, "setValue", Some("x")));
    assert_eq!(events(&host).len(), seen);
}

#[test]
fn a_header_the_shell_hosts_itself_is_not_in_the_tree() {
    let mut host = host_with_header();
    host.set_external_chrome(true, true);
    host.commit_current();
    let tree = host.a11y_tree().expect("a tree");
    assert!(tree.find_by_role("heading", Some("Contacts")).is_empty());
    assert!(tree.find_by_role("button", Some("star")).is_empty());
}

/// A `role="slider"` box that steps by `step` on arrow keys and jumps on Home and End, as an
/// app's own slider does, logging each key as `ev=<key>`.
fn host_with_role_slider(now: f64, step: f64) -> (BakeDesktopHost, u64) {
    let mut host = BakeDesktopHost::new(400.0, 800.0, 1.0);
    let js = format!(
        r#"
        var root = __bn.root();
        var slider = __bn.create({div});
        __bn.attr(slider, "role", "slider");
        __bn.attr(slider, "tabindex", "0");
        __bn.attr(slider, "aria-label", "Volume");
        __bn.attr(slider, "aria-valuemin", "0");
        __bn.attr(slider, "aria-valuemax", "100");
        __bn.attr(slider, "aria-valuenow", "{now}");
        __bn.handlers(slider, {keys});
        __bn.insert(root, slider, null);
        var value = {now};
        globalThis.__bnDispatch = function(key, type, payload, extra) {{
            if (type !== "keydown" || key !== __bn.key(slider)) return 0;
            console.log("ev=" + extra.key);
            if (extra.key === "ArrowRight") value += {step};
            else if (extra.key === "ArrowLeft") value -= {step};
            else if (extra.key === "Home") value = 0;
            else if (extra.key === "End") value = 100;
            value = Math.min(100, Math.max(0, value));
            __bn.attr(slider, "aria-valuenow", String(value));
            __bn.commit();
            return 1;
        }};
        __bn.commit();
        "#,
        div = Tag::View as u32,
        keys = HANDLER_KEY,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "a11y_slider.js")
        .expect("eval");
    host.build_scene(400.0, 800.0, 1.0);
    let key = find(&host.a11y_tree().expect("a tree"), "slider", "Volume").node_key;
    (host, key)
}

fn slider_now(host: &BakeDesktopHost) -> Option<f64> {
    find(&host.a11y_tree().expect("a tree"), "slider", "Volume").range_now
}

#[test]
fn setting_the_value_of_a_role_slider_presses_the_keys_its_user_would() {
    let (mut host, slider) = host_with_role_slider(50.0, 1.0);
    assert_eq!(slider_now(&host), Some(50.0));

    assert!(host.a11y_perform_action(slider, "setValue", Some("53")));
    assert_eq!(slider_now(&host), Some(53.0));
    assert_eq!(events(&host), ["ArrowRight", "ArrowRight", "ArrowRight"]);
    assert!(
        find(&host.a11y_tree().unwrap(), "slider", "Volume").focused,
        "the slider takes focus"
    );

    assert!(host.a11y_perform_action(slider, "setValue", Some("100")));
    assert_eq!(slider_now(&host), Some(100.0));
    assert_eq!(events(&host).last().map(String::as_str), Some("End"));

    assert!(host.a11y_perform_action(slider, "setValue", Some("98")));
    assert_eq!(slider_now(&host), Some(98.0));

    // The value it already has, and text that is no number, press nothing.
    let seen = events(&host).len();
    assert!(!host.a11y_perform_action(slider, "setValue", Some("98")));
    assert!(!host.a11y_perform_action(slider, "setValue", Some("loud")));
    assert_eq!(events(&host).len(), seen);
}

#[test]
fn a_role_slider_ends_on_the_step_nearest_the_value_asked_for() {
    let (mut host, slider) = host_with_role_slider(0.0, 10.0);
    assert!(host.a11y_perform_action(slider, "setValue", Some("34")));
    assert_eq!(slider_now(&host), Some(30.0));
}

/// A page with one text field labelled "City" holding `value`.
fn host_with_field(value: &str) -> (BakeDesktopHost, u64) {
    let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
    let js = format!(
        r#"
        var root = __bn.root();
        var field = __bn.create({input});
        __bn.attr(field, "type", "text");
        __bn.attr(field, "aria-label", "City");
        __bn.attr(field, "value", {value:?});
        __bn.insert(root, field, null);
        __bn.commit();
        "#,
        input = Tag::TextInput as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "a11y_field.js")
        .expect("eval");
    host.build_scene(320.0, 480.0, 1.0);
    let key = find(&host.a11y_tree().unwrap(), "textbox", "City").node_key;
    (host, key)
}

fn field(host: &BakeDesktopHost) -> DesktopA11yNode {
    find(&host.a11y_tree().unwrap(), "textbox", "City").clone()
}

#[test]
fn a_text_field_reports_its_selection_and_types_over_the_one_set_through_accessibility() {
    let (mut host, key) = host_with_field("Seoul é");
    assert!(
        field(&host).text_selection.is_some(),
        "a text field has a selection"
    );

    // Offsets are UTF-16 units: "é" is one, as AppKit counts it.
    assert!(host.a11y_perform_action(key, "setSelection", Some("6,7")));
    let now = field(&host);
    assert!(now.focused, "selecting text focuses the field");
    assert_eq!(now.text_selection, Some((6, 7)));

    assert!(host.a11y_perform_action(key, "replaceSelection", Some("ok")));
    let now = field(&host);
    assert_eq!(now.value, "Seoul ok");
    assert_eq!(
        now.text_selection,
        Some((8, 8)),
        "the caret follows what was typed"
    );

    // A backwards range is the same selection; one past the end stops at the end.
    assert!(host.a11y_perform_action(key, "setSelection", Some("5,0")));
    assert_eq!(field(&host).text_selection, Some((0, 5)));
    assert!(host.a11y_perform_action(key, "setSelection", Some("3,99")));
    assert_eq!(field(&host).text_selection, Some((3, 8)));

    assert!(!host.a11y_perform_action(key, "setSelection", Some("three")));
}

#[test]
fn only_a_text_field_has_a_selection() {
    let (mut host, slider) = host_with_role_slider(50.0, 1.0);
    let tree = host.a11y_tree().unwrap();
    assert_eq!(find(&tree, "slider", "Volume").text_selection, None);
    assert!(!host.a11y_perform_action(slider, "setSelection", Some("0,0")));
    assert!(!host.a11y_perform_action(slider, "replaceSelection", Some("x")));
}

#[test]
fn a_header_button_answers_only_to_its_own_press() {
    let mut host = host_with_header();
    let star = find(&host.a11y_tree().unwrap(), "button", "star").frame;
    let (x, y) = (star.x + star.w / 2.0, star.y + star.h / 2.0);
    for (from, count) in [((200.0, 600.0), 0), ((x, y), 1)] {
        host.handle_pointer_down(from.0, from.1);
        host.handle_pointer_up(x, y);
        host.handle_click(x, y);
        assert_eq!(events(&host).iter().filter(|e| e.starts_with("headeritem")).count(), count);
    }
}

/// A page with an unchecked checkbox and an unchecked radio logging every dispatched event as
/// `ev=<type>:<payload>:<checked_extra>`. Sets `globalThis.__preventPress = true` to test
/// `preventDefault()` on click.
fn host_with_checkables() -> BakeDesktopHost {
    let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
    host.load_stylesheet(
        "body { margin: 0 } .c { display: block; width: 40px; height: 40px }",
    );
    let js = format!(
        r#"
        var root = __bn.root();
        var cb = __bn.createCustom({checkbox});
        __bn.className(cb, "c");
        __bn.attr(cb, "aria-label", "Accept");
        __bn.handlers(cb, {press});
        __bn.insert(root, cb, null);

        var radio = __bn.createCustom({radio});
        __bn.className(radio, "c");
        __bn.attr(radio, "aria-label", "Pro");
        __bn.handlers(radio, {press});
        __bn.insert(root, radio, null);

        var disabledCb = __bn.createCustom({checkbox});
        __bn.className(disabledCb, "c");
        __bn.attr(disabledCb, "disabled", "true");
        __bn.attr(disabledCb, "aria-label", "Locked");
        __bn.handlers(disabledCb, {press});
        __bn.insert(root, disabledCb, null);

        var preventCb = __bn.createCustom({checkbox});
        __bn.className(preventCb, "c");
        __bn.attr(preventCb, "checked", "true");
        __bn.attr(preventCb, "aria-label", "Prevented");
        __bn.handlers(preventCb, {press});
        __bn.insert(root, preventCb, null);

        var syncPreventCb = __bn.createCustom({checkbox});
        __bn.className(syncPreventCb, "c");
        __bn.attr(syncPreventCb, "aria-label", "SyncPrevent");
        __bn.handlers(syncPreventCb, {press});
        __bn.insert(root, syncPreventCb, null);

        globalThis.__bnDispatch = function(key, type, payload, extra) {{
            if (type === "focus" || type === "blur" || type === "keydown" || type === "keyup") return 0;
            var name = key === __bn.key(cb) ? "cb"
                : key === __bn.key(radio) ? "radio"
                : key === __bn.key(preventCb) ? "prevent"
                : key === __bn.key(syncPreventCb) ? "syncPrevent"
                : "locked";
            var chk = extra && typeof extra === "object" && "checked" in extra ? String(extra.checked) : String(extra);
            console.log("ev=" + name + ":" + type + ":" + payload + ":" + chk);
            if (type === "press" && name === "prevent") return 3;
            if (type === "press" && name === "syncPrevent") {{
                __bn.attr(syncPreventCb, "checked", "true");
                return 3;
            }}
            return 1;
        }};
        __bn.commit();
        "#,
        checkbox = bake_core::custom_view::CUSTOM_TYPE_CHECKBOX,
        radio = bake_core::custom_view::CUSTOM_TYPE_RADIO,
        press = bake_core::style_keys::HANDLER_PRESS,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "checkable_click.js")
        .expect("eval");
    host.build_scene(320.0, 480.0, 1.0);
    host
}

#[test]
fn checkbox_and_radio_fire_press_before_input_and_change_on_click_keyboard_and_a11y_toggle() {
    let mut host = host_with_checkables();
    let tree = host.a11y_tree().unwrap();
    let cb = find(&tree, "checkbox", "Accept").clone();
    let radio = find(&tree, "radio", "Pro").clone();
    let locked = find(&tree, "checkbox", "Locked").clone();
    let prevented = find(&tree, "checkbox", "Prevented").clone();
    let sync_prevented = find(&tree, "checkbox", "SyncPrevent").clone();

    // 1. Mouse click on checkbox: press -> input -> change in HTML order.
    host.handle_click(cb.frame.x + cb.frame.w / 2.0, cb.frame.y + cb.frame.h / 2.0);
    assert_eq!(
        events(&host),
        ["cb:press:1:true", "cb:input:1:true", "cb:change:1:true"]
    );

    // 2. Keyboard Space on focused checkbox: press -> input -> change (unchecking).
    let before = events(&host).len();
    host.handle_key_down(" ", false);
    assert_eq!(
        &events(&host)[before..],
        ["cb:press:0:false", "cb:input:0:false", "cb:change:0:false"]
    );

    // 3. A11y toggle on checkbox: press -> input -> change (checking).
    let before = events(&host).len();
    assert!(host.a11y_perform_action(cb.node_key, "toggle", None));
    assert_eq!(
        &events(&host)[before..],
        ["cb:press:1:true", "cb:input:1:true", "cb:change:1:true"]
    );

    // 4. Mouse click on unchecked radio -> press, input, change; second click -> press only.
    let before = events(&host).len();
    host.handle_click(radio.frame.x + radio.frame.w / 2.0, radio.frame.y + radio.frame.h / 2.0);
    assert_eq!(
        &events(&host)[before..],
        ["radio:press:1:true", "radio:input:1:true", "radio:change:1:true"]
    );
    let before = events(&host).len();
    host.handle_click(radio.frame.x + radio.frame.w / 2.0, radio.frame.y + radio.frame.h / 2.0);
    assert_eq!(&events(&host)[before..], ["radio:press:1:true"]);

    // 5. Disabled checkbox emits nothing on click.
    let before = events(&host).len();
    host.handle_click(locked.frame.x + locked.frame.w / 2.0, locked.frame.y + locked.frame.h / 2.0);
    assert_eq!(&events(&host)[before..], Vec::<String>::new());

    // 6. preventDefault() in press reverts checked state and suppresses input & change.
    let before = events(&host).len();
    host.handle_click(
        prevented.frame.x + prevented.frame.w / 2.0,
        prevented.frame.y + prevented.frame.h / 2.0,
    );
    assert_eq!(&events(&host)[before..], ["prevent:press:0:false"]);
    assert_eq!(
        find(&host.a11y_tree().unwrap(), "checkbox", "Prevented").checked,
        Some(true),
        "preventDefault must revert checkbox back to checked"
    );

    // 7. preventDefault() + synchronous checked attr update keeps the JS-written checked state.
    let before = events(&host).len();
    host.handle_click(
        sync_prevented.frame.x + sync_prevented.frame.w / 2.0,
        sync_prevented.frame.y + sync_prevented.frame.h / 2.0,
    );
    assert_eq!(&events(&host)[before..], ["syncPrevent:press:1:true"]);
    assert_eq!(
        find(&host.a11y_tree().unwrap(), "checkbox", "SyncPrevent").checked,
        Some(true),
        "synchronous checked update during preventDefault must not be reverted"
    );
}

fn host_with_select(remove_on_input: bool) -> (BakeDesktopHost, u64) {
    let mut host = BakeDesktopHost::new(400.0, 800.0, 1.0);
    let js = format!(
        r#"
        var select = __bn.createCustom({kind});
        __bn.attr(select, "value", "a");
        __bn.customPayload(select, JSON.stringify({{
            options: [{{value:"a", label:"Apple"}}, {{value:"b", label:"Banana"}},
                      {{value:"c", label:"Cherry", disabled:true}}], value:"a"
        }}));
        __bn.insert(__bn.root(), select);
        globalThis.__bnDispatch = function(key, type, payload, extra) {{
            if (type === "input" || type === "change") {{
                console.log("ev=" + type + ":" + extra + ":" + (key === __bn.key(select)));
                if ({remove_on_input} && type === "input") __bn.remove(__bn.root(), select);
            }}
            return 1;
        }};
        __bn.commit();
        "#,
        kind = bake_core::custom_view::CUSTOM_TYPE_SELECT,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "select.js").unwrap();
    let node = unsafe { (&(*host.document().root).children)[0] };
    (host, crate::a11y::node_key_of(node as usize))
}

#[test]
fn select_set_value_commits_an_enabled_option_and_emits_once_in_order() {
    let (mut host, key) = host_with_select(false);
    assert!(!host.a11y_perform_action(key, "setValue", Some("Banana")));
    assert!(!host.a11y_perform_action(key, "setValue", Some("c")));
    assert!(events(&host).is_empty());
    assert!(host.a11y_perform_action(key, "setValue", Some("b")));
    assert!(host.a11y_perform_action(key, "setValue", Some("b")));
    let node = unsafe { (&(*host.document().root).children)[0] };
    unsafe {
        assert_eq!((*node).control.as_ref().unwrap().value, "b");
        host.document_mut().set_attr(node, "disabled", Some(""));
    }
    assert!(!host.a11y_perform_action(key, "setValue", Some("a")));
    assert_eq!(events(&host), ["input:b:true", "change:b:true"]);
}

#[test]
fn select_removed_by_input_does_not_receive_change() {
    let (mut host, key) = host_with_select(true);
    assert!(host.a11y_perform_action(key, "setValue", Some("b")));
    assert_eq!(events(&host), ["input:b:true"]);
    assert!(!host.a11y_perform_action(key, "setValue", Some("a")));
}
