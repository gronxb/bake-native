use super::*;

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
        Tag::View as u32,
        Tag::View as u32,
        bake_core::style_keys::HANDLER_POINTER,
        Tag::Text as u32,
    );

    host.boot_hermes_and_eval(js.as_bytes(), "gpui_polish.js")
        .expect("eval");
    let scene = host.build_scene(320.0, 480.0, 2.0);

    // 1. Page background auto-detection for integrated titlebar matches dark shell (#09090b)
    assert_eq!(host.detect_page_background_argb(), 0xFF09090B);

    // 2. Gradient + border styles propagated to SceneFrame PaintRecord
    let banner_rec = &scene.records[1];
    assert!(banner_rec.gradient.is_active());
    assert_eq!(banner_rec.gradient.colors[0], 0xFFFF5500);
    assert_eq!(banner_rec.gradient.colors[1], 0xFF5500FF);
    assert_eq!(banner_rec.border_styles, [1; 4]);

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
        .hdr {{ position: sticky; top: 0; left: 0; right: 0; z-index: 900; width: 320px; height: 56px; padding: 0 16px; box-sizing: border-box; display: flex; flex-direction: row; align-items: center; background-color: rgba(249, 249, 249, 0.85); backdrop-filter: blur(20px); }}
        .hdr-title {{ flex: 1; font-size: 28px; font-weight: 700; }}
        .hdr-btn {{ min-width: 32px; height: 32px; }}
        .tabbar {{ position: fixed; left: 0; right: 0; bottom: 0; z-index: 900; height: 57px; display: flex; flex-direction: row; box-sizing: border-box; background-color: #f9f9f9; }}
        .tab-item {{ flex: 1 1 0; }}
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
            object-fit: fill;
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

        var names = {{}};
        globalThis.__events = [];
        globalThis.__bnDispatch = function(key, type, payload, extra) {{
            var extraDesc = extra && typeof extra === "object" ? JSON.stringify(extra) : (extra || "");
            globalThis.__events.push(type + "|" + extraDesc);
            if (type === "pointerdown" || type === "load") {{
                console.log("evt:" + type + ":" + extraDesc);
            }}
            if (type === "press" && names[key]) {{
                console.log("evt:press:" + names[key]);
            }}
            return true;
        }};

        var root = __bn.root();
        var shell = __bn.create({div});
        __bn.className(shell, "shell");

        var hdr = __bn.create({div});
        __bn.className(hdr, "hdr");
        __bn.attr(hdr, "role", "banner");
        var hdrTitle = __bn.create({span});
        __bn.className(hdrTitle, "hdr-title");
        __bn.attr(hdrTitle, "role", "heading");
        __bn.attr(hdrTitle, "aria-level", "1");
        __bn.text(hdrTitle, "Nav");
        __bn.insert(hdr, hdrTitle, null);
        var hdrStar = __bn.create({div});
        __bn.className(hdrStar, "hdr-btn");
        __bn.attr(hdrStar, "role", "button");
        __bn.attr(hdrStar, "aria-label", "star");
        __bn.handlers(hdrStar, {handler_press});
        names[__bn.key(hdrStar)] = "star";
        __bn.insert(hdr, hdrStar, null);
        __bn.insert(shell, hdr, null);

        var card = __bn.create({anchor});
        __bn.attr(card, "role", "link");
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

        var tabbar = __bn.create({div});
        __bn.className(tabbar, "tabbar");
        __bn.attr(tabbar, "role", "tablist");
        var tabFeed = __bn.create({div});
        __bn.className(tabFeed, "tab-item");
        __bn.attr(tabFeed, "role", "tab");
        __bn.attr(tabFeed, "aria-label", "Feed");
        __bn.attr(tabFeed, "aria-selected", "true");
        __bn.handlers(tabFeed, {handler_press});
        names[__bn.key(tabFeed)] = "feed";
        __bn.insert(tabbar, tabFeed, null);
        var tabSettings = __bn.create({div});
        __bn.className(tabSettings, "tab-item");
        __bn.attr(tabSettings, "role", "tab");
        __bn.attr(tabSettings, "aria-label", "Settings");
        __bn.attr(tabSettings, "aria-selected", "false");
        __bn.handlers(tabSettings, {handler_press});
        names[__bn.key(tabSettings)] = "settings";
        __bn.insert(tabbar, tabSettings, null);
        __bn.insert(shell, tabbar, null);

        __bn.insert(root, shell, null);
        __bn.commit();
        "#,
        div = Tag::View as u32,
        anchor = Tag::View as u32,
        span = Tag::Text as u32,
        img = Tag::Image as u32,
        p = Tag::Text as u32,
        svg_uri = svg_uri,
        handler_load = bake_core::style_keys::HANDLER_LOAD,
        handler_pointer = bake_core::style_keys::HANDLER_POINTER,
        handler_press = bake_core::style_keys::HANDLER_PRESS,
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
    assert!(host.document().has_visible_banner());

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

    // 4. `<img>` intrinsic size (60x30 + 12px insets), explicit fill, insets, load event, bg-box, bg-text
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
        assert_eq!(object_fit, 2, "Image must honor object-fit: fill (2)");
        assert_eq!(insets, [6.0, 6.0, 6.0, 6.0]);
    }
    assert!(
        host.logs().iter().any(|(_, m)| m.starts_with("evt:load:") && m.contains("\"naturalWidth\":60")),
        "expected img load event with natural width 60, logs={:?}",
        host.logs()
    );
    assert!(
        scene.records.iter().any(|r| r.tag == Tag::View && r.bg_image.is_some()),
        "div.bg-box should carry PaintRecord.bg_image"
    );
    assert!(
        scene.records.iter().any(|r| {
            r.tag == Tag::Text
                && r.bg_image.is_some()
                && matches!(&r.content, PaintContent::Text { text, .. } if text == "CSS Background Text")
        }),
        "<p class=\"bg-text\"> should render both bg_image and text"
    );

    // 5. Scroll doc -> sticky CSS header stays pinned at top, fixed CSS tabbar stays pinned at bottom,
    //    and scrolled `.stage` pointerdown reports pageY > clientY & locks scroll
    assert!(host.handle_scroll(10.0, 120.0, 0.0, 40.0));
    let scene_scrolled = host.build_scene(320.0, 480.0, 2.0);
    let tree_scrolled = host.a11y_tree().expect("scrolled a11y tree");
    let hdr_box = tree_scrolled.find_by_role("banner", None)[0].frame;
    assert_eq!(hdr_box.y, 0.0, "sticky CSS header must stay pinned at y=0 after scroll");
    assert_eq!(hdr_box.h, bake_core::layout::LARGE_HEADER_HEIGHT);
    let tab_box = tree_scrolled.find_by_role("tablist", None)[0].frame;
    assert!((tab_box.y + tab_box.h - 480.0).abs() <= 1.0, "fixed CSS tabbar must stay pinned at root bottom: {tab_box:?}");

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

    // 6. Click CSS header right button ("star") and fixed CSS tabbar item ("Settings")
    let mut click = |x, y| {
        host.handle_pointer_down(x, y);
        host.handle_pointer_up(x, y);
        host.handle_click(x, y)
    };
    let star_hb = tree_scrolled.find_by_role("button", Some("star"))[0].frame;
    assert!(click(star_hb.x + star_hb.w * 0.5, star_hb.y + star_hb.h * 0.5));
    let settings_hb = tree_scrolled.find_by_role("tab", Some("Settings"))[0].frame;
    assert!(click(settings_hb.x + settings_hb.w * 0.5, settings_hb.y + settings_hb.h * 0.5));
    assert!(
        host.logs().iter().any(|(_, m)| m == "evt:press:star"),
        "expected press 'star', logs={:?}",
        host.logs()
    );
    assert!(
        host.logs().iter().any(|(_, m)| m == "evt:press:settings"),
        "expected press 'settings', logs={:?}",
        host.logs()
    );
}

