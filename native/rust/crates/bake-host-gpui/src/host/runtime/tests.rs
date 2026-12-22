use super::*;
use bake_core::baked::encode_baked_from_doc;
use bake_core::tags::Tag;

fn sample_baked(label: &str, hbc_identity: u64) -> Vec<u8> {
    let mut doc = Doc::new_with_host(GpuiNativeHost::new(), GpuiNativeHost::ROOT_ID);
    unsafe {
        let n = doc.create_node(Tag::Text);
        doc.set_text(n, label);
        doc.insert_node(doc.root, n, std::ptr::null_mut());
        encode_baked_from_doc(&doc, "", 0, hbc_identity, 400.0, 300.0)
    }
}

fn text_bundle(label: &str) -> Vec<u8> {
    format!(
        r#"
        var tree = __bn.takeHydrationTree();
        if (tree && tree.children.length === 1) {{
            __bn.text(tree.children[0].h, {label:?});
        }} else {{
            var n = __bn.create({text});
            __bn.text(n, {label:?});
            __bn.insert(__bn.root(), n, null);
        }}
        __bn.commit();
        "#,
        text = Tag::Text as u32
    )
    .into_bytes()
}

fn root_texts(host: &BakeDesktopHost) -> Vec<String> {
    unsafe {
        (*host.doc.root)
            .children
            .iter()
            .filter_map(|&child| (*child).text.as_deref().map(str::to_owned))
            .collect()
    }
}

#[test]
fn load_bundle_falls_back_to_js_when_explicit_baked_mismatches_bundle() {
    let bundle_bytes = text_bundle("Live B");
    let wrong_id = compute_hbc_identity(&bundle_bytes) ^ 0xff;
    let stale_baked = sample_baked("Stale A", wrong_id);

    let mut host = BakeDesktopHost::new(400.0, 300.0, 1.0);
    host.load_bundle(&BundleSource {
        bundle_bytes,
        source_url: "app.js".to_string(),
        baked_bytes: Some(stale_baked),
        bundle_dir: None,
        screen: None,
        screen_params: None,
    })
    .expect("mismatched baked must fall back to JS instead of aborting load_bundle");

    assert!(!host.baked_loaded, "mismatched baked frame must not be loaded");
    assert_eq!(
        host.views_before_hermes, 0,
        "mismatched baked frame must create zero views"
    );
    assert_eq!(root_texts(&host), vec!["Live B"]);
}

#[test]
fn load_bundle_falls_back_to_js_when_explicit_baked_is_corrupt() {
    let bundle_bytes = text_bundle("Live After Corrupt");
    let mut host = BakeDesktopHost::new(400.0, 300.0, 1.0);
    host.load_bundle(&BundleSource {
        bundle_bytes,
        source_url: "app.js".to_string(),
        baked_bytes: Some(b"not a valid baked snapshot".to_vec()),
        bundle_dir: None,
        screen: None,
        screen_params: None,
    })
    .expect("corrupt baked must fall back to JS instead of aborting load_bundle");

    assert!(!host.baked_loaded);
    assert_eq!(host.views_before_hermes, 0);
    assert_eq!(root_texts(&host), vec!["Live After Corrupt"]);
}

#[test]
fn load_bundle_adopts_when_explicit_baked_matches_bundle() {
    let bundle_bytes = text_bundle("Matched Screen");
    let hbc_id = compute_hbc_identity(&bundle_bytes);
    let matching_baked = sample_baked("Matched Screen", hbc_id);

    let mut host = BakeDesktopHost::new(400.0, 300.0, 1.0);
    host.load_bundle(&BundleSource {
        bundle_bytes,
        source_url: "app.js".to_string(),
        baked_bytes: Some(matching_baked),
        bundle_dir: None,
        screen: None,
        screen_params: None,
    })
    .expect("matching baked loads and adopts");

    assert!(host.baked_loaded, "matching baked frame should load");
    assert_eq!(host.views_before_hermes, 1);
    assert_eq!(host.views_created_on_adopt, 0);
    assert_eq!(root_texts(&host), vec!["Matched Screen"]);
}

