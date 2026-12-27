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
fn a_drag_starts_past_6px() {
    assert!(!is_drag((10.0, 10.0), (16.0, 10.0)));
    assert!(!is_drag((10.0, 10.0), (14.0, 14.0)));
    assert!(is_drag((10.0, 10.0), (16.1, 10.0)));
    assert!(is_drag((0.0, 0.0), (5.0, 5.0)));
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
fn overlay_painted_above_a_sheet_receives_pointer_and_click() {
    let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
    host.load_stylesheet("bake-modal { width: 200px; height: 120px } .menu { position: fixed; inset: 0; margin: auto; width: 100px; height: 100px }");
    let js = format!(
        r#"
        var sheet = __bn.create({dialog}), menu = __bn.create({div});
        __bn.attr(sheet, "open", "");
        __bn.insert(__bn.root(), sheet, null);
        __bn.className(menu, "menu");
        __bn.attr(menu, "data-bake-level", "1");
        __bn.attr(menu, "data-bake-pass", "true");
        __bn.handlers(menu, {handlers});
        __bn.insert(__bn.root(), menu, null);
        __bn.commit();
        __bn.showModal(menu);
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

/// Two open Modals, A over B. What is outside their content is the Modal itself, which hears
/// `onPressOutside`, or with `pressable` a pressable of the app that fills the Modal.
fn two_layers(pressable: bool) -> BakeDesktopHost {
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
            var outside = m;
            if ({pressable}) {{
                outside = __bn.create({view});
                __bn.className(outside, "outside");
                __bn.handlers(outside, {press});
                __bn.insert(m, outside, null);
            }}
            var inside = __bn.create({view});
            __bn.className(inside, "inside");
            __bn.insert(m, inside, null);
            __bn.showModal(m);
            return outside;
        }}
        var a = layer("2"), b = layer("1");
        globalThis.__bnDispatch = function(key, type) {{
            if (type === "press" || type === "pressoutside") console.log(key === __bn.key(a) ? "outside A" : "outside B");
            return 1;
        }};
        __bn.commit();
        "#,
        modal = Tag::Modal as u32, view = Tag::View as u32, press = HANDLER_PRESS,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "outside.js").expect("eval");
    host.build_scene(320., 480., 1.);
    host
}

fn outside_calls(host: &BakeDesktopHost) -> Vec<String> {
    host.logs().iter().filter(|(_, s)| s.starts_with("outside ")).map(|(_, s)| s.clone()).collect()
}

