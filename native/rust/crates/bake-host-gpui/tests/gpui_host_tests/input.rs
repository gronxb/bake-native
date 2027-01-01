use super::*;

#[test]
fn gpui_visibility_transitions_deduplicate_and_flush_after_boot() {
    let mut host = BakeDesktopHost::new(400.0, 300.0, 2.0);
    // Queue a pre-boot hidden transition; should flush right after Hermes evaluates the bundle
    host.set_visibility(false);
    // Duplicate pre-boot false must be ignored
    host.set_visibility(false);

    let js = r#"
        globalThis.__visEvents = [];
        globalThis.__bnHostEvent = function(name, payload) {
            if (name === "__bakeVisibility") {
                globalThis.__visEvents.push(payload);
                console.log("vis:" + payload + ":" + globalThis.__visEvents.length);
            }
        };
    "#;
    host.boot_hermes_and_eval(js.as_bytes(), "visibility.js")
        .expect("eval visibility");

    assert!(
        host.logs().iter().any(|(_, m)| m == "vis:hidden:1"),
        "expected pre-boot hidden event flushed after boot, logs={:?}",
        host.logs()
    );

    // Duplicate false is deduplicated
    host.set_visibility(false);
    assert!(
        !host.logs().iter().any(|(_, m)| m.ends_with(":2")),
        "duplicate set_visibility(false) must not re-fire, logs={:?}",
        host.logs()
    );

    // Transition to visible fires once
    host.set_visibility(true);
    host.set_visibility(true);
    assert!(host.logs().iter().any(|(_, m)| m == "vis:visible:2"));
    assert!(!host.logs().iter().any(|(_, m)| m.ends_with(":3")));

    // Thread-safe DesktopHostHandle::set_visibility transitions back to hidden once
    let handle = host.host_handle();
    handle.set_visibility(false);
    handle.set_visibility(false);
    let (processed, quit) = host.drain_host_commands();
    assert!(!quit);
    assert_eq!(processed, 1);
    assert!(host.logs().iter().any(|(_, m)| m == "vis:hidden:3"));
    assert!(!host.logs().iter().any(|(_, m)| m.ends_with(":4")));
}

#[test]
fn gpui_keyboard_prevent_default_and_keyup() {
    let mut host = BakeDesktopHost::new(400.0, 300.0, 2.0);

    let js = format!(
        r#"
        globalThis.__bnHostEvent = function(name, payload) {{
            if (name === "resize") {{
                console.log("resize:" + __bnViewport.width + "x" + __bnViewport.height);
            }}
        }};

        var root = __bn.root();
        var inp = __bn.create({input});
        __bn.style(inp, {w}, 200, 0);
        __bn.style(inp, {h}, 36, 0);
        __bn.attr(inp, "value", "ab");
        __bn.insert(root, inp, null);
        __bn.commit();

        var inpKey = __bn.key(inp);
        globalThis.__blockKeys = {{ x: true, Backspace: true, Enter: true }};
        globalThis.__bnDispatch = function(key, type, payload, extra) {{
            if (key !== inpKey) return 0;
            if (type === "keydown") {{
                var ev = extra;
                console.log("kd:" + ev.key + "|" + ev.code + "|" + ev.keyCode + "|" + ev.isComposing);
                if (globalThis.__blockKeys[ev.key]) {{
                    return 3; // handled (1) | defaultPrevented (2)
                }}
                return 1;
            }}
            if (type === "keyup") {{
                var evu = extra;
                console.log("ku:" + evu.key + "|" + evu.code + "|" + evu.keyCode + "|" + evu.isComposing);
                return 1;
            }}
            if (type === "input") {{
                console.log("inp:" + extra);
                return 1;
            }}
            if (type === "press") {{
                console.log("enter_press");
                return 1;
            }}
            return 0;
        }};
        "#,
        input = Tag::TextInput as u32,
        w = StyleKey::Width as u32,
        h = StyleKey::Height as u32,
    );

    host.boot_hermes_and_eval(js.as_bytes(), "keys.js")
        .expect("eval keys");

    host.set_viewport(640.0, 480.0, 2.0);
    assert!(host.logs().iter().any(|(_, m)| m == "resize:640x480"));

    // Focus input by clicking inside it
    let _ = host.build_scene(640.0, 480.0, 2.0);
    host.handle_click(50.0, 18.0);
    assert!(!host.document().input.focused.is_null(), "input should be focused");

    // Allowed printable key 'c' dispatches keydown + mutates value to "abc" + keyup fires
    assert!(host.handle_key_down_with_char("c", false, Some("c")));
    assert!(host.handle_key_up("c", Some("c")));
    assert!(host.logs().iter().any(|(_, m)| m == "kd:c|KeyC|67|false"));
    assert!(host.logs().iter().any(|(_, m)| m == "inp:abc"));
    assert!(host.logs().iter().any(|(_, m)| m == "ku:c|KeyC|67|false"));

    // Prevented keys ('x', Backspace, Enter) fire keydown but MUST NOT mutate text or press
    assert!(host.handle_key_down_with_char("x", false, Some("x")));
    assert!(host.handle_key_down_with_char("backspace", false, None));
    assert!(host.handle_key_down_with_char("enter", false, None));
    let val = unsafe {
        (*host.document().input.focused)
            .control
            .as_ref()
            .map(|c| c.value.clone())
            .unwrap_or_default()
    };
    assert_eq!(val, "abc", "preventDefault() must block printable char and Backspace mutations");
    assert!(
        !host.logs().iter().any(|(_, m)| m == "enter_press"),
        "preventDefault() on Enter must block default press action"
    );
    assert!(host.logs().iter().any(|(_, m)| m == "kd:x|KeyX|88|false"));
    assert!(host.logs().iter().any(|(_, m)| m == "kd:Backspace|Backspace|8|false"));
    assert!(host.logs().iter().any(|(_, m)| m == "kd:Enter|Enter|13|false"));
}

