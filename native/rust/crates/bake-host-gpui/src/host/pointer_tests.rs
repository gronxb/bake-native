use super::*;
use bake_core::style_keys::HANDLER_PRESS;
use bake_core::tags::Tag;

use crate::host::BakeDesktopHost;

#[test]
fn css_cursor_to_style_maps_standard_values_and_text_default() {
    assert_eq!(css_cursor_to_style(0, false), None);
    assert_eq!(css_cursor_to_style(1, false), Some(CursorStyle::PointingHand));
    assert_eq!(css_cursor_to_style(2, false), Some(CursorStyle::IBeam));
    assert_eq!(css_cursor_to_style(4, false), Some(CursorStyle::Arrow));
    assert_eq!(css_cursor_to_style(4, true), Some(CursorStyle::IBeam));
    assert_eq!(css_cursor_to_style(8, false), Some(CursorStyle::ResizeLeftRight));
}

#[test]
fn mouse_pointer_fields_name_the_button_and_place_the_page_point() {
    let field = |fields: &[(String, JsiValue)], name: &str| {
        fields.iter().find(|(key, _)| key == name).map(|(_, value)| match value {
            JsiValue::Number(n) => n.to_string(),
            JsiValue::String(s) => s.clone(),
            _ => String::new(),
        })
    };
    // A press of the secondary button, with the page scrolled 120 down.
    let fields = mouse_pointer_fields(10.0, 20.0, (0.0, 120.0), SECONDARY_BUTTON, SECONDARY_BUTTONS);
    assert_eq!(field(&fields, "button").as_deref(), Some("2"));
    assert_eq!(field(&fields, "buttons").as_deref(), Some("2"));
    assert_eq!(field(&fields, "clientY").as_deref(), Some("20"));
    assert_eq!(field(&fields, "pageY").as_deref(), Some("140"));
    assert_eq!(field(&fields, "pointerType").as_deref(), Some("mouse"));
    // The primary button held during a move.
    let fields = mouse_pointer_fields(10.0, 20.0, (0.0, 0.0), 0, 1);
    assert_eq!(field(&fields, "button").as_deref(), Some("0"));
    assert_eq!(field(&fields, "buttons").as_deref(), Some("1"));
}

#[test]
fn filter_scroll_for_touch_action_enforces_locks_only_while_pressed() {
    // Not pressed -> passes through unchanged
    assert_eq!(filter_scroll_for_touch_action(false, 1, 10.0, 20.0), Some((10.0, 20.0)));
    // Pressed + none -> blocked
    assert_eq!(filter_scroll_for_touch_action(true, 1, 10.0, 20.0), None);
    // Pressed + pan-x -> zeroes Y, rejects pure Y scroll
    assert_eq!(filter_scroll_for_touch_action(true, 2, 10.0, 20.0), Some((10.0, 0.0)));
    assert_eq!(filter_scroll_for_touch_action(true, 2, 0.0, 20.0), None);
    // Pressed + pan-y -> zeroes X, rejects pure X scroll
    assert_eq!(filter_scroll_for_touch_action(true, 3, 10.0, 20.0), Some((0.0, 20.0)));
    assert_eq!(filter_scroll_for_touch_action(true, 3, 10.0, 0.0), None);
}

#[test]
fn a_press_outside_an_open_popover_closes_it_and_reaches_what_is_under_it() {
    let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
    host.load_stylesheet(
        "body { margin: 0 } .count { display: block; width: 100px; height: 40px } \
         .menu { width: 100px; height: 100px }",
    );
    let js = format!(
        r#"
        var root = __bn.root();
        var count = __bn.create({button});
        __bn.attr(count, "role", "button");
        __bn.className(count, "count");
        __bn.handlers(count, {press});
        __bn.insert(root, count, null);
        var menu = __bn.create({div});
        __bn.className(menu, "menu");
        __bn.attr(menu, "popover", "auto");
        __bn.insert(root, menu, null);
        globalThis.__bnDispatch = function(key, type, payload, extra) {{
            if (type === "press" || type === "dismiss")
                console.log("ev=" + type + "@" + (key === __bn.key(count) ? "count" : "menu"));
            return 1;
        }};
        __bn.commit();
        __bn.showPopover(menu, true);
        __bn.commit();
        "#,
        button = Tag::View as u32,
        div = Tag::View as u32,
        press = HANDLER_PRESS,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "light_dismiss.js")
        .expect("eval");
    host.build_scene(320.0, 480.0, 1.0);
    assert_eq!(host.doc.overlays.entries.len(), 1, "the menu is open");

    assert!(host.handle_click(20.0, 20.0));
    let events: Vec<&str> = host
        .logs()
        .iter()
        .filter_map(|(_, m)| m.strip_prefix("ev="))
        .collect();
    assert_eq!(events, ["dismiss@menu", "press@count"]);
    assert!(host.doc.overlays.entries.is_empty(), "the menu closed");
}

