//! Run the same Hermes history against three concrete document layouts.
use bake_core::baked::{encode_baked_from_doc, load_baked};
use bake_core::doc::{CommitStats, Doc, HostCallbacks};
use bake_core::style_keys::{StyleKey, UNIT_POINT};
use bake_core::tags::Tag;
use bake_host::{HostCall, MockHostConfig, NativeHostConfig};
use bake_jsi::doc_ops;
use bake_jsi::{BakeRuntime, JsiDocHandle, JsiEnvC, bake_jsi_runtime_free, bake_jsi_runtime_new};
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

fn history<H: NativeHostConfig>(doc: &mut Doc<H>) {
    assert_eq!(std::mem::offset_of!(Doc<H>, core), 0);
    assert_eq!(
        JsiDocHandle::new(doc).ctx,
        std::ptr::from_mut(&mut doc.core).cast()
    );
    load_baked(doc, &snapshot(), Some(42)).unwrap();
    unsafe {
        doc.set_font_scale(1.25);
        doc.commit(320., 480.);
    }
    let adopted = unsafe { (&(*doc.root).children)[0] };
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
    assert_eq!(doc.live_nodes, 2);
    let layouts = doc.layout_runs;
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
    assert_eq!(doc.layout_runs, layouts);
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
    let scroll = unsafe { (&(*doc.root).children)[0] };
    let tile = unsafe { (&(*scroll).children)[0] };
    assert_eq!(unsafe { (*scroll).scroll_y }, 17.);
    assert_eq!(doc.input.focused, tile);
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
    assert!(doc.input.focused.is_null());
    assert_eq!(unsafe { (*tile).get_attr("data-empty") }, None);
    let custom = unsafe { (&(*doc.root).children)[2] };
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
    assert!(!doc.motion.is_empty());
    assert_eq!(commits.len(), 1);
    assert_eq!(commits[0].layout_ms, 0.);
    assert_eq!(commits[0].host_calls, 0);

    eval(&rt, "if (b.showPopover !== undefined) throw Error('unexpected popover API'); b.showModal(custom);");
    assert_eq!(doc.overlays.top_modal(), Some(custom));
    eval(&rt, "b.hideOverlay(custom);");
    assert!(!doc.overlays.is_open(custom));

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
    assert!(doc.input.focused.is_null());
    assert!(unsafe { (*doc.root).children.is_empty() });
    assert!(unsafe { (*adopted).removed });
    assert_eq!(unsafe { (*adopted).direct_transform.unwrap() }, matrix);
    let deadline = Instant::now() + Duration::from_secs(3);
    // Hades may finish finalizers on another thread. The bound function retains box.
    let mut freed = 0;
    for remaining in [2, 1] {
        while doc.live_nodes > remaining && Instant::now() < deadline {
            rt.collect_garbage();
            freed += unsafe { doc.drain_release_queue() };
        }
        assert_eq!(doc.live_nodes, remaining);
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
    history(&mut Doc::new(host, ROOT));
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
    history(&mut doc);
    check_native(&doc.host);
}

#[test]
fn c_vtable_history() {
    let mut host = MockHostConfig::new();
    host.with_c_vtable(|table| history(&mut Doc::new_with_host(*table, ROOT)));
    check_native(&host);
}

#[test]
fn teardown_runs_cleanup_once_without_commits_or_new_work() {
    #[derive(Default)]
    struct Probe {
        cleanups: usize,
        commits: usize,
        timers: usize,
        fetches: usize,
    }
    unsafe extern "C" fn log(ctx: *mut c_void, _: i32, msg: *const std::ffi::c_char) {
        if unsafe { std::ffi::CStr::from_ptr(msg) }.to_bytes() == b"cleanup" {
            unsafe { (*ctx.cast::<Probe>()).cleanups += 1 };
        }
    }
    unsafe extern "C" fn commit(ctx: *mut c_void, _: CommitStats) {
        unsafe { (*ctx.cast::<Probe>()).commits += 1 };
    }
    unsafe extern "C" fn timer(ctx: *mut c_void, _: u32, _: f64, _: u8) {
        unsafe { (*ctx.cast::<Probe>()).timers += 1 };
    }
    unsafe extern "C" fn fetch(
        ctx: *mut c_void,
        _: u32,
        _: *const std::ffi::c_char,
        _: *const std::ffi::c_char,
        _: *const bake_jsi::BakeJsiValueRaw,
        _: *const std::ffi::c_char,
    ) {
        unsafe { (*ctx.cast::<Probe>()).fetches += 1 };
    }
    let mut doc = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
    let mut probe = Probe::default();
    let env = JsiEnvC {
        ctx: std::ptr::from_mut(&mut probe).cast(),
        console_log: Some(log),
        on_commit: Some(commit),
        schedule_timeout: Some(timer),
        fetch_start: Some(fetch),
        ..Default::default()
    };
    let rt = unsafe { BakeRuntime::new(&mut *doc, &env, 320., 480., 1.) };
    eval(
        &rt,
        "const commit = __bn.commit;
         globalThis.__bakeUnmount = function () {
             if (typeof setTimeout(function () {}, 1) !== 'number') throw Error('timer id');
             if (typeof requestAnimationFrame(function () {}) !== 'number') throw Error('frame id');
             __bn.fetchStart('data:text/plain,late', 'GET', {}, '').catch(function () {});
             commit();
             console.log('cleanup');
         };",
    );
    assert_eq!(probe.cleanups, 0);
    drop(rt);
    assert_eq!(probe.cleanups, 1);
    assert_eq!(probe.commits, 0);
    assert_eq!(probe.timers, 0);
    assert_eq!(probe.fetches, 0);
}

#[test]
fn cleanup_can_stop_native_work_without_settling_a_new_runtime() {
    use bake_jsi::{BakeJsiValueRaw, JsiValue};
    use std::ffi::{CStr, c_char};

    #[derive(Default)]
    struct Recorder {
        calls: Vec<String>,
        pending: Vec<u32>,
        logs: Vec<String>,
    }
    unsafe extern "C" fn log(ctx: *mut c_void, _: i32, msg: *const c_char) {
        let recorder = unsafe { &mut *ctx.cast::<Recorder>() };
        recorder.logs.push(unsafe { CStr::from_ptr(msg) }.to_string_lossy().into_owned());
    }
    unsafe extern "C" fn invoke(
        ctx: *mut c_void,
        id: u32,
        module: *const c_char,
        method: *const c_char,
        _: *const BakeJsiValueRaw,
        out: *mut *mut BakeJsiValueRaw,
        _: *mut c_char,
        _: usize,
    ) -> i32 {
        let recorder = unsafe { &mut *ctx.cast::<Recorder>() };
        let name = unsafe { CStr::from_ptr(module) }.to_string_lossy();
        let method = unsafe { CStr::from_ptr(method) }.to_string_lossy();
        recorder.calls.push(format!("{name}.{method}"));
        if method == "stop" {
            recorder.pending.push(id);
            return 2;
        }
        unsafe { *out = JsiValue::from("saved").to_raw() };
        1
    }
    let mut recorder = Recorder::default();
    let env = JsiEnvC {
        ctx: std::ptr::from_mut(&mut recorder).cast(),
        invoke_module: Some(invoke),
        console_log: Some(log),
        ..Default::default()
    };
    let mut doc = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
    let rt = unsafe { BakeRuntime::new(&mut *doc, &env, 320., 480., 1.) };
    eval(
        &rt,
        "globalThis.__bakeUnmount = function () {
             __bn.invokeModule('Recorder', 'onLevel', [true]);
             __bn.invokeModule('Recorder', 'onLevel', [false]);
             __bn.invokeModule('WebSocket', 'open', []);
             __bn.invokeModule('WebSocket', 'close', [1]);
             __bn.invokeModule('HttpStream', 'open', []);
             __bn.invokeModule('HttpStream', 'abort', [2]);
             console.log(__bn.invokeModule('Storage', 'set', ['state', 'done']));
             __bn.invokeModule('Recorder', 'stop', []).catch(function () {});
             console.log('done');
         };",
    );
    drop(rt);
    assert_eq!(
        recorder.calls,
        [
            "Recorder.onLevel",
            "Recorder.onLevel",
            "WebSocket.open",
            "WebSocket.close",
            "HttpStream.open",
            "HttpStream.abort",
            "Storage.set",
            "Recorder.stop",
        ]
    );
    assert_eq!(recorder.logs, ["saved", "done"]);
    let rt = unsafe { BakeRuntime::new(&mut *doc, &env, 320., 480., 1.) };
    eval(&rt, "__bn.invokeModule('Recorder', 'stop', []).then(v => console.log(v))");
    let [old, new] = recorder.pending[..] else { panic!("expected two stop calls") };
    rt.settle_promise(old, Ok(&JsiValue::from("stale")));
    assert_eq!(recorder.logs, ["saved", "done"]);
    rt.settle_promise(new, Ok(&JsiValue::from("fresh")));
    assert_eq!(recorder.logs, ["saved", "done", "fresh"]);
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
        doc_ops::bake_jsi_core_insert(handle, doc.root, foreign.root, null_mut());
        doc_ops::bake_jsi_core_insert(handle, doc.root, node, foreign.root);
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

fn collect_until(rt: &BakeRuntime, doc: &mut Doc<MockHostConfig>, count: u32) {
    let deadline = Instant::now() + Duration::from_secs(3);
    while doc.live_nodes > count && Instant::now() < deadline {
        rt.collect_garbage();
        unsafe { doc.drain_release_queue() };
    }
    assert_eq!(doc.live_nodes, count);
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
    collect_until(&rt, &mut doc, 1);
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
            collect_until(&rt, &mut doc, 1);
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
    collect_until(&rt, &mut doc, 1);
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
        collect_until(&rt, &mut doc, 2);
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
fn keyboard_reads_and_direct_binding_do_not_subscribe_to_motion() {
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let rt = unsafe { BakeRuntime::new(&mut *doc, &JsiEnvC::default(), 390., 844., 1.) };
    let mut frame = bake_core::doc::KeyboardFrame {
        phase: 4, height: 120., target: 300., visible: true, progress: 0.4, inset: 20., duration: 250.,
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
