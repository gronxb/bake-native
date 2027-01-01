//! Review probe: prints what the real bridge on the real Hermes does. Judged outside.
#![allow(unsafe_op_in_unsafe_fn, dangerous_implicit_autorefs)]
use bake_core::{doc::Doc, node::Node};
use bake_host::MockHostConfig;
use bake_jsi::*;
use std::ffi::{CStr, CString, c_char, c_int, c_void};
use std::ptr::{null, null_mut};

#[repr(C)]
struct KeyDown { key: *const u8, key_len: usize, code: *const u8, code_len: usize, key_code: u32, flags: [u8; 7] }
unsafe extern "C" { fn bake_jsi_dispatch_key_event(rt: *mut BakeJsiRuntimeRaw, node: *mut c_void, event: *const KeyDown) -> c_int; }
#[derive(Default)]
struct Seen { rt: usize, out: Vec<String>, nest: usize, timers: Vec<u32>, rafs: Vec<u32>, promise: u32, freed: bool }
unsafe extern "C" fn log(c: *mut c_void, level: c_int, t: *const c_char) {
    let t = CStr::from_ptr(t).to_string_lossy();
    (*c.cast::<Seen>()).out.push(format!("LOG{level}<{}>", t.lines().next().unwrap_or("")));
}
unsafe extern "C" fn timer(c: *mut c_void, id: u32, _: f64, _: u8) { (*c.cast::<Seen>()).timers.push(id); }
unsafe extern "C" fn raf(c: *mut c_void, id: u32) { (*c.cast::<Seen>()).rafs.push(id); }
unsafe extern "C" fn invoke(c: *mut c_void, req: u32, _m: *const c_char, method: *const c_char, _a: *const BakeJsiValueRaw, out: *mut *mut BakeJsiValueRaw, err: *mut c_char, _cap: usize) -> c_int {
    let s = c.cast::<Seen>(); let m = CStr::from_ptr(method).to_string_lossy().into_owned(); let rt = (*s).rt as *mut BakeJsiRuntimeRaw;
    match m.as_str() {
        "close" => bake_jsi_runtime_close(rt),
        "free" => { (*s).freed = true; bake_jsi_runtime_free(rt); }
        "nest" => { let node = (*s).nest as *mut Node; let x = JsiValue::String("true".into()).to_raw(); bake_jsi_dispatch_event(rt, node.cast(), c"change".as_ptr(), 1., x); bake_jsi_value_free(x); }
        "bundle" => { let mut e = [0 as c_char; 300]; let src = "inner()"; let code = bake_jsi_eval_bundle(rt, src.as_ptr(), src.len(), c"in.js".as_ptr(), e.as_mut_ptr(), 300); (*s).out.push(format!("code{code}")); }
        // A module that waits in a run loop of its own, where a timer is due.
        "wait" => { let id = (*s).timers.pop().unwrap(); bake_jsi_fire_timer(rt, id); }
        "pending" => { (*s).promise = req; return 2; }
        "fails" => { err.write(b'x' as c_char); err.add(1).write(0); return 0; }
        _ => {}
    }
    (*s).out.push(m); *out = JsiValue::Null.to_raw(); 1
}
struct Page { doc: Box<Doc<MockHostConfig>>, s: *mut Seen }
impl Page {
    unsafe fn new(app: &str) -> Page {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        let s = Box::into_raw(Box::<Seen>::default());
        let env = JsiEnvC { ctx: s.cast(), console_log: Some(log), invoke_module: Some(invoke), schedule_timeout: Some(timer), request_raf: Some(raf), ..Default::default() };
        (*s).rt = bake_jsi_runtime_new_with_ops(JsiDocHandle::new(&mut *doc), &env, 320., 480., 1.) as usize;
        let p = Page { doc, s }; p.eval("globalThis.tell = (w) => __bn.invokeModule('T', String(w), []);"); p.eval(app); p
    }
    fn rt(&self) -> *mut BakeJsiRuntimeRaw { unsafe { (*self.s).rt as _ } }
    unsafe fn eval(&self, src: &str) {
        let mut e = [0 as c_char; 300];
        if bake_jsi_eval_bundle(self.rt(), src.as_ptr(), src.len(), c"app.js".as_ptr(), e.as_mut_ptr(), 300) != 0 {
            let t = CStr::from_ptr(e.as_ptr()).to_string_lossy(); (*self.s).out.push(format!("EVALERR<{}>", t.lines().next().unwrap_or("")));
        }
    }
    unsafe fn event(&self, node: *mut Node, ty: &str, extra: &JsiValue) -> c_int {
        let (t, x) = (CString::new(ty).unwrap(), extra.to_raw()); let r = bake_jsi_dispatch_event(self.rt(), node.cast(), t.as_ptr(), 1., x); bake_jsi_value_free(x); r
    }
    unsafe fn key(&self) -> c_int { let k = KeyDown { key: c"a".as_ptr().cast(), key_len: 1, code: c"KeyA".as_ptr().cast(), code_len: 4, key_code: 65, flags: [1, 0, 0, 0, 0, 0, 0] }; bake_jsi_dispatch_key_event(self.rt(), null_mut(), &k) }
    unsafe fn global(&self) { let v = JsiValue::Null.to_raw(); bake_jsi_set_global(self.rt(), c"setting".as_ptr(), v); bake_jsi_value_free(v); }
    unsafe fn take(&self) -> String { std::mem::take(&mut (*self.s).out).join(" ") }
}
impl Drop for Page { fn drop(&mut self) { unsafe { if !(*self.s).freed { bake_jsi_runtime_free(self.rt()); } drop(Box::from_raw(self.s)); } } }

