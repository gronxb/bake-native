use std::sync::{Arc, Mutex};

use bake_host_gpui::{
    BakeDesktopHost, DesktopHostHandle, DesktopModuleResult, GpuiVirtualListState, JsiValue,
    PaintContent, SlotEvent,
};
use bake_core::baked::{compute_hbc_identity, encode_baked_from_doc};
use bake_core::doc::Doc;
use bake_host_gpui::native_host::GpuiNativeHost;
use bake_core::style_keys::{HANDLER_PRESS, HANDLER_SCROLL, StyleKey, UNIT_POINT};
use bake_core::tags::Tag;

fn snapshot_doc() -> Box<Doc<GpuiNativeHost>> {
    Doc::new_with_host(GpuiNativeHost::new(), GpuiNativeHost::ROOT_ID)
}

#[test]
fn baked_image_reserves_its_bundle_aspect_ratio_before_decode() {
    let dir = std::env::temp_dir().join(format!("bake-image-layout-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(
        dir.join("manifest.json"),
        r#"{"assets":{"banner.png":{"width":120,"height":80}}}"#,
    ).unwrap();
    let baked = unsafe {
        let mut doc = snapshot_doc();
        let image = doc.create_node(Tag::Image);
        doc.set_image_source(image, "asset://banner.png");
        doc.set_attr(image, "width", Some("60"));
        doc.insert_node(doc.root, image, std::ptr::null_mut());
        encode_baked_from_doc(&doc, "image-layout", 100, compute_hbc_identity(&[]), 400.0, 300.0)
    };
    let mut host = BakeDesktopHost::new(400.0, 300.0, 2.0);
    host.set_bundle_dir(Some(dir.clone()));
    host.load_baked_first_frame(&baked, None).unwrap();
    std::fs::remove_dir_all(dir).unwrap();
    let image = unsafe { (&(*host.document().root).children)[0] };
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
        let mut build_doc = snapshot_doc();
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
        let mut build_doc = snapshot_doc();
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
fn gpui_baked_first_frame_and_live_js_follow_font_scale() {
    use bake_core::baked::encode_baked_from_doc;
    use bake_core::style_keys::UNIT_REM;

    let css = ".rem-box { width: 10rem; height: 2rem; } .px-box { width: 100px; height: 20px; }";
    let mut build_doc = snapshot_doc();
    unsafe {
        build_doc.load_stylesheet(css);
        let root = build_doc.root;
        let rem_box = build_doc.create_baked_node(Tag::View);
        build_doc.set_class_list(rem_box, "rem-box");
        build_doc.insert_node(root, rem_box, std::ptr::null_mut());

        let px_box = build_doc.create_baked_node(Tag::View);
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

#[path = "gpui_host_tests/lists.rs"]
mod lists;

#[path = "gpui_host_tests/modules.rs"]
mod modules;

#[path = "gpui_host_tests/chrome.rs"]
mod chrome;

#[path = "gpui_host_tests/scrolling.rs"]
mod scrolling;

#[path = "gpui_host_tests/dialogs.rs"]
mod dialogs;

#[path = "gpui_host_tests/input.rs"]
mod input;

#[path = "gpui_host_tests/composed_text.rs"]
mod composed_text;

#[path = "gpui_host_tests/text_field.rs"]
mod text_field;

#[path = "gpui_host_tests/text_names.rs"]
mod text_names;

#[path = "gpui_host_tests/paint.rs"]
mod paint;

#[path = "../../bake-core/tests/support/main_pointer.rs"]
#[allow(unsafe_op_in_unsafe_fn)]
mod main_pointer;

#[test]
fn a_desktop_answers_for_a_mouse() {
    main_pointer::check(snapshot_doc, true);
}
