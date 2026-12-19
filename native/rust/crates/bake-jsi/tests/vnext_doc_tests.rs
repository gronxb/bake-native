//! Run the same Hermes history against three concrete document layouts.
use bake_core::baked::{encode_baked_from_doc, load_baked};
use bake_core::doc::{CommitStats, Doc, HostCallbacks};
use bake_core::style_keys::{StyleKey, UNIT_POINT};
use bake_core::tags::Tag;
use bake_host::{HostCall, MockHostConfig, NativeHostConfig};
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
    let mut baker = Doc::new(HostCallbacks::default(), ROOT);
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
            Tag::Div as u8,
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

    eval(&rt, "b.showPopover(custom, true, box);");
    assert!(doc.overlays.is_open(custom));
    eval(&rt, "b.hideOverlay(custom); b.showModal(custom);");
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
fn legacy_c_constructor_still_accepts_a_null_environment() {
    unsafe {
        assert!(bake_jsi_runtime_new(null_mut(), null(), 1., 1., 1.).is_null());
        let mut doc = Doc::new(HostCallbacks::default(), ROOT);
        let runtime =
            bake_jsi_runtime_new(std::ptr::from_mut(&mut *doc).cast(), null(), 1., 1., 1.);
        assert!(!runtime.is_null());
        bake_jsi_runtime_free(runtime);
    }
}

#[test]
fn reject_foreign_nodes_including_secondary_arguments() {
    let mut doc = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
    let foreign = Doc::new(HostCallbacks::default(), ROOT);
    let handle = JsiDocHandle::new(&mut *doc);
    unsafe {
        let ops = &*handle.ops;
        let node = (ops.create)(handle.ctx, Tag::View as u8);
        (ops.set_handlers)(handle.ctx, foreign.root, 7);
        (ops.insert)(handle.ctx, doc.root, foreign.root, null_mut());
        (ops.insert)(handle.ctx, doc.root, node, foreign.root);
        (ops.overlay)(handle.ctx, node, 0, 1, foreign.root);
        assert!(!doc.overlays.is_open(node));
        assert!((*doc.root).children.is_empty());
        assert!((*node).parent.is_null());
        assert_eq!((*foreign.root).handlers, 0);
        assert_eq!((ops.try_translate)(handle.ctx, null_mut(), 1., 1.), 0);
        Doc::release_node_async(node);
        assert_eq!(doc.drain_release_queue(), 1);
    }
}
