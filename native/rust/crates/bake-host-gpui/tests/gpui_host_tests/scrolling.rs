use super::*;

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
        __bn.attr(backBtn, "role", "button");
        __bn.className(backBtn, "nav-btn");
        __bn.attr(backBtn, "data-testid", "back-btn");

        var settingsBtn = __bn.create({button});
        __bn.attr(settingsBtn, "role", "button");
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
                    __bn.attr(row, "role", "button");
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
        div = Tag::View as u32,
        header = Tag::View as u32,
        button = Tag::View as u32,
        span = Tag::Text as u32,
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
    let root_sy = unsafe { (*host.document().root).scroll_y };
    assert!(root_sy >= 100.0, "expected root scroll_y >= 100, got {root_sy}");

    // Verify bounding_client_rect of sticky header stays at y = 0 when scrolled
    let scrolled_scene = host.build_scene(380.0, 600.0, 2.0);
    let hdr_rec = scrolled_scene
        .records
        .iter()
        .find(|r| r.tag == Tag::View && r.bg_argb == 0xFFFF_FFFF)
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
    let post_back_sy = unsafe { (*host.document().root).scroll_y };
    assert!(
        post_back_sy.abs() < 0.5,
        "returning to shorter MAIN view must clamp root scroll_y back to 0, got {post_back_sy}"
    );
}

