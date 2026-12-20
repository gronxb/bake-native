use super::*;

#[test]
fn standalone_host_reports_only_installed_native_members() {
    let mut host = BakeDesktopHost::new(1280.0, 800.0, 1.0);
    host.boot_hermes_and_eval(
        br#"
        if ('native' in globalThis) throw Error("global native must not exist");
        if (globalThis.__bnAllowedModules.includes('Crypto')) throw Error("unavailable AES-GCM advertised");
        if (globalThis.__bnAllowedMethods.Storage.includes('missing')) throw Error("absent member advertised");
        if (!globalThis.__bnAllowedMethods.Storage.includes('getItem')) throw Error("missing built-in storage");
        __bn.invokeModule("Storage", "setItem", ["test", "value"]);
        if (__bn.invokeModule("Storage", "getItem", ["test"]) !== "value") throw Error("storage round trip");
        "#,
        "module_availability.js",
    ).unwrap();
}

#[test]
fn gpui_builtin_modules_and_svg_chart_scene_records() {
    let _clip_guard = CLIPBOARD_TEST_LOCK.lock().unwrap();
    let js = format!(
        r##"
        var root = __bn.root();
        var svg = __bn.create({});
        __bn.style(svg, {}, 48, 0);
        __bn.style(svg, {}, 48, 0);
        __bn.customPayload(svg, '<svg width="48" height="48"><circle cx="24" cy="24" r="20" fill="#22c55e"/></svg>');
        __bn.insert(root, svg, null);

        var chart = __bn.createCustom({});
        __bn.style(chart, {}, 120, 0);
        __bn.style(chart, {}, 40, 0);
        __bn.style(chart, {}, 0xFF22C55E, 0);
        __bn.chart(chart, [10, 20, 15, 30]);
        __bn.insert(root, chart, null);

        __bn.invokeModule("Clipboard", "setString", ["hello-gpui"]);
        var got = __bn.invokeModule("Clipboard", "getString", []);
        __bn.invokeModule("Storage", "setItem", ["k1", "v1"]);
        var v1 = __bn.invokeModule("Storage", "getItem", ["k1"]);
        console.log(got + "|" + v1 + "|" + __bn.invokeModule("Platform", "getOS", []));
        __bn.commit();
        "##,
        Tag::Svg as u32,
        StyleKey::Width as u32,
        StyleKey::Height as u32,
        bake_core::custom_view::CUSTOM_TYPE_CHART,
        StyleKey::Width as u32,
        StyleKey::Height as u32,
        StyleKey::LineColor as u32,
    );
    let mut host = BakeDesktopHost::new(400.0, 300.0, 2.0);
    host.boot_hermes_and_eval(js.as_bytes(), "gpui_modules.js")
        .expect("modules eval");
    let scene = host.build_scene(400.0, 300.0, 2.0);
    assert!(scene
        .records
        .iter()
        .any(|r| matches!(&r.content, PaintContent::Svg { xml, .. } if xml.contains("<circle"))));
    assert!(scene
        .records
        .iter()
        .any(|r| matches!(&r.content, PaintContent::Chart { points, .. } if points.len() == 4)));
    let expected_os = bake_host_gpui::platform::platform_os_name();
    assert!(host
        .logs()
        .iter()
        .any(|(_, msg)| msg == &format!("hello-gpui|v1|{expected_os}")));

    // Also verify SVG rasterizer creates a valid BGRA GPUI RenderImage
    let mut cache = bake_host_gpui::element::SvgImageCache::default();
    let img = cache.get_or_rasterize(
        r##"<svg width="48" height="48"><circle cx="24" cy="24" r="20" fill="#22c55e"/></svg>"##,
        48,
        48,
    );
    assert!(img.is_some(), "bake-svg -> GPUI RenderImage must succeed");
}