#[test]
fn h2_only_a_tap_on_the_same_blockers_backdrop_fires_once() {
    let mut host = two_layers(false);
    let first = host.doc.overlays.top_modal().unwrap();
    let calls = outside_calls;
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

#[test]
fn a_pressable_that_fills_a_modal_is_clicked_as_any_other() {
    let mut host = two_layers(true);
    let first = host.doc.overlays.top_modal().unwrap();
    let mut press = |path: &[(f32, f32)], swap: bool| {
        host.handle_pointer_down(path[0].0, path[0].1);
        if swap {
            unsafe { host.doc.set_attr(first, "data-bake-level", Some("0")) };
            host.commit_current();
        }
        for p in &path[1..] {
            host.handle_pointer_move(p.0, p.1, true);
        }
        let end = path[path.len() - 1];
        host.handle_pointer_up(end.0, end.1);
        host.handle_click(end.0, end.1);
        outside_calls(&host)
    };
    assert_eq!(press(&[(80., 20.)], false), ["outside A"]);
    assert_eq!(press(&[(80., 20.)], true), ["outside A"], "a swapped layer is not clicked");
    let drag = [(80., 20.), (120., 20.), (80., 20.)];
    assert_eq!(press(&drag, false), ["outside A", "outside B"], "a returning drag clicks");
    let leave = [(49., 20.), (51., 20.)];
    assert_eq!(press(&leave, false), ["outside A", "outside B"], "inside to outside does not");
}

#[test]
fn hit_test_a11y_keys_in_window_resolves_painted_tabbar_over_page_content() {
    let mut host = BakeDesktopHost::new(400.0, 600.0, 1.0);
    host.load_stylesheet(
        "body { margin: 0 } \
         .page { width: 400px; height: 600px } \
         .tabs { position: fixed; left: 0; right: 0; bottom: 0; z-index: 900; display: flex; flex-direction: row; height: 57px; box-sizing: border-box; } \
         .tab { flex: 1 1 0; }",
    );
    let js = format!(
        r#"
        var root = __bn.root();
        var page = __bn.create({view});
        __bn.className(page, "page");
        __bn.insert(root, page, null);
        var tb = __bn.create({view});
        __bn.className(tb, "tabs");
        __bn.attr(tb, "role", "tablist");
        var controls = __bn.create({view});
        __bn.className(controls, "tab");
        __bn.attr(controls, "role", "tab");
        __bn.attr(controls, "aria-label", "Controls");
        __bn.attr(controls, "aria-selected", "true");
        __bn.insert(tb, controls, null);
        var about = __bn.create({view});
        __bn.className(about, "tab");
        __bn.attr(about, "role", "tab");
        __bn.attr(about, "aria-label", "About");
        __bn.attr(about, "aria-selected", "false");
        __bn.insert(tb, about, null);
        __bn.insert(page, tb, null);
        __bn.commit();
        "#,
        view = Tag::View as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "css_tabbar_hit_a11y.js")
        .expect("eval");
    host.build_scene(400.0, 600.0, 1.0);

    let tree = host.a11y_tree().expect("a11y tree");
    fn find_by_role<'a>(
        node: &'a crate::a11y::DesktopA11yNode,
        role: &str,
        label: &str,
    ) -> Option<&'a crate::a11y::DesktopA11yNode> {
        if node.role == role && node.label == label {
            return Some(node);
        }
        node.children
            .iter()
            .find_map(|c| find_by_role(c, role, label))
    }
    let tablist = find_by_role(&tree, "tablist", "").expect("tablist in a11y tree");
    let about = find_by_role(tablist, "tab", "About").expect("About tab in a11y tree");
    let page_top = 28.0;
    let cx = about.frame.x + about.frame.w * 0.5;
    let cy = page_top + about.frame.y + about.frame.h * 0.5;
    let keys = host.hit_test_a11y_keys_in_window(cx, cy, page_top);
    assert_eq!(
        keys.first().copied(),
        Some(about.node_key),
        "fixed CSS tab bar item must hit its tab node key over page content behind it"
    );
}

#[test]
fn hit_test_a11y_keys_respects_stacking_order_and_overflow_hidden_clipping() {
    let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
    host.load_stylesheet(
        "body { margin: 0 } \
         .stage { position: relative; width: 240px; height: 200px } \
         .front { position: absolute; left: 0; top: 0; width: 120px; height: 48px } \
         .behind { width: 200px; height: 48px } \
         .clip-stage { position: relative; width: 240px; height: 100px } \
         .back { position: absolute; left: 0; top: 0; width: 200px; height: 40px } \
         .clip { position: absolute; left: 0; top: 50px; width: 100px; height: 30px; overflow: hidden } \
         .clipped-child { position: absolute; left: 0; top: -50px; width: 120px; height: 40px }",
    );
    let js = format!(
        r#"
        var root = __bn.root();
        var stage = __bn.create({div});
        __bn.className(stage, "stage");
        __bn.insert(root, stage, null);
        // Positioned overlay earlier in DOM order still paints and hit-tests above following normal flow.
        var front = __bn.create({div});
        __bn.attr(front, "role", "button");
        __bn.className(front, "front");
        __bn.insert(stage, front, null);
        var behind = __bn.create({div});
        __bn.attr(behind, "role", "button");
        __bn.className(behind, "behind");
        __bn.insert(stage, behind, null);

        var clipStage = __bn.create({div});
        __bn.className(clipStage, "clip-stage");
        __bn.insert(root, clipStage, null);
        var back = __bn.create({div});
        __bn.attr(back, "role", "button");
        __bn.className(back, "back");
        __bn.insert(clipStage, back, null);
        var clip = __bn.create({div});
        __bn.className(clip, "clip");
        __bn.insert(clipStage, clip, null);
        var clippedChild = __bn.create({div});
        __bn.attr(clippedChild, "role", "button");
        __bn.className(clippedChild, "clipped-child");
        __bn.insert(clip, clippedChild, null);
        __bn.commit();
        globalThis.__keys = [__bn.key(front), __bn.key(behind), __bn.key(back), __bn.key(clippedChild)];
        "#,
        div = Tag::View as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "a11y_hit_keys.js").unwrap();
    host.build_scene(320.0, 480.0, 1.0);

    // At (60, 24) in page space (`vy = 58` with `page_top = 34`), `front` covers `behind`.
    let page_top = 34.0;
    let front_ptr = unsafe { host.doc.hit_test(60.0, 24.0) };
    let front_key = crate::a11y::node_key_of(front_ptr as usize);
    let keys = host.hit_test_a11y_keys_in_window(60.0, 24.0 + page_top, page_top);
    assert_eq!(keys.first().copied(), Some(front_key));
    assert!(host.hit_test_a11y_keys_in_window(60.0, 10.0, page_top).is_empty(), "titlebar strip is above page");
    let behind_ptr = unsafe { host.doc.hit_test(160.0, 24.0) };
    let behind_key = crate::a11y::node_key_of(behind_ptr as usize);
    assert_ne!(front_key, behind_key);
    assert!(!keys.contains(&behind_key), "covered behind node must not appear in front hit chain");

    // At (60, 220) in page space, `clippedChild` is clipped out by its overflow:hidden parent, so `back` is hit.
    let back_keys = host.hit_test_a11y_keys_in_window(60.0, 220.0 + page_top, page_top);
    let back_ptr = unsafe { host.doc.hit_test(160.0, 220.0) };
    assert_eq!(back_keys.first().copied(), Some(crate::a11y::node_key_of(back_ptr as usize)));
}