const WAYS: &str = "globalThis.step=()=>{}; globalThis.inner=()=>{}; globalThis.__bnDispatch=(k,t)=>t==='change'?inner():step(); globalThis.__bnHostEvent=()=>step(); globalThis.__bnStreamChunk=()=>step(); Object.defineProperty(globalThis,'setting',{set(){step()}});";
#[test]
fn ways() {
    let bodies: &[(&str, &str)] = &[
        ("returns", "queueMicrotask(()=>tell('m1')); tell('call')"),
        ("throws", "queueMicrotask(()=>tell('m1')); tell('call'); throw new Error('L')"),
        ("m1 throws, call returns", "queueMicrotask(()=>{tell('m1'); throw new Error('M')}); queueMicrotask(()=>tell('m2')); tell('call')"),
        ("m1 throws, call throws", "queueMicrotask(()=>{tell('m1'); throw new Error('M')}); queueMicrotask(()=>tell('m2')); tell('call'); throw new Error('L')"),
        ("promise rejected, call throws", "Promise.reject(new Error('P')); Promise.resolve().then(()=>tell('m1')); throw new Error('L')"),
        ("throws a number", "queueMicrotask(()=>tell('m1')); throw 5"),
        ("throws null", "queueMicrotask(()=>tell('m1')); throw null"),
        ("throws what has no text", "queueMicrotask(()=>tell('m1')); throw {toString(){throw 1}}"),
        ("native error", "queueMicrotask(()=>tell('m1')); __bn.invokeModule(1)"),
        ("stack overflow", "queueMicrotask(()=>tell('m1')); const f=()=>f()+1; f()"),
        ("closes and throws", "queueMicrotask(()=>tell('m1')); tell('close'); throw new Error('L')"),
        ("closes and returns", "queueMicrotask(()=>tell('m1')); tell('close')"),
        ("frees and throws", "queueMicrotask(()=>tell('m1')); tell('free'); throw new Error('L')"),
        ("m1 closes, call throws", "queueMicrotask(()=>tell('close')); queueMicrotask(()=>tell('m2')); throw new Error('L')"),
        ("nested returns", "inner=()=>{queueMicrotask(()=>tell('mi')); tell('inner')}; queueMicrotask(()=>tell('m1')); tell('nest'); tell('end')"),
        ("nested throws", "inner=()=>{queueMicrotask(()=>tell('mi')); tell('inner'); throw new Error('I')}; queueMicrotask(()=>tell('m1')); tell('nest'); tell('end')"),
        ("nested throws, call throws", "inner=()=>{queueMicrotask(()=>tell('mi')); throw new Error('I')}; queueMicrotask(()=>tell('m1')); tell('nest'); throw new Error('L')"),
        ("nested throws in m1", "inner=()=>{queueMicrotask(()=>tell('mi')); throw new Error('I')}; queueMicrotask(()=>{tell('nest'); tell('m1')}); queueMicrotask(()=>tell('m2'))"),
        ("nested frees", "inner=()=>{tell('free'); throw new Error('I')}; queueMicrotask(()=>tell('m1')); tell('nest'); tell('end')"),
        ("module fails after nested", "inner=()=>{queueMicrotask(()=>tell('mi')); throw new Error('I')}; tell('nest'); tell('fails'); tell('end')"),
        ("nested bundle, its job throws", "inner=()=>{queueMicrotask(()=>{tell('mi'); throw new Error('B')}); tell('inner')}; queueMicrotask(()=>tell('m1')); tell('bundle'); tell('end')"),
        ("nested bundle throws", "inner=()=>{queueMicrotask(()=>tell('mi')); throw new Error('B')}; tell('bundle'); tell('end')"),
        ("nested bundle closes", "inner=()=>{queueMicrotask(()=>tell('mi')); tell('close')}; queueMicrotask(()=>tell('m1')); tell('bundle'); tell('end')"),
        ("a module waits in a run loop", "setTimeout(()=>{tell('timer'); queueMicrotask(()=>tell('mt'))},1); queueMicrotask(()=>tell('m1')); tell('wait'); tell('end')"),
        ("m1 frees, call throws", "queueMicrotask(()=>tell('free')); throw new Error('L')"),
    ];
    for (name, body) in bodies { for way in ["event", "key", "global", "host", "chunk", "bundle", "timer", "raf"] { unsafe {
        let p = Page::new(WAYS); let s = p.s; (*s).out.clear();
        if way == "timer" || way == "raf" { let f = if way == "timer" { "setTimeout" } else { "requestAnimationFrame" }; p.eval(&format!("{f}(() => {{ {body} }}, 1);")); }
        else if way != "bundle" { p.eval(&format!("step = () => {{ {body} }};")); }
        match way {
            "key" => { p.key(); }
            "global" => p.global(),
            "event" => { p.event(null_mut(), "click", &JsiValue::Null); }
            "host" => bake_jsi_dispatch_host_event(p.rt(), c"resume".as_ptr(), null()),
            "chunk" => { bake_jsi_dispatch_stream_chunk(p.rt(), 1, [7].as_ptr(), 1); }
            "bundle" => p.eval(&format!("(() => {{ {body} }})()")),
            "timer" => bake_jsi_fire_timer(p.rt(), (*s).timers[0]),
            _ => bake_jsi_fire_raf(p.rt(), (*s).rafs[0], 1.),
        }
        let now = p.take(); let mut next = String::from("-");
        if !(*s).freed { p.eval("step = () => {};"); next = p.take(); p.event(null_mut(), "click", &JsiValue::Null); let more = p.take(); next = format!("{next}{more}"); }
        println!("ROW ways / {name} / {way} => {now} || next {next}");
    } } }
}
#[test]
fn promise_settled_with_a_job_that_throws() { unsafe {
    for ok in [1u8, 0] { let p = Page::new(WAYS); p.eval("__bn.invokeModule('T','pending',[]).then(()=>{tell('then')},()=>{tell('catch')}); queueMicrotask(()=>0);"); p.take();
        let v = JsiValue::Null.to_raw(); bake_jsi_settle_promise(p.rt(), (*p.s).promise, ok, v, c"E".as_ptr()); bake_jsi_value_free(v); println!("ROW settle {ok} => {}", p.take()); } } }

