//! Run the same Hermes history against three concrete document layouts.
use bake_core::baked::{encode_baked_from_doc, load_baked};
use bake_core::doc::{CommitStats, Doc, HostCallbacks};
use bake_core::style_keys::{HANDLER_LAYOUT, StyleKey, UNIT_POINT};
use bake_core::tags::Tag;
use bake_host::{HostCall, MockHostConfig, NativeHostConfig};
use bake_jsi::doc_ops;
use bake_jsi::{BakeRuntime, JsiDocHandle, JsiEnvC, JsiValue, bake_jsi_runtime_free, bake_jsi_runtime_new};
use std::ffi::c_void;
use std::ptr::{null, null_mut};
use std::time::{Duration, Instant};

const ROOT: *mut c_void = 1 as *mut c_void;

unsafe extern "C" fn create(ctx: *mut c_void, _: u32) -> *mut c_void {
    let count = unsafe { &mut *ctx.cast::<usize>() };
    *count += 1;
    (*count + 1) as *mut c_void
}

unsafe extern "C" fn committed(ctx: *mut c_void, stats: CommitStats) {
    unsafe { &mut *ctx.cast::<Vec<CommitStats>>() }.push(stats);
}

fn snapshot() -> Vec<u8> {
    let mut baker = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    unsafe {
        let node = baker.create_node(Tag::View);
        baker.set_style(node, StyleKey::Width, 100., UNIT_POINT);
        baker.set_style(node, StyleKey::Height, 32., UNIT_POINT);
        baker.insert_node(baker.root, node, null_mut());
        Doc::release_node_async(node);
        encode_baked_from_doc(&baker, "", 0, 42, 320., 480.)
    }
}

fn eval(rt: &BakeRuntime, source: &str) {
    rt.eval_bundle(source.as_bytes(), "history.js").unwrap();
}

/// The document as it is in memory now. Use the answer at once, and keep it over no call into JavaScript.
fn now<'a, H: NativeHostConfig>(doc: *mut Doc<H>) -> &'a Doc<H> {
    unsafe { &*doc }
}

/// JavaScript changes the document through a pointer of its own. So this holds no reference to it over a call into
/// JavaScript: beside one, the compiler can take an old value for the current one.
fn history<H: NativeHostConfig>(doc: *mut Doc<H>) {
    assert_eq!(std::mem::offset_of!(Doc<H>, core), 0);
    assert_eq!(
        JsiDocHandle::new(doc).ctx,
        unsafe { &raw mut (*doc).core }.cast()
    );
    load_baked(unsafe { &mut *doc }, &snapshot(), Some(42)).unwrap();
    unsafe {
        (&mut *doc).set_font_scale(1.25);
        (&mut *doc).commit(320., 480.);
    }
    let adopted = unsafe { (&(*now(doc).root).children)[0] };
    let original_view = unsafe { (*adopted).view };
    assert!(!original_view.is_null());

    let mut commits = Vec::<CommitStats>::new();
    let env = JsiEnvC {
        ctx: std::ptr::from_mut(&mut commits).cast(),
        on_commit: Some(committed),
        ..Default::default()
    };
    let rt = unsafe { BakeRuntime::new(doc, &env, 320., 480., 1.) };
    eval(
        &rt,
        r#"
        function check(ok, what) { if (!ok) throw Error(what); }
        check(__bnViewport.fontScale === 1.25, "font scale");
        var b = __bn, root = b.root(), box = b.takeHydrationTree().children[0].h;
        check(b.takeHydrationTree() === null, "adopt twice");
        check(b.rect(box).width === 100, "snapshot width");
        b.commit();
    "#,
    );
    assert_eq!(unsafe { (*adopted).view }, original_view);
    assert_eq!(now(doc).live_nodes, 2);
    let layouts = now(doc).layout_runs;
    eval(
        &rt,
        r#"
        var move = b.bindTranslation(box);
        check(b.transform(box, 2, 0, 0, 2, 4, 8), "matrix");
        check(b.translate(box, 5, 6), "translation");
        check(move(11, -9), "bound translation");
        b.opacity(box, 0.5);
        check(b.commit().layoutMs === 0, "GPU relayout");
    "#,
    );
    assert_eq!(now(doc).layout_runs, layouts);
    let matrix = unsafe { (*adopted).direct_transform.unwrap() };
    assert_eq!((matrix.tx, matrix.ty), (11., -9.));
    assert_eq!(unsafe { (*adopted).direct_opacity }, Some(0.5));

    eval(
        &rt,
        r#"
        check(b.stylesheet(".tile { width: 24px; height: 80px; flex-shrink: 0; }"), "base");
        var scroll = b.create(3), tile = b.create(0);
        b.attr(scroll, "style", "width:100px; height:30px;");
        b.className(tile, "tile");
        b.handlers(tile, 5);
        b.attr(tile, "data-empty", "");
        b.insert(root, scroll, box);
        b.insert(scroll, tile);
        b.commit();
        check(b.computedStyle(tile, "width") === "24px", "base width");
        check(b.stylesheet(".tile { width:36px; }", "theme"), "load theme");
        b.commit();
        check(b.computedStyle(tile, "width") === "36px", "theme");
        var longValue = "a".repeat(620);
        check(b.stylesheet(".tile { width:48px; --long:" + longValue + "; }", "theme"), "replace");
        b.commit();
        check(b.computedStyle(tile, "width") === "48px", "replace width");
        check(b.computedStyle(tile, "--long") === longValue, "required length");
        check(b.scrollSize(scroll).height === 80, "scroll metrics");
        b.scrollTo(scroll, 0, 17, true);
        b.focus(tile, true);
        b.blur(box);
        check(__bakeMeasureText("16px Arial", "test") > 0, "measurement");
    "#,
    );
    let scroll = unsafe { (&(*now(doc).root).children)[0] };
    let tile = unsafe { (&(*scroll).children)[0] };
    assert_eq!(unsafe { (*scroll).scroll_y }, 17.);
    assert_eq!(now(doc).input.focused, tile);
    assert_eq!(unsafe { (*tile).handlers }, 5);
    assert_eq!(unsafe { (*tile).get_attr("data-empty") }, Some(""));

    eval(
        &rt,
        r#"
        b.blur(tile);
        b.attr(tile, "data-empty", null);
        check(b.stylesheet("", "theme"), "delete theme");
        var id = b.registerCustomView("MeterPanel"), custom = b.createCustom(id);
        check(id > 0 && b.registerCustomView("MeterPanel") === id, "custom ID");
        b.customPayload(custom, "demo");
        b.insert(root, custom);
        b.commit();
        check(b.computedStyle(tile, "width") === "24px", "restored width");
        check(b.customFloats(custom, new Float32Array([0, 7, 9]).subarray(1)), "floats");
    "#,
    );
    assert!(now(doc).input.focused.is_null());
    assert_eq!(unsafe { (*tile).get_attr("data-empty") }, None);

    // What the host did (#638), told by JavaScript through the C++ binding.
    eval(&rt, "b.focusReport(tile, true);");
    assert_eq!(now(doc).input.focused, tile);
    eval(&rt, "b.focusReport(tile);"); // No answer is not a blur.
    assert_eq!(now(doc).input.focused, tile);
    eval(&rt, "b.focusReport(tile, false);");
    assert!(now(doc).input.focused.is_null());
    let custom = unsafe { (&(*now(doc).root).children)[2] };
    let data = unsafe { (*custom).custom.as_ref().unwrap() };
    assert_eq!(data.floats.as_deref(), Some([7., 9.].as_slice()));
    assert_eq!(data.payload.as_deref(), Some("demo"));

    eval(
        &rt,
        &format!(
            r#"
        var mover = b.create({}), opacity = {}, unit = {};
        b.attr(mover, "style", "width:80px; height:40px; transition: opacity 200ms linear;");
        b.style(mover, opacity, 0.25, unit);
        b.insert(root, mover);
        b.commit();
    "#,
            Tag::View as u8,
            StyleKey::Opacity as u16,
            UNIT_POINT
        ),
    );
    commits.clear();
    eval(&rt, "b.commit();");
    assert!(commits.is_empty(), "idle commits must stay silent");
    eval(&rt, "b.style(mover, opacity, 0.9, unit); b.commit();");
    assert!(!now(doc).motion.is_empty());
    assert_eq!(commits.len(), 1);
    assert_eq!(commits[0].layout_ms, 0.);
    assert_eq!(commits[0].host_calls, 0);

    eval(&rt, "if (b.showPopover !== undefined) throw Error('unexpected popover API'); b.showModal(custom);");
    assert_eq!(now(doc).overlays.top_modal(), Some(custom));
    eval(&rt, "b.hideOverlay(custom);");
    assert!(!now(doc).overlays.is_open(custom));

    eval(
        &rt,
        r#"
        b.remove(root, box);
        check(!move(2, 3) && !b.translate(box, 1, 2), "removed transform");
        b.insert(root, box);
        b.clear(root);
        b.focus(tile, true);
        check(!b.customFloats(custom, [1,2]), "removed custom");
        check(b.computedStyle(tile, "width") === "", "removed style");
        box = scroll = tile = custom = mover = null;
    "#,
    );
    assert!(now(doc).input.focused.is_null());
    assert!(unsafe { (*now(doc).root).children.is_empty() });
    assert!(unsafe { (*adopted).removed });
    assert_eq!(unsafe { (*adopted).direct_transform.unwrap() }, matrix);
    let deadline = Instant::now() + Duration::from_secs(3);
    // Hades may finish finalizers on another thread. The bound function retains box.
    let mut freed = 0;
    for remaining in [2, 1] {
        while now(doc).live_nodes > remaining && Instant::now() < deadline {
            rt.collect_garbage();
            freed += unsafe { (&mut *doc).drain_release_queue() };
        }
        assert_eq!(now(doc).live_nodes, remaining);
        if remaining == 2 {
            eval(&rt, "check(!move(8, 9), 'detached setter'); move = null;");
        }
    }
    assert_eq!(freed, 5);
    assert!(rt.finalizer_stats().total_finalized >= 5);
}

#[test]
fn canvas_only_commit_notifies_the_presenter() {
    let mut doc = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
    let mut commits = Vec::<CommitStats>::new();
    let env = JsiEnvC {
        ctx: std::ptr::from_mut(&mut commits).cast(),
        on_commit: Some(committed),
        ..Default::default()
    };
    let rt = unsafe { BakeRuntime::new(&mut *doc, &env, 320., 480., 1.) };
    eval(&rt, "var b = __bn, canvas = b.createCustom(6); b.insert(b.root(), canvas); b.commit();");
    commits.clear();
    unsafe {
        use bake_core::{custom_view::CanvasFrame, node::{mark_dirty, DIRTY_CUSTOM}};
        let canvas = *(&(*doc.root).children).last().unwrap();
        (*canvas).custom.as_mut().unwrap().canvas = Some(CanvasFrame {
            width: 1, height: 1, rgba: vec![255, 0, 0, 255],
        }.into());
        mark_dirty(canvas, DIRTY_CUSTOM);
    }
    eval(&rt, "b.commit();");
    assert_eq!(commits.len(), 1, "a frame without layout must reach the presenter");
    assert_eq!(commits[0].host_calls, 0);
    assert_eq!(commits[0].layout_ms, 0.);
    eval(&rt, "b.commit();");
    assert_eq!(commits.len(), 1);
}

#[test]
fn legacy_history() {
    let mut created = 0usize;
    let host = HostCallbacks {
        ctx: std::ptr::from_mut(&mut created).cast(),
        create_view: Some(create),
        ..Default::default()
    };
    history(&raw mut *Doc::new(host, ROOT));
    assert_eq!(created, 5, "one view per node including the adopted view");
}

fn check_native(host: &MockHostConfig) {
    assert_eq!(host.views_created, 5);
    assert_eq!(host.views_released, 5);
    let translations: Vec<_> = host
        .calls
        .iter()
        .filter_map(|call| match call {
            HostCall::SetTransformDirect { transform, .. } => Some((transform.tx, transform.ty)),
            _ => None,
        })
        .collect();
    assert_eq!(translations, [(4., 8.), (5., 6.), (11., -9.)]);
    assert!(
        host.calls
            .iter()
            .any(|call| matches!(call, HostCall::SetOpacityDirect { opacity: 0.5, .. }))
    );
    assert!(host.calls.iter().any(|call| matches!(
        call,
        HostCall::SetScrollTo {
            y: 17.,
            animated: true,
            ..
        }
    )));
    assert!(host.calls.iter().any(
        |call| matches!(call, HostCall::SetCustom { payload, .. } if payload.floats == [7., 9.])
    ));
}

#[test]
fn mock_history() {
    let mut doc = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
    history(&raw mut *doc);
    check_native(&doc.host);
}

#[test]
fn c_vtable_history() {
    let mut host = MockHostConfig::new();
    host.with_c_vtable(|table| history(&raw mut *Doc::new_with_host(*table, ROOT)));
    check_native(&host);
}

#[test]
fn legacy_c_constructor_still_accepts_a_null_environment() {
    unsafe {
        assert!(bake_jsi_runtime_new(null_mut(), null(), 1., 1., 1.).is_null());
        let doc = bake_core::ffi::bake_doc_new(&Default::default(), ROOT);
        let runtime = bake_jsi_runtime_new(doc.cast(), null(), 1., 1., 1.);
        assert!(!runtime.is_null());
        bake_jsi_runtime_free(runtime);
        bake_core::ffi::bake_doc_free(doc);
    }
}

#[test]
fn creation_rejects_reserved_root_and_out_of_table_ids() {
    let mut doc = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
    let handle = JsiDocHandle::new(&mut *doc);
    unsafe {
        for id in [13, 14, 65, 255] {
            assert!(doc_ops::bake_jsi_core_create(handle.ctx, id).is_null());
        }
        let canvas = doc_ops::bake_jsi_core_create_custom(
            handle.ctx,
            bake_core::custom_view::CUSTOM_TYPE_CANVAS,
        );
        assert_eq!((*canvas).kind, Tag::Custom);
        assert_eq!((*canvas).custom_type_id(), 6);
        Doc::release_node_async(canvas);
        assert_eq!(doc.drain_release_queue(), 1);
    }
}

