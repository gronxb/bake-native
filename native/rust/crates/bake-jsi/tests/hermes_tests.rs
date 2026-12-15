#![allow(unsafe_op_in_unsafe_fn)]

use std::ffi::{c_char, c_int, c_void, CStr};

use bake_core::baked::{encode_baked_from_doc, load_baked};
use bake_core::doc::{Doc, HostCallbacks};
use bake_core::style_keys::{StyleKey, HANDLER_PRESS, UNIT_POINT};
use bake_core::tags::Tag;
use bake_jsi::{BakeJsiValueRaw, BakeRuntime, JsiEnvC, JsiValue};

#[derive(Default)]
struct TestEnv {
    views_created: u32,
    next_view_id: usize,
    text_updates: Vec<String>,
    logs: Vec<String>,
    pending_timers: Vec<u32>,
    pending_rafs: Vec<u32>,
    pending_fetches: Vec<(u32, String, String, JsiValue)>,
    pending_promises: Vec<u32>,
    module_calls: Vec<(String, String, JsiValue)>,
    view_cmds: Vec<(String, String, JsiValue)>,
    now: f64,
}

unsafe extern "C" fn h_create_view(ctx: *mut c_void, _vk: u32) -> *mut c_void {
    let e = &mut *(ctx as *mut TestEnv);
    e.views_created += 1;
    e.next_view_id += 1;
    e.next_view_id as *mut c_void
}

unsafe extern "C" fn h_set_text(
    ctx: *mut c_void,
    _v: *mut c_void,
    utf8: *const u8,
    len: usize,
    _meta: *const bake_core::style::AppliedTextMeta,
) {
    let e = &mut *(ctx as *mut TestEnv);
    let s = std::str::from_utf8(std::slice::from_raw_parts(utf8, len)).unwrap_or("");
    e.text_updates.push(s.to_owned());
}

unsafe extern "C" fn j_schedule_timeout(ctx: *mut c_void, id: u32, _delay: f64, _rep: u8) {
    let e = &mut *(ctx as *mut TestEnv);
    e.pending_timers.push(id);
}

unsafe extern "C" fn j_request_raf(ctx: *mut c_void, id: u32) {
    let e = &mut *(ctx as *mut TestEnv);
    e.pending_rafs.push(id);
}

unsafe extern "C" fn j_now_ms(ctx: *mut c_void) -> f64 {
    let e = &*(ctx as *const TestEnv);
    e.now
}

unsafe extern "C" fn j_console_log(ctx: *mut c_void, _lvl: c_int, msg: *const c_char) {
    let e = &mut *(ctx as *mut TestEnv);
    e.logs.push(CStr::from_ptr(msg).to_string_lossy().into_owned());
}

unsafe extern "C" fn j_fetch_start(
    ctx: *mut c_void,
    req_id: u32,
    url: *const c_char,
    method: *const c_char,
    headers: *const BakeJsiValueRaw,
    _body: *const c_char,
) {
    let e = &mut *(ctx as *mut TestEnv);
    e.pending_fetches.push((
        req_id,
        CStr::from_ptr(url).to_string_lossy().into_owned(),
        CStr::from_ptr(method).to_string_lossy().into_owned(),
        JsiValue::from_raw(headers),
    ));
}

unsafe extern "C" fn j_invoke_module(
    ctx: *mut c_void,
    req_id: u32,
    mod_name: *const c_char,
    meth_name: *const c_char,
    args: *const BakeJsiValueRaw,
    out_result: *mut *mut BakeJsiValueRaw,
    _err_buf: *mut c_char,
    _err_cap: usize,
) -> c_int {
    let e = &mut *(ctx as *mut TestEnv);
    let m = CStr::from_ptr(mod_name).to_string_lossy().into_owned();
    let f = CStr::from_ptr(meth_name).to_string_lossy().into_owned();
    let a = JsiValue::from_raw(args);
    e.module_calls.push((m.clone(), f.clone(), a.clone()));
    if f == "asyncOp" {
        e.pending_promises.push(req_id);
        return 2; // async promise settled via bake_jsi_settle_promise
    }
    if f == "echoBytes" {
        if let Some(items) = a.as_array() {
            if let Some(bytes) = items.first().and_then(|v| v.as_bytes()) {
                *out_result = JsiValue::Bytes(bytes.iter().rev().copied().collect()).to_raw();
                return 1;
            }
        }
    }
    if f == "echoLarge" {
        if let Some(items) = a.as_array() {
            if let Some(s) = items.first().and_then(|v| v.as_str()) {
                *out_result = JsiValue::String(format!("echo:{s}")).to_raw();
                return 1;
            }
        }
    }
    if f == "echoValue" {
        if let Some(items) = a.as_array() {
            if let Some(first) = items.first() {
                *out_result = first.to_raw();
                return 1;
            }
        }
    }
    let res = JsiValue::Object(vec![
        ("ok".to_owned(), JsiValue::Bool(true)),
        ("os".to_owned(), JsiValue::String("macos".to_owned())),
    ]);
    *out_result = res.to_raw();
    1 // sync result
}

unsafe extern "C" fn j_invoke_view_command(
    ctx: *mut c_void,
    _req_id: u32,
    _node_key: f64,
    view_name: *const c_char,
    cmd_name: *const c_char,
    args: *const BakeJsiValueRaw,
    out_result: *mut *mut BakeJsiValueRaw,
    _err_buf: *mut c_char,
    _err_cap: usize,
) -> c_int {
    let e = &mut *(ctx as *mut TestEnv);
    let v = CStr::from_ptr(view_name).to_string_lossy().into_owned();
    let c = CStr::from_ptr(cmd_name).to_string_lossy().into_owned();
    let a = JsiValue::from_raw(args);
    e.view_cmds.push((v, c, a));
    *out_result = JsiValue::String("played".to_owned()).to_raw();
    1
}

fn make_hosts(env: &mut TestEnv) -> (HostCallbacks, JsiEnvC) {
    let ptr = env as *mut TestEnv as *mut c_void;
    let host = HostCallbacks {
        ctx: ptr,
        create_view: Some(h_create_view),
        set_text: Some(h_set_text),
        ..Default::default()
    };
    let jsi = JsiEnvC {
        ctx: ptr,
        schedule_timeout: Some(j_schedule_timeout),
        request_raf: Some(j_request_raf),
        now_ms: Some(j_now_ms),
        console_log: Some(j_console_log),
        fetch_start: Some(j_fetch_start),
        invoke_module: Some(j_invoke_module),
        invoke_view_command: Some(j_invoke_view_command),
        platform_os: c"macos".as_ptr(),
        ..Default::default()
    };
    (host, jsi)
}

