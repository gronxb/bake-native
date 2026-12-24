//! One frame of a running height transition on the real Hermes (#579), with and without an `onLayout` handler on its
//! box. Not in the PR.
//! run.sh removes `//AFTER ` where the change exists: there the host then sends one `layout` event per frame if the box has a handler.
#![allow(unsafe_op_in_unsafe_fn)]
use bake_core::doc::Doc;
use bake_host::MockHostConfig;
use bake_jsi::{BakeRuntime, JsiEnvC};
use std::time::Instant;

const APP: &str = "
    var root = __bn.root(), box = __bn.create(0), last = 0, told = 0;
    if (globalThis.observed) __bn.handlers(box, 512);
    __bn.insert(root, box, null);
    for (var i = 0; i < 100; i++) {
        var row = __bn.create(0);
        __bn.attr(row, 'style', 'flex-direction: row; height: 20px');
        for (var j = 0; j < 9; j++) {
            var cell = __bn.create(0);
            __bn.attr(cell, 'style', 'flex: 1');
            __bn.insert(row, cell, null);
        }
        __bn.insert(root, row, null);
    }
    function grow(height) {
        __bn.attr(box, 'style', 'height: ' + height + 'px; transition: height 16000ms linear');
        __bn.commit();
    }
    __bnDispatch = function (key, type) {
        if (type !== 'layout') return 0;
        var height = __bn.localRect(box).height;
        if (height !== last) { last = height; told++; }
        return 1;
    };
    grow(10);";

#[test]
#[ignore = "a measurement"]
fn bench() {
    measure("transition-observed", "globalThis.observed = true;");
    measure("transition-not-observed", "globalThis.observed = false;");
}

fn measure(row: &str, setup: &str) {
    const FRAMES: usize = 800;
    let env = JsiEnvC::default();
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let rt = unsafe { BakeRuntime::new(&mut *doc, &env, 390., 2000., 1.) };
    let doc: *mut Doc<MockHostConfig> = &mut *doc;
    rt.eval_bundle(setup.as_bytes(), "setup.js").unwrap();
    rt.eval_bundle(APP.as_bytes(), "app.js").unwrap();
    unsafe { (*doc).tick_motion(0.) };
    rt.eval_bundle(b"grow(1610);", "grow.js").unwrap();
    let mut times = Vec::with_capacity(FRAMES);
    for i in 0..FRAMES + 40 {
        unsafe { (*doc).host.calls.clear() };
        let from = Instant::now();
        unsafe {
            (*doc).tick_motion((i + 1) as f64 * 16.);
            (*doc).commit(390., 2000.);
        }
        //AFTER if unsafe { (*doc).take_layout_report() } { rt.dispatch_layout(); }
        if i >= 40 {
            times.push(from.elapsed().as_nanos());
        }
    }
    assert!(unsafe { !(*doc).motion.is_empty() }, "the transition still runs");
    //AFTER assert!(rt.eval_bundle(b"if (observed ? told < 800 : told) throw new Error('told ' + told);", "check.js").is_ok());
    times.sort_unstable();
    println!("BENCH {row} {}", times[FRAMES / 2]);
}