#[test]
fn gpui_inner_scroller_sticky_bottom_and_z_order() {
    let mut host = BakeDesktopHost::new(400.0, 800.0, 2.0);
    unsafe {
        let doc = host.document_mut();
        doc.load_stylesheet(
            r#"
            .scroller {
              width: 320px;
              height: 160px;
              overflow-y: auto;
              background-color: #ffffff;
            }
            .scroller > * { flex-shrink: 0; }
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

        let scroller = doc.create_node(Tag::View);
        doc.set_class_list(scroller, "scroller");

        let hdr = doc.create_node(Tag::View);
        doc.set_class_list(hdr, "sticky-hdr");
        doc.insert_node(scroller, hdr, std::ptr::null_mut());

        let mut rows = Vec::new();
        for _ in 0..6 {
            let row = doc.create_node(Tag::View);
            doc.set_class_list(row, "row");
            doc.insert_node(scroller, row, std::ptr::null_mut());
            rows.push(row);
        }

        let foot = doc.create_node(Tag::View);
        doc.set_class_list(foot, "sticky-foot");
        doc.insert_node(scroller, foot, std::ptr::null_mut());

        doc.insert_node(doc.root, scroller, std::ptr::null_mut());
        doc.commit(400.0, 800.0);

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
        div = Tag::View as u32,
        wheel = bake_core::style_keys::HANDLER_WHEEL,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "gpui_wheel.js").expect("eval");
    host.build_scene(320.0, 480.0, 1.0);
    let wheels = |host: &BakeDesktopHost| {
        host.logs().iter().filter_map(|(_, m)| m.strip_prefix("wheel=").map(str::to_owned)).collect::<Vec<_>>()
    };
    let scroll_y = |host: &BakeDesktopHost| unsafe { (*host.document().root).scroll_y };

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

/// A right-to-left page that is wider than the window shows its right end. The wheel moves it down, and not to its left end.
#[test]
fn gpui_a_wheel_leaves_a_right_to_left_page_at_its_right_end() {
    let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
    host.load_stylesheet("html { direction: rtl; } body { margin: 0; } .wide { width: 1000px; height: 2000px; }");
    let js = format!(
        r#"
        var wide = __bn.create({div});
        __bn.className(wide, "wide");
        __bn.insert(__bn.root(), wide, null);
        globalThis.__bnDispatch = function() {{ return 0; }};
        __bn.commit();
        "#,
        div = Tag::View as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "gpui_wheel_rtl.js").expect("eval");
    host.build_scene(320.0, 480.0, 1.0);
    let offset = |host: &BakeDesktopHost| unsafe { ((*host.document().root).scroll_x, (*host.document().root).scroll_y) };
    assert_eq!(offset(&host), (680.0, 0.0));
    assert!(host.handle_scroll(20.0, 20.0, 0.0, 40.0));
    assert_eq!(offset(&host), (680.0, 40.0));
}

/// CSS Overflow 3 §3: a scroller that does not contain a box does not cut it, move it, or scroll
/// under a wheel over it. The page around it does.
#[test]
fn gpui_a_box_that_a_scroller_does_not_contain_is_drawn_whole_and_scrolls_the_page() {
    for (class, contained) in [("scroller", false), ("scroller holds", true)] {
        let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
        host.load_stylesheet(
            r#"
            body { margin: 0; }
            .page { width: 320px; height: 2000px; }
            .scroller { width: 200px; height: 100px; overflow-y: auto; }
            .holds { position: relative; }
            .item { height: 300px; flex-shrink: 0; }
            .bar { position: absolute; top: 0; left: 0; width: 300px; height: 16px; background: red; }
            "#,
        );
        let js = format!(
            r#"
            var page = __bn.create({div});
            __bn.className(page, "page");
            var sc = __bn.create({div});
            __bn.className(sc, "{class}");
            for (var name of ["bar", "item"]) {{ var it = __bn.create({div}); __bn.className(it, name); __bn.insert(sc, it, null); }}
            __bn.insert(page, sc, null);
            __bn.insert(__bn.root(), page, null);
            globalThis.__bnDispatch = function() {{ return 0; }};
            __bn.commit();
            "#,
            div = Tag::View as u32,
        );
        host.boot_hermes_and_eval(js.as_bytes(), "gpui_contained.js").expect("eval");
        host.build_scene(320.0, 480.0, 1.0);
        let root = host.document().root;
        let (sc, bar) = unsafe {
            let sc = (&(*(&(*root).children)[0]).children)[0];
            (sc, (&(*sc).children)[0])
        };
        unsafe { host.document_mut().scroll_to(sc, 0.0, 10.0, false) };
        let scene = host.build_scene(320.0, 480.0, 1.0);
        let drawn = scene.records.iter().find(|r| r.node_ptr == bar as usize).expect("the bar is drawn");
        assert_eq!(drawn.bounds.y, if contained { -10.0 } else { 0.0 }, "{class}");
        assert_eq!(drawn.clip_rect.expect("a clip").w, if contained { 200.0 } else { 320.0 }, "{class}");
        assert!(host.handle_scroll(50.0, 4.0, 0.0, 30.0));
        let offsets = unsafe { ((*sc).scroll_y, (*root).scroll_y) };
        assert_eq!(offsets, if contained { (40.0, 0.0) } else { (10.0, 30.0) }, "{class}");
    }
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
        .item { height: 50px; flex-shrink: 0; }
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
        div = Tag::View as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "gpui_clamp.js").expect("eval");
    host.build_scene(320.0, 480.0, 1.0);
    let root = host.document().root;
    let sc = unsafe {
        let page = (&(*root).children)[0];
        (&(*page).children)[0]
    };
    // ScrollView.scrollToEnd requests a position beyond the last row.
    unsafe { host.document_mut().scroll_to(sc, 0.0, 1_000_000.0, false) };
    assert_eq!(unsafe { (*sc).scroll_y }, 200.0);
    unsafe { host.document_mut().scroll_to(sc, 0.0, -10.0, false) };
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

#[test]
fn programmatic_inner_scroll_stops_at_the_end_of_the_padding_box() {
    let mut host = BakeDesktopHost::new(390.0, 844.0, 1.0);
    host.load_stylesheet(
        "body { margin: 0 }
         .list { box-sizing: border-box; height: 200px; overflow: auto; padding: 10px 12px; border: 2px solid black; }
         .rows { height: 680px; flex-shrink: 0; }",
    );
    unsafe {
        let doc = host.document_mut();
        let list = doc.create_node(Tag::View);
        let rows = doc.create_node(Tag::View);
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
fn a_test_scrolls_a_reversed_box_by_its_scroll_top() {
    let mut host = BakeDesktopHost::new(390.0, 844.0, 1.0);
    host.load_stylesheet(
        "body { margin: 0 }
         .chat { display: flex; flex-direction: column-reverse; height: 200px; overflow: auto; }
         .rows { height: 680px; flex-shrink: 0; }",
    );
    unsafe {
        let doc = host.document_mut();
        let chat = doc.create_node(Tag::View);
        let rows = doc.create_node(Tag::View);
        doc.set_attr(chat, "data-testid", Some("chat"));
        doc.set_class_list(chat, "chat");
        doc.set_class_list(rows, "rows");
        doc.insert_node(chat, rows, std::ptr::null_mut());
        doc.insert_node(doc.root, chat, std::ptr::null_mut());
    }
    host.commit_current();
    assert_eq!(host.scroll_container_for_test(Some("chat"), 0.0, -120.0), Some((0.0, -120.0)));
    assert_eq!(host.scroll_container_for_test(Some("chat"), 0.0, -700.0), Some((0.0, -480.0)));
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
        let doc = host.document_mut();
        let root = doc.root;
        let mut add = |parent, class| {
            let child = doc.create_node(Tag::View);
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
            let root = host.document().root;
            host.document_mut().set_scroll_offset(root, 0.0, outer);
            host.document_mut().set_scroll_offset(list, 0.0, inner);
        }
        let scene = host.build_scene(390.0, 844.0, 1.0);
        let at = |node| scene.records.iter().position(|r| r.node_ptr == node as usize).unwrap();
        let button = &scene.records[at(fab)];
        assert_eq!((button.bounds.x, button.bounds.y), (326.0, 780.0));
        assert!(at(page) < at(fab) && at(fab) < at(over));
        assert_eq!(scene.records.iter().filter(|r| r.node_ptr == fab as usize).count(), 1);
        assert_eq!(unsafe { host.document().hit_test(350.0, 800.0) }, fab);
        if outer == 0.0 {
            assert_eq!(unsafe { host.document().hit_test(365.0, 800.0) }, over);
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
        let doc = host.document_mut();
        let root = doc.root;
        let mut add = |parent, class| {
            let child = doc.create_node(Tag::View);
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
        let root = host.document().root;
        unsafe { host.document_mut().set_scroll_offset(root, 0.0, scroll_y) };
        let scene = host.build_scene(390.0, 844.0, 1.0);
        let at = |node| scene.records.iter().position(|r| r.node_ptr == node as usize).unwrap();
        let rec = &scene.records[at(badge)];
        // Positioned relative to `.card` at (30, 120), NOT pinned to viewport (12, 8).
        assert_eq!((rec.bounds.x, rec.bounds.y), (42.0, 128.0 - scroll_y));
        // `.card` is a stacking context (paints above in-flow `.tail`) and traps `.badge`
        // inside its own subtree (before later positioned `.later`), not lifted to root.
        assert!(at(tail) < at(card) && at(card) < at(badge) && at(badge) < at(later));
        assert_eq!(unsafe { host.document().hit_test(50.0, 136.0 - scroll_y) }, badge);
    }
}

/// A scrolled box that stops to scroll draws its content where it starts, and one with `overflow: hidden` keeps it where
/// it is (Chromium: 0 and 10). When the box scrolls again, the content stands where it was.
#[test]
fn gpui_a_box_that_stopped_scrolling_draws_its_content_at_the_start() {
    let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
    let js = format!(
        "var sc = __bn.create({view}); var it = __bn.create({view}); \
         __bn.attr(it, 'style', 'height: 300px; flex-shrink: 0; background-color: red'); \
         __bn.insert(sc, it, null); __bn.insert(__bn.root(), sc, null); __bn.commit();",
        view = Tag::View as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "gpui_stopped.js").expect("eval");
    let (sc, item) = unsafe {
        let sc = (&(*host.document().root).children)[0];
        (sc, (&(*sc).children)[0])
    };
    let drawn = |host: &mut BakeDesktopHost, overflow: &str| {
        let style = format!("width: 200px; height: 100px; flex-shrink: 0; overflow: {overflow}");
        unsafe { host.document_mut().set_attr(sc, "style", Some(&style)) };
        let scene = host.build_scene(320.0, 480.0, 1.0);
        scene.records.iter().find(|r| r.node_ptr == item as usize).expect("the item is drawn").bounds.y
    };
    let start = drawn(&mut host, "auto");
    unsafe { host.document_mut().scroll_to(sc, 0.0, 10.0, false) };
    let seen = ["auto", "visible", "auto", "hidden", "auto"].map(|overflow| start - drawn(&mut host, overflow));
    assert_eq!(seen, [10.0, 0.0, 10.0, 10.0, 10.0]);
}
