//! Integration tests verifying CSS 2.2 Appendix E / Chromium hit-test parity for `z-index: -1`
//! `<input type="range">` on the desktop GPUI host:
//! - A front sibling (`z-index: auto / 0`, even non-interactive) blocks touches to a `z-index: -1`
//!   range sibling behind it.
//! - A non-stacking-context wrapper lifts its `z-index: -1` range child behind itself, blocking
//!   touches to the hidden range.
//! - A stacking-context parent (`position: relative; z-index: 0; isolation: isolate`) with NO
//!   front sibling covering its visible `z-index: -1` range child allows hitting that range.
//! - A `pointer-events: none` front overlay lets touches reach the `z-index: -1` range behind it.

use bake_core::style_keys::{HANDLER_POINTER, HANDLER_PRESS};
use bake_core::tags::Tag;
use bake_host_gpui::host::BakeDesktopHost;

#[test]
fn sibling_front_card_blocks_pointer_and_click_from_negative_z_range_behind_it() {
    let mut host = BakeDesktopHost::new(320.0, 240.0, 1.0);
    host.load_stylesheet(
        "body { margin: 0 } \
         .stage { position: relative; isolation: isolate; width: 200px; height: 48px; } \
         .front { position: relative; width: 200px; height: 48px; background: #eee; } \
         .behind-range { position: absolute; left: 0; top: 0; width: 200px; height: 48px; z-index: -1; }",
    );
    let js = format!(
        r#"
        var root = __bn.root();
        var stage = __bn.create({div});
        __bn.className(stage, "stage");
        __bn.insert(root, stage, null);

        var front = __bn.create({div});
        __bn.className(front, "front");
        __bn.insert(stage, front, null);

        // DOM-later <input type="range" style="z-index: -1"> behind non-interactive front card.
        var range = __bn.create({input});
        __bn.attr(range, "type", "range");
        __bn.attr(range, "min", "0");
        __bn.attr(range, "max", "100");
        __bn.attr(range, "value", "20");
        __bn.className(range, "behind-range");
        __bn.handlers(range, {handlers});
        __bn.insert(stage, range, null);

        globalThis.__bnDispatch = function(key, type) {{
            if (key === __bn.key(range)) {{
                console.log("range_ev=" + type);
            }}
            return 1;
        }};
        __bn.commit();
        "#,
        div = Tag::Div as u32,
        input = Tag::Input as u32,
        handlers = HANDLER_POINTER | HANDLER_PRESS,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "neg_z_sibling.js")
        .expect("eval");
    host.build_scene(320.0, 240.0, 1.0);

    // Click and drag across the front card covering the range input.
    host.handle_pointer_down(150.0, 24.0);
    host.handle_pointer_move(180.0, 24.0, true);
    host.handle_pointer_up(180.0, 24.0);
    host.handle_click(150.0, 24.0);

    let range_events: Vec<&str> = host
        .logs()
        .iter()
        .filter_map(|(_, msg)| msg.strip_prefix("range_ev="))
        .collect();
    assert!(
        range_events.is_empty(),
        "front non-interactive sibling must block hits to z-index: -1 range, got {:?}",
        range_events
    );
    assert!(
        host.document().input.focused.is_null(),
        "z-index: -1 range behind front card must not receive focus"
    );
}

#[test]
fn non_stacking_wrapper_lifts_negative_z_range_behind_itself_and_blocks_touches() {
    let mut host = BakeDesktopHost::new(320.0, 240.0, 1.0);
    host.load_stylesheet(
        "body { margin: 0 } \
         .wrapper { position: relative; width: 200px; height: 48px; background: #eee; } \
         .behind-range { position: absolute; left: 0; top: 0; width: 200px; height: 48px; z-index: -1; }",
    );
    let js = format!(
        r#"
        var root = __bn.root();
        var wrapper = __bn.create({div});
        __bn.className(wrapper, "wrapper");
        __bn.insert(root, wrapper, null);

        var range = __bn.create({input});
        __bn.attr(range, "type", "range");
        __bn.attr(range, "min", "0");
        __bn.attr(range, "max", "100");
        __bn.attr(range, "value", "20");
        __bn.className(range, "behind-range");
        __bn.handlers(range, {handlers});
        __bn.insert(wrapper, range, null);

        globalThis.__bnDispatch = function(key, type) {{
            if (key === __bn.key(range)) {{
                console.log("range_ev=" + type);
            }}
            return 1;
        }};
        __bn.commit();
        "#,
        div = Tag::Div as u32,
        input = Tag::Input as u32,
        handlers = HANDLER_POINTER | HANDLER_PRESS,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "neg_z_non_stacking_wrapper.js")
        .expect("eval");
    host.build_scene(320.0, 240.0, 1.0);

    host.handle_pointer_down(150.0, 24.0);
    host.handle_pointer_move(180.0, 24.0, true);
    host.handle_pointer_up(180.0, 24.0);
    host.handle_click(150.0, 24.0);

    let range_events: Vec<&str> = host
        .logs()
        .iter()
        .filter_map(|(_, msg)| msg.strip_prefix("range_ev="))
        .collect();
    assert!(
        range_events.is_empty(),
        "non-stacking wrapper must lift z-index: -1 range behind itself and block hits, got {:?}",
        range_events
    );
    assert!(
        host.document().input.focused.is_null(),
        "lifted z-index: -1 range behind wrapper must not receive focus"
    );
}