#[test]
fn hermes_baked_hydration_zero_views_created_and_event_dispatch() {
    assert_eq!(BakeRuntime::bytecode_version(), 100);

    // 1. Build a baked first-frame snapshot
    let mut baker_env = TestEnv::default();
    let (bh, _) = make_hosts(&mut baker_env);
    let mut baker_doc = Doc::new(bh, 1 as *mut c_void);
    let baked = unsafe {
        let container = baker_doc.create_node(Tag::View);
        baker_doc.set_style(container, StyleKey::Width, 300.0, UNIT_POINT);
        baker_doc.set_style(container, StyleKey::Height, 100.0, UNIT_POINT);
        baker_doc.set_handlers(container, HANDLER_PRESS);
        let txt = baker_doc.create_node(Tag::Text);
        baker_doc.set_style(txt, StyleKey::Width, 120.0, UNIT_POINT);
        baker_doc.set_style(txt, StyleKey::Height, 24.0, UNIT_POINT);
        baker_doc.set_text(txt, "Count: 0");
        baker_doc.insert_node(container, txt, std::ptr::null_mut());
        baker_doc.insert_node(baker_doc.root, container, std::ptr::null_mut());
        encode_baked_from_doc(&baker_doc, "", 0, 0x1234, 390.0, 844.0)
    };

    // 2. Cold start: decode .baked and draw first frame BEFORE Hermes starts
    let mut env = TestEnv::default();
    let (host, jsi_env) = make_hosts(&mut env);
    let mut doc = Doc::new(host, 1 as *mut c_void);
    load_baked(&mut doc, &baked, Some(0x1234)).expect("baked load succeeds");
    unsafe { doc.commit(390.0, 844.0) };
    assert_eq!(env.views_created, 2);
    let views_before_hermes = env.views_created;

    // 3. Boot Hermes, take hydration tree, adopt with viewsCreatedOnAdopt == 0!
    let doc_ptr: *mut Doc = &mut *doc;
    let rt = unsafe { BakeRuntime::new(doc_ptr, &jsi_env, 390.0, 844.0, 2.0) };
    let js = br#"
      var tree = __bn.takeHydrationTree();
      if (!tree || tree.children.length !== 1) throw new Error('bad hydration tree');
      if (__bn.takeHydrationTree() !== null) throw new Error('second call must return null');
      var container = tree.children[0].h;
      var txt = tree.children[0].children[0].h;
      var count = 0;
      var cKey = __bn.key(container);
      globalThis.__bnDispatch = function(key, type) {
        if (key === cKey && type === 'press') {
          count += 1;
          __bn.text(txt, 'Count: ' + count);
          var stats = __bn.commit();
          console.log('layoutMs=' + stats.layoutMs);
          return true;
        }
        return false;
      };
      __bn.commit();
    "#;
    rt.eval_bundle(js, "hydrate.js").expect("hydrate js runs cleanly");
    assert_eq!(
        env.views_created - views_before_hermes,
        0,
        "viewsCreatedOnAdopt MUST be 0"
    );

    // 4. Dispatch press event -> updates fixed-box text with layoutMs == 0!
    let container_node = unsafe { (&(*doc.root).children)[0] };
    assert!(rt.dispatch_event(container_node, "press", 0.0, None));
    assert_eq!(env.text_updates.last().map(|s| s.as_str()), Some("Count: 1"));
    assert_eq!(env.logs.last().map(|s| s.as_str()), Some("layoutMs=0"));
    assert_eq!(env.views_created, views_before_hermes);

    drop(rt);
}

#[cfg(any(target_os = "windows", target_os = "macos"))]
#[test]
fn desktop_intl_installer_is_lazy_and_retries_failed_loads() {
    let mut env = TestEnv::default();
    let (host, jsi_env) = make_hosts(&mut env);
    let mut doc = Doc::new(host, 1 as *mut c_void);
    let rt = unsafe { BakeRuntime::new(&mut *doc, &jsi_env, 390.0, 844.0, 2.0) };
    // Plain macOS and Windows builds keep the dynamic Intl loader hook.
    let bundled = option_env!("BAKE_APP_INTL_DIR").is_some();
    rt.eval_bundle(
        br#"
          var originalNumberFormat = Intl.NumberFormat;
          __bnPrepareIntl('invalid-version', ['en'], ['PluralRules']);
          for (var i = 0; i < 2; ++i) {
            if (typeof Object.getOwnPropertyDescriptor(Intl, 'PluralRules').get !== 'function')
              throw new Error('expected a lazy getter');
            var failure = '';
            try { Intl.PluralRules; } catch (error) { failure = String(error); }
            if (!failure.includes('Rebuild')) throw new Error('expected host error: ' + failure);
            globalThis.installerFound = Number(failure.includes('FormatJS version'));
          }
          if (originalNumberFormat !== Intl.NumberFormat) throw new Error('replaced OS Intl');
        "#,
        "intl.js",
    ).unwrap();
    assert_eq!(rt.take_global_number("installerFound"), Some(if bundled { 1.0 } else { 0.0 }));
}

#[test]
fn baked_indices_and_hydration_follow_live_sibling_order_after_a_move() {
    use bake_core::ffi::bake_node_next_sibling as next;
    let mut env = TestEnv::default();
    let (host, jsi_env) = make_hosts(&mut env);
    let mut doc = Doc::new(host, std::ptr::dangling_mut());
    unsafe {
        let [a, b, c, nested] = [(); 4].map(|_| doc.create_node(Tag::View));
        for child in [a, b, c] {
            doc.insert_node(doc.root, child, std::ptr::null_mut());
        }
        doc.insert_node(a, nested, std::ptr::null_mut());
        assert_eq!(next(a), b);
        doc.insert_node(doc.root, c, a);
        assert!(next(b).is_null());
        assert_eq!(next(c), a);
        let rt = BakeRuntime::new(&mut *doc, &jsi_env, 390.0, 844.0, 2.0);
        rt.eval_bundle(
            br#"
              var keys = [0, 1, 2, 3].map(i => __bn.key(__bn.bakedNode(i)));
              var kids = __bn.takeHydrationTree().children;
              var order = [kids[0], kids[1], kids[1].children[0], kids[2]];
              if (kids.length !== 3 || order.some((entry, i) => __bn.key(entry.h) !== keys[i]))
                throw Error('baked index and hydration order differ');
            "#,
            "siblings.js",
        ).unwrap();
    }
}