#[test]
fn gpui_custom_sync_module_and_builtin_fallback_and_quit() {
    fn assert_send_sync_clone<T: Clone + Send + Sync>() {}
    assert_send_sync_clone::<DesktopHostHandle>();

    let mut host = BakeDesktopHost::new(400.0, 300.0, 2.0);
    host.set_module_handler(Arc::new(|_req_id, module, method, args, handle| {
        match (module, method) {
            ("ExampleDesktop", "ping") => {
                let who = args.first().and_then(|v| v.as_str()).unwrap_or("world");
                DesktopModuleResult::Sync(Ok(JsiValue::Object(vec![(
                    "pong".to_owned(),
                    JsiValue::String(who.to_owned()),
                )])))
            }
            ("ExampleDesktop", "boom") => DesktopModuleResult::Sync(Err("custom boom".to_owned())),
            ("ExampleDesktop", "quit") => {
                handle.request_quit();
                DesktopModuleResult::Sync(Ok(JsiValue::Bool(true)))
            }
            _ => DesktopModuleResult::Unhandled,
        }
    }));

    let js = r#"
        var res = __bn.invokeModule("ExampleDesktop", "ping", ["example"]);
        var info = __bn.invokeModule("Platform", "info", []);
        var errMsg = "";
        try {
            __bn.invokeModule("ExampleDesktop", "boom", []);
        } catch (e) {
            errMsg = String(e && e.message ? e.message : e);
        }
        var quitOk = __bn.invokeModule("ExampleDesktop", "quit", []);
        console.log("sync:" + res.pong + "|" + info.backend + "|" + info.os + "|" + errMsg + "|" + quitOk);
    "#;

    host.boot_hermes_and_eval(js.as_bytes(), "custom_sync.js")
        .expect("eval custom sync");

    let expected_os = bake_host_gpui::platform::platform_os_name();
    assert!(
        host.logs().iter().any(|(_, m)| {
            m == &format!("sync:example|gpui|{expected_os}|custom boom|true")
        }),
        "expected custom sync + builtin Platform.info fallback, logs={:?}",
        host.logs()
    );

    let (processed, should_quit) = host.drain_host_commands();
    assert_eq!(processed, 1);
    assert!(should_quit, "request_quit() must set should_quit=true");
}

