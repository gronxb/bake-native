#![allow(unsafe_op_in_unsafe_fn)]

use std::collections::HashMap;
use std::ffi::{c_char, c_int, c_void, CStr};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use bake_core::doc::{Doc, HostCallbacks};
use bake_jsi::{BakeRuntime, JsiEnvC};

struct WakeBox {
    mu: Mutex<u64>,
    cv: Condvar,
}

impl WakeBox {
    fn new() -> Arc<Self> {
        Arc::new(Self {
            mu: Mutex::new(0),
            cv: Condvar::new(),
        })
    }

    fn notify(&self) {
        let mut count = self.mu.lock().unwrap();
        *count += 1;
        self.cv.notify_all();
    }

    fn wait_bump(&self, prev: u64, timeout: Duration) -> u64 {
        let guard = self.mu.lock().unwrap();
        let (guard, _) = self
            .cv
            .wait_timeout_while(guard, timeout, |c| *c == prev)
            .unwrap();
        *guard
    }
}

struct WorkerTestEnv {
    chunks: HashMap<String, Vec<u8>>,
    logs: Vec<(i32, String)>,
    wake: Arc<WakeBox>,
}

impl WorkerTestEnv {
    fn new() -> Self {
        Self {
            chunks: HashMap::new(),
            logs: Vec::new(),
            wake: WakeBox::new(),
        }
    }
}

unsafe extern "C" fn h_create_view(_ctx: *mut c_void, _vk: u32) -> *mut c_void {
    1 as *mut c_void
}

unsafe extern "C" fn j_console_log(ctx: *mut c_void, lvl: c_int, msg: *const c_char) {
    let e = &mut *(ctx as *mut WorkerTestEnv);
    e.logs
        .push((lvl, CStr::from_ptr(msg).to_string_lossy().into_owned()));
}

unsafe extern "C" fn j_wake_main(ctx: *mut c_void) {
    let e = &*(ctx as *const WorkerTestEnv);
    e.wake.notify();
}

unsafe extern "C" fn j_release_chunk(_release_ctx: *mut c_void, ptr: *const u8, len: usize) {
    if !ptr.is_null() && len > 0 {
        let _ = Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr as *mut u8, len));
    }
}

unsafe extern "C" fn j_load_chunk(
    ctx: *mut c_void,
    chunk_id: *const c_char,
    out_ptr: *mut *const u8,
    out_len: *mut usize,
    out_release: *mut Option<unsafe extern "C" fn(release_ctx: *mut c_void, ptr: *const u8, len: usize)>,
    out_release_ctx: *mut *mut c_void,
    err_buf: *mut c_char,
    err_cap: usize,
) -> c_int {
    let e = &*(ctx as *const WorkerTestEnv);
    let id = CStr::from_ptr(chunk_id).to_string_lossy();
    let Some(bytes) = e.chunks.get(id.as_ref()) else {
        let msg = format!("chunk not found: {id}");
        if !err_buf.is_null() && err_cap > 1 {
            let n = msg.len().min(err_cap - 1);
            std::ptr::copy_nonoverlapping(msg.as_ptr(), err_buf as *mut u8, n);
            *err_buf.add(n) = 0;
        }
        return -1;
    };
    let boxed = bytes.clone().into_boxed_slice();
    let len = boxed.len();
    let raw = Box::into_raw(boxed) as *mut u8;
    *out_ptr = raw as *const u8;
    *out_len = len;
    *out_release = Some(j_release_chunk);
    *out_release_ctx = std::ptr::null_mut();
    1
}

fn drain_until<F>(rt: &BakeRuntime, env: &WorkerTestEnv, timeout: Duration, mut pred: F)
where
    F: FnMut(&WorkerTestEnv) -> bool,
{
    let deadline = Instant::now() + timeout;
    let mut seen = *env.wake.mu.lock().unwrap();
    loop {
        rt.drain_worker_events();
        if pred(env) {
            return;
        }
        let now = Instant::now();
        if now >= deadline {
            return;
        }
        seen = env.wake.wait_bump(seen, (deadline - now).min(Duration::from_millis(50)));
    }
}