#[test]
fn hermes_direct_writes_and_fixed_text_reach_paint_without_layout() {
    use crate::scene::{PaintContent, build_scene_frame};
    use bake_core::style_keys::StyleKey;
    use bake_host::NativeHostConfig;
    let mut host = BakeDesktopHost::new(400., 300., 1.);
    let source = format!(
        r#"
        var b = __bn, label = b.create({text});
        b.style(label, {width}, 120, 0);
        b.style(label, {height}, 32, 0);
        b.style(label, {opacity}, 0.75, 0);
        b.text(label, '00:00');
        b.insert(b.root(), label);
        b.commit();
        "#,
        text = Tag::Text as u32,
        width = StyleKey::Width as u32,
        height = StyleKey::Height as u32,
        opacity = StyleKey::Opacity as u32,
    );
    host.boot_hermes_and_eval(source.as_bytes(), "mount.js").unwrap();
    let layouts = host.doc.layout_runs;
    let commits = host.doc.host.commit_count();
    let id = host.doc.host.view(GpuiNativeHost::ROOT_ID).unwrap().children[0];
    host.runtime
        .as_ref()
        .unwrap()
        .eval_bundle(
            b"b.translate(label, 9, 4); b.opacity(label, 0.5); b.text(label, '00:01');",
            "tick.js",
        )
        .unwrap();
    let slot = host.doc.host.view(id).unwrap();
    assert_eq!(slot.transform_direct.unwrap().matrix.tx, 9.);
    assert_eq!(slot.opacity_direct, Some(0.5));
    assert_eq!(slot.text_runs.as_ref().unwrap().runs[0].text, "00:01");
    // A compositor-only change must be read from the host even if DOM style differs.
    host.doc.host.set_opacity_direct(id, 0.375);
    let scene = unsafe { build_scene_frame(&host.doc, &host.text_edits) };
    let rec = &scene.records[0];
    assert_eq!(rec.opacity, 0.375);
    assert_eq!((rec.bounds.x, rec.bounds.y), (9., 4.));
    assert!(matches!(&rec.content, PaintContent::Text { text, .. } if text == "00:01"));
    assert_eq!(host.doc.layout_runs, layouts);
    assert_eq!(host.doc.host.commit_count(), commits);
    assert_eq!(host.views_created(), 1);
}

#[test]
fn reload_replaces_the_retained_table_and_adopts_the_new_snapshot() {
    let mut host = BakeDesktopHost::new(400., 300., 1.);
    host.boot_hermes_and_eval(&text_bundle("old"), "old.js").unwrap();
    let bundle_bytes = text_bundle("new");
    let baked_bytes = Some(sample_baked("new", compute_hbc_identity(&bundle_bytes)));
    host.reload_bundle(&BundleSource {
        bundle_bytes,
        source_url: "new.js".into(),
        baked_bytes,
        bundle_dir: None,
        screen: None,
        screen_params: None,
    })
    .unwrap();
    assert_eq!(host.views_before_hermes, 1);
    assert_eq!(host.views_created(), 1);
    assert_eq!(host.views_created_on_adopt, 0);
    let tree = crate::scene::retained::build_scene(&host.doc.host);
    assert_eq!(tree.nodes.len(), 2);
    assert_eq!(tree.view(&tree.nodes[1]).text_runs.as_ref().unwrap().runs[0].text, "new");
}

#[test]
fn native_list_scroll_recycles_the_same_slots_for_paint_and_hit_testing() {
    use bake_core::style_keys::StyleKey;
    let mut host = BakeDesktopHost::new(160., 80., 1.);
    let source = format!(
        r#"
        var b = __bn, list = b.create({list});
        b.style(list, {height}, 80, 0);
        b.style(list, {count}, 1000, 0);
        b.style(list, {item}, 20, 0);
        for (var i = 0; i < 8; i++) {{
            var slot = b.create({view});
            b.style(slot, {height}, 20, 0);
            b.style(slot, {width}, 160, 0);
            b.insert(list, slot);
        }}
        b.insert(b.root(), list);
        b.commit();
    "#,
        list = Tag::List as u32,
        view = Tag::View as u32,
        height = StyleKey::Height as u32,
        width = StyleKey::Width as u32,
        count = StyleKey::ListItemCount as u32,
        item = StyleKey::ListItemHeight as u32
    );
    host.boot_hermes_and_eval(source.as_bytes(), "list.js").unwrap();
    let list = unsafe { (&(*host.doc.root).children)[0] };
    unsafe { host.doc.list_scroll_to(list, 2000., false) };
    let frame = host.build_scene(160., 80., 1.);
    assert_eq!(unsafe { (*list).scroll_y }, 2000.);
    let tree = crate::scene::retained::build_scene(&host.doc.host);
    let row = tree.nodes.iter().find(|n| n.row == Some(100)).unwrap();
    let hit = unsafe { host.doc.hit_test(4., 4.) };
    assert!(!hit.is_null());
    assert!(std::ptr::eq(
        host.doc.host.retained(unsafe { &*hit }).unwrap(),
        tree.view(row)
    ));
    let rec = frame
        .records
        .iter()
        .find(|rec| rec.node_ptr == hit as usize)
        .unwrap();
    assert_eq!(rec.bounds.y, 0.);
    assert_eq!(host.views_created(), 9);
    // The final command wins even when the first asks for the current offset.
    for list_last in [false, true] {
        unsafe {
            if list_last {
                host.doc.scroll_to(list, 0., 100., false);
                host.doc.list_scroll_to(list, 2000., false);
            } else {
                host.doc.list_scroll_to(list, 2000., false);
                host.doc.scroll_to(list, 0., 100., false);
            }
        }
        host.commit_current();
        let expected = if list_last { 2000. } else { 100. };
        assert_eq!(unsafe { (*list).scroll_y }, expected);
        let scene = crate::scene::retained::build_scene(&host.doc.host);
        assert_eq!(scene.nodes[1].scroll, (0., expected));
    }
}

