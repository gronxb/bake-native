//! One frame of a running transition that moves 1, 10 or 100 observed boxes, with the shared layout-events.js on the
//! real Hermes (#924). The handlers commit nothing. Not for main. run.sh writes `shared.js` from the side's own file.
#![allow(unsafe_op_in_unsafe_fn)]
use bake_core::doc::Doc;
use bake_host::MockHostConfig;
use bake_jsi::{BakeRuntime, JsiEnvC};
use std::time::Instant;

const SHARED: &str = include_str!("shared.js");
const APP: &str = "
    var root = __bn.root(), told = 0, listeners = new Set(), top = { parent: null };
    var grower = __bn.create(0);
    __bn.insert(root, grower, null);
    for (var i = 0; i < 100; i++) {
        var row = __bn.create(0);
        __bn.attr(row, 'style', 'height: 20px');
        __bn.insert(root, row, null);
        // React and Octane listen for `parentlayout`.
        if (i < COUNT) listeners.add({ id: i, handle: row, parent: top, listeners: new Map([['parentlayout', new Set([i])]]) });
    }
    function grow(height) {
        __bn.attr(grower, 'style', 'height: ' + height + 'px; transition: height 16000ms linear');
        __bn.commit();
    }
    var page = { dispatchEvent: function () { told++; } }, no = function () { return false; };
    var element = function (id) { return { id: id }; };
    var tell = typeof createLayoutRounds === 'function'
        ? createLayoutRounds({ bn: __bn, layoutListeners: listeners, elementFn: function () { return element; }, isDisposed: no })
        : function (r) { flushNodeLayoutListeners({ bn: __bn, layoutListeners: listeners, root: r, boundElementFn: element, isDisposed: no }); };
    __bnDispatch = function (key, type) { if (type !== 'layout') return 0; tell(page); return 1; };
    grow(10);";

#[test]
#[ignore = "a measurement"]
fn bench() {
    for count in [1, 10, 100] {
        measure(count);
    }
}

fn measure(count: usize) {
    const FRAMES: usize = 800;
    let env = JsiEnvC::default();
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let rt = unsafe { BakeRuntime::new(&mut *doc, &env, 390., 4000., 1.) };
    let doc: *mut Doc<MockHostConfig> = &mut *doc;
    let app = format!("{SHARED}\nvar COUNT = {count};\n{APP}");
    rt.eval_bundle(app.as_bytes(), "app.js").unwrap();
    unsafe { (*doc).tick_motion(0.) };
    rt.eval_bundle(b"grow(1610);", "grow.js").unwrap();
    let mut times = Vec::with_capacity(FRAMES);
    for i in 0..FRAMES + 40 {
        unsafe { (*doc).host.calls.clear() };
        let from = Instant::now();
        unsafe {
            (*doc).tick_motion((i + 1) as f64 * 16.);
            (*doc).commit(390., 4000.);
        }
        rt.dispatch_event(std::ptr::null_mut(), "layout", 0., None);
        if i >= 40 {
            times.push(from.elapsed().as_nanos());
        }
    }
    let check = format!("if (told < {}) throw new Error('told ' + told);", FRAMES * count);
    rt.eval_bundle(check.as_bytes(), "check.js").unwrap();
    times.sort_unstable();
    println!("BENCH observed-{count} {}", times[FRAMES / 2]);
}