/// 150 microtasks that throw, one after them that works, and one that always queues itself and throws.
#[test]
fn limit() { unsafe {
    for (name, body, take) in [("150 errors", "[...Array(150).keys()].forEach(i=>queueMicrotask(()=>{throw new Error('e'+i)})); queueMicrotask(()=>tell('last')); ", 4), ("100 errors", "[...Array(100).keys()].forEach(i=>queueMicrotask(()=>{throw new Error('e'+i)})); queueMicrotask(()=>tell('last')); ", 2), ("99 errors", "[...Array(99).keys()].forEach(i=>queueMicrotask(()=>{throw new Error('e'+i)})); queueMicrotask(()=>tell('last')); ", 2), ("endless", "let n=0; const f=()=>{queueMicrotask(f); throw new Error('e'+n++)}; queueMicrotask(f);", 4)] {
        for end in ["", "throw new Error('L')"] { let p = Page::new(WAYS); p.take(); p.eval(&format!("step=()=>{{step=()=>{{}}; {body} {end}}}")); let mut calls = Vec::new();
            for _ in 0..take { p.event(null_mut(), "click", &JsiValue::Null); let o = p.take(); let n = o.matches("LOG2").count(); let w: Vec<&str> = o.split("LOG2").collect(); calls.push(format!("{n} errors, first {:?}, last {:?}", w.get(1).unwrap_or(&""), w.last().unwrap())); }
            println!("ROW limit / {name} / {} => {}", if end.is_empty() {"returns"} else {"throws"}, calls.join(" | ")); } }
    // The same as the bundle's own.
    let p = Page::new(WAYS); p.take(); p.eval("[...Array(150).keys()].forEach(i=>queueMicrotask(()=>{throw new Error('e'+i)})); queueMicrotask(()=>tell('last'));"); let o = p.take(); println!("ROW limit / 150 errors / bundle => {} LOG2, EVALERR {}, last {}", o.matches("LOG2").count(), o.matches("EVALERR").count(), o.contains("last"));
} }
/// After 300 calls of every bad kind a plain call still runs its microtask, once, and set_global runs none of an outer call.
#[test]
fn count_stays_right() { unsafe {
    let p = Page::new(WAYS); p.take();
    for i in 0..300 { let b = ["throw new Error('L')", "inner=()=>{throw new Error('I')}; tell('nest')", "inner=()=>{throw new Error('I')}; tell('nest'); tell('fails')", "const f=()=>f()+1; f()", "queueMicrotask(()=>{inner=()=>{throw 1}; tell('nest'); throw 2})", "__bn.invokeModule(1)"][i % 6]; p.eval(&format!("step=()=>{{{b}}}")); p.event(null_mut(), "click", &JsiValue::Null); }
    p.take(); p.eval("step=()=>{queueMicrotask(()=>tell('m')); tell('call')}"); p.event(null_mut(), "click", &JsiValue::Null); println!("ROW count => {}", p.take());
} }
/// A frozen global: an exception of the host's own code, not of a listener.
#[test]
fn host_own_error() { unsafe {
    let p = Page::new(WAYS); p.take(); p.eval("Object.defineProperty(globalThis,'locked',{set(){queueMicrotask(()=>tell('m')); throw new Error('S')}}); Object.defineProperty(globalThis,'__bnStreamChunk',{get(){queueMicrotask(()=>tell('g')); throw new Error('G')}});");
    let v = JsiValue::Null.to_raw(); bake_jsi_set_global(p.rt(), c"locked".as_ptr(), v); bake_jsi_value_free(v); println!("ROW host / setter => {}", p.take());
    bake_jsi_dispatch_stream_chunk(p.rt(), 1, [7].as_ptr(), 1); println!("ROW host / getter => {}", p.take());
    p.eval("step=()=>{queueMicrotask(()=>tell('m')); tell('call')}"); p.event(null_mut(), "click", &JsiValue::Null); println!("ROW host / after => {}", p.take());
} }