#[test]
fn gpui_cursor_focus_mousedown_backspace_modal_tab_trap_and_letter_spacing() {
    use gpui::CursorStyle;

    let css = r#"
        body { cursor: default; }
        .bg-btn { width: 100px; height: 32px; cursor: pointer; }
        .modal { position: fixed; left: 20px; top: 40px; width: 320px; height: 240px; }
        .code-input {
            width: 280px; height: 48px; text-align: center;
            font-size: 24px; letter-spacing: 6px;
        }
        .link { width: 100px; height: 24px; cursor: auto; }
        .no-drop { width: 100px; height: 24px; cursor: not-allowed; }
        .action-btn { width: 120px; height: 32px; }
    "#;
    let js = format!(
        r#"
        globalThis.__log = [];
        var root = __bn.root();

        var bgBtn = __bn.create({button});
        __bn.attr(bgBtn, "role", "button");
        __bn.className(bgBtn, "bg-btn");
        __bn.handlers(bgBtn, {press});
        __bn.insert(root, bgBtn, null);

        var modal = __bn.create({div});
        __bn.className(modal, "modal");
        __bn.attr(modal, "role", "alertdialog");
        __bn.attr(modal, "aria-modal", "true");
        __bn.insert(root, modal, null);

        var input = __bn.create({input});
        __bn.className(input, "code-input");
        __bn.attr(input, "placeholder", "000000");
        __bn.attr(input, "aria-label", "Pairing code");
        __bn.insert(modal, input, null);

        var link = __bn.create({a});
        __bn.attr(link, "role", "link");
        __bn.attr(link, "tabindex", "0");
        __bn.className(link, "link");
        __bn.attr(link, "href", "https://example.com");
        __bn.insert(modal, link, null);

        var noDrop = __bn.create({div});
        __bn.className(noDrop, "no-drop");
        __bn.insert(modal, noDrop, null);

        var cancelBtn = __bn.create({button});
        __bn.attr(cancelBtn, "role", "button");
        __bn.className(cancelBtn, "action-btn");
        __bn.attr(cancelBtn, "aria-label", "Decline");
        __bn.handlers(cancelBtn, {press} | {stands_for_button});
        var cancelTxt = __bn.create({text});
        __bn.text(cancelTxt, "Decline");
        __bn.insert(cancelBtn, cancelTxt, null);
        __bn.insert(modal, cancelBtn, null);

        var approveBtn = __bn.create({button});
        __bn.attr(approveBtn, "role", "button");
        __bn.className(approveBtn, "action-btn");
        __bn.attr(approveBtn, "aria-label", "Approve");
        __bn.attr(approveBtn, "aria-disabled", "true");
        __bn.handlers(approveBtn, {press});
        __bn.insert(modal, approveBtn, null);

        globalThis.__bnDispatch = function(key, type, num, str) {{
            globalThis.__log.push(type + ":" + (str || ""));
            if (type === "keydown" && str) {{
                if (str && str.key === "x") return 3; // handled + preventDefault
                return 1; // handled, NOT preventDefault (e.g. Enter-only listener)
            }}
            return 1;
        }};
        __bn.commit();
        "#,
        button = Tag::View as u32,
        div = Tag::View as u32,
        input = Tag::TextInput as u32,
        a = Tag::View as u32,
        text = Tag::Text as u32,
        press = HANDLER_PRESS,
        stands_for_button = bake_core::style_keys::HANDLER_BUTTON,
    );

    let mut host = BakeDesktopHost::new(380.0, 600.0, 2.0);
    host.load_stylesheet(css);
    host.boot_hermes_and_eval(js.as_bytes(), "test-ux.js").expect("eval");
    host.commit_current();

    // 1. Inspect PaintContent::Control for text_align + letter_spacing
    let scene = host.build_scene(380.0, 600.0, 2.0);
    let ctrl = scene
        .records
        .iter()
        .find_map(|r| match &r.content {
            PaintContent::Control {
                text_align,
                letter_spacing,
                ..
            } => Some((r.bounds, *text_align, *letter_spacing)),
            _ => None,
        })
        .expect("input control record");
    assert_eq!(ctrl.1, 1, "text-align: center must propagate to Control");
    assert!(
        (ctrl.2 - 6.0).abs() < 0.1,
        "letter-spacing: 6px must propagate to Control, got {}",
        ctrl.2
    );

    // 2. Cursor style resolution on hover across elements
    let tree = host.a11y_tree().expect("a11y tree");
    let input_node = tree
        .find_by_role("textbox", Some("Pairing code"))
        .into_iter()
        .next()
        .expect("textbox in a11y tree");
    let decline_btn = tree
        .find_by_role("button", Some("Decline"))
        .into_iter()
        .next()
        .expect("Decline button in a11y tree");
    let link_node = tree
        .find_by_role("link", None)
        .into_iter()
        .next()
        .expect("link in a11y tree");

    // Hover input -> IBeam
    host.handle_pointer_move(
        input_node.frame.x + input_node.frame.w * 0.5,
        input_node.frame.y + input_node.frame.h * 0.5,
        false,
    );
    assert_eq!(host.hovered_cursor_style(), CursorStyle::IBeam);

    // Hover link -> PointingHand
    host.handle_pointer_move(
        link_node.frame.x + 10.0,
        link_node.frame.y + 10.0,
        false,
    );
    assert_eq!(host.hovered_cursor_style(), CursorStyle::PointingHand);

    // Hover background button with cursor: pointer -> PointingHand
    host.handle_pointer_move(10.0, 10.0, false);
    assert_eq!(host.hovered_cursor_style(), CursorStyle::PointingHand);

    // Hover .no-drop -> OperationNotAllowed (right below link inside modal)
    host.handle_pointer_move(
        link_node.frame.x + 10.0,
        link_node.frame.y + link_node.frame.h + 10.0,
        false,
    );
    assert_eq!(
        host.hovered_cursor_style(),
        CursorStyle::OperationNotAllowed
    );

    // 3. Focus-on-mousedown (without mouseup) on input
    assert!(!host.focused_is_text_input());
    assert!(host.handle_pointer_down(
        input_node.frame.x + input_node.frame.w * 0.5,
        input_node.frame.y + input_node.frame.h * 0.5,
    ));
    assert!(
        host.focused_is_text_input(),
        "mousedown on <input> must immediately focus it"
    );

    // 4. KeyDownOutcome: printable char with non-preventing onKeyDown must NOT stop propagation
    let out_printable = host.handle_key_down_outcome("1", false, false, false, false, Some("1"), false);
    assert!(
        !out_printable.stop_propagation,
        "printable key without preventDefault must propagate to OS IME"
    );
    assert!(host.ime_replace_text_in_range(None, "1"));
    assert!(host.ime_replace_text_in_range(None, "2"));
    assert!(host.ime_replace_text_in_range(None, "3"));
    assert_eq!(host.focused_text_edit_state().unwrap().0, "123");

    // Prevented printable key MUST stop propagation so OS IME does not insert it
    let out_prevented = host.handle_key_down_outcome("x", false, false, false, false, Some("x"), false);
    assert!(out_prevented.stop_propagation);

    // 5. Backspace deletes all the way to empty and always stops propagation (no OS beep)
    for expected in ["12", "1", "", ""] {
        let out_bs = host.handle_key_down_outcome("backspace", false, false, false, false, None, false);
        assert!(
            out_bs.stop_propagation,
            "Backspace on focused text input must always stop propagation"
        );
        assert_eq!(host.focused_text_edit_state().unwrap().0, expected);
    }

    // 6. Tab inside aria-modal="true" alertdialog traps focus inside modal and skips disabled Approve
    let mut visited_roles = Vec::new();
    for _ in 0..4 {
        let out_tab = host.handle_key_down_outcome("tab", false, false, false, false, None, false);
        assert!(out_tab.stop_propagation);
        let cur_tree = host.a11y_tree().unwrap();
        fn find_focused(n: &bake_host_gpui::DesktopA11yNode) -> Option<(String, String)> {
            if n.focused {
                return Some((n.role.to_owned(), n.label.clone()));
            }
            for c in &n.children {
                if let Some(hit) = find_focused(c) {
                    return Some(hit);
                }
            }
            None
        }
        visited_roles.push(find_focused(&cur_tree));
    }
    // Order inside modal: input -> link -> Decline -> input (Approve is disabled, bgBtn is outside modal)
    assert_eq!(visited_roles[0], Some(("link".to_owned(), String::new())));
    assert_eq!(visited_roles[1], Some(("button".to_owned(), "Decline".to_owned())));
    assert_eq!(visited_roles[2], Some(("textbox".to_owned(), "Pairing code".to_owned())));

    // 7. Clicking child text inside Decline button focuses Decline (does not blur!)
    host.handle_pointer_down(
        decline_btn.frame.x + decline_btn.frame.w * 0.5,
        decline_btn.frame.y + decline_btn.frame.h * 0.5,
    );
    let after_btn_click = host.a11y_tree().unwrap();
    let decline_after = after_btn_click
        .find_by_role("button", Some("Decline"))
        .into_iter()
        .next()
        .unwrap();
    assert!(
        decline_after.focused,
        "mousedown on child text inside <button> must focus the ancestor <button>"
    );

    // 8. DesktopHostHandle::perform_a11y_action routes VoiceOver focus/setValue cleanly
    let handle = host.host_handle();
    handle.perform_a11y_action(input_node.node_key, "setValue", Some("654321".to_owned()));
    let (processed, quit) = host.drain_host_commands();
    assert!(!quit);
    assert!(processed >= 1);
    assert_eq!(host.focused_text_edit_state().unwrap().0, "654321");
}

