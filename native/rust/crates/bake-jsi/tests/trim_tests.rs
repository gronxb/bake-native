//! Memory is short: a removed page goes back to the document without another commit (#547). The nodes are counted, not
//! the megabytes: Hermes knows nothing of their size.

use std::ffi::{c_char, c_int, c_void};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{Duration, Instant};

use bake_core::doc::{Doc, TrimScreen};
use bake_core::tags::Tag;
use bake_host::MockHostConfig;
use bake_jsi::{
    BakeJsiRuntimeRaw, BakeJsiValueRaw, BakeRuntime, JsiDocHandle, JsiEnvC, JsiValue, bake_jsi_dispatch_event,
    bake_jsi_eval_bundle, bake_jsi_runtime_close, bake_jsi_runtime_free_then, bake_jsi_runtime_new_with_ops,
    bake_jsi_trim_memory,
};

type Document = Doc<MockHostConfig>;

/// Read from memory each time. JavaScript writes to the document through a pointer of its own, so the tests hold no
/// reference to it: beside one, the compiler can take an old count for the current one, and does so when it optimizes.
fn live(doc: *const Document) -> u32 {
    unsafe { (&*doc).live_nodes }
}

fn drain(doc: *mut Document) -> u32 {
    unsafe { (&mut *doc).drain_release_queue() }
}

unsafe extern "C" fn wake(ctx: *mut c_void) {
    unsafe { &*ctx.cast::<AtomicU32>() }.fetch_add(1, Ordering::SeqCst);
}

fn eval(rt: &BakeRuntime, source: &str) {
    rt.eval_bundle(source.as_bytes(), "page.js").unwrap();
}

/// One root with a page that stays, as a host has it.
fn with_root(test: impl FnOnce(*mut Document, &BakeRuntime, &AtomicU32)) {
    let wakes = AtomicU32::new(0);
    let env = JsiEnvC {
        wake_main: Some(wake),
        wake_ctx: std::ptr::from_ref(&wakes).cast_mut().cast(),
        ..Default::default()
    };
    let doc = Box::into_raw(Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID));
    let rt = unsafe { BakeRuntime::new(doc, &env, 320., 480., 1.) };
    eval(
        &rt,
        r#"
        var b = __bn, root = b.root(), home = b.create(0), page = [];
        b.insert(root, home, null);
        function open() {
          var top = b.create(0);
          b.insert(root, top, null);
          page = [top];
          for (var i = 1; i < 1000; i++) {
            var row = b.create(0);
            b.insert(top, row, null);
            page.push(row);
          }
          b.commit();
        }
        function close() { b.remove(root, page[0]); page = []; b.commit(); }
        b.commit();
    "#,
    );
    test(doc, &rt, &wakes);
    drop(rt);
    drop(unsafe { Box::from_raw(doc) });
}

/// What both hosts do with a memory warning.
fn trim(doc: *mut Document, rt: &BakeRuntime, screen: TrimScreen) -> bool {
    drain(doc);
    let done = rt.trim_memory(screen);
    drain(doc);
    done
}

/// The main thread of an idle app: it only does what `wake_main` asks for. True when `count` nodes are left in time.
fn idle_until(doc: *mut Document, wakes: &AtomicU32, count: u32) -> bool {
    let deadline = Instant::now() + Duration::from_secs(10);
    while live(doc) != count && Instant::now() < deadline {
        if wakes.swap(0, Ordering::SeqCst) > 0 {
            drain(doc);
        }
        std::thread::sleep(Duration::from_millis(1));
    }
    live(doc) == count
}

#[test]
fn a_warning_gives_back_the_nodes_of_a_removed_page_in_an_idle_app() {
    with_root(|doc, rt, wakes| {
        let before = live(doc);
        for round in 0..3 {
            eval(rt, "open();");
            assert_eq!(live(doc), before + 1000);
            eval(rt, "close();");
            assert!(trim(doc, rt, TrimScreen::Hidden));
            assert!(
                idle_until(doc, wakes, before),
                "round {round}: {} nodes of the removed page are left",
                live(doc) - before,
            );
        }
    });
}

#[test]
fn a_page_on_the_screen_stays_and_a_held_node_too() {
    with_root(|doc, rt, wakes| {
        let before = live(doc);
        eval(rt, "open(); var kept = page[7]; close(); open();");
        assert!(trim(doc, rt, TrimScreen::Visible));
        assert!(idle_until(doc, wakes, before + 1001), "{} nodes", live(doc) - before);
        eval(rt, "b.opacity(page[999], 0.5); if (b.key(kept) === 0) throw Error('kept');");
    });
}

#[test]
fn javascript_reads_zeros_from_a_removed_node_and_its_writes_do_nothing() {
    with_root(|doc, rt, _| {
        eval(
            rt,
            r#"
            function check(ok, what) { if (!ok) throw Error(what); }
            open();
            var kept = page[7], top = page[0];
            b.attr(kept, "style", "width: 40px; height: 20px; flex-shrink: 0;");
            b.commit();
            var key = b.key(kept);
            check(b.rect(kept).width === 40 && b.computedStyle(kept, "width") === "40px", "SETUP");
            close();
            for (var node of [kept, top]) {
              b.attr(node, "style", "width: 50px");
              b.opacity(node, 0.5);
              check(!b.transform(node, 2, 0, 0, 2, 4, 8), "transform");
              b.scrollTo(node, 0, 17, true);
              b.focus(node, true);
              b.insert(root, node, null);
              b.insert(node, home, null);
              b.remove(root, node);
              b.commit();
              var r = b.rect(node), s = b.scrollSize(node);
              check(r.width === 0 && r.height === 0, "rect");
              check(s.width === 0 && s.height === 0, "scroll size");
              check(b.computedStyle(node, "width") === "", "style");
            }
            check(b.key(kept) === key, "late events are still told apart by it");
        "#,
        );
        unsafe { assert_eq!((&(*(&*doc).root).children).len(), 1, "only the page that stays") };
    });
}

