//! One frame of a running transition with layout listeners, with each side's own Rust and its own layout-events.js on
//! the real Hermes (#901). The handlers commit nothing. Not for main. run.sh writes `shared.js` and `side.rs`.
//! Old side `main` (e69e9eae9), new side the head of #901. 40 pairs, the order changes in every pair. Rows are named by the
//! registered type and the number of observed boxes, and the limits were set before the run:
//!   call-<type>-<n>        n boxes move in every frame, and both sides call JavaScript once per frame. Limit: at most
//!                          0.1 ms more per frame at the upper end of the 95 % range. 100 boxes decide.
//!   host-<type>-<n>        the same page, but each side does what its host does: `main` makes no call, so it tells nobody;
//!                          the new side calls when the core reports. Shown, no limit.
//!   host-fixed-layout-100  a running height moves the parent of 100 `position: fixed` boxes, the boxes stay. `main` makes no
//!                          call, the new side one call that tells nobody. Limit 0.1 ms, as above.
#![allow(unsafe_op_in_unsafe_fn)]
use bake_core::doc::Doc;
use bake_host::MockHostConfig;
use bake_jsi::{BakeRuntime, JsiEnvC};
use std::time::Instant;

include!("side.rs"); // NEW, take_layout_report
const SHARED: &str = include_str!("shared.js");
const APP: &str = "
    var root = __bn.root(), told = 0, calls = 0, listeners = new Set(), top = { parent: null }, up = { parent: top };
    var grower = __bn.create(0), parent = __bn.create(0);
    __bn.insert(root, grower, null);
    __bn.insert(root, parent, null);
    for (var i = 0; i < 100; i++) {
        var row = __bn.create(0);
        __bn.attr(row, 'style', FIXED ? 'position: fixed; top: ' + i * 20 + 'px; left: 0; width: 50px; height: 20px' : 'height: 20px');
        __bn.insert(FIXED ? parent : root, row, null);
        if (i >= COUNT) continue;
        __bn.handlers(row, 512); // HANDLER_LAYOUT
        listeners.add({ id: i, handle: row, parent: FIXED ? up : top, listeners: new Map([[TYPE, new Set([i])]]) });
    }
    function grow(height) {
        __bn.attr(grower, 'style', 'height: ' + height + 'px; transition: height 16000ms linear');
        __bn.commit();
    }
    var page = { dispatchEvent: function () { told++; } }, no = function () { return false; };
    var element = function (id) { return { id: id }; };
    var tell = typeof createLayoutRounds === 'function'
        ? createLayoutRounds({ bn: __bn, layoutListeners: listeners, elementFn: function () { return element; }, isDisposed: no }).tell
        : function (r) { flushNodeLayoutListeners({ bn: __bn, layoutListeners: listeners, root: r, boundElementFn: element, isDisposed: no }); };
    __bnDispatch = function (key, type) { if (type !== 'layout') return 0; calls++; tell(page); return 1; };
    grow(10);";

#[test]
#[ignore = "a measurement"]
fn bench() {
    for ty in ["parentlayout", "layout"] {
        for count in [1, 10, 100] {
            measure(&format!("call-{ty}-{count}"), ty, count, false, false);
            measure(&format!("host-{ty}-{count}"), ty, count, false, true);
        }
    }
    measure("host-fixed-layout-100", "layout", 100, true, true);
}

/// `as_host`: JavaScript is called only if this side's host would do it.
fn measure(row: &str, ty: &str, count: usize, fixed: bool, as_host: bool) {
    const FRAMES: usize = 800;
    const WARM: usize = 40;
    let env = JsiEnvC::default();
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let rt = unsafe { BakeRuntime::new(&mut *doc, &env, 390., 4000., 1.) };
    let doc: *mut Doc<MockHostConfig> = &mut *doc;
    let app = format!("{SHARED}\nvar COUNT = {count}, FIXED = {fixed}, TYPE = '{ty}';\n{APP}");
    rt.eval_bundle(app.as_bytes(), "app.js").unwrap();
    unsafe { (*doc).tick_motion(0.) };
    rt.eval_bundle(b"grow(1610);", "grow.js").unwrap();
    // The listeners learn the first boxes on both sides, and nothing is left to report.
    let layout = || rt.dispatch_event(std::ptr::null_mut(), "layout", 0., None);
    layout();
    unsafe { take_layout_report(doc) };
    let mut times = Vec::with_capacity(FRAMES);
    for i in 0..FRAMES + WARM {
        if i == WARM {
            // The first frame only starts the transition, so the counters begin after the warm-up.
            rt.eval_bundle(b"told = calls = 0;", "reset.js").unwrap();
        }
        unsafe { (*doc).host.calls.clear() };
        let from = Instant::now();
        let report = unsafe {
            (*doc).tick_motion((i + 1) as f64 * 16.);
            (*doc).commit(390., 4000.);
            take_layout_report(doc)
        };
        if report || !as_host {
            layout();
        }
        if i >= WARM {
            times.push(from.elapsed().as_nanos());
        }
    }
    // What each side must have done, else the row says nothing.
    let calls = if as_host && !NEW { 0 } else { FRAMES };
    let told = if fixed || calls == 0 { 0 } else { FRAMES * count };
    let check = format!(
        "if (calls !== {calls} || told !== {told}) throw new Error('{row}: calls ' + calls + ' of {calls}, told ' + told + ' of {told}');"
    );
    rt.eval_bundle(check.as_bytes(), "check.js").unwrap();
    times.sort_unstable();
    println!("CALLS {row} {} per frame, {} told per frame", calls / FRAMES, told / FRAMES);
    println!("BENCH {row} {}", times[FRAMES / 2]);
}