#[test]
fn gpui_custom_async_module_settle_promise_from_worker_thread() {
    let mut host = BakeDesktopHost::new(400.0, 300.0, 2.0);
    let captured_reqs: Arc<Mutex<Vec<(u32, Vec<JsiValue>)>>> = Arc::new(Mutex::new(Vec::new()));
    let captured_clone = captured_reqs.clone();

    host.set_module_handler(Arc::new(move |req_id, module, method, args, handle| {
        if module == "ExampleDesktop" && method == "status" {
            captured_clone.lock().unwrap().push((req_id, args.to_vec()));
            let h = handle.clone();
            std::thread::spawn(move || {
                h.settle_promise(
                    req_id,
                    Ok(JsiValue::Object(vec![
                        ("running".to_owned(), JsiValue::Bool(true)),
                        ("port".to_owned(), JsiValue::Number(8787.0)),
                    ])),
                );
            });
            return DesktopModuleResult::AsyncPending;
        }
        if module == "ExampleDesktop" && method == "failAsync" {
            let h = handle.clone();
            std::thread::spawn(move || {
                h.settle_promise(req_id, Err("tunnel offline".to_owned()));
            });
            return DesktopModuleResult::AsyncPending;
        }
        DesktopModuleResult::Unhandled
    }));

    let js = format!(
        r#"
        var root = __bn.root();
        var lbl = __bn.create({text_tag});
        __bn.style(lbl, {w}, 200, 0);
        __bn.style(lbl, {h}, 24, 0);
        __bn.text(lbl, "loading");
        __bn.insert(root, lbl, null);
        __bn.commit();

        var p1 = __bn.invokeModule("ExampleDesktop", "status", []);
        console.log("is_promise:" + (typeof p1 === "object" && typeof p1.then === "function"));
        p1.then(function(st) {{
            __bn.text(lbl, "port:" + st.port);
            __bn.commit();
            console.log("async_ok:" + st.running + ":" + st.port);
        }});

        __bn.invokeModule("ExampleDesktop", "failAsync", []).catch(function(e) {{
            console.log("async_err:" + (e && e.message ? e.message : String(e)));
        }});
        "#,
        text_tag = Tag::Text as u32,
        w = StyleKey::Width as u32,
        h = StyleKey::Height as u32,
    );

    host.boot_hermes_and_eval(js.as_bytes(), "custom_async.js")
        .expect("eval custom async");

    assert!(
        host.logs().iter().any(|(_, m)| m == "is_promise:true"),
        "AsyncPending must return a JS Promise, logs={:?}",
        host.logs()
    );

    // Wait for both worker threads to enqueue their settlements and drain them on the host thread.
    let mut total_drained = 0usize;
    for _ in 0..50 {
        let (n, quit) = host.drain_host_commands();
        assert!(!quit);
        total_drained += n;
        if total_drained >= 2 {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
    assert_eq!(total_drained, 2, "expected 2 settled async promises");

    assert!(
        host.logs().iter().any(|(_, m)| m == "async_ok:true:8787"),
        "expected resolved promise payload, logs={:?}",
        host.logs()
    );
    assert!(
        host.logs().iter().any(|(_, m)| m == "async_err:tunnel offline"),
        "expected rejected promise error, logs={:?}",
        host.logs()
    );

    let scene = host.build_scene(400.0, 300.0, 2.0);
    assert!(
        scene
            .records
            .iter()
            .any(|r| matches!(&r.content, PaintContent::Text { text, .. } if text == "port:8787")),
        "settling async promise must commit updated DOM text"
    );
}

#[test]
fn gpui_emit_host_event_delivers_to_module_listener() {
    let mut host = BakeDesktopHost::new(400.0, 300.0, 2.0);
    let subscribed = Arc::new(Mutex::new(Vec::<Vec<JsiValue>>::new()));
    let subscribed_clone = subscribed.clone();

    host.set_module_handler(Arc::new(move |_req_id, module, method, args, _handle| {
        if module == "ExampleDesktop" && method == "onHostEvent" {
            subscribed_clone.lock().unwrap().push(args.to_vec());
            return DesktopModuleResult::Sync(Ok(JsiValue::Null));
        }
        DesktopModuleResult::Unhandled
    }));

    // Mirrors `@bake-native/core`'s `native.ExampleDesktop.onHostEvent(fn)` registration:
    // binds a listener for `"ExampleDesktop.onHostEvent"` and invokes native `onHostEvent(true)`.
    let js = r#"
        function subscribeExampleEvent(fn) {
            var path = "ExampleDesktop.onHostEvent";
            globalThis.__bnHostListeners[path] = globalThis.__bnHostListeners[path] || [];
            globalThis.__bnHostListeners[path].push(fn);
            __bn.invokeModule("ExampleDesktop", "onHostEvent", [true]);
        }
        subscribeExampleEvent(function(payload) {
            console.log("host_evt:" + payload.kind + ":" + payload.url);
        });
    "#;

    host.boot_hermes_and_eval(js.as_bytes(), "host_event.js")
        .expect("eval host event");
    assert_eq!(*subscribed.lock().unwrap(), vec![vec![JsiValue::Bool(true)]]);

    let handle = host.host_handle();
    let t = std::thread::spawn(move || {
        handle.emit_host_event(
            "ExampleDesktop.onHostEvent",
            JsiValue::Object(vec![
                ("kind".to_owned(), JsiValue::String("tray-toggle".to_owned())),
                (
                    "url".to_owned(),
                    JsiValue::String("https://example.local/?a=1&b=2".to_owned()),
                ),
            ]),
        );
    });
    t.join().unwrap();

    assert!(host.has_pending_host_commands());
    let (processed, should_quit) = host.drain_host_commands();
    assert_eq!(processed, 1);
    assert!(!should_quit);

    assert!(
        host.logs()
            .iter()
            .any(|(_, m)| m == "host_evt:tray-toggle:https://example.local/?a=1&b=2"),
        "expected host event delivery, logs={:?}",
        host.logs()
    );
}

#[test]
fn gpui_clipboard_json_decoding_and_svg_current_color_raster() {
    let _clip_guard = CLIPBOARD_TEST_LOCK.lock().unwrap();
    let mut storage = std::collections::HashMap::new();
    let mut clip = String::new();
    let payload = r#"https://example.com/?q="hello"&arr=[1,2]"#;
    let args = vec![JsiValue::String(payload.to_owned())];
    let res = bake_host_gpui::platform::invoke_builtin_module(
        "Clipboard",
        "writeText",
        &args,
        &mut storage,
        &mut clip,
    )
    .expect("clipboard writeText");
    assert_eq!(res, JsiValue::Null);
    assert_eq!(clip, payload);

    let read_val = bake_host_gpui::platform::invoke_builtin_module(
        "Clipboard",
        "readText",
        &[],
        &mut storage,
        &mut clip,
    )
    .expect("clipboard readText");
    assert_eq!(read_val, JsiValue::String(payload.to_owned()));

    let can_open = bake_host_gpui::platform::invoke_builtin_module(
        "Linking",
        "canOpenURL",
        &args,
        &mut storage,
        &mut clip,
    )
    .expect("canOpenURL");
    assert_eq!(can_open, JsiValue::Bool(true));

    // Verify Lucide-style `stroke="currentColor"` SVG rasterizes with non-zero alpha and full color
    let mut cache = bake_host_gpui::element::SvgImageCache::default();
    let lucide_svg = r#"<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 12h14"/><path d="M12 5v14"/></svg>"#;
    let img = cache.get_or_rasterize_colored(lucide_svg, 24.0, 24.0, 48, 48, 0xFFFAFAFA, 1.0);
    assert!(img.is_some(), "currentColor Lucide SVG must rasterize");
}

#[test]
fn gpui_dialogs_headless_unavailable_and_custom_async_override() {
    // 1. Headless host (no native window attached) rejects BakeDialogs with E_UNAVAILABLE
    let mut headless = BakeDesktopHost::new(400.0, 300.0, 2.0);
    let js_headless = r#"
        function callSafe(name, fn) {
            try {
                fn();
                console.log(name + ":unexpected_ok");
            } catch (e) {
                console.log(name + ":err:" + String(e && e.message ? e.message : e));
            }
        }
        callSafe("alert", function() { __bn.invokeModule("BakeDialogs", "alert", ["Hello"]); });
        callSafe("confirm", function() { __bn.invokeModule("BakeDialogs", "confirm", ["Sure?"]); });
        callSafe("prompt", function() { __bn.invokeModule("BakeDialogs", "prompt", ["Name", "Ada"]); });
        callSafe("pickImages", function() { __bn.invokeModule("BakeDialogs", "pickImages", [2, 4096]); });
    "#;
    headless
        .boot_hermes_and_eval(js_headless.as_bytes(), "dialogs_headless.js")
        .expect("eval headless dialogs");

    for kind in ["alert", "confirm", "prompt", "pickImages"] {
        assert!(
            headless
                .logs()
                .iter()
                .any(|(_, m)| m.starts_with(&format!("{kind}:err:")) && m.contains("E_UNAVAILABLE")),
            "expected {kind} headless E_UNAVAILABLE error, logs={:?}",
            headless.logs()
        );
    }

    // 2. Custom async DesktopModuleHandler override still intercepts BakeDialogs cleanly
    let mut custom = BakeDesktopHost::new(400.0, 300.0, 2.0);
    custom.set_module_handler(Arc::new(|req_id, module, method, args, handle| {
        if module != "BakeDialogs" {
            return DesktopModuleResult::Unhandled;
        }
        let h = handle.clone();
        let meth = method.to_owned();
        let args = args.to_vec();
        std::thread::spawn(move || {
            let res = match meth.as_str() {
                "alert" => JsiValue::Null,
                "confirm" => JsiValue::Bool(true),
                "pickImages" => JsiValue::Array(vec![JsiValue::Object(vec![(
                    "bytes".into(),
                    JsiValue::Bytes(vec![0, 255, 128]),
                )])]),
                "prompt" => {
                    let def = args.get(1).and_then(|v| v.as_str()).unwrap_or("");
                    JsiValue::String(format!("{def}!"))
                }
                _ => JsiValue::Null,
            };
            h.settle_promise(req_id, Ok(res));
        });
        DesktopModuleResult::AsyncPending
    }));

    let js_async = r#"
        __bn.invokeModule("BakeDialogs", "alert", ["hi"]).then(function(v) {
            console.log("dlg_alert:" + String(v));
        });
        __bn.invokeModule("BakeDialogs", "confirm", ["ok?"]).then(function(v) {
            console.log("dlg_confirm:" + String(v));
        });
        __bn.invokeModule("BakeDialogs", "prompt", ["who?", "Grace"]).then(function(v) {
            console.log("dlg_prompt:" + String(v));
        });
        __bn.invokeModule("BakeDialogs", "pickImages", [2, 4096]).then(function(images) {
            var bytes = images[0].bytes;
            console.log("dlg_bytes:" + (bytes instanceof Uint8Array) + ":" + bytes.join(","));
        });
    "#;
    custom
        .boot_hermes_and_eval(js_async.as_bytes(), "dialogs_async.js")
        .expect("eval async dialogs");

    let mut drained = 0usize;
    for _ in 0..60 {
        let (n, quit) = custom.drain_host_commands();
        assert!(!quit);
        drained += n;
        if drained >= 4 {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
    assert_eq!(drained, 4);
    assert!(custom.logs().iter().any(|(_, m)| m == "dlg_alert:null"));
    assert!(custom.logs().iter().any(|(_, m)| m == "dlg_confirm:true"));
    assert!(custom.logs().iter().any(|(_, m)| m == "dlg_prompt:Grace!"));
    assert!(custom.logs().iter().any(|(_, m)| m == "dlg_bytes:true:0,255,128"));
}

#[test]
fn gpui_screen_resolution_kv_rules_and_fail_closed() {
    use bake_core::baked::{compute_hbc_identity, encode_baked_from_doc};

    let tmp_root = std::env::temp_dir().join(format!(
        "bake-gpui-screen-test-{}",
        std::process::id()
    ));
    let _ = std::fs::remove_dir_all(&tmp_root);
    let bundle_dir = tmp_root.join("bundle");
    let frames_dir = bundle_dir.join("frames");
    std::fs::create_dir_all(&frames_dir).unwrap();

    // Single JS bundle that renders 1 text node for `login` and 2 text nodes for `main`.
    let js = format!(
        r#"
        var tree = __bn.takeHydrationTree();
        var s = globalThis.__bnScreen || "login";
        if (s === "main") {{
            if (tree && tree.children.length === 2) {{
                __bn.text(tree.children[0].h, "Main Title");
                __bn.text(tree.children[1].h, "Main Subtitle");
            }} else {{
                var a = __bn.create({text}); __bn.text(a, "Main Title"); __bn.insert(__bn.root(), a, null);
                var b = __bn.create({text}); __bn.text(b, "Main Subtitle"); __bn.insert(__bn.root(), b, null);
            }}
        }} else {{
            if (tree && tree.children.length === 1) {{
                __bn.text(tree.children[0].h, "Login Title");
            }} else {{
                var a = __bn.create({text}); __bn.text(a, "Login Title"); __bn.insert(__bn.root(), a, null);
            }}
        }}
        __bn.commit();
        "#,
        text = Tag::Text as u32
    );
    let bundle_bytes = js.as_bytes();
    let hbc_id = compute_hbc_identity(bundle_bytes);

    let make_baked = |texts: &[&str]| -> Vec<u8> {
        let mut doc = snapshot_doc();
        unsafe {
            for &t in texts {
                let n = doc.create_node(Tag::Text);
                doc.set_text(n, t);
                doc.insert_node(doc.root, n, std::ptr::null_mut());
            }
            encode_baked_from_doc(&doc, "", 0, hbc_id, 400.0, 300.0)
        }
    };
    let login_baked = make_baked(&["Login Title"]);
    let main_baked = make_baked(&["Main Title", "Main Subtitle"]);
    std::fs::write(bundle_dir.join("frame.baked"), &login_baked).unwrap();
    std::fs::write(frames_dir.join("login.baked"), &login_baked).unwrap();
    std::fs::write(frames_dir.join("main.baked"), &main_baked).unwrap();
    std::fs::write(
        bundle_dir.join("manifest.json"),
        r#"{
          "defaultScreen": "login",
          "defaultGroup": "guest",
          "groups": {
            "guest": { "default": "login" },
            "auth": { "default": "main" },
            "live": { "default": "telemetry" }
          },
          "frame": { "file": "frame.baked", "format": "baked" },
          "screens": {
            "login": { "file": "frames/login.baked", "group": "guest", "format": "baked" },
            "main": { "file": "frames/main.baked", "group": "auth", "format": "baked" },
            "telemetry": { "baked": false, "group": "live" }
          }
        }"#,
    )
    .unwrap();
    let group_store = tmp_root.join("screen_group.txt");

    // Launch 1: default group ("guest") resolves `login` (1 view), adopts with 0 views created,
    // and persists `"auth"` via `__bnSetScreenGroup("auth")`.
    let mut host1 = BakeDesktopHost::new(400.0, 300.0, 2.0);
    host1.set_screen_group_store_path(group_store.clone());
    let r1 = host1.resolve_and_load_screen_frame(&bundle_dir, bundle_bytes, None);
    assert_eq!(r1.screen.as_deref(), Some("login"));
    assert_eq!(r1.group.as_deref(), Some("guest"));
    assert!(host1.baked_loaded);
    assert_eq!(host1.views_before_hermes, 1);
    host1
        .boot_hermes_with_prelude(Some(r#"globalThis.__bnSetScreenGroup("auth");"#), bundle_bytes, "app.js")
        .expect("launch 1");
    assert_eq!(host1.views_created_on_adopt, 0);
    drop(host1);

    // Launch 2 (cold launch, NO explicit screen!): reads persisted `"auth"`, paints `frames/main.baked`
    // (2 views) on frame 0, adopts with 0 views created!
    let mut host2 = BakeDesktopHost::new(400.0, 300.0, 2.0);
    host2.set_screen_group_store_path(group_store.clone());
    let r2 = host2.resolve_and_load_screen_frame(&bundle_dir, bundle_bytes, None);
    assert_eq!(r2.screen.as_deref(), Some("main"));
    assert_eq!(r2.group.as_deref(), Some("auth"));
    assert!(host2.baked_loaded);
    assert_eq!(host2.views_before_hermes, 2);
    host2.boot_hermes_and_eval(bundle_bytes, "app.js").expect("launch 2");
    assert_eq!(host2.views_created_on_adopt, 0);
    drop(host2);

    // Launch 3: persisted group `"live"` (`bake: false`) skips baked frame with NO error (`screen = Some("telemetry")`).
    std::fs::write(&group_store, "live").unwrap();
    let mut host3 = BakeDesktopHost::new(400.0, 300.0, 2.0);
    host3.set_screen_group_store_path(group_store.clone());
    let r3 = host3.resolve_and_load_screen_frame(&bundle_dir, bundle_bytes, None);
    assert_eq!(r3.screen.as_deref(), Some("telemetry"));
    assert_eq!(r3.group.as_deref(), Some("live"));
    assert_eq!(r3.frame_rel_path, None);
    assert_eq!(r3.error, None);
    assert!(!host3.baked_loaded);
    assert_eq!(host3.views_before_hermes, 0);
    drop(host3);

    // Launch 4: inactive group deep link (`main` while saved group is `guest`) fails closed.
    std::fs::write(&group_store, "guest").unwrap();
    let mut host4 = BakeDesktopHost::new(400.0, 300.0, 2.0);
    host4.set_screen_group_store_path(group_store);
    let r4 = host4.resolve_and_load_screen_frame(&bundle_dir, bundle_bytes, Some("main"));
    assert_eq!(r4.screen, None);
    assert_eq!(r4.frame_rel_path, None);
    assert_eq!(
        r4.error,
        Some(bake_core::screen::ScreenResolveError::InactiveGroup("main".to_string()))
    );
    assert!(!host4.baked_loaded);
    let _ = std::fs::remove_dir_all(&tmp_root);
}