/// The rows of `bake-core/tests/focus_visible.rs` a desktop host reports itself.
#[test]
fn a_dialog_shows_its_first_focus_on_load_and_from_a_key_but_not_from_a_click() {
    let mut host = BakeDesktopHost::new(320., 480., 1.);
    host.load_stylesheet(
        "body { margin: 0 } .button { width: 80px; height: 40px }
         bake-modal:not([open]) { display: none }
         bake-modal { position: fixed; inset: 0; margin: 0; padding: 0; width: 100vw; height: 100vh }",
    );
    let js = format!(
        r#"
        function button(parent) {{
            var n = __bn.create({view});
            __bn.className(n, "button");
            __bn.attr(n, "tabindex", "0");
            __bn.handlers(n, {press});
            __bn.insert(parent, n, null);
            return n;
        }}
        var root = __bn.root(), first = button(root), trigger = button(root), dialog = __bn.create({modal}), open = false;
        __bn.attr(dialog, "data-bake-level", "1");
        __bn.attr(dialog, "aria-modal", "true");
        __bn.insert(root, dialog, null);
        button(dialog);
        function toggle() {{
            if (open) __bn.hideOverlay(dialog); else __bn.showModal(dialog);
            open = !open;
            __bn.attr(dialog, "open", open ? "true" : null);
            __bn.commit();
        }}
        globalThis.__bnDispatch = function (key, type) {{ if (type === "press") toggle(); return 1; }};
        __bn.commit();
        toggle();
        "#,
        view = Tag::View as u32, modal = Tag::Modal as u32, press = HANDLER_PRESS,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "dialog_focus.js").expect("eval");
    host.build_scene(320., 480., 1.);
    let dialog = host.doc.overlays.top_modal().expect("open on load");
    let page = unsafe { &(*host.doc.root).children };
    let (first, trigger, close) = (page[0], page[1], unsafe { (&(*dialog).children)[0] });
    let click = |host: &mut BakeDesktopHost, y: f32| {
        host.handle_pointer_down(10., y);
        host.handle_pointer_up(10., y);
        host.handle_click(10., y);
    };
    assert_eq!((host.doc.input.focused, host.doc.input.focus_visible), (close, true), "on load");

    // Close already had focus, so the click moved none: what gets focus next still shows it.
    click(&mut host, 10.);
    assert_eq!((host.doc.input.focused, host.doc.input.focus_visible), (first, true), "closed after load");
    click(&mut host, 50.);
    assert_eq!((host.doc.input.focused, host.doc.input.focus_visible), (close, false), "from a click");
    click(&mut host, 10.);
    assert_eq!((host.doc.input.focused, host.doc.input.focus_visible), (trigger, false), "closed by a click");
    host.handle_key_down("enter", false);
    assert_eq!((host.doc.input.focused, host.doc.input.focus_visible), (close, true), "from a key");
}