#[test]
fn a_press_on_the_element_that_showed_the_popover_reaches_it_without_a_light_dismiss() {
    let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
    host.load_stylesheet(
        "body { margin: 0 } .anchor { display: block; width: 100px; height: 40px } \
         .trigger { display: block; width: 100px; height: 40px } \
         .other { display: block; width: 100px; height: 40px } \
         .menu { width: 100px; height: 100px }",
    );
    // The menu is shown with its trigger's anchor (the trigger's parent) as the source, as
    // `showPopover({ source })` does.
    let js = format!(
        r#"
        var root = __bn.root();
        var anchor = __bn.create({div});
        __bn.className(anchor, "anchor");
        __bn.insert(root, anchor, null);
        var trigger = __bn.create({button});
        __bn.attr(trigger, "role", "button");
        __bn.className(trigger, "trigger");
        __bn.handlers(trigger, {press});
        __bn.insert(anchor, trigger, null);
        var other = __bn.create({button});
        __bn.attr(other, "role", "button");
        __bn.className(other, "other");
        __bn.handlers(other, {press});
        __bn.insert(root, other, null);
        var menu = __bn.create({div});
        __bn.className(menu, "menu");
        __bn.attr(menu, "popover", "auto");
        __bn.insert(root, menu, null);
        globalThis.__bnDispatch = function(key, type, payload, extra) {{
            if (type === "press" || type === "dismiss")
                console.log("ev=" + type + "@" + (key === __bn.key(trigger) ? "trigger"
                    : key === __bn.key(other) ? "other" : "menu"));
            return 1;
        }};
        __bn.commit();
        __bn.showPopover(menu, true, anchor);
        __bn.commit();
        "#,
        button = Tag::View as u32,
        div = Tag::View as u32,
        press = HANDLER_PRESS,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "light_dismiss_source.js")
        .expect("eval");
    host.build_scene(320.0, 480.0, 1.0);
    assert_eq!(host.doc.overlays.entries.len(), 1, "the menu is open");

    // On the trigger: its own handler hears the press, the menu stays for it to toggle.
    assert!(host.handle_click(20.0, 20.0));
    assert_eq!(host.doc.overlays.entries.len(), 1, "the menu is still open");
    // Elsewhere: the light dismiss closes it first.
    assert!(host.handle_click(20.0, 60.0));
    let events: Vec<&str> = host
        .logs()
        .iter()
        .filter_map(|(_, m)| m.strip_prefix("ev="))
        .collect();
    assert_eq!(events, ["press@trigger", "dismiss@menu", "press@other"]);
    assert!(host.doc.overlays.entries.is_empty(), "the menu closed");
}

