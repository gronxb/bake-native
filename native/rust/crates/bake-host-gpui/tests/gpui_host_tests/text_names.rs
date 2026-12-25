//! The name a screen reader gets follows the text on the screen, whatever the size of its box (#879).
use super::*;

#[test]
fn names_follow_the_text_on_the_screen() {
    let mut host = BakeDesktopHost::new(400.0, 300.0, 2.0);
    let js = format!(
        r#"
        var root = __bn.root();
        function put(parent, tag, attrs) {{
            var node = __bn.create(tag);
            for (var key in attrs) __bn.attr(node, key, attrs[key]);
            __bn.insert(parent, node, null);
            return node;
        }}
        var free = put(root, {text}, {{ id: "free" }});
        var fixed = put(root, {text}, {{ id: "fixed" }});
        var named = put(root, {text}, {{ id: "named", "aria-label": "Price" }});
        var button = put(root, {view}, {{ id: "button", role: "button" }});
        __bn.handlers(button, {press});
        var inside = put(put(button, {view}, {{ role: "group" }}), {text}, {{ id: "inside" }});
        var texts = [free, fixed, named, inside];
        texts.forEach(function (node) {{
            __bn.style(node, {width}, 190, 0);
            if (node !== free) __bn.style(node, {height}, 20, 0);
        }});
        var steps = ["new", "", "back"];
        function show(value) {{
            texts.forEach(function (node) {{ __bn.text(node, value); }});
            __bn.commit();
        }}
        globalThis.__bnHostEvent = function (name) {{
            if (name === "__bakeVisibility") show(steps.shift());
        }};
        show("old");
        "#,
        text = Tag::Text as u8,
        view = Tag::View as u8,
        press = HANDLER_PRESS,
        width = StyleKey::Width as u16,
        height = StyleKey::Height as u16,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "text_names.js").expect("eval");
    for (step, text) in ["old", "new", "", "back"].into_iter().enumerate() {
        if step > 0 {
            host.set_visibility(step % 2 == 0);
        }
        let tree = host.a11y_tree().expect("a11y tree");
        let told = ["free", "fixed", "named", "button"]
            .map(|id| tree.find_by_test_id(id).map_or("", |node| node.label.as_str()));
        assert_eq!(told, [text, text, "Price", text], "step {step}");
    }
}