#[test]
fn bound_translation_survives_handle_gc_and_rejects_detached_views() {
    let mut env = TestEnv::default();
    let (host, jsi_env) = make_hosts(&mut env);
    let mut doc = Doc::new(host, 1 as *mut c_void);
    let rt = unsafe { BakeRuntime::new(&mut *doc, &jsi_env, 390.0, 844.0, 2.0) };
    rt.eval_bundle(
        br#"
          var translate = (function() {
            var view = __bn.create(0);
            __bn.insert(__bn.root(), view, null);
            __bn.commit();
            return __bn.bindTranslation(view);
          })();
        "#,
        "bind.js",
    ).unwrap();
    rt.collect_garbage();
    unsafe { doc.drain_release_queue() };
    rt.eval_bundle(
        br#"
          if (!translate(3.5, -8)) throw Error('translation was deferred');
          if (translate(Number.MAX_VALUE, 1)) throw Error('accepted an overflowing coordinate');
        "#,
        "move.js",
    ).unwrap();
    let position = unsafe { (*(&(*doc.root).children)[0]).direct_transform.unwrap() };
    assert_eq!((position.tx, position.ty), (3.5, -8.0));

    rt.eval_bundle(b"__bn.clear(__bn.root());", "remove.js").unwrap();
    rt.collect_garbage();
    unsafe { doc.drain_release_queue() };
    assert_eq!(doc.live_nodes, 2, "the setter still holds the detached node");
    rt.eval_bundle(
        br#"if (translate(0, 0)) throw Error('moved a detached view'); translate = null;"#,
        "release.js",
    ).unwrap();
    // Hades can finalize on a worker after collect_garbage returns. Require release
    // while Hermes is still running, without assuming a particular collection count.
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(2);
    while doc.live_nodes > 1 && std::time::Instant::now() < deadline {
        rt.collect_garbage();
        unsafe { doc.drain_release_queue() };
    }
    assert_eq!(doc.live_nodes, 1, "only the root should remain");
}

#[test]
fn hermes_10k_node_lifecycle_zero_leaks_and_runtime_builtins() {
    let mut env = TestEnv::default();
    env.now = 42.5;
    let (host, jsi_env) = make_hosts(&mut env);
    let mut doc = Doc::new(host, 1 as *mut c_void);
    let doc_ptr: *mut Doc = &mut *doc;
    let rt = unsafe { BakeRuntime::new(doc_ptr, &jsi_env, 400.0, 800.0, 2.0) };

    // 1. Test timers, rAF, performance.now, crypto, Intl, fetch, native modules, native view cmds
    let builtins_js = br#"
      console.log('now=' + performance.now());
      var uuid = crypto.randomUUID();
      if (uuid.length !== 36) throw new Error('bad uuid: ' + uuid);
      var bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      var sum = 0;
      for (var i = 0; i < 16; i++) sum += bytes[i];
      if (sum === 0) throw new Error('csprng returned all zeros');

      var fmt = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(1234.5);
      console.log('intl=' + fmt);

      var modRes = native.Platform.info();
      if (!modRes || !modRes.ok || modRes.os !== 'macos') throw new Error('bad module result');

      var vNode = __bn.create(0);
      var cmdRes = native.$views.Video.play(vNode);
      if (cmdRes !== 'played') throw new Error('bad view cmd result: ' + cmdRes);
      vNode = null;

      setTimeout(function() { console.log('timer-fired'); }, 10);
      requestAnimationFrame(function(ts) { console.log('raf=' + ts); });

      fetch('https://example.test/data').then(function(r) {
        return r.json();
      }).then(function(d) {
        console.log('fetched=' + d.hello);
      });
    "#;
    rt.eval_bundle(builtins_js, "builtins.js").expect("builtins js runs cleanly");

    assert!(env.logs.contains(&"now=42.5".to_owned()));
    assert!(env.logs.iter().any(|l| l == "intl=$1,234.50"));
    assert_eq!(env.module_calls.len(), 1);
    assert_eq!(env.view_cmds.len(), 1);
    assert_eq!(env.pending_timers.len(), 1);
    assert_eq!(env.pending_rafs.len(), 1);
    assert_eq!(env.pending_fetches.len(), 1);

    rt.fire_timer(env.pending_timers[0]);
    rt.fire_raf(env.pending_rafs[0], 16.6);
    rt.settle_fetch(
        env.pending_fetches[0].0,
        200,
        &JsiValue::Object(vec![("content-type".to_owned(), JsiValue::String("application/json".to_owned()))]),
        r#"{"hello":"world"}"#,
        None,
    );

    assert!(env.logs.contains(&"timer-fired".to_owned()));
    assert!(env.logs.contains(&"raf=16.6".to_owned()));
    assert!(env.logs.contains(&"fetched=world".to_owned()));

    // 2. 10,000 create/discard cycles -> GC -> drain_release_queue -> live_nodes returns to 1
    let leak_js = br#"
      (function() {
        for (var i = 0; i < 10000; i++) {
          var n = __bn.create(0);
          __bn.insert(__bn.root(), n, null);
          __bn.remove(__bn.root(), n);
        }
      })();
      __bn.clear(__bn.root());
      __bn.commit();
    "#;
    rt.eval_bundle(leak_js, "leak.js").expect("leak js runs");
    rt.collect_garbage();
    unsafe { doc.drain_release_queue() };
    rt.collect_garbage();
    unsafe { doc.drain_release_queue() };

    let stats_mid = rt.finalizer_stats();
    assert!(
        stats_mid.total_finalized > 0,
        "expected live Hades GC to finalize discarded nodes, got {}",
        stats_mid.total_finalized
    );

    // Dropping the runtime finalizes all remaining JS handles -> draining brings live_nodes back to 1 (zero leaks).
    drop(rt);
    unsafe { doc.drain_release_queue() };
    assert_eq!(doc.live_nodes, 1, "all 10,000 discarded nodes must be freed");
}