#[test]
fn clicking_overflowing_child_over_sibling_hits_child_and_overflow_hidden_clips() {
    let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
    host.load_stylesheet(
        "body { margin: 0 } \
         .stage { position: relative; width: 260px; height: 120px } \
         .back { position: absolute; left: 0; top: 0; width: 200px; height: 48px } \
         .parent-vis { position: absolute; left: 0; top: 64px; width: 100px; height: 32px; overflow: visible } \
         .parent-hid { position: absolute; left: 0; top: 64px; width: 100px; height: 32px; overflow: hidden } \
         .over { position: absolute; left: 0; top: -64px; width: 120px; height: 48px }",
    );
    let js = format!(
        r#"
        var root = __bn.root();
        var s1 = __bn.create({div});
        __bn.className(s1, "stage");
        __bn.insert(root, s1, null);
        var back1 = __bn.create({button});
        __bn.attr(back1, "role", "button");
        __bn.className(back1, "back");
        __bn.handlers(back1, {press});
        __bn.insert(s1, back1, null);
        var p1 = __bn.create({div});
        __bn.className(p1, "parent-vis");
        __bn.insert(s1, p1, null);
        var over1 = __bn.create({button});
        __bn.attr(over1, "role", "button");
        __bn.className(over1, "over");
        __bn.handlers(over1, {press});
        __bn.insert(p1, over1, null);

        var s2 = __bn.create({div});
        __bn.className(s2, "stage");
        __bn.insert(root, s2, null);
        var back2 = __bn.create({button});
        __bn.attr(back2, "role", "button");
        __bn.className(back2, "back");
        __bn.handlers(back2, {press});
        __bn.insert(s2, back2, null);
        var p2 = __bn.create({div});
        __bn.className(p2, "parent-hid");
        __bn.insert(s2, p2, null);
        var over2 = __bn.create({button});
        __bn.attr(over2, "role", "button");
        __bn.className(over2, "over");
        __bn.handlers(over2, {press});
        __bn.insert(p2, over2, null);

        globalThis.__bnDispatch = function(key, type) {{
            if (type !== "press") return 0;
            var name = key === __bn.key(over1) ? "over1"
                : key === __bn.key(back1) ? "back1"
                : key === __bn.key(over2) ? "over2"
                : key === __bn.key(back2) ? "back2" : "other";
            console.log("hit=" + name);
            return 1;
        }};
        __bn.commit();
        "#,
        div = Tag::View as u32,
        button = Tag::View as u32,
        press = HANDLER_PRESS,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "overflow_hit.js")
        .expect("eval");
    host.build_scene(320.0, 480.0, 1.0);

    // Stage 1 (overflow: visible): (50, 24) hits overflowing child, not back sibling
    assert!(host.handle_click(50.0, 24.0));
    // Stage 2 (overflow: hidden, y starts at 120): (50, 144) hits back sibling, not clipped child
    assert!(host.handle_click(50.0, 144.0));

    let hits: Vec<&str> = host
        .logs()
        .iter()
        .filter_map(|(_, m)| m.strip_prefix("hit="))
        .collect();
    assert_eq!(hits, ["over1", "back2"]);
}

#[test]
fn popover_painted_above_a_sheet_receives_pointer_and_click() {
    let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
    host.load_stylesheet("bake-modal { width: 200px; height: 120px } .menu { width: 100px; height: 100px }");
    let js = format!(
        r#"
        var sheet = __bn.create({dialog}), menu = __bn.create({div});
        __bn.attr(sheet, "open", "");
        __bn.insert(__bn.root(), sheet, null);
        __bn.className(menu, "menu");
        __bn.attr(menu, "popover", "auto");
        __bn.handlers(menu, {handlers});
        __bn.insert(__bn.root(), menu, null);
        __bn.commit();
        __bn.showPopover(menu, true);
        __bn.commit();
        "#,
        dialog = Tag::Modal as u32, div = Tag::View as u32, handlers = HANDLER_POINTER | HANDLER_PRESS,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "sheet_menu.js").unwrap();
    host.build_scene(320.0, 480.0, 1.0);
    let menu = host.doc.overlays.entries[0].node;
    assert_eq!(unsafe { host.doc.hit_test(160.0, 240.0) }, menu);
    host.handle_pointer_down(160.0, 240.0);
    assert_eq!(host.doc.input.active, menu);
    assert!(matches!(host.click_route(160.0, 240.0), ClickRoute::Node { hit, .. } if hit == menu));
}

