use super::*;

#[test]
fn gpui_modal_contains_wheels_but_allows_its_inner_scroll_view_to_move() {
    let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
    host.load_stylesheet(
        r#"
        .outer { width: 320px; height: 300px; overflow-y: auto; flex-shrink: 0; }
        .modal { position: fixed; inset: 0; width: 320px; height: 480px;
                 display: flex; flex-direction: column; margin: 0; padding: 0; border: none; }
        .body { height: 60px; }
        .inner { width: 200px; height: 100px; overflow-y: auto; }
        .tall { height: 900px; flex-shrink: 0; }
        "#,
    );
    // A renderer Modal has no showModal() entry in the document's overlay stack.
    let js = format!(
        r#"
        function add(parent, tag, name) {{
            var node = __bn.create(tag);
            __bn.className(node, name);
            __bn.insert(parent, node, null);
            return node;
        }}
        var outer = add(__bn.root(), {scroll}, "outer");
        __bn.handlers(outer, {wheel});
        var modal = add(outer, {modal}, "modal");
        __bn.attr(modal, "open", "");
        add(modal, {view}, "body");
        var inner = add(modal, {scroll}, "inner");
        add(inner, {view}, "tall");
        add(outer, {view}, "tall");
        add(__bn.root(), {view}, "tall");
        globalThis.__bnDispatch = function(key, type) {{
            if (type === "wheel") console.log("outer wheel");
            return 0;
        }};
        __bn.commit();
        "#,
        view = Tag::View as u32,
        scroll = Tag::ScrollView as u32,
        modal = Tag::Modal as u32,
        wheel = bake_core::style_keys::HANDLER_WHEEL,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "modal_wheel.js").expect("eval");
    host.build_scene(320.0, 480.0, 1.0);
    let root = host.document().root;
    let outer = unsafe { (&(*root).children)[0] };
    let modal = unsafe { (&(*outer).children)[0] };
    let inner = unsafe { (&(*modal).children)[1] };
    assert!(!host.document().overlays.is_modal(modal));
    assert!(!unsafe { host.document().root_scroll_locked() });
    assert!(unsafe { host.document().node_scroll_metrics(outer).1.1 } > 0.0);
    assert!(unsafe { host.document().content_height() } > 480.0);

    assert!(!host.handle_scroll(20.0, 20.0, 0.0, 40.0), "modal body");
    assert!(host.handle_scroll(20.0, 90.0, 0.0, 40.0));
    assert_eq!(unsafe { (*inner).scroll_y }, 40.0);
    assert!(host.handle_scroll(20.0, 90.0, 0.0, 1000.0));
    assert!(!host.handle_scroll(20.0, 90.0, 0.0, 40.0), "inner at end");
    assert_eq!(unsafe { ((*outer).scroll_y, (*root).scroll_y) }, (0.0, 0.0));
    assert!(!host.logs().iter().any(|(_, msg)| msg == "outer wheel"));
}