#[test]
fn hermes_events_host_events_and_async_promise_settlement() {
    let mut env = TestEnv::default();
    let (host, jsi_env) = make_hosts(&mut env);
    let mut doc = Doc::new(host, 1 as *mut c_void);
    let node = unsafe {
        let n = doc.create_node(Tag::View);
        doc.insert_node(doc.root, n, std::ptr::null_mut());
        doc.commit(390.0, 844.0);
        n
    };
    let doc_ptr: *mut Doc = &mut *doc;
    let rt = unsafe { BakeRuntime::new(doc_ptr, &jsi_env, 390.0, 844.0, 2.0) };

    let js = br#"
      var seen = [];
      globalThis.__bnDispatch = function(key, type, payload, extra) {
        var extraStr = (extra && typeof extra === 'object') ? ('x=' + extra.x) : (extra || '');
        seen.push(type + ':' + payload + ':' + extraStr);
        return true;
      };
      globalThis.__bnHostListeners['push'] = [function(p) {
        console.log('bnHost=' + (p && p.msg));
      }];
      globalThis.__bakeHostEvent = function(name, parsed) {
        console.log('bakeHost=' + name + ':' + (parsed && parsed.msg));
      };
      native.AsyncMod.asyncOp('a').then(function(res) {
        console.log('resolved=' + res.val);
      });
      native.AsyncMod.asyncOp('b').catch(function(err) {
        console.log('rejected=' + err.message);
      });
      native.AsyncMod.asyncOp('c').catch(function(err) {
        console.log('coded=' + err.code + ' ' + err.message);
      });
      globalThis.__dumpSeen = function() { console.log('seen=' + seen.join(',')); };
    "#;
    rt.eval_bundle(js, "events_test.js").expect("eval");

    // 1. Dispatch arbitrary event types with numeric & typed JsiValue payloads (zero JSON)
    for (ty, num, ex) in [
        ("pointerdown", 1.0, Some(JsiValue::Object(vec![("x".to_owned(), JsiValue::Number(10.0))]))),
        ("pointermove", 2.0, Some(JsiValue::Object(vec![("x".to_owned(), JsiValue::Number(20.0))]))),
        ("pointerup", 3.0, Some(JsiValue::Object(vec![("x".to_owned(), JsiValue::Number(20.0))]))),
        ("input", 0.0, Some(JsiValue::String("hello".to_owned()))),
        ("keydown", 13.0, Some(JsiValue::String("Enter".to_owned()))),
        ("transitionend", 200.0, Some(JsiValue::String("opacity".to_owned()))),
        ("animationend", 1000.0, Some(JsiValue::String("spin".to_owned()))),
    ] {
        assert!(rt.dispatch_event(node, ty, num, ex.as_ref()), "event {ty} handled");
    }
    rt.eval_bundle(b"__dumpSeen();", "dump.js").expect("dump");
    assert!(env.logs.iter().any(|l| l.contains("pointerdown:1:x=10")
        && l.contains("transitionend:200:opacity")
        && l.contains("animationend:1000:spin")));

    // 2. Dispatch host event -> calls BOTH __bnHostEvent and __bakeHostEvent with direct object (zero JSON)
    rt.dispatch_host_event(
        "push",
        &JsiValue::Object(vec![("msg".to_owned(), JsiValue::String("hi".to_owned()))]),
    );
    assert!(env.logs.contains(&"bnHost=hi".to_owned()));
    assert!(env.logs.contains(&"bakeHost=push:hi".to_owned()));

    // 3. Settle async promises (resolve + reject) via bake_jsi_settle_promise
    assert_eq!(env.pending_promises.len(), 3);
    rt.settle_promise(
        env.pending_promises[0],
        Ok(&JsiValue::Object(vec![("val".to_owned(), JsiValue::Number(42.0))])),
    );
    rt.settle_promise(env.pending_promises[1], Err("boom"));
    rt.settle_promise(env.pending_promises[2], Err("E_ARGUMENT: missing text"));
    assert!(env.logs.contains(&"coded=E_ARGUMENT missing text".to_owned()));
    assert!(env.logs.contains(&"resolved=42".to_owned()));
    assert!(env.logs.contains(&"rejected=boom".to_owned()));

    drop(rt);
}

#[test]
fn late_module_completion_cannot_settle_a_reloaded_runtime() {
    let mut env = TestEnv::default();
    let (host, jsi_env) = make_hosts(&mut env);
    let mut doc = Doc::new(host, 1 as *mut c_void);
    let doc_ptr: *mut Doc = &mut *doc;
    let load = || {
        let rt = unsafe { BakeRuntime::new(doc_ptr, &jsi_env, 390.0, 844.0, 2.0) };
        rt.eval_bundle(b"native.AsyncMod.asyncOp().then(v => console.log(v))", "async.js").unwrap();
        rt
    };
    drop(load());
    let rt = load();
    let [old, current] = env.pending_promises[..] else { panic!("expected two module calls") };
    rt.settle_promise(old, Ok(&JsiValue::from("stale")));
    rt.settle_promise(current, Ok(&JsiValue::from("fresh")));
    assert_eq!(env.logs, ["fresh"]);
}

#[test]
fn hermes_computed_style_and_bake_measure_text() {
    let mut env = TestEnv::default();
    let (host, jsi_env) = make_hosts(&mut env);
    let mut doc = Doc::new(host, 1 as *mut c_void);
    let doc_ptr: *mut Doc = &mut *doc;
    let rt = unsafe { BakeRuntime::new(doc_ptr, &jsi_env, 390.0, 844.0, 2.0) };

    let js = br#"
      __bn.stylesheet(':root { --theme-accent: #2563eb; } .box { display: flex; padding-top: 12px; }');
      var n = __bn.create(11); // div
      __bn.className(n, 'box');
      __bn.insert(__bn.root(), n, null);
      __bn.commit();

      var accent = __bn.computedStyle(n, '--theme-accent');
      var pt = __bn.computedStyle(n, 'paddingTop');
      var disp = __bn.computedStyle(n, 'display');
      if (accent !== '#2563eb') throw new Error('expected --theme-accent=#2563eb, got ' + accent);
      if (pt !== '12px') throw new Error('expected paddingTop=12px, got ' + pt);
      if (disp !== 'flex') throw new Error('expected display=flex, got ' + disp);

      var w1 = globalThis.__bakeMeasureText('600 15px system-ui', 'Hello');
      var w2 = globalThis.__bakeMeasureText('italic bold 30px/36px "Inter", sans-serif', 'Hello');
      var w0 = globalThis.__bakeMeasureText('16px Inter', '');
      if (typeof w1 !== 'number' || !(w1 > 0)) throw new Error('bad w1: ' + w1);
      if (typeof w2 !== 'number' || !(w2 > w1)) throw new Error('expected w2 > w1: ' + w2 + ' vs ' + w1);
      if (w0 !== 0) throw new Error('expected empty width 0, got ' + w0);

      var badFonts = ['Inter 16px', '16px', '', 'var(--font)', 'inherit', '16px Inter; color: red'];
      for (var i = 0; i < badFonts.length; i++) {
        var threw = false;
        try { globalThis.__bakeMeasureText(badFonts[i], 'abc'); } catch (_) { threw = true; }
        if (!threw) throw new Error('expected invalid font to throw: ' + badFonts[i]);
      }
      console.log('jsi-rc8-rc14-ok');
    "#;
    rt.eval_bundle(js, "rc8_rc14.js").expect("rc8/rc14 js runs cleanly");
    assert!(env.logs.contains(&"jsi-rc8-rc14-ok".to_owned()));
    drop(rt);
}