fn setup(chunks: &[(&str, &str)]) -> (Box<WorkerTestEnv>, Box<Doc>, BakeRuntime) {
    let mut env = Box::new(WorkerTestEnv::new());
    for (id, src) in chunks {
        env.chunks.insert((*id).to_owned(), src.as_bytes().to_vec());
    }
    let env_ptr = &mut *env as *mut WorkerTestEnv as *mut c_void;
    let host = HostCallbacks {
        ctx: env_ptr,
        create_view: Some(h_create_view),
        ..Default::default()
    };
    let mut doc = Doc::new(host, 1 as *mut c_void);
    let jsi_env = JsiEnvC {
        ctx: env_ptr,
        console_log: Some(j_console_log),
        load_chunk: Some(j_load_chunk),
        wake_main: Some(j_wake_main),
        ..Default::default()
    };
    let rt = unsafe { BakeRuntime::new(&mut *doc as *mut Doc, &jsi_env, 390.0, 844.0, 2.0) };
    (env, doc, rt)
}

#[test]
fn worker_structured_clone_round_trip_and_cycles() {
    let worker_src = r#"
        self.onmessage = function(e) {
            const d = e.data;
            // Verify cycle, shared ArrayBuffer, TypedArray, Map, Set, Date, RegExp, BigInt, special numbers
            const ok =
                d.selfRef === d &&
                d.u8 instanceof Uint8Array &&
                d.u8.length === 4 &&
                d.u8[0] === 10 && d.u8[3] === 40 &&
                d.f32 instanceof Float32Array &&
                Math.abs(d.f32[0] - 1.5) < 1e-6 &&
                d.viewA.buffer === d.viewB.buffer &&
                d.map instanceof Map && d.map.get('k') === 42 &&
                d.set instanceof Set && d.set.has('alpha') &&
                d.date instanceof Date && d.date.getTime() === 1700000000000 &&
                d.re instanceof RegExp && d.re.source === 'abc' && d.re.flags === 'gi' &&
                d.big === 9007199254740993n &&
                Number.isNaN(d.nan) &&
                d.inf === Infinity &&
                Object.is(d.negZero, -0);
            self.postMessage({ ok, echoedBytes: new Uint8Array([d.u8[3], d.u8[0]]), cycle: d });
        };
    "#;

    let (env, _doc, rt) = setup(&[("chunks/worker-clone.hbc", worker_src)]);
    let main_js = r#"
        const w = new Worker("chunks/worker-clone.hbc", { type: "module", name: "clone-test" });
        const shared = new ArrayBuffer(8);
        const viewA = new Uint8Array(shared, 0, 4);
        const viewB = new Uint8Array(shared, 4, 4);
        viewA.set([1, 2, 3, 4]);
        viewB.set([5, 6, 7, 8]);
        const payload = {
            u8: new Uint8Array([10, 20, 30, 40]),
            f32: new Float32Array([1.5, -2.25]),
            viewA,
            viewB,
            map: new Map([['k', 42]]),
            set: new Set(['alpha', 'beta']),
            date: new Date(1700000000000),
            re: /abc/gi,
            big: 9007199254740993n,
            nan: NaN,
            inf: Infinity,
            negZero: -0,
        };
        payload.selfRef = payload;
        w.onmessage = function(ev) {
            const r = ev.data;
            const pass = r.ok && r.echoedBytes[0] === 40 && r.echoedBytes[1] === 10 && r.cycle.selfRef === r.cycle;
            console.log(pass ? "CLONE_OK" : "CLONE_FAIL");
            w.terminate();
        };
        w.onerror = function(err) {
            console.error("WORKER_ERR:" + err.message);
        };
        w.postMessage(payload);
    "#;
    rt.eval_bundle(main_js.as_bytes(), "main.js").unwrap();
    drain_until(&rt, &env, Duration::from_secs(5), |e| {
        e.logs.iter().any(|(_, m)| m == "CLONE_OK" || m.starts_with("CLONE_FAIL") || m.starts_with("WORKER_ERR:"))
    });
    assert!(
        env.logs.iter().any(|(_, m)| m == "CLONE_OK"),
        "expected CLONE_OK, got logs: {:?}",
        env.logs
    );
}