/// The random programs that Chromium ran, each through one of seven ways in. Every 200 share a page.
#[test]
fn random() { unsafe {
    let d = std::env::var("RV_P").unwrap(); let r = |f: &str| std::fs::read_to_string(format!("{d}/{f}")).unwrap();
    let lines: Vec<String> = r("programs.json").lines().filter(|l| l.starts_with("[[") || l.starts_with("[{") || l.starts_with("[0")).map(|l| l.trim_end_matches(',').to_owned()).collect(); assert_eq!(lines.len(), 2000);
    let interp = r("interp.js");
    for (c, part) in lines.chunks(200).enumerate() { let p = Page::new(&format!("{WAYS} {interp} globalThis.nest=()=>tell('nest'); inner=()=>rvGo(); step=()=>rvGo();")); let s = p.s; let boot = p.take(); assert!(!boot.contains("ERR"), "{boot}");
        for (k, prog) in part.iter().enumerate() { let way = ["event", "key", "global", "host", "chunk", "timer", "raf"][k % 7]; p.eval(&format!("rvNext={prog};"));
            if way == "timer" { p.eval("setTimeout(()=>step(),1)"); } if way == "raf" { p.eval("requestAnimationFrame(()=>step())"); } p.take();
            match way { "event" => { p.event(null_mut(), "click", &JsiValue::Null); } "key" => { p.key(); } "global" => p.global(), "host" => bake_jsi_dispatch_host_event(p.rt(), c"resume".as_ptr(), null()), "chunk" => { bake_jsi_dispatch_stream_chunk(p.rt(), 1, [7].as_ptr(), 1); } "timer" => bake_jsi_fire_timer(p.rt(), *(*s).timers.last().unwrap()), _ => bake_jsi_fire_raf(p.rt(), *(*s).rafs.last().unwrap(), 1.) }
            println!("RND {} {way} {}", c * 200 + k, p.take()); } }
} }