#[test]
fn console_formats_objects_arrays_and_errors_for_the_terminal() {
    let mut env = TestEnv::default();
    let (host, jsi_env) = make_hosts(&mut env);
    let mut doc = Doc::new(host, 1 as *mut c_void);
    let doc_ptr: *mut Doc = &mut *doc;
    let rt = unsafe { BakeRuntime::new(doc_ptr, &jsi_env, 390.0, 844.0, 2.0) };

    let js = br#"
      console.log('worker reply', { digest: 'ab12', rounds: 3 });
      console.log([1, 'x', [2, [3, [4]]]]);
      var c = { name: 'c' }; c.self = c;
      console.warn(c);
      console.info(new Map([['k', 1]]), new Set([true]));
      console.log({ get g() { throw new Error('getter ran'); } });
      console.log('plain', 1234567, 0.1, -0, 10n, null, undefined, true);
      console.error(new Error('boom'));
      console.log('URL', new URL('https://bake.dev/a?b=1'), new URLSearchParams('a=1&a=2'));
    "#;
    rt.eval_bundle(js, "console_format.js").expect("console js runs cleanly");
    let logs = &env.logs;
    let expected = [
        "worker reply { digest: 'ab12', rounds: 3 }",
        "[ 1, 'x', [ 2, [ 3, [Array] ] ] ]",
        "{ name: 'c', self: [Circular] }",
        "Map(1) { 'k' => 1 } Set(1) { true }",
        "{ g: [Getter] }",
        "plain 1234567 0.1 -0 10n null undefined true",
        "URL URL { href: 'https://bake.dev/a?b=1' } URLSearchParams { 'a' => '1', 'a' => '2' }",
    ];
    for line in expected {
        assert!(logs.iter().any(|l| l == line), "missing {line:?} in {logs:?}");
    }
    assert!(
        logs.iter().any(|l| l.starts_with("Error: boom\n") && l.contains("console_format.js")),
        "expected the error's stack in {logs:?}"
    );
    assert!(!logs.iter().any(|l| l.contains("[object Object]")), "{logs:?}");
    drop(rt);
}

#[test]
fn hermes_dispatch_event_prevent_default_bitmask() {
    let mut env = TestEnv::default();
    let (host, jsi_env) = make_hosts(&mut env);
    let mut doc = Doc::new(host, 1 as *mut c_void);
    let doc_ptr: *mut Doc = &mut *doc;
    let node = unsafe { doc.create_node(Tag::View) };
    let rt = unsafe { BakeRuntime::new(doc_ptr, &jsi_env, 390.0, 844.0, 2.0) };

    let js = br#"
      globalThis.__bnDispatch = function(key, type, payload, extra) {
        if (type === 'unhandled') return 0;
        if (type === 'handled') return 1;
        if (type === 'prevented') return 2;
        if (type === 'both') return 3;
        if (type === 'legacy_true') return true;
        if (type === 'legacy_false') return false;
        return undefined;
      };
    "#;
    rt.eval_bundle(js, "bitmask_test.js").expect("eval");

    assert_eq!(rt.dispatch_event_flags(node, "unhandled", 0.0, None), 0);
    assert!(!rt.dispatch_event(node, "unhandled", 0.0, None));

    assert_eq!(rt.dispatch_event_flags(node, "handled", 0.0, None), 1);
    assert!(rt.dispatch_event(node, "handled", 0.0, None));

    assert_eq!(rt.dispatch_event_flags(node, "prevented", 0.0, None), 2);
    assert!(rt.dispatch_event(node, "prevented", 0.0, None));

    assert_eq!(rt.dispatch_event_flags(node, "both", 0.0, None), 3);
    assert!(rt.dispatch_event(node, "both", 0.0, None));

    assert_eq!(rt.dispatch_event_flags(node, "legacy_true", 0.0, None), 1);
    assert!(rt.dispatch_event(node, "legacy_true", 0.0, None));

    assert_eq!(rt.dispatch_event_flags(node, "legacy_false", 0.0, None), 0);
    assert!(!rt.dispatch_event(node, "legacy_false", 0.0, None));

    assert_eq!(rt.dispatch_event_flags(node, "other", 0.0, None), 0);
    assert!(!rt.dispatch_event(node, "other", 0.0, None));

    drop(rt);
}

