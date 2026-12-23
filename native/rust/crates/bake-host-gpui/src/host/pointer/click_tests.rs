//! A click whose page changes between the press and the release (#790). Chromium is the reference for each case.
use bake_core::node::Node;
use bake_core::style_keys::{HANDLER_POINTER, HANDLER_PRESS};
use bake_core::tags::Tag;

use crate::host::BakeDesktopHost;

/// `body` runs with `add(parent, tag, name, class)`, which logs `<type>@<name>` of its events.
fn page(body: &str) -> BakeDesktopHost {
    let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
    host.load_stylesheet(
        "body { margin: 0 } .box { display: flex; width: 200px; height: 40px } .half { width: 200px; height: 20px }
         .up { margin-top: -40px } .down { margin-top: 200px } .gone { display: none } .unseen { visibility: hidden } .seen { visibility: visible }",
    );
    let js = format!(
        r#"
        var root = __bn.root(), names = {{}}, on = {{}};
        var VIEW = {view}, FIELD = {field}, CHECKBOX = {checkbox}, PRESS = {press}, POINTER = {pointer};
        function add(parent, tag, name, cls, handlers) {{
            return place(parent, __bn.create(tag), name, cls, handlers);
        }}
        function place(parent, n, name, cls, handlers) {{
            __bn.className(n, cls);
            if (handlers) {{ __bn.handlers(n, handlers); if (handlers & PRESS) __bn.attr(n, "role", "button"); }}
            __bn.insert(parent, n, null);
            names[__bn.key(n)] = name;
            return n;
        }}
        globalThis.__bnDispatch = function(key, type) {{
            if (type === "pointerover" || type === "pointerout") return 0;
            var event = type + "@" + names[key];
            if (type !== "pointerdown" && type !== "pointerup") console.log("ev=" + event);
            if (on[event]) {{ on[event](); __bn.commit(); }}
            return 1;
        }};
        {body}
        __bn.commit();
        "#,
        view = Tag::View as u32,
        field = Tag::TextInput as u32,
        checkbox = bake_core::custom_view::CUSTOM_TYPE_CHECKBOX,
        press = HANDLER_PRESS,
        pointer = HANDLER_POINTER,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "click.js").expect("eval");
    host.build_scene(320.0, 480.0, 1.0);
    host
}

/// Presses at `(20, from)` and releases at `(20, to)`.
fn click(host: &mut BakeDesktopHost, from: f32, to: f32) -> String {
    host.handle_pointer_down(20.0, from);
    host.commit_current();
    host.handle_pointer_up(20.0, to);
    host.handle_click(20.0, to);
    host.commit_current();
    events(host)
}

fn events(host: &BakeDesktopHost) -> String {
    host.logs().iter().filter_map(|(_, m)| m.strip_prefix("ev=")).collect::<Vec<_>>().join(",")
}

fn child(host: &BakeDesktopHost, index: usize) -> *mut Node {
    unsafe { (&(*host.doc.root).children)[index] }
}

const TWO_FIELDS: &str = r#"
    var ra = add(root, VIEW, "ra", "box"), a = add(ra, FIELD, "a", "box");
    var rb = add(root, VIEW, "rb", "box"), b = add(rb, FIELD, "b", "box");"#;