#[test]
fn worker_data_clone_error_and_transfer_list() {
    let worker_src = r#"
        self.onmessage = function(e) {
            const view = new Uint8Array(e.data);
            self.postMessage(view[0] + view[1] + view[2]);
        };
    "#;
    let (env, _doc, rt) = setup(&[("chunks/worker-transfer.hbc", worker_src)]);
    let main_js = r#"
        const w = new Worker("chunks/worker-transfer.hbc");
        let fnErr = "";
        try { w.postMessage(() => {}); } catch (e) { fnErr = e.name; }
        let symErr = "";
        try { w.postMessage(Symbol("x")); } catch (e) { symErr = e.name; }
        let dupErr = "";
        const dupBuf = new ArrayBuffer(4);
        try { w.postMessage(dupBuf, [dupBuf, dupBuf]); } catch (e) { dupErr = e.name; }

        const ab = new ArrayBuffer(3);
        new Uint8Array(ab).set([7, 8, 9]);
        w.onmessage = function(ev) {
            console.log(`RES:${fnErr}|${symErr}|${dupErr}|${ev.data}`);
            w.terminate();
        };
        w.postMessage(ab, [ab]);
    "#;
    rt.eval_bundle(main_js.as_bytes(), "main.js").unwrap();
    drain_until(&rt, &env, Duration::from_secs(5), |e| {
        e.logs.iter().any(|(_, m)| m.starts_with("RES:"))
    });
    assert!(
        env.logs
            .iter()
            .any(|(_, m)| m == "RES:DataCloneError|DataCloneError|DataCloneError|24"),
        "unexpected logs: {:?}",
        env.logs
    );
}

#[test]
fn worker_timers_crypto_url_console_events_and_self_close() {
    let worker_src = r#"
        console.log("FROM_WORKER:" + self.name);
        const u = new URL("https://bake.dev/items?sort=asc");
        const id = crypto.randomUUID();
        setTimeout(() => {
            self.postMessage({ host: u.hostname, sort: u.searchParams.get("sort"), uuidLen: id.length });
            self.close();
        }, 15);
    "#;
    let (env, _doc, rt) = setup(&[("chunks/worker-web.hbc", worker_src)]);
    let main_js = r#"
        const w = new Worker("chunks/worker-web.hbc", { name: "web-apis" });
        let onceCount = 0;
        w.addEventListener("message", (ev) => {
            onceCount++;
            const d = ev.data;
            console.log(`WEB_OK:${d.host}|${d.sort}|${d.uuidLen}|${onceCount}`);
        }, { once: true });
    "#;
    rt.eval_bundle(main_js.as_bytes(), "main.js").unwrap();
    drain_until(&rt, &env, Duration::from_secs(5), |e| {
        e.logs.iter().any(|(_, m)| m.starts_with("WEB_OK:"))
    });
    assert!(
        env.logs.iter().any(|(_, m)| m == "FROM_WORKER:web-apis"),
        "expected worker console forwarding, got: {:?}",
        env.logs
    );
    assert!(
        env.logs.iter().any(|(_, m)| m == "WEB_OK:bake.dev|asc|36|1"),
        "unexpected logs: {:?}",
        env.logs
    );
}

#[test]
fn worker_console_formats_objects_for_the_terminal() {
    let worker_src = r#"
        console.log("IN_WORKER", { digest: "ab12", rounds: [1, 2] });
        console.log("W_URL", new URL("https://bake.dev/a?b=1"), new URLSearchParams("a=1&a=2"));
        self.postMessage({ digest: "ab12", rounds: 3 });
    "#;
    let (env, _doc, rt) = setup(&[("chunks/worker-fmt.hbc", worker_src)]);
    let main_js = r#"
        const w = new Worker("chunks/worker-fmt.hbc");
        w.onmessage = (e) => console.log("worker reply", e.data);
    "#;
    rt.eval_bundle(main_js.as_bytes(), "main.js").unwrap();
    drain_until(&rt, &env, Duration::from_secs(5), |e| {
        e.logs.iter().any(|(_, m)| m.starts_with("worker reply"))
    });
    for line in [
        "IN_WORKER { digest: 'ab12', rounds: [ 1, 2 ] }",
        "worker reply { digest: 'ab12', rounds: 3 }",
        "W_URL URL { href: 'https://bake.dev/a?b=1' } URLSearchParams { 'a' => '1', 'a' => '2' }",
    ] {
        assert!(
            env.logs.iter().any(|(_, m)| m == line),
            "missing {line:?} in {:?}",
            env.logs
        );
    }
}