#[test]
fn gpui_css_tabbar_position_fixed_pins_to_smaller_offset_root_not_window() {
    // Window is 600x800; the root viewport itself is smaller (320x400) and offset at (40, 60)
    // within the window. `.bake-ui-tabbar` (`position: fixed; bottom: 0;`) must pin to the
    // root's bottom (root y = 400 - 57 = 343, w = 320; window x = 40, y = 403), NOT the larger
    // window's bottom (y = 743, w = 600), stay pinned across scroll, and receive clicks.
    let mut host = BakeDesktopHost::new(320.0, 400.0, 1.0);
    host.set_root_window_origin(40.0, 60.0);
    unsafe { host.document_mut() }.set_modal_viewport(600.0, 800.0, 0.0, 0.0, 0.0, 0.0);
    host.load_stylesheet(
        "body { margin: 0 } \
         .tall { width: 320px; height: 1200px; } \
         .bake-ui-tabbar { position: fixed; left: 0; right: 0; bottom: 0; z-index: 900; display: flex; flex-direction: row; height: 57px; box-sizing: border-box; background-color: #f9f9f9; } \
         .bake-ui-tab { flex: 1 1 0; }",
    );
    let js = format!(
        r#"
        var root = __bn.root();
        var tall = __bn.create({view});
        __bn.className(tall, "tall");
        __bn.insert(root, tall, null);
        var tabbar = __bn.create({view});
        __bn.className(tabbar, "bake-ui-tabbar");
        __bn.attr(tabbar, "role", "tablist");
        var t1 = __bn.create({view});
        __bn.className(t1, "bake-ui-tab");
        __bn.attr(t1, "role", "tab");
        __bn.attr(t1, "aria-label", "Today");
        __bn.handlers(t1, {press});
        var t2 = __bn.create({view});
        __bn.className(t2, "bake-ui-tab");
        __bn.attr(t2, "role", "tab");
        __bn.attr(t2, "aria-label", "Inbox");
        __bn.handlers(t2, {press});
        __bn.insert(tabbar, t1, null);
        __bn.insert(tabbar, t2, null);
        __bn.insert(root, tabbar, null);
        var inboxKey = __bn.key(t2);
        globalThis.__bnDispatch = function(key, type) {{
            if (key === inboxKey && type === "press") {{
                console.log("evt:inbox");
                return 1;
            }}
            return 0;
        }};
        __bn.commit();
        console.log("win:" + JSON.stringify(__bn.measureInWindow(tabbar)));
        "#,
        view = Tag::View as u32,
        press = bake_core::style_keys::HANDLER_PRESS,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "fixed_tabbar_offset_root.js")
        .expect("eval");
    let win_log = host
        .logs()
        .iter()
        .find_map(|(_, m)| m.strip_prefix("win:"))
        .expect("measureInWindow log");
    let win_rect: serde_json::Value = serde_json::from_str(win_log).expect("measureInWindow JSON");
    assert!((win_rect["x"].as_f64().unwrap() - 40.0).abs() <= 0.5, "got {win_rect}");
    assert!((win_rect["y"].as_f64().unwrap() - 403.0).abs() <= 0.5, "got {win_rect}");
    assert!((win_rect["width"].as_f64().unwrap() - 320.0).abs() <= 0.5, "got {win_rect}");
    assert!((win_rect["height"].as_f64().unwrap() - 57.0).abs() <= 0.5, "got {win_rect}");

    let scene0 = host.build_scene(320.0, 400.0, 1.0);
    let tabbar_rec0 = scene0
        .records
        .iter()
        .find(|r| r.bg_argb == 0xFFF9F9F9)
        .expect("fixed tabbar paint record");
    assert_eq!(tabbar_rec0.bounds.x, 0.0);
    assert_eq!(tabbar_rec0.bounds.w, 320.0);
    assert!((tabbar_rec0.bounds.y - 343.0).abs() <= 0.5, "got {:?}", tabbar_rec0.bounds);
    assert_eq!(tabbar_rec0.bounds.h, 57.0);

    // Scroll root 300px down: fixed tabbar must stay pinned at root bottom (y = 343).
    assert!(host.handle_scroll(100.0, 100.0, 0.0, 300.0));
    let scene1 = host.build_scene(320.0, 400.0, 1.0);
    let tabbar_rec1 = scene1
        .records
        .iter()
        .find(|r| r.bg_argb == 0xFFF9F9F9)
        .expect("scrolled fixed tabbar paint record");
    assert!((tabbar_rec1.bounds.y - 343.0).abs() <= 0.5, "got {:?}", tabbar_rec1.bounds);

    // Root-relative a11y tree keeps the tab at [160..320, 343..400], and clicks inside the root
    // hit the Inbox tab.
    let tree = host.a11y_tree_in_window(60.0).expect("a11y tree");
    let inbox = tree.find_by_role("tab", Some("Inbox"))[0];
    assert!((inbox.frame.y - 343.0).abs() <= 0.5 && (inbox.frame.x - 160.0).abs() <= 0.5);
    assert!(host.handle_click(inbox.frame.x + 20.0, inbox.frame.y + 20.0));
    assert!(host.logs().iter().any(|(_, m)| m == "evt:inbox"));
}

