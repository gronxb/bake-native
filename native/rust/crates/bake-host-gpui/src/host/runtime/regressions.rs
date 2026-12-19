use super::*;
use bake_core::style_keys::{HANDLER_LOAD, HANDLER_POINTER, HANDLER_PRESS, HANDLER_WHEEL};
use bake_core::tags::Tag;

#[test]
fn failed_second_boot_keeps_the_original_wake_context_until_runtime_drop() {
    let mut host = BakeDesktopHost::new(100., 100., 1.);
    host.boot_hermes_and_eval(b"var alive = true;", "first.js")
        .unwrap();
    let original = Arc::downgrade(host.worker_wake_target.as_ref().unwrap());
    assert!(
        host.boot_hermes_and_eval(b"throw Error('failed')", "second.js")
            .is_err()
    );
    assert!(original.upgrade().is_some());
    host.runtime
        .as_ref()
        .unwrap()
        .eval_bundle(b"if (!alive) throw Error()", "probe.js")
        .unwrap();
    host.boot_hermes_and_eval(b"var fresh = true;", "third.js")
        .unwrap();
    assert!(original.upgrade().is_none());
}

#[test]
fn absolute_pivot_matches_hit_and_accessibility_after_layout_only_resize() {
    let mut host = BakeDesktopHost::new(100., 100., 1.);
    host.load_stylesheet("body { margin: 0 } #pivot { width: 100%; height: 80px; transform: scale(0.5); transform-origin: 20px 0; background-color: red }");
    let node = unsafe {
        let node = host.doc.create_node(Tag::View);
        host.doc.set_attr(node, "role", Some("button"));
        host.doc.set_attr(node, "id", Some("pivot"));
        host.doc
            .insert_node(host.doc.root, node, std::ptr::null_mut());
        node
    };
    for width in [100., 200.] {
        let frame = host.build_scene(width, 100., 1.);
        let paint = frame
            .records
            .iter()
            .find(|r| r.node_ptr == node as usize)
            .unwrap()
            .bounds;
        let tree = host.a11y_tree().unwrap();
        let bounds = tree.find_by_test_id("pivot").unwrap().frame;
        assert!((paint.x - 10.).abs() < 0.001, "{paint:?}");
        assert_eq!(paint.w, width / 2.);
        assert!((paint.x - bounds.x).abs() < 0.001);
        assert_eq!((paint.y, paint.w, paint.h), (bounds.y, bounds.w, bounds.h));
        assert_eq!(unsafe { host.doc.hit_test(12., 10.) }, node);
        assert_ne!(unsafe { host.doc.hit_test(8., 10.) }, node);
    }
}

#[test]
fn synchronous_handlers_can_remove_the_hit_before_default_actions() {
    for event in ["wheel", "focus", "blur", "pointerover"] {
        let mut host = BakeDesktopHost::new(200., 100., 1.);
        host.load_stylesheet("body { margin: 0 } .field { display: block; height: 40px; width: 150px } .pad { height: 500px }");
        let source = format!(
            r#"
            var b = __bn, root = b.root();
            function add(tag, cls) {{
                var n = b.create(tag);
                b.className(n, cls);
                b.insert(root, n);
                return n;
            }}
            var target = add({input}, "field"), other = add({input}, "field");
            add({div}, "pad");
            b.handlers(target, {mask});
            globalThis.__bnDispatch = function(key, type) {{
                if (type === "{event}") {{
                    b.remove(root, target);
                    b.commit();
                    console.log("removed");
                }} else if (type === "press" || type === "pointerdown") console.log("stale");
                return 1;
            }};
            if ("{event}" === "blur") b.focus(other, false);
            b.commit();
        "#,
            input = Tag::TextInput as u32,
            div = Tag::View as u32,
            mask = HANDLER_WHEEL | HANDLER_POINTER | HANDLER_PRESS
        );
        host.boot_hermes_and_eval(source.as_bytes(), "remove.js")
            .unwrap();
        let removed_id = unsafe { u64::from((*(&(*host.doc.root).children)[0]).layout_id) };
        match event {
            "wheel" => {
                host.handle_scroll(10., 10., 0., 40.);
            }
            "pointerover" => {
                host.handle_pointer_down(10., 10.);
            }
            _ => {
                host.handle_click(10., 10.);
            }
        }
        assert!(
            host.logs().iter().any(|(_, m)| m == "removed"),
            "{event}: {:?}",
            host.logs()
        );
        assert!(!host.logs().iter().any(|(_, m)| m == "stale"), "{event}");
        assert_eq!(unsafe { (*host.doc.root).scroll_y }, 0., "{event}");
        assert!(host.live_node(removed_id).is_none(), "{event}");
        assert!(!host.text_edits.contains_key(&removed_id), "{event}");
    }
}

#[test]
fn reload_ignores_old_decode_and_load_can_remove_another_matching_image() {
    let mut host = BakeDesktopHost::new(100., 100., 1.);
    let old = host.state.host_handle.clone();
    host.bundle_image_sizes = Some(HashMap::new());
    host.reload_bundle(&BundleSource {
        bundle_bytes: b"var b = __bn;".to_vec(),
        source_url: "new.js".into(),
        baked_bytes: None,
        bundle_dir: None,
        screen: None,
        screen_params: None,
    })
    .unwrap();
    assert!(host.bundle_image_sizes.is_none());
    let source = format!(
        r#"
        function image() {{
            var n = b.create({image});
            b.image(n, "asset://same.png");
            b.handlers(n, {HANDLER_LOAD});
            b.insert(b.root(), n);
            return n;
        }}
        var first = image(), second = image();
        globalThis.__bnDispatch = function(key, type, n, extra) {{
            if (type === "load") {{
                console.log("load:" + extra.naturalWidth);
                if (key === b.key(first)) b.remove(b.root(), second);
                b.commit();
            }}
            return 1;
        }};
        b.commit();
    "#,
        image = Tag::Image as u32
    );
    host.runtime
        .as_ref()
        .unwrap()
        .eval_bundle(source.as_bytes(), "images.js")
        .unwrap();
    host.media_cache.mark_pending_if_absent("asset://same.png");
    old.notify_image_decoded("asset://same.png".into(), Ok((99., 99.)));
    host.drain_host_commands();
    assert!(host.decoded_image_notified.is_empty());
    host.state
        .host_handle
        .notify_image_decoded("asset://same.png".into(), Ok((24., 32.)));
    host.drain_host_commands();
    let loads: Vec<_> = host
        .logs()
        .iter()
        .filter_map(|(_, m)| m.strip_prefix("load:"))
        .collect();
    assert_eq!(loads, ["24"]);
}

#[test]
fn final_drop_releases_focus_and_detached_fields_lose_edits() {
    let mut host = BakeDesktopHost::new(100., 100., 1.);
    unsafe {
        let first = host.doc.create_baked_node(Tag::TextInput);
        host.doc
            .insert_node(host.doc.root, first, std::ptr::null_mut());
        host.set_focus_with_events(first, false);
        assert!(host.text_edits.contains_key(&u64::from((*first).layout_id)));
        host.doc.remove_node(host.doc.root, first);
        host.commit_current();
        assert!(host.text_edits.is_empty());

        // Hold the creator reference across teardown to inspect the remaining count.
        let second = host.doc.create_node(Tag::TextInput);
        host.doc
            .insert_node(host.doc.root, second, std::ptr::null_mut());
        host.set_focus_with_events(second, false);
        drop(host);
        assert_eq!((*second).refs.load(Ordering::Acquire), 1);
        Doc::release_node_async(second);
    }
}