#[test]
fn worker_terminate_interrupts_a_loop_that_logs_objects() {
    let worker_src = r#"
        self.postMessage("RUNNING");
        for (;;) console.log({ a: [1, 2, 3], m: new Map([["k", { deep: { er: 1 } }]]) });
    "#;
    let (env, _doc, rt) = setup(&[("chunks/worker-log-loop.hbc", worker_src)]);
    let main_js = r#"
        globalThis.__w = new Worker("chunks/worker-log-loop.hbc");
        globalThis.__w.onmessage = function(ev) { console.log("STATE:" + ev.data); };
    "#;
    rt.eval_bundle(main_js.as_bytes(), "main.js").unwrap();
    drain_until(&rt, &env, Duration::from_secs(5), |e| {
        e.logs.iter().any(|(_, m)| m == "STATE:RUNNING")
    });
    std::thread::sleep(Duration::from_millis(50));
    let t0 = Instant::now();
    rt.eval_bundle(b"globalThis.__w.terminate();", "terminate.js").unwrap();
    let elapsed = t0.elapsed();
    assert!(elapsed < Duration::from_secs(2), "terminate() took {elapsed:?} while the worker logged objects");
}

#[test]
fn worker_terminate_interrupts_infinite_loop_fast() {
    let worker_src = r#"
        self.postMessage("RUNNING");
        while (true) {}
    "#;
    let (env, _doc, rt) = setup(&[("chunks/worker-loop.hbc", worker_src)]);
    let main_js = r#"
        globalThis.__w = new Worker("chunks/worker-loop.hbc");
        globalThis.__w.onmessage = function(ev) {
            console.log("STATE:" + ev.data);
        };
    "#;
    rt.eval_bundle(main_js.as_bytes(), "main.js").unwrap();
    drain_until(&rt, &env, Duration::from_secs(5), |e| {
        e.logs.iter().any(|(_, m)| m == "STATE:RUNNING")
    });

    let t0 = Instant::now();
    rt.eval_bundle(b"globalThis.__w.terminate();", "terminate.js")
        .unwrap();
    let elapsed = t0.elapsed();
    assert!(
        elapsed < Duration::from_secs(2),
        "terminate() took too long to interrupt infinite loop: {:?}",
        elapsed
    );
}

#[test]
fn worker_onerror_reports_uncaught_exceptions_and_missing_scripts() {
    let worker_src = r#"
        throw new Error("boom-from-worker");
    "#;
    let (env, _doc, rt) = setup(&[("chunks/worker-boom.hbc", worker_src)]);
    let main_js = r#"
        const w1 = new Worker("chunks/worker-boom.hbc");
        w1.onerror = (e) => console.log("ERR1:" + e.message);
        const w2 = new Worker("chunks/worker-does-not-exist.hbc");
        w2.onerror = (e) => console.log("ERR2:" + e.message);
    "#;
    rt.eval_bundle(main_js.as_bytes(), "main.js").unwrap();
    drain_until(&rt, &env, Duration::from_secs(5), |e| {
        e.logs.iter().any(|(_, m)| m.starts_with("ERR1:"))
            && e.logs.iter().any(|(_, m)| m.starts_with("ERR2:"))
    });
    assert!(
        env.logs.iter().any(|(_, m)| m.contains("boom-from-worker")),
        "expected uncaught error in worker.onerror, got: {:?}",
        env.logs
    );
    assert!(
        env.logs.iter().any(|(_, m)| m.starts_with("ERR2:") && m.contains("chunk not found")),
        "expected missing script error in worker.onerror, got: {:?}",
        env.logs
    );
}