#[test]
fn stacking_context_parent_allows_hitting_uncovered_visible_negative_z_range_child() {
    let mut host = BakeDesktopHost::new(320.0, 240.0, 1.0);
    host.load_stylesheet(
        "body { margin: 0 } \
         .parent { position: relative; z-index: 0; isolation: isolate; width: 200px; height: 48px; background: #eee; } \
         .behind-range { position: absolute; left: 0; top: 0; width: 200px; height: 48px; z-index: -1; }",
    );
    let js = format!(
        r#"
        var root = __bn.root();
        var parent = __bn.create({div});
        __bn.className(parent, "parent");
        __bn.insert(root, parent, null);

        var range = __bn.create({input});
        __bn.attr(range, "type", "range");
        __bn.attr(range, "min", "0");
        __bn.attr(range, "max", "100");
        __bn.attr(range, "value", "20");
        __bn.className(range, "behind-range");
        __bn.handlers(range, {handlers});
        __bn.insert(parent, range, null);

        globalThis.__bnDispatch = function(key, type) {{
            if (key === __bn.key(range)) {{
                console.log("range_ev=" + type);
            }}
            return 1;
        }};
        __bn.commit();
        "#,
        div = Tag::Div as u32,
        input = Tag::Input as u32,
        handlers = HANDLER_POINTER | HANDLER_PRESS,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "neg_z_stacking_parent.js")
        .expect("eval");
    host.build_scene(320.0, 240.0, 1.0);

    host.handle_pointer_down(150.0, 24.0);
    host.handle_pointer_up(150.0, 24.0);

    let range_events: Vec<&str> = host
        .logs()
        .iter()
        .filter_map(|(_, msg)| msg.strip_prefix("range_ev="))
        .collect();
    assert!(
        range_events.contains(&"pointerdown"),
        "per CSS 2.2 Appendix E, uncovered z-index: -1 child inside a stacking context must receive pointerdown, got {:?}",
        range_events
    );
    assert!(
        !host.document().input.focused.is_null(),
        "uncovered z-index: -1 range inside a stacking context should be focusable on click"
    );
}

#[test]
fn pointer_events_none_front_overlay_allows_hits_to_reach_negative_z_range() {
    let mut host = BakeDesktopHost::new(320.0, 240.0, 1.0);
    host.load_stylesheet(
        "body { margin: 0 } \
         .stage { position: relative; isolation: isolate; width: 200px; height: 48px; } \
         .overlay { position: relative; width: 200px; height: 48px; pointer-events: none; } \
         .behind-range { position: absolute; left: 0; top: 0; width: 200px; height: 48px; z-index: -1; }",
    );
    let js = format!(
        r#"
        var root = __bn.root();
        var stage = __bn.create({div});
        __bn.className(stage, "stage");
        __bn.insert(root, stage, null);

        var overlay = __bn.create({div});
        __bn.className(overlay, "overlay");
        __bn.insert(stage, overlay, null);

        var range = __bn.create({input});
        __bn.attr(range, "type", "range");
        __bn.attr(range, "min", "0");
        __bn.attr(range, "max", "100");
        __bn.attr(range, "value", "20");
        __bn.className(range, "behind-range");
        __bn.handlers(range, {handlers});
        __bn.insert(stage, range, null);

        globalThis.__bnDispatch = function(key, type) {{
            if (key === __bn.key(range)) {{
                console.log("range_ev=" + type);
            }}
            return 1;
        }};
        __bn.commit();
        "#,
        div = Tag::Div as u32,
        input = Tag::Input as u32,
        handlers = HANDLER_POINTER | HANDLER_PRESS,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "neg_z_passthrough.js")
        .expect("eval");
    host.build_scene(320.0, 240.0, 1.0);

    host.handle_pointer_down(150.0, 24.0);
    host.handle_pointer_up(150.0, 24.0);

    let range_events: Vec<&str> = host
        .logs()
        .iter()
        .filter_map(|(_, msg)| msg.strip_prefix("range_ev="))
        .collect();
    assert!(
        range_events.contains(&"pointerdown"),
        "pointer-events: none front overlay must pass hits through to range, got {:?}",
        range_events
    );
}
