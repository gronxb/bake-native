use std::sync::{Arc, Mutex};

use bake_host_gpui::{
    BakeDesktopHost, DesktopHostHandle, DesktopModuleResult, GpuiVirtualListState, JsiValue,
    PaintContent, SlotEvent,
};
use bake_core::baked::{compute_hbc_identity, encode_baked_from_doc};
use bake_core::doc::{Doc, HostCallbacks};
use bake_core::style_keys::{HANDLER_PRESS, HANDLER_SCROLL, StyleKey, UNIT_POINT};
use bake_core::tags::Tag;

#[test]
fn baked_image_reserves_its_bundle_aspect_ratio_before_decode() {
    let dir = std::env::temp_dir().join(format!("bake-image-layout-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(
        dir.join("manifest.json"),
        r#"{"assets":{"banner.png":{"width":120,"height":80}}}"#,
    ).unwrap();
    let baked = unsafe {
        let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        let image = doc.create_node(Tag::Img);
        doc.set_image_source(image, "asset://banner.png");
        doc.set_attr(image, "width", Some("60"));
        doc.insert_node(doc.root, image, std::ptr::null_mut());
        encode_baked_from_doc(&doc, "image-layout", 100, compute_hbc_identity(&[]), 400.0, 300.0)
    };
    let mut host = BakeDesktopHost::new(400.0, 300.0, 2.0);
    host.set_bundle_dir(Some(dir.clone()));
    host.load_baked_first_frame(&baked, None).unwrap();
    std::fs::remove_dir_all(dir).unwrap();
    let image = unsafe { (&(*host.doc.root).children)[0] };
    let frame = unsafe { (*image).applied.frame.unwrap() };
    assert_eq!((frame.w, frame.h), (60.0, 40.0));
}

#[test]
fn gpui_cold_start_baked_adopt_zero_views_and_scene_build() {
    let js = format!(
        r#"
        var tree = __bn.takeHydrationTree();
        var box = tree.children[0].h;
        var txt = tree.children[0].children[0].h;
        __bn.handlers(box, {});
        var boxKey = __bn.key(box);
        globalThis.__bnDispatch = function(key, type) {{
            if (key === boxKey && type === "press") {{
                __bn.text(txt, "Clicked!");
                __bn.commit();
                return true;
            }}
            return false;
        }};
        __bn.commit();
        globalThis.__box = box;
        globalThis.__txt = txt;
        "#,
        HANDLER_PRESS,
    );
    let js_bytes = js.as_bytes();

    // 1. Produce a binary `.baked` payload matching `js_bytes`
    let baked = unsafe {
        let mut build_doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        let box_n = build_doc.create_node(Tag::View);
        build_doc.set_style(box_n, StyleKey::Display, 0.0, UNIT_POINT);
        build_doc.set_style(box_n, StyleKey::FlexDirection, 0.0, UNIT_POINT);
        build_doc.set_style(box_n, StyleKey::Width, 200.0, UNIT_POINT);
        build_doc.set_style(box_n, StyleKey::Height, 60.0, UNIT_POINT);
        build_doc.set_style(box_n, StyleKey::BackgroundColor, 0xFF1E293Bu32 as f64, UNIT_POINT);
        let txt_n = build_doc.create_node(Tag::Text);
        build_doc.set_style(txt_n, StyleKey::Width, 180.0, UNIT_POINT);
        build_doc.set_style(txt_n, StyleKey::Height, 24.0, UNIT_POINT);
        build_doc.set_style(txt_n, StyleKey::FontSize, 16.0, UNIT_POINT);
        build_doc.set_style(txt_n, StyleKey::Color, 0xFFFFFFFFu32 as f64, UNIT_POINT);
        build_doc.set_text(txt_n, "Baked Hello");
        build_doc.insert_node(box_n, txt_n, std::ptr::null_mut());
        build_doc.insert_node(build_doc.root, box_n, std::ptr::null_mut());
        encode_baked_from_doc(
            &build_doc,
            "gpui-test",
            100,
            compute_hbc_identity(js_bytes),
            400.0,
            300.0,
        )
    };

    // 2. Cold-start GPUI host: load `.baked` BEFORE Hermes, then adopt
    let mut host = BakeDesktopHost::new(400.0, 300.0, 2.0);
    host.load_baked_first_frame(&baked, Some(js_bytes))
        .expect("baked load");
    assert_eq!(host.views_before_hermes, 2);

    host.boot_hermes_and_eval(js_bytes, "gpui_adopt.js")
        .expect("hermes eval");
    assert_eq!(
        host.views_created_on_adopt, 0,
        "adopted baked tree must create 0 new views"
    );

    // 3. Build scene directly from bake-core (no GPUI Taffy)
    let scene = host.build_scene(400.0, 300.0, 2.0);
    assert_eq!(scene.records.len(), 2);
    assert_eq!(scene.records[0].bounds.w, 200.0);
    assert_eq!(scene.records[0].bounds.h, 60.0);
    assert!(matches!(
        &scene.records[1].content,
        PaintContent::Text { text, .. } if text == "Baked Hello"
    ));

    // 4. Click inside box -> updates fixed-box Text with layout_ms == 0.0!
    assert!(host.handle_click(50.0, 25.0));
    let stats = host.last_commit_stats();
    assert_eq!(
        stats.layout_ms, 0.0,
        "fixed-box text update must skip Taffy layout"
    );
    let scene2 = host.build_scene(400.0, 300.0, 2.0);
    assert!(matches!(
        &scene2.records[1].content,
        PaintContent::Text { text, .. } if text == "Clicked!"
    ));
}

#[test]
fn gpui_virtual_list_scroll_recycles_slots_and_clips_viewport() {
    let mut vl = GpuiVirtualListState::new(1000, 50.0, false, 16);
    assert_eq!(vl.slot_visual_offset(0), Some((0.0, 0.0)));
    assert_eq!(vl.slot_visual_offset(1), Some((0.0, 50.0)));

    // Scroll down 500px (rows 10..20 visible in 500px viewport)
    let events = vl.scroll_by(500.0, 500.0);
    assert!(events.iter().any(|e| matches!(e, SlotEvent::Unbind { .. })));
    assert!(events.iter().any(|e| matches!(e, SlotEvent::Bind { row_pos, .. } if *row_pos >= 16)));
    let slot_for_10 = *vl.row_to_slot.get(&10).expect("row 10 bound");
    assert_eq!(vl.slot_visual_offset(slot_for_10), Some((0.0, 0.0)));

    // End-to-end with BakeDesktopHost + Hermes List
    let js = format!(
        r#"
        var root = __bn.root();
        var list = __bn.create({});
        __bn.style(list, {}, 300, 0);
        __bn.style(list, {}, 200, 0);
        __bn.style(list, {}, 100, 0);
        __bn.style(list, {}, 50, 0);
        __bn.handlers(list, {});
        var listKey = __bn.key(list);
        var boundRows = [];
        globalThis.__bnDispatch = function(key, type, payload) {{
            if (key === listKey && type === "bind") {{
                var slot = Math.floor(payload / 16777216);
                var pos = payload % 16777216;
                boundRows.push(slot + ":" + pos);
                return true;
            }}
            return false;
        }};
        for (var i = 0; i < 8; i++) {{
            var slot = __bn.create({});
            __bn.style(slot, {}, 300, 0);
            __bn.style(slot, {}, 50, 0);
            __bn.insert(list, slot, null);
        }}
        __bn.insert(root, list, null);
        __bn.commit();
        globalThis.__bound = boundRows;
        "#,
        Tag::List as u32,
        StyleKey::Width as u32,
        StyleKey::Height as u32,
        StyleKey::ListItemCount as u32,
        StyleKey::ListItemHeight as u32,
        HANDLER_SCROLL,
        Tag::View as u32,
        StyleKey::Width as u32,
        StyleKey::Height as u32,
    );
    let mut host = BakeDesktopHost::new(300.0, 200.0, 1.0);
    host.boot_hermes_and_eval(js.as_bytes(), "gpui_list.js")
        .expect("list eval");
    let _ = host.build_scene(300.0, 200.0, 1.0);
    assert!(host.handle_scroll(100.0, 100.0, 0.0, 350.0));
    let scene = host.build_scene(300.0, 200.0, 1.0);
    assert!(scene.records.len() >= 2);
    for rec in scene.records.iter().skip(1) {
        let clip = rec.clip_rect.expect("list children must have viewport clip");
        assert_eq!(clip.w, 300.0);
        assert_eq!(clip.h, 200.0);
    }
}

#[test]
fn gpui_dynamic_chat_timeline_measures_heights_sticks_to_bottom_and_reports_a11y_frames() {
    use bake_core::style_keys::{
        BAKE_LIST_FLAG_ALIGN_END, BAKE_LIST_FLAG_DYNAMIC_HEIGHT, BAKE_LIST_FLAG_STICKY_BOTTOM,
    };
    let flags = BAKE_LIST_FLAG_DYNAMIC_HEIGHT | BAKE_LIST_FLAG_STICKY_BOTTOM | BAKE_LIST_FLAG_ALIGN_END;
    let js = format!(
        r#"
        var root = __bn.root();
        var list = __bn.create({tag_list});
        __bn.attr(list, "data-testid", "chat-list");
        __bn.style(list, {k_w}, 300, 0);
        __bn.style(list, {k_h}, 200, 0);
        __bn.style(list, {k_cnt}, 4, 0);
        __bn.style(list, {k_ih}, 50, 0);
        __bn.style(list, {k_flags}, {flags}, 0);
        __bn.handlers(list, {h_scroll});
        var listKey = __bn.key(list);
        var rowHeights = [40, 80, 60, 100, 90];
        var slots = [];
        var labels = [];
        for (var i = 0; i < 6; i++) {{
            var slot = __bn.create({tag_view});
            __bn.style(slot, {k_w}, 300, 0);
            __bn.style(slot, {k_h}, rowHeights[i] || 50, 0);
            var txt = __bn.create({tag_text});
            __bn.text(txt, "Msg " + i);
            __bn.insert(slot, txt, null);
            __bn.insert(list, slot, null);
            slots.push(slot);
            labels.push(txt);
        }}
        var btn = __bn.create({tag_btn});
        __bn.style(btn, {k_w}, 300, 0);
        __bn.style(btn, {k_h}, 40, 0);
        __bn.handlers(btn, {h_press});
        var btnKey = __bn.key(btn);
        __bn.insert(root, list, null);
        __bn.insert(root, btn, null);
        globalThis.__scrollEvents = [];
        globalThis.__bnDispatch = function(key, type, payload, extra) {{
            if (key === listKey && type === "bind") {{
                var slot = Math.floor(payload / 16777216);
                var pos = payload % 16777216;
                __bn.style(slots[slot], {k_h}, rowHeights[pos] || 50, 0);
                __bn.text(labels[slot], "Msg " + pos);
                return true;
            }}
            if (key === listKey && type === "scroll") {{
                globalThis.__scrollEvents.push(payload);
                return false;
            }}
            if (key === btnKey && (type === "press" || type === "click")) {{
                __bn.style(list, {k_cnt}, 5, 0);
                __bn.commit();
                return true;
            }}
            return false;
        }};
        __bn.commit();
        "#,
        tag_list = Tag::List as u32,
        tag_view = Tag::View as u32,
        tag_text = Tag::Text as u32,
        tag_btn = Tag::Button as u32,
        k_w = StyleKey::Width as u32,
        k_h = StyleKey::Height as u32,
        k_cnt = StyleKey::ListItemCount as u32,
        k_ih = StyleKey::ListItemHeight as u32,
        k_flags = StyleKey::ListFlags as u32,
        flags = flags,
        h_scroll = HANDLER_SCROLL,
        h_press = HANDLER_PRESS,
    );
    let mut host = BakeDesktopHost::new(300.0, 260.0, 1.0);
    host.boot_hermes_and_eval(js.as_bytes(), "gpui_timeline.js")
        .expect("timeline eval");
    let _ = host.build_scene(300.0, 260.0, 1.0);

    // 4 rows measured [40, 80, 60, 100] -> total 280 -> stickyToBottom starts at scroll_y = 80!
    // Unbound slots 4 & 5 must NOT appear in layout dump or a11y tree!
    let dump = host.layout_dump_json();
    assert!(!dump.contains("Msg 4"), "unbound slot 4 must not leak into layout dump: {dump}");
    assert!(!dump.contains("Msg 5"), "unbound slot 5 must not leak into layout dump: {dump}");
    // Row 3 (height 100) sits at content y=180, minus scroll_y=80 => screen y=100!
    let ax = host.a11y_tree().expect("a11y tree");
    fn find_ax(n: &bake_host_gpui::a11y::DesktopA11yNode, name: &str) -> Option<bake_core::style::Frame> {
        if n.label == name {
            return Some(n.frame);
        }
        n.children.iter().find_map(|c| find_ax(c, name))
    }
    let msg3 = find_ax(&ax, "Msg 3").expect("Msg 3 in a11y tree");
    assert!((msg3.y - 100.0).abs() <= 1.0, "Msg 3 should sit flush at bottom (y=100), got {}", msg3.y);
    assert!(find_ax(&ax, "Msg 4").is_none(), "unbound Msg 4 must not appear in a11y tree");

    // Streaming append via clicking button at y=220: 5th row (height 90) -> total 370 -> stickyToBottom auto-follows to scroll_y = 170!
    assert!(host.handle_click(150.0, 220.0));
    let _ = host.build_scene(300.0, 260.0, 1.0);
    let ax2 = host.a11y_tree().expect("a11y tree after append");
    let msg4 = find_ax(&ax2, "Msg 4").expect("Msg 4 bound after append");
    assert!((msg4.y - 110.0).abs() <= 1.0, "Msg 4 (h=90) should sit at y=110 (200 - 90), got {}", msg4.y);

    // User scrolls up 80px -> pauses stickyToBottom and emits scroll event to JS!
    assert!(host.handle_scroll(150.0, 100.0, 0.0, -80.0));
    let off = host.scroll_container_for_test(Some("chat-list"), 0.0, 90.0).expect("scroll offset");
    assert!((off.1 - 90.0).abs() <= 1.0, "scroll offset should be 90, got {:?}", off);
}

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

static CLIPBOARD_TEST_LOCK: Mutex<()> = Mutex::new(());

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

        var chart = __bn.create({});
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
        Tag::Chart as u32,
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
fn gpui_gradients_multiline_text_pointer_hover_and_titlebar_bg_detection() {
    let mut host = BakeDesktopHost::new(320.0, 480.0, 2.0);
    host.load_stylesheet(
        r#"
        .shell { background-color: #09090b; width: 320px; height: 480px; }
        .banner {
            width: 280px;
            height: 60px;
            background-image: linear-gradient(90deg, #ff5500 0%, #5500ff 100%);
            border-width: 1px;
            border-style: dashed;
            border-color: #ffffff;
            transition: opacity 150ms linear;
            opacity: 1;
        }
        .banner:hover {
            opacity: 0.5;
        }
        .body-text {
            width: 120px;
            font-size: 16px;
        }
        "#,
    );

    let js = format!(
        r#"
        var root = __bn.root();
        var shell = __bn.create({});
        __bn.className(shell, "shell");

        var banner = __bn.create({});
        __bn.className(banner, "banner");
        __bn.handlers(banner, {});
        __bn.insert(shell, banner, null);

        var txt = __bn.create({});
        __bn.className(txt, "body-text");
        __bn.text(txt, "This is a multiline paragraph that should wrap across several lines cleanly.");
        __bn.insert(shell, txt, null);

        __bn.insert(root, shell, null);

        var ptrEvents = [];
        globalThis.__bnDispatch = function(key, type, payload, extra) {{
            ptrEvents.push(type);
            return true;
        }};
        globalThis.__logPtr = function() {{ console.log("ptr=" + ptrEvents.join(",")); }};
        __bn.commit();
        "#,
        Tag::Div as u32,
        Tag::Div as u32,
        bake_core::style_keys::HANDLER_POINTER,
        Tag::Text as u32,
    );

    host.boot_hermes_and_eval(js.as_bytes(), "gpui_polish.js")
        .expect("eval");
    let scene = host.build_scene(320.0, 480.0, 2.0);

    // 1. Page background auto-detection for integrated titlebar matches dark shell (#09090b)
    assert_eq!(host.detect_page_background_argb(), 0xFF09090B);

    // 2. Gradient + border_style propagated to SceneFrame PaintRecord
    let banner_rec = &scene.records[1];
    assert!(banner_rec.gradient.is_active());
    assert_eq!(banner_rec.gradient.colors[0], 0xFFFF5500);
    assert_eq!(banner_rec.gradient.colors[1], 0xFF5500FF);
    assert_eq!(banner_rec.border_style, 1);

    // 3. Multiline text measured across multiple lines (> 2 lines tall at 16px -> >= 40px)
    let txt_rec = &scene.records[2];
    assert!(
        txt_rec.bounds.h >= 60.0,
        "wrapped text should span multiple lines, got h={}",
        txt_rec.bounds.h
    );

    // Verify wrap_text_lines respects max_lines + ellipsis (asked for by a line clamp)
    let wrapped = bake_host_gpui::host::wrap_text_lines(
        "one two three four five six seven eight",
        60.0,
        2,
        true,
        |s| bake_host_gpui::host::estimate_text_width(s, 14.0, 400),
    );
    assert_eq!(wrapped.len(), 2);
    assert!(wrapped[1].ends_with('…'));

    // 4. Pointer move into banner triggers :hover CSS transition + pointermove/down/up dispatch
    assert!(host.handle_pointer_move(40.0, 20.0, false));
    assert!(host.has_active_motion(), "hovering banner should start CSS opacity transition");
    assert!(host.handle_pointer_down(40.0, 20.0));
    assert!(host.handle_pointer_up(40.0, 20.0));
}

#[test]
fn gpui_parity_anchor_cards_images_header_tabbar_touch_action_and_jsi_in() {
    let mut host = BakeDesktopHost::new(320.0, 480.0, 2.0);
    let svg_uri = "data:image/svg+xml,%3Csvg%20xmlns%3D'http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg'%20width%3D'60'%20height%3D'30'%3E%3Crect%20width%3D'60'%20height%3D'30'%20fill%3D'red'%2F%3E%3C%2Fsvg%3E";
    host.load_stylesheet(&format!(
        r#"
        .shell {{ width: 320px; align-items: flex-start; background-color: #ffffff; }}
        .hdr {{ width: 320px; height: 88px; }}
        .tabbar {{ width: 320px; height: 50px; }}
        .link {{ width: 280px; padding: 8px; flex-direction: column; }}
        .link-title {{ font-size: 16px; }}
        .link-desc {{ font-size: 13px; }}
        .pill {{
            display: inline-block;
            width: 120px;
            padding: 3px 8px;
            border-radius: 6px;
            text-transform: uppercase;
            font-size: 12px;
        }}
        .inline-sample {{ font-size: 12px; }}
        .inline-padded {{ padding: 3px 8px; }}
        .sample-img {{
            padding: 4px;
            border-width: 2px;
            border-style: solid;
            border-color: #ffffff;
        }}
        .bg-box {{
            width: 100px;
            height: 40px;
            background-image: url("{svg_uri}");
        }}
        .bg-text {{
            width: 140px;
            height: 36px;
            background-image: url("{svg_uri}");
            font-size: 14px;
        }}
        .stage {{
            width: 280px;
            height: 160px;
            touch-action: none;
            background-color: #111827;
        }}
        .spacer {{
            width: 280px;
            height: 600px;
        }}
        "#
    ));

    let js = format!(
        r#"
        console.log("in_clip:" + globalThis.__bnAllowedModules.includes('Clipboard') + "," + globalThis.__bnAllowedMethods.Clipboard.includes('setString') + "," + ('native' in globalThis) + "," + (typeof __bn.invokeModule === 'function') + "," + (typeof __bn.invokeViewCommand === 'function'));

        globalThis.__events = [];
        globalThis.__bnDispatch = function(key, type, payload, extra) {{
            var extraDesc = extra && typeof extra === "object" ? JSON.stringify(extra) : (extra || "");
            globalThis.__events.push(type + "|" + extraDesc);
            if (type === "pointerdown" || type === "headeritem" || type === "tabselect" || type === "load") {{
                console.log("evt:" + type + ":" + extraDesc);
            }}
            return true;
        }};

        var root = __bn.root();
        var shell = __bn.create({div});
        __bn.className(shell, "shell");

        var hdr = __bn.create({header});
        __bn.className(hdr, "hdr");
        __bn.customPayload(hdr, JSON.stringify({{
            title: "Nav",
            largeTitle: true,
            transparent: false,
            rightItems: [{{ id: "star", title: "Star", systemImage: "star", badge: "3" }}]
        }}));
        __bn.insert(shell, hdr, null);

        var card = __bn.create({anchor});
        __bn.className(card, "link");
        var s1 = __bn.create({span});
        __bn.className(s1, "link-title");
        __bn.text(s1, "Starter");
        var s2 = __bn.create({span});
        __bn.className(s2, "link-desc");
        __bn.text(s2, "Desc");
        __bn.insert(card, s1, null);
        __bn.insert(card, s2, null);
        __bn.insert(shell, card, null);

        var pill = __bn.create({span});
        __bn.className(pill, "pill");
        __bn.text(pill, "change +4.2%");
        __bn.insert(shell, pill, null);
        var plain = __bn.create({span});
        __bn.className(plain, "inline-sample");
        __bn.text(plain, "plain");
        __bn.insert(shell, plain, null);
        var padded = __bn.create({span});
        __bn.className(padded, "inline-sample inline-padded");
        __bn.text(padded, "padded");
        __bn.insert(shell, padded, null);

        var img = __bn.create({img});
        __bn.className(img, "sample-img");
        __bn.handlers(img, {handler_load});
        __bn.image(img, "{svg_uri}");
        __bn.insert(shell, img, null);

        var bgBox = __bn.create({div});
        __bn.className(bgBox, "bg-box");
        __bn.insert(shell, bgBox, null);

        var bgText = __bn.create({p});
        __bn.className(bgText, "bg-text");
        __bn.text(bgText, "CSS Background Text");
        __bn.insert(shell, bgText, null);

        var stage = __bn.create({div});
        __bn.className(stage, "stage");
        __bn.handlers(stage, {handler_pointer});
        __bn.insert(shell, stage, null);

        var spacer = __bn.create({div});
        __bn.className(spacer, "spacer");
        __bn.insert(shell, spacer, null);

        var tabbar = __bn.create({tabbar});
        __bn.className(tabbar, "tabbar");
        __bn.customPayload(tabbar, JSON.stringify({{
            selected: "feed",
            items: [
                {{ id: "feed", title: "Feed", icon: "home" }},
                {{ id: "settings", title: "Settings", icon: "settings" }}
            ]
        }}));
        __bn.insert(shell, tabbar, null);

        __bn.insert(root, shell, null);
        __bn.commit();
        "#,
        div = Tag::Div as u32,
        header = Tag::NativeHeader as u32,
        anchor = Tag::A as u32,
        span = Tag::Span as u32,
        img = Tag::Img as u32,
        p = Tag::P as u32,
        tabbar = Tag::NativeTabBar as u32,
        svg_uri = svg_uri,
        handler_load = bake_core::style_keys::HANDLER_LOAD,
        handler_pointer = bake_core::style_keys::HANDLER_POINTER,
    );

    host.boot_hermes_and_eval(js.as_bytes(), "gpui_parity.js")
        .expect("eval parity test");

    // 1. JSI `in` operator on Proxy
    assert!(
        host.logs().iter().any(|(_, m)| m == "in_clip:true,true,false,true,true"),
        "expected JSI `in` checks to pass, logs={:?}",
        host.logs()
    );

    let scene = host.build_scene(320.0, 480.0, 2.0);
    assert!(host.has_visible_native_header());

    // 2. `<a class="link">` container children laid out (not collapsed blank)
    let has_starter = scene.records.iter().any(|r| {
        matches!(&r.content, PaintContent::Text { text, .. } if text == "Starter")
            && r.bounds.w > 0.0
            && r.bounds.h > 0.0
    });
    let has_desc = scene.records.iter().any(|r| {
        matches!(&r.content, PaintContent::Text { text, .. } if text == "Desc")
            && r.bounds.w > 0.0
            && r.bounds.h > 0.0
    });
    assert!(has_starter && has_desc, "<a> child <span> texts must render with non-zero bounds");

    // 3. `.pill` text_transform + insets
    let pill_rec = scene
        .records
        .iter()
        .find(|r| matches!(&r.content, PaintContent::Text { text, .. } if text == "CHANGE +4.2%"))
        .expect("pill text transformed to uppercase");
    if let PaintContent::Text { insets, .. } = pill_rec.content {
        assert_eq!(insets, [3.0, 8.0, 3.0, 8.0]);
    }
    // Inline spans include the font's half-leading in their paint offsets. Compare
    // the same font on the same line to isolate the exact padding on every host.
    let inline = |label: &str| {
        scene.records.iter().find_map(|r| match &r.content {
            PaintContent::Text { text, insets, .. } if text == label => Some((*insets, r.bounds.h)),
            _ => None,
        }).expect("inline sample")
    };
    let (plain, plain_height) = inline("plain");
    let (padded, padded_height) = inline("padded");
    assert_eq!(padded, [plain[0] + 3.0, 8.0, plain[2] + 3.0, 8.0]);
    assert_eq!(padded_height, plain_height + 6.0);

    // 4. `<img>` intrinsic size (60x30 + 12px insets), default fill, insets, load event, bg-box, bg-text
    let img_rec = scene
        .records
        .iter()
        .find(|r| matches!(r.content, PaintContent::Image { .. }))
        .expect("image record");
    assert!(
        img_rec.bounds.w >= 71.0 && img_rec.bounds.h >= 41.0,
        "expected SVG intrinsic 60x30 + 12px insets, got {:?}",
        img_rec.bounds
    );
    if let PaintContent::Image { object_fit, insets, .. } = img_rec.content {
        assert_eq!(object_fit, 2, "default <img> object-fit must be fill (2)");
        assert_eq!(insets, [6.0, 6.0, 6.0, 6.0]);
    }
    assert!(
        host.logs().iter().any(|(_, m)| m.starts_with("evt:load:") && m.contains("\"naturalWidth\":60")),
        "expected img load event with natural width 60, logs={:?}",
        host.logs()
    );
    assert!(
        scene.records.iter().any(|r| r.tag == Tag::Div && r.bg_image.is_some()),
        "div.bg-box should carry PaintRecord.bg_image"
    );
    assert!(
        scene.records.iter().any(|r| {
            r.tag == Tag::P
                && r.bg_image.is_some()
                && matches!(&r.content, PaintContent::Text { text, .. } if text == "CSS Background Text")
        }),
        "<p class=\"bg-text\"> should render both bg_image and text"
    );

    // 5. `<Header>` uncollapsed initially + `<TabBar>` items
    let hdr_uncollapsed = scene
        .records
        .iter()
        .find_map(|r| match &r.content {
            PaintContent::Header(h) => Some(h.clone()),
            _ => None,
        })
        .expect("header paint record");
    assert!(hdr_uncollapsed.large_title && !hdr_uncollapsed.collapsed);
    assert_eq!(hdr_uncollapsed.right_items.len(), 1);
    assert_eq!(hdr_uncollapsed.right_items[0].system_image.as_deref(), Some("star"));

    let tabbar_rec = scene
        .records
        .iter()
        .find_map(|r| match &r.content {
            PaintContent::TabBar(tb) => Some(tb.clone()),
            _ => None,
        })
        .expect("tabbar paint record");
    assert_eq!(tabbar_rec.items.len(), 2);
    assert!(tabbar_rec.items.iter().all(|it| it.icon_path.is_some()));

    // 6. Scroll doc -> header collapses & scrolled `.stage` pointerdown reports pageY > clientY & locks scroll
    assert!(host.handle_scroll(10.0, 120.0, 0.0, 40.0));
    let scene_scrolled = host.build_scene(320.0, 480.0, 2.0);
    let hdr_collapsed = scene_scrolled
        .records
        .iter()
        .find_map(|r| match &r.content {
            PaintContent::Header(h) => Some(h.clone()),
            _ => None,
        })
        .expect("scrolled header");
    assert!(hdr_collapsed.collapsed, "largeTitle header should collapse after 40px scroll");

    let stage_rec = scene_scrolled
        .records
        .iter()
        .find(|r| r.bg_argb == 0xFF111827)
        .expect("stage record");
    let sx = stage_rec.bounds.x + 16.0;
    let sy = stage_rec.bounds.y + 16.0;
    assert!(host.handle_pointer_down(sx, sy));
    assert!(
        !host.handle_scroll(sx, sy, 0.0, 30.0),
        "touch-action: none stage must block outer vertical scroll while pressed"
    );
    assert!(host.handle_pointer_up(sx, sy));

    let ptr_log = host
        .logs()
        .iter()
        .rev()
        .find(|(_, m)| m.starts_with("evt:pointerdown:"))
        .expect("pointerdown event log")
        .1
        .clone();
    let ptr_json: serde_json::Value =
        serde_json::from_str(ptr_log.trim_start_matches("evt:pointerdown:")).expect("pointer JSON");
    let client_y = ptr_json["clientY"].as_f64().unwrap_or(0.0);
    let page_y = ptr_json["pageY"].as_f64().unwrap_or(0.0);
    assert!(
        page_y - client_y >= 39.0,
        "expected scrolled pageY ({page_y}) > clientY ({client_y}) by ~40px"
    );

    // 7. Click header right item ("star") and tabbar item ("settings")
    let star_hb = hdr_collapsed.right_items[0].hit_bounds;
    assert!(host.handle_click(star_hb.x + star_hb.w * 0.5, star_hb.y + star_hb.h * 0.5));
    let settings_hb = tabbar_rec.items[1].hit_bounds;
    assert!(host.handle_click(
        settings_hb.x + settings_hb.w * 0.5,
        settings_hb.y + settings_hb.h * 0.5
    ));
    assert!(
        host.logs().iter().any(|(_, m)| m == "evt:headeritem:star"),
        "expected headeritem 'star', logs={:?}",
        host.logs()
    );
    assert!(
        host.logs().iter().any(|(_, m)| m == "evt:tabselect:settings"),
        "expected tabselect 'settings', logs={:?}",
        host.logs()
    );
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
fn gpui_set_environment_toggles_prefers_color_scheme_dark_css_variables() {
    let mut host = BakeDesktopHost::new(360.0, 480.0, 2.0);
    host.load_stylesheet(
        r#"
        :root {
            --bg: #ffffff;
            --fg: #09090b;
            --card: #f4f4f5;
        }
        @media (prefers-color-scheme: dark) {
            :root {
                --bg: #09090b;
                --fg: #fafafa;
                --card: #18181b;
            }
        }
        .page { width: 360px; height: 480px; background-color: var(--bg); }
        .card { width: 320px; height: 80px; background-color: var(--card); border-radius: 12px; }
        .label { font-size: 14px; color: var(--fg); }
        "#,
    );

    let js = format!(
        r#"
        var root = __bn.root();
        var page = __bn.create({div});
        __bn.className(page, "page");
        var card = __bn.create({div});
        __bn.className(card, "card");
        var lbl = __bn.create({span});
        __bn.className(lbl, "label");
        __bn.text(lbl, "Theme Check");
        __bn.insert(card, lbl, null);
        __bn.insert(page, card, null);
        __bn.insert(root, page, null);
        __bn.commit();
        "#,
        div = Tag::Div as u32,
        span = Tag::Span as u32,
    );

    host.set_environment(false, 2.0, false, "en-US");
    host.boot_hermes_and_eval(js.as_bytes(), "theme.js")
        .expect("eval theme");

    let light_scene = host.build_scene(360.0, 480.0, 2.0);
    assert_eq!(host.detect_page_background_argb(), 0xFFFFFFFF);
    assert_eq!(light_scene.records[0].bg_argb, 0xFFFFFFFF);
    assert_eq!(light_scene.records[1].bg_argb, 0xFFF4F4F5);
    assert!(matches!(
        light_scene.records[2].content,
        PaintContent::Text { color_argb: 0xFF09090B, .. }
    ));

    // Toggle to dark mode
    host.set_environment(true, 2.0, false, "en-US");
    let dark_scene = host.build_scene(360.0, 480.0, 2.0);
    assert_eq!(host.detect_page_background_argb(), 0xFF09090B);
    assert_eq!(dark_scene.records[0].bg_argb, 0xFF09090B);
    assert_eq!(dark_scene.records[1].bg_argb, 0xFF18181B);
    assert!(matches!(
        dark_scene.records[2].content,
        PaintContent::Text { color_argb: 0xFFFAFAFA, .. }
    ));

    // Toggle back to light mode
    host.set_environment(false, 2.0, false, "en-US");
    let light_again = host.build_scene(360.0, 480.0, 2.0);
    assert_eq!(light_again.records[0].bg_argb, 0xFFFFFFFF);
    assert_eq!(light_again.records[1].bg_argb, 0xFFF4F4F5);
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
fn gpui_sticky_header_hit_test_while_scrolled_and_scroll_clamp_on_back_navigation() {
    let mut host = BakeDesktopHost::new(380.0, 600.0, 2.0);
    host.load_stylesheet(
        r#"
        .shell { display: flex; flex-direction: column; width: 380px; }
        .hdr {
            position: sticky;
            top: 0px;
            z-index: 10;
            display: flex;
            flex-direction: row;
            align-items: center;
            justify-content: space-between;
            height: 48px;
            width: 380px;
            background-color: #ffffff;
        }
        .nav-btn { width: 32px; height: 32px; display: inline-flex; align-items: center; justify-content: center; }
        .body-short { height: 320px; width: 380px; }
        .body-tall { display: flex; flex-direction: column; width: 380px; }
        .row { height: 90px; width: 380px; background-color: #f4f4f5; }
        "#,
    );

    let js = format!(
        r#"
        var root = __bn.root();
        var shell = __bn.create({div});
        __bn.className(shell, "shell");

        var hdr = __bn.create({header});
        __bn.className(hdr, "hdr");
        __bn.attr(hdr, "data-testid", "sticky-header");

        var backBtn = __bn.create({button});
        __bn.className(backBtn, "nav-btn");
        __bn.attr(backBtn, "data-testid", "back-btn");

        var settingsBtn = __bn.create({button});
        __bn.className(settingsBtn, "nav-btn");
        __bn.attr(settingsBtn, "data-testid", "settings-btn");

        var body = __bn.create({div});
        __bn.className(body, "body-short");

        var title = __bn.create({span});
        __bn.text(title, "VIEW:MAIN");

        var view = "main";
        var rowClicks = 0;
        var rowKeys = {{}};
        __bn.handlers(settingsBtn, {press});
        __bn.handlers(backBtn, {press});
        var settingsKey = __bn.key(settingsBtn);
        var backKey = __bn.key(backBtn);

        function buildRows() {{
            while (body.__kids && body.__kids.length) {{
                var old = body.__kids.pop();
                __bn.remove(body, old);
            }}
            body.__kids = [];
            rowKeys = {{}};
            if (view === "settings") {{
                __bn.className(body, "body-tall");
                for (var i = 0; i < 8; i++) {{
                    var row = __bn.create({button});
                    __bn.className(row, "row");
                    __bn.handlers(row, {press});
                    rowKeys[__bn.key(row)] = true;
                    __bn.insert(body, row, null);
                    body.__kids.push(row);
                }}
            }} else {{
                __bn.className(body, "body-short");
            }}
            __bn.text(title, view === "settings" ? "VIEW:SETTINGS" : "VIEW:MAIN");
            __bn.commit();
        }}

        globalThis.__bnDispatch = function(key, type) {{
            if (type !== "press") return false;
            if (key === settingsKey) {{
                view = "settings";
                console.log("nav:settings");
                buildRows();
                return true;
            }}
            if (key === backKey) {{
                view = "main";
                console.log("nav:main");
                buildRows();
                return true;
            }}
            if (rowKeys[key]) {{
                rowClicks++;
                console.log("row_click:" + rowClicks);
                return true;
            }}
            return false;
        }};

        __bn.insert(hdr, backBtn, null);
        __bn.insert(hdr, title, null);
        __bn.insert(hdr, settingsBtn, null);
        __bn.insert(shell, hdr, null);
        __bn.insert(shell, body, null);
        __bn.insert(root, shell, null);
        buildRows();
        "#,
        div = Tag::Div as u32,
        header = Tag::Header as u32,
        button = Tag::Button as u32,
        span = Tag::Span as u32,
        press = HANDLER_PRESS,
    );

    host.boot_hermes_and_eval(js.as_bytes(), "sticky_back.js")
        .expect("eval sticky_back.js");

    let initial = host.build_scene(380.0, 600.0, 2.0);
    assert!(
        initial
            .records
            .iter()
            .any(|r| matches!(&r.content, PaintContent::Text { text, .. } if text == "VIEW:MAIN")),
        "must start on MAIN"
    );

    // 1. Click Settings button on the right of the header -> switches to tall Settings view
    assert!(host.handle_click(364.0, 24.0), "clicking settings button must fire press");
    let settings_scene = host.build_scene(380.0, 600.0, 2.0);
    assert!(
        settings_scene
            .records
            .iter()
            .any(|r| matches!(&r.content, PaintContent::Text { text, .. } if text == "VIEW:SETTINGS")),
        "must navigate to SETTINGS"
    );

    // 2. Scroll down 120px inside Settings; sticky header must remain pinned at y = 0
    assert!(
        host.handle_scroll(190.0, 300.0, 0.0, 120.0),
        "tall Settings view must scroll down"
    );
    let root_sy = unsafe { (*host.doc.root).scroll_y };
    assert!(root_sy >= 100.0, "expected root scroll_y >= 100, got {root_sy}");

    // Verify bounding_client_rect of sticky header stays at y = 0 when scrolled
    let scrolled_scene = host.build_scene(380.0, 600.0, 2.0);
    let hdr_rec = scrolled_scene
        .records
        .iter()
        .find(|r| r.tag == Tag::Header)
        .expect("sticky header paint record");
    assert!(
        hdr_rec.bounds.y.abs() < 0.5,
        "sticky header must paint pinned at y=0 while scrolled, got {}",
        hdr_rec.bounds.y
    );
    let hdr_rect = unsafe { bake_core::events::bounding_client_rect(hdr_rec.node_ptr as *const _) };
    assert!(
        hdr_rect.y.abs() < 0.5,
        "sticky header bounding_client_rect must stay at y=0 while scrolled, got {}",
        hdr_rect.y
    );

    // 3. Click Back button at (16, 24) while scrolled down:
    // MUST hit sticky Back button (NOT the scrolled settings row underneath!), return to MAIN,
    // AND clamp root.scroll_y back to 0 because MAIN is shorter than the viewport.
    assert!(
        host.handle_click(16.0, 24.0),
        "clicking sticky Back button while scrolled must hit Back button"
    );
    assert!(
        !host.logs().iter().any(|(_, m)| m.starts_with("row_click:")),
        "scrolled row beneath sticky header must NOT intercept click, logs={:?}",
        host.logs()
    );
    let back_scene = host.build_scene(380.0, 600.0, 2.0);
    assert!(
        back_scene
            .records
            .iter()
            .any(|r| matches!(&r.content, PaintContent::Text { text, .. } if text == "VIEW:MAIN")),
        "clicking sticky Back while scrolled must navigate back to MAIN"
    );
    let post_back_sy = unsafe { (*host.doc.root).scroll_y };
    assert!(
        post_back_sy.abs() < 0.5,
        "returning to shorter MAIN view must clamp root scroll_y back to 0, got {post_back_sy}"
    );
}

#[test]
fn gpui_tailwind_v4_pill_radius_ring_border_and_instant_dark_mode_flip() {
    let mut host = BakeDesktopHost::new(380.0, 400.0, 2.0);
    host.load_stylesheet(
        r#"
        :root {
            --surface: #ffffff;
            --ring-color: rgba(0, 0, 0, 0.12);
        }
        @media (prefers-color-scheme: dark) {
            :root {
                --surface: #18181b;
                --ring-color: rgba(255, 255, 255, 0.15);
            }
        }
        .card {
            width: 340px;
            height: 80px;
            background-color: var(--surface);
            box-shadow: 0 0 0 1px var(--ring-color);
            border-radius: 12px;
            transition: background-color 200ms ease;
        }
        .pill {
            width: 36px;
            height: 20px;
            display: inline-flex;
            align-items: center;
            border-radius: 3.40282e38px;
            background-color: #22c55e;
        }
        .thumb {
            width: 16px;
            height: 16px;
            border-radius: 3.40282e38px;
            background-color: #ffffff;
        }
        "#,
    );

    let js = format!(
        r#"
        var root = __bn.root();
        var card = __bn.create({div});
        __bn.className(card, "card");
        var pill = __bn.create({button});
        __bn.className(pill, "pill");
        var thumb = __bn.create({span});
        __bn.className(thumb, "thumb");
        __bn.insert(pill, thumb, null);
        __bn.insert(card, pill, null);
        __bn.insert(root, card, null);
        __bn.commit();
        "#,
        div = Tag::Div as u32,
        button = Tag::Button as u32,
        span = Tag::Span as u32,
    );

    host.set_environment(false, 2.0, false, "en-US");
    host.boot_hermes_and_eval(js.as_bytes(), "tw_v4.js")
        .expect("eval tw_v4.js");

    let light = host.build_scene(380.0, 400.0, 2.0);
    let card_rec = &light.records[0];
    let pill_rec = &light.records[1];
    let thumb_rec = &light.records[2];

    // 1. Tailwind v4 ring-1 box-shadow extracts 1px outer ring (border_is_ring = true, no padding_box inset)
    assert!(
        card_rec.border_widths.iter().all(|&w| (w - 1.0).abs() < 0.01),
        "ring-1 must extract 1px border widths, got {:?}",
        card_rec.border_widths
    );
    assert!(card_rec.border_is_ring, "ring-1 must set border_is_ring so GPUI paints it outside bounds");
    assert!(card_rec.padding_box([12.0; 4]).is_none(), "outer ring must not inset padding_box");
    assert_ne!(card_rec.uniform_border_color().unwrap_or(0), 0, "ring-1 must extract non-zero border color");

    // 2. Tailwind v4 rounded-full (3.40282e38px) clamps from f32::MAX to finite <= 9999px
    assert!(
        pill_rec.radius.iter().all(|&r| r.is_finite() && r > 0.0 && r <= 9999.5),
        "pill rounded-full must clamp to finite <= 9999px, got {:?}",
        pill_rec.radius
    );
    assert!(
        thumb_rec.radius.iter().all(|&r| r.is_finite() && r > 0.0 && r <= 9999.5),
        "thumb rounded-full must clamp to finite <= 9999px, got {:?}",
        thumb_rec.radius
    );

    // 3. Switch thumb is vertically centered inside 20px-tall inline-flex button
    let thumb_cy = thumb_rec.bounds.y + thumb_rec.bounds.h * 0.5;
    let pill_cy = pill_rec.bounds.y + pill_rec.bounds.h * 0.5;
    assert!(
        (thumb_cy - pill_cy).abs() < 1.5,
        "thumb center ({thumb_cy}) must align with pill center ({pill_cy})"
    );

    // 4. Switching OS theme must update bg immediately even with CSS transition
    host.set_environment(true, 2.0, false, "en-US");
    let dark = host.build_scene(380.0, 400.0, 2.0);
    assert_eq!(
        dark.records[0].bg_argb, 0xFF18181B,
        "dark mode flip must commit final surface color immediately without transition lag"
    );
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
fn gpui_visibility_transitions_deduplicate_and_flush_after_boot() {
    let mut host = BakeDesktopHost::new(400.0, 300.0, 2.0);
    // Queue a pre-boot hidden transition; should flush right after Hermes evaluates the bundle
    host.set_visibility(false);
    // Duplicate pre-boot false must be ignored
    host.set_visibility(false);

    let js = r#"
        globalThis.__visEvents = [];
        globalThis.__bnHostEvent = function(name, payload) {
            if (name === "__bakeVisibility") {
                globalThis.__visEvents.push(payload);
                console.log("vis:" + payload + ":" + globalThis.__visEvents.length);
            }
        };
    "#;
    host.boot_hermes_and_eval(js.as_bytes(), "visibility.js")
        .expect("eval visibility");

    assert!(
        host.logs().iter().any(|(_, m)| m == "vis:hidden:1"),
        "expected pre-boot hidden event flushed after boot, logs={:?}",
        host.logs()
    );

    // Duplicate false is deduplicated
    host.set_visibility(false);
    assert!(
        !host.logs().iter().any(|(_, m)| m.ends_with(":2")),
        "duplicate set_visibility(false) must not re-fire, logs={:?}",
        host.logs()
    );

    // Transition to visible fires once
    host.set_visibility(true);
    host.set_visibility(true);
    assert!(host.logs().iter().any(|(_, m)| m == "vis:visible:2"));
    assert!(!host.logs().iter().any(|(_, m)| m.ends_with(":3")));

    // Thread-safe DesktopHostHandle::set_visibility transitions back to hidden once
    let handle = host.host_handle();
    handle.set_visibility(false);
    handle.set_visibility(false);
    let (processed, quit) = host.drain_host_commands();
    assert!(!quit);
    assert_eq!(processed, 1);
    assert!(host.logs().iter().any(|(_, m)| m == "vis:hidden:3"));
    assert!(!host.logs().iter().any(|(_, m)| m.ends_with(":4")));
}

#[test]
fn gpui_visual_viewport_and_keyboard_prevent_default_and_keyup() {
    let mut host = BakeDesktopHost::new(400.0, 300.0, 2.0);

    let js = format!(
        r#"
        globalThis.__vvLogs = [];
        globalThis.__bnHostEvent = function(name, payload) {{
            if (name === "__bakeVisualViewport") {{
                globalThis.__vvLogs.push(payload);
                console.log("vv:" + payload.width + "x" + payload.height + "@" + payload.scale);
            }}
        }};

        var root = __bn.root();
        var inp = __bn.create({input});
        __bn.style(inp, {w}, 200, 0);
        __bn.style(inp, {h}, 36, 0);
        __bn.attr(inp, "value", "ab");
        __bn.insert(root, inp, null);
        __bn.commit();

        var inpKey = __bn.key(inp);
        globalThis.__blockKeys = {{ x: true, Backspace: true, Enter: true }};
        globalThis.__bnDispatch = function(key, type, payload, extra) {{
            if (key !== inpKey) return 0;
            if (type === "keydown") {{
                var ev = extra;
                console.log("kd:" + ev.key + "|" + ev.code + "|" + ev.keyCode + "|" + ev.isComposing);
                if (globalThis.__blockKeys[ev.key]) {{
                    return 3; // handled (1) | defaultPrevented (2)
                }}
                return 1;
            }}
            if (type === "keyup") {{
                var evu = extra;
                console.log("ku:" + evu.key + "|" + evu.code + "|" + evu.keyCode + "|" + evu.isComposing);
                return 1;
            }}
            if (type === "input") {{
                console.log("inp:" + extra);
                return 1;
            }}
            if (type === "press") {{
                console.log("enter_press");
                return 1;
            }}
            return 0;
        }};
        "#,
        input = Tag::TextInput as u32,
        w = StyleKey::Width as u32,
        h = StyleKey::Height as u32,
    );

    host.boot_hermes_and_eval(js.as_bytes(), "vv_keys.js")
        .expect("eval vv_keys");

    // 1. Initial boot emits __bakeVisualViewport with scale: 1
    assert!(
        host.logs().iter().any(|(_, m)| m == "vv:400x300@1"),
        "expected initial __bakeVisualViewport, logs={:?}",
        host.logs()
    );

    // 2. set_viewport emits updated __bakeVisualViewport with scale: 1
    host.set_viewport(640.0, 480.0, 2.0);
    assert!(
        host.logs().iter().any(|(_, m)| m == "vv:640x480@1"),
        "expected resized __bakeVisualViewport, logs={:?}",
        host.logs()
    );

    // 3. Focus input by clicking inside it
    let _ = host.build_scene(640.0, 480.0, 2.0);
    host.handle_click(50.0, 18.0);
    assert!(!host.doc.input.focused.is_null(), "input should be focused");

    // 4. Allowed printable key 'c' dispatches keydown + mutates value to "abc" + keyup fires
    assert!(host.handle_key_down_with_char("c", false, Some("c")));
    assert!(host.handle_key_up("c", Some("c")));
    assert!(host.logs().iter().any(|(_, m)| m == "kd:c|KeyC|67|false"));
    assert!(host.logs().iter().any(|(_, m)| m == "inp:abc"));
    assert!(host.logs().iter().any(|(_, m)| m == "ku:c|KeyC|67|false"));

    // 5. Prevented keys ('x', Backspace, Enter) fire keydown but MUST NOT mutate text or press
    assert!(host.handle_key_down_with_char("x", false, Some("x")));
    assert!(host.handle_key_down_with_char("backspace", false, None));
    assert!(host.handle_key_down_with_char("enter", false, None));
    let val = unsafe {
        (*host.doc.input.focused)
            .control
            .as_ref()
            .map(|c| c.value.clone())
            .unwrap_or_default()
    };
    assert_eq!(val, "abc", "preventDefault() must block printable char and Backspace mutations");
    assert!(
        !host.logs().iter().any(|(_, m)| m == "enter_press"),
        "preventDefault() on Enter must block default press action"
    );
    assert!(host.logs().iter().any(|(_, m)| m == "kd:x|KeyX|88|false"));
    assert!(host.logs().iter().any(|(_, m)| m == "kd:Backspace|Backspace|8|false"));
    assert!(host.logs().iter().any(|(_, m)| m == "kd:Enter|Enter|13|false"));
}

#[test]
fn gpui_modal_dialog_backdrop_inert_blocking_closerequest_and_open_sheet() {
    let mut host = BakeDesktopHost::new(400.0, 500.0, 2.0);
    host.load_stylesheet(
        r#"
        .page { width: 400px; height: 900px; background-color: #ffffff; }
        .bg-btn { width: 120px; height: 40px; background-color: #e4e4e7; }
        dialog.my-modal { width: 200px; height: 120px; background-color: #ffffff; }
        dialog.my-modal::backdrop { background-color: rgba(0, 0, 0, 0.5); }
        .modal-btn { width: 80px; height: 32px; background-color: #2563eb; }
        dialog.my-sheet { width: 220px; height: 100px; background-color: #fafafa; }
        "#,
    );

    let js = format!(
        r#"
        var root = __bn.root();
        var page = __bn.create({div});
        __bn.className(page, "page");

        var bgBtn = __bn.create({button});
        __bn.className(bgBtn, "bg-btn");
        __bn.handlers(bgBtn, {press});
        __bn.insert(page, bgBtn, null);

        var dlg = __bn.create({dialog});
        __bn.className(dlg, "my-modal");
        var modalBtn = __bn.create({button});
        __bn.className(modalBtn, "modal-btn");
        __bn.handlers(modalBtn, {press});
        __bn.insert(dlg, modalBtn, null);
        __bn.insert(page, dlg, null);

        var sheet = __bn.create({dialog});
        __bn.className(sheet, "my-sheet");
        __bn.insert(page, sheet, null);

        __bn.insert(root, page, null);

        var bgKey = __bn.key(bgBtn);
        var modalBtnKey = __bn.key(modalBtn);
        var sheetKey = __bn.key(sheet);
        var cancelBlocked = true;

        globalThis.__openModal = function() {{
            __bn.attr(dlg, "open", "");
            __bn.showModal(dlg);
            __bn.commit();
        }};
        globalThis.__openSheet = function() {{
            __bn.attr(sheet, "open", "");
            __bn.commit();
        }};

        globalThis.__bnDispatch = function(key, type) {{
            if (type === "closerequest") {{
                if (cancelBlocked) {{
                    cancelBlocked = false;
                    console.log("cancel:prevented");
                    return 1; // consumed, modal stays open!
                }}
                console.log("cancel:closed");
                __bn.hideOverlay(dlg);
                __bn.attr(dlg, "open", null);
                __bn.commit();
                return 1;
            }}
            if (type === "press" && key === bgKey) {{
                console.log("bg_clicked");
                return 1;
            }}
            if (type === "press" && key === modalBtnKey) {{
                console.log("modal_btn_clicked");
                return 1;
            }}
            if (type === "dismiss" && key === sheetKey) {{
                console.log("sheet_dismissed");
                return 1;
            }}
            return 0;
        }};

        globalThis.__openModal();
        "#,
        div = Tag::Div as u32,
        button = Tag::Button as u32,
        dialog = Tag::Dialog as u32,
        press = HANDLER_PRESS,
    );

    host.boot_hermes_and_eval(js.as_bytes(), "modal_dialog.js")
        .expect("eval modal_dialog");

    // 1. showModal() sets has_modal() and root_scroll_locked()
    assert!(host.doc.has_modal(), "dialog.showModal() must set has_modal()");
    assert!(unsafe { host.doc.root_scroll_locked() }, "modal must lock root scroll");

    // 2. Full-window modal scene paints ::backdrop (rgba(0,0,0,0.5) => 0x80000000) BEFORE dialog
    let modal_scene = host.build_modal_scene(400.0, 534.0);
    let backdrop_idx = modal_scene
        .records
        .iter()
        .position(|r| r.bg_argb == 0x8000_0000 && r.bounds.w == 400.0 && r.bounds.h == 534.0)
        .expect("expected full-window ::backdrop quad in modal scene");
    let dialog_idx = modal_scene
        .records
        .iter()
        .position(|r| r.tag == Tag::Dialog)
        .expect("expected Dialog record in modal scene");
    assert!(
        backdrop_idx < dialog_idx,
        "::backdrop must paint before dialog box"
    );

    // Split page scene omits modal when rendered separately above titlebar
    let page_only = host.build_scene_split(400.0, 500.0, 2.0, false);
    assert!(
        !page_only.records.iter().any(|r| r.tag == Tag::Dialog),
        "split page scene must omit modal dialog"
    );

    // 3. Clicking on inert background button / ::backdrop (top-left 10, 10) must NOT fire bg_clicked
    //    and must NOT light-dismiss the modal
    let _ = host.handle_click(10.0, 10.0);
    assert!(
        !host.logs().iter().any(|(_, m)| m == "bg_clicked"),
        "inert page behind modal must not receive clicks, logs={:?}",
        host.logs()
    );
    assert!(host.doc.has_modal(), "clicking ::backdrop must NOT light-dismiss modal");

    // 4. Scrolling behind modal must NOT scroll document root
    assert!(!host.handle_scroll(10.0, 10.0, 0.0, 120.0));
    assert_eq!(unsafe { (*host.doc.root).scroll_y }, 0.0);

    // 5. Clicking the button INSIDE the modal fires modal_btn_clicked
    let btn_rec = modal_scene
        .records
        .iter()
        .find(|r| r.tag == Tag::Button)
        .expect("modal button record");
    assert!(host.handle_click(
        btn_rec.bounds.x + btn_rec.bounds.w * 0.5,
        btn_rec.bounds.y + btn_rec.bounds.h * 0.5
    ));
    assert!(
        host.logs().iter().any(|(_, m)| m == "modal_btn_clicked"),
        "button inside modal must receive click, logs={:?}",
        host.logs()
    );

    // 6. First Escape dispatches closerequest -> onCancel calls preventDefault() -> modal stays open
    assert!(host.handle_key_down("escape", false));
    assert!(host.logs().iter().any(|(_, m)| m == "cancel:prevented"));
    assert!(host.doc.has_modal(), "preventDefault() on cancel must keep modal open");

    // 7. Second Escape dispatches closerequest -> JS closes modal
    assert!(host.handle_key_down("escape", false));
    assert!(host.logs().iter().any(|(_, m)| m == "cancel:closed"));
    assert!(!host.doc.has_modal(), "second Escape must close modal");
    host.doc.clear_modal_viewport();

    // 8. Non-modal `<dialog open>` renders as a sheet with soft dim (0x33000000) and click-outside dismiss
    let sheet_node = unsafe {
        let page = (&(*host.doc.root).children)[0];
        (&(*page).children)[2]
    };
    unsafe { host.doc.set_attr(sheet_node, "open", Some("")) };
    let sheet_scene = host.build_scene(400.0, 500.0, 2.0);
    assert!(!host.doc.has_modal());
    assert!(
        sheet_scene.records.iter().any(|r| r.bg_argb == 0x3300_0000),
        "non-modal <dialog open> sheet should paint soft backdrop dim"
    );
    // Click outside centered 220x100 sheet (top-left corner 5, 5) -> dismisses sheet
    assert!(host.handle_click(5.0, 5.0));
    assert!(
        host.logs().iter().any(|(_, m)| m == "sheet_dismissed"),
        "clicking outside <dialog open> sheet must dismiss it, logs={:?}",
        host.logs()
    );
    assert!(
        unsafe { (*sheet_node).get_attr("open").is_none() },
        "dismissed sheet must clear open attribute"
    );
}

/// The desktop window paints a modal top layer over its whole window, titlebar included, so the
/// modal is laid out against the window (1024x802) while the page below the 34px titlebar keeps
/// its own viewport (1024x768). A `position: fixed` modal (the dev error overlay:
/// `inset: 0; height: 100%` with an action bar at its bottom) was clipped to the page viewport:
/// its bottom 34px, the action bar, never painted (Windows dogfood, #69).
#[test]
fn gpui_fixed_modal_paints_to_the_bottom_of_the_window() {
    let mut host = BakeDesktopHost::new(1024.0, 768.0, 1.0);
    host.load_stylesheet(
        r#"
        dialog.full { position: fixed; inset: 0; width: 100%; height: 100%; max-width: none; max-height: none;
          box-sizing: border-box; margin: 0; border: none; padding: 0; display: flex; flex-direction: column; }
        .body { flex: 1; min-height: 0; }
        .dock { display: flex; flex-shrink: 0; padding: 10px 14px; }
        .dock-btn { flex: 1; min-height: 44px; background-color: #23201e; }
        "#,
    );
    let js = format!(
        r#"
        var dlg = __bn.create({dialog});
        __bn.className(dlg, "full");
        var body = __bn.create({div});
        __bn.className(body, "body");
        var dock = __bn.create({div});
        __bn.className(dock, "dock");
        var btn = __bn.create({button});
        __bn.className(btn, "dock-btn");
        __bn.handlers(btn, {press});
        __bn.insert(dock, btn, null);
        __bn.insert(dlg, body, null);
        __bn.insert(dlg, dock, null);
        __bn.insert(__bn.root(), dlg, null);
        var btnKey = __bn.key(btn);
        globalThis.__bnDispatch = function(key, type) {{
            if (type === "press" && key === btnKey) {{ console.log("dock_pressed"); return 1; }}
            return 0;
        }};
        __bn.showModal(dlg);
        __bn.commit();
        "#,
        div = Tag::Div as u32,
        button = Tag::Button as u32,
        dialog = Tag::Dialog as u32,
        press = HANDLER_PRESS,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "fixed_modal.js")
        .expect("eval fixed_modal");
    host.build_scene_split(1024.0, 768.0, 1.0, false);
    let scene = host.build_modal_scene(1024.0, 802.0);

    let visible = |r: &bake_host_gpui::PaintRecord| {
        [r.clip_rect, r.content_clip].into_iter().flatten().fold(r.bounds, |b, c| {
            let x = b.x.max(c.x);
            let y = b.y.max(c.y);
            bake_core::style::Frame { x, y, w: (b.x + b.w).min(c.x + c.w) - x, h: (b.y + b.h).min(c.y + c.h) - y }
        })
    };
    let dialog = scene.records.iter().find(|r| r.tag == Tag::Dialog).expect("dialog record");
    assert_eq!((dialog.bounds.y, dialog.bounds.h), (0.0, 802.0), "{:?}", dialog.bounds);
    assert_eq!(visible(dialog).h, 802.0, "dialog clipped: {:?} clip {:?}", dialog.bounds, dialog.clip_rect);
    let btn = scene.records.iter().find(|r| r.tag == Tag::Button).expect("dock button record");
    assert_eq!(btn.bounds.y + btn.bounds.h, 802.0 - 10.0, "{:?}", btn.bounds);
    assert_eq!(visible(btn), btn.bounds, "dock button clipped by {:?}", btn.clip_rect);

    // The part the page viewport would have cut off still takes clicks.
    assert!(host.handle_click(512.0, 802.0 - 14.0));
    assert!(host.logs().iter().any(|(_, m)| m == "dock_pressed"), "logs={:?}", host.logs());
}

/// The modal layer covers the whole window, title bar included, but the title bar keeps its window
/// controls (Windows paints its min / max / close there, macOS its traffic lights). A full-window
/// modal that pads by `env(safe-area-inset-top)` (the dev error modal) must start its content below
/// the title bar, as an iOS modal starts below the status bar. With insets of 0 the error modal's
/// top bar sat under the controls, and on Windows it painted over them (Windows dogfood 0.8.1).
#[test]
fn gpui_full_window_modal_keeps_clear_of_the_title_bar() {
    use bake_host_gpui::{TITLEBAR_HEIGHT, desktop_modal_insets};
    assert_eq!(desktop_modal_insets(false), [0.0; 4], "a frameless window has no title bar to keep clear of");

    let mut host = BakeDesktopHost::new(1024.0, 768.0, 1.0);
    host.load_stylesheet(
        r#"
        dialog.full { position: fixed; inset: 0; width: 100%; height: 100%; max-width: none; max-height: none;
          box-sizing: border-box; margin: 0; border: none; display: flex; flex-direction: column;
          padding-top: env(safe-area-inset-top, 0px); }
        .topbar { height: 30px; flex-shrink: 0; background-color: #151413; }
        "#,
    );
    let js = format!(
        r#"
        var dlg = __bn.create({dialog});
        __bn.className(dlg, "full");
        var bar = __bn.create({div});
        __bn.className(bar, "topbar");
        __bn.insert(dlg, bar, null);
        __bn.insert(__bn.root(), dlg, null);
        __bn.showModal(dlg);
        __bn.commit();
        "#,
        div = Tag::Div as u32,
        dialog = Tag::Dialog as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "titlebar_modal.js")
        .expect("eval titlebar_modal");
    // What the desktop window does for a window with a title bar.
    host.set_modal_insets(desktop_modal_insets(true));
    host.build_scene_split(1024.0, 768.0, 1.0, false);
    let scene = host.build_modal_scene(1024.0, 768.0 + TITLEBAR_HEIGHT);

    let dialog = scene.records.iter().find(|r| r.tag == Tag::Dialog).expect("dialog record");
    assert_eq!((dialog.bounds.y, dialog.bounds.h), (0.0, 768.0 + TITLEBAR_HEIGHT), "the modal still covers the window: {:?}", dialog.bounds);
    let bar = scene
        .records
        .iter()
        .find(|r| r.tag == Tag::Div && r.bounds.h == 30.0)
        .expect("top bar record");
    assert_eq!(bar.bounds.y, TITLEBAR_HEIGHT, "the top bar starts below the title bar: {:?}", bar.bounds);
}

/// App CSS in the form `bake build` emits it: cascade layers lowered to ID specificity
/// (`:not(#_#_#_)`), so a reset outranks any class selector. It reaches the dev overlay through
/// every channel: a reset of what the overlay declares, inherited text properties set on the
/// page, and properties the overlay never declares.
const HOSTILE_APP_CSS: &str = r#"
*:not(#_#_#_), :not(#_#_#_)::before, :not(#_#_#_)::after, :not(#_#_#_)::backdrop {
  box-sizing: content-box; margin: 7px; padding: 0; border: 0 solid; border-color: #ff00ff;
}
html:not(#_#_#_), body:not(#_#_#_) {
  line-height: 1.5; color: #00ff00; letter-spacing: 0.2em; text-transform: uppercase;
  font-size: 20px; font-family: serif; font-weight: 900; text-align: center; white-space: nowrap;
}
div:not(#_#_#_#_#_#_), span:not(#_#_#_#_#_#_), button:not(#_#_#_#_#_#_) {
  background-color: #0000ff; border-radius: 0; gap: 40px; opacity: 0.5; min-height: 60px;
}
dialog:not(#_#_#_#_#_#_) { max-width: 50%; max-height: 50%; inset: 40px; background-color: #ffffff; }
.app:not(#_#_#_#_#_#_) { padding: 30px; }
"#;

/// What the dev overlay looks like: each node's class, frame and computed style, and each modal
/// paint record's box, background and border, with `app_css` loaded before it.
fn render_dev_overlay(app_css: &str) -> (Vec<String>, f32) {
    use bake_core::node::Node;
    use bake_host_gpui::{TITLEBAR_HEIGHT, desktop_modal_insets};
    let overlay = include_str!("../../../../../packages/core/src/dev-overlay.js");
    let mut host = BakeDesktopHost::new(1024.0, 768.0, 1.0);
    if !app_css.is_empty() {
        host.load_stylesheet(app_css);
    }
    let js = format!(
        r#"
        var app = __bn.create({div});
        __bn.className(app, "app");
        __bn.insert(__bn.root(), app, null);
        __bn.commit();
        {overlay}
        __bakeDevOverlay.show({{
          kind: 'runtime', title: 'Error: boom', message: 'boom from the button', target: 'macos', build: 3,
          hint: 'Check the handler.',
          codeFrame: {{ file: 'src/App.tsx', line: 3, column: 9, lines: [
            {{ line: 2, text: 'function onClick() {{', highlight: false, tokens: [{{ t: 'kw', v: 'function' }}, {{ t: 'pl', v: ' onClick() {{' }}] }},
            {{ line: 3, text: '  throw new Error("boom")', highlight: true }},
          ] }},
          frames: [
            {{ functionName: 'onClick', file: 'src/App.tsx', line: 3, column: 9, isApp: true }},
            {{ functionName: 'dispatch', file: 'node_modules/react-dom.js', line: 1, column: 1, isApp: false }},
          ],
        }});
        "#,
        div = Tag::Div as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "dev_overlay.js").expect("eval dev-overlay.js");
    host.set_modal_insets(desktop_modal_insets(true));
    host.build_scene_split(1024.0, 768.0, 1.0, false);
    let scene = host.build_modal_scene(1024.0, 768.0 + TITLEBAR_HEIGHT);

    unsafe fn walk(n: *mut Node, depth: usize, out: &mut Vec<String>, topbar: &mut usize) {
        let node = unsafe { &*n };
        if node.classes.iter().any(|c| c == "bake-err-topbar") {
            *topbar = n as usize;
        }
        let family = node.css_computed.as_ref().map(|c| c.font_family.join(","));
        out.push(format!(
            "{}{:?}.{} {:?} {:?} family={family:?} {:?}",
            "  ".repeat(depth),
            node.kind,
            node.classes.join("."),
            node.text.as_deref().unwrap_or(""),
            node.applied.frame,
            node.computed,
        ));
        for &c in &node.children {
            unsafe { walk(c, depth + 1, out, topbar) };
        }
    }
    let dialog = unsafe { (*host.doc.root).children.iter().copied().find(|&c| (*c).kind == Tag::Dialog) }
        .expect("the overlay mounts a dialog in the root");
    let mut out = Vec::new();
    let mut topbar = 0;
    unsafe { walk(dialog, 0, &mut out, &mut topbar) };
    let mut topbar_y = f32::NAN;
    for r in &scene.records {
        if r.node_ptr == topbar {
            topbar_y = r.bounds.y;
        }
        out.push(format!(
            "paint {:?} {:?} bg={:08x} radius={:?} border={:?}/{:?}/{} opacity={}",
            r.tag, r.bounds, r.bg_argb, r.radius, r.border_widths, r.border_colors, r.border_style, r.opacity,
        ));
    }
    (out, topbar_y)
}

#[test]
fn gpui_dev_overlay_looks_the_same_whatever_css_the_app_ships() {
    use bake_host_gpui::TITLEBAR_HEIGHT;
    let (bare, bare_topbar_y) = render_dev_overlay("");
    let (styled, styled_topbar_y) = render_dev_overlay(HOSTILE_APP_CSS);
    // Clear of the title bar (#122), in both.
    assert_eq!(bare_topbar_y, TITLEBAR_HEIGHT, "the top bar starts below the title bar");
    assert_eq!(styled_topbar_y, bare_topbar_y, "the app's CSS moves the top bar");
    assert!(bare.iter().any(|l| l.contains("bake-err-topbar")), "the overlay rendered: {bare:#?}");
    for (i, (b, s)) in bare.iter().zip(&styled).enumerate() {
        assert_eq!(s, b, "line {i} of the overlay changes under the app's CSS");
    }
    assert_eq!(styled.len(), bare.len(), "the app's CSS changes the overlay's nodes or paint records");
}

#[test]
fn gpui_inner_scroller_sticky_bottom_and_z_order() {
    let mut host = BakeDesktopHost::new(400.0, 800.0, 2.0);
    unsafe {
        host.doc.load_stylesheet(
            r#"
            .scroller {
              width: 320px;
              height: 160px;
              overflow-y: auto;
              background-color: #ffffff;
            }
            .sticky-hdr {
              position: sticky;
              top: 0px;
              height: 28px;
              background-color: #112233;
            }
            .row {
              height: 40px;
              background-color: #dddddd;
            }
            .sticky-foot {
              position: sticky;
              bottom: 0px;
              height: 24px;
              background-color: #445566;
            }
            "#,
        );

        let scroller = host.doc.create_node(Tag::Div);
        host.doc.set_class_list(scroller, "scroller");

        let hdr = host.doc.create_node(Tag::Div);
        host.doc.set_class_list(hdr, "sticky-hdr");
        host.doc.insert_node(scroller, hdr, std::ptr::null_mut());

        let mut rows = Vec::new();
        for _ in 0..6 {
            let row = host.doc.create_node(Tag::Div);
            host.doc.set_class_list(row, "row");
            host.doc.insert_node(scroller, row, std::ptr::null_mut());
            rows.push(row);
        }

        let foot = host.doc.create_node(Tag::Div);
        host.doc.set_class_list(foot, "sticky-foot");
        host.doc.insert_node(scroller, foot, std::ptr::null_mut());

        host.doc.insert_node(host.doc.root, scroller, std::ptr::null_mut());
        host.doc.commit(400.0, 800.0);

        let scroller_ptr = scroller as usize;
        let hdr_ptr = hdr as usize;
        let foot_ptr = foot as usize;
        let last_row_ptr = *rows.last().unwrap() as usize;

        // 1. At scroll_y = 0 inside 160px scroller (within 800px window):
        //    `.sticky-foot` (bottom: 0, h=24) must stick to inner scroller bottom (y = 160 - 24 = 136),
        //    NOT the 800px outer viewport!
        let scene0 = host.build_scene(400.0, 800.0, 2.0);
        let scroller_rec = scene0
            .records
            .iter()
            .find(|r| r.node_ptr == scroller_ptr)
            .expect("scroller record");
        let foot_rec0 = scene0
            .records
            .iter()
            .find(|r| r.node_ptr == foot_ptr)
            .expect("sticky-foot record at scroll=0");
        assert!(
            (foot_rec0.bounds.y - (scroller_rec.bounds.y + 136.0)).abs() < 0.5,
            "sticky bottom:0 must pin to inner scroller bottom (expected {}, got {})",
            scroller_rec.bounds.y + 136.0,
            foot_rec0.bounds.y
        );

        // 2. Sticky header (z-index: 0, first DOM child) paints AFTER later non-sticky flow rows
        let hdr_idx0 = scene0
            .records
            .iter()
            .position(|r| r.node_ptr == hdr_ptr)
            .expect("sticky-hdr idx");
        let last_row_idx0 = scene0
            .records
            .iter()
            .position(|r| r.node_ptr == last_row_ptr)
            .expect("last visible row idx");
        assert!(
            hdr_idx0 > last_row_idx0,
            "sticky header (idx {hdr_idx0}) must paint above later flow siblings (idx {last_row_idx0})"
        );

        // 3. Scroll inner scroller down by 60px -> hdr sticks to top (y=0), foot stays pinned at bottom (y=136)
        (*scroller).scroll_y = 60.0;
        let scene60 = host.build_scene(400.0, 800.0, 2.0);
        let hdr_rec60 = scene60
            .records
            .iter()
            .find(|r| r.node_ptr == hdr_ptr)
            .expect("sticky-hdr at scroll=60");
        let foot_rec60 = scene60
            .records
            .iter()
            .find(|r| r.node_ptr == foot_ptr)
            .expect("sticky-foot at scroll=60");
        assert!(
            (hdr_rec60.bounds.y - scroller_rec.bounds.y).abs() < 0.5,
            "sticky top:0 must remain pinned at scroller top (got {})",
            hdr_rec60.bounds.y
        );
        assert!(
            (foot_rec60.bounds.y - (scroller_rec.bounds.y + 136.0)).abs() < 0.5,
            "sticky bottom:0 must remain pinned at scroller bottom (got {})",
            foot_rec60.bounds.y
        );

        // Both sticky children (hdr & foot) paint above visible flow rows at scroll_y = 60
        let hdr_idx60 = scene60
            .records
            .iter()
            .position(|r| r.node_ptr == hdr_ptr)
            .unwrap();
        let foot_idx60 = scene60
            .records
            .iter()
            .position(|r| r.node_ptr == foot_ptr)
            .unwrap();
        let max_row_idx60 = scene60
            .records
            .iter()
            .enumerate()
            .filter(|(_, r)| rows.iter().any(|&rp| rp as usize == r.node_ptr))
            .map(|(i, _)| i)
            .max()
            .expect("visible rows at scroll=60");
        assert!(
            hdr_idx60 > max_row_idx60 && foot_idx60 > max_row_idx60,
            "sticky children (hdr={hdr_idx60}, foot={foot_idx60}) must paint above rows (max={max_row_idx60})"
        );
    }
}

#[test]
fn gpui_svg_presentational_width_height_yields_to_css_size_rules() {
    let mut host = BakeDesktopHost::new(380.0, 200.0, 2.0);
    host.load_stylesheet(
        r#"
        :root { --spacing: 4px; }
        .row { display: flex; flex-direction: row; gap: 8px; }
        .icon-btn {
            width: 32px;
            height: 32px;
            display: inline-flex;
            align-items: center;
            justify-content: center;
        }
        .\[\&_svg\:not\(\[class\*\=\27 size-\27 \]\)\]\:size-4 svg:not([class*=size-]) {
            width: calc(var(--spacing) * 4);
            height: calc(var(--spacing) * 4);
        }
        .size-4 {
            width: calc(var(--spacing) * 4);
            height: calc(var(--spacing) * 4);
        }
        "#,
    );

    let js = format!(
        r#"
        var root = __bn.root();
        var row = __bn.create({div});
        __bn.className(row, "row");

        // 1. Lucide <Settings /> inside shadcn <Button size="icon"> (`[&_svg:not([class*='size-'])]:size-4`)
        var btn = __bn.create({button});
        __bn.className(btn, "icon-btn [&_svg:not([class*='size-'])]:size-4");
        var gear = __bn.create({svg});
        __bn.className(gear, "lucide lucide-settings");
        __bn.attr(gear, "width", "24");
        __bn.attr(gear, "height", "24");
        __bn.customPayload(gear, '<svg width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/></svg>');
        __bn.insert(btn, gear, null);

        // 2. Lucide <Check className="size-4" /> with explicit CSS class overriding width="24"
        var check = __bn.create({svg});
        __bn.className(check, "lucide lucide-check size-4");
        __bn.attr(check, "width", "24");
        __bn.attr(check, "height", "24");
        __bn.customPayload(check, '<svg width="24" height="24" viewBox="0 0 24 24"><path d="M5 12l5 5L20 7"/></svg>');

        // 3. Plain <svg width="24" height="24"> with no CSS sizing -> keeps 24x24 presentational fallback
        var bare = __bn.create({svg});
        __bn.attr(bare, "width", "24");
        __bn.attr(bare, "height", "24");
        __bn.customPayload(bare, '<svg width="24" height="24" viewBox="0 0 24 24"><rect width="24" height="24"/></svg>');

        __bn.insert(row, btn, null);
        __bn.insert(row, check, null);
        __bn.insert(row, bare, null);
        __bn.insert(root, row, null);
        __bn.commit();
        "#,
        div = Tag::Div as u32,
        button = Tag::Button as u32,
        svg = Tag::Svg as u32,
    );

    host.boot_hermes_and_eval(js.as_bytes(), "svg_size.js")
        .expect("eval svg_size.js");

    let scene = host.build_scene(380.0, 200.0, 2.0);
    let svgs: Vec<_> = scene.records.iter().filter(|r| r.tag == Tag::Svg).collect();
    assert_eq!(svgs.len(), 3, "expected 3 SVG records");

    // 1. Settings gear inside Button: CSS `[&_svg:not([class*='size-'])]:size-4` -> 16x16 (NOT 24x24!)
    assert!(
        (svgs[0].bounds.w - 16.0).abs() < 0.5 && (svgs[0].bounds.h - 16.0).abs() < 0.5,
        "Settings gear SVG inside [&_svg:not([class*='size-'])]:size-4 must be 16x16, got {}x{}",
        svgs[0].bounds.w,
        svgs[0].bounds.h
    );
    // 2. Check icon with `.size-4`: CSS `.size-4` -> 16x16 (NOT 24x24!)
    assert!(
        (svgs[1].bounds.w - 16.0).abs() < 0.5 && (svgs[1].bounds.h - 16.0).abs() < 0.5,
        "Check SVG with .size-4 must be 16x16, got {}x{}",
        svgs[1].bounds.w,
        svgs[1].bounds.h
    );
    // 3. Bare SVG with width="24" height="24": fallback -> 24x24
    assert!(
        (svgs[2].bounds.w - 24.0).abs() < 0.5 && (svgs[2].bounds.h - 24.0).abs() < 0.5,
        "Bare SVG with width/height attrs must fall back to 24x24, got {}x{}",
        svgs[2].bounds.w,
        svgs[2].bounds.h
    );
}

#[test]
fn gpui_shadcn_tw_animate_css_minified_var_enter_animation_plays_smoothly() {
    let mut host = BakeDesktopHost::new(380.0, 400.0, 2.0);
    // Exact minified Tailwind v4 + tw-animate-css pattern emitted by LightningCSS:
    // adjacent `var(...)var(...)` with zero whitespace, and `translate3d(...)scale3d(...)rotate(...)`.
    host.load_stylesheet(
        r#"
        :root { --spacing: 4px; }
        .card { width: 340px; height: 200px; background-color: #18181b; }
        .animate-in {
            animation: enter var(--tw-animation-duration,var(--tw-duration,.15s))var(--tw-ease,ease)var(--tw-animation-delay,0s)var(--tw-animation-iteration-count,1)var(--tw-animation-direction,normal)var(--tw-animation-fill-mode,none);
        }
        .fade-in { --tw-enter-opacity: 0; }
        .slide-in-from-bottom-1 { --tw-enter-translate-y: calc(var(--spacing) * 1); }
        .duration-200 { --tw-duration: 200ms; }
        @keyframes enter {
            0% {
                opacity: var(--tw-enter-opacity,1);
                transform: translate3d(var(--tw-enter-translate-x,0),var(--tw-enter-translate-y,0),0)scale3d(var(--tw-enter-scale,1),var(--tw-enter-scale,1),var(--tw-enter-scale,1))rotate(var(--tw-enter-rotate,0));
            }
        }
        "#,
    );

    let js = format!(
        r#"
        var root = __bn.root();
        var card = __bn.create({div});
        __bn.className(card, "card animate-in fade-in slide-in-from-bottom-1 duration-200");
        __bn.insert(root, card, null);
        __bn.commit();
        "#,
        div = Tag::Div as u32,
    );

    host.boot_hermes_and_eval(js.as_bytes(), "tw_animate.js")
        .expect("eval tw_animate.js");

    assert!(
        host.has_active_motion(),
        "minified tw-animate-css `animate-in` must register an active CSS keyframe animation"
    );

    // Tick at t=0ms -> starts at opacity ~0 and translateY = +4px
    unsafe { host.doc.tick_motion(1000.0) };
    let card_ptr = unsafe { (&(*host.doc.root).children)[0] };
    let op0 = unsafe { (*card_ptr).computed.opacity };
    let ty0 = unsafe { (*card_ptr).computed.transform.ty };
    assert!(op0 < 0.05, "at t=0ms opacity must start near 0, got {op0}");
    assert!((ty0 - 4.0).abs() < 0.5, "at t=0ms translateY must start at ~4px, got {ty0}");

    // Tick at t=100ms (mid-animation of 200ms) -> intermediate opacity and translateY
    unsafe { host.doc.tick_motion(1100.0) };
    let op_mid = unsafe { (*card_ptr).computed.opacity };
    let ty_mid = unsafe { (*card_ptr).computed.transform.ty };
    assert!(
        op_mid > 0.15 && op_mid < 0.95,
        "at t=100ms opacity must interpolate smoothly, got {op_mid}"
    );
    assert!(
        ty_mid > 0.1 && ty_mid < 3.8,
        "at t=100ms translateY must slide smoothly toward 0, got {ty_mid}"
    );

    // Tick at t=250ms (completed) -> settled at opacity=1, translateY=0, no active motion
    unsafe { host.doc.tick_motion(1250.0) };
    let op_end = unsafe { (*card_ptr).computed.opacity };
    let ty_end = unsafe { (*card_ptr).computed.transform.ty };
    assert!((op_end - 1.0).abs() < 0.01, "at t=250ms opacity must settle at 1, got {op_end}");
    assert!(ty_end.abs() < 0.1, "at t=250ms translateY must settle at 0, got {ty_end}");
    assert!(!host.has_active_motion(), "animation must finish after 200ms");

    // Regression guard: animating an SVG's opacity across 20 fade-in frames must rasterize the
    // SVG via `bake_svg` at most ONCE (no per-frame CPU SVG re-parse / re-rasterization stall).
    let mut svg_cache = bake_host_gpui::element::SvgImageCache::default();
    let qr_svg = r##"<svg viewBox="-1 -1 35 35"><path d="M0 0h7v7h-7zM10 0h3v3h-3zM26 0h7v7h-7z" fill="#16171a"/></svg>"##;
    for step in 1..=20 {
        let op = (step as f32) / 20.0;
        assert!(
            svg_cache
                .get_or_rasterize_colored(qr_svg, 136.0, 136.0, 272, 272, 0xFF16171A, op)
                .is_some()
        );
    }
    assert_eq!(
        svg_cache.svg_rasterize_count(),
        1,
        "SVG must be rasterized only once across opacity fade-in frames"
    );
}

#[test]
fn gpui_cursor_focus_mousedown_backspace_modal_tab_trap_and_letter_spacing() {
    use gpui::CursorStyle;

    let css = r#"
        body { cursor: default; }
        .bg-btn { width: 100px; height: 32px; cursor: pointer; }
        .modal { position: fixed; left: 20px; top: 40px; width: 320px; height: 240px; }
        .code-input {
            width: 280px; height: 48px; text-align: center;
            font-size: 24px; letter-spacing: 6px;
        }
        .link { width: 100px; height: 24px; }
        .no-drop { width: 100px; height: 24px; cursor: not-allowed; }
        .action-btn { width: 120px; height: 32px; }
    "#;
    let js = format!(
        r#"
        globalThis.__log = [];
        var root = __bn.root();

        var bgBtn = __bn.create({button});
        __bn.className(bgBtn, "bg-btn");
        __bn.handlers(bgBtn, {press});
        __bn.insert(root, bgBtn, null);

        var modal = __bn.create({div});
        __bn.className(modal, "modal");
        __bn.attr(modal, "role", "alertdialog");
        __bn.attr(modal, "aria-modal", "true");
        __bn.insert(root, modal, null);

        var input = __bn.create({input});
        __bn.className(input, "code-input");
        __bn.attr(input, "placeholder", "000000");
        __bn.attr(input, "aria-label", "Pairing code");
        __bn.insert(modal, input, null);

        var link = __bn.create({a});
        __bn.className(link, "link");
        __bn.attr(link, "href", "https://example.com");
        __bn.insert(modal, link, null);

        var noDrop = __bn.create({div});
        __bn.className(noDrop, "no-drop");
        __bn.insert(modal, noDrop, null);

        var cancelBtn = __bn.create({button});
        __bn.className(cancelBtn, "action-btn");
        __bn.attr(cancelBtn, "aria-label", "Decline");
        __bn.handlers(cancelBtn, {press});
        var cancelTxt = __bn.create({text});
        __bn.text(cancelTxt, "Decline");
        __bn.insert(cancelBtn, cancelTxt, null);
        __bn.insert(modal, cancelBtn, null);

        var approveBtn = __bn.create({button});
        __bn.className(approveBtn, "action-btn");
        __bn.attr(approveBtn, "aria-label", "Approve");
        __bn.attr(approveBtn, "disabled", "true");
        __bn.handlers(approveBtn, {press});
        __bn.insert(modal, approveBtn, null);

        globalThis.__bnDispatch = function(key, type, num, str) {{
            globalThis.__log.push(type + ":" + (str || ""));
            if (type === "keydown" && str) {{
                if (str && str.key === "x") return 3; // handled + preventDefault
                return 1; // handled, NOT preventDefault (e.g. Enter-only listener)
            }}
            return 1;
        }};
        __bn.commit();
        "#,
        button = Tag::Button as u32,
        div = Tag::Div as u32,
        input = Tag::Input as u32,
        a = Tag::A as u32,
        text = Tag::Text as u32,
        press = HANDLER_PRESS,
    );

    let mut host = BakeDesktopHost::new(380.0, 600.0, 2.0);
    host.load_stylesheet(css);
    host.boot_hermes_and_eval(js.as_bytes(), "test-ux.js").expect("eval");
    host.commit_current();

    // 1. Inspect PaintContent::Control for text_align + letter_spacing
    let scene = host.build_scene(380.0, 600.0, 2.0);
    let ctrl = scene
        .records
        .iter()
        .find_map(|r| match &r.content {
            PaintContent::Control {
                text_align,
                letter_spacing,
                ..
            } => Some((r.bounds, *text_align, *letter_spacing)),
            _ => None,
        })
        .expect("input control record");
    assert_eq!(ctrl.1, 1, "text-align: center must propagate to Control");
    assert!(
        (ctrl.2 - 6.0).abs() < 0.1,
        "letter-spacing: 6px must propagate to Control, got {}",
        ctrl.2
    );

    // 2. Cursor style resolution on hover across elements
    let tree = host.a11y_tree().expect("a11y tree");
    let input_node = tree
        .find_by_role("textbox", Some("Pairing code"))
        .into_iter()
        .next()
        .expect("textbox in a11y tree");
    let decline_btn = tree
        .find_by_role("button", Some("Decline"))
        .into_iter()
        .next()
        .expect("Decline button in a11y tree");
    let link_node = tree
        .find_by_role("link", None)
        .into_iter()
        .next()
        .expect("link in a11y tree");

    // Hover input -> IBeam
    host.handle_pointer_move(
        input_node.frame.x + input_node.frame.w * 0.5,
        input_node.frame.y + input_node.frame.h * 0.5,
        false,
    );
    assert_eq!(host.hovered_cursor_style(), CursorStyle::IBeam);

    // Hover link -> PointingHand
    host.handle_pointer_move(
        link_node.frame.x + 10.0,
        link_node.frame.y + 10.0,
        false,
    );
    assert_eq!(host.hovered_cursor_style(), CursorStyle::PointingHand);

    // Hover background button with cursor: pointer -> PointingHand
    host.handle_pointer_move(10.0, 10.0, false);
    assert_eq!(host.hovered_cursor_style(), CursorStyle::PointingHand);

    // Hover .no-drop -> OperationNotAllowed (right below link inside modal)
    host.handle_pointer_move(
        link_node.frame.x + 10.0,
        link_node.frame.y + link_node.frame.h + 10.0,
        false,
    );
    assert_eq!(
        host.hovered_cursor_style(),
        CursorStyle::OperationNotAllowed
    );

    // 3. Focus-on-mousedown (without mouseup) on input
    assert!(!host.focused_is_text_input());
    assert!(host.handle_pointer_down(
        input_node.frame.x + input_node.frame.w * 0.5,
        input_node.frame.y + input_node.frame.h * 0.5,
    ));
    assert!(
        host.focused_is_text_input(),
        "mousedown on <input> must immediately focus it"
    );

    // 4. KeyDownOutcome: printable char with non-preventing onKeyDown must NOT stop propagation
    let out_printable = host.handle_key_down_outcome("1", false, false, false, false, Some("1"), false);
    assert!(
        !out_printable.stop_propagation,
        "printable key without preventDefault must propagate to OS IME"
    );
    assert!(host.ime_replace_text_in_range(None, "1"));
    assert!(host.ime_replace_text_in_range(None, "2"));
    assert!(host.ime_replace_text_in_range(None, "3"));
    assert_eq!(host.focused_text_edit_state().unwrap().0, "123");

    // Prevented printable key MUST stop propagation so OS IME does not insert it
    let out_prevented = host.handle_key_down_outcome("x", false, false, false, false, Some("x"), false);
    assert!(out_prevented.stop_propagation);

    // 5. Backspace deletes all the way to empty and always stops propagation (no OS beep)
    for expected in ["12", "1", "", ""] {
        let out_bs = host.handle_key_down_outcome("backspace", false, false, false, false, None, false);
        assert!(
            out_bs.stop_propagation,
            "Backspace on focused text input must always stop propagation"
        );
        assert_eq!(host.focused_text_edit_state().unwrap().0, expected);
    }

    // 6. Tab inside aria-modal="true" alertdialog traps focus inside modal and skips disabled Approve
    let mut visited_roles = Vec::new();
    for _ in 0..4 {
        let out_tab = host.handle_key_down_outcome("tab", false, false, false, false, None, false);
        assert!(out_tab.stop_propagation);
        let cur_tree = host.a11y_tree().unwrap();
        fn find_focused(n: &bake_host_gpui::DesktopA11yNode) -> Option<(String, String)> {
            if n.focused {
                return Some((n.role.to_owned(), n.label.clone()));
            }
            for c in &n.children {
                if let Some(hit) = find_focused(c) {
                    return Some(hit);
                }
            }
            None
        }
        visited_roles.push(find_focused(&cur_tree));
    }
    // Order inside modal: input -> link -> Decline -> input (Approve is disabled, bgBtn is outside modal)
    assert_eq!(visited_roles[0], Some(("link".to_owned(), String::new())));
    assert_eq!(visited_roles[1], Some(("button".to_owned(), "Decline".to_owned())));
    assert_eq!(visited_roles[2], Some(("textbox".to_owned(), "Pairing code".to_owned())));

    // 7. Clicking child text inside Decline button focuses Decline (does not blur!)
    host.handle_pointer_down(
        decline_btn.frame.x + decline_btn.frame.w * 0.5,
        decline_btn.frame.y + decline_btn.frame.h * 0.5,
    );
    let after_btn_click = host.a11y_tree().unwrap();
    let decline_after = after_btn_click
        .find_by_role("button", Some("Decline"))
        .into_iter()
        .next()
        .unwrap();
    assert!(
        decline_after.focused,
        "mousedown on child text inside <button> must focus the ancestor <button>"
    );

    // 8. DesktopHostHandle::perform_a11y_action routes VoiceOver focus/setValue cleanly
    let handle = host.host_handle();
    handle.perform_a11y_action(input_node.node_key, "setValue", Some("654321".to_owned()));
    let (processed, quit) = host.drain_host_commands();
    assert!(!quit);
    assert!(processed >= 1);
    assert_eq!(host.focused_text_edit_state().unwrap().0, "654321");
}

#[test]
fn gpui_screen_resolution_kv_rules_and_fail_closed() {
    use bake_core::baked::{compute_hbc_identity, encode_baked_from_doc};
    use bake_core::doc::{Doc, HostCallbacks};
    use std::ffi::c_void;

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
        let mut doc = Doc::new(HostCallbacks::default(), 1 as *mut c_void);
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

/// `background-clip: padding-box` (shadcn/ui's bg-clip-padding): the background is painted in
/// the padding box, inset by each side's border width, its corners the outer radius less the
/// border (CSS Backgrounds 3 §3.7, at least 0); border-box keeps the whole box.
#[test]
fn gpui_background_clip_padding_box_insets_the_background_by_the_border() {
    let mut host = BakeDesktopHost::new(320.0, 480.0, 2.0);
    host.load_stylesheet(
        r#"
        .box { width: 100px; height: 40px; border: 4px solid rgb(255 0 0 / 0.5); border-radius: 10px;
               background-color: rgb(0 0 255 / 0.5); }
        .padding { background-clip: padding-box; }
        .small-radius { background-clip: padding-box; border-radius: 3px; }
        .one-side { background-clip: padding-box; border-width: 0 0 2px; border-radius: 0; }
        .gradient { background-clip: padding-box; background-image: linear-gradient(90deg, red, blue); }
        "#,
    );
    let js = format!(
        r#"
        var root = __bn.root();
        ["box", "box padding", "box small-radius", "box one-side", "box gradient"].forEach(function (c) {{
            var n = __bn.create({});
            __bn.className(n, c);
            __bn.insert(root, n, null);
        }});
        __bn.commit();
        "#,
        Tag::Div as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "background_clip.js").expect("eval");
    let scene = host.build_scene(320.0, 480.0, 2.0);
    let rec = |i: usize| &scene.records[i];
    let r = |i: usize| [rec(i).radius[0], rec(i).radius[1], rec(i).radius[2], rec(i).radius[3]];

    // border-box (the initial value): the background fills the border box.
    assert_eq!(rec(0).background_clip, 0);
    assert_eq!(rec(0).padding_box(r(0)), None);
    // padding-box: inset 4px on every side, corners 10 - 4.
    assert_eq!(rec(1).background_clip, 1);
    assert_eq!(rec(1).padding_box(r(1)), Some(([4.0; 4], [[6.0; 2]; 4])));
    // A radius smaller than the border leaves square inner corners.
    assert_eq!(rec(2).padding_box(r(2)), Some(([4.0; 4], [[0.0; 2]; 4])));
    // Only the bottom border insets.
    assert_eq!(rec(3).padding_box(r(3)), Some(([0.0, 0.0, 2.0, 0.0], [[0.0; 2]; 4])));
    // A gradient is clipped the same way.
    assert!(rec(4).gradient.is_active());
    assert_eq!(rec(4).padding_box(r(4)), Some(([4.0; 4], [[6.0; 2]; 4])));

    // Calibration: padding-box without a border fills the whole box.
    let mut bare = rec(1).clone();
    bare.border_widths = [0.0; 4];
    assert_eq!(bare.padding_box(r(1)), None);
}

/// `background-clip: padding-box` reaches the paint record of every view kind that draws a
/// background (one shared painter, `paint_record`): the repro
/// `<span style="border:4px solid transparent;background:red;background-clip:padding-box">x</span>`
/// and one element per kind. Calibration: the same elements without padding-box fill the border box.
#[test]
fn gpui_background_clip_padding_box_on_every_view_kind() {
    let kinds = [
        ("span", Tag::Span),
        ("input", Tag::Input),
        ("textarea", Tag::Textarea),
        ("select", Tag::Select),
        ("img", Tag::Img),
        ("svg", Tag::Svg),
        ("chart", Tag::Chart),
        ("scroll", Tag::ScrollView),
        ("list", Tag::List),
        ("video", Tag::Video),
        ("button", Tag::Button),
    ];
    for clip in ["padding-box", "border-box"] {
        let mut host = BakeDesktopHost::new(320.0, 900.0, 2.0);
        host.load_stylesheet(&format!(
            ".k {{ display: block; width: 40px; height: 40px; border: 4px solid transparent; background: red; background-clip: {clip}; }}"
        ));
        let creates: String = kinds
            .iter()
            .map(|(_, tag)| {
                format!(
                    "var n = __bn.create({}); __bn.className(n, 'k'); __bn.insert(root, n, null);",
                    *tag as u32
                )
            })
            .collect();
        let js = format!("var root = __bn.root(); {creates} __bn.commit();");
        host.boot_hermes_and_eval(js.as_bytes(), "background_clip_kinds.js").expect("eval");
        let scene = host.build_scene(320.0, 900.0, 2.0);
        let red: Vec<_> = scene.records.iter().filter(|r| r.bg_argb == 0xFFFF_0000).collect();
        assert_eq!(red.len(), kinds.len(), "{clip}: one red record per kind, got {}", red.len());
        for (rec, (name, _)) in red.iter().zip(kinds.iter()) {
            let want = (clip == "padding-box").then_some(([4.0; 4], [[0.0; 2]; 4]));
            assert_eq!(rec.padding_box(rec.radius), want, "{name} ({clip})");
        }
    }
}

/// Unequal adjacent borders: Chromium shapes each axis of the padding box's corner on its own
/// (horizontal radius = r - border-left / right, vertical = r - border-top / bottom). Expected
/// values from Chromium (tests/e2e/parity5/inner-corner-probe.ts): for `border-width: 2px 8px;
/// border-radius: 10px` the inner corner reaches full coverage at x = 8 + 2 on the top edge and
/// at y = 2 + 8 on the left edge, an ellipse 2 x 8. Calibration: the wider border on both axes
/// (2 x 2) is rejected.
#[test]
fn gpui_background_clip_padding_box_unequal_borders_shape_each_axis() {
    let mut host = BakeDesktopHost::new(320.0, 480.0, 2.0);
    host.load_stylesheet(
        ".k { width: 44px; height: 36px; border-style: solid; border-color: transparent; border-width: 2px 8px;
              border-radius: 10px; background: red; background-clip: padding-box; }",
    );
    let js = format!(
        "var root = __bn.root(); var n = __bn.create({}); __bn.className(n, 'k'); __bn.insert(root, n, null); __bn.commit();",
        Tag::Div as u32
    );
    host.boot_hermes_and_eval(js.as_bytes(), "unequal_borders.js").expect("eval");
    let scene = host.build_scene(320.0, 480.0, 2.0);
    let rec = scene.records.iter().find(|r| r.bg_argb == 0xFFFF_0000).expect("the box");
    let (insets, radii) = rec.padding_box(rec.radius).expect("padding box");
    assert_eq!(insets, [2.0, 8.0, 2.0, 8.0]);
    assert_eq!(radii, [[2.0, 8.0]; 4]);
    assert_ne!(radii, [[2.0, 2.0]; 4], "calibration: the wider border on both axes");
}

/// A scripted `tap` on a control that is already in the viewport taps it in place, like
/// Playwright's click; it scrolls the page only for a control outside the viewport. Repro:
/// react-shadcn `dialog-open` on mac scrolled the page by 185.6px before tapping
/// `Edit summary` (y=186), because the driver measured the viewport from the root's frame.
#[test]
fn gpui_test_tap_scrolls_only_to_reach_an_offscreen_target() {
    let mut host = BakeDesktopHost::new(390.0, 844.0, 1.0);
    host.load_stylesheet(
        ".page { display: flex; flex-direction: column; width: 390px; }
         .gap { height: 186px; } .btn { height: 28px; width: 120px; } .tall { height: 2000px; }",
    );
    unsafe {
        let doc = &mut host.doc;
        let page = doc.create_node(Tag::Div);
        doc.set_class_list(page, "page");
        doc.insert_node(doc.root, page, std::ptr::null_mut());
        let mut add = |class: &str, id: &str| {
            let n = doc.create_node(if id.is_empty() { Tag::Div } else { Tag::Button });
            doc.set_class_list(n, class);
            if !id.is_empty() {
                doc.set_attr(n, "data-testid", Some(id));
            }
            doc.insert_node(page, n, std::ptr::null_mut());
        };
        add("gap", "");
        add("btn", "visible-btn");
        add("tall", "");
        add("btn", "far-btn");
    }
    host.commit_current();
    host.run_test_action("tap", Some("visible-btn"), None).expect("tap visible");
    host.commit_current();
    let root = host.doc.root;
    assert_eq!(unsafe { (*root).scroll_y }, 0.0, "an on-screen target is tapped without scrolling");

    host.run_test_action("tap", Some("far-btn"), None).expect("tap far");
    host.commit_current();
    let sy = unsafe { (*root).scroll_y };
    assert!(sy > 1000.0, "an off-screen target is scrolled into view: scroll_y={sy}");
}

/// `overflow: hidden` clips an element's own content (its text) to its padding box, not
/// only its children, on the page and in a modal: a `.sr-only` label (1x1, overflow hidden)
/// paints nothing. Its background, border and shadow are not clipped by its own overflow.
/// Repro: react-shadcn `dialog-open` on mac painted the close button's sr-only "Close".
#[test]
fn gpui_overflow_hidden_clips_the_elements_own_text_to_its_padding_box() {
    let mut host = BakeDesktopHost::new(390.0, 844.0, 1.0);
    host.load_stylesheet(
        ".btn { position: absolute; top: 8px; right: 8px; width: 28px; height: 28px; }
         .sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; white-space: nowrap; border-width: 0; }
         .dlg { position: fixed; top: 100px; left: 20px; width: 300px; height: 200px; }
         .boxed { display: block; width: 40px; height: 20px; padding: 3px; border: 2px solid #000; overflow: hidden; white-space: nowrap; }
         .free { display: block; width: 40px; height: 20px; white-space: nowrap; }",
    );
    unsafe {
        let doc = &mut host.doc;
        for (modal, label) in [(false, "PageClose"), (true, "ModalClose")] {
            let holder = doc.create_node(Tag::Div);
            doc.set_class_list(holder, "dlg");
            let btn = doc.create_node(Tag::Button);
            doc.set_class_list(btn, "btn");
            let sr = doc.create_node(Tag::Span);
            doc.set_class_list(sr, "sr-only");
            doc.set_text(sr, label);
            doc.insert_node(btn, sr, std::ptr::null_mut());
            doc.insert_node(holder, btn, std::ptr::null_mut());
            doc.insert_node(doc.root, holder, std::ptr::null_mut());
            if modal {
                doc.show_modal(holder);
            }
        }
        for (class, label) in [("boxed", "Boxed long label"), ("free", "Free long label")] {
            let n = doc.create_node(Tag::Span);
            doc.set_class_list(n, class);
            doc.set_text(n, label);
            doc.insert_node(doc.root, n, std::ptr::null_mut());
        }
    }
    host.commit_current();
    let page = host.build_scene(390.0, 844.0, 1.0);
    let modal = host.build_modal_scene(390.0, 844.0);
    let text_rec = |scene: &bake_host_gpui::SceneFrame, label: &str| {
        scene
            .records
            .iter()
            .find(|r| matches!(&r.content, PaintContent::Text { text, .. } if text == label))
            .cloned()
            .unwrap_or_else(|| panic!("no text record {label}"))
    };
    for (scene, label) in [(&page, "PageClose"), (&modal, "ModalClose")] {
        let r = text_rec(scene, label);
        let c = r.content_clip.unwrap_or_else(|| panic!("{label}: overflow hidden clips its own text"));
        assert_eq!((c.x, c.y, c.w, c.h), (r.bounds.x, r.bounds.y, 1.0, 1.0), "{label}: clip is its 1x1 box");
    }
    let boxed = text_rec(&page, "Boxed long label");
    let c = boxed.content_clip.expect("boxed text is clipped");
    let b = boxed.bounds;
    assert_eq!((c.x, c.y, c.w, c.h), (b.x + 2.0, b.y + 2.0, b.w - 4.0, b.h - 4.0), "padding box, inside the border");
    assert!(text_rec(&page, "Free long label").content_clip.is_none(), "overflow: visible text is not clipped");
}

/// The mouse's boundary: the host reports the nearest node with pointer handlers under the mouse
/// as `pointerover` (null: none) only when it changes, before the `pointermove` at the new node,
/// and reports none when the mouse leaves the window. The renderer sends the DOM boundary events
/// (pointerout/leave/over/enter, in Chromium's order) from these reports.
#[test]
fn gpui_reports_the_pointer_node_under_the_mouse_only_when_it_changes() {
    let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
    host.load_stylesheet(
        r#"
        body { margin: 0 }
        .shell { width: 320px; height: 480px; }
        .outer { width: 200px; height: 200px; padding: 20px; }
        .inner { width: 100px; height: 100px; }
        "#,
    );
    let js = format!(
        r#"
        var root = __bn.root();
        var shell = __bn.create({div});
        __bn.className(shell, "shell");
        var outer = __bn.create({div});
        __bn.className(outer, "outer");
        __bn.handlers(outer, {hp});
        __bn.insert(shell, outer, null);
        var inner = __bn.create({div});
        __bn.className(inner, "inner");
        __bn.handlers(inner, {hp});
        __bn.insert(outer, inner, null);
        __bn.insert(root, shell, null);
        var names = {{}};
        names[__bn.key(outer)] = "outer";
        names[__bn.key(inner)] = "inner";
        names[0] = "none";
        globalThis.__bnDispatch = function(key, type, payload, extra) {{
            console.log("ev=" + type + "@" + (names[key] || key));
            return 1;
        }};
        __bn.commit();
        "#,
        div = Tag::Div as u32,
        hp = bake_core::style_keys::HANDLER_POINTER,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "gpui_pointer_over.js").expect("eval");
    host.build_scene(320.0, 480.0, 1.0);
    let mut seen = host.logs().len();
    let mut take = |host: &mut BakeDesktopHost| {
        let logs = host.logs();
        let out: Vec<&str> = logs[seen..].iter().filter_map(|(_, m)| m.strip_prefix("ev=")).collect();
        let out = out.join(",");
        seen = logs.len();
        out
    };

    // Into the outer node's padding, then into the inner node.
    host.handle_pointer_move(5.0, 5.0, false);
    assert_eq!(take(&mut host), "pointerover@outer,pointermove@outer");
    host.handle_pointer_move(30.0, 30.0, false);
    assert_eq!(take(&mut host), "pointerover@inner,pointermove@inner");
    // Moving within the inner node reports nothing new.
    host.handle_pointer_move(40.0, 50.0, false);
    host.handle_pointer_move(60.0, 70.0, false);
    assert_eq!(take(&mut host), "pointermove@inner,pointermove@inner");
    // Off every pointer node: over none, and no pointermove.
    host.handle_pointer_move(300.0, 400.0, false);
    assert_eq!(take(&mut host), "pointerover@none");
    host.handle_pointer_move(301.0, 401.0, false);
    assert_eq!(take(&mut host), "");
    // Back in, then out of the window.
    host.handle_pointer_move(30.0, 30.0, false);
    assert_eq!(take(&mut host), "pointerover@inner,pointermove@inner");
    host.handle_pointer_exit(-1.0, -1.0);
    assert_eq!(take(&mut host), "pointerover@none");
    host.handle_pointer_exit(-1.0, -1.0);
    assert_eq!(take(&mut host), "");
}

/// A mouse wheel sends a cancelable `wheel` (DOM signs, pixels) to the nearest node listening for
/// it before the host scrolls; preventDefault() keeps the scroll from happening, as in Chromium.
/// A wheel over no listening node sends nothing.
#[test]
fn gpui_wheel_reaches_the_nearest_listener_before_the_scroll_and_can_be_canceled() {
    let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
    host.load_stylesheet(
        r#"
        .page { width: 320px; height: 2000px; }
        .bar { width: 100px; height: 100px; }
        "#,
    );
    let js = format!(
        r#"
        var root = __bn.root();
        var page = __bn.create({div});
        __bn.className(page, "page");
        var bar = __bn.create({div});
        __bn.className(bar, "bar");
        __bn.handlers(bar, {wheel});
        __bn.insert(page, bar, null);
        __bn.insert(root, page, null);
        globalThis.prevent = true;
        globalThis.__bnDispatch = function(key, type, payload, extra) {{
            if (type !== "wheel") return 0;
            var e = extra;
            console.log("wheel=" + e.deltaX + "," + e.deltaY + "," + e.deltaMode + "," + e.cancelable + "," + (key === __bn.key(bar)));
            var p = globalThis.prevent;
            globalThis.prevent = false;
            return p ? 3 : 1;
        }};
        __bn.commit();
        "#,
        div = Tag::Div as u32,
        wheel = bake_core::style_keys::HANDLER_WHEEL,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "gpui_wheel.js").expect("eval");
    host.build_scene(320.0, 480.0, 1.0);
    let wheels = |host: &BakeDesktopHost| {
        host.logs().iter().filter_map(|(_, m)| m.strip_prefix("wheel=").map(str::to_owned)).collect::<Vec<_>>()
    };
    let scroll_y = |host: &BakeDesktopHost| unsafe { (*host.doc.root).scroll_y };

    // Canceled: the listener hears it, the page does not scroll.
    assert!(host.handle_scroll(20.0, 20.0, 0.0, 40.0));
    assert_eq!(wheels(&host), ["0,40,0,true,true"]);
    assert_eq!(scroll_y(&host), 0.0);
    // Not canceled: the listener hears it, then the page scrolls.
    assert!(host.handle_scroll(20.0, 20.0, 0.0, 40.0));
    assert_eq!(wheels(&host).len(), 2);
    assert!(scroll_y(&host) > 0.0, "the page scrolls after an uncanceled wheel");
    // Over no listener: no wheel, the page scrolls.
    let before = scroll_y(&host);
    host.handle_scroll(200.0, 300.0, 0.0, 40.0);
    assert_eq!(wheels(&host).len(), 2);
    assert!(scroll_y(&host) > before);
}

#[test]
fn programmatic_page_scroll_notifies_virtual_rows_with_the_clamped_viewport() {
    let mut host = BakeDesktopHost::new(320.0, 480.0, 2.0);
    host.load_stylesheet("html, body { margin: 0; } .page { height: 2000px; }");
    let js = format!(
        r#"
        var page = __bn.create({div});
        __bn.className(page, "page");
        __bn.insert(__bn.root(), page, null);
        __bnHostListeners.scroll = [function(v) {{ console.log("page=" + v.y + "," + v.height); }}];
        __bn.commit();
        "#,
        div = Tag::Div as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "page_scroll.js").unwrap();
    host.build_scene(320.0, 480.0, 2.0);
    for y in [1200.0, 2400.0, 2400.0, 0.0] {
        host.scroll_container_for_test(None, 0.0, y).unwrap();
    }
    let events: Vec<_> = host.logs().iter().filter_map(|(_, s)| s.strip_prefix("page=").map(str::to_owned)).collect();
    assert_eq!(events, ["1200,480", "1520,480", "0,480"]);
}

/// A wheel over an inner scroller moves it only within its reachable range (Chromium clamps the
/// offset); at its edge the scroll passes to the page around it (scroll chaining).
#[test]
fn gpui_inner_scroller_clamps_at_its_end_and_chains_to_the_page() {
    let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
    host.load_stylesheet(
        r#"
        .page { width: 320px; height: 2000px; }
        .scroller { width: 200px; height: 100px; overflow-y: auto; }
        .item { height: 50px; }
        "#,
    );
    let js = format!(
        r#"
        var root = __bn.root();
        var page = __bn.create({div});
        __bn.className(page, "page");
        var sc = __bn.create({div});
        __bn.className(sc, "scroller");
        for (var i = 0; i < 6; i++) {{ var it = __bn.create({div}); __bn.className(it, "item"); __bn.insert(sc, it, null); }}
        __bn.insert(page, sc, null);
        __bn.insert(root, page, null);
        globalThis.__bnDispatch = function() {{ return 0; }};
        __bn.commit();
        "#,
        div = Tag::Div as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "gpui_clamp.js").expect("eval");
    host.build_scene(320.0, 480.0, 1.0);
    let root = host.doc.root;
    let sc = unsafe {
        let page = (&(*root).children)[0];
        (&(*page).children)[0]
    };
    // ScrollView.scrollToEnd requests a position beyond the last row.
    unsafe { host.doc.scroll_to(sc, 0.0, 1_000_000.0, false) };
    assert_eq!(unsafe { (*sc).scroll_y }, 200.0);
    unsafe { host.doc.scroll_to(sc, 0.0, -10.0, false) };
    assert_eq!(unsafe { (*sc).scroll_y }, 0.0);
    assert!(host.handle_scroll(50.0, 50.0, 0.0, 150.0));
    assert_eq!(unsafe { (*sc).scroll_y }, 150.0);
    assert!(host.handle_scroll(50.0, 50.0, 0.0, 150.0));
    assert_eq!(unsafe { (*sc).scroll_y }, 200.0, "clamped to its range (300 - 100)");
    assert_eq!(unsafe { (*root).scroll_y }, 0.0);
    assert!(host.handle_scroll(50.0, 50.0, 0.0, 30.0));
    assert_eq!(unsafe { (*sc).scroll_y }, 200.0);
    assert!(unsafe { (*root).scroll_y } > 0.0, "at its end the page scrolls");
}

/// A closed `<select>` shows its selected option's label (the payload's value, else the first
/// option), as Chromium's menulist does, not the option's value.
#[test]
fn gpui_select_paints_its_selected_options_label() {
    let js = format!(
        r#"
        var root = __bn.root();
        var picked = __bn.create({select});
        __bn.customPayload(picked, JSON.stringify({{ options: [{{ value: "a", label: "Apple" }}, {{ value: "b", label: "Banana" }}], value: "b" }}));
        __bn.insert(root, picked, null);
        var unmatched = __bn.create({select});
        __bn.customPayload(unmatched, JSON.stringify({{ options: [{{ value: "a", label: "Apple" }}], value: "zzz" }}));
        __bn.insert(root, unmatched, null);
        __bn.commit();
        "#,
        select = Tag::Select as u32,
    );
    let mut host = BakeDesktopHost::new(380.0, 600.0, 1.0);
    host.load_stylesheet("select { appearance: none; padding: 4px; }");
    host.boot_hermes_and_eval(js.as_bytes(), "test-select.js").expect("eval");
    host.commit_current();
    let scene = host.build_scene(380.0, 600.0, 1.0);
    let shown: Vec<String> = scene
        .records
        .iter()
        .filter_map(|r| match &r.content {
            PaintContent::Control { value, .. } => Some(value.clone()),
            _ => None,
        })
        .collect();
    assert_eq!(shown, ["Banana", "Apple"]);
}

#[test]
fn programmatic_inner_scroll_stops_at_the_end_of_the_padding_box() {
    let mut host = BakeDesktopHost::new(390.0, 844.0, 1.0);
    host.load_stylesheet(
        "body { margin: 0 }
         .list { box-sizing: border-box; height: 200px; overflow: auto; padding: 10px 12px; border: 2px solid black; }
         .rows { height: 680px; }",
    );
    unsafe {
        let doc = &mut host.doc;
        let list = doc.create_node(Tag::Div);
        let rows = doc.create_node(Tag::Div);
        doc.set_attr(list, "data-testid", Some("list"));
        doc.set_class_list(list, "list");
        doc.set_class_list(rows, "rows");
        doc.insert_node(list, rows, std::ptr::null_mut());
        doc.insert_node(doc.root, list, std::ptr::null_mut());
    }
    host.commit_current();
    assert_eq!(host.scroll_container_for_test(Some("list"), 150.0, 500.0), Some((0.0, 500.0)));
    assert_eq!(host.scroll_container_for_test(Some("list"), 0.0, 700.0), Some((0.0, 504.0)));
}

#[test]
fn scrolling_rows_clip_to_the_padding_box_inside_the_list_border() {
    let mut host = BakeDesktopHost::new(390.0, 844.0, 1.0);
    host.load_stylesheet(
        "body { margin: 0 }
         .list { box-sizing: border-box; height: 200px; overflow-y: auto; border: 3px solid black; }
         .rows { height: 600px; background-color: blue; }",
    );
    let list = unsafe {
        let doc = &mut host.doc;
        let list = doc.create_node(Tag::Div);
        let rows = doc.create_node(Tag::Div);
        doc.set_class_list(list, "list");
        doc.set_class_list(rows, "rows");
        doc.insert_node(list, rows, std::ptr::null_mut());
        doc.insert_node(doc.root, list, std::ptr::null_mut());
        list
    };
    host.commit_current();
    for offset in [0.0, 100.0] {
        unsafe { host.doc.set_scroll_offset(list, 0.0, offset) };
        let scene = host.build_scene(390.0, 844.0, 1.0);
        let clip = scene.records[1].clip_rect.expect("rows have a scroll clip");
        assert_eq!((clip.x, clip.y, clip.w, clip.h), (3.0, 3.0, 384.0, 194.0));
    }
}

#[test]
fn viewport_fixed_button_escapes_scroller_and_hits_above_later_content() {
    let mut host = BakeDesktopHost::new(390.0, 844.0, 1.0);
    host.load_stylesheet(
        "body { margin: 0 }
         .list { height: 150px; overflow-y: auto; }
         .rows { height: 500px; }
         .fab { position: fixed; right: 16px; bottom: 16px; width: 48px; height: 48px; }
         .page { height: 1200px; background-color: blue; }
         .over { position: absolute; z-index: 2; top: 780px; left: 360px; width: 20px; height: 48px; }",
    );
    let (list, fab, page, over) = unsafe {
        let doc = &mut host.doc;
        let root = doc.root;
        let mut add = |parent, class| {
            let child = doc.create_node(Tag::Div);
            doc.set_class_list(child, class);
            doc.insert_node(parent, child, std::ptr::null_mut());
            child
        };
        let list = add(root, "list");
        add(list, "rows");
        let fab = add(list, "fab");
        (list, fab, add(root, "page"), add(root, "over"))
    };
    host.commit_current();
    for (outer, inner) in [(0.0, 0.0), (120.0, 200.0)] {
        unsafe {
            host.doc.set_scroll_offset(host.doc.root, 0.0, outer);
            host.doc.set_scroll_offset(list, 0.0, inner);
        }
        let scene = host.build_scene(390.0, 844.0, 1.0);
        let at = |node| scene.records.iter().position(|r| r.node_ptr == node as usize).unwrap();
        let button = &scene.records[at(fab)];
        assert_eq!((button.bounds.x, button.bounds.y), (326.0, 780.0));
        assert!(at(page) < at(fab) && at(fab) < at(over));
        assert_eq!(scene.records.iter().filter(|r| r.node_ptr == fab as usize).count(), 1);
        assert_eq!(unsafe { host.doc.hit_test(350.0, 800.0) }, fab);
        if outer == 0.0 {
            assert_eq!(unsafe { host.doc.hit_test(365.0, 800.0) }, over);
        }
    }
}

#[test]
fn translatez_transform_establishes_fixed_containing_block_in_gpui_scene() {
    let mut host = BakeDesktopHost::new(390.0, 844.0, 1.0);
    host.load_stylesheet(
        "body { margin: 0 }
         .spacer { height: 120px }
         .card { margin-left: 30px; width: 240px; height: 100px; transform: translateZ(0) }
         .badge { position: fixed; top: 8px; left: 12px; width: 90px; height: 28px }
         .tail { height: 1200px }
         .later { position: relative; height: 20px }",
    );
    let (card, badge, tail, later) = unsafe {
        let doc = &mut host.doc;
        let root = doc.root;
        let mut add = |parent, class| {
            let child = doc.create_node(Tag::Div);
            doc.set_class_list(child, class);
            doc.insert_node(parent, child, std::ptr::null_mut());
            child
        };
        add(root, "spacer");
        let card = add(root, "card");
        let badge = add(card, "badge");
        let tail = add(root, "tail");
        let later = add(root, "later");
        (card, badge, tail, later)
    };
    host.commit_current();
    for scroll_y in [0.0f32, 60.0] {
        unsafe { host.doc.set_scroll_offset(host.doc.root, 0.0, scroll_y) };
        let scene = host.build_scene(390.0, 844.0, 1.0);
        let at = |node| scene.records.iter().position(|r| r.node_ptr == node as usize).unwrap();
        let rec = &scene.records[at(badge)];
        // Positioned relative to `.card` at (30, 120), NOT pinned to viewport (12, 8).
        assert_eq!((rec.bounds.x, rec.bounds.y), (42.0, 128.0 - scroll_y));
        // `.card` is a stacking context (paints above in-flow `.tail`) and traps `.badge`
        // inside its own subtree (before later positioned `.later`), not lifted to root.
        assert!(at(tail) < at(card) && at(card) < at(badge) && at(badge) < at(later));
        assert_eq!(unsafe { host.doc.hit_test(50.0, 136.0 - scroll_y) }, badge);
    }
}

/// A child aligned with a rounded `overflow: hidden` ancestor's corners (e.g. `tests/rn-parity-suite`
/// `clippedFill` inside `clippedCard` with `borderRadius: 12, overflow: 'hidden'`) inherits those
/// inner corner radii so GPUI's rectangular `ContentMask` does not let sharp corners stick out.
#[test]
fn gpui_rounded_overflow_hidden_clips_child_corners() {
    let mut host = BakeDesktopHost::new(380.0, 400.0, 1.0);
    host.load_stylesheet(
        r#"
        .card {
            position: relative;
            width: 72px;
            height: 42px;
            border-radius: 12px;
            overflow: hidden;
            background-color: #fef3c7;
        }
        .fill {
            position: absolute;
            top: 0;
            left: 0;
            right: 0;
            height: 16px;
            background-color: #f59e0b;
        }
        "#,
    );
    let js = format!(
        r#"
        var root = __bn.root();
        var card = __bn.create({div});
        __bn.className(card, "card");
        var fill = __bn.create({div});
        __bn.className(fill, "fill");
        __bn.insert(card, fill, null);
        __bn.insert(root, card, null);
        __bn.commit();
        "#,
        div = Tag::Div as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "clip_corners.js")
        .expect("eval clip_corners.js");
    let scene = host.build_scene(380.0, 400.0, 1.0);
    assert_eq!(scene.records.len(), 2);
    let fill_rec = &scene.records[1];
    assert_eq!(
        fill_rec.radius,
        [12.0, 12.0, 0.0, 0.0],
        "top-aligned fill inside rounded overflow:hidden card must inherit top radii"
    );
}

#[test]
fn gpui_wrap_text_lines_ex_preserves_prewrap_space_and_separates_ellipsis() {
    // Fixed 10px per char so widths are exact and deterministic.
    let measure = |s: &str| (s.chars().count() as f32) * 10.0;
    // "hello world" (11 chars = 110px) clamped to 1 line in 80px with 10px ellipsis:
    // word-wrap puts "hello " (6 chars = 60px) on line 1; + 10px ellipsis = 70px <= 80px.
    // Under white-space: pre-wrap (preserve_spaces=true), the space before the ellipsis is kept
    // and the ellipsis is signaled separately so it shapes as Common script (matching Blink).
    let pre = bake_host_gpui::host::wrap_text_lines_ex("hello world", 80.0, 1, true, true, measure);
    assert_eq!(pre, vec![("hello ".to_owned(), true)]);

    // Under white-space: normal (preserve_spaces=false), trailing space before ellipsis is trimmed.
    let norm = bake_host_gpui::host::wrap_text_lines_ex("hello world", 80.0, 1, true, false, measure);
    assert_eq!(norm, vec![("hello".to_owned(), true)]);
}

#[test]
fn gpui_scene_propagates_background_smoothing_and_preserved_spaces_to_text() {
    let mut host = BakeDesktopHost::new(380.0, 400.0, 1.0);
    host.load_stylesheet(
        r#"
        .btn { width: 120px; height: 36px; background-color: #1d4ed8; -webkit-font-smoothing: antialiased; }
        .lbl { color: #ffffff; font-size: 12px; white-space: pre-wrap; }
        "#,
    );
    let js = format!(
        r#"
        var root = __bn.root();
        var btn = __bn.create({div});
        __bn.className(btn, "btn");
        var lbl = __bn.create({span});
        __bn.className(lbl, "lbl");
        __bn.text(lbl, "Fixed");
        __bn.insert(btn, lbl, null);
        __bn.insert(root, btn, null);
        __bn.commit();
        "#,
        div = Tag::Div as u32,
        span = Tag::Span as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "text_bg_ws.js")
        .expect("eval text_bg_ws.js");
    let scene = host.build_scene(380.0, 400.0, 1.0);
    let text_rec = scene
        .records
        .iter()
        .find(|r| matches!(r.content, PaintContent::Text { .. }))
        .expect("expected text record");
    match &text_rec.content {
        PaintContent::Text {
            bg_argb,
            preserve_spaces,
            smoothing,
            ..
        } => {
            assert_eq!(*smoothing, bake_css::CssFontSmoothing::Antialiased);
            assert_eq!(*bg_argb, 0xFF1D_4ED8);
            assert!(*preserve_spaces);
        }
        other => panic!("expected Text, got {other:?}"),
    }
}

#[test]
fn gpui_wrap_text_lines_preserves_unwrapped_trailing_space() {
    // An unwrapped single run like "Outer bold " before an inline child span must keep its
    // trailing space so the next inline run ("accent") starts after the space, not flush.
    let measure = |s: &str| (s.chars().count() as f32) * 10.0;
    let lines = bake_host_gpui::host::wrap_text_lines("Outer bold ", 300.0, 0, true, measure);
    assert_eq!(lines, vec!["Outer bold ".to_owned()]);
}

#[test]
fn gpui_ttf_cmap_glyph_id_reads_raw_ellipsis_glyph_from_bake_parity_sans() {
    let font_path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../tests/e2e/parity5/fonts/BakeParitySans-Regular.ttf");
    let bytes = std::fs::read(&font_path).expect("read BakeParitySans-Regular.ttf");
    assert_eq!(
        bake_host_gpui::host::ttf_cmap_glyph_id(&bytes, '\u{2026}'),
        Some(205),
        "raw cmap glyph for U+2026 in BakeParitySans-Regular.ttf must be 205 (before Latin locl 496)"
    );
    assert_eq!(bake_host_gpui::host::ttf_cmap_glyph_id(&bytes, '\u{10FFFF}'), None);
}

#[test]
fn gpui_opacity_group_preblends_foreground_over_solid_backdrop() {
    // CSS `opacity: 0.5` on a filled button (`bg: #171717`, `color: #fafafa`) over `#ffffff`:
    // group compositing yields background 0.5*23 + 0.5*255 = 139 and text 0.5*250 + 0.5*255 = 252.5
    // (253 / 252), NOT 0.5-alpha text painted over the already-faded background (195).
    assert_eq!(
        bake_host_gpui::element::preblend_argb_over_backdrop(0xFFFA_FAFA, 0xFFFF_FFFF, 0.5),
        0xFFFD_FDFD
    );
    // Dark mode: `#171717` text inside `#fafafa` button at opacity 0.5 over `#0a0a0a` -> 17.
    assert_eq!(
        bake_host_gpui::element::preblend_argb_over_backdrop(0xFF17_1717, 0xFF0A_0A0A, 0.5),
        0xFF11_1111
    );

    let mut host = BakeDesktopHost::new(390.0, 200.0, 2.0);
    host.load_stylesheet(
        ".btn { display: flex; align-items: center; justify-content: center; width: 90px; height: 32px; background-color: #171717; color: #fafafa; opacity: 0.5; }
         .lbl { color: #fafafa; font-size: 14px; }",
    );
    let js = format!(
        r#"
        var root = __bn.root();
        var btn = __bn.create({button});
        __bn.className(btn, "btn");
        var lbl = __bn.create({span});
        __bn.className(lbl, "lbl");
        __bn.text(lbl, "Disabled");
        __bn.insert(btn, lbl, null);
        __bn.insert(root, btn, null);
        __bn.commit();
        "#,
        button = Tag::Button as u32,
        span = Tag::Span as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "opacity_group.js")
        .expect("eval opacity_group.js");
    let scene = host.build_scene(390.0, 200.0, 2.0);
    let btn_rec = scene
        .records
        .iter()
        .find(|r| r.tag == Tag::Button)
        .expect("Disabled button record");
    let grp = btn_rec
        .opacity_group
        .expect("opacity < 1 over solid page backdrop must record an OpacityGroup");
    assert_eq!(grp.backdrop_argb, 0xFFFF_FFFF);
    assert!((grp.group_opacity - 0.5).abs() < 1e-4);
    assert!((grp.inner_opacity - 1.0).abs() < 1e-4);
    assert!(!btn_rec.opacity_group_has_ancestor_bg);
    let lbl_rec = scene
        .records
        .iter()
        .find(|r| matches!(&r.content, PaintContent::Text { text, .. } if text == "Disabled"))
        .expect("Disabled label text record");
    assert_eq!(lbl_rec.opacity_group, Some(grp));
    assert!(lbl_rec.opacity_group_has_ancestor_bg);
}

#[test]
fn gpui_resumable_qrl_zero_hydration_click_without_app_main() {
    let dir = std::env::temp_dir().join(format!(
        "bake-gpui-qrl-test-{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    let chunks_dir = dir.join("chunks");
    std::fs::create_dir_all(&chunks_dir).expect("create temp chunks dir");

    let boot_js = r#"
      globalThis.__bnChunk=(function(){var f={},c={};function r(id){if(c[id])return c[id].exports;if(!f[id]){__bn.evalChunk(id);}var m=c[id]={exports:{}};f[id](r,m,m.exports);return m.exports;}return{d:function(id,fn){f[id]=fn;},r:r};})();
      var st = [0];
      globalThis.__bnQ = {
        g: function(i){ return st[i]; },
        s: function(i, v){ st[i] = v; var n = __bn.bakedNode(1); if (n) __bn.text(n, "QRL Count " + st[i]); __bn.commit(); }
      };
      globalThis.__bnDispatch = function(key, type) {
        var idx = __bn.bakedNodeIndex(key);
        if (idx === 0 && type === "press") {
          var mod = __bnChunk.r("chunks/qrl-0.hbc");
          mod.default();
          return 1;
        }
        __bnChunk.r("chunks/app-main.hbc");
        return 0;
      };
    "#;
    let qrl_js = r#"
      __bnChunk.d("chunks/qrl-0.hbc", function(require, module, exports) {
        exports.default = function() { __bnQ.s(0, __bnQ.g(0) + 1); };
      });
    "#;
    let app_main_js = r#"
      throw new Error("app-main must never be evaluated on QRL tap");
    "#;
    std::fs::write(chunks_dir.join("qrl-0.js"), qrl_js).expect("write qrl-0.js");
    std::fs::write(chunks_dir.join("app-main.js"), app_main_js).expect("write app-main.js");

    let boot_bytes = boot_js.as_bytes();
    let baked = unsafe {
        let mut build_doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        let box_n = build_doc.create_node(Tag::View);
        build_doc.set_style(box_n, StyleKey::Display, 0.0, UNIT_POINT);
        build_doc.set_style(box_n, StyleKey::Width, 200.0, UNIT_POINT);
        build_doc.set_style(box_n, StyleKey::Height, 60.0, UNIT_POINT);
        build_doc.set_handlers(box_n, HANDLER_PRESS);
        let txt_n = build_doc.create_node(Tag::Text);
        build_doc.set_style(txt_n, StyleKey::Width, 180.0, UNIT_POINT);
        build_doc.set_style(txt_n, StyleKey::Height, 24.0, UNIT_POINT);
        build_doc.set_text(txt_n, "QRL Count 0");
        build_doc.insert_node(box_n, txt_n, std::ptr::null_mut());
        build_doc.insert_node(build_doc.root, box_n, std::ptr::null_mut());
        encode_baked_from_doc(
            &build_doc,
            "gpui-qrl",
            100,
            compute_hbc_identity(boot_bytes),
            400.0,
            300.0,
        )
    };

    let mut host = BakeDesktopHost::new(400.0, 300.0, 2.0);
    host.set_bundle_dir(Some(dir.clone()));
    host.load_baked_first_frame(&baked, Some(boot_bytes))
        .expect("baked load");
    host.boot_hermes_and_eval(boot_bytes, "app.js")
        .expect("boot shell eval");
    assert_eq!(host.views_created_on_adopt, 0);

    // Click inside baked button -> evaluates ONLY chunks/qrl-0.js, updates text, never loads app-main.js!
    assert!(host.handle_click(50.0, 25.0));
    let scene1 = host.build_scene(400.0, 300.0, 2.0);
    assert!(matches!(
        &scene1.records[1].content,
        PaintContent::Text { text, .. } if text == "QRL Count 1"
    ));

    // Second click reuses cached qrl-0 module -> QRL Count 2!
    assert!(host.handle_click(50.0, 25.0));
    let scene2 = host.build_scene(400.0, 300.0, 2.0);
    assert!(matches!(
        &scene2.records[1].content,
        PaintContent::Text { text, .. } if text == "QRL Count 2"
    ));

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn gpui_dedicated_worker_round_trip_updates_ui() {
    let dir = std::env::temp_dir().join(format!(
        "bake_gpui_worker_test_{}_{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    let chunks_dir = dir.join("chunks");
    std::fs::create_dir_all(&chunks_dir).unwrap();
    std::fs::write(
        chunks_dir.join("worker-sum-00000001.js"),
        r#"
            self.onmessage = function(e) {
                let total = 0;
                for (let i = 0; i < e.data.values.length; i++) total += e.data.values[i];
                self.postMessage({ total });
            };
        "#,
    )
    .unwrap();

    let app_js = format!(
        r#"
        const root = __bn.root();
        const txt = __bn.create({tag_text});
        __bn.style(txt, {w_key}, 200, {unit_pt});
        __bn.style(txt, {h_key}, 24, {unit_pt});
        __bn.text(txt, "Pending");
        __bn.insert(root, txt, null);
        __bn.commit();

        const w = new Worker("chunks/worker-sum-00000001.hbc", {{ type: "module" }});
        w.onmessage = function(ev) {{
            __bn.text(txt, "Worker Total " + ev.data.total);
            __bn.commit();
            console.log("GPUI_WORKER_OK:" + ev.data.total);
            w.terminate();
        }};
        w.postMessage({{ values: new Uint32Array([10, 20, 30, 40]) }});
    "#,
        tag_text = Tag::Text as u32,
        w_key = StyleKey::Width as u32,
        h_key = StyleKey::Height as u32,
        unit_pt = UNIT_POINT,
    );

    let mut host = BakeDesktopHost::new(400.0, 300.0, 2.0);
    host.set_bundle_dir(Some(dir.clone()));
    host.boot_hermes_and_eval(app_js.as_bytes(), "app.js")
        .expect("boot worker app");

    for _ in 0..200 {
        let _ = host.drain_host_commands();
        if host.logs().iter().any(|(_, m)| m == "GPUI_WORKER_OK:100") {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(5));
    }

    assert!(
        host.logs().iter().any(|(_, m)| m == "GPUI_WORKER_OK:100"),
        "expected GPUI_WORKER_OK:100, logs={:?}",
        host.logs()
    );
    let scene = host.build_scene(400.0, 300.0, 2.0);
    assert!(
        scene.records.iter().any(|r| matches!(
            &r.content,
            PaintContent::Text { text, .. } if text == "Worker Total 100"
        )),
        "expected updated UI text from worker onmessage"
    );

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn gpui_a11y_exposes_host_painted_header_and_tabbar_items() {
    let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
    let js = format!(
        r#"
        globalThis.__bnDispatch = function(key, type, payload, extra) {{
            if (type === "headeritem" || type === "tabselect") {{
                console.log("evt:" + type + ":" + (extra || ""));
            }}
            return true;
        }};
        var root = __bn.root();
        var hdr = __bn.create({header});
        __bn.customPayload(hdr, JSON.stringify({{
            title: "Mail",
            leftItems: [{{ id: "back", title: "Back" }}],
            rightItems: [{{ id: "compose", title: "Compose", disabled: false }}, {{ id: "off", title: "Off", disabled: true }}]
        }}));
        __bn.insert(root, hdr, null);
        var tabbar = __bn.create({tabbar});
        __bn.customPayload(tabbar, JSON.stringify({{
            selected: "inbox",
            tabs: [
                {{ id: "inbox", title: "Inbox", icon: "home" }},
                {{ id: "settings", title: "Settings", icon: "settings", badge: 2 }},
                {{ id: "locked", title: "Locked", disabled: true }}
            ]
        }}));
        __bn.insert(root, tabbar, null);
        __bn.commit();
        "#,
        header = Tag::NativeHeader as u32,
        tabbar = Tag::NativeTabBar as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "gpui_a11y_chrome.js")
        .expect("eval chrome a11y test");

    let tree = host.a11y_tree().expect("a11y tree");

    // Tab bar: a tablist whose tabs carry name, selected/disabled state and the painted slot frames.
    let tablist = tree.find_by_role("tablist", None).into_iter().next().expect("tablist");
    let tabs: Vec<_> = tablist.children.iter().filter(|c| c.role == "tab").collect();
    assert_eq!(
        tabs.iter().map(|t| t.label.as_str()).collect::<Vec<_>>(),
        ["Inbox", "Settings", "Locked"],
        "tablist must expose its host-painted tabs, got {tablist:#?}"
    );
    assert_eq!(tabs.iter().map(|t| t.selected).collect::<Vec<_>>(), [true, false, false]);
    assert_eq!(tabs.iter().map(|t| t.disabled).collect::<Vec<_>>(), [false, false, true]);
    assert!(tabs[0].actions.contains(&"invoke") && tabs[2].actions.is_empty());
    let painted = host.chrome_tab_bars().remove(0);
    for (tab, item) in tabs.iter().zip(&painted.items) {
        assert_eq!(tab.frame, item.hit_bounds, "tab frame must match the painted slot");
    }
    assert!(tablist.frame.y + tablist.frame.h <= 480.0 && tablist.frame.y >= 400.0);

    // Header: a banner whose title is a level 1 heading and whose bar buttons are buttons.
    assert_eq!(tree.find_by_role("banner", None).len(), 1, "the header is a banner");
    let title = tree.find_by_role("heading", Some("Mail")).into_iter().next().expect("header title");
    assert_eq!(title.heading_level, 1);
    assert!(title.frame.w > 0.0 && title.frame.y < 60.0);
    let back = tree.find_by_role("button", Some("Back")).into_iter().next().expect("back button");
    let compose = tree.find_by_role("button", Some("Compose")).into_iter().next().expect("compose");
    let off = tree.find_by_role("button", Some("Off")).into_iter().next().expect("off");
    assert!(back.frame.x < compose.frame.x && off.disabled);

    // Synthetic keys are unique, distinct from every real node and exact in JSON (< 2^53).
    let mut keys = Vec::new();
    fn collect(n: &bake_host_gpui::DesktopA11yNode, out: &mut Vec<u64>) {
        out.push(n.node_key);
        n.children.iter().for_each(|c| collect(c, out));
    }
    collect(&tree, &mut keys);
    let unique: std::collections::HashSet<_> = keys.iter().collect();
    assert_eq!(unique.len(), keys.len(), "a11y node keys must be unique");
    assert!(keys.iter().all(|&k| k < (1u64 << 53)));

    // Press actions reach the same events a click on the painted chrome sends.
    let (settings_key, locked_key) = (tabs[1].node_key, tabs[2].node_key);
    let (compose_key, off_key, title_key) = (compose.node_key, off.node_key, title.node_key);
    assert!(host.a11y_perform_action(settings_key, "invoke", None));
    assert!(host.a11y_perform_action(compose_key, "invoke", None));
    assert!(!host.a11y_perform_action(locked_key, "invoke", None));
    assert!(!host.a11y_perform_action(off_key, "invoke", None));
    assert!(!host.a11y_perform_action(title_key, "invoke", None));
    let events: Vec<_> = host
        .logs()
        .iter()
        .filter(|(_, m)| m.starts_with("evt:"))
        .map(|(_, m)| m.clone())
        .collect();
    assert_eq!(events, ["evt:tabselect:settings", "evt:headeritem:compose"]);
}

#[test]
fn gpui_baked_first_frame_and_live_js_follow_font_scale() {
    use bake_core::baked::encode_baked_from_doc;
    use bake_core::style_keys::UNIT_REM;

    let css = ".rem-box { width: 10rem; height: 2rem; } .px-box { width: 100px; height: 20px; }";
    let mut build_doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
    unsafe {
        build_doc.load_stylesheet(css);
        let root = build_doc.root;
        let rem_box = build_doc.create_baked_node(Tag::Div);
        build_doc.set_class_list(rem_box, "rem-box");
        build_doc.insert_node(root, rem_box, std::ptr::null_mut());

        let px_box = build_doc.create_baked_node(Tag::Div);
        build_doc.set_class_list(px_box, "px-box");
        build_doc.insert_node(root, px_box, std::ptr::null_mut());

        let rn_txt = build_doc.create_baked_node(Tag::Text);
        build_doc.set_style(rn_txt, StyleKey::FontSize, 1.0, UNIT_REM);
        build_doc.set_style(rn_txt, StyleKey::LineHeight, 1.5, UNIT_REM);
        build_doc.set_text(rn_txt, "Baked rem text");
        build_doc.insert_node(root, rn_txt, std::ptr::null_mut());
    }

    let app_js = r#"
        console.log("INIT_FS:" + globalThis.__bnViewport.fontScale);
        globalThis.__bnHostEvent = function(name, payload) {
            if (name === "__bakeFontScale") {
                console.log("LIVE_FS:" + payload.fontScale + ":" + globalThis.__bnViewport.fontScale);
            }
        };
    "#;
    let id = bake_core::baked::compute_hbc_identity(app_js.as_bytes());
    let baked = encode_baked_from_doc(&build_doc, css, 0, id, 400.0, 600.0);

    let mut host = BakeDesktopHost::new(400.0, 600.0, 1.0);
    host.set_font_scale(1.5);
    host.load_baked_first_frame(&baked, Some(app_js.as_bytes()))
        .expect("baked load at 1.5x");

    // Frame 0 (BEFORE Hermes boots): rem box is 240x48, px box stays 100x20, text font_size is 24.
    let frame0 = host.build_scene(400.0, 600.0, 1.0);
    assert!((frame0.records[0].bounds.w - 240.0).abs() < 0.5);
    assert!((frame0.records[0].bounds.h - 48.0).abs() < 0.5);
    assert!((frame0.records[1].bounds.w - 100.0).abs() < 0.5);
    assert!((frame0.records[1].bounds.h - 20.0).abs() < 0.5);
    assert!(matches!(
        &frame0.records[2].content,
        PaintContent::Text { font_size, .. } if (*font_size - 24.0).abs() < 0.5
    ));

    // Boot Hermes: __bnViewport.fontScale is already 1.5.
    host.boot_hermes_and_eval(app_js.as_bytes(), "app.js")
        .expect("hermes eval");
    assert!(
        host.logs().iter().any(|(_, m)| m == "INIT_FS:1.5"),
        "expected INIT_FS:1.5 in {:?}",
        host.logs()
    );

    // Live OS font scale change to 2.0 updates layout AND emits __bakeFontScale to JS.
    host.set_font_scale(2.0);
    let frame1 = host.build_scene(400.0, 600.0, 1.0);
    assert!((frame1.records[0].bounds.w - 320.0).abs() < 0.5);
    assert!((frame1.records[0].bounds.h - 64.0).abs() < 0.5);
    assert!((frame1.records[1].bounds.w - 100.0).abs() < 0.5);
    assert!(matches!(
        &frame1.records[2].content,
        PaintContent::Text { font_size, .. } if (*font_size - 32.0).abs() < 0.5
    ));
    assert!(
        host.logs().iter().any(|(_, m)| m == "LIVE_FS:2:2"),
        "expected LIVE_FS:2:2 in {:?}",
        host.logs()
    );
}