#[test]
fn pointer_events_follow_the_centered_sheet_and_only_a_click_dismisses_its_backdrop() {
    let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
    host.load_stylesheet(
        "body { margin: 0 } \
         .page { position: fixed; inset: 0 } \
         bake-modal { width: 200px; height: 120px; margin: 0; padding: 0; border: 0 } \
         .target { width: 120px; height: 34px } bake-modal:active .target:active { height: 44px }",
    );
    let js = format!(
        r#"
        var page = __bn.create({div}), sheet = __bn.create({dialog}), target = __bn.create({div});
        __bn.className(page, "page");
        __bn.className(target, "target");
        __bn.attr(sheet, "open", "");
        __bn.handlers(page, {pointer});
        __bn.handlers(target, {pointer});
        __bn.insert(__bn.root(), page, null);
        __bn.insert(__bn.root(), sheet, null);
        __bn.insert(sheet, target, null);
        globalThis.__bnDispatch = function(key, type) {{
            if (type === "pointerdown" || type === "pointerup") {{
                const recipient = key === __bn.key(target) ? __bn.rect(target).height
                    : key === 0 ? "capture-only" : key === __bn.key(page) ? "page" : "unexpected";
                console.log("event=" + type + ":" + recipient);
            }}
            return 1;
        }};
        __bn.commit();
        "#,
        div = Tag::View as u32, dialog = Tag::Modal as u32, pointer = HANDLER_POINTER,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "sheet_pointer.js").unwrap();
    host.build_scene(320.0, 480.0, 1.0);
    let sheet = unsafe { find_open_sheet_node(&host.doc) }.unwrap();
    // Centered at (60, 180) by the desktop host, independent of the DOM frame.
    host.handle_pointer_down(90.0, 196.0);
    host.handle_pointer_up(90.0, 196.0);
    host.handle_pointer_down(10.0, 10.0);
    assert!(host.doc.input.active.is_null());
    host.handle_pointer_up(10.0, 10.0);
    assert_eq!(unsafe { find_open_sheet_node(&host.doc) }, Some(sheet));
    let events: Vec<_> = host.logs().iter().filter_map(|(_, m)| m.strip_prefix("event=")).collect();
    // A release over the backdrop must still reach the renderer's pointer capture table.
    assert_eq!(events, ["pointerdown:44", "pointerup:34", "pointerup:capture-only"]);
    assert!(host.handle_click(10.0, 10.0));
    assert!(unsafe { find_open_sheet_node(&host.doc) }.is_none());
}

#[test]
fn clicking_overflowing_child_inside_open_sheet_hits_child_instead_of_sibling_behind() {
    let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
    host.load_stylesheet(
        "body { margin: 0 } \
         .sheet { width: 240px; height: 180px; padding: 0; border: none } \
         .stage { position: relative; width: 240px; height: 180px } \
         .back { position: absolute; left: 0; top: 0; width: 200px; height: 48px } \
         .parent { position: absolute; left: 0; top: 72px; width: 100px; height: 32px; overflow: visible } \
         .over { position: absolute; left: 0; top: -72px; width: 120px; height: 48px }",
    );
    let js = format!(
        r#"
        var root = __bn.root();
        var dlg = __bn.create({dialog});
        __bn.className(dlg, "sheet");
        __bn.attr(dlg, "open", "");
        __bn.insert(root, dlg, null);

        var stage = __bn.create({div});
        __bn.className(stage, "stage");
        __bn.insert(dlg, stage, null);

        var back = __bn.create({button});

        __bn.attr(back, "role", "button");
        __bn.className(back, "back");
        __bn.handlers(back, {press});
        __bn.insert(stage, back, null);

        var parent = __bn.create({div});
        __bn.className(parent, "parent");
        __bn.insert(stage, parent, null);

        var over = __bn.create({button});

        __bn.attr(over, "role", "button");
        __bn.className(over, "over");
        __bn.handlers(over, {press});
        __bn.insert(parent, over, null);

        globalThis.__bnDispatch = function(key, type) {{
            if (type !== "press") return 0;
            console.log("hit=" + (key === __bn.key(over) ? "sheet-over" : "sheet-back"));
            return 1;
        }};
        __bn.commit();
        "#,
        dialog = Tag::Modal as u32,
        div = Tag::View as u32,
        button = Tag::View as u32,
        press = HANDLER_PRESS,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "sheet_overflow_hit.js")
        .expect("eval");
    host.build_scene(320.0, 480.0, 1.0);

    let sheet = unsafe { find_open_sheet_node(&host.doc) }.expect("open sheet");
    let sb = unsafe {
        compute_sheet_bounds(
            sheet,
            Frame {
                x: 0.0,
                y: 0.0,
                w: 320.0,
                h: 480.0,
            },
        )
    };
    // Click inside the sheet over the overflowing child region (local (50, 24))
    assert!(host.handle_click(sb.x + 50.0, sb.y + 24.0));
    // Click inside the sheet over the uncovered portion of the back sibling (local (160, 24))
    assert!(host.handle_click(sb.x + 160.0, sb.y + 24.0));

    let hits: Vec<&str> = host
        .logs()
        .iter()
        .filter_map(|(_, m)| m.strip_prefix("hit="))
        .collect();
    assert_eq!(hits, ["sheet-over", "sheet-back"]);
}

