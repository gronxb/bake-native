use bake_core::style_keys::HANDLER_POINTER;
use bake_core::tags::Tag;
use bake_host_gpui::host::BakeDesktopHost;

#[test]
fn pointer_listeners_read_the_current_active_layout() {
    let mut host = BakeDesktopHost::new(320.0, 240.0, 1.0);
    host.load_stylesheet("body { margin: 0 } bake-container { width: 100px; height: 40px } bake-container:active { width: 180px }");
    let js = format!(
        r#"
        var target = __bn.create({});
        __bn.insert(__bn.root(), target, null);
        __bn.handlers(target, {});
        globalThis.__bnDispatch = function(key, type) {{
            if (type === 'pointerdown' || type === 'pointerup') {{
                console.log(type + '=' + __bn.rect(target).width);
            }}
            return 1;
        }};
        __bn.commit();
        "#,
        Tag::View as u32, HANDLER_POINTER,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "active_pointer.js").unwrap();
    host.build_scene(320.0, 240.0, 1.0);
    host.handle_pointer_down(30.0, 20.0);
    host.handle_pointer_up(30.0, 20.0);
    assert!(host.logs().iter().any(|(_, msg)| msg == "pointerdown=180"));
    assert!(host.logs().iter().any(|(_, msg)| msg == "pointerup=100"));
}