/// Hermes' own thread may still give nodes back while the runtime ends. Nobody may be woken for them then.
#[test]
fn the_runtime_can_end_right_after_a_trim() {
    for _ in 0..20 {
        with_root(|doc, rt, _| {
            eval(rt, "open(); close();");
            trim(doc, rt, TrimScreen::Hidden);
        });
    }
}

#[test]
fn a_touch_waits_and_nothing_removed_collects_nothing() {
    with_root(|doc, rt, wakes| {
        let before = live(doc);
        eval(rt, "open(); close();");
        let left = live(doc);
        assert!(!trim(doc, rt, TrimScreen::Touched));
        assert!(trim(doc, rt, TrimScreen::Visible), "the finger is gone, and {left} nodes wait");
        assert!(idle_until(doc, wakes, before));

        // A second warning in a row, from the system and from the app: garbage without a removed node stays.
        let finalized = rt.finalizer_stats().total_finalized;
        eval(rt, "for (var i = 0; i < 100; i++) b.root();");
        assert!(trim(doc, rt, TrimScreen::Visible));
        std::thread::sleep(Duration::from_millis(50));
        assert_eq!(rt.finalizer_stats().total_finalized, finalized);
    });
}

struct Closer {
    rt: *mut BakeJsiRuntimeRaw,
    wakes: AtomicU32,
    freed: u32,
    freed_inside: u32,
}

unsafe extern "C" fn freed(ctx: *mut c_void) {
    unsafe { (*ctx.cast::<Closer>()).freed += 1 };
}

unsafe extern "C" fn wake_closer(ctx: *mut c_void) {
    unsafe { &(*ctx.cast::<Closer>()).wakes }.fetch_add(1, Ordering::SeqCst);
}

unsafe extern "C" fn close_page(
    ctx: *mut c_void,
    _req: u32,
    _module: *const c_char,
    _method: *const c_char,
    _args: *const BakeJsiValueRaw,
    out: *mut *mut BakeJsiValueRaw,
    _err: *mut c_char,
    _cap: usize,
) -> c_int {
    let host = ctx.cast::<Closer>();
    unsafe {
        bake_jsi_runtime_close((*host).rt);
        bake_jsi_runtime_free_then((*host).rt, Some(freed), ctx);
        (*host).freed_inside = (*host).freed;
        *out = JsiValue::Null.to_raw();
    }
    1
}

/// The page closes itself right after a trim, while its collection can still run. The free waits for that call, and the
/// document outlives it, as in every host.
#[test]
fn a_page_can_close_itself_right_after_a_trim() {
    const PAGE: &str = r#"
        var b = __bn, root = b.root(), top = b.create(0);
        b.insert(root, top, null);
        for (var i = 1; i < 1000; i++) b.insert(top, b.create(0), null);
        b.commit();
        b.remove(root, top);
        top = null;
        b.commit();
        globalThis.__bnDispatch = () => { b.invokeModule("Screen", "close", []); return 1; };
    "#;
    for round in 0..20 {
        let doc = Box::into_raw(Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID));
        let mut host = Box::new(Closer {
            rt: std::ptr::null_mut(),
            wakes: AtomicU32::new(0),
            freed: 0,
            freed_inside: 0,
        });
        let ctx = std::ptr::from_mut(&mut *host).cast::<c_void>();
        let env = JsiEnvC {
            ctx,
            wake_main: Some(wake_closer),
            wake_ctx: ctx,
            invoke_module: Some(close_page),
            ..Default::default()
        };
        unsafe {
            let host = ctx.cast::<Closer>();
            let rt = bake_jsi_runtime_new_with_ops(JsiDocHandle::new(doc), &env, 320., 480., 1.);
            (*host).rt = rt;
            let mut err = [0; 256];
            let code =
                bake_jsi_eval_bundle(rt, PAGE.as_ptr(), PAGE.len(), c"page.js".as_ptr(), err.as_mut_ptr(), err.len());
            assert_eq!(code, 0);
            assert_eq!(bake_jsi_trim_memory(rt, TrimScreen::Hidden as u8), 1);
            bake_jsi_dispatch_event(rt, std::ptr::null_mut(), c"press".as_ptr(), 0., std::ptr::null());
            assert_eq!(((*host).freed_inside, (*host).freed), (0, 1), "round {round}");

            drain(doc);
            assert_eq!(live(doc), 1, "round {round}: the runtime gave everything back");
            // The document can get another runtime. The wake of the old one is gone.
            let wakes = (*host).wakes.load(Ordering::SeqCst);
            let node = (&mut *doc).create_node(Tag::View);
            Doc::release_node_async(node);
            assert_eq!((*host).wakes.load(Ordering::SeqCst), wakes);
            assert_eq!(drain(doc), 1);
            drop(Box::from_raw(doc));
        }
    }
}
