//! A press in a desktop root that is smaller than its window and does not start at the window's corner goes
//! through a layer with an inline `pointer-events: none` and through what is inside the layer (#1170), as in
//! Chromium 159.0.8154.6.

use bake_core::style_keys::{HANDLER_POINTER, HANDLER_PRESS, StyleKey, UNIT_POINT};
use bake_core::tags::Tag;
use bake_host_gpui::{BakeDesktopHost, TITLEBAR_HEIGHT};

const ROOT: (f32, f32) = (240.0, 160.0);

/// The button is at 40, 30 of the root with 48 by 48, and the icon covers its first 24 by 24.
fn page(origin: (f32, f32)) -> BakeDesktopHost {
    let mut host = BakeDesktopHost::new(ROOT.0, ROOT.1, 1.0);
    host.set_root_window_origin(origin.0, origin.1);
    host.load_stylesheet(
        "body { margin: 0 } .stage { position: absolute; left: 40px; top: 30px; width: 48px; height: 48px } \
         .button { width: 48px; height: 48px } .icon { width: 24px; height: 24px }",
    );
    let js = format!(
        r#"
        function add(parent, classes) {{
            var node = __bn.create({view});
            if (classes) __bn.className(node, classes);
            __bn.insert(parent, node, null);
            return node;
        }}
        var stage = add(__bn.root(), "stage");
        var button = add(stage, "button");
        __bn.attr(button, "role", "button");
        __bn.handlers(button, {handlers});
        var layer = add(stage, "");
        __bn.style(layer, {position}, 1, {px});
        [{top}, {right}, {bottom}, {left}].forEach(function(side) {{ __bn.style(layer, side, 0, {px}); }});
        __bn.style(layer, {pointer_events}, 1, {px});
        var icon = add(layer, "icon");
        globalThis.__bnDispatch = function(key, type, payload, extra) {{
            var name = key === __bn.key(button) ? "button" : "other";
            if (type === "pointerdown") console.log("down=" + name + "@" + extra.clientX + "," + extra.clientY);
            if (type === "press") console.log("press=" + name);
            return 1;
        }};
        __bn.commit();
        "#,
        view = Tag::View as u32,
        handlers = HANDLER_PRESS | HANDLER_POINTER,
        position = StyleKey::Position as u32,
        top = StyleKey::Top as u32,
        right = StyleKey::Right as u32,
        bottom = StyleKey::Bottom as u32,
        left = StyleKey::Left as u32,
        pointer_events = StyleKey::PointerEvents as u32,
        px = UNIT_POINT,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "press_through_layer.js")
        .expect("eval");
    host.build_scene(ROOT.0, ROOT.1, 1.0);
    host
}

fn a_press_reaches_the_button_at(origin: (f32, f32)) {
    for (place, x, y) in [("on the icon", 50.0, 40.0), ("beside the icon", 80.0, 70.0)] {
        let mut host = page(origin);
        host.handle_pointer_down(x, y);
        host.handle_pointer_up(x, y);
        host.handle_click(x, y);
        let logs: Vec<&str> = host.logs().iter().map(|(_, m)| m.as_str()).collect();
        let down = format!("down=button@{},{}", x + origin.0, y + origin.1);
        assert_eq!(logs, [down.as_str(), "press=button"], "{place}");
    }
}

#[test]
fn a_press_goes_through_a_layer_in_a_root_away_from_the_window_corner() {
    a_press_reaches_the_button_at((24.0, 186.0));
}

#[test]
fn a_press_goes_through_a_layer_below_the_title_bar() {
    a_press_reaches_the_button_at((0.0, TITLEBAR_HEIGHT));
}