#[test]
fn worker_parallel_cpu_work_does_not_block_main_thread_and_drops_cleanly() {
    let worker_src = r#"
        self.onmessage = function(e) {
            let sum = 0;
            for (let i = 0; i < e.data.n; i++) sum += (i * 31) % 97;
            self.postMessage({ id: e.data.id, sum });
        };
    "#;
    let (env, _doc, rt) = setup(&[("chunks/worker-cpu.hbc", worker_src)]);
    let t_boot = Instant::now();
    let main_js = r#"
        const w1 = new Worker("chunks/worker-cpu.hbc");
        const w2 = new Worker("chunks/worker-cpu.hbc");
        let done = 0;
        const onMsg = (ev) => {
            done++;
            console.log(`DONE:${ev.data.id}:${ev.data.sum}`);
            if (done === 2) console.log("ALL_DONE");
        };
        w1.onmessage = onMsg;
        w2.onmessage = onMsg;
        w1.postMessage({ id: 1, n: 200000 });
        w2.postMessage({ id: 2, n: 200000 });
        // Main thread immediately finishes evaluation without waiting for workers.
        console.log("MAIN_UNBLOCKED");
    "#;
    rt.eval_bundle(main_js.as_bytes(), "main.js").unwrap();
    // Main thread must complete before workers finish.
    assert!(
        env.logs.iter().any(|(_, m)| m == "MAIN_UNBLOCKED"),
        "main thread should finish immediately"
    );

    drain_until(&rt, &env, Duration::from_secs(5), |e| {
        e.logs.iter().any(|(_, m)| m == "ALL_DONE")
    });
    let round_trip_ms = t_boot.elapsed().as_secs_f64() * 1000.0;
    eprintln!("2 concurrent slim Hermes workers boot + 200k loop round-trip: {round_trip_ms:.2} ms");
    assert!(
        env.logs.iter().any(|(_, m)| m == "ALL_DONE"),
        "expected ALL_DONE, got: {:?}",
        env.logs
    );
    // Dropping `rt` while w1 & w2 are still alive must cleanly terminate & join both threads.
    drop(rt);
}

#[test]
fn worker_clone_security_error_allowlist_dom_exception_proto_and_own_keys() {
    let worker_src = r#"
        self.onmessage = function(e) {
            const d = e.data;
            const errOk = d.maliciousErr instanceof Error && d.maliciousErr.name === "Error" && !Object.prototype.hasOwnProperty.call(d.maliciousErr, "name") && d.maliciousErr.message === "globalThis.__pwned = true";
            const domOk = d.domEx instanceof DOMException && d.domEx.name === "DataCloneError" && d.domEx.code === 25;
            const protoOk = Object.getPrototypeOf(d.protoObj) === Object.prototype && d.protoObj.polluted === undefined && Object.prototype.hasOwnProperty.call(d.protoObj, "__proto__") && d.protoObj.ok === 2;
            const ownOk = d.ownObj.own === 7 && d.ownObj.inherited === undefined && d.ownObj.protoMethod === undefined;
            self.postMessage({ ok: errOk && domOk && protoOk && ownOk && !globalThis.__pwned });
        };
    "#;
    let (env, _doc, rt) = setup(&[("chunks/worker-sec.hbc", worker_src)]);
    let main_js = r#"
        const w = new Worker("chunks/worker-sec.hbc");
        const maliciousErr = new Error("globalThis.__pwned = true");
        maliciousErr.name = "Function";
        const domEx = new DOMException("cannot clone", "DataCloneError");
        const protoObj = JSON.parse('{"__proto__":{"polluted":1},"ok":2}');
        const proto = { inherited: 99, protoMethod() { return 1; } };
        const ownObj = Object.create(proto);
        ownObj.own = 7;

        w.onmessage = (ev) => {
            console.log(ev.data.ok ? "SEC_OK" : "SEC_FAIL");
            w.terminate();
        };
        w.onerror = (err) => console.error("SEC_ERR:" + err.message);
        w.postMessage({ maliciousErr, domEx, protoObj, ownObj });
    "#;
    rt.eval_bundle(main_js.as_bytes(), "main.js").unwrap();
    drain_until(&rt, &env, Duration::from_secs(5), |e| {
        e.logs.iter().any(|(_, m)| m == "SEC_OK" || m == "SEC_FAIL" || m.starts_with("SEC_ERR:"))
    });
    assert!(
        env.logs.iter().any(|(_, m)| m == "SEC_OK"),
        "expected SEC_OK, got: {:?}",
        env.logs
    );
}

#[test]
fn worker_timers_extreme_delays_and_zero_interval_do_not_starve_messages() {
    let worker_src = r#"
        let ticks = 0;
        const iv = setInterval(() => {
            ticks++;
            if (ticks >= 5) clearInterval(iv);
        }, 0);
        clearTimeout(-1);
        clearTimeout(NaN);
        clearTimeout(Infinity);
        setTimeout(() => { self.postMessage({ kind: "strDelay" }); }, "10");
        self.onmessage = (e) => {
            if (e.data === "ping") self.postMessage({ kind: "pong" });
        };
    "#;
    let (env, _doc, rt) = setup(&[("chunks/worker-timers.hbc", worker_src)]);
    let main_js = r#"
        const w = new Worker("chunks/worker-timers.hbc");
        let gotPong = false, gotStr = false;
        w.onmessage = (ev) => {
            if (ev.data.kind === "pong") gotPong = true;
            if (ev.data.kind === "strDelay") gotStr = true;
            if (gotPong && gotStr) {
                console.log("TIMERS_OK");
                w.terminate();
            }
        };
        w.postMessage("ping");
    "#;
    rt.eval_bundle(main_js.as_bytes(), "main.js").unwrap();
    drain_until(&rt, &env, Duration::from_secs(5), |e| {
        e.logs.iter().any(|(_, m)| m == "TIMERS_OK")
    });
    assert!(
        env.logs.iter().any(|(_, m)| m == "TIMERS_OK"),
        "expected TIMERS_OK, got: {:?}",
        env.logs
    );
}