#[test]
fn a_field_whose_row_moves_keeps_the_focus() {
    let mut host = page(&format!(r#"{TWO_FIELDS}
        on["focus@a"] = () => {{ __bn.className(ra, "box down"); __bn.className(rb, "box up"); __bn.insert(root, ra, null); }};"#));
    assert_eq!(click(&mut host, 20.0, 20.0), "focus@a");
    assert!(!host.doc.input.focused.is_null());
}

#[test]
fn a_field_whose_row_is_hidden_blurs_once_and_no_other_takes_the_focus() {
    for hide in ["gone", "unseen"] {
        let mut host = page(&format!(r#"{TWO_FIELDS} on["focus@a"] = () => __bn.className(ra, "box {hide}");"#));
        assert_eq!(click(&mut host, 20.0, 20.0), "focus@a,blur@a", "{hide}");
        assert!(host.doc.input.focused.is_null(), "{hide}");
    }
}

#[test]
fn a_visible_field_in_a_row_with_hidden_visibility_keeps_the_focus() {
    let mut host = page(r#"var ra = add(root, VIEW, "ra", "box"), a = add(ra, FIELD, "a", "box seen");
        on["focus@a"] = () => __bn.className(ra, "box unseen");"#);
    assert_eq!(click(&mut host, 20.0, 20.0), "focus@a");
    assert!(!host.doc.input.focused.is_null());
}

#[test]
fn a_layout_change_during_a_press_leaves_the_focus_in_the_field() {
    // The list of #720: a line above it fills, and an empty edge lies under the pointer at the release.
    let mut host = page(r#"var line = add(root, VIEW, "line", ""), a = add(root, FIELD, "a", "box");"#);
    host.handle_pointer_down(20.0, 10.0);
    let line = child(&host, 0);
    unsafe { host.doc.set_attr(line, "class", Some("half")) };
    host.commit_current();
    host.handle_pointer_up(20.0, 10.0);
    host.handle_click(20.0, 10.0);
    host.commit_current();
    assert_eq!(events(&host), "focus@a");
    assert_eq!(host.doc.input.focused, child(&host, 1));
}

#[test]
fn a_button_that_comes_under_the_pointer_is_not_pressed() {
    let body = r#"var a = add(root, FIELD, "a", "box"), b = add(root, VIEW, "b", "box", PRESS);
        on["focus@a"] = () => __bn.className(b, "box up");"#;
    let mut host = page(body);
    assert_eq!(click(&mut host, 20.0, 20.0), "focus@a");
    // Pressed itself, it still answers.
    assert_eq!(click(&mut host, 20.0, 20.0), "focus@a,blur@a,focus@b,press@b");
}

#[test]
fn a_button_that_moves_away_after_the_press_is_not_pressed() {
    let mut host = page(r#"var a = add(root, VIEW, "a", "box", PRESS | POINTER);
        on["pointerdown@a"] = () => __bn.className(a, "box down");"#);
    assert_eq!(click(&mut host, 20.0, 20.0), "focus@a");
}

#[test]
fn a_press_and_release_on_two_children_of_a_button_press_it_once() {
    let mut host = page(r#"var a = add(root, VIEW, "a", "", PRESS); add(a, VIEW, "x", "half"); add(a, VIEW, "y", "half");"#);
    assert_eq!(click(&mut host, 18.0, 22.0), "focus@a,press@a");
}

#[test]
fn a_checkbox_answers_only_to_its_own_press() {
    let body = r#"var a = add(root, VIEW, "a", "box", POINTER), s = place(root, __bn.createCustom(CHECKBOX), "s", "box", PRESS);"#;
    let mut host = page(&format!(r#"{body} on["pointerdown@a"] = () => __bn.className(s, "box up");"#));
    assert!(!click(&mut host, 20.0, 20.0).contains("@s"));
    let mut host = page(body);
    assert!(click(&mut host, 60.0, 60.0).contains("change@s"));
}

#[test]
fn a_pressed_node_that_leaves_the_tree_makes_no_click() {
    // Its parent would be the common ancestor, and Chromium does not click it either.
    let mut host = page(r#"var a = add(root, VIEW, "a", "box", PRESS), x = add(a, VIEW, "x", "half", POINTER);
        on["pointerdown@x"] = () => { __bn.remove(a, x); };"#);
    assert_eq!(click(&mut host, 10.0, 10.0), "focus@a");
}

#[test]
fn a_press_on_plain_content_and_a_release_on_a_button_press_nothing() {
    let mut host = page(r#"add(root, VIEW, "plain", "box"); add(root, VIEW, "b", "box", PRESS);"#);
    assert_eq!(click(&mut host, 38.0, 42.0), "");
}