#[test]
fn a_keyed_move_keeps_every_view_and_a_refused_insert_says_why() {
    let mut doc = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
    let rt = runtime(&mut doc);
    eval(
        &rt,
        r#"
        function same(got, want, what) { if (got !== want) throw Error(what + ": " + got); }
        var b = __bn, root = b.root(), rows = [0, 1, 2].map(function () {
            var row = b.create(0);
            b.attr(row, "style", "width: 40px; height: 20px; flex-shrink: 0;");
            same(b.insert(root, row), undefined, "accepted insert");
            return row;
        });
        b.commit();
        same(b.insert(root, rows[2], rows[0]), undefined, "accepted move");
        b.insert(root, rows[1], rows[0]);
        b.commit();
        same([2, 1, 0].map(function (i) { return b.rect(rows[i]).y; }).join(), "0,20,40", "order");
        var gone = b.create(0), free = b.create(0);
        b.insert(rows[0], gone);
        b.remove(rows[0], gone);
        same(b.insert(gone, free), 1, "removed parent");
        same(b.insert(root, gone), 2, "removed child");
        same(b.insert(root, root), 2, "root");
        same(b.insert(rows[0], free, rows[1]), 3, "sibling of another parent");
        same(b.insert(root, rows[0], rows[0]), 3, "before itself");
        b.insert(rows[0], free);
        same(b.insert(free, rows[0]), 4, "cycle");
        b.commit();
        same([2, 1, 0].map(function (i) { return b.rect(rows[i]).y; }).join(), "0,20,40", "after refusals");
    "#,
    );
    assert_eq!(doc.host.views_created, 4);
    assert_eq!(doc.host.views_released, 0);
}

#[test]
fn reject_foreign_nodes_including_secondary_arguments() {
    let mut doc = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
    let foreign = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let handle = JsiDocHandle::new(&mut *doc);
    unsafe {
        let ops = &*handle.ops;
        let node = doc_ops::bake_jsi_core_create(handle.ctx, Tag::View as u8);
        assert_eq!(doc_ops::bake_jsi_core_is_live(handle.ctx, foreign.root), 0);
        assert_eq!(doc_ops::bake_jsi_core_is_live(handle.ctx, node), 1);
        doc_ops::bake_jsi_core_set_handlers(handle.ctx, foreign.root, 7);
        assert_eq!(doc_ops::bake_jsi_core_insert(handle, foreign.root, node, null_mut()), 1);
        assert_eq!(doc_ops::bake_jsi_core_insert(handle, doc.root, foreign.root, null_mut()), 2);
        assert_eq!(doc_ops::bake_jsi_core_insert(handle, doc.root, node, foreign.root), 3);
        doc_ops::bake_jsi_core_overlay(handle, node, 1, foreign.root);
        assert!(!doc.overlays.is_open(node));
        assert!((*doc.root).children.is_empty());
        assert!((*node).parent.is_null());
        assert_eq!((*foreign.root).handlers, 0);
        assert_eq!((ops.try_translate)(handle.ctx, null_mut(), 1., 1.), 0);
        doc_ops::bake_jsi_core_insert(handle, doc.root, node, null_mut());
        doc_ops::bake_jsi_core_overlay(handle, foreign.root, 1, null_mut());
        assert!(!doc.overlays.is_open(foreign.root));
        doc_ops::bake_jsi_core_overlay(handle, node, 1, foreign.root);
        assert!(doc.overlays.is_open(node));
        assert!(doc.overlays.entries[0].prev_focus.is_null());
        doc_ops::bake_jsi_core_overlay(handle, node, 2, null_mut());
        assert!(!doc.overlays.is_open(node));
        doc_ops::bake_jsi_core_remove(handle, doc.root, node);
        assert_eq!(doc_ops::bake_jsi_core_is_live(handle.ctx, node), 0);
        Doc::release_node_async(node);
        assert_eq!(doc.drain_release_queue(), 1);
        assert_eq!(doc_ops::bake_jsi_core_is_live(handle.ctx, node), 0);
    }
}

fn collect_until(rt: &BakeRuntime, doc: *mut Doc<MockHostConfig>, count: u32) {
    let deadline = Instant::now() + Duration::from_secs(3);
    while now(doc).live_nodes > count && Instant::now() < deadline {
        rt.collect_garbage();
        unsafe { (&mut *doc).drain_release_queue() };
    }
    assert_eq!(now(doc).live_nodes, count);
}

fn runtime(doc: &mut Doc<MockHostConfig>) -> BakeRuntime {
    unsafe { BakeRuntime::new(doc, &Default::default(), 320., 480., 1.) }
}

#[test]
fn repeated_style_writes_keep_handles_weak_and_publish_live_backgrounds() {
    let mut doc = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
    let rt = runtime(&mut doc);
    eval(
        &rt,
        &format!(
            r#"
        var b = __bn, n = b.create(0), root = b.root(), bg = {}, unit = {};
        b.insert(root, n);
        b.style(n, bg, 0xff123456, unit);
        b.commit();
    "#,
            StyleKey::BackgroundColor as u16,
            UNIT_POINT
        ),
    );
    let layouts = doc.layout_runs;
    doc.host.calls.clear();
    eval(
        &rt,
        r#"
        b.style(n, bg, 0xff111111, unit);
        b.style(n, bg, 0xff222222, unit);
        b.style(n, bg, 0xff222222, unit);
        b.style(undefined, bg, 0xff333333, unit);
    "#,
    );
    assert_eq!(doc.layout_runs, layouts);
    let colors: Vec<_> = doc
        .host
        .calls
        .iter()
        .filter_map(|call| match call {
            HostCall::SetVisual { visual, .. } => Some(visual.bg_argb),
            _ => None,
        })
        .collect();
    assert_eq!(colors, [0xff111111, 0xff222222]);
    eval(
        &rt,
        r#"
        b.remove(root, n);
        b.style(n, bg, 0xff444444, unit);
        n = null;
    "#,
    );
    collect_until(&rt, &raw mut *doc, 1);
    eval(
        &rt,
        r#"
        b.style({}, bg, 0xff555555, unit);
        var a = b.create(0), z = b.create(0);
        b.style(a, bg, 1, unit); b.style(a, bg, 2, unit); b.style(a, bg, 3, unit);
        b.style(z, bg, 4, unit);
        b.insert(root, a); b.insert(root, z);
    "#,
    );
    let children = unsafe { &(*doc.root).children };
    assert_eq!(children.len(), 2);
    for (&node, expected) in children.iter().zip([3., 4.]) {
        let value = unsafe { (*node).style.get(StyleKey::BackgroundColor).unwrap().value };
        assert_eq!(value, expected);
    }
}

#[test]
fn snapshot_index_handles_and_bound_setters_have_independent_lifetimes() {
    for hydrate in [true, false] {
        let mut doc = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
        load_baked(&mut doc, &snapshot(), Some(42)).unwrap();
        let rt = runtime(&mut doc);
        eval(
            &rt,
            r#"
            var b = __bn, n = b.bakedNode(0), move = b.bindTranslation(n);
            b.remove(b.root(), n);
        "#,
        );
        assert_eq!(doc.live_nodes, 2);
        rt.collect_garbage();
        eval(
            &rt,
            r#"
            b.opacity(n, 0.4);
            if (b.translate(n, 1, 2) || move(3, 4)) throw Error("detached translation");
            n = null;
        "#,
        );
        if hydrate {
            eval(&rt, "b.takeHydrationTree();");
            rt.collect_garbage();
            unsafe { doc.drain_release_queue() };
            assert_eq!(doc.live_nodes, 2);
            eval(
                &rt,
                "if (move(5, 6)) throw Error('detached setter'); move = null;",
            );
            collect_until(&rt, &raw mut *doc, 1);
        } else {
            eval(&rt, "move = null;");
            rt.collect_garbage();
            unsafe { doc.drain_release_queue() };
            assert_eq!(doc.live_nodes, 2);
            eval(
                &rt,
                "if (b.translate(b.bakedNode(0), 1, 2)) throw Error('index');",
            );
        }
        drop(rt);
        unsafe { doc.drain_release_queue() };
        assert_eq!(doc.live_nodes, 1);
    }
}

#[test]
fn disconnected_nodes_cannot_take_focus_or_open_overlays() {
    let mut doc = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
    let rt = runtime(&mut doc);
    eval(
        &rt,
        r#"
        var b = __bn, n = b.create(0), child = b.create(0);
        b.attr(child, "style", "width: 20px");
        b.insert(n, child);
        b.focus(n, true); b.showModal(n);
        b.focus(child, true); b.showModal(child);
        n = child = null;
    "#,
    );
    assert!(doc.input.focused.is_null());
    assert!(doc.overlays.entries.is_empty());
    collect_until(&rt, &raw mut *doc, 1);
    eval(
        &rt,
        "var next = b.create(0); b.insert(b.root(), next); b.focus(next, true);",
    );
    assert_eq!(doc.input.focused, unsafe { (&(*doc.root).children)[0] });
}

#[test]
fn overlay_dismissal_forgets_collected_focus_target() {
    for close in [true, false] {
        let mut doc = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
        let rt = runtime(&mut doc);
        eval(
            &rt,
            r#"
            var b = __bn, root = b.root(), n = b.create(0), modal = b.create(9);
            b.insert(root, n); b.insert(root, modal);
            b.focus(n, true); b.showModal(modal); b.focus(modal, true);
            b.remove(root, n); n = null;
        "#,
        );
        collect_until(&rt, &raw mut *doc, 2);
        assert!(doc.overlays.entries[0].prev_focus.is_null());
        if close {
            unsafe { doc.request_close() };
        } else {
            eval(&rt, "b.hideOverlay(modal);");
        }
        assert!(doc.overlays.entries.is_empty());
        assert_eq!(doc.input.focused, unsafe { (&(*doc.root).children)[0] });
    }
}

#[test]
fn first_js_commit_uses_the_runtime_viewport() {
    let mut doc = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
    let rt = runtime(&mut doc);
    eval(
        &rt,
        r#"
        var b = __bn, n = b.create(0);
        b.attr(n, "style", "width: 50%; height: 50%");
        b.insert(b.root(), n); b.commit();
        if (b.rect(n).width !== 160 || b.rect(n).height !== 240) throw Error("cold viewport");
    "#,
    );
    assert_eq!((doc.viewport_w, doc.viewport_h), (320., 480.));
    drop(rt);
    let _other = unsafe { BakeRuntime::new(&mut *doc, &Default::default(), 1., 2., 1.) };
    assert_eq!((doc.viewport_w, doc.viewport_h), (320., 480.));
}

#[test]
fn invalid_and_self_insertion_anchors_leave_order_intact() {
    let mut doc = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
    let rt = runtime(&mut doc);
    eval(
        &rt,
        r#"
        var b = __bn, root = b.root(), a = b.create(0), z = b.create(0), child = b.create(0);
        b.insert(root, a); b.insert(root, z); b.insert(z, child);
    "#,
    );
    let order = unsafe { (*doc.root).children.clone() };
    for script in ["b.insert(root, a, child);", "b.insert(root, a, a);"] {
        eval(&rt, script);
        assert_eq!(unsafe { &(*doc.root).children }, &order);
    }
}

#[test]
fn custom_floats_reject_invalid_offsets_and_lengths() {
    let mut doc = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
    let rt = runtime(&mut doc);
    eval(
        &rt,
        r#"
        var b = __bn, n = b.createCustom(501), buffer = new Float32Array([1,2]).buffer;
        b.insert(b.root(), n); b.commit();
        for (var bad of [0.5, -1, NaN, Infinity, -Infinity, 1e30, undefined, "1"]) {
            if (b.customFloats(n, {buffer, byteOffset: bad, length: 1}) ||
                b.customFloats(n, {buffer, byteOffset: 0, length: bad})) throw Error("accepted " + bad);
        }
        if (b.customFloats(n, {buffer: {}, byteOffset: 0, length: 1}) ||
            b.customFloats(n, {buffer, byteOffset: 2, length: 1}) ||
            b.customFloats(n, {buffer, byteOffset: 4, length: 2})) throw Error("invalid view");
    "#,
    );
    let node = unsafe { (&(*doc.root).children)[0] };
    assert!(unsafe { (*node).custom.as_ref().unwrap().floats.is_none() });
    eval(
        &rt,
        "if (!b.customFloats(n, {buffer, byteOffset: 4, length: 1})) throw Error('valid slice');",
    );
    assert_eq!(
        unsafe { (*node).custom.as_ref().unwrap().floats.as_deref() },
        Some([2.].as_slice())
    );
}

#[test]
fn layout_frame_preserves_parent_coordinates_under_nested_transforms() {
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let rt = unsafe { BakeRuntime::new(&mut *doc, &JsiEnvC::default(), 320., 480., 1.) };
    eval(
        &rt,
        r#"
        var b = __bn, stage = b.create(0), wrap = b.create(0), box = b.create(0);
        b.attr(stage, "style", "position:relative;width:160px;height:80px;border:4px solid;padding:10px 14px;transform:scale(1.5);transform-origin:0 0");
        b.attr(wrap, "style", "border:2px solid;padding:6px 8px");
        b.attr(box, "style", "width:60px;height:24px;transform:translate(10px,8px) scale(2);transform-origin:0 0");
        b.insert(b.root(), stage);
        b.insert(stage, wrap);
        b.insert(wrap, box);
        b.commit();
        var painted = b.rect(box);
        if (painted.width !== 180 || painted.height !== 72) throw Error(JSON.stringify(painted));
        var parent = b.layoutFrame(wrap), frame = b.layoutFrame(box);
        if (parent.x !== 18 || parent.y !== 14 || frame.x !== 10 || frame.y !== 8 ||
            frame.width !== 60 || frame.height !== 24) throw Error(JSON.stringify([parent, frame]));
        "#,
    );
}