/// A scripted `tap` on a control that is already in the viewport taps it in place, like
/// Playwright's click; it scrolls the page only for a control outside the viewport. Repro:
/// react-shadcn `dialog-open` on mac scrolled the page by 185.6px before tapping
/// `Edit summary` (y=186), because the driver measured the viewport from the root's frame.
#[test]
fn gpui_test_tap_scrolls_only_to_reach_an_offscreen_target() {
    let mut host = BakeDesktopHost::new(390.0, 844.0, 1.0);
    host.load_stylesheet(
        ".page { display: flex; flex-direction: column; width: 390px; }
         .gap { height: 186px; } .btn { height: 28px; width: 120px; } .tall { height: 2000px; }",
    );
    unsafe {
        let doc = host.document_mut();
        let page = doc.create_node(Tag::View);
        doc.set_class_list(page, "page");
        doc.insert_node(doc.root, page, std::ptr::null_mut());
        let mut add = |class: &str, id: &str| {
            let n = doc.create_node(Tag::View);
            if !id.is_empty() { doc.set_attr(n, "role", Some("button")); }
            doc.set_class_list(n, class);
            if !id.is_empty() {
                doc.set_attr(n, "data-testid", Some(id));
            }
            doc.insert_node(page, n, std::ptr::null_mut());
        };
        add("gap", "");
        add("btn", "visible-btn");
        add("tall", "");
        add("btn", "far-btn");
    }
    host.commit_current();
    host.run_test_action("tap", Some("visible-btn"), None).expect("tap visible");
    host.commit_current();
    let root = host.document().root;
    assert_eq!(unsafe { (*root).scroll_y }, 0.0, "an on-screen target is tapped without scrolling");

    host.run_test_action("tap", Some("far-btn"), None).expect("tap far");
    host.commit_current();
    let sy = unsafe { (*root).scroll_y };
    assert!(sy > 1000.0, "an off-screen target is scrolled into view: scroll_y={sy}");
}

