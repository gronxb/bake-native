use super::*;

/// The calls into JavaScript of each Escape, in order. `acts`: what the key handler answers (3: it cancels the key).
fn escape(open: bool, field: bool, composing: bool, acts: u32) -> String {
    let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
    let js = format!(
        r#"
        var modal = __bn.create({modal});
        var x = __bn.create({x});
        __bn.handlers(x, {press});
        var open = {open};
        __bn.insert(open ? modal : __bn.root(), x, null);
        __bn.insert(__bn.root(), modal, null);
        if (open) {{ __bn.attr(modal, "open", ""); __bn.showModal(modal); }}
        var names = {{}};
        names[__bn.key(x)] = "x"; names[__bn.key(modal)] = "modal"; names[__bn.key(__bn.root())] = "root";
        globalThis.__bnDispatch = function (key, type, payload, extra) {{
            if (type === "focus" || type === "focusin") return 0;
            console.log(type + "@" + (names[key] || key));
            if (type === "closerequest" && open) {{
                open = false; __bn.hideOverlay(modal); __bn.attr(modal, "open", null); __bn.commit();
                return 1;
            }}
            return type === "keydown" ? {acts} : 0;
        }};
        __bn.commit();
        "#,
        modal = Tag::Modal as u32,
        x = if field { Tag::TextInput as u32 } else { Tag::View as u32 },
        press = HANDLER_PRESS,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "escape.js").expect("eval");
    host.build_scene(320.0, 480.0, 1.0);
    host.handle_key_down("tab", false);
    let focused = !host.document().input.focused.is_null();
    if composing {
        host.ime_replace_and_mark_text_in_range(None, "ㅎ", None);
    }
    let mut steps = vec![format!("focus {focused}")];
    for _ in 0..2 {
        let seen = host.logs().len();
        host.handle_key_down("escape", false);
        let calls: Vec<String> = host.logs()[seen..].iter().map(|(_, m)| m.clone()).collect();
        steps.push(format!("[{}] modal open {}", calls.join(", "), host.document().has_modal()));
    }
    steps.join(" THEN ")
}

#[test]
fn escape_probe() {
    for open in [true, false] {
        for (field, composing) in [(false, false), (true, false), (true, true)] {
            for acts in [0, 3] {
                println!(
                    "ROW modal {open}, {}{}, handler {}: {}",
                    if field { "field" } else { "button" },
                    if composing { " composing" } else { "" },
                    if acts == 3 { "prevents" } else { "does nothing" },
                    escape(open, field, composing, acts)
                );
            }
        }
    }
}