#[test]
fn gpui_a11y_exposes_css_header_and_tabbar_items() {
    let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
    host.load_stylesheet(
        "body { margin: 0 } \
         .hdr { position: sticky; top: 0; left: 0; right: 0; display: flex; flex-direction: row; align-items: center; height: 44px; padding: 0 16px; box-sizing: border-box; } \
         .title { flex: 1; font-size: 17px; } \
         .item { min-width: 32px; height: 32px; } \
         .tabbar { position: fixed; left: 0; right: 0; bottom: 0; display: flex; flex-direction: row; height: 57px; box-sizing: border-box; } \
         .tab { flex: 1 1 0; }",
    );
    let js = format!(
        r#"
        var names = {{}};
        globalThis.__bnDispatch = function(key, type) {{
            if (type === "press" && names[key]) {{
                console.log("evt:" + names[key]);
                return 1;
            }}
            return 0;
        }};
        var root = __bn.root();
        var hdr = __bn.create({view});
        __bn.className(hdr, "hdr");
        __bn.attr(hdr, "role", "banner");
        var back = __bn.create({view});
        __bn.className(back, "item");
        __bn.attr(back, "role", "button");
        __bn.attr(back, "aria-label", "Back");
        __bn.handlers(back, {press});
        names[__bn.key(back)] = "header:back";
        __bn.insert(hdr, back, null);
        var title = __bn.create({text});
        __bn.className(title, "title");
        __bn.attr(title, "role", "heading");
        __bn.attr(title, "aria-level", "1");
        __bn.text(title, "Mail");
        __bn.insert(hdr, title, null);
        var compose = __bn.create({view});
        __bn.className(compose, "item");
        __bn.attr(compose, "role", "button");
        __bn.attr(compose, "aria-label", "Compose");
        __bn.handlers(compose, {press});
        names[__bn.key(compose)] = "header:compose";
        __bn.insert(hdr, compose, null);
        var off = __bn.create({view});
        __bn.className(off, "item");
        __bn.attr(off, "role", "button");
        __bn.attr(off, "aria-label", "Off");
        __bn.attr(off, "aria-disabled", "true");
        __bn.insert(hdr, off, null);
        __bn.insert(root, hdr, null);

        var tabbar = __bn.create({view});
        __bn.className(tabbar, "tabbar");
        __bn.attr(tabbar, "role", "tablist");
        function mkTab(id, label, sel, dis) {{
            var t = __bn.create({view});
            __bn.className(t, "tab");
            __bn.attr(t, "role", "tab");
            __bn.attr(t, "aria-label", label);
            __bn.attr(t, "aria-selected", sel ? "true" : "false");
            __bn.attr(t, "aria-disabled", dis ? "true" : "false");
            if (!dis) {{
                __bn.handlers(t, {press});
                names[__bn.key(t)] = "tab:" + id;
            }}
            __bn.insert(tabbar, t, null);
        }}
        mkTab("inbox", "Inbox", true, false);
        mkTab("settings", "Settings", false, false);
        mkTab("locked", "Locked", false, true);
        __bn.insert(root, tabbar, null);
        __bn.commit();
        "#,
        view = Tag::View as u32,
        text = Tag::Text as u32,
        press = bake_core::style_keys::HANDLER_PRESS,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "gpui_a11y_chrome.js")
        .expect("eval chrome a11y test");

    let tree = host.a11y_tree().expect("a11y tree");

    let tablist = tree.find_by_role("tablist", None).into_iter().next().expect("tablist");
    let tabs: Vec<_> = tablist.children.iter().filter(|c| c.role == "tab").collect();
    assert_eq!(
        tabs.iter().map(|t| t.label.as_str()).collect::<Vec<_>>(),
        ["Inbox", "Settings", "Locked"],
    );
    assert_eq!(tabs.iter().map(|t| t.selected).collect::<Vec<_>>(), [true, false, false]);
    assert_eq!(tabs.iter().map(|t| t.disabled).collect::<Vec<_>>(), [false, false, true]);
    assert!(tabs[0].actions.contains(&"invoke") && tabs[2].actions.is_empty());
    assert!(tablist.frame.y + tablist.frame.h <= 480.5 && tablist.frame.y >= 400.0);

    assert_eq!(tree.find_by_role("banner", None).len(), 1);
    let title = tree.find_by_role("heading", Some("Mail")).into_iter().next().expect("header title");
    assert_eq!(title.heading_level, 1);
    assert!(title.frame.w > 0.0 && title.frame.y < 60.0);
    let back = tree.find_by_role("button", Some("Back")).into_iter().next().expect("back button");
    let compose = tree.find_by_role("button", Some("Compose")).into_iter().next().expect("compose");
    let off = tree.find_by_role("button", Some("Off")).into_iter().next().expect("off");
    assert!(back.frame.x < compose.frame.x && off.disabled);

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
    assert_eq!(events, ["evt:tab:settings", "evt:header:compose"]);
}