#[test]
fn h2_only_a_tap_on_the_same_blockers_backdrop_fires_once() {
    let mut host = BakeDesktopHost::new(320., 480., 1.);
    host.load_stylesheet(
        "bake-modal { position: fixed; inset: 0; margin: 0; padding: 0; width: 100vw; height: 100vh }
         .outside { position: absolute; inset: 0; z-index: -1 }
         .inside { width: 50px; height: 50px }",
    );
    let js = format!(
        r#"
        function layer(level) {{
            var m = __bn.create({modal});
            __bn.attr(m, "data-bake-level", level);
            __bn.insert(__bn.root(), m, null);
            var outside = __bn.create({view});
            __bn.className(outside, "outside");
            __bn.handlers(outside, {press});
            __bn.insert(m, outside, null);
            var inside = __bn.create({view});
            __bn.className(inside, "inside");
            __bn.insert(m, inside, null);
            __bn.showModal(m);
            return outside;
        }}
        var a = layer("2"), b = layer("1");
        globalThis.__bnDispatch = function(key, type) {{
            if (type === "press") console.log(key === __bn.key(a) ? "outside A" : "outside B");
            return 1;
        }};
        __bn.commit();
        "#,
        modal = Tag::Modal as u32, view = Tag::View as u32, press = HANDLER_PRESS,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "outside.js").expect("eval");
    host.build_scene(320., 480., 1.);
    let first = host.doc.overlays.top_modal().unwrap();
    let calls = |host: &BakeDesktopHost| host.logs().iter()
        .filter(|(_, s)| s.starts_with("outside ")).map(|(_, s)| s.clone()).collect::<Vec<_>>();
    host.handle_pointer_down(80., 20.);
    host.handle_pointer_up(80., 20.);
    host.handle_click(80., 20.);
    assert_eq!(calls(&host), ["outside A"]);
    assert_eq!(host.doc.overlays.top_modal(), Some(first));

    host.handle_pointer_down(80., 20.);
    unsafe { host.doc.set_attr(first, "data-bake-level", Some("0")) };
    host.commit_current();
    assert_ne!(host.doc.overlays.top_modal(), Some(first));
    host.handle_pointer_up(80., 20.);
    host.handle_click(80., 20.);
    assert_eq!(calls(&host), ["outside A"], "swapped blocker fired");

    host.handle_pointer_down(80., 20.);
    host.handle_pointer_move(120., 20., true);
    host.handle_pointer_up(80., 20.);
    host.handle_click(80., 20.);
    assert_eq!(calls(&host), ["outside A"], "returning drag fired");

    host.handle_pointer_down(49., 20.);
    host.handle_pointer_up(51., 20.);
    host.handle_click(51., 20.);
    assert_eq!(calls(&host), ["outside A"], "inside to outside fired");
    host.handle_pointer_down(80., 20.);
    host.handle_pointer_up(80., 20.);
    host.handle_click(80., 20.);
    assert_eq!(calls(&host), ["outside A", "outside B"]);
    assert_eq!(host.doc.overlays.entries.len(), 2);
}
