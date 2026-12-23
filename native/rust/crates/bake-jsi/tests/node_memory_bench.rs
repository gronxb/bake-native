//! Times of a first mount, commits and scrolling on the real Hermes, with the collections of each part (#547).
//! For measuring only: the same file is built at two commits, and their processes run in turn.
//! Every process prints one line per part: `<part> <samples> p50 p95 max total(ms) young full gcTime`.
//!
//! The plan, fixed before the first run (40 pairs, median of the pairs, `main` against the fix):
//! - Time per closed screen: the mean time of `closed-screen`. Limit 3 %. First mount, commit and scroll
//!   keep the same limit. It holds when the upper end of the 95 % interval is at most 3 %.
//! - Longest pause: the slowest step of a part minus its median step. A pause is visible when the fix adds
//!   more than 4 ms to it: a quarter of a frame at 60 Hz, for a phone that is four times slower than this
//!   Mac. The factor is an assumption. On a device the limit is one frame, 16.7 ms.
//! - Over a limit: measure the variant with one number for all removed nodes in the same way.
//!
//! Both builds run without the search of the mock host for an old parent at each insertion. No view
//! changes its parent here, and the search would make a screen slow and so hide the cost of the fix.
//!
//! `count` prints the living nodes after 20, 50 and 100 closed screens.
#![allow(unsafe_op_in_unsafe_fn)]
use bake_core::doc::Doc;
use bake_host::MockHostConfig;
use bake_jsi::{BakeRuntime, JsiEnvC};
use std::ffi::{CStr, c_char, c_int, c_void};
use std::time::Instant;

const APP: &str = "
    var screen = null, rows = [], texts = [], frame = 0;
    // 500 rows, each a View with a Text: 1,000 nodes and the screen itself.
    function open() {
        screen = __bn.create(0);
        rows = [];
        texts = [];
        for (var i = 0; i < 500; i++) {
            var row = __bn.create(0), text = __bn.create(1);
            __bn.attr(row, 'style', 'height: 20px; padding-left: 8px');
            __bn.text(text, 'Row ' + i);
            __bn.insert(row, text, null);
            __bn.insert(screen, row, null);
            // A renderer holds the handles of all mounted nodes.
            rows.push(row);
            texts.push(text);
        }
        __bn.insert(__bn.root(), screen, null);
        __bn.commit();
    }
    function close() {
        __bn.remove(__bn.root(), screen);
        screen = null;
        rows = [];
        texts = [];
        __bn.commit();
    }
    // One state change on the screen.
    function update() {
        frame++;
        __bn.text(texts[frame % 500], 'Count ' + frame);
        __bn.commit();
    }
    // One frame of a list that scrolls: 10 rows get other content. A list creates no nodes for that.
    function scroll() {
        frame++;
        for (var i = 0; i < 10; i++) __bn.text(texts[(frame * 10 + i) % 500], 'Item ' + (frame * 10 + i));
        __bn.commit();
    }
    function stats() {
        var s = HermesInternal.getInstrumentedStats();
        var gc = s.js_gcSpecific;
        console.log(gc.js_numYGCollections + ' ' + gc.js_numOGCollections + ' ' + s.js_gcTime + ' ' + s.js_externalBytes);
    }
    // The screen of the test in removed_node_memory.rs: 1,000 plain nodes.
    function plain() {
        screen = __bn.create(0);
        rows = [];
        for (var i = 1; i < 1000; i++) {
            rows.push(__bn.create(0));
            __bn.insert(screen, rows[i - 1], null);
        }
        __bn.insert(__bn.root(), screen, null);
        __bn.commit();
    }
    // The host calls a step as an event, so no script is parsed for it.
    var steps = { open: open, close: close, update: update, scroll: scroll, plain: plain, cycle: function () { open(); close(); }, stats: stats };
    __bnDispatch = function (key, type) { steps[type](); return 1; };";

unsafe extern "C" fn log(ctx: *mut c_void, _level: c_int, message: *const c_char) {
    (*ctx.cast::<Vec<String>>()).push(CStr::from_ptr(message).to_string_lossy().into_owned());
}

/// Young collections, full collections, seconds in collections, bytes of native memory Hermes knows of.
fn numbers(logs: *const Vec<String>) -> [f64; 4] {
    let line = unsafe { (*logs).last().unwrap().clone() };
    let n: Vec<f64> = line.split(' ').map(|v| v.parse().unwrap()).collect();
    n.try_into().unwrap()
}