#[test]
fn js_sees_the_changes_of_observed_boxes_by_its_own_commits_and_by_the_host() {
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let rt = runtime(&mut doc);
    eval(&rt, &format!(r#"
        var b = __bn, box = b.create(0), at = [b.layoutChanges()];
        function changed(what, expected) {{
            at.push(b.layoutChanges());
            if ((at.at(-1) !== at.at(-2)) !== expected) throw Error(what + ': ' + at);
        }}
        b.attr(box, 'style', 'height:20px');
        b.handlers(box, {HANDLER_LAYOUT});
        b.insert(b.root(), box, null);
        changed('before the commit', false);
        b.commit();
        changed('the first layout', true);
        b.commit();
        changed('nothing new', false);
        b.attr(box, 'style', 'height:30px');
        b.commit();
        changed('a new height', true);
    "#));
    unsafe {
        let node = (&(*doc.root).children)[0];
        doc.set_attr(node, "style", Some("height:40px"));
        doc.commit(320., 480.);
        assert!(doc.take_layout_report(), "a commit of the host leaves its note");
    }
    eval(&rt, "changed('a commit of the host', true);");
}

#[test]
fn toolbar_binding_rejects_invalid_bridge_numbers_before_narrowing() {
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let rt = runtime(&mut doc);
    eval(&rt, r#"
        var b = __bn, box = b.create(0);
        b.insert(b.root(), box, null);
        b.commit();
        var y = b.rect(box).y;
        for (var args of [[5.5, 0, 44], [5, -1, 44], [5, 0, -1], [5, NaN, 44],
                          [5, 0, Infinity], [5, 0, 1e40], [5, 0], [5, 0, '44'], [5, 0, 44, 1]]) {
            b.bindKeyboard(box, ...args);
            b.commit();
            if (b.rect(box).y !== y) throw Error('accepted ' + args);
        }
        b.bindKeyboard(box, 5, 0, 44);
        b.commit();
        if (b.rect(box).y !== y + 44) throw Error('visible before opening');
    "#);
}

#[test]
fn a_page_scrolls_to_the_focused_field_through_the_keyboard_binding_only_when_it_contains_it() {
    for (position, top, end) in [("relative", 680, 240.), ("static", 580, 100.)] {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        let rt = unsafe { BakeRuntime::new(&mut *doc, &JsiEnvC::default(), 390., 800., 1.) };
        eval(&rt, &format!(r#"
            var b = __bn, scroll = b.create(3), content = b.create(0), field = b.create(5);
            b.insert(b.root(), scroll, null);
            b.insert(scroll, content, null);
            b.insert(content, field, null);
            b.attr(scroll, 'style', 'height: 100%; position: {position}');
            b.attr(content, 'style', 'height: 1200px; flex-shrink: 0');
            b.attr(field, 'style', 'position: absolute; box-sizing: border-box; height: 40px; top: {top}px');
            b.bindKeyboard(content, 6, 20, 0);
            b.commit();
            b.scrollTo(scroll, 0, 100);
            b.focus(field);
            if (b.rect(field).y !== 580) throw Error('the field is not at 580');
        "#));
        unsafe {
            doc.keyboard_frame(bake_core::doc::KeyboardFrame {
                phase: 1, height: 300., target: 300., visible: true, progress: 1., ..Default::default()
            });
        }
        eval(&rt, "b.bindKeyboard(scroll, 8, 20, 0);");
        let scrolled = unsafe { (*(&(*doc.root).children)[0]).scroll_y };
        assert_eq!(scrolled, end, "{position}");
    }
}

#[test]
fn keyboard_reads_and_direct_binding_do_not_subscribe_to_motion() {
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let rt = unsafe { BakeRuntime::new(&mut *doc, &JsiEnvC::default(), 390., 844., 1.) };
    let mut frame = bake_core::doc::KeyboardFrame {
        phase: 4, height: 120., target: 300., pan: 0., visible: true, progress: 0.4, inset: 20., duration: 250.,
    };
    assert!(!unsafe { doc.keyboard_frame(frame) });
    eval(&rt, r#"
        var b = __bn, box = b.create(0), k = b.keyboardState();
        if (k.height !== 120 || k.state !== 'move' || !k.visible || k.progress !== 0.4 ||
            k.bottomInset !== 20 || k.targetHeight !== 300 || k.duration !== 250) throw Error('late read');
        b.insert(b.root(), box, null);
        b.stylesheet('.user { height: 30px; transform: translateY(7px); }');
        b.className(box, 'user');
        b.bindKeyboard(box, 4, 0, 0);
        b.commit();
        var baseY = b.layoutFrame(box).y;
        if (b.rect(box).y !== baseY - 113) throw Error('composed CSS ' + JSON.stringify(b.rect(box)));
    "#);
    frame.height = 150.;
    assert!(!unsafe { doc.keyboard_frame(frame) });
    eval(&rt, r#"
        if (b.rect(box).y !== baseY - 143) throw Error('motion');
        b.bindKeyboard(box, 0, 0, 0);
        b.commit();
        if (b.rect(box).y !== baseY + 7) throw Error('restored CSS');
        b.observeKeyboard(1, true);
    "#);
    frame.height = 200.;
    assert!(unsafe { doc.keyboard_frame(frame) });
    frame.pan = 80.;
    assert!(unsafe { doc.keyboard_frame(frame) });
    eval(&rt, "var k = b.keyboardState(); if (k.height !== 120 || k.targetHeight !== 220) throw Error('pan ' + JSON.stringify(k));");
}

#[test]
fn modal_commit_reports_the_first_control_then_the_pressed_opener_once() {
    let mut doc = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
    let rt = runtime(&mut doc);
    eval(
        &rt,
        r#"
        var b = __bn, root = b.root(), modal = b.create(9);
        function button(parent, index) {
            var n = b.create(0);
            b.attr(n, "tabindex", index);
            b.insert(parent, n);
            return n;
        }
        button(root, "0");
        var trigger = button(root, "0");
        b.commit();
        b.attr(modal, "data-bake-level", "0");
        b.attr(modal, "aria-modal", "true");
        b.insert(root, modal);
        b.showModal(modal, trigger);
        button(modal, "-1");
        var first = button(modal, "0");
        button(modal, "0");
        if (b.commit().focusKey !== b.key(first)) throw Error("missing dialog-first");
        if (b.commit().focusKey !== undefined) throw Error("duplicate focus");
        b.remove(root, modal);
        if (b.commit().focusKey !== b.key(trigger)) throw Error("missing open-dialog");
    "#,
    );
    assert_eq!(doc.input.focused, unsafe { (&(*doc.root).children)[1] });
}

#[test]
fn script_focus_shows_by_the_last_input_the_core_saw() {
    let mut doc = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
    let rt = runtime(&mut doc);
    eval(
        &rt,
        r#"
        var b = __bn, root = b.root();
        function button() {
            var n = b.create(0);
            b.attr(n, "tabindex", "0");
            b.insert(root, n);
            return n;
        }
        var one = button(), two = button();
        globalThis.__bnDispatch = function () { return 1; };
        b.commit();
        b.focus(one);
    "#,
    );
    assert!(doc.input.focus_visible, "no input yet");
    let keydown = |ctrl| {
        let extra = JsiValue::Object(vec![("ctrlKey".into(), JsiValue::Bool(ctrl))]);
        rt.dispatch_event(null_mut(), "keydown", 0., Some(&extra));
    };
    let two = unsafe { (&(*doc.root).children)[1] };
    unsafe { doc.note_press(two) };
    eval(&rt, "b.focus(two)");
    assert!(!doc.input.focus_visible, "after a press");
    keydown(true);
    eval(&rt, "b.focus(one)");
    assert!(!doc.input.focus_visible, "a shortcut is not navigation");
    keydown(false);
    eval(&rt, "b.focus(two)");
    assert!(doc.input.focus_visible, "after a key");
}

/// `scrollLeft` counts from the start of the content, in a right-to-left box from 0 to minus the range (CSSOM View §6). A
/// host counts from the left end, and what it reports becomes `scrollLeft` on its way to JavaScript.
#[test]
fn a_scroll_of_the_host_reaches_javascript_as_scroll_left() {
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let rt = runtime(&mut doc);
    eval(
        &rt,
        r#"
        var b = __bn, heard = [], box = b.create(3), row = b.create(0);
        function check(ok, what) { if (!ok) throw Error(what + " " + JSON.stringify(heard)); }
        function direction(value) {
            b.attr(box, "style", "overflow:scroll;width:200px;height:100px;flex-shrink:0;direction:" + value);
            b.commit();
        }
        b.attr(row, "style", "width:600px;height:50px;flex-shrink:0");
        b.insert(b.root(), box);
        b.insert(box, row);
        globalThis.__bnDispatch = function (key, type, y, extra) {
            heard.push(extra && typeof extra === "object" ? [type, y, extra.x, extra.y] : [type, y, extra]);
            return 1;
        };
        direction("ltr");
    "#,
    );
    let node = unsafe { (&(*doc.root).children)[0] };
    let at = |x: f64| JsiValue::Object(vec![("x".into(), JsiValue::Number(x)), ("y".into(), JsiValue::Number(7.))]);
    let send = |kind: &str, extra: &JsiValue| rt.dispatch_event(node, kind, 7., Some(extra));
    send("scroll", &at(150.));
    eval(&rt, r#"check(heard.pop() + "" === "scroll,7,150,7", "left-to-right"); direction("rtl");"#);
    for x in [400., 300., 0.] {
        send("scroll", &at(x));
    }
    // A host rounds to its pixels, and the start is the start.
    send("scroll", &at(400.2));
    // Other events have an `x` of their own, and a List sends a text.
    send("pointermove", &at(300.));
    send("scroll", &JsiValue::String("{\"x\":300}".into()));
    eval(
        &rt,
        r#"
        check(heard.join(" ") === "scroll,7,0,7 scroll,7,-100,7 scroll,7,-400,7 scroll,7,0,7 pointermove,7,300,7 scroll,7,{\"x\":300}", "right-to-left");
        check(b.scrollSize(box).left === -400, "the far end");
        direction("ltr");
        check(b.scrollSize(box).left === undefined, "the far end is what does not fit");
    "#,
    );
}

/// The same way back: the app gives a `scrollLeft`, and the host gets its offset.
#[test]
fn a_scroll_left_of_javascript_reaches_the_host_as_its_offset() {
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let rt = runtime(&mut doc);
    eval(
        &rt,
        r#"
        var b = __bn, box = b.create(3), row = b.create(0);
        b.attr(box, "style", "overflow:scroll;width:200px;height:100px;flex-shrink:0;direction:rtl");
        b.attr(row, "style", "width:600px;height:50px;flex-shrink:0");
        b.insert(b.root(), box);
        b.insert(box, row);
        b.commit();
    "#,
    );
    for (to, offset) in [(-100, 300.), (-9999, 0.), (50, 400.)] {
        eval(&rt, &format!("b.scrollTo(box, {to}, 0, false)"));
        assert_eq!(unsafe { (*(&(*doc.root).children)[0]).scroll_x }, offset, "scrollTo {to}");
    }
}

/// The same up and down: `scrollTop` of a `column-reverse` box goes from 0 to minus the range, and both axes at once.
#[test]
fn a_reversed_box_counts_scroll_top_from_its_lower_end() {
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let rt = runtime(&mut doc);
    eval(
        &rt,
        r#"
        var b = __bn, heard = [], box = b.create(3), line = b.create(0);
        function check(ok, what) { if (!ok) throw Error(what + " " + JSON.stringify(heard)); }
        function flow(more) {
            b.attr(box, "style", "overflow:scroll;width:200px;height:100px;flex-shrink:0;" + more);
            b.commit();
        }
        b.attr(line, "style", "width:600px;height:400px;flex-shrink:0");
        b.insert(b.root(), box);
        b.insert(box, line);
        globalThis.__bnDispatch = function (key, type, y, extra) { heard.push([type, y, extra.x, extra.y]); return 1; };
        flow("flex-direction:column-reverse");
    "#,
    );
    let node = unsafe { (&(*doc.root).children)[0] };
    let send = |x: f64, y: f64| {
        let at = JsiValue::Object(vec![("x".into(), JsiValue::Number(x)), ("y".into(), JsiValue::Number(y))]);
        rt.dispatch_event(node, "scroll", y, Some(&at));
    };
    // The third one is the start after the rounding of a host.
    for (x, y) in [(7., 300.), (7., 200.), (7., 300.2), (7., 0.)] {
        send(x, y);
    }
    eval(
        &rt,
        r#"
        check(heard.join(" ") === "scroll,0,7,0 scroll,-100,7,-100 scroll,0,7,0 scroll,-300,7,-300", "reversed");
        var size = b.scrollSize(box);
        check(size.top === -300 && size.left === undefined && size.y === 0, "the far end " + JSON.stringify(size));
        heard = [];
        flow("flex-direction:column-reverse;direction:rtl");
    "#,
    );
    send(300., 200.);
    eval(
        &rt,
        r#"
        check(heard.join(" ") === "scroll,-100,-100,-100", "both ends");
        size = b.scrollSize(box);
        check(size.top === -300 && size.left === -400, "both far ends " + JSON.stringify(size));
    "#,
    );
    for (to, offset) in [("-100, -50", (300., 250.)), ("-9999, -9999", (0., 0.)), ("50, 50", (400., 300.))] {
        eval(&rt, &format!("b.scrollTo(box, {to}, false)"));
        let node = unsafe { &*(&(*doc.root).children)[0] };
        assert_eq!((node.scroll_x, node.scroll_y), offset, "scrollTo {to}");
    }
    eval(&rt, r#"flow("flex-direction:column"); size = b.scrollSize(box); check(size.top === undefined, "a plain column");"#);
}

/// `pageX` is `clientX` plus `scrollX` (CSSOM View §7), and `scrollX` of a right-to-left page is 0 at its right end. A host
/// adds its own offset, which counts from the left.
#[test]
fn page_x_counts_from_the_start_of_a_right_to_left_page() {
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let rt = runtime(&mut doc);
    eval(
        &rt,
        r#"
        var b = __bn, heard = [], wide = b.create(0);
        b.stylesheet("body { margin: 0 }", "page");
        b.attr(wide, "style", "width:1000px;height:50px;flex-shrink:0");
        b.insert(b.root(), wide);
        b.commit();
        globalThis.__bnDispatch = function (key, type, payload, extra) { heard.push(extra.clientX + "/" + extra.pageX); return 1; };
    "#,
    );
    let page = &raw mut *doc;
    let tap = || {
        let root = now(page).root;
        let (node, offset) = unsafe { ((&(*root).children)[0], f64::from((*root).scroll_x)) };
        let at = JsiValue::Object(vec![
            ("clientX".into(), JsiValue::Number(20.)),
            ("pageX".into(), JsiValue::Number(20. + offset)),
        ]);
        rt.dispatch_event(node, "pointerdown", 1., Some(&at));
        offset
    };
    assert_eq!(tap(), 0.);
    eval(&rt, r#"b.stylesheet("html { direction: rtl } body { margin: 0 }", "page"); b.commit();"#);
    // 1000 px in 320.
    assert_eq!(tap(), 680.);
    eval(&rt, r#"if (heard.join(" ") !== "20/20 20/20") throw Error(heard.join(" "));"#);
}

/// A pointer that leaves everything is over no node, and the box that it left gets this `pageX` (CSSOM View §7).
#[test]
fn page_x_is_right_when_the_pointer_leaves() {
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let rt = runtime(&mut doc);
    eval(
        &rt,
        r#"
        var b = __bn, heard = [], wide = b.create(0);
        b.stylesheet("html { direction: rtl } body { margin: 0 }", "page");
        b.attr(wide, "style", "width:1000px;height:50px;flex-shrink:0");
        b.insert(b.root(), wide);
        b.commit();
        globalThis.__bnDispatch = function (key, type, payload, extra) { heard.push(key + ":" + extra.pageX); return 1; };
    "#,
    );
    let page = &raw mut *doc;
    // The range is 680. Chromium 159.0.8154.6: at the start `pageX` is `clientX`, and 20 less when scrolled by -20.
    for left in [0., 20.] {
        let root = now(page).root;
        unsafe { (&mut *page).set_scroll_offset(root, 680. - left, 0.) };
        let at = JsiValue::Object(vec![
            ("clientX".into(), JsiValue::Number(60.)),
            ("pageX".into(), JsiValue::Number(60. + f64::from(680. - left))),
        ]);
        rt.dispatch_event(null_mut(), "pointerover", 1., Some(&at));
    }
    eval(&rt, r#"if (heard.join(" ") !== "0:60 0:40") throw Error(heard.join(" "));"#);
    // The start lies between two pixels, and the host stands on the one beside it. The page is not scrolled then.
    eval(&rt, r#"heard = []; b.attr(wide, "style", "width:420.375px;height:50px;flex-shrink:0"); b.commit();"#);
    let root = now(page).root;
    unsafe {
        assert_eq!(now(page).scroll_from_start(root, (0., 0.)).0, -100.375);
        (&mut *page).set_scroll_offset(root, 100., 0.);
    }
    let at = JsiValue::Object(vec![("clientX".into(), JsiValue::Number(60.)), ("pageX".into(), JsiValue::Number(160.))]);
    rt.dispatch_event(null_mut(), "pointerover", 1., Some(&at));
    eval(&rt, r#"if (heard.join(" ") !== "0:60") throw Error(heard.join(" "));"#);
}

/// The way of a pointer or of a scroll sends many events. One of a left-to-right page asks the core nothing.
#[cfg(debug_assertions)]
#[test]
fn an_event_of_a_left_to_right_page_asks_for_no_scroll_left() {
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let rt = runtime(&mut doc);
    eval(
        &rt,
        r#"
        var b = __bn, box = b.create(0), wide = b.create(0);
        b.attr(box, "style", "width:200px;height:50px;overflow:scroll");
        b.attr(wide, "style", "width:600px;height:50px;flex-shrink:0");
        b.insert(box, wide);
        b.insert(b.root(), box);
        b.commit();
        globalThis.__bnDispatch = function () { return 1; };
    "#,
    );
    let node = unsafe { (&(*doc.root).children)[0] };
    let number = |name: &str| (name.to_owned(), JsiValue::Number(20.));
    let pointer = JsiValue::Object(vec![number("clientX"), number("pageX")]);
    let scroll = JsiValue::Object(vec![number("x"), number("y")]);
    let calls = ["pointermove", "pointerover", "scroll"].map(|event| {
        let before = doc_ops::SCROLL_START_CALLS.get();
        rt.dispatch_event(node, event, 1., Some(if event == "scroll" { &scroll } else { &pointer }));
        doc_ops::SCROLL_START_CALLS.get() - before
    });
    assert_eq!(calls, [0; 3]);
}

/// Only a page that starts at its right end changes `pageX`. A reversed box on it, also one that is gone, costs a pointer
/// nothing, and neither does a page that turned back. The scroll of another box asks once.
#[cfg(debug_assertions)]
#[test]
fn a_pointer_asks_only_on_a_page_that_starts_at_its_right_end() {
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let rt = runtime(&mut doc);
    eval(
        &rt,
        r#"
        var b = __bn, other = b.create(0), box = b.create(0), tall = b.create(0), wide = b.create(0);
        b.attr(other, "style", "width:100px;height:50px;flex-shrink:0");
        b.attr(box, "style", "width:100px;height:100px;flex-shrink:0;overflow:scroll;display:flex;flex-direction:column-reverse");
        b.attr(tall, "style", "width:100px;height:500px;flex-shrink:0");
        b.attr(wide, "style", "width:1000px;height:50px;flex-shrink:0");
        b.insert(box, tall);
        b.insert(b.root(), other);
        b.commit();
        globalThis.__bnDispatch = function () { return 1; };
    "#,
    );
    let other = unsafe { (&(*doc.root).children)[0] };
    let page = &raw mut *doc;
    let number = |name: &str| (name.to_owned(), JsiValue::Number(20.));
    let pointer = JsiValue::Object(vec![number("clientX"), number("pageX")]);
    let scroll = JsiValue::Object(vec![number("x"), number("y")]);
    let mut asked = |change: &str| {
        eval(&rt, &format!("{change}; b.commit();"));
        let calls = ["pointermove", "scroll"].map(|event| {
            let before = doc_ops::SCROLL_START_CALLS.get();
            rt.dispatch_event(other, event, 1., Some(if event == "scroll" { &scroll } else { &pointer }));
            doc_ops::SCROLL_START_CALLS.get() - before
        });
        (calls, unsafe { now(page).root.as_ref().unwrap().scroll_x })
    };
    let is = [
        asked(""),
        asked("b.insert(b.root(), box)"),
        asked("b.remove(b.root(), box)"),
        asked(r#"b.insert(b.root(), wide); b.stylesheet("html { direction: rtl } body { margin: 0 }", "page")"#),
        asked(r#"b.stylesheet("html { direction: ltr } body { margin: 0 }", "page")"#),
    ];
    // 1000 px in 320: the page stands at 680 as long as it starts at its right end.
    assert_eq!(is, [([0, 0], 0.), ([0, 1], 0.), ([0, 1], 0.), ([1, 1], 680.), ([0, 1], 0.)]);
}

/// The offset that the document has, whoever moved the box, and zero for what has no box or does not scroll (CSSOM View §6).
/// Chromium 159.0.8154.6, a box of 200 by 100 px with 600 by 400 px of content.
#[test]
fn an_element_tells_the_offset_of_the_document() {
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let rt = runtime(&mut doc);
    eval(
        &rt,
        r#"
        var b = __bn, wrong = [];
        var BOX = "width:200px;height:100px;flex-shrink:0;overflow:auto;";
        var BIG = "width:600px;height:400px;flex-shrink:0";
        var last;
        function read(node) { var s = b.scrollSize(node); return s.x + "/" + s.y; }
        function row(what, change, ltr, rtl) {
            [["ltr", 1, ltr], ["rtl", -1, rtl]].forEach(function (c) {
                var around = b.create(0), box = b.create(0), big = b.create(0), dir = "direction:" + c[0] + ";";
                b.attr(box, "style", BOX + dir);
                b.attr(big, "style", BIG);
                b.insert(box, big); b.insert(around, box); b.insert(b.root(), around);
                b.commit();
                change({ to: function (x, y) { b.scrollTo(box, x * c[1], y, false); b.commit(); },
                    box: function (style) { b.attr(box, "style", BOX + dir + style); b.commit(); },
                    around: function (style) { b.attr(around, "style", style); b.commit(); },
                    big: function (style) { b.attr(big, "style", style); b.commit(); },
                    turn: function () { b.attr(box, "style", BOX + "direction:" + (c[1] > 0 ? "rtl" : "ltr")); b.commit(); } });
                if (read(box) !== c[2]) wrong.push(what + ", " + c[0] + ": " + read(box) + ", Chromium " + c[2]);
                last = box;
            });
        }
        row("past the end", function (s) { s.to(9999, 9999); }, "400/300", "-400/300");
        row("before the start", function (s) { s.to(-25, -25); }, "0/0", "0/0");
        row("visible", function (s) { s.to(50, 60); s.box("overflow:visible"); }, "0/0", "0/0");
        row("hidden", function (s) { s.to(50, 60); s.box("overflow:hidden"); }, "50/60", "-50/60");
        row("visible and back", function (s) { s.to(50, 60); s.box("overflow:visible"); s.box(""); }, "50/60", "-50/60");
        row("display none", function (s) { s.to(50, 60); s.box("display:none"); }, "0/0", "0/0");
        row("none around it", function (s) { s.to(50, 60); s.around("display:none"); }, "0/0", "0/0");
        row("none and back", function (s) { s.to(50, 60); s.box("display:none"); s.box(""); }, "50/60", "-50/60");
        row("less content", function (s) { s.to(50, 60); s.big("width:220px;height:110px;flex-shrink:0"); }, "20/10", "-20/10");
        row("a turn", function (s) { s.to(9999, 60); s.turn(); }, "0/60", "0/60");
        if (wrong.length) throw Error(wrong.length + " of 20:\n" + wrong.join("\n"));
        // A scroll that waits for the commit of another change is told at once.
        b.scrollTo(last, 0, 0, false);
        var more = b.create(0);
        b.insert(b.root(), more);
        b.scrollTo(last, 30, 40, false);
        if (read(last) !== "30/40") throw Error("a scroll that waits: " + read(last));
        b.commit();
        if (read(last) !== "30/40") throw Error("after its commit: " + read(last));
    "#,
    );
    // The finger, on a host that sends no event because nobody listens.
    unsafe {
        let around = *(&(*doc.root).children).iter().rev().nth(1).unwrap();
        let node = (&(*around).children)[0];
        doc.set_scroll_offset(node, 70., 80.);
    }
    eval(&rt, r#"if (read(last) !== "70/80") throw Error("the finger: " + read(last));"#);
}

/// `scrollIntoView` of packages/core over the bridge of an app, so it has nothing that only a mock of the bridge gives.
/// The box has 200 by 200 px with a border of 20 px at its top and 10 px at the other sides. Chromium 159.0.8154.6.
#[test]
fn scroll_into_view_keeps_an_item_inside_the_border() {
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let rt = runtime(&mut doc);
    let module = |source: &str| {
        let lines = source.lines().filter(|line| !line.starts_with("import "));
        lines.map(|line| line.strip_prefix("export ").unwrap_or(line)).collect::<Vec<_>>().join("\n")
    };
    eval(&rt, &format!(
        "{}\n{}\nglobalThis.commandsOf = createElementCommands;",
        module(include_str!("../../../../../packages/core/src/signal/geometry.js")),
        module(include_str!("../../../../../packages/core/src/signal/element-commands.js")),
    ));
    eval(
        &rt,
        r#"
        var b = __bn, wrong = [];
        var BOX = "width:200px;height:200px;flex-shrink:0;overflow:scroll;border:10px solid red;";
        function rows(what, style, item, read, wants) {
            var nodes = new Map(), box = { id: 1, handle: b.create(0), parent: null };
            nodes.set(1, box);
            b.attr(box.handle, "style", BOX + style);
            [300, 100, 300].forEach(function (size, i) {
                var rec = { id: i + 2, handle: b.create(0), parent: box };
                nodes.set(rec.id, rec);
                b.attr(rec.handle, "style", "flex-shrink:0;" + item(size));
                b.insert(box.handle, rec.handle);
            });
            b.insert(b.root(), box.handle);
            b.commit();
            var commands = commandsOf({ bn: b, nodes: nodes, byKey: new Map(), rootRec: null, scheduleDirectCommit: function () { b.commit(); } });
            wants.forEach(function (want) {
                b.scrollTo(box.handle, 0, 0, false);
                commands.scrollIntoView(want[0], { block: want[1], inline: want[1] });
                var is = read(b.scrollSize(box.handle));
                if (is !== want[2]) wrong.push(what + ", item " + want[0] + " " + want[1] + ": " + is + ", Chromium " + want[2]);
            });
        }
        rows("down", "border-top-width:20px", function (size) { return "width:50px;height:" + size + "px"; },
            function (s) { return s.y; }, [[3, "start", 300], [3, "end", 230], [4, "end", 530], [4, "nearest", 400]]);
        rows("right-to-left", "flex-direction:row;direction:rtl", function (size) { return "height:50px;width:" + size + "px"; },
            function (s) { return s.x; }, [[3, "start", -300], [3, "end", -220], [4, "end", -520], [4, "nearest", -400]]);
        // A width in another unit, and one that the border style takes away.
        rows("thin", "border-top-width:1.25em;font-size:16px;border-bottom-style:none", function (size) { return "width:50px;height:" + size + "px"; },
            function (s) { return s.y; }, [[4, "end", 520]]);
        rows("ring", "border:none;box-shadow:0 0 0 10px red", function (size) { return "width:50px;height:" + size + "px"; },
            function (s) { return s.y; }, [[4, "end", 500]]);
        if (wrong.length) throw Error(wrong.length + " of 10:\n" + wrong.join("\n"));
    "#,
    );
}

/// Each box: its name, its parent, its style, and then what Chromium 159.0.8154.6 gives for it in a page of 320 by 480 px:
/// `offsetLeft`, `offsetTop`, `offsetWidth`, `offsetHeight`, `clientLeft`, `clientTop`, `clientWidth`, `clientHeight` and
/// `offsetParent`, where `-` is null and `root` the `<body>`. A box that scrolling changes has a second set, for the boxes
/// of `SCROLLED`. A `modal…` is open, in the order of the table, a `list…` has rows of 40 px, and a `text…` has the letters
/// of its `--text`, each 0.6 em wide as in the font that Chromium had for this.
const OFFSET_BOXES: &str = "\
border | root | margin:11px 0 0 13px;width:100px;height:60px;padding:4px;border:solid red;border-width:2px 3px 5px 7px;flex-shrink:0 | 13 11 100 60 7 2 90 53 root
inBorder | border | width:20px;height:10px | 24 17 20 10 0 0 20 10 root
rel | root | position:relative;left:6px;top:8px;width:120px;height:90px;padding:10px;border:solid red;border-width:2px 3px 5px 7px;flex-shrink:0 | 6 79 120 90 7 2 110 83 root
plain | rel | margin:3px;padding:2px;border:1px solid red;height:50px;flex-shrink:0 | 13 13 84 50 1 1 82 48 rel
leaf | plain | width:20px;height:10px;flex-shrink:0 | 16 16 20 10 0 0 20 10 rel
abs | plain | position:absolute;left:5px;top:6px;width:20px;height:10px | 5 6 20 10 0 0 20 10 rel
relIn | plain | position:relative;left:4px;border:2px solid red;height:16px;flex-shrink:0 | 20 26 78 16 2 2 74 12 rel
leafIn | relIn | width:8px;height:8px | 0 0 8 8 0 0 8 8 relIn
scroller | root | overflow:auto;width:100px;height:60px;border:solid red;border-width:2px 3px 5px 7px;flex-shrink:0 | 0 161 100 60 7 2 90 53 root
inScroller | scroller | width:200px;height:300px;padding:20px;flex-shrink:0 | 7 163 200 300 0 0 200 300 root
leafScroller | inScroller | width:20px;height:10px | 27 183 20 10 0 0 20 10 root
relScroller | root | position:relative;overflow:auto;width:100px;height:60px;border:solid red;border-width:2px 3px 5px 7px;flex-shrink:0 | 0 221 100 60 7 2 90 53 root
inRelScroller | relScroller | width:200px;height:300px;padding:20px;flex-shrink:0 | 0 0 200 300 0 0 200 300 relScroller
leafRelScroller | inRelScroller | width:20px;height:10px | 20 20 20 10 0 0 20 10 relScroller
stickScroller | root | overflow:auto;width:100px;height:60px;border:2px solid red;flex-shrink:0 | 0 281 100 60 2 2 96 56 root
stick | stickScroller | position:sticky;top:5px;height:20px;flex-shrink:0;border:1px solid red | 2 288 96 20 1 1 94 18 root | 2 328 96 20 1 1 94 18 root
inStick | stick | width:8px;height:8px | 0 0 8 8 0 0 8 8 stick
fixedInStick | stick | position:fixed;left:3px;top:5px;width:10px;height:10px | 3 5 10 10 0 0 10 10 -
stickTail | stickScroller | width:200px;height:300px;flex-shrink:0 | 2 303 200 300 0 0 200 300 root
rtl | root | direction:rtl;overflow:auto;width:100px;height:60px;border:solid red;border-width:2px 3px 5px 7px;flex-shrink:0 | 0 341 100 60 7 2 90 53 root
inRtl | rtl | width:200px;height:300px;flex-shrink:0 | -103 343 200 300 0 0 200 300 root
absRtl | rtl | position:absolute;left:3px;top:4px;width:10px;height:10px | 3 4 10 10 0 0 10 10 root
relRtl | root | position:relative;direction:rtl;overflow:auto;width:100px;height:60px;border:solid red;border-width:2px 3px 5px 7px;flex-shrink:0 | 0 401 100 60 7 2 90 53 root
inRelRtl | relRtl | width:200px;height:300px;flex-shrink:0 | -110 0 200 300 0 0 200 300 relRtl
reverse | root | position:relative;flex-direction:column-reverse;overflow:auto;width:100px;height:60px;border:2px solid red;flex-shrink:0 | 0 461 100 60 2 2 96 56 root
inReverse | reverse | width:50px;height:200px;flex-shrink:0 | 0 -144 50 200 0 0 50 200 reverse
moved | root | transform:translate(10px,4px);width:60px;height:30px;border:2px solid red;flex-shrink:0 | 0 521 60 30 2 2 56 26 root
inMoved | moved | width:20px;height:10px | 0 0 20 10 0 0 20 10 moved
movedSelf | root | transform:scale(2);width:60px;height:30px;border:2px solid red;flex-shrink:0 | 0 551 60 30 2 2 56 26 root
blur | root | backdrop-filter:blur(4px);width:60px;height:30px;flex-shrink:0 | 0 581 60 30 0 0 60 30 root
inBlur | blur | width:20px;height:10px | 0 0 20 10 0 0 20 10 blur
fixed | root | position:fixed;left:9px;top:12px;width:60px;height:30px;border:2px solid red | 9 12 60 30 2 2 56 26 -
inFixed | fixed | width:20px;height:10px | 0 0 20 10 0 0 20 10 fixed
movedFixed | moved | position:fixed;left:3px;top:5px;width:10px;height:10px | 3 5 10 10 0 0 10 10 moved
relMoved | moved | position:relative;left:2px;width:30px;height:12px;border:1px solid red;flex-shrink:0 | 2 10 30 12 1 1 28 10 moved
fixedInRel | relMoved | position:fixed;left:3px;top:5px;width:10px;height:10px | 3 5 10 10 0 0 10 10 moved
none | root | display:none;width:60px;height:30px;border:2px solid red | 0 0 0 0 0 0 0 0 -
inNone | none | width:20px;height:10px | 0 0 0 0 0 0 0 0 -
hidden | root | visibility:hidden;width:60px;height:30px;border:2px solid red;flex-shrink:0 | 0 611 60 30 2 2 56 26 root
noStyle | root | border-width:4px;border-style:none;width:60px;height:30px;flex-shrink:0 | 0 641 60 30 0 0 60 30 root
ring | root | box-shadow:0 0 0 10px red;width:60px;height:30px;flex-shrink:0 | 0 671 60 30 0 0 60 30 root
inRing | ring | width:20px;height:10px | 0 671 20 10 0 0 20 10 root
small | root | border:solid red;border-width:2px 3px 5px 7px;width:5px;height:3px;flex-shrink:0 | 0 701 10 7 7 2 0 0 root
part | root | border:1.5px solid red;width:50.4px;height:30.6px;margin-left:10.3px;flex-shrink:0 | 10 708 50 31 1 1 48 29 root
inPart | part | width:20.5px;height:10.5px;margin:1.3px | 13 710 21 11 0 0 21 11 root
modal | root | position:fixed;inset:0;width:100%;height:100%;padding:10px | 0 0 320 480 0 0 320 480 -
sheet | modal | width:100px;height:60px;border:solid red;border-width:2px 3px 5px 7px;flex-shrink:0 | 10 10 100 60 7 2 90 53 modal
inSheet | sheet | width:20px;height:10px | 17 12 20 10 0 0 20 10 modal
relSheet | modal | position:relative;left:3px;height:40px;border:2px solid red;flex-shrink:0 | 13 70 300 40 2 2 296 36 modal
inRelSheet | relSheet | width:20px;height:10px | 0 0 20 10 0 0 20 10 relSheet
away | root | margin:50px 0 0 9px;padding:3px;border:4px solid red;width:200px;height:20px;flex-shrink:0 | 9 789 200 20 4 4 192 12 root
modalAway | away | position:fixed;inset:0;width:100%;height:100%;padding:10px | 0 0 320 480 0 0 320 480 -
inModalAway | modalAway | width:20px;height:10px | 10 10 20 10 0 0 20 10 modalAway
modalMargin | away | position:fixed;inset:0;width:100%;height:100%;margin:12px 0 0 17px;border:2px solid red | 17 12 320 480 2 2 316 476 -
list | root | margin-left:9px;border:4px solid red;width:200px;height:90px;flex-shrink:0 | 9 809 200 90 4 4 192 82 root
row1 | list | height:40px;flex-shrink:0 | 0 0 192 40 0 0 192 40 list
row2 | list | height:40px;flex-shrink:0 | 0 40 192 40 0 0 192 40 list
row3 | list | height:40px;flex-shrink:0 | 0 80 192 40 0 0 192 40 list
inRow | row3 | margin:5px;width:20px;height:10px | 5 85 20 10 0 0 20 10 list
fixedInRow | row3 | position:fixed;top:15px;left:6px;width:10px;height:10px | 6 15 10 10 0 0 10 10 -
modalInRow | row3 | position:fixed;inset:0;width:100%;height:100% | 0 0 320 480 0 0 320 480 -
fixedInModal | modalInRow | position:fixed;top:15px;left:6px;width:10px;height:10px | 6 15 10 10 0 0 10 10 -
absInModal | modalInRow | position:absolute;top:25px;left:6px;width:10px;height:10px | 6 25 10 10 0 0 10 10 modalInRow
modalInModal | modalInRow | position:fixed;inset:0;width:100%;height:100%;padding:8px | 0 0 320 480 0 0 320 480 -
inModalInModal | modalInModal | width:20px;height:10px | 8 8 20 10 0 0 20 10 modalInModal
listInModal | modalInModal | width:90px;height:60px;flex-shrink:0 | 8 18 90 60 0 0 90 60 modalInModal
rowInModal1 | listInModal | height:40px;flex-shrink:0 | 0 0 90 40 0 0 90 40 listInModal
rowInModal2 | listInModal | height:40px;flex-shrink:0 | 0 40 90 40 0 0 90 40 listInModal
turned | root | transform:translate(7px,3px);margin:6px;width:60px;height:20px;flex-shrink:0 | 6 905 60 20 0 0 60 20 root
modalInTurned | turned | position:fixed;inset:0;width:100%;height:100% | 0 0 320 480 0 0 320 480 -
staticInTurned | modalInTurned | margin:4px;width:20px;height:10px | 4 4 20 10 0 0 20 10 modalInTurned
fixedInTurned | modalInTurned | position:fixed;top:15px;left:6px;width:10px;height:10px | 6 15 10 10 0 0 10 10 -
holdsNone | root | position:relative;width:60px;height:20px;flex-shrink:0 | 0 931 60 20 0 0 60 20 root
noBox | holdsNone | display:contents;transform:translate(7px,3px) | 0 0 0 0 0 0 0 0 -
inNoBox | noBox | width:20px;height:10px | 0 0 20 10 0 0 20 10 holdsNone
textA | root | position:relative;border:2px solid red;width:200px;height:24px;flex-shrink:0;font-size:10px;line-height:12px | 0 951 200 24 2 2 196 20 root
textFlex | textA | display:inline-flex | 0 0 40 12 0 0 40 12 textA
textItem | textFlex | width:40px;height:12px;--text:ab | 0 0 40 12 0 0 40 12 textA
textB | root | position:relative;width:200px;height:20px;flex-shrink:0;font-size:10px;line-height:10px | 0 975 200 20 0 0 200 20 root
textBlock | textB | display:block;width:42px;height:10px;--text:abcdefg | 0 0 42 10 0 0 42 10 textB
textC | root | position:relative;width:200px;height:20px;flex-shrink:0;font-size:10px;line-height:10px | 0 995 200 20 0 0 200 20 root
textAbs | textC | position:absolute;width:42px;height:10px;--text:abcdefg | 0 0 42 10 0 0 42 10 textC
textD | root | position:relative;width:200px;height:20px;flex-shrink:0;font-size:10px;line-height:12px | 0 1015 200 20 0 0 200 20 root
textDeep | textD | display:inline-flex;width:40px;height:12px | 0 0 40 12 0 0 40 12 textD
textDeeper | textDeep | display:inline-flex;width:40px;height:12px | 0 0 40 12 0 0 40 12 textD
textDeepest | textDeeper | width:40px;height:12px;--text:ab | 0 0 40 12 0 0 40 12 textD
textE | root | position:relative;width:200px;height:20px;flex-shrink:0;font-size:10px;line-height:12px | 0 1035 200 20 0 0 200 20 root
textChip | textE | display:inline-block | 0 0 42 12 0 0 42 12 textE
textInChip | textChip | display:inline-block;--text:abcdefg | 0 0 42 12 0 0 42 12 textE
textF | root | position:relative;width:60px;height:20px;flex-shrink:0;font-size:10px;line-height:10px;white-space:pre-wrap | 0 1055 60 20 0 0 60 20 root
textLead | textF | --text:abcdef | 0 0 36 10 0 0 0 0 textF
textPiece | textF | display:inline;--text:abc abcdefgh | 36 0 60 20 0 0 0 0 textF
blurred | root | backdrop-filter:blur(4px);margin:6px;width:60px;height:20px;flex-shrink:0 | 6 1081 60 20 0 0 60 20 root
modalInBlur | blurred | position:fixed;inset:0;width:100%;height:100% | 0 0 320 480 0 0 320 480 -
fixedInBlur | modalInBlur | position:fixed;top:15px;left:6px;width:10px;height:10px | 6 15 10 10 0 0 10 10 -
absInBlur | modalInBlur | position:absolute;top:25px;left:6px;width:10px;height:10px | 6 25 10 10 0 0 10 10 modalInBlur
absInTurned | modalInTurned | position:absolute;top:25px;left:6px;width:10px;height:10px | 6 25 10 10 0 0 10 10 modalInTurned
padded | root | padding:9px;width:60px;height:30px;flex-shrink:0 | 0 1107 60 30 0 0 60 30 root
modalInPadded | padded | position:fixed;inset:0;width:100%;height:100% | 0 0 320 480 0 0 320 480 -
fixedInPadded | modalInPadded | position:fixed;top:15px;left:6px;width:10px;height:10px | 6 15 10 10 0 0 10 10 -
absInPadded | modalInPadded | position:absolute;top:25px;left:6px;width:10px;height:10px | 6 25 10 10 0 0 10 10 modalInPadded
listHolds | root | position:relative;width:200px;height:90px;flex-shrink:0 | 0 1137 200 90 0 0 200 90 root
holdsRow1 | listHolds | height:40px;flex-shrink:0 | 0 0 200 40 0 0 200 40 listHolds
turnedRow1 | holdsRow1 | transform:translate(7px,3px);width:60px;height:20px;flex-shrink:0 | 0 0 60 20 0 0 60 20 listHolds
modalTurned1 | turnedRow1 | position:fixed;inset:0;width:100%;height:100% | 0 0 320 480 0 0 320 480 -
fixedTurned1 | modalTurned1 | position:fixed;top:8px;left:6px;width:10px;height:10px | 6 8 10 10 0 0 10 10 -
absTurned1 | modalTurned1 | position:absolute;top:25px;left:6px;width:10px;height:10px | 6 25 10 10 0 0 10 10 modalTurned1
blurRow1 | holdsRow1 | backdrop-filter:blur(4px);width:60px;height:20px;flex-shrink:0 | 0 20 60 20 0 0 60 20 listHolds
modalBlur1 | blurRow1 | position:fixed;inset:0;width:100%;height:100% | 0 0 320 480 0 0 320 480 -
fixedBlur1 | modalBlur1 | position:fixed;top:8px;left:6px;width:10px;height:10px | 6 8 10 10 0 0 10 10 -
absBlur1 | modalBlur1 | position:absolute;top:25px;left:6px;width:10px;height:10px | 6 25 10 10 0 0 10 10 modalBlur1
holdsRow2 | listHolds | height:40px;flex-shrink:0 | 0 40 200 40 0 0 200 40 listHolds
turnedRow2 | holdsRow2 | transform:translate(7px,3px);width:60px;height:20px;flex-shrink:0 | 0 40 60 20 0 0 60 20 listHolds
modalTurned2 | turnedRow2 | position:fixed;inset:0;width:100%;height:100% | 0 0 320 480 0 0 320 480 -
fixedTurned2 | modalTurned2 | position:fixed;top:8px;left:6px;width:10px;height:10px | 6 8 10 10 0 0 10 10 -
absTurned2 | modalTurned2 | position:absolute;top:25px;left:6px;width:10px;height:10px | 6 25 10 10 0 0 10 10 modalTurned2
blurRow2 | holdsRow2 | backdrop-filter:blur(4px);width:60px;height:20px;flex-shrink:0 | 0 60 60 20 0 0 60 20 listHolds
modalBlur2 | blurRow2 | position:fixed;inset:0;width:100%;height:100% | 0 0 320 480 0 0 320 480 -
fixedBlur2 | modalBlur2 | position:fixed;top:8px;left:6px;width:10px;height:10px | 6 8 10 10 0 0 10 10 -
absBlur2 | modalBlur2 | position:absolute;top:25px;left:6px;width:10px;height:10px | 6 25 10 10 0 0 10 10 modalBlur2
modalStatic | away | position:static;inset:0;width:100%;height:100% | 0 0 320 480 0 0 320 480 -
absInStatic | modalStatic | position:absolute;top:25px;left:6px;width:10px;height:10px | 6 25 10 10 0 0 10 10 modalStatic
listStatic | root | position:static;margin:7px 0 0 9px;border:solid red;border-width:2px 3px 5px 7px;width:200px;height:150px;flex-shrink:0 | 9 1234 200 150 7 2 190 143 root
staticRow1 | listStatic | height:40px;flex-shrink:0 | 16 1236 190 40 0 0 190 40 root
inStaticRow1 | staticRow1 | margin:5px;width:20px;height:10px | 21 1241 20 10 0 0 20 10 root
absStaticRow1 | staticRow1 | position:absolute;top:3px;left:2px;width:10px;height:10px | 2 3 10 10 0 0 10 10 root
staticRow2 | listStatic | height:40px;flex-shrink:0 | 16 1276 190 40 0 0 190 40 root
inStaticRow2 | staticRow2 | margin:5px;width:20px;height:10px | 21 1281 20 10 0 0 20 10 root
listInStatic | staticRow2 | position:relative;width:90px;height:20px;flex-shrink:0 | 16 1296 90 20 0 0 90 20 root
relRowInStatic1 | listInStatic | height:40px;flex-shrink:0 | 0 0 90 40 0 0 90 40 listInStatic
relRowInStatic2 | listInStatic | height:40px;flex-shrink:0 | 0 40 90 40 0 0 90 40 listInStatic
staticRow3 | listStatic | height:40px;flex-shrink:0 | 16 1316 190 40 0 0 190 40 root
listStaticIn | staticRow3 | position:static;width:90px;height:20px;flex-shrink:0 | 16 1316 90 20 0 0 90 20 root
staticInStatic1 | listStaticIn | height:40px;flex-shrink:0 | 16 1316 90 40 0 0 90 40 root
staticInStatic2 | listStaticIn | height:40px;flex-shrink:0 | 16 1356 90 40 0 0 90 40 root
flexHolds | root | position:relative;width:60px;height:20px;flex-shrink:0 | 0 1384 60 20 0 0 60 20 root
flexNoBox | flexHolds | display:contents | 0 0 0 0 0 0 0 0 -
textInNoBox | flexNoBox | display:inline;border:1px solid red;font-size:10px;line-height:10px;--text:abc | 0 0 60 12 1 1 58 10 flexHolds
textG | root | position:relative;width:300px;height:20px;flex-shrink:0;font-size:10px;line-height:12px | 0 1404 300 20 0 0 300 20 root
textFlexG | textG | display:inline-flex | 0 0 60 14 0 0 60 14 textG
textBlockG | textFlexG | display:block;border:1px solid red;--text:ab | 0 0 14 14 1 1 12 12 textG
textChipG | textFlexG | display:inline-block;border:1px solid red;--text:abc | 14 0 20 14 1 1 18 12 textG
textPlainG | textFlexG | border:1px solid red;--text:abcd | 34 0 26 14 1 1 24 12 textG
textH | root | position:relative;width:300px;height:30px;flex-shrink:0;font-size:10px;line-height:12px | 0 1424 300 30 0 0 300 30 root
textFlexH | textH | display:inline-flex;position:relative;border:2px solid red | 0 0 88 16 2 2 84 12 textH
textBlockH | textFlexH | display:block;width:30px;height:12px;--text:ab | 0 0 30 12 0 0 30 12 textFlexH
textChipH | textFlexH | display:inline-block;width:30px;height:12px;--text:abc | 30 0 30 12 0 0 30 12 textFlexH
textPlainH | textFlexH | --text:abcd | 60 0 24 12 0 0 24 12 textFlexH
textI | root | position:relative;width:300px;height:20px;flex-shrink:0;font-size:10px;line-height:12px | 0 1454 300 20 0 0 300 20 root
textFlexI | textI | display:inline-flex | 0 0 54 12 0 0 54 12 textI
textBlockI | textFlexI | display:block | 0 0 12 12 0 0 12 12 textI
textInBlockI | textBlockI | --text:ab | 0 1 12 10 0 0 0 0 textI
textChipI | textFlexI | display:inline-block | 12 0 18 12 0 0 18 12 textI
textInChipI | textChipI | --text:abc | 12 1 18 10 0 0 0 0 textI
textPlainI | textFlexI | color:red | 30 0 24 12 0 0 24 12 textI
textInPlainI | textPlainI | --text:abcd | 30 1 24 10 0 0 0 0 textI
padHolds | root | position:relative;width:100px;height:40px;border:2px solid red;padding:3px;flex-shrink:0 | 0 1474 100 40 2 2 96 36 root
padInside | padHolds | margin:5px;height:20px;flex-shrink:0 | 8 8 80 20 0 0 80 20 padHolds
noBoxAbs | padInside | display:contents;position:absolute;transform:translate(7px,3px) | 0 0 0 0 0 0 0 0 -
inNoBoxAbs | noBoxAbs | width:20px;height:10px;flex-shrink:0 | 8 8 20 10 0 0 20 10 padHolds
textJ | root | position:relative;width:200px;height:20px;flex-shrink:0;font-size:10px;line-height:20px;--text:ab | 0 1514 200 20 0 0 200 20 root
textEdgeJ | textJ | position:relative;border:3px solid red;padding:0 4px;--text:cd | 12 2 38 16 0 0 0 0 textJ
textInEdgeJ | textEdgeJ | --text:ef | 19 3 12 10 0 0 0 0 textEdgeJ";

/// As above, in a page that has an offset and a root with a border of its own.
const OFFSET_PAGE: &str = "body{margin:11px 0 0 7px;padding:5px 0 0 3px;border:2px solid red} #root{border:4px solid red;padding:1px}";
const OFFSET_BOXES_IN_PAGE: &str = "\
flow | root | margin:4px 0 0 6px;width:20px;height:10px;flex-shrink:0 | 23 27 20 10 0 0 20 10 root
rel | root | position:relative;left:3px;width:60px;height:30px;border:2px solid red;flex-shrink:0 | 20 37 60 30 2 2 56 26 root
inRel | rel | width:20px;height:10px | 0 0 20 10 0 0 20 10 rel
abs | root | position:absolute;left:5px;top:6px;width:20px;height:10px | 5 6 20 10 0 0 20 10 root
fixed | root | position:fixed;left:5px;top:6px;width:20px;height:10px | 5 6 20 10 0 0 20 10 -
list | root | width:100px;height:60px;border:1px solid red;flex-shrink:0 | 17 67 100 60 1 1 98 58 root
row1 | list | height:40px;flex-shrink:0 | 0 0 98 40 0 0 98 40 list
row2 | list | height:40px;flex-shrink:0 | 0 40 98 40 0 0 98 40 list
listFlat | root | position:static;width:100px;height:90px;border:1px solid red;flex-shrink:0 | 17 127 100 90 1 1 98 88 root
flatRow1 | listFlat | height:40px;flex-shrink:0 | 18 128 98 40 0 0 98 40 root
flatRow2 | listFlat | height:40px;flex-shrink:0 | 18 168 98 40 0 0 98 40 root
modal | root | position:fixed;inset:0;width:100%;height:100%;padding:10px | 0 0 320 480 0 0 320 480 -
inModal | modal | width:20px;height:10px | 10 10 20 10 0 0 20 10 modal
fixedInModal | modal | position:fixed;top:15px;left:6px;width:10px;height:10px | 6 15 10 10 0 0 10 10 -
modalFlat | rel | position:static;inset:0;width:100%;height:100%;margin:12px 0 0 17px | 17 12 320 480 0 0 320 480 -
inFlat | modalFlat | width:20px;height:10px | 0 0 20 10 0 0 20 10 modalFlat
absInFlat | modalFlat | position:absolute;top:25px;left:6px;width:10px;height:10px | 6 25 10 10 0 0 10 10 modalFlat
fixedInFlat | modalFlat | position:fixed;top:15px;left:6px;width:10px;height:10px | 6 15 10 10 0 0 10 10 -";

/// Boxes that not the `offsetParent` places: a paragraph, or a box of the layout for `display: contents`. Without page styles.
const OFFSET_HELD: &str = "\
wOuter | root | margin:5px 0 0 9px;border:2px solid red;width:200px;height:40px;flex-shrink:0;font-size:10px;line-height:12px | 9 5 200 40 2 2 196 36 root
textOutK | wOuter | font-size:10px;line-height:12px | 11 7 196 12 0 0 196 12 root
textMidK | textOutK | color:red | 11 8 40 10 0 0 0 0 root
textFlexK | textMidK | display:inline-flex;vertical-align:top;width:40px;height:12px | 11 7 40 12 0 0 40 12 root
textFixedK | textFlexK | position:fixed;--text:ab | 11 7 12 12 0 0 12 12 -
absHoldL | root | position:absolute;left:30px;top:40px;width:120px;height:40px;border:3px solid red | 30 40 120 40 3 3 114 34 root
textOutL | absHoldL | font-size:10px;line-height:12px | 0 0 114 12 0 0 114 12 absHoldL
textFlexL | textOutL | display:inline-flex;vertical-align:top;width:40px;height:12px | 0 0 40 12 0 0 40 12 absHoldL
textFixedL | textFlexL | position:fixed;--text:ab | 33 43 12 12 0 0 12 12 -
relHoldL | root | position:relative;margin:4px 0 0 6px;border:1px solid red;width:150px;height:60px;flex-shrink:0 | 6 49 150 60 1 1 148 58 root
absInRelL | relHoldL | position:absolute;left:30px;top:20px;width:110px;height:30px;border:3px solid red | 30 20 110 30 3 3 104 24 relHoldL
textOutM | absInRelL | font-size:10px;line-height:12px | 0 0 104 12 0 0 104 12 absInRelL
textFlexM | textOutM | display:inline-flex;vertical-align:top;width:40px;height:12px | 0 0 40 12 0 0 40 12 absInRelL
textFixedM | textFlexM | position:fixed;--text:ab | 40 73 12 12 0 0 12 12 -
fixedHoldN | root | position:fixed;left:30px;top:20px;width:110px;height:30px;border:3px solid red | 30 20 110 30 3 3 104 24 -
textOutN | fixedHoldN | font-size:10px;line-height:12px | 0 0 104 12 0 0 104 12 fixedHoldN
textFlexN | textOutN | display:inline-flex;vertical-align:top;width:40px;height:12px | 0 0 40 12 0 0 40 12 fixedHoldN
textFixedN | textFlexN | position:fixed;--text:ab | 33 23 12 12 0 0 12 12 -
movedHoldO | root | transform:translate(3px,2px);margin:4px 0 0 6px;border:2px solid red;width:110px;height:30px;flex-shrink:0 | 6 113 110 30 2 2 106 26 root
absInMovedO | movedHoldO | position:absolute;left:10px;top:5px;border:1px solid red;width:60px;height:20px | 10 5 60 20 1 1 58 18 movedHoldO
textOutO | absInMovedO | font-size:10px;line-height:12px | 0 0 58 12 0 0 58 12 absInMovedO
textFlexO | textOutO | display:inline-flex;vertical-align:top;width:40px;height:12px | 0 0 40 12 0 0 40 12 absInMovedO
textFixedO | textFlexO | position:fixed;--text:ab | 11 6 12 12 0 0 12 12 movedHoldO
relB | root | position:relative;width:120px;height:60px;flex-shrink:0;border:solid red;border-width:1px 7px 4px 4px | 0 143 120 60 4 1 109 55 root
noBoxB | relB | display:contents;position:sticky | 0 0 0 0 0 0 0 0 -
absB | noBoxB | position:absolute;left:20px;top:18px;width:20px;height:10px | 20 18 20 10 0 0 20 10 relB
noBoxRelB | relB | display:contents;position:relative | 0 0 0 0 0 0 0 0 -
absRelB | noBoxRelB | position:absolute;left:21px;top:17px;width:20px;height:10px | 21 17 20 10 0 0 20 10 relB
inAbsRelB | noBoxRelB | width:20px;height:10px;flex-shrink:0 | 0 0 20 10 0 0 20 10 relB";

/// The same boxes in a page whose `<body>` and `#root` have margins, borders and padding.
const OFFSET_HELD_PAGE: &str = "body{margin:11px 0 0 7px;padding:5px 0 0 3px;border:2px solid red;position:relative} #root{border:4px solid red;padding:1px;margin:2px 0 0 5px}";
const OFFSET_HELD_IN_PAGE: &str = "\
wOuter | root | margin:5px 0 0 9px;border:2px solid red;width:200px;height:40px;flex-shrink:0;font-size:10px;line-height:12px | 24 19 200 40 2 2 196 36 root
textOutK | wOuter | font-size:10px;line-height:12px | 26 21 196 12 0 0 196 12 root
textMidK | textOutK | color:red | 26 22 40 10 0 0 0 0 root
textFlexK | textMidK | display:inline-flex;vertical-align:top;width:40px;height:12px | 26 21 40 12 0 0 40 12 root
textFixedK | textFlexK | position:fixed;--text:ab | 33 32 12 12 0 0 12 12 -
absHoldL | root | position:absolute;left:30px;top:40px;width:120px;height:40px;border:3px solid red | 32 42 120 40 3 3 114 34 root
textOutL | absHoldL | font-size:10px;line-height:12px | 0 0 114 12 0 0 114 12 absHoldL
textFlexL | textOutL | display:inline-flex;vertical-align:top;width:40px;height:12px | 0 0 40 12 0 0 40 12 absHoldL
textFixedL | textFlexL | position:fixed;--text:ab | 42 56 12 12 0 0 12 12 -
relHoldL | root | position:relative;margin:4px 0 0 6px;border:1px solid red;width:150px;height:60px;flex-shrink:0 | 21 63 150 60 1 1 148 58 root
absInRelL | relHoldL | position:absolute;left:30px;top:20px;width:110px;height:30px;border:3px solid red | 30 20 110 30 3 3 104 24 relHoldL
textOutM | absInRelL | font-size:10px;line-height:12px | 0 0 104 12 0 0 104 12 absInRelL
textFlexM | textOutM | display:inline-flex;vertical-align:top;width:40px;height:12px | 0 0 40 12 0 0 40 12 absInRelL
textFixedM | textFlexM | position:fixed;--text:ab | 62 98 12 12 0 0 12 12 -
fixedHoldN | root | position:fixed;left:30px;top:20px;width:110px;height:30px;border:3px solid red | 30 20 110 30 3 3 104 24 -
textOutN | fixedHoldN | font-size:10px;line-height:12px | 0 0 104 12 0 0 104 12 fixedHoldN
textFlexN | textOutN | display:inline-flex;vertical-align:top;width:40px;height:12px | 0 0 40 12 0 0 40 12 fixedHoldN
textFixedN | textFlexN | position:fixed;--text:ab | 33 23 12 12 0 0 12 12 -
movedHoldO | root | transform:translate(3px,2px);margin:4px 0 0 6px;border:2px solid red;width:110px;height:30px;flex-shrink:0 | 21 127 110 30 2 2 106 26 root
absInMovedO | movedHoldO | position:absolute;left:10px;top:5px;border:1px solid red;width:60px;height:20px | 10 5 60 20 1 1 58 18 movedHoldO
textOutO | absInMovedO | font-size:10px;line-height:12px | 0 0 58 12 0 0 58 12 absInMovedO
textFlexO | textOutO | display:inline-flex;vertical-align:top;width:40px;height:12px | 0 0 40 12 0 0 40 12 absInMovedO
textFixedO | textFlexO | position:fixed;--text:ab | 11 6 12 12 0 0 12 12 movedHoldO
relB | root | position:relative;width:120px;height:60px;flex-shrink:0;border:solid red;border-width:1px 7px 4px 4px | 15 157 120 60 4 1 109 55 root
noBoxB | relB | display:contents;position:sticky | 0 0 0 0 0 0 0 0 -
absB | noBoxB | position:absolute;left:20px;top:18px;width:20px;height:10px | 20 18 20 10 0 0 20 10 relB
noBoxRelB | relB | display:contents;position:relative | 0 0 0 0 0 0 0 0 -
absRelB | noBoxRelB | position:absolute;left:21px;top:17px;width:20px;height:10px | 21 17 20 10 0 0 20 10 relB
inAbsRelB | noBoxRelB | width:20px;height:10px;flex-shrink:0 | 0 0 20 10 0 0 20 10 relB";

/// Shapes that no larger page can hold, each with its page styles: a `display: contents` out of the flow takes its content out
/// of it too, `<html>` with a filter places boxes here, a text starts in the middle of a line, and `#root` has no box.
const OFFSET_ALONE: &[(&str, &str)] = &[
    ("", "\
relD | root | position:relative;margin:11px 0 0 13px;width:150px;height:60px;flex-shrink:0;border:solid red;border-width:1px 7px 4px 4px | 13 11 150 60 4 1 139 55 root
noBoxD | relD | display:contents;position:fixed | 0 0 0 0 0 0 0 0 -
inNoBoxD | noBoxD | width:30px;height:20px;flex-shrink:0 | 0 0 30 20 0 0 30 20 relD"),
    (OFFSET_HELD_PAGE, "\
tall | root | position:absolute;left:100px;top:0;width:30px;height:700px | 102 2 30 700 0 0 30 700 root
noBoxD | root | display:contents;position:fixed | 0 0 0 0 0 0 0 0 -
inNoBoxD | noBoxD | width:30px;height:20px;flex-shrink:0 | 15 14 30 20 0 0 30 20 root"),
    ("body{margin:11px 0 0 7px} #root{border:4px solid red;margin:2px 0 0 5px;position:relative}", "\
tall | root | position:absolute;left:100px;top:0;width:30px;height:700px | 100 0 30 700 0 0 30 700 root
noBoxD | root | display:contents;position:fixed | 0 0 0 0 0 0 0 0 -
inNoBoxD | noBoxD | width:30px;height:20px;flex-shrink:0 | 0 0 30 20 0 0 30 20 root"),
    ("html{margin:3px;border:1px solid red;backdrop-filter:blur(2px)} body{margin:11px 0 0 7px;padding:5px 0 0 3px;border:2px solid red} #root{border:4px solid red;padding:1px;margin:2px 0 0 5px}", "\
autoE | root | position:fixed;width:20px;height:10px | 26 29 20 10 0 0 20 10 -
autoAbsE | root | position:absolute;width:20px;height:10px | 26 29 20 10 0 0 20 10 root
tall | root | width:30px;height:700px;flex-shrink:0 | 23 26 30 700 0 0 30 700 root"),
    ("html{margin:4px 0 0 6px;backdrop-filter:blur(2px)} body{margin:0}", "\
auto | root | position:fixed;width:20px;height:10px | 6 4 20 10 0 0 20 10 -
autoAbs | root | position:absolute;width:20px;height:10px | 6 4 20 10 0 0 20 10 root
tall | root | width:30px;height:700px;flex-shrink:0 | 0 0 30 700 0 0 30 700 root"),
    ("", "\
textOut | root | white-space:normal;width:120px;font-size:20px;line-height:20px | 0 0 120 40 0 0 120 40 root
textA | textOut | --text:abcdef | 0 0 72 20 0 0 0 0 root
textRel | textOut | position:relative | 72 0 108 40 0 0 0 0 root
textB | textRel | --text:abc  | 0 0 36 20 0 0 0 0 textRel
textC | textRel | --text:abcdefgh | -72 20 96 20 0 0 0 0 textRel"),
    ("body{margin:8px 0 0 9px} #root{display:contents;position:relative;border:3px solid red}", "\
tall | root | position:absolute;left:100px;top:0;width:30px;height:700px | 100 0 30 700 0 0 30 700 root
flow | root | width:30px;height:20px;flex-shrink:0 | 9 8 30 20 0 0 30 20 root
abs | root | position:absolute;left:7px;top:6px;width:30px;height:20px | 7 6 30 20 0 0 30 20 root"),
];

/// What makes `html`, `body` and `#root` hold a box out of the flow: an absolute and a fixed one without insets, left, top and
/// `offsetParent`. A filter does it on `body` and `#root`, and not on `html`. Left out: a fixed box under an `html` with a
/// transform, which has `html` as its `offsetParent` in Chromium.
const OFFSET_HOLDERS: &[([&str; 3], &str, &str)] = &[
    (["", "", ""], "31 33 root", "31 33 -"),
    (["position:relative", "", ""], "25 29 root", "31 33 -"),
    (["transform:translate(0px,0px)", "", ""], "25 29 root", ""),
    (["translate:0px 0px", "", ""], "25 29 root", ""),
    (["rotate:0deg", "", ""], "25 29 root", ""),
    (["scale:1", "", ""], "25 29 root", ""),
    (["backdrop-filter:blur(2px)", "", ""], "31 33 root", "31 33 -"),
    (["", "position:relative", ""], "15 14 root", "31 33 -"),
    (["", "transform:translate(0px,0px)", ""], "15 14 root", "15 14 root"),
    (["", "translate:0px 0px", ""], "15 14 root", "15 14 root"),
    (["", "rotate:0deg", ""], "15 14 root", "15 14 root"),
    (["", "scale:1", ""], "15 14 root", "15 14 root"),
    (["", "backdrop-filter:blur(2px)", ""], "15 14 root", "15 14 root"),
    (["", "", "position:relative"], "1 1 root", "31 33 -"),
    (["", "", "transform:translate(0px,0px)"], "1 1 root", "1 1 root"),
    (["", "", "translate:0px 0px"], "1 1 root", "1 1 root"),
    (["", "", "rotate:0deg"], "1 1 root", "1 1 root"),
    (["", "", "scale:1"], "1 1 root", "1 1 root"),
    (["", "", "backdrop-filter:blur(2px)"], "1 1 root", "1 1 root"),
];

/// `OFFSET_PAGE` with a margin on `#root`, and with more on `html`, `body` and `#root`: what each box of `BOXES_IN_PAGES`
/// has left, top, and as its `offsetParent`, before and after the page scrolled.
const OFFSET_PAGES: &[([&str; 3], &str)] = &[
    (["", "", ""], "28 29 root, 25 39 root, 0 0 rel, 5 6 root, 5 6 -, 22 69 root, 23 70 root, 0 0 -, 6 15 -, 22 159 root"),
    (["", "position:relative", ""], "21 18 root, 18 28 root, 0 0 rel, 7 8 root, 5 6 -, 15 58 root, 16 59 root, 0 0 -, 6 15 -, 15 148 root"),
    (["", "", "position:relative"], "7 5 root, 4 15 root, 0 0 rel, 5 6 root, 5 6 -, 1 45 root, 2 46 root, 0 0 -, 6 15 -, 1 135 root"),
    (["", "position:relative", "position:relative"], "7 5 root, 4 15 root, 0 0 rel, 5 6 root, 5 6 -, 1 45 root, 2 46 root, 0 0 -, 6 15 -, 1 135 root"),
    (["", "", "transform:translate(1px,2px)"], "7 5 root, 4 15 root, 0 0 rel, 5 6 root, 5 6 root, 1 45 root, 2 46 root, 0 0 -, 6 15 -, 1 135 root"),
    (["", "transform:translate(1px,2px)", ""], "28 29 root, 25 39 root, 0 0 rel, 7 8 root, 7 8 root, 22 69 root, 23 70 root, 0 0 -, 6 15 -, 22 159 root"),
    (["", "position:relative;transform:translate(1px,2px)", ""], "21 18 root, 18 28 root, 0 0 rel, 7 8 root, 7 8 root, 15 58 root, 16 59 root, 0 0 -, 6 15 -, 15 148 root"),
    (["margin:3px;border:1px solid red", "", ""], "29 30 root, 26 40 root, 0 0 rel, 5 6 root, 5 6 -, 23 70 root, 24 71 root, 0 0 -, 6 15 -, 23 160 root"),
    (["margin:3px;border:1px solid red;position:relative", "", ""], "29 30 root, 26 40 root, 0 0 rel, 6 7 root, 5 6 -, 23 70 root, 24 71 root, 0 0 -, 6 15 -, 23 160 root"),
    (["margin:3px;border:1px solid red", "position:relative", ""], "21 18 root, 18 28 root, 0 0 rel, 7 8 root, 5 6 -, 15 58 root, 16 59 root, 0 0 -, 6 15 -, 15 148 root"),
    (["", "position:absolute;left:9px;top:8px", ""], "21 18 root, 18 28 root, 0 0 rel, 7 8 root, 5 6 -, 15 58 root, 16 59 root, 0 0 -, 6 15 -, 15 148 root"),
    (["", "", "position:absolute;left:9px;top:8px"], "7 5 root, 4 15 root, 0 0 rel, 5 6 root, 5 6 -, 1 45 root, 2 46 root, 0 0 -, 6 15 -, 1 135 root"),
    (["", "position:relative", "display:contents"], "11 11 root, 8 21 root, 0 0 rel, 7 8 root, 5 6 -, 5 51 root, 6 52 root, 0 0 -, 6 15 -, 5 141 root"),
    (["", "backdrop-filter:blur(2px)", ""], "28 29 root, 25 39 root, 0 0 rel, 7 8 root, 7 8 root, 22 69 root, 23 70 root, 0 0 -, 6 15 -, 22 159 root"),
    (["", "", "backdrop-filter:blur(2px)"], "7 5 root, 4 15 root, 0 0 rel, 5 6 root, 5 6 root, 1 45 root, 2 46 root, 0 0 -, 6 15 -, 1 135 root"),
    (["", "position:relative;left:4px;top:3px", ""], "21 18 root, 18 28 root, 0 0 rel, 7 8 root, 5 6 -, 15 58 root, 16 59 root, 0 0 -, 6 15 -, 15 148 root"),
    (["", "transform:translate(1px,2px)", "position:relative;left:2px"], "7 5 root, 4 15 root, 0 0 rel, 5 6 root, 7 8 root, 1 45 root, 2 46 root, 0 0 -, 6 15 -, 1 135 root"),
];

/// Name, parent, style, and the sizes, which are the same in each page.
const BOXES_IN_PAGES: &[(&str, &str)] = &[
    ("flow | root | margin:4px 0 0 6px;width:20px;height:10px;flex-shrink:0", "20 10 0 0 20 10"),
    ("rel | root | position:relative;left:3px;width:60px;height:30px;border:2px solid red;flex-shrink:0", "60 30 2 2 56 26"),
    ("inRel | rel | width:20px;height:10px", "20 10 0 0 20 10"),
    ("abs | root | position:absolute;left:5px;top:6px;width:20px;height:10px", "20 10 0 0 20 10"),
    ("fixed | root | position:fixed;left:5px;top:6px;width:20px;height:10px", "20 10 0 0 20 10"),
    ("listFlat | root | position:static;width:100px;height:90px;border:1px solid red;flex-shrink:0", "100 90 1 1 98 88"),
    ("flatRow1 | listFlat | height:40px;flex-shrink:0", "98 40 0 0 98 40"),
    ("modal | root | position:fixed;inset:0;width:100%;height:100%;padding:10px", "320 480 0 0 320 480"),
    ("fixedInModal | modal | position:fixed;top:15px;left:6px;width:10px;height:10px", "10 10 0 0 10 10"),
    ("tall | root | width:30px;height:700px;flex-shrink:0", "30 700 0 0 30 700"),
];

/// A text out of the flow that its paragraph places: what it has left, top, and as its `offsetParent` in each page, as
/// `OFFSET_PAGES`. The box around the paragraph comes first.
const OFFSET_TEXTS_IN_PAGES: &[(&str, &str)] = &[
    ("body{margin:11px 0 0 7px;padding:5px 0 0 3px;border:2px solid red;transform:translate(1px,2px)} #root{border:4px solid red;padding:1px;margin:2px 0 0 5px;position:relative}",
     "10 6 root, 12 8 root, 12 8 root, 26 21 root, 52 8 root, 52 8 root, 30 40 root, 0 0 absHoldQ, 0 0 absHoldQ, 47 56 root, 1 46 root"),
    ("html{margin:3px;border:1px solid red} body{margin:11px 0 0 7px;padding:5px 0 0 3px;border:2px solid red} #root{border:4px solid red;padding:1px;margin:2px 0 0 5px}",
     "32 31 root, 34 33 root, 34 33 root, 37 36 -, 74 33 root, 77 36 root, 30 40 root, 0 0 absHoldQ, 0 0 absHoldQ, 33 43 -, 23 71 root"),
    ("body{margin:11px 0 0 7px;padding:5px 0 0 3px;border:2px solid red;transform:translate(1px,2px)} #root{border:4px solid red;padding:1px;margin:2px 0 0 5px}",
     "31 30 root, 33 32 root, 33 32 root, 26 21 root, 73 32 root, 66 21 root, 32 42 root, 0 0 absHoldQ, 0 0 absHoldQ, 35 45 root, 22 70 root"),
    ("html{margin:3px;border:1px solid red;position:relative} body{margin:11px 0 0 7px;padding:5px 0 0 3px;border:2px solid red} #root{border:4px solid red;padding:1px;margin:2px 0 0 5px}",
     "32 31 root, 34 33 root, 34 33 root, 37 36 -, 74 33 root, 74 33 root, 31 41 root, 0 0 absHoldQ, 0 0 absHoldQ, 37 47 -, 23 71 root"),
];

const TEXTS_IN_PAGES: &[(&str, &str)] = &[
    ("wOuter | root | margin:5px 0 0 9px;border:2px solid red;width:200px;height:40px;flex-shrink:0;font-size:10px;line-height:12px", "200 40 2 2 196 36"),
    ("textOutK | wOuter | font-size:10px;line-height:12px", "196 12 0 0 196 12"),
    ("textFlexK | textOutK | display:inline-flex;vertical-align:top;width:40px;height:12px", "40 12 0 0 40 12"),
    ("textFixedK | textFlexK | position:fixed;--text:ab", "12 12 0 0 12 12"),
    ("textFlexP | textOutK | display:inline-flex;vertical-align:top;width:40px;height:12px", "40 12 0 0 40 12"),
    ("textAbsP | textFlexP | position:absolute;--text:ab", "12 12 0 0 12 12"),
    ("absHoldQ | root | position:absolute;left:30px;top:40px;width:120px;height:40px;border:3px solid red", "120 40 3 3 114 34"),
    ("textOutQ | absHoldQ | font-size:10px;line-height:12px", "114 12 0 0 114 12"),
    ("textFlexQ | textOutQ | display:inline-flex;vertical-align:top;width:40px;height:12px", "40 12 0 0 40 12"),
    ("textFixedQ | textFlexQ | position:fixed;--text:ab", "12 12 0 0 12 12"),
    ("tall | root | width:30px;height:700px;flex-shrink:0", "30 700 0 0 30 700"),
];

const SCROLLED: &str = r#"[["scroller", 30, 40], ["relScroller", 30, 40], ["stickScroller", 30, 40], ["rtl", -30, 40], ["relRtl", -30, 40], ["reverse", 0, -40], ["list", 0, 20]]"#;

/// 8 and 2 of 10 px of each letter are above and below the baseline, as in the font that Chromium had.
unsafe extern "C" fn letter(_: *mut c_void, size: f32, _: u16, up: *mut f32, down: *mut f32, line: *mut f32) -> u8 {
    unsafe { (*up, *down, *line) = (size * 0.8, size * 0.2, size) };
    1
}

unsafe extern "C" fn beside_native_views(_: *mut c_void, x: *mut f32, y: *mut f32) {
    unsafe { (*x, *y) = (13., 29.) };
}

/// packages/core reads an element over the bridge of an app, so nothing here comes from a mock of the bridge. The root
/// is not in the corner of its window, which changes none of these values.
#[test]
fn an_element_has_the_offsets_and_the_client_size_of_chromium() {
    // The hosts give a Modal a window of its own. A desktop window without a title bar does not.
    for modal_window in [true, false] {
        read_offset_boxes(modal_window, "", OFFSET_BOXES);
        read_offset_boxes(modal_window, OFFSET_PAGE, OFFSET_BOXES_IN_PAGE);
        read_offset_boxes(modal_window, "", OFFSET_HELD);
        read_offset_boxes(modal_window, OFFSET_HELD_PAGE, OFFSET_HELD_IN_PAGE);
        for (page, boxes) in OFFSET_ALONE {
            read_offset_boxes(modal_window, page, boxes);
        }
        for ([html, body, root], abs, fixed) in OFFSET_HOLDERS {
            let page = format!(
                "html{{margin:4px 0 0 6px;border:1px solid red;padding:3px 0 0 2px;{html}}} \
                 body{{margin:11px 0 0 7px;border:2px solid red;padding:5px 0 0 3px;{body}}} \
                 #root{{margin:2px 0 0 5px;border:4px solid red;padding:1px;{root}}}"
            );
            for (position, place) in [("absolute", abs), ("fixed", fixed)].into_iter().filter(|(_, place)| !place.is_empty()) {
                let what = format!("auto | root | position:{position};width:20px;height:10px");
                read_offset_boxes(modal_window, &page, &boxes_at(&[(&what, "20 10 0 0 20 10")], place));
            }
        }
        for ([html, body, root], places) in OFFSET_PAGES {
            let root = if *root == "display:contents" { root.to_string() } else { format!("border:4px solid red;padding:1px;margin:2px 0 0 5px;{root}") };
            let page = format!("html{{{html}}} body{{margin:11px 0 0 7px;padding:5px 0 0 3px;border:2px solid red;{body}}} #root{{{root}}}");
            read_offset_boxes(modal_window, &page, &boxes_at(BOXES_IN_PAGES, places));
        }
        for (page, places) in OFFSET_TEXTS_IN_PAGES {
            read_offset_boxes(modal_window, page, &boxes_at(TEXTS_IN_PAGES, places));
        }
    }
}

fn boxes_at(boxes: &[(&str, &str)], places: &str) -> String {
    let rows = boxes.iter().zip(places.split(", ")).map(|((what, size), place)| {
        let (at, parent) = place.rsplit_once(' ').unwrap();
        format!("{what} | {at} {size} {parent}")
    });
    rows.collect::<Vec<_>>().join("\n")
}

fn read_offset_boxes(modal_window: bool, page: &str, boxes: &str) {
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    unsafe { doc.hooks_mut().font_metrics = Some(letter) };
    if modal_window {
        doc.set_modal_viewport(320., 480., 0., 0., 0., 0.);
    }
    let env = JsiEnvC { root_window_origin: Some(beside_native_views), ..Default::default() };
    let rt = unsafe { BakeRuntime::new(&mut *doc, &env, 320., 480., 1.) };
    let geometry = include_str!("../../../../../packages/core/src/signal/geometry.js").replace("export function", "function");
    eval(&rt, &format!("{geometry}\nglobalThis.readerOf = createGeometryReader;"));
    eval(&rt, &format!("globalThis.PAGE = `{page}`; globalThis.BOXES = `{boxes}`; globalThis.SCROLLED = {SCROLLED};"));
    eval(&rt, &format!("globalThis.LIST_ITEM_HEIGHT = {};", StyleKey::ListItemHeight as u16));
    eval(
        &rt,
        r#"
        var b = __bn, calls = [], counted = {}, wrong = [], modals = [];
        Object.keys(b).forEach(function (name) {
            counted[name] = typeof b[name] !== "function" ? b[name] : function () { calls.push(name); return b[name].apply(b, arguments); };
        });
        if (PAGE) b.stylesheet(PAGE, "page");
        var root = { id: 0, name: "root", handle: b.root(), parent: null };
        var nodes = new Map([[0, root]]), byKey = new Map([[b.key(root.handle), root]]), named = { root: root };
        var rows = BOXES.split("\n").map(function (line, i) {
            var part = line.split(" | "), parent = named[part[1]];
            var kind = (/^(modal|list|text)/.exec(part[0]) || [])[0], text = /--text:(.*)/.exec(part[2]);
            var rec = { id: i + 1, name: part[0], handle: b.create({ modal: 9, list: 4, text: 1 }[kind] || 0), parent: parent };
            b.attr(rec.handle, "style", part[2]);
            if (kind === "list") b.style(rec.handle, LIST_ITEM_HEIGHT, 40, 0);
            if (kind === "modal") modals.push(rec.handle);
            if (text) b.text(rec.handle, text[1]);
            b.insert(parent.handle, rec.handle);
            nodes.set(rec.id, rec);
            byKey.set(b.key(rec.handle), rec);
            named[rec.name] = rec;
            return { rec: rec, before: part[3], after: part[4] || part[3] };
        });
        modals.forEach(function (modal) { b.showModal(modal); });
        b.commit();
        var reader = readerOf({ bn: counted, nodes: nodes, byKey: byKey, rootRec: root });
        function check(when) {
            rows.forEach(function (row) {
                calls = [];
                var g = reader.readElementGeometry(row.rec.id);
                if (calls.length > 1) wrong.push(row.rec.name + " asks the core " + calls.length + " times: " + calls);
                // element-api.js rounds these, as the web does.
                var is = g.slice(4, 12).map(Math.round).join(" ") + " " + (isNaN(g[16]) ? "-" : nodes.get(g[16]).name);
                if (is !== row[when]) wrong.push(row.rec.name + " " + when + ": " + is + ", Chromium " + row[when]);
            });
        }
        check("before");
        var tall = named.tall, top = tall && b.elementGeometry(tall.handle)[1];
        if (tall) b.scrollTo(root.handle, 0, 50, false);
        SCROLLED.forEach(function (to) { if (named[to[0]]) b.scrollTo(named[to[0]].handle, to[1], to[2], false); });
        b.commit();
        check("after");
        if (tall && b.elementGeometry(tall.handle)[1] !== top - 50) wrong.push("the page did not scroll");
        function report() { if (wrong.length) throw Error(wrong.length + " wrong in " + PAGE + ":\n" + wrong.join("\n")); }
        report();
        // A bundle on an installed app from before `elementGeometry` still reads the window rectangle and the scrolling.
        delete counted.elementGeometry;
        function parts(g) { return String([g.slice(0, 4), g.slice(12, 16)]); }
        rows.forEach(function (row) {
            var now = reader.readElementGeometry(row.rec.id), whole = b.elementGeometry(row.rec.handle);
            if (parts(now) !== parts(whole)) wrong.push(row.rec.name + " in parts: " + parts(now) + ", whole: " + parts(whole));
        });
        report();
    "#,
    );
}