#[test]
fn hermes_jsi_spec_compliance_timers_crypto_abort_url_and_binary_stream() {
    let mut env = TestEnv::default();
    let (host, jsi_env) = make_hosts(&mut env);
    let mut doc = Doc::new(host, 1 as *mut c_void);
    let doc_ptr: *mut Doc = &mut *doc;
    let rt = unsafe { BakeRuntime::new(doc_ptr, &jsi_env, 390.0, 844.0, 2.0) };

    let js = br#"
      function assertEq(a, b, msg) {
        if (a !== b) throw new Error((msg || 'assertEq') + ': got ' + JSON.stringify(a) + ', want ' + JSON.stringify(b));
      }
      function assertThrows(fn, check, msg) {
        var threw = false;
        try { fn(); } catch (e) {
          threw = true;
          if (!check(e)) throw new Error((msg || 'assertThrows') + ': unexpected error ' + e.name + ': ' + e.message);
        }
        if (!threw) throw new Error((msg || 'assertThrows') + ': did not throw');
      }

      // 1. setTimeout & setInterval variadic arguments
      var timerHits = [];
      var t1 = setTimeout(function(a, b, c) { timerHits.push([a, b, c]); }, 10, 'hello', 42, true);
      var t2 = setInterval(function(tag, n) { timerHits.push([tag, n]); }, 5, 'tick', 7);

      // 2. crypto WebIDL checks & prototype
      assertEq(Object.prototype.toString.call(crypto), '[object Crypto]', 'crypto tag');
      var detachedGet = crypto.getRandomValues;
      var detachedUuid = crypto.randomUUID;
      assertThrows(function() { detachedGet(new Uint8Array(1)); }, function(e) { return e instanceof TypeError && e.message === 'Illegal invocation'; }, 'detached getRandomValues');
      assertThrows(function() { detachedUuid(); }, function(e) { return e instanceof TypeError && e.message === 'Illegal invocation'; }, 'detached randomUUID');
      assertThrows(function() { crypto.getRandomValues(); }, function(e) { return e instanceof TypeError; }, 'missing arg');
      assertThrows(function() { crypto.getRandomValues([1, 2]); }, function(e) { return e instanceof TypeError; }, 'non-view');
      assertThrows(function() { crypto.getRandomValues(new Float32Array(2)); }, function(e) { return e instanceof DOMException && e.name === 'TypeMismatchError' && e.code === 17; }, 'Float32Array');
      assertThrows(function() { crypto.getRandomValues(new DataView(new ArrayBuffer(4))); }, function(e) { return e instanceof DOMException && e.name === 'TypeMismatchError' && e.code === 17; }, 'DataView');
      assertThrows(function() { crypto.getRandomValues(new Uint8Array(65537)); }, function(e) { return e instanceof DOMException && e.name === 'QuotaExceededError' && e.code === 22; }, 'QuotaExceededError');
      // 65536 exact limit succeeds and subarray fills only its slice
      crypto.getRandomValues(new Uint8Array(65536));
      var full = new Uint8Array(16);
      crypto.getRandomValues(full.subarray(4, 12));
      assertEq(full[0] + full[1] + full[2] + full[3] + full[12] + full[13] + full[14] + full[15], 0, 'subarray isolation');

      // 3. DOMException + full AbortSignal / AbortController
      var ac = new AbortController();
      assertEq(Object.prototype.toString.call(ac), '[object AbortController]', 'AC tag');
      assertEq(Object.prototype.toString.call(ac.signal), '[object AbortSignal]', 'AS tag');
      var onAbortHit = 0;
      ac.signal.onabort = function() { onAbortHit++; };
      var merged = AbortSignal.any([ac.signal]);
      ac.abort();
      assertEq(ac.signal.aborted, true, 'aborted');
      assertEq(ac.signal.reason instanceof DOMException, true, 'AbortError DOMException');
      assertEq(ac.signal.reason.name, 'AbortError', 'AbortError name');
      assertEq(ac.signal.reason.code, 20, 'AbortError code');
      assertEq(onAbortHit, 1, 'onabort fired');
      assertEq(merged.aborted, true, 'AbortSignal.any propagated');
      assertThrows(function() { ac.signal.throwIfAborted(); }, function(e) { return e === ac.signal.reason; }, 'throwIfAborted');

      // 4. Rust url-backed URL & URLSearchParams (including IDNA / Punycode & live searchParams sync)
      var idna = new URL('https://\ud55c\uad6d.kr/\uacbd\ub85c?a=1 2#top');
      assertEq(Object.prototype.toString.call(idna), '[object URL]', 'URL tag');
      assertEq(idna.hostname, 'xn--3e0b707e.kr', 'IDNA punycode');
      assertEq(idna.origin, 'https://xn--3e0b707e.kr', 'IDNA origin');
      assertEq(idna.searchParams.get('a'), '1 2', 'searchParams decode');
      idna.searchParams.set('b', 'x+y');
      assertEq(idna.search, '?a=1+2&b=x%2By', 'searchParams -> url.search sync');
      idna.search = '?k=v&k=v2';
      assertEq(idna.searchParams.getAll('k').join(','), 'v,v2', 'url.search -> searchParams sync');
      assertEq(URL.canParse('https://example.com'), true, 'canParse true');
      assertEq(URL.canParse('not a url'), false, 'canParse false');
      assertEq(URL.parse('not a url'), null, 'parse null');

      var custom = new URL('codex-relay://pair?serverUrl=http%3A%2F%2F192.168.1.42%3A9090');
      assertEq(custom.protocol, 'codex-relay:', 'custom protocol');
      assertEq(custom.hostname, 'pair', 'custom hostname');
      assertEq(custom.searchParams.get('serverUrl'), 'http://192.168.1.42:9090', 'custom param');

      var rel = new URL('../d?e#f', 'https://a.b/x/y/z');
      assertEq(rel.href, 'https://a.b/x/d?e#f', 'relative resolve');
      var hexIp = new URL('http://0x7f.1/');
      assertEq(hexIp.href, 'http://127.0.0.1/', 'IPv4 hex');

      // 5. Binary stream chunk receiver
      var receivedChunks = [];
      globalThis.__bnStreamChunk = function(id, u8) {
        receivedChunks.push({ id: id, isU8: u8 instanceof Uint8Array, bytes: Array.from(u8) });
      };

      globalThis.__checkResults = function() {
        console.log('timers=' + JSON.stringify(timerHits));
        console.log('chunks=' + JSON.stringify(receivedChunks));
      };
    "#;
    rt.eval_bundle(js, "jsi_spec_test.js")
        .expect("jsi_spec_test runs cleanly");

    // Fire timeout (once) and interval (twice) with variadic args
    assert_eq!(env.pending_timers.len(), 2);
    let t1 = env.pending_timers[0];
    let t2 = env.pending_timers[1];
    rt.fire_timer(t1);
    rt.fire_timer(t2);
    rt.fire_timer(t2);

    // Deliver raw binary stream chunk containing NUL and non-UTF-8 bytes (0x00, 0xff, 0xfe)
    let raw_bytes: [u8; 5] = [0x00, 0x41, 0xff, 0xfe, 0x7f];
    assert!(rt.dispatch_stream_chunk(9, &raw_bytes));

    rt.eval_bundle(b"globalThis.__checkResults();", "check.js")
        .expect("checkResults");

    assert!(
        env.logs
            .iter()
            .any(|l| l == r#"timers=[["hello",42,true],["tick",7],["tick",7]]"#),
        "unexpected timer logs: {:?}",
        env.logs
    );
    assert!(
        env.logs
            .iter()
            .any(|l| l == r#"chunks=[{"id":9,"isU8":true,"bytes":[0,65,255,254,127]}]"#),
        "unexpected chunk logs: {:?}",
        env.logs
    );

    drop(rt);
}

#[test]
fn hermes_zero_json_jsi_boundaries_work_with_json_poisoned() {
    let mut env = TestEnv::default();
    let (host, jsi_env) = make_hosts(&mut env);
    let mut doc = Doc::new(host, 1 as *mut c_void);
    let doc_ptr: *mut Doc = &mut *doc;
    let rt = unsafe { BakeRuntime::new(doc_ptr, &jsi_env, 390.0, 844.0, 2.0) };

    // Poison JSON.stringify and JSON.parse to prove no JSI boundary touches JSON.
    let poison_js = br#"
      var _origJson = globalThis.JSON;
      globalThis.JSON = {
        stringify: function() { throw new Error('JSON.stringify must not be called across JSI'); },
        parse: function() { throw new Error('JSON.parse must not be called across JSI'); }
      };
    "#;
    rt.eval_bundle(poison_js, "poison.js").expect("poison json");

    // 1. set_screen_params & set_global with JSON poisoned
    rt.set_screen_params(Some(&JsiValue::Object(vec![
        ("route".to_owned(), JsiValue::String("thread".to_owned())),
        ("id".to_owned(), JsiValue::String("42".to_owned())),
    ])));
    rt.set_global(
        "__bakeInitialProps",
        &JsiValue::Object(vec![("title".to_owned(), JsiValue::String("Direct".to_owned()))]),
    );

    let js = br#"
      if (globalThis.__bnScreenParams.route !== 'thread' || globalThis.__bnScreenParams.id !== '42') {
        throw new Error('bad screen params');
      }
      if (!globalThis.__bakeInitialProps || globalThis.__bakeInitialProps.title !== 'Direct') {
        throw new Error('bad set_global initialProps');
      }
      globalThis.__bnDispatch = function(key, type, payload, extra) {
        if (type === 'pointerdown' && extra && typeof extra === 'object' && extra.clientX === 123 && extra.pointerType === 'mouse') {
          console.log('domEvt=' + extra.clientX + ':' + extra.pointerType);
          return 1;
        }
        return 0;
      };

      // 2. Module call with nested object/array/primitives
      var nested = { a: [1, true, null, 'hi'], b: { nested: 3.5 } };
      var echoed = native.TestMod.echoValue(nested);
      if (!echoed || echoed.a[0] !== 1 || echoed.a[1] !== true || echoed.a[2] !== null || echoed.a[3] !== 'hi' || echoed.b.nested !== 3.5) {
        throw new Error('nested value round-trip mismatch');
      }

      // 3. Binary Uint8Array round-trip (zero base64, zero JSON)
      var raw = new Uint8Array([0x00, 0x11, 0xfe, 0xff]);
      var rev = native.TestMod.echoBytes(raw);
      if (!(rev instanceof Uint8Array) || rev.length !== 4 || rev[0] !== 0xff || rev[1] !== 0xfe || rev[2] !== 0x11 || rev[3] !== 0x00) {
        throw new Error('binary Uint8Array round-trip mismatch');
      }

      // 4. >16KB string return (previously truncated at 8KB stack buffer)
      var big = 'x'.repeat(20000);
      var bigOut = native.TestMod.echoLarge(big);
      if (bigOut.length !== 20005 || bigOut.slice(0, 5) !== 'echo:') {
        throw new Error('large string truncated: ' + bigOut.length);
      }

      // 5. View command with structured args
      var vNode = __bn.create(0);
      var cmdRes = native.$views.Video.seek(vNode, 12.5, { accurate: true });
      if (cmdRes !== 'played') throw new Error('bad view cmd: ' + cmdRes);

      // 6. JS-originated invokeHostEvent passes live object directly (same reference, zero JSON)
      var liveObj = { tag: 'live' };
      var receivedSameRef = false;
      globalThis.__bnHostListeners['local'] = [function(p) {
        receivedSameRef = (p === liveObj);
      }];
      __bn.invokeHostEvent('local', liveObj);
      if (!receivedSameRef) throw new Error('invokeHostEvent did not preserve live JS reference');

      // 7. Native host event & async promise & fetch headers
      globalThis.__bnHostListeners['nativeEvt'] = [function(p) {
        console.log('nativeEvt=' + p.k + ':' + p.n);
      }];
      native.AsyncMod.asyncOp({ step: 1 }).then(function(res) {
        console.log('settled=' + res.ok + ':' + res.count);
      });
      fetch('https://example.test/hdr', { headers: { 'x-token': 'abc' } }).then(function(r) {
        console.log('hdr=' + r.headers['x-resp']);
      });
      console.log('zero-json-sync-ok');
    "#;
    rt.eval_bundle(js, "zero_json.js").expect("zero_json.js succeeds with JSON poisoned");

    // Verify fetch received structured headers directly
    assert_eq!(env.pending_fetches.len(), 1);
    assert_eq!(
        env.pending_fetches[0].3.get("x-token").and_then(|v| v.as_str()),
        Some("abc")
    );
    rt.settle_fetch(
        env.pending_fetches[0].0,
        200,
        &JsiValue::Object(vec![("x-resp".to_owned(), JsiValue::String("direct".to_owned()))]),
        "ok",
        None,
    );

    rt.dispatch_host_event(
        "nativeEvt",
        &JsiValue::Object(vec![
            ("k".to_owned(), JsiValue::String("ok".to_owned())),
            ("n".to_owned(), JsiValue::Number(99.0)),
        ]),
    );

    assert_eq!(env.pending_promises.len(), 1);
    rt.settle_promise(
        env.pending_promises[0],
        Ok(&JsiValue::Object(vec![
            ("ok".to_owned(), JsiValue::Bool(true)),
            ("count".to_owned(), JsiValue::Number(7.0)),
        ])),
    );

    rt.dispatch_event(
        doc.root,
        "pointerdown",
        1.0,
        Some(&JsiValue::Object(vec![
            ("clientX".to_owned(), JsiValue::Number(123.0)),
            ("pointerType".to_owned(), JsiValue::String("mouse".to_owned())),
        ])),
    );

    assert!(env.logs.contains(&"zero-json-sync-ok".to_owned()));
    assert!(env.logs.contains(&"domEvt=123:mouse".to_owned()));
    assert!(env.logs.contains(&"hdr=direct".to_owned()));
    assert!(env.logs.contains(&"nativeEvt=ok:99".to_owned()));
    assert!(env.logs.contains(&"settled=true:7".to_owned()));

    drop(rt);
}

#[test]
fn hermes_eval_chunk_lazy_idempotent_fail_closed_and_buffer_release() {
    use std::ffi::CStr;
    use std::sync::atomic::{AtomicUsize, Ordering};

    struct ChunkCtx {
        load_calls: usize,
        released: AtomicUsize,
        logs: Vec<String>,
    }

    unsafe extern "C" fn release_chunk(release_ctx: *mut c_void, ptr: *const u8, len: usize) {
        if !release_ctx.is_null() {
            let counter = &*(release_ctx as *const AtomicUsize);
            counter.fetch_add(1, Ordering::SeqCst);
        }
        if !ptr.is_null() && len > 0 {
            let _ = Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr as *mut u8, len));
        }
    }

    unsafe extern "C" fn load_chunk(
        ctx: *mut c_void,
        chunk_id: *const std::ffi::c_char,
        out_ptr: *mut *const u8,
        out_len: *mut usize,
        out_release: *mut Option<unsafe extern "C" fn(*mut c_void, *const u8, usize)>,
        out_release_ctx: *mut *mut c_void,
        err_buf: *mut std::ffi::c_char,
        err_cap: usize,
    ) -> std::ffi::c_int {
        let st = &mut *(ctx as *mut ChunkCtx);
        st.load_calls += 1;
        let id = CStr::from_ptr(chunk_id).to_string_lossy();
        let src: Option<&[u8]> = match id.as_ref() {
            "chunks/feature.hbc" => Some(b"globalThis.__featureVal = (globalThis.__featureVal || 0) + 42;"),
            _ => None,
        };
        let Some(bytes) = src else {
            let msg = b"missing chunk\0";
            let n = msg.len().min(err_cap);
            std::ptr::copy_nonoverlapping(msg.as_ptr(), err_buf as *mut u8, n);
            return -1;
        };
        let boxed: Box<[u8]> = bytes.to_vec().into_boxed_slice();
        let len = boxed.len();
        *out_ptr = Box::into_raw(boxed) as *const u8;
        *out_len = len;
        *out_release = Some(release_chunk);
        *out_release_ctx = &st.released as *const AtomicUsize as *mut c_void;
        1
    }

    unsafe extern "C" fn log_cb(ctx: *mut c_void, _lvl: std::ffi::c_int, msg: *const std::ffi::c_char) {
        let st = &mut *(ctx as *mut ChunkCtx);
        st.logs.push(CStr::from_ptr(msg).to_string_lossy().into_owned());
    }

    let mut chunk_ctx = Box::new(ChunkCtx {
        load_calls: 0,
        released: AtomicUsize::new(0),
        logs: Vec::new(),
    });
    let ctx_ptr = &mut *chunk_ctx as *mut ChunkCtx as *mut c_void;

    let mut env = TestEnv::default();
    let (host, mut jsi_env) = make_hosts(&mut env);
    jsi_env.ctx = ctx_ptr;
    jsi_env.console_log = Some(log_cb);
    jsi_env.load_chunk = Some(load_chunk);

    let mut doc = Doc::new(host, 1 as *mut c_void);
    // Insert a baked child before booting Hermes to test __bn.hasBakedTree().
    unsafe {
        let child = doc.create_node(Tag::View);
        doc.insert_node(doc.root, child, std::ptr::null_mut());
        doc.commit(390.0, 844.0);
    }
    let doc_ptr: *mut Doc = &mut *doc;
    let rt = unsafe { BakeRuntime::new(doc_ptr, &jsi_env, 390.0, 844.0, 2.0) };

    let boot_js = br#"
      if (__bn.hasBakedTree() !== true) throw new Error('expected hasBakedTree() === true');
      // Direct O(1) bakedNodeIndex / bakedNode lookup mutates baked node without takeHydrationTree().
      var bNode = __bn.bakedNode(0);
      if (!bNode) throw new Error('expected bakedNode(0)');
      var bIdx = __bn.bakedNodeIndex(__bn.key(bNode));
      if (bIdx !== 0) throw new Error('expected bakedNodeIndex === 0, got ' + bIdx);
      __bn.text(bNode, 'DirectQrlPatch');
      __bn.commit();
      if (__bn.bakedNode(999) !== null) throw new Error('out-of-range bakedNode must return null');
      // Path traversal and malformed IDs must fail closed before reaching host.
      var bad = ['', '../escape.hbc', '/abs.hbc', 'chunks\\win.hbc', 'chunks//dup.hbc', 'chunks/./dot.hbc'];
      for (var i = 0; i < bad.length; i++) {
        var threw = false;
        try { __bn.evalChunk(bad[i]); } catch (_) { threw = true; }
        if (!threw) throw new Error('expected invalid chunkId to fail closed: ' + bad[i]);
      }
      // First load evaluates chunk; second call is idempotent no-op.
      if (__bn.evalChunk('chunks/feature.hbc') !== true) throw new Error('first evalChunk failed');
      if (__bn.evalChunk('chunks/feature.hbc') !== true) throw new Error('second evalChunk failed');
      if (globalThis.__featureVal !== 42) throw new Error('expected 42, got ' + globalThis.__featureVal);
      // Taking hydration tree clears hasBakedTree() and bakedNode() safely (no double-release).
      var h = __bn.takeHydrationTree();
      if (!h || h.children.length !== 1) throw new Error('expected 1 baked child');
      if (__bn.hasBakedTree() !== false) throw new Error('expected hasBakedTree() === false after takeHydrationTree');
      if (__bn.bakedNode(0) !== null) throw new Error('expected bakedNode(0) === null after takeHydrationTree');
      console.log('lazy-chunk-jsi-ok');
    "#;
    rt.eval_bundle(boot_js, "boot.js").expect("boot js");
    assert!(chunk_ctx.logs.contains(&"lazy-chunk-jsi-ok".to_owned()));
    assert_eq!(chunk_ctx.load_calls, 1, "idempotent chunk eval + fail-closed invalid IDs must invoke host exactly once");

    drop(rt);
    assert_eq!(
        chunk_ctx.released.load(Ordering::SeqCst),
        1,
        "chunk buffer release callback must fire once Hermes drops the runtime"
    );
}