#[test]
fn worker_event_target_live_removal_self_onerror_and_url_pairs() {
    let worker_src = r#"
        self.onerror = (e) => {
            e.preventDefault();
            self.postMessage({ caughtInside: e.message });
        };
        const p = new URLSearchParams([['a', '1'], ['b', '2']]);
        const u = new URL("https://bake.dev/x");
        u.pathname = "/y";
        u.search = "?k=v";
        self.postMessage({ qs: p.toString(), href: u.href, size: p.size });
        throw new Error("handled-in-worker");
    "#;
    let (env, _doc, rt) = setup(&[("chunks/worker-ev.hbc", worker_src)]);
    let main_js = r#"
        const w = new Worker("chunks/worker-ev.hbc");
        let bCalled = false;
        let mainErr = false;
        const listenerB = () => { bCalled = true; };
        const listenerA = (ev) => {
            w.removeEventListener("message", listenerB);
            if (ev.data.qs) {
                console.log(`URL:${ev.data.qs}|${ev.data.href}|${ev.data.size}`);
            }
            if (ev.data.caughtInside) {
                console.log(`CAUGHT:${ev.data.caughtInside}|b=${bCalled}|mainErr=${mainErr}`);
                w.terminate();
            }
        };
        w.addEventListener("message", listenerA);
        w.addEventListener("message", listenerB);
        w.onerror = () => { mainErr = true; };
    "#;
    rt.eval_bundle(main_js.as_bytes(), "main.js").unwrap();
    drain_until(&rt, &env, Duration::from_secs(5), |e| {
        e.logs.iter().any(|(_, m)| m.starts_with("CAUGHT:"))
    });
    assert!(
        env.logs.iter().any(|(_, m)| m == "URL:a=1&b=2|https://bake.dev/y?k=v|2"),
        "expected URL pairs/setters ok, got: {:?}",
        env.logs
    );
    assert!(
        env.logs
            .iter()
            .any(|(_, m)| m.starts_with("CAUGHT:handled-in-worker") && m.ends_with("|b=false|mainErr=false")),
        "expected live removeEventListener & self.onerror preventDefault, got: {:?}",
        env.logs
    );
}

#[test]
fn worker_transfer_isolates_backing_memory_between_threads() {
    let worker_src = r#"
        self.onmessage = (e) => {
            const view = new Uint8Array(e.data);
            setTimeout(() => {
                // Must still see original [11, 22, 33, 44], never main thread mutations.
                self.postMessage([view[0], view[1], view[2], view[3]]);
            }, 15);
        };
    "#;
    let (env, _doc, rt) = setup(&[("chunks/worker-iso.hbc", worker_src)]);
    let main_js = r#"
        const w = new Worker("chunks/worker-iso.hbc");
        const ab = new ArrayBuffer(4);
        const u8 = new Uint8Array(ab);
        u8.set([11, 22, 33, 44]);
        w.onmessage = (ev) => {
            console.log("ISO:" + ev.data.join(","));
            w.terminate();
        };
        w.postMessage(ab, [ab]);
        // Even if Hermes didn't detach `ab`, mutating sender buffer must never race worker memory.
        if (ab.byteLength === 4) u8.set([99, 99, 99, 99]);
    "#;
    rt.eval_bundle(main_js.as_bytes(), "main.js").unwrap();
    drain_until(&rt, &env, Duration::from_secs(5), |e| {
        e.logs.iter().any(|(_, m)| m.starts_with("ISO:"))
    });
    assert!(
        env.logs.iter().any(|(_, m)| m == "ISO:11,22,33,44"),
        "expected isolated buffer bytes, got: {:?}",
        env.logs
    );
}