fn main_part(
    rt: &BakeRuntime,
    doc: *mut Doc<MockHostConfig>,
    logs: *const Vec<String>,
    name: &str,
    count: usize,
    before: &str,
    step: &str,
) {
    let run = |step: &str| assert!(rt.dispatch_event(std::ptr::null_mut(), step, 0., None));
    let stats = || {
        run("stats");
        numbers(logs)
    };
    let [young, full, time, _] = stats();
    let mut samples: Vec<f64> = (0..count)
        .map(|_| {
            if !before.is_empty() {
                run(before);
            }
            // The recorded calls of the mock host are no part of the work.
            unsafe { (*doc).host.calls.clear() };
            unsafe { (*doc).host.views.retain(|_, view| !view.released) };
            let start = Instant::now();
            run(step);
            start.elapsed().as_secs_f64() * 1000.
        })
        .collect();
    let [young_after, full_after, time_after, _] = stats();
    let total: f64 = samples.iter().sum();
    samples.sort_by(f64::total_cmp);
    let at = |q: f64| samples[((samples.len() - 1) as f64 * q).round() as usize];
    println!(
        "BENCH {name} {count} {:.5} {:.5} {:.5} {total:.4} {} {} {:.6}",
        at(0.5),
        at(0.95),
        at(1.),
        young_after - young,
        full_after - full,
        time_after - time
    );
}

#[test]
#[ignore = "a measurement"]
fn bench() {
    let mut logs: Box<Vec<String>> = Box::default();
    let env = JsiEnvC {
        ctx: std::ptr::from_mut(&mut *logs).cast(),
        console_log: Some(log),
        ..Default::default()
    };
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let rt = unsafe { BakeRuntime::new(&mut *doc, &env, 390., 844., 1.) };
    rt.eval_bundle(APP.as_bytes(), "app.js").unwrap();
    let logs = std::ptr::from_ref(&*logs);
    let doc = std::ptr::from_mut(&mut *doc);
    main_part(&rt, doc, logs, "first-mount", 1, "", "open");
    main_part(&rt, doc, logs, "commit", 3000, "", "update");
    main_part(&rt, doc, logs, "scroll", 3000, "", "scroll");
    // The cost of the fix, if there is one: another screen in the same root, and closing it.
    main_part(&rt, doc, logs, "next-screen", 40, "close", "open");
    assert!(rt.dispatch_event(std::ptr::null_mut(), "close", 0., None));
    main_part(&rt, doc, logs, "close", 40, "open", "close");
    // One closed screen from its first node to its removal, with every collection in between.
    main_part(&rt, doc, logs, "closed-screen", 100, "", "cycle");
    println!("BENCH live-nodes {}", unsafe { (*doc).live_nodes });
}

#[test]
#[ignore = "a measurement"]
fn count() {
    let mut logs: Box<Vec<String>> = Box::default();
    let env = JsiEnvC {
        ctx: std::ptr::from_mut(&mut *logs).cast(),
        console_log: Some(log),
        ..Default::default()
    };
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let rt = unsafe { BakeRuntime::new(&mut *doc, &env, 390., 844., 1.) };
    rt.eval_bundle(APP.as_bytes(), "app.js").unwrap();
    let logs = std::ptr::from_ref(&*logs);
    let doc = std::ptr::from_mut(&mut *doc);
    let run = |step: &str| assert!(rt.dispatch_event(std::ptr::null_mut(), step, 0., None));
    let mut after_round = Vec::new();
    for round in 1..=100 {
        run("plain");
        run("close");
        after_round.push(unsafe { (*doc).live_nodes });
        // The mock host keeps released views and looks at all of them in every insertion.
        unsafe { (*doc).host.calls.clear() };
        unsafe { (*doc).host.views.retain(|_, view| !view.released) };
        if [20, 50, 100].contains(&round) {
            run("stats");
            let [young, full, seconds, external] = numbers(logs);
            println!(
                "COUNT screens={round} nodes={} most={} young={young} full={full} gc_ms={:.2} external={external}",
                after_round.last().unwrap(),
                after_round.iter().max().unwrap(),
                seconds * 1000.
            );
        }
    }
    println!("COUNT each round: {after_round:?}");
}
