//! Prints what the real bridge on the real Hermes does with each line of cases.tsv. Judged outside.
#![allow(unsafe_op_in_unsafe_fn, dangerous_implicit_autorefs)]
use bake_core::doc::{CommitStats, Doc};
use bake_host::MockHostConfig;
use bake_jsi::*;
use std::ffi::{CStr, c_char, c_int, c_void};
use std::ptr::{null, null_mut};

#[repr(C)]
struct KeyDown { key: *const u8, key_len: usize, code: *const u8, code_len: usize, key_code: u32, flags: [u8; 7] }
unsafe extern "C" {
    fn bake_jsi_dispatch_key_event(rt: *mut BakeJsiRuntimeRaw, node: *mut c_void, event: *const KeyDown) -> c_int;
    fn dlsym(handle: *mut c_void, name: *const c_char) -> *mut c_void;
}
#[derive(Default)]
struct Seen { rt: usize, out: Vec<String>, timers: Vec<u32>, rafs: Vec<u32>, promise: u32, drains: i32 }

/// The counter that the job puts into Hermes: calls of drainMicrotasks.
unsafe fn drains() -> i32 { let p = dlsym(null_mut(), c"rv_drains".as_ptr()).cast::<i32>(); assert!(!p.is_null(), "no counter"); p.read_volatile() }
unsafe fn sync(s: *mut Seen) { let d = drains(); while (*s).drains < d { (*s).drains += 1; (*s).out.push("D".to_owned()); } }
unsafe fn put(s: *mut Seen, t: String) { sync(s); (*s).out.push(t); }

unsafe extern "C" fn log(c: *mut c_void, level: c_int, t: *const c_char) {
    if level == 2 { let t = CStr::from_ptr(t).to_string_lossy().into_owned(); put(c.cast(), format!("E({})", t.lines().next().unwrap_or(""))); }
}
unsafe extern "C" fn commit(c: *mut c_void, _: CommitStats) { put(c.cast(), "C".to_owned()); }
unsafe extern "C" fn timer(c: *mut c_void, id: u32, _: f64, _: u8) { (*c.cast::<Seen>()).timers.push(id); }
unsafe extern "C" fn raf(c: *mut c_void, id: u32) { (*c.cast::<Seen>()).rafs.push(id); }

/// Every chunk is a worker that sends one message.
unsafe extern "C" fn chunk(_: *mut c_void, _id: *const c_char, out: *mut *const u8, len: *mut usize, _release: *mut Option<unsafe extern "C" fn(release_ctx: *mut c_void, ptr: *const u8, len: usize)>, _release_ctx: *mut *mut c_void, _err: *mut c_char, _cap: usize) -> c_int {
    static CODE: &[u8] = b"postMessage(1);"; *out = CODE.as_ptr(); *len = CODE.len(); 1
}

/// One call of the host into JavaScript. Gives its answer.
unsafe fn enter(s: *mut Seen, way: &str, body: &str) -> String {
    let rt = (*s).rt as *mut BakeJsiRuntimeRaw;
    match way {
        "event" => bake_jsi_dispatch_event(rt, null_mut(), c"click".as_ptr(), 1., null()).to_string(),
        "key" => { let k = KeyDown { key: c"a".as_ptr().cast(), key_len: 1, code: c"KeyA".as_ptr().cast(), code_len: 4, key_code: 65, flags: [1, 0, 0, 0, 0, 0, 0] }; bake_jsi_dispatch_key_event(rt, null_mut(), &k).to_string() }
        "host" => { bake_jsi_dispatch_host_event(rt, c"resume".as_ptr(), null()); "-".to_owned() }
        "chunk" => { bake_jsi_dispatch_stream_chunk(rt, 1, [7u8].as_ptr(), 1).to_string() }
        "global" => { bake_jsi_set_global(rt, c"setting".as_ptr(), null()); "-".to_owned() }
        "timer" => { let id = (*s).timers.pop().unwrap(); bake_jsi_fire_timer(rt, id); "-".to_owned() }
        "raf" => { let id = (*s).rafs.pop().unwrap(); bake_jsi_fire_raf(rt, id, 1.); "-".to_owned() }
        "settle" => { let id = (*s).promise; bake_jsi_settle_promise(rt, id, 1, null(), null()); "-".to_owned() }
        "worker" => { let mut n = 0; for _ in 0..500 { n = bake_jsi_drain_worker_events(rt); if n > 0 { break; } std::thread::sleep(std::time::Duration::from_millis(10)); } n.to_string() }
        "bundle" => {
            let mut e = [0 as c_char; 300];
            let code = bake_jsi_eval_bundle(rt, body.as_ptr(), body.len(), c"app.js".as_ptr(), e.as_mut_ptr(), 300);
            let t = CStr::from_ptr(e.as_ptr()).to_string_lossy().into_owned();
            format!("{code}:{}", t.lines().next().unwrap_or(""))
        }
        _ => panic!("{way}"),
    }
}
unsafe extern "C" fn invoke(c: *mut c_void, req: u32, _m: *const c_char, method: *const c_char, _a: *const BakeJsiValueRaw, out: *mut *mut BakeJsiValueRaw, _err: *mut c_char, _cap: usize) -> c_int {
    let s = c.cast::<Seen>(); let m = CStr::from_ptr(method).to_string_lossy().into_owned();
    if m == "pending" { (*s).promise = req; return 2; }
    if m == "close" { bake_jsi_runtime_close((*s).rt as *mut BakeJsiRuntimeRaw); }
    if let Some(way) = m.strip_prefix("nest:") { enter(s, way, "step();"); }
    put(s, m); *out = JsiValue::Null.to_raw(); 1
}
unsafe fn take(s: *mut Seen) -> String { sync(s); std::mem::take(&mut (*s).out).join(" ") }

#[test]
fn cases() { unsafe {
    let d = std::env::var("RV_P").unwrap();
    let app = std::fs::read_to_string(format!("{d}/app.js")).unwrap();
    let cases = std::fs::read_to_string(format!("{d}/cases.tsv")).unwrap();
    for line in cases.lines() {
        let f: Vec<&str> = line.split('\t').collect(); let (id, way, body) = (f[0], f[1], f[2]);
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        let s = Box::into_raw(Box::<Seen>::default()); (*s).drains = drains();
        let env = JsiEnvC { ctx: s.cast(), console_log: Some(log), invoke_module: Some(invoke), schedule_timeout: Some(timer), request_raf: Some(raf), on_commit: Some(commit), load_chunk: Some(chunk), ..Default::default() };
        (*s).rt = bake_jsi_runtime_new_with_ops(JsiDocHandle::new(&mut *doc), &env, 320., 480., 1.) as usize;
        let boot = enter(s, "bundle", &app); assert!(boot == "0:", "{boot}");
        let set = match way {
            "timer" => format!("setTimeout(() => {{ {body} }}, 1);"), "raf" => format!("requestAnimationFrame(() => {{ {body} }});"),
            "bundle" => String::new(), _ => format!("steps.push(() => {{ {body} }});") };
        let ready = enter(s, "bundle", &set); assert!(ready == "0:", "{id} {ready}"); take(s);
        // The log is copied before anything else enters the runtime.
        let answer = enter(s, way, &format!("(() => {{ {body} }})();")); let now = take(s);
        enter(s, "event", ""); let next = take(s); enter(s, "event", ""); let third = take(s);
        println!("\nR\t{id}\t{answer}\t{now}\t{next}\t{third}");
        bake_jsi_runtime_free((*s).rt as *mut BakeJsiRuntimeRaw); drop(doc); drop(Box::from_raw(s));
    }
} }