#[test]
fn timer_and_frame_batches_allow_cancellation_and_nested_requests() {
    let mut host = BakeDesktopHost::new(320., 240., 1.);
    host.boot_hermes_and_eval(br#"
        var interval = setInterval(function () {
            console.log("interval");
            clearInterval(interval);
            clearTimeout(later);
            setTimeout(function () { console.log("nested"); }, 0);
        }, 0);
        var later = setTimeout(function () { console.log("cancelled"); }, 0);
        requestAnimationFrame(function () {
            console.log("first frame");
            cancelAnimationFrame(other);
            requestAnimationFrame(function () { console.log("next frame"); });
        });
        var other = requestAnimationFrame(function () { console.log("cancelled"); });
    "#, "timers.js").unwrap();
    // Boot already ran the first timer batch.
    host.flush_rafs();
    let messages = |h: &BakeDesktopHost| h.logs().iter().map(|(_, s)| s.clone()).collect::<Vec<_>>();
    assert_eq!(messages(&host), ["interval", "first frame"]);
    host.flush_due_timers();
    host.flush_rafs();
    assert_eq!(messages(&host), ["interval", "first frame", "nested", "next frame"]);
    assert!(!host.has_pending_timers_or_rafs());
}

#[test]
fn reload_discards_pending_js_timers_and_frames_before_ids_are_reused() {
    let mut host = BakeDesktopHost::new(320., 240., 1.);
    let js = b"setInterval(function(){}, 60000); requestAnimationFrame(function(){});";
    host.boot_hermes_and_eval(js, "old.js").unwrap();
    assert!(host.ms_until_next_timer().is_some() && host.has_pending_rafs());
    host.reset_document();
    assert!(!host.has_pending_timers_or_rafs());
    host.boot_hermes_and_eval(b"clearInterval(setInterval(function(){}, 0)); cancelAnimationFrame(requestAnimationFrame(function(){}));", "new.js").unwrap();
    assert!(!host.has_pending_timers_or_rafs());
}

#[test]
fn dialogs_are_fenced_by_document_and_window_lifetime() {
    use crate::host::{DesktopModuleResult::Sync, services};
    let mut a = BakeDesktopHost::new(320., 240., 1.);
    let b = BakeDesktopHost::new(320., 240., 1.);
    a.boot_hermes_and_eval(b"console.log('booted')", "test.js").unwrap();
    assert!(a.runtime.is_some());
    b.set_native_window(22);
    let front = b.state.dialogs.reserve(b.native_window(), "token".into());
    assert_eq!(
        services::invoke(&mut a.state, 0, "BakeDialogs", "canPresentAlert", &[]),
        Sync(Ok(JsiValue::Bool(false)))
    );
    assert_eq!(
        services::invoke(&mut a.state, 1, "BakeDialogs", "showAlert", &[]),
        Sync(Err(crate::dialogs::ERR_NO_WINDOW.to_owned()))
    );
    a.set_native_window(11);
    assert_eq!(a.native_window(), 11);
    #[cfg(target_os = "macos")]
    assert_eq!(
        services::invoke(&mut a.state, 0, "BakeDialogs", "canPresentAlert", &[]),
        Sync(Ok(JsiValue::Bool(true)))
    );
    let one = a.state.dialogs.reserve(a.native_window(), "token".into());
    a.set_native_window(11);
    assert!(one.pending());
    assert_eq!(
        services::invoke(&mut a.state, 0, "BakeDialogs", "dismissAlert", &[JsiValue::String("token".into())]),
        Sync(Ok(JsiValue::Null))
    );
    assert!(!one.pending());
    let two = a.state.dialogs.reserve(a.native_window(), "2".into());
    a.reset_document();
    assert!(!two.pending());
    let three = a.state.dialogs.reserve(a.native_window(), "3".into());
    a.clear_native_window();
    assert_eq!(a.native_window(), 0);
    assert!(!three.pending());
    assert!(front.pending());
    drop(b);
    assert!(!front.pending());
}

#[test]
fn screen_size_is_published_separately_from_window_viewport_and_preserved_across_reload() {
    let mut host = BakeDesktopHost::new(400., 300., 2.);
    host.set_screen_size(1920., 1080., 2.);
    let script = br#"
        console.log("init:" + globalThis.__bnViewport.width + "x" + globalThis.__bnViewport.height
            + "/" + globalThis.__bnScreenMetrics.width + "x" + globalThis.__bnScreenMetrics.height);
        globalThis.__bnHostListeners.resize = [function() {
            console.log("resize:" + globalThis.__bnViewport.width + "x" + globalThis.__bnViewport.height
                + "/" + globalThis.__bnScreenMetrics.width + "x" + globalThis.__bnScreenMetrics.height);
        }];
    "#;
    host.boot_hermes_and_eval(script, "dims.js").unwrap();
    host.set_screen_size(2560., 1440., 2.);
    let logs: Vec<String> = host.logs().iter().map(|(_, s)| s.clone()).collect();
    assert_eq!(logs, vec!["init:400x300/1920x1080", "resize:400x300/2560x1440"]);

    host.reset_document();
    host.boot_hermes_and_eval(script, "dims-reload.js").unwrap();
    let last = host.logs().last().map(|(_, s)| s.as_str());
    assert_eq!(last, Some("init:400x300/2560x1440"));
}