#[test]
fn gpui_modal_dialog_backdrop_inert_blocking_closerequest_and_open_sheet() {
    let mut host = BakeDesktopHost::new(400.0, 500.0, 2.0);
    host.load_stylesheet(
        r#"
        .page { width: 400px; height: 900px; background-color: #ffffff; }
        .bg-btn { width: 120px; height: 40px; background-color: #e4e4e7; }
        bake-modal:not([open]) { display: none; }
        bake-modal.my-modal { width: 200px; height: 120px; background-color: #ffffff; }
        .modal-btn { width: 80px; height: 32px; background-color: #2563eb; }
        bake-modal.my-sheet { width: 220px; height: 100px; background-color: #fafafa; }
        "#,
    );

    let js = format!(
        r#"
        var root = __bn.root();
        var page = __bn.create({div});
        __bn.className(page, "page");

        var bgBtn = __bn.create({button});
        __bn.attr(bgBtn, "role", "button");
        __bn.className(bgBtn, "bg-btn");
        __bn.handlers(bgBtn, {press});
        __bn.insert(page, bgBtn, null);

        var dlg = __bn.create({dialog});
        __bn.className(dlg, "my-modal");
        var modalBtn = __bn.create({button});
        __bn.attr(modalBtn, "role", "button");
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
        div = Tag::View as u32,
        button = Tag::View as u32,
        dialog = Tag::Modal as u32,
        press = HANDLER_PRESS,
    );

    host.boot_hermes_and_eval(js.as_bytes(), "modal_dialog.js")
        .expect("eval modal_dialog");

    // 1. showModal() sets has_modal() and root_scroll_locked()
    assert!(host.document().has_modal(), "dialog.showModal() must set has_modal()");
    assert!(unsafe { host.document().root_scroll_locked() }, "modal must lock root scroll");

    let modal_scene = host.build_modal_scene(400.0, 534.0);
    assert!(modal_scene.records.iter().any(|r| r.tag == Tag::Modal));
    assert!(!modal_scene.records.iter().any(|r| r.bg_argb == 0x8000_0000));

    // Split page scene omits modal when rendered separately above titlebar
    let page_only = host.build_scene_split(400.0, 500.0, 2.0, false);
    assert!(
        !page_only.records.iter().any(|r| r.tag == Tag::Modal),
        "split page scene must omit modal dialog"
    );

    // 3. Clicking on inert background button / background (top-left 10, 10) must NOT fire bg_clicked
    //    and must NOT light-dismiss the modal
    let _ = host.handle_click(10.0, 10.0);
    assert!(
        !host.logs().iter().any(|(_, m)| m == "bg_clicked"),
        "inert page behind modal must not receive clicks, logs={:?}",
        host.logs()
    );
    assert!(host.document().has_modal(), "clicking background must NOT light-dismiss modal");

    // 4. Scrolling behind modal must NOT scroll document root
    assert!(!host.handle_scroll(10.0, 10.0, 0.0, 120.0));
    assert_eq!(unsafe { (*host.document().root).scroll_y }, 0.0);

    // 5. Clicking the button INSIDE the modal fires modal_btn_clicked
    let btn_rec = modal_scene
        .records
        .iter()
        .find(|r| r.tag == Tag::View && r.bg_argb == 0xFF25_63EB)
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
    assert!(host.document().has_modal(), "preventDefault() on cancel must keep modal open");

    // 7. Second Escape dispatches closerequest -> JS closes modal
    assert!(host.handle_key_down("escape", false));
    assert!(host.logs().iter().any(|(_, m)| m == "cancel:closed"));
    assert!(!host.document().has_modal(), "second Escape must close modal");
    unsafe { host.document_mut().clear_modal_viewport() };

    // 8. Non-modal `<dialog open>` renders as a sheet with soft dim (0x33000000) and click-outside dismiss
    let sheet_node = unsafe {
        let page = (&(*host.document().root).children)[0];
        (&(*page).children)[2]
    };
    unsafe { host.document_mut().set_attr(sheet_node, "open", Some("")) };
    let sheet_scene = host.build_scene(400.0, 500.0, 2.0);
    assert!(!host.document().has_modal());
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
        bake-modal.full { position: fixed; inset: 0; width: 100%; height: 100%; max-width: none; max-height: none;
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
        __bn.attr(btn, "role", "button");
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
        div = Tag::View as u32,
        button = Tag::View as u32,
        dialog = Tag::Modal as u32,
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
    let dialog = scene.records.iter().find(|r| r.tag == Tag::Modal).expect("dialog record");
    assert_eq!((dialog.bounds.y, dialog.bounds.h), (0.0, 802.0), "{:?}", dialog.bounds);
    assert_eq!(visible(dialog).h, 802.0, "dialog clipped: {:?} clip {:?}", dialog.bounds, dialog.clip_rect);
    let btn = scene.records.iter().find(|r| r.tag == Tag::View && r.bg_argb == 0xFF23_201E).expect("dock button record");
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
        bake-modal.full { position: fixed; inset: 0; width: 100%; height: 100%; max-width: none; max-height: none;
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
        div = Tag::View as u32,
        dialog = Tag::Modal as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "titlebar_modal.js")
        .expect("eval titlebar_modal");
    // What the desktop window does for a window with a title bar.
    host.set_modal_insets(desktop_modal_insets(true));
    host.build_scene_split(1024.0, 768.0, 1.0, false);
    let scene = host.build_modal_scene(1024.0, 768.0 + TITLEBAR_HEIGHT);

    let dialog = scene.records.iter().find(|r| r.tag == Tag::Modal).expect("dialog record");
    assert_eq!((dialog.bounds.y, dialog.bounds.h), (0.0, 768.0 + TITLEBAR_HEIGHT), "the modal still covers the window: {:?}", dialog.bounds);
    let bar = scene
        .records
        .iter()
        .find(|r| r.tag == Tag::View && r.bounds.h == 30.0)
        .expect("top bar record");
    assert_eq!(bar.bounds.y, TITLEBAR_HEIGHT, "the top bar starts below the title bar: {:?}", bar.bounds);
}

/// App CSS in the form `bake build` emits it: cascade layers lowered to ID specificity
/// (`:not(#_#_#_)`), so a reset outranks any class selector. It reaches the dev overlay through
/// every channel: a reset of what the overlay declares, inherited text properties set on the
/// page, and properties the overlay never declares.
const HOSTILE_APP_CSS: &str = r#"
*:not(#_#_#_), :not(#_#_#_)::before, :not(#_#_#_)::after {
  box-sizing: content-box; margin: 7px; padding: 0; border: 0 solid; border-color: #ff00ff;
}
html:not(#_#_#_), body:not(#_#_#_) {
  line-height: 1.5; color: #00ff00; letter-spacing: 0.2em; text-transform: uppercase;
  font-size: 20px; font-family: serif; font-weight: 900; text-align: center; white-space: nowrap;
}
bake-container:not(#_#_#_#_#_#_), bake-text:not(#_#_#_#_#_#_), [role=button]:not(#_#_#_#_#_#_) {
  background-color: #0000ff; border-radius: 0; gap: 40px; opacity: 0.5; min-height: 60px;
}
bake-modal:not(#_#_#_#_#_#_) { max-width: 50%; max-height: 50%; inset: 40px; background-color: #ffffff; }
.app:not(#_#_#_#_#_#_) { padding: 30px; }
"#;

/// What the dev overlay looks like: each node's class, frame and computed style, and each modal
/// paint record's box, background and border, with `app_css` loaded before it.
fn render_dev_overlay(app_css: &str) -> (Vec<String>, f32) {
    use bake_core::node::Node;
    use bake_host_gpui::{TITLEBAR_HEIGHT, desktop_modal_insets};
    let overlay = include_str!("../../../../../../packages/core/src/dev-overlay.js");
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
        div = Tag::View as u32,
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
    let dialog = unsafe { (*host.document().root).children.iter().copied().find(|&c| (*c).kind == Tag::Modal) }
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
            "paint {:?} {:?} bg={:08x} radius={:?} border={:?}/{:?}/{:?} opacity={}",
            r.tag, r.bounds, r.bg_argb, r.radius, r.border_widths, r.border_colors, r.border_styles, r.opacity,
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
fn gpui_overlay_above_modal_paints_in_modal_window_coordinates() {
    use bake_host_gpui::{TITLEBAR_HEIGHT, desktop_modal_insets};
    let mut host = BakeDesktopHost::new(1024.0, 768.0, 1.0);
    host.load_stylesheet(
        r#"
        body { margin: 0; }
        bake-modal.layer {
          position: fixed; inset: 0; width: 100vw; height: 100dvh;
          max-width: none; max-height: none; margin: 0; border: none; padding: 0;
        }
        .modal-box { position: absolute; top: 40px; left: 30px; width: 160px; height: 60px; background-color: #2563eb; }
        .above-box { position: absolute; top: 40px; left: 30px; width: 160px; height: 60px; background-color: #16a34a; }
        .above-bottom { position: absolute; left: 0; right: 0; bottom: 0; height: 24px; background-color: #dc2626; }
        "#,
    );
    let js = format!(
        r#"
        var modal = __bn.create({dialog});
        __bn.className(modal, "layer");
        __bn.attr(modal, "data-bake-level", "1");
        __bn.attr(modal, "aria-modal", "true");
        var modalBox = __bn.create({div});
        __bn.className(modalBox, "modal-box");
        __bn.insert(modal, modalBox, null);
        __bn.insert(__bn.root(), modal, null);

        var above = __bn.create({dialog});
        __bn.className(above, "layer");
        __bn.attr(above, "data-bake-level", "2");
        __bn.attr(above, "data-bake-pass", "true");
        var aboveBox = __bn.create({div});
        __bn.className(aboveBox, "above-box");
        var aboveBottom = __bn.create({div});
        __bn.className(aboveBottom, "above-bottom");
        __bn.insert(above, aboveBox, null);
        __bn.insert(above, aboveBottom, null);
        __bn.insert(__bn.root(), above, null);

        __bn.showModal(modal);
        __bn.showModal(above);
        __bn.commit();
        "#,
        dialog = Tag::Modal as u32,
        div = Tag::View as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "overlay_above_modal.js").expect("eval");
    host.set_modal_insets(desktop_modal_insets(true));

    // Split page scene omits both the modal AND the pass-through overlay stacked above it.
    let page_only = host.build_scene_split(1024.0, 768.0, 1.0, false);
    assert!(
        !page_only.records.iter().any(|r| r.bg_argb == 0xFF25_63EB || r.bg_argb == 0xFF16_A34A),
        "split page scene must not paint modal or overlay stacked above modal"
    );

    // Modal overlay scene (full window height = 768 + TITLEBAR_HEIGHT = 802) paints BOTH in
    // exact window coordinates with the above-overlay painted AFTER the modal!
    let modal_scene = host.build_modal_scene(1024.0, 768.0 + TITLEBAR_HEIGHT);
    let modal_idx = modal_scene
        .records
        .iter()
        .position(|r| r.bg_argb == 0xFF25_63EB)
        .expect("modal box painted in modal scene");
    let above_idx = modal_scene
        .records
        .iter()
        .position(|r| r.bg_argb == 0xFF16_A34A)
        .expect("overlay-above-modal box painted in modal scene");
    let bottom_rec = modal_scene
        .records
        .iter()
        .find(|r| r.bg_argb == 0xFFDC_2626)
        .expect("overlay-above-modal bottom strip painted in modal scene");

    assert!(modal_idx < above_idx, "overlay above modal must paint after modal");
    assert_eq!(modal_scene.records[modal_idx].bounds, modal_scene.records[above_idx].bounds);
    assert_eq!(
        (bottom_rec.bounds.y + bottom_rec.bounds.h - (768.0 + TITLEBAR_HEIGHT)).abs() < 0.5,
        true,
        "overlay above modal must reach full window bottom (802), got {:?}",
        bottom_rec.bounds
    );

    // Combined scene (build_scene_split(..., true)) also gives the overlay-above-modal the modal_viewport.
    let combined = host.build_scene_split(1024.0, 768.0, 1.0, true);
    let combined_bottom = combined
        .records
        .iter()
        .find(|r| r.bg_argb == 0xFFDC_2626)
        .expect("combined scene must paint overlay-above-modal bottom strip without clipping to 768");
    assert!((combined_bottom.bounds.y + combined_bottom.bounds.h - (768.0 + TITLEBAR_HEIGHT)).abs() < 0.5);
}