/// A disabled target takes no tap, so the picture after it would show the state before it.
#[test]
fn gpui_test_action_tap_on_a_disabled_target_is_an_error() {
    let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
    unsafe {
        let doc = host.document_mut();
        let button = doc.create_node(Tag::View);
        doc.set_attr(button, "role", Some("button"));
        doc.set_attr(button, "data-testid", Some("fire"));
        doc.set_attr(button, "disabled", Some("true"));
        doc.insert_node(doc.root, button, std::ptr::null_mut());
        let icon = doc.create_node(Tag::View);
        doc.set_attr(icon, "data-testid", Some("icon"));
        doc.insert_node(button, icon, std::ptr::null_mut());
    }
    host.commit_current();
    assert!(host.has_test_target("fire") && !host.has_test_target("text:Ready"));
    for target in ["fire", "icon"] {
        let error = host.run_test_action("tap", Some(target), None).unwrap_err();
        assert_eq!(error, format!("tap: {target} is disabled"));
    }
    let button = unsafe { (&(*host.document().root).children)[0] };
    unsafe { host.document_mut().set_attr(button, "disabled", None) };
    host.commit_current();
    host.run_test_action("tap", Some("fire"), None).expect("an enabled button takes the tap");
}

/// The mouse's boundary: the host reports the nearest node with pointer handlers under the mouse
/// as `pointerover` (null: none) only when it changes, before the `pointermove` at the new node,
/// and reports none when the mouse leaves the window. The renderer sends the DOM boundary events
/// (pointerout/leave/over/enter, in Chromium's order) from these reports.
#[test]
fn gpui_reports_the_pointer_node_under_the_mouse_only_when_it_changes() {
    let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
    host.load_stylesheet(
        r#"
        body { margin: 0 }
        .shell { width: 320px; height: 480px; }
        .outer { width: 200px; height: 200px; padding: 20px; }
        .inner { width: 100px; height: 100px; }
        "#,
    );
    let js = format!(
        r#"
        var root = __bn.root();
        var shell = __bn.create({div});
        __bn.className(shell, "shell");
        var outer = __bn.create({div});
        __bn.className(outer, "outer");
        __bn.handlers(outer, {hp});
        __bn.insert(shell, outer, null);
        var inner = __bn.create({div});
        __bn.className(inner, "inner");
        __bn.handlers(inner, {hp});
        __bn.insert(outer, inner, null);
        __bn.insert(root, shell, null);
        var names = {{}};
        names[__bn.key(outer)] = "outer";
        names[__bn.key(inner)] = "inner";
        names[0] = "none";
        globalThis.__bnDispatch = function(key, type, payload, extra) {{
            console.log("ev=" + type + "@" + (names[key] || key));
            return 1;
        }};
        __bn.commit();
        "#,
        div = Tag::View as u32,
        hp = bake_core::style_keys::HANDLER_POINTER,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "gpui_pointer_over.js").expect("eval");
    host.build_scene(320.0, 480.0, 1.0);
    let mut seen = host.logs().len();
    let mut take = |host: &mut BakeDesktopHost| {
        let logs = host.logs();
        let out: Vec<&str> = logs[seen..].iter().filter_map(|(_, m)| m.strip_prefix("ev=")).collect();
        let out = out.join(",");
        seen = logs.len();
        out
    };

    // Into the outer node's padding, then into the inner node.
    host.handle_pointer_move(5.0, 5.0, false);
    assert_eq!(take(&mut host), "pointerover@outer,pointermove@outer");
    host.handle_pointer_move(30.0, 30.0, false);
    assert_eq!(take(&mut host), "pointerover@inner,pointermove@inner");
    // Moving within the inner node reports nothing new.
    host.handle_pointer_move(40.0, 50.0, false);
    host.handle_pointer_move(60.0, 70.0, false);
    assert_eq!(take(&mut host), "pointermove@inner,pointermove@inner");
    // Off every pointer node: over none, and no pointermove.
    host.handle_pointer_move(300.0, 400.0, false);
    assert_eq!(take(&mut host), "pointerover@none");
    host.handle_pointer_move(301.0, 401.0, false);
    assert_eq!(take(&mut host), "");
    // Back in, then out of the window.
    host.handle_pointer_move(30.0, 30.0, false);
    assert_eq!(take(&mut host), "pointerover@inner,pointermove@inner");
    host.handle_pointer_exit(-1.0, -1.0);
    assert_eq!(take(&mut host), "pointerover@none");
    host.handle_pointer_exit(-1.0, -1.0);
    assert_eq!(take(&mut host), "");
}