unsafe fn rows(bundle: &str) {
    let code = std::fs::read(format!("{}/{bundle}.hbc", std::env::var("RV_JS").unwrap())).unwrap();
    let rows = std::fs::read_to_string(format!("{}/rows.tsv", std::env::var("RV_JS").unwrap())).unwrap();
    for thrown in [false, true] { for row in rows.lines() {
        let [name, ty, set]: [&str; 3] = row.split('\t').collect::<Vec<_>>().try_into().unwrap();
        let p = Page::new(""); let mut e = [0 as c_char; 300]; if bake_jsi_eval_bundle(p.rt(), code.as_ptr(), code.len(), c"app.hbc".as_ptr(), e.as_mut_ptr(), 300) != 0 { panic!("{}", CStr::from_ptr(e.as_ptr()).to_string_lossy()); } let boot = p.take(); assert!(!boot.contains("ERR"), "{boot}");
        let c = (*p.doc.root).children[0]; let (field, check) = ((*c).children[0], (*c).children[1]); (*p.s).nest = check as usize;
        p.eval("rv.nest = () => tell('nest'); globalThis.say = (w) => { const t = rv.take(); tell(w + JSON.stringify(t)); };");
        p.eval(&format!("rv.set(Object.assign({set}, {{thrown:{thrown}}}));"));
        let (node, x) = match ty { "input" => (field, JsiValue::String("ab".into())), "change" => (check, JsiValue::String("true".into())), _ => (c, JsiValue::Object(vec![("key".into(), JsiValue::String("a".into()))])) };
        p.event(node, ty, &x);
        // Reading the counts runs JavaScript, and with it what waits: so they are copied first, before the jobs.
        p.eval("say('NOW')"); let now = p.take(); p.eval("say('NEXT')"); let next = p.take();
        println!("ROW real / {} / {name} / bundle {bundle} => {now} || {next}", if thrown { "throws" } else { "returns" });
    } }
}
#[test] fn bundle_old() { unsafe { rows("old") } }
#[test] fn bundle_new() { unsafe { rows("new") } }
