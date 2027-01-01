//! Two boxes with a press listener and no button mark: the first has the role `none`, the second has no role.
use bake_core::style_keys::HANDLER_PRESS;
use bake_core::tags::Tag;

use crate::host::BakeDesktopHost;

/// The names of the boxes pressed so far.
fn presses(host: &BakeDesktopHost) -> Vec<String> {
    host.logs().iter().filter_map(|(_, m)| m.strip_prefix("press=").map(str::to_owned)).collect()
}

fn host_with_boxes() -> BakeDesktopHost {
    let mut host = BakeDesktopHost::new(400., 600., 1.);
    host.load_stylesheet("body { margin: 0 } .box { width: 200px; height: 40px }");
    let js = format!(
        r#"
        var names = {{}};
        function box(name, role) {{
            var n = __bn.create({view});
            __bn.className(n, "box");
            if (role) __bn.attr(n, "role", role);
            __bn.handlers(n, {press});
            __bn.insert(__bn.root(), n, null);
            names[__bn.key(n)] = name;
        }}
        box("none", "none");
        box("plain", null);
        globalThis.__bnDispatch = function (key, type) {{
            if (type === "press") console.log("press=" + names[key]);
            return 1;
        }};
        __bn.commit();
        "#,
        view = Tag::View as u32,
        press = HANDLER_PRESS,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "role_none.js").expect("eval");
    host.build_scene(400., 600., 1.);
    host
}

#[test]
fn a_mouse_presses_a_box_with_the_role_none_and_moves_no_focus() {
    let mut host = host_with_boxes();
    for y in [10., 50.] {
        host.handle_pointer_down(10., y);
        host.handle_pointer_up(10., y);
        host.handle_click(10., y);
        assert!(host.doc.input.focused.is_null(), "{y}");
    }
    assert_eq!(presses(&host), ["none", "plain"]);
}

#[test]
fn tab_goes_past_the_role_none_and_enter_and_space_press_a_box_without_a_role() {
    let mut host = host_with_boxes();
    let plain = unsafe { (&(*host.doc.root).children)[1] };
    host.handle_key_down("tab", false);
    assert_eq!(host.doc.input.focused, plain);
    host.handle_key_down("enter", false);
    host.handle_key_down("space", false);
    host.handle_key_up("space", None);
    assert_eq!(presses(&host), ["plain", "plain"]);
}