#[test]
fn titlebar_window_origin_aligns_pointer_client_rect_and_measure_in_window_across_page_and_modal() {
    let titlebar = crate::window::TITLEBAR_HEIGHT;
    let mut host = BakeDesktopHost::new(400.0, 500.0, 1.0);
    host.set_root_window_origin(0.0, titlebar);
    host.load_stylesheet(
        "body { margin: 0 } \
         .target { position: absolute; left: 16px; top: 20px; width: 120px; height: 44px } \
         .tall { width: 10px; height: 1200px } \
         .modal-layer { position: fixed; inset: 0 } \
         .modal-box { position: absolute; left: 16px; top: 54px; width: 120px; height: 44px }",
    );
    let js = format!(
        r#"
        var root = __bn.root();
        var tall = __bn.create({div});
        __bn.className(tall, "tall");
        __bn.insert(root, tall, null);

        var target = __bn.create({div});
        __bn.className(target, "target");
        __bn.handlers(target, {pointer});
        __bn.insert(root, target, null);

        var modalLayer = __bn.create({div});
        __bn.className(modalLayer, "modal-layer");
        var modalBox = __bn.create({div});
        __bn.className(modalBox, "modal-box");
        __bn.handlers(modalBox, {pointer});
        __bn.insert(modalLayer, modalBox, null);

        globalThis.__bnDispatch = function(key, type, _payload, extra) {{
            if (type === "pointerdown") {{
                var isModal = key === __bn.key(modalBox);
                var targetNode = isModal ? modalBox : target;
                var r = __bn.rect(targetNode);
                var m = __bn.measureInWindow(targetNode);
                console.log(
                    "ptr=" + (isModal ? "modal" : "page")
                    + ":" + extra.clientX + "," + extra.clientY
                    + ":" + extra.pageX + "," + extra.pageY
                    + ":" + r.x + "," + r.y
                    + ":" + m.x + "," + m.y
                );
            }} else if (type === "pointerup" && key === __bn.key(target)) {{
                __bn.insert(root, modalLayer, null);
                __bn.showModal(modalLayer);
                __bn.commit();
            }}
            return 1;
        }};
        __bn.commit();
        "#,
        div = Tag::View as u32,
        pointer = HANDLER_POINTER,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "titlebar_coords.js").unwrap();
    host.build_scene(400.0, 500.0, 1.0);

    // 1. Page pointer hit at surface-local (16 + 15, 20 + 18) = (31, 38) below the 34px title bar:
    //    clientX/Y = (31, 72), rect = measureInWindow = (16, 54) -> drag offset = (15, 18) with 0.0px error.
    host.handle_pointer_down(31.0, 38.0);
    host.handle_pointer_up(31.0, 38.0);

    // 2. Scroll the page by 10px, sync the separate full-window modal layer (`origin = (0, 0)`),
    //    and press the modal box at window (31, 72): clientX/Y = (31, 72), pageY = 82 (CSSOM View adds
    //    viewport scroll to modal pageY), rect = measureInWindow = (16, 54).
    unsafe { host.set_live_scroll(host.doc.root, 0.0, 10.0) };
    assert!(host.sync_window_size(400.0, 500.0 + titlebar, 1.0, true));
    host.build_modal_scene(400.0, 500.0 + titlebar);
    host.handle_pointer_down(31.0, 72.0);
    host.handle_pointer_up(31.0, 72.0);

    let ptrs: Vec<&str> = host
        .logs()
        .iter()
        .filter_map(|(_, m)| m.strip_prefix("ptr="))
        .collect();
    assert_eq!(
        ptrs,
        [
            "page:31,72:31,72:16,54:16,54",
            "modal:31,72:31,82:16,54:16,54",
        ],
        "clientX/Y, getBoundingClientRect, and measureInWindow must match with 0.0px error across page and modal with titlebar",
    );
}