#[test]
fn legacy_select_has_no_native_picker_or_options_menu() {
    let mut host = BakeDesktopHost::new(380., 600., 1.);
    let select = unsafe {
        let root = host.document().root;
        let node = host.document_mut().create_custom_node(bake_core::custom_view::CUSTOM_TYPE_SELECT);
        host.document_mut().set_custom_payload(node, r#"{"options":[{"value":"a","label":"Apple"}]}"#);
        host.document_mut().insert_node(root, node, std::ptr::null_mut());
        node
    };
    let scene = host.build_scene(380., 600., 1.);
    let record = scene.records.iter().find(|r| r.node_ptr == select as usize).unwrap();
    assert!(matches!(record.content, PaintContent::Box));
    let key = bake_host_gpui::a11y::node_key_of(select as usize);
    assert!(!host.a11y_perform_action(key, "showOptions", None));
}

type KeyRow = (&'static str, &'static str, &'static str, &'static str);

/// What a page hears on a focused element in Chromium 159.0.8154.6 on macOS: `d` keydown, `u` keyup, `P` click.
/// The first column is a `<button>`, alone and with the role link, switch or checkbox, as a `Pressable` is on the
/// web. The second is an `<input>` checkbox, switch or radio. All of one column gave the same.
/// A step is a key with its modifiers; `-` lets it go, `Tab` and `Shift+Tab` move focus away and back.
const KEY_PRESSES: &[KeyRow] = &[
    // What `preventDefault` stops, steps, button, input.
    ("", "Enter -Enter", "dPu", "du"),
    ("", "Enter Enter Enter -Enter", "dPdPdPu", "dddu"),
    ("keydown", "Enter Enter -Enter", "ddu", "ddu"),
    ("first keydown", "Enter Enter -Enter", "ddPu", "ddu"),
    ("keyup", "Enter -Enter", "dPu", "du"),
    ("", "Enter Tab -Enter", "dP", "d"),
    ("", "Enter Tab Shift+Tab -Enter", "dPu", "du"),
    ("", "Enter Escape -Escape -Enter", "dPu", "du"),
    ("", "Control+Enter -Enter", "du", "du"),
    ("", "Alt+Enter -Enter", "du", "du"),
    ("", "Meta+Enter -Enter", "du", "du"),
    ("", "Shift+Enter -Enter", "dPu", "du"),
    ("", "Space -Space", "duP", "duP"),
    ("", "Space Space Space -Space", "ddduP", "ddduP"),
    ("keydown", "Space Space -Space", "ddu", "ddu"),
    ("first keydown", "Space Space -Space", "dduP", "dduP"),
    ("keyup", "Space -Space", "du", "du"),
    ("", "Space Tab -Space", "d", "d"),
    ("", "Space Tab Shift+Tab -Space", "du", "du"),
    ("", "Space Escape -Escape -Space", "duP", "duP"),
    ("", "Control+Space -Space", "duP", "duP"),
    ("", "Alt+Space -Space", "duP", "duP"),
    ("", "Meta+Space -Space", "duP", "duP"),
    ("", "Shift+Space -Space", "duP", "duP"),
    ("", "Space Enter -Enter -Space", "ddPuu", "dduuP"),
    ("", "-Space", "u", "u"),
];

/// Runs `steps` on the element that `create` makes, first in a page with a second button.
fn heard(create: &str, prevent: &str, steps: &str) -> String {
    let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
    let js = format!(
        r#"
        var x = {create};
        var other = __bn.create({view});
        [x, other].forEach(function (node) {{
            __bn.handlers(node, {press});
            __bn.insert(__bn.root(), node, null);
        }});
        var me = __bn.key(x), first = true;
        globalThis.__bnDispatch = function (key, type, payload, extra) {{
            if (key !== me) return 0;
            if (type === "press") {{ console.log("P"); return 1; }}
            if ((type !== "keydown" && type !== "keyup") || (extra.key !== "Enter" && extra.key !== " ")) return 0;
            console.log(type === "keydown" ? "d" : "u");
            var stops = "{prevent}" === type || ("{prevent}" === "first keydown" && type === "keydown" && first);
            first = false;
            return stops ? 3 : 0;
        }};
        __bn.commit();
        "#,
        view = Tag::View as u32,
        press = HANDLER_PRESS,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "key_presses.js").expect("eval");
    host.build_scene(320.0, 480.0, 1.0);
    host.handle_key_down("tab", false);
    let x = unsafe { (&(*host.document().root).children)[0] };
    assert_eq!(host.document().input.focused, x, "Tab focuses it");
    let seen = host.logs().len();
    for step in steps.split(' ') {
        if let Some(key) = step.strip_prefix('-') {
            host.handle_key_up(&key.to_lowercase(), None);
            continue;
        }
        let (held, key) = step.split_once('+').unwrap_or(("", step));
        let on = |name| held == name;
        host.handle_key_down_with_modifiers(&key.to_lowercase(), on("Shift"), on("Control"), on("Alt"), on("Meta"));
    }
    host.logs()[seen..].iter().map(|(_, m)| m.as_str()).collect()
}

fn assert_key_presses(elements: &[(&str, String)], expected: impl Fn(&KeyRow) -> &'static str) {
    let wrong: Vec<String> = elements
        .iter()
        .flat_map(|(name, create)| KEY_PRESSES.iter().map(move |row| (name, create, row)))
        .filter_map(|(name, create, row)| {
            let (got, want) = (heard(create, row.0, row.1), expected(row));
            (got != want).then(|| format!("{name}: {} (prevents {:?}): {got}, Chromium {want}", row.1, row.0))
        })
        .collect();
    assert!(wrong.is_empty(), "{} differ:\n{}", wrong.len(), wrong.join("\n"));
}

#[test]
fn keys_press_a_focused_button_as_in_chromium() {
    let button = |role: &str| {
        format!(r#"(function () {{ var n = __bn.create({}); __bn.attr(n, "role", "{role}"); return n; }})()"#, Tag::View as u32)
    };
    let elements = ["button", "link", "switch", "checkbox"].map(|role| (role, button(role)));
    assert_key_presses(&elements, |row| row.2);
}

#[test]
fn keys_change_a_focused_checkbox_radio_and_switch_as_in_chromium() {
    use bake_core::custom_view::{CUSTOM_TYPE_CHECKBOX, CUSTOM_TYPE_RADIO};
    let elements = [
        ("checkbox", format!("__bn.createCustom({CUSTOM_TYPE_CHECKBOX})")),
        ("radio", format!("__bn.createCustom({CUSTOM_TYPE_RADIO})")),
        ("switch", format!("__bn.create({})", Tag::Switch as u32)),
    ];
    assert_key_presses(&elements, |row| row.3);
}
