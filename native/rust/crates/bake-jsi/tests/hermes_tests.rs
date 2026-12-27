#![allow(unsafe_op_in_unsafe_fn)]

use std::ffi::{c_char, c_int, c_void, CStr};

use bake_core::baked::{encode_baked_from_doc, load_baked};
use bake_core::doc::{CommitStats, Doc};
use bake_core::style_keys::{StyleKey, HANDLER_PRESS, UNIT_POINT};
use bake_core::tags::Tag;
use bake_host::MockHostConfig;
use bake_jsi::{BakeJsiValueRaw, BakeRuntime, JsiEnvC, JsiValue};

#[derive(Default)]
struct TestEnv {
    logs: Vec<String>,
    pending_timers: Vec<u32>,
    timer_delays: Vec<(u32, f64)>,
    cancelled_timers: Vec<u32>,
    pending_rafs: Vec<u32>,
    pending_fetches: Vec<(u32, String, String, JsiValue)>,
    pending_promises: Vec<u32>,
    module_calls: Vec<(String, String, JsiValue)>,
    view_cmds: Vec<(String, String, JsiValue)>,
    commit_events: Vec<CommitStats>,
    now: f64,
}

unsafe extern "C" fn j_schedule_timeout(ctx: *mut c_void, id: u32, delay: f64, _rep: u8) {
    let e = &mut *(ctx as *mut TestEnv);
    e.pending_timers.push(id);
    e.timer_delays.push((id, delay));
}

unsafe extern "C" fn j_cancel_timeout(ctx: *mut c_void, id: u32) {
    let e = &mut *(ctx as *mut TestEnv);
    e.cancelled_timers.push(id);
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

unsafe extern "C" fn j_on_commit(ctx: *mut c_void, stats: CommitStats) {
    let e = &mut *(ctx as *mut TestEnv);
    e.commit_events.push(stats);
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

fn make_jsi_env(env: &mut TestEnv) -> JsiEnvC {
    let ptr = env as *mut TestEnv as *mut c_void;
    JsiEnvC {
        ctx: ptr,
        schedule_timeout: Some(j_schedule_timeout),
        cancel_timeout: Some(j_cancel_timeout),
        request_raf: Some(j_request_raf),
        now_ms: Some(j_now_ms),
        console_log: Some(j_console_log),
        fetch_start: Some(j_fetch_start),
        invoke_module: Some(j_invoke_module),
        invoke_view_command: Some(j_invoke_view_command),
        platform_os: c"macos".as_ptr(),
        ..Default::default()
    }
}

#[test]
fn only_the_matching_touch_can_take_a_relay_click() {
    let mut env = TestEnv::default();
    let jsi_env = make_jsi_env(&mut env);
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let rt = unsafe { BakeRuntime::new(&mut *doc, &jsi_env, 320., 480., 1.) };
    rt.eval_bundle(br#"
        var b = __bn, row = b.create(0), badge = b.create(0);
        b.stylesheet("body { margin:0 }");
        b.attr(row, "style", "width:120px;height:80px");
        b.attr(badge, "style", "position:relative;width:40px;height:40px");
        b.handlers(row, 1); b.insert(row, badge, null); b.insert(b.root(), row, null);
        globalThis.__bnDispatch = function(key, type, value) {
          if (type !== "press") return false;
          console.log((key === b.key(row) ? "row" : key === b.key(badge) ? "badge" : "other") + ":" + value);
          return true;
        };
        b.commit();
    "#, "relay.js").unwrap();
    unsafe {
        let badge = doc.hit_test(39., 20.);
        assert!(!badge.is_null() && (*badge).applied.lifted.is_some());
        assert_eq!(doc.hit_test(41., 20.), (*badge).parent);
        // A touch that ends without dispatching a click, then an accessibility action.
        doc.touch_step(39., 20., 1, 0, 100);
        doc.touch_step(41., 20., 4, 0, 110);
        assert!(rt.dispatch_event(badge, "press", 0., None));
        assert_eq!(env.logs, ["badge:0"]);
        // A delayed earlier tap, a genuine crossing and a repeat. Only one click reaches the row.
        doc.touch_step(39., 20., 1, 0, 200);
        doc.touch_step(41., 20., 4, 0, 210);
        assert!(!rt.dispatch_event(badge, "press", -101., None));
        assert!(rt.dispatch_event(badge, "press", -201., None));
        assert!(!rt.dispatch_event(badge, "press", -201., None));
        doc.touch_step(39., 20., 1, 0, 300);
        doc.touch_step(0., 0., 0, 0, 310);
        assert!(!rt.dispatch_event(badge, "press", -301., None));
        assert_eq!(env.logs, ["badge:0", "row:0"]);
    }
}

#[test]
fn hermes_baked_hydration_zero_views_created_and_event_dispatch() {
    assert_eq!(BakeRuntime::bytecode_version(), 100);

    // 1. Build a baked first-frame snapshot
    let mut baker_doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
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
    let jsi_env = make_jsi_env(&mut env);
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    load_baked(&mut doc, &baked, Some(0x1234)).expect("baked load succeeds");
    unsafe { doc.commit(390.0, 844.0) };
    assert_eq!(doc.host.views_created, 2);
    let views_before_hermes = doc.host.views_created;

    // 3. Boot Hermes, take hydration tree, adopt with viewsCreatedOnAdopt == 0!
    let doc_ptr: *mut Doc<MockHostConfig> = &mut *doc;
    let rt = unsafe { BakeRuntime::new(doc_ptr, &jsi_env, 390.0, 844.0, 2.0) };
    let js = br#"
      var tree = __bn.takeHydrationTree();
      if (!tree || tree.children.length !== 1) throw new Error('bad hydration tree');
      if (__bn.takeHydrationTree() !== null) throw new Error('second call must return null');
      if (tree.children[0].text !== undefined) throw new Error('container should omit text');
      if (tree.children[0].children[0].text !== 'Count: 0') {
        throw new Error('expected baked text Count: 0, got ' + JSON.stringify(tree.children[0].children[0].text));
      }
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
        doc.host.views_created - views_before_hermes,
        0,
        "viewsCreatedOnAdopt MUST be 0"
    );

    // 4. Dispatch press event -> updates fixed-box text with layoutMs == 0!
    let container_node = unsafe { (&(*doc.root).children)[0] };
    assert!(rt.dispatch_event(container_node, "press", 0.0, None));
    assert_eq!(doc.host.calls.iter().rev().find_map(|call| match call {
        bake_host::HostCall::SetText { runs, .. } => Some(runs.runs[0].text.as_str()),
        _ => None,
    }), Some("Count: 1"));
    assert_eq!(env.logs.last().map(|s| s.as_str()), Some("layoutMs=0"));
    assert_eq!(doc.host.views_created, views_before_hermes);

    drop(rt);
}

#[test]
fn hermes_hydration_tree_includes_utf8_baked_text_and_omits_empty() {
    let mut env = TestEnv::default();
    let jsi_env = make_jsi_env(&mut env);
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    unsafe {
        let box_node = doc.create_node(Tag::View);
        let empty_txt = doc.create_node(Tag::Text);
        doc.set_text(empty_txt, "");
        let utf8_txt = doc.create_node(Tag::Text);
        doc.set_text(utf8_txt, "Hello 안녕 🍞");
        doc.insert_node(box_node, empty_txt, std::ptr::null_mut());
        doc.insert_node(box_node, utf8_txt, std::ptr::null_mut());
        doc.insert_node(doc.root, box_node, std::ptr::null_mut());
        let rt = BakeRuntime::new(&mut *doc, &jsi_env, 390.0, 844.0, 2.0);
        rt.eval_bundle(
            r#"
              var tree = __bn.takeHydrationTree();
              var root = tree.children[0];
              if (root.text !== undefined) throw new Error('expected undefined text on View');
              if (root.children[0].text !== undefined) throw new Error('expected undefined text on empty Text');
              if (root.children[1].text !== 'Hello 안녕 🍞') {
                throw new Error('unexpected UTF-8 baked text: ' + JSON.stringify(root.children[1].text));
              }
            "#
            .as_bytes(),
            "hydration_text.js",
        )
        .expect("hydration UTF-8 text check passes");
    }
}

#[cfg(any(target_os = "windows", target_os = "macos"))]
#[test]
fn desktop_intl_is_lazy_retries_a_failed_load_and_is_absent_without_a_library() {
    let mut env = TestEnv::default();
    let jsi_env = make_jsi_env(&mut env);
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let rt = unsafe { BakeRuntime::new(&mut *doc, &jsi_env, 390.0, 844.0, 2.0) };
    // Plain macOS and Windows builds keep the dynamic Intl loader hook.
    let bundled = option_env!("BAKE_APP_INTL_DIR").is_some();
    rt.eval_bundle(
        br#"
          var originalNumberFormat = Intl.NumberFormat;
          __bnPrepareIntl('invalid-version', ['en'], ['PluralRules']);
          var logged = [];
          console.warn = function (text) { logged.push(text); };
          globalThis.installerFound = 0;
          for (var i = 0; i < 2; ++i) {
            var property = Object.getOwnPropertyDescriptor(Intl, 'PluralRules');
            if (!property) break;
            if (typeof property.get !== 'function') throw new Error('expected a lazy getter');
            var failure = '';
            try { Intl.PluralRules; } catch (error) { failure = String(error); }
            if (failure) globalThis.installerFound = Number(failure.includes('FormatJS version'));
          }
          if (!installerFound) {
            if (i !== 1 || 'PluralRules' in Intl || typeof Intl.PluralRules !== 'undefined')
              throw new Error('expected no PluralRules after the first read: ' + failure);
            if (logged.length !== 1 || !logged[0].includes('Rebuild the native host'))
              throw new Error('expected one line in the log: ' + logged);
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
    let jsi_env = make_jsi_env(&mut env);
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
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
    let jsi_env = make_jsi_env(&mut env);
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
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
    let jsi_env = make_jsi_env(&mut env);
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let doc_ptr: *mut Doc<MockHostConfig> = &mut *doc;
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

      if ('native' in globalThis) {
        throw new Error('global native property must not exist');
      }

      var modRes = __bn.invokeModule('Platform', 'info', []);
      if (!modRes || !modRes.ok || modRes.os !== 'macos') throw new Error('bad module result');

      var vNode = __bn.create(0);
      var cmdRes = __bn.invokeViewCommand(vNode, 'Video', 'play', []);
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

    // Keep one detached node reachable until runtime teardown.
    let leak_js = br#"
      (function() {
        for (var i = 0; i < 10000; i++) {
          var n = __bn.create(0);
          __bn.insert(__bn.root(), n, null);
          __bn.remove(__bn.root(), n);
          if (i === 0) {
            globalThis.kept = n;
            globalThis.keptKey = __bn.key(n);
          }
        }
      })();
      __bn.clear(__bn.root());
      __bn.commit();
    "#;
    rt.eval_bundle(leak_js, "leak.js").expect("leak js runs");

    // Hades queues NativeState destructors on a worker. The finalizer counter
    // advances before the release is queued, so observe reclamation at commit.
    use std::time::{Duration, Instant};
    let before = doc.live_nodes;
    let start = Instant::now();
    rt.collect_garbage();
    let at_return = rt.finalizer_stats().total_finalized;
    let mut first = None;
    loop {
        unsafe { doc.commit(400.0, 800.0) };
        if doc.live_nodes < before && first.is_none() {
            first = Some(start.elapsed());
        }
        if doc.live_nodes <= 2 || start.elapsed() >= Duration::from_secs(30) {
            break;
        }
        std::thread::sleep(Duration::from_millis(1));
    }
    let last = start.elapsed();
    let stats = rt.finalizer_stats();
    let report = format!(
        "Hades GC: finalized at return={at_return}, total={}, worker={}, \
         live before={before}, live now={}, first={first:?}, last={last:?}",
        stats.total_finalized, stats.other_thread_finalized, doc.live_nodes
    );
    eprintln!("{report}");
    assert_eq!(doc.live_nodes, 2, "expected only the root and kept node. {report}");
    assert!(stats.total_finalized > 0, "expected live Hades GC to finalize discarded nodes. {report}");

    rt.eval_bundle(
        b"if (__bn.key(kept) !== keptKey) throw Error('held node changed');",
        "kept.js",
    ).expect(&report);

    // Only dropping the runtime releases the node held by globalThis.kept.
    drop(rt);
    unsafe { doc.drain_release_queue() };
    assert_eq!(doc.live_nodes, 1, "all 10,000 discarded nodes must be freed. {report}");
}

#[test]
fn hermes_events_host_events_and_async_promise_settlement() {
    let mut env = TestEnv::default();
    let jsi_env = make_jsi_env(&mut env);
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let node = unsafe {
        let n = doc.create_node(Tag::View);
        doc.insert_node(doc.root, n, std::ptr::null_mut());
        doc.commit(390.0, 844.0);
        n
    };
    let doc_ptr: *mut Doc<MockHostConfig> = &mut *doc;
    let rt = unsafe { BakeRuntime::new(doc_ptr, &jsi_env, 390.0, 844.0, 2.0) };

    let js = br#"
      var seen = [];
      globalThis.__bnDispatch = function(key, type, payload, extra) {
        var extraStr = (extra && typeof extra === 'object') ? ('x=' + extra.x) : (extra || '');
        seen.push(type + ':' + payload + ':' + extraStr);
        if (type === 'pointermove') {
          console.log('history=' + new Float64Array(extra.coalesced.buffer).join(','));
        }
        return true;
      };
      globalThis.__bnHostListeners['push'] = [function(p) {
        console.log('bnHost=' + (p && p.msg));
      }];
      globalThis.__bakeHostEvent = function(name, parsed) {
        console.log('bakeHost=' + name + ':' + (parsed && parsed.msg));
      };
      __bn.invokeModule('AsyncMod', 'asyncOp', ['a']).then(function(res) {
        console.log('resolved=' + res.val);
      });
      __bn.invokeModule('AsyncMod', 'asyncOp', ['b']).catch(function(err) {
        console.log('rejected=' + err.message);
      });
      __bn.invokeModule('AsyncMod', 'asyncOp', ['c']).catch(function(err) {
        console.log('coded=' + err.code + ' ' + err.message);
      });
      globalThis.__dumpSeen = function() { console.log('seen=' + seen.join(',')); };
    "#;
    rt.eval_bundle(js, "events_test.js").expect("eval");

    // 1. Dispatch arbitrary event types with numeric & typed JsiValue payloads (zero JSON)
    let history = [1.25_f64, -2., 100.5, 5., 7., 108.75].into_iter().flat_map(f64::to_ne_bytes).collect();
    for (ty, num, ex) in [
        ("pointerdown", 1.0, Some(JsiValue::Object(vec![("x".to_owned(), JsiValue::Number(10.0))]))),
        ("pointermove", 2.0, Some(JsiValue::Object(vec![
            ("x".to_owned(), JsiValue::Number(20.0)),
            ("coalesced".to_owned(), JsiValue::Bytes(history)),
        ]))),
        ("pointerup", 3.0, Some(JsiValue::Object(vec![("x".to_owned(), JsiValue::Number(20.0))]))),
        ("input", 0.0, Some(JsiValue::String("hello".to_owned()))),
        ("keydown", 13.0, Some(JsiValue::String("Enter".to_owned()))),
        ("transitionend", 200.0, Some(JsiValue::String("opacity".to_owned()))),
        ("animationend", 1000.0, Some(JsiValue::String("spin".to_owned()))),
    ] {
        assert!(rt.dispatch_event(node, ty, num, ex.as_ref()), "event {ty} handled");
    }
    rt.eval_bundle(b"__dumpSeen();", "dump.js").expect("dump");
    assert!(env.logs.contains(&"history=1.25,-2,100.5,5,7,108.75".to_owned()));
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
    let jsi_env = make_jsi_env(&mut env);
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let doc_ptr: *mut Doc<MockHostConfig> = &mut *doc;
    let load = || {
        let rt = unsafe { BakeRuntime::new(doc_ptr, &jsi_env, 390.0, 844.0, 2.0) };
        rt.eval_bundle(b"__bn.invokeModule('AsyncMod', 'asyncOp', []).then(v => console.log(v))", "async.js").unwrap();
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
    let jsi_env = make_jsi_env(&mut env);
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let doc_ptr: *mut Doc<MockHostConfig> = &mut *doc;
    let rt = unsafe { BakeRuntime::new(doc_ptr, &jsi_env, 390.0, 844.0, 2.0) };

    let js = br#"
      __bn.stylesheet(':root { --theme-accent: #2563eb; } .box { display: flex; padding-top: 12px; }');
      var n = __bn.create(0); // View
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
    let jsi_env = make_jsi_env(&mut env);
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let doc_ptr: *mut Doc<MockHostConfig> = &mut *doc;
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
    let jsi_env = make_jsi_env(&mut env);
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let doc_ptr: *mut Doc<MockHostConfig> = &mut *doc;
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
    let jsi_env = make_jsi_env(&mut env);
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let doc_ptr: *mut Doc<MockHostConfig> = &mut *doc;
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
    let jsi_env = make_jsi_env(&mut env);
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let doc_ptr: *mut Doc<MockHostConfig> = &mut *doc;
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
      var echoed = __bn.invokeModule('TestMod', 'echoValue', [nested]);
      if (!echoed || echoed.a[0] !== 1 || echoed.a[1] !== true || echoed.a[2] !== null || echoed.a[3] !== 'hi' || echoed.b.nested !== 3.5) {
        throw new Error('nested value round-trip mismatch');
      }

      // 3. Binary Uint8Array round-trip (zero base64, zero JSON)
      var raw = new Uint8Array([0x00, 0x11, 0xfe, 0xff]);
      var rev = __bn.invokeModule('TestMod', 'echoBytes', [raw]);
      if (!(rev instanceof Uint8Array) || rev.length !== 4 || rev[0] !== 0xff || rev[1] !== 0xfe || rev[2] !== 0x11 || rev[3] !== 0x00) {
        throw new Error('binary Uint8Array round-trip mismatch');
      }

      // 4. >16KB string return (previously truncated at 8KB stack buffer)
      var big = 'x'.repeat(20000);
      var bigOut = __bn.invokeModule('TestMod', 'echoLarge', [big]);
      if (bigOut.length !== 20005 || bigOut.slice(0, 5) !== 'echo:') {
        throw new Error('large string truncated: ' + bigOut.length);
      }

      // 5. View command with structured args
      var vNode = __bn.create(0);
      var cmdRes = __bn.invokeViewCommand(vNode, 'Video', 'seek', [12.5, { accurate: true }]);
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
      __bn.invokeModule('AsyncMod', 'asyncOp', [{ step: 1 }]).then(function(res) {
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
    let mut jsi_env = make_jsi_env(&mut env);
    jsi_env.ctx = ctx_ptr;
    jsi_env.console_log = Some(log_cb);
    jsi_env.load_chunk = Some(load_chunk);

    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    // Insert a baked child before booting Hermes to test __bn.hasBakedTree().
    unsafe {
        let child = doc.create_node(Tag::View);
        doc.insert_node(doc.root, child, std::ptr::null_mut());
        doc.commit(390.0, 844.0);
    }
    let doc_ptr: *mut Doc<MockHostConfig> = &mut *doc;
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

#[test]
fn hermes_whatwg_ecma_hardening_console_perf_clone_timers_domex_crypto_url() {
    let mut env = TestEnv::default();
    let jsi_env = make_jsi_env(&mut env);
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let doc_ptr: *mut Doc<MockHostConfig> = &mut *doc;
    let rt = unsafe { BakeRuntime::new(doc_ptr, &jsi_env, 390.0, 844.0, 2.0) };

    let js = br#"
      function assertEq(a, b, msg) {
        if (!Object.is(a, b)) {
          throw new Error((msg || 'assertEq') + ': got ' + String(a) + ', want ' + String(b));
        }
      }
      function assertThrows(fn, check, msg) {
        var threw = false;
        try { fn(); } catch (e) {
          threw = true;
          if (!check(e)) {
            throw new Error((msg || 'assertThrows') + ': unexpected error ' + (e && e.name) + ': ' + (e && e.message));
          }
        }
        if (!threw) throw new Error((msg || 'assertThrows') + ': did not throw');
      }
      var isTypeErr = function(e) { return e instanceof TypeError; };
      var isDataCloneErr = function(e) {
        return e instanceof DOMException && e.name === 'DataCloneError' && e.code === 25;
      };

      // 1. console.debug
      assertEq(typeof console.debug, 'function', 'console.debug exists');
      console.debug('dbg-hello', { ok: true });

      // 2. performance.timeOrigin
      assertEq(typeof performance.timeOrigin, 'number', 'timeOrigin type');
      assertEq(Number.isFinite(performance.timeOrigin), true, 'timeOrigin finite');
      assertEq(performance.timeOrigin > 1700000000000, true, 'timeOrigin epoch ms');

      // 3. requestAnimationFrame WebIDL TypeError on missing / non-function
      assertThrows(function() { requestAnimationFrame(); }, isTypeErr, 'rAF 0 args');
      assertThrows(function() { requestAnimationFrame(null); }, isTypeErr, 'rAF null');
      assertThrows(function() { requestAnimationFrame(123); }, isTypeErr, 'rAF number');
      assertThrows(function() { requestAnimationFrame('fn'); }, isTypeErr, 'rAF string');

      // 4. setTimeout / clearTimeout JS Number coercion
      var timerFired = [];
      var tid1 = setTimeout(function() { timerFired.push('t1'); }, '25');
      var tid2 = setTimeout(function() { timerFired.push('t2'); }, { valueOf: function() { return 50; } });
      var tid3 = setTimeout(function() { timerFired.push('t3'); }, NaN);
      var tid4 = setTimeout(function() { timerFired.push('t4'); }, -10);
      var tid5 = setTimeout(function() { timerFired.push('t5'); }, Infinity);
      clearTimeout(String(tid1));
      globalThis.__tids = [tid1, tid2, tid3, tid4, tid5];
      globalThis.__dumpTimers = function() { console.log('fired=' + timerFired.join(',')); };

      // 5. DOMException: all 25 legacy constants on ctor & proto, prototype getters, toStringTag, null-proto DOM_CODES
      var expectedConsts = [
        ['INDEX_SIZE_ERR', 1], ['DOMSTRING_SIZE_ERR', 2], ['HIERARCHY_REQUEST_ERR', 3],
        ['WRONG_DOCUMENT_ERR', 4], ['INVALID_CHARACTER_ERR', 5], ['NO_DATA_ALLOWED_ERR', 6],
        ['NO_MODIFICATION_ALLOWED_ERR', 7], ['NOT_FOUND_ERR', 8], ['NOT_SUPPORTED_ERR', 9],
        ['INUSE_ATTRIBUTE_ERR', 10], ['INVALID_STATE_ERR', 11], ['SYNTAX_ERR', 12],
        ['INVALID_MODIFICATION_ERR', 13], ['NAMESPACE_ERR', 14], ['INVALID_ACCESS_ERR', 15],
        ['VALIDATION_ERR', 16], ['TYPE_MISMATCH_ERR', 17], ['SECURITY_ERR', 18],
        ['NETWORK_ERR', 19], ['ABORT_ERR', 20], ['URL_MISMATCH_ERR', 21],
        ['QUOTA_EXCEEDED_ERR', 22], ['TIMEOUT_ERR', 23], ['INVALID_NODE_TYPE_ERR', 24],
        ['DATA_CLONE_ERR', 25]
      ];
      for (var ci = 0; ci < expectedConsts.length; ci++) {
        var cname = expectedConsts[ci][0];
        var cval = expectedConsts[ci][1];
        assertEq(DOMException[cname], cval, 'DOMException.' + cname);
        assertEq(DOMException.prototype[cname], cval, 'DOMException.prototype.' + cname);
      }
      assertEq(typeof Object.getOwnPropertyDescriptor(DOMException.prototype, 'name').get, 'function', 'DOMEx name getter');
      assertEq(typeof Object.getOwnPropertyDescriptor(DOMException.prototype, 'message').get, 'function', 'DOMEx message getter');
      assertEq(typeof Object.getOwnPropertyDescriptor(DOMException.prototype, 'code').get, 'function', 'DOMEx code getter');
      var de = new DOMException('bad clone', 'DataCloneError');
      assertEq(Object.prototype.toString.call(de), '[object DOMException]', 'DOMEx toStringTag');
      assertEq(de.name, 'DataCloneError', 'DOMEx name');
      assertEq(de.message, 'bad clone', 'DOMEx message');
      assertEq(de.code, 25, 'DOMEx code 25');
      assertEq(new DOMException('', 'InUseAttributeError').code, 10, 'DOMEx code 10');
      assertEq(new DOMException('', 'toString').code, 0, 'DOMEx null-proto lookup');

      // 6. crypto.getRandomValues anti-spoofing
      var spoofF32 = new Float32Array(4);
      Object.defineProperty(spoofF32, Symbol.toStringTag, { value: 'Uint8Array' });
      assertThrows(
        function() { crypto.getRandomValues(spoofF32); },
        function(e) { return e instanceof DOMException && e.name === 'TypeMismatchError' && e.code === 17; },
        'spoofed Float32Array rejected'
      );
      var spoofDv = new DataView(new ArrayBuffer(8));
      Object.defineProperty(spoofDv, Symbol.toStringTag, { value: 'Uint8Array' });
      assertThrows(
        function() { crypto.getRandomValues(spoofDv); },
        function(e) { return e instanceof DOMException && e.name === 'TypeMismatchError' && e.code === 17; },
        'spoofed DataView rejected'
      );

      // 7. URL & URLSearchParams arity, null init, normalized search sync, and pathname //foo
      assertThrows(function() { new URL(); }, isTypeErr, 'URL() 0 args');
      assertThrows(function() { URL.canParse(); }, isTypeErr, 'URL.canParse() 0 args');
      assertThrows(function() { URL.parse(); }, isTypeErr, 'URL.parse() 0 args');
      var uspNull = new URLSearchParams(null);
      assertEq(uspNull.toString(), '', 'URLSearchParams(null) empty');
      assertEq(uspNull.size, 0, 'URLSearchParams(null) size');
      assertThrows(function() { uspNull.append('a'); }, isTypeErr, 'usp.append arity');
      assertThrows(function() { uspNull.set('a'); }, isTypeErr, 'usp.set arity');
      assertThrows(function() { uspNull.delete(); }, isTypeErr, 'usp.delete arity');
      assertThrows(function() { uspNull.get(); }, isTypeErr, 'usp.get arity');
      assertThrows(function() { uspNull.getAll(); }, isTypeErr, 'usp.getAll arity');
      assertThrows(function() { uspNull.has(); }, isTypeErr, 'usp.has arity');
      assertThrows(function() { uspNull.forEach(); }, isTypeErr, 'usp.forEach arity');

      var u = new URL('https://example.com/a');
      u.pathname = '//foo';
      assertEq(u.host, 'example.com', 'pathname //foo keeps host');
      assertEq(u.pathname, '//foo', 'pathname //foo preserved');
      u.search = '?a=1\t2\n3';
      assertEq(u.search, '?a=123', 'search strips tab/newline');
      assertEq(u.searchParams.get('a'), '123', 'searchParams synced from normalized query');
      u.search = '?';
      assertEq(u.href, 'https://example.com//foo?', 'search=? keeps ? in href');
      assertEq(u.searchParams.size, 0, 'search=? clears searchParams');

      // 8. structuredClone conformance
      assertThrows(function() { structuredClone(); }, isTypeErr, 'structuredClone 0 args');

      // Primitives & cycles
      assertEq(structuredClone(undefined), undefined, 'clone undefined');
      assertEq(structuredClone(null), null, 'clone null');
      assertEq(structuredClone(true), true, 'clone bool');
      assertEq(structuredClone(-0), -0, 'clone -0');
      assertEq(Number.isNaN(structuredClone(NaN)), true, 'clone NaN');
      assertEq(structuredClone('hello'), 'hello', 'clone string');
      assertEq(structuredClone(123456789012345678901234567890n), 123456789012345678901234567890n, 'clone bigint');
      var cyc = { a: 1 };
      cyc.self = cyc;
      var cycC = structuredClone(cyc);
      assertEq(cycC !== cyc, true, 'cycle fresh obj');
      assertEq(cycC.self === cycC, true, 'cycle preserved');

      // Boxed primitives + boxed Symbol rejection
      var bBool = structuredClone(new Boolean(false));
      assertEq(typeof bBool, 'object', 'boxed bool typeof');
      assertEq(bBool instanceof Boolean, true, 'boxed bool instanceof');
      assertEq(bBool.valueOf(), false, 'boxed bool value');
      var bNum = structuredClone(new Number(-0));
      assertEq(typeof bNum, 'object', 'boxed num typeof');
      assertEq(bNum.valueOf(), -0, 'boxed num -0');
      var bStr = structuredClone(new String('abc'));
      assertEq(typeof bStr, 'object', 'boxed str typeof');
      assertEq(bStr.valueOf(), 'abc', 'boxed str value');
      var bBi = structuredClone(Object(99n));
      assertEq(typeof bBi, 'object', 'boxed bigint typeof');
      assertEq(bBi.valueOf(), 99n, 'boxed bigint value');
      assertThrows(function() { structuredClone(Object(Symbol('s'))); }, isDataCloneErr, 'boxed Symbol rejected');

      // Sparse arrays & expando properties (length > kMaxCloneNodes must succeed!)
      var sp = new Array(600000);
      sp[5] = 'five';
      sp.extra = 'expando';
      var spC = structuredClone(sp);
      assertEq(Array.isArray(spC), true, 'sparse isArray');
      assertEq(spC.length, 600000, 'sparse length');
      assertEq(0 in spC, false, 'sparse hole 0');
      assertEq(5 in spC, true, 'sparse present 5');
      assertEq(spC[5], 'five', 'sparse val 5');
      assertEq(spC.extra, 'expando', 'sparse expando');

      // TypedArrays sharing an ArrayBuffer
      var sharedAb = new ArrayBuffer(8);
      var u8 = new Uint8Array(sharedAb);
      u8.set([1, 2, 3, 4, 5, 6, 7, 8]);
      var viewPair = { a: new Uint8Array(sharedAb, 0, 4), b: new Uint8Array(sharedAb, 4, 4) };
      var vpC = structuredClone(viewPair);
      assertEq(vpC.a.buffer === vpC.b.buffer, true, 'shared buffer preserved');
      assertEq(vpC.a[0], 1, 'view a[0]');
      assertEq(vpC.b[3], 8, 'view b[3]');
      vpC.a[0] = 99;
      assertEq(u8[0], 1, 'original buffer isolated');

      // Transfer list (Array, Set, generator, isolation, validation errors, and detachment when VM supports it)
      var ab1 = new ArrayBuffer(4);
      var ab1View = new Uint8Array(ab1);
      ab1View.set([10, 20, 30, 40]);
      var ab1C = structuredClone(ab1, { transfer: [ab1] });
      assertEq(new Uint8Array(ab1C)[2], 30, 'ab1C bytes');
      if (ab1.detached) {
        assertEq(ab1.byteLength, 0, 'ab1 detached byteLength');
        assertThrows(function() { structuredClone({}, { transfer: [ab1] }); }, isDataCloneErr, 'already detached');
        // Mid-clone detachment via getter
        var abMid = new ArrayBuffer(4);
        var getterDetacher = {};
        Object.defineProperty(getterDetacher, 'boom', {
          enumerable: true,
          get: function() { structuredClone(abMid, { transfer: [abMid] }); return 1; }
        });
        assertThrows(
          function() { structuredClone(getterDetacher, { transfer: [abMid] }); },
          isDataCloneErr,
          'mid-clone detach throws DataCloneError'
        );
      } else {
        // Backing memory must still be isolated even on Hermes builds without ArrayBuffer.transfer
        ab1View[2] = 99;
        assertEq(new Uint8Array(ab1C)[2], 30, 'ab1C isolated from sender mutation');
      }

      var ab2 = new ArrayBuffer(4);
      new Uint8Array(ab2).set([7, 8, 9, 10]);
      var ab2C = structuredClone(ab2, { transfer: new Set([ab2]) });
      assertEq(new Uint8Array(ab2C)[0], 7, 'Set transfer bytes');

      var ab3 = new ArrayBuffer(2);
      new Uint8Array(ab3).set([4, 5]);
      function* gen(x) { yield x; }
      var ab3C = structuredClone(ab3, { transfer: gen(ab3) });
      assertEq(new Uint8Array(ab3C)[1], 5, 'generator transfer bytes');

      var dupAb = new ArrayBuffer(4);
      assertThrows(function() { structuredClone({}, 123); }, isTypeErr, 'non-object options');
      assertThrows(function() { structuredClone({}, { transfer: 123 }); }, isTypeErr, 'non-iterable transfer');
      assertThrows(function() { structuredClone({}, { transfer: null }); }, isTypeErr, 'null transfer');
      assertThrows(function() { structuredClone({}, { transfer: [123] }); }, isTypeErr, 'primitive transfer entry');
      assertThrows(function() { structuredClone({}, { transfer: [{}] }); }, isDataCloneErr, 'non-transferable object');
      assertThrows(function() { structuredClone({}, { transfer: [dupAb, dupAb] }); }, isDataCloneErr, 'duplicate buffer');

      // Error, AggregateError, own message descriptor, and cyclic cause
      var noMsgErr = new Error();
      var noMsgErrC = structuredClone(noMsgErr);
      assertEq(noMsgErrC instanceof Error, true, 'noMsgErr instanceof');
      assertEq(Object.prototype.hasOwnProperty.call(noMsgErrC, 'message'), false, 'no inherited message copied');

      var causeErr = new TypeError('outer', { cause: { code: 404 } });
      var causeErrC = structuredClone(causeErr);
      assertEq(causeErrC instanceof TypeError, true, 'TypeError preserved');
      assertEq(causeErrC.message, 'outer', 'TypeError message');
      assertEq(causeErrC.cause.code, 404, 'Error.cause cloned');

      var cycErr = new Error('loop');
      cycErr.cause = cycErr;
      var cycErrC = structuredClone(cycErr);
      assertEq(cycErrC.cause === cycErrC, true, 'cyclic Error.cause preserved');

      if (typeof AggregateError === 'function') {
        var agg = new AggregateError([new RangeError('r1'), 'plain'], 'many', { cause: 'root' });
        var aggC = structuredClone(agg);
        assertEq(aggC instanceof AggregateError, true, 'AggregateError preserved');
        assertEq(aggC.message, 'many', 'AggregateError message');
        assertEq(aggC.errors.length, 2, 'AggregateError errors.length');
        assertEq(aggC.errors[0] instanceof RangeError, true, 'AggregateError errors[0]');
        assertEq(aggC.errors[1], 'plain', 'AggregateError errors[1]');
        assertEq(aggC.cause, 'root', 'AggregateError cause');
      }

      // Uncloneable built-ins
      assertThrows(function() { structuredClone(new WeakMap()); }, isDataCloneErr, 'WeakMap');
      assertThrows(function() { structuredClone(new WeakSet()); }, isDataCloneErr, 'WeakSet');
      assertThrows(function() { structuredClone(Promise.resolve(1)); }, isDataCloneErr, 'Promise');
      assertThrows(function() { structuredClone(function() {}); }, isDataCloneErr, 'Function');
      assertThrows(function() { structuredClone(Symbol('x')); }, isDataCloneErr, 'Symbol');

      // Intrinsic Map.prototype.forEach & Set.prototype.forEach (ignore shadowed own forEach)
      var m = new Map([['k', 1]]);
      m.forEach = function() { throw new Error('shadowed map.forEach ran'); };
      var mC = structuredClone(m);
      assertEq(mC.get('k'), 1, 'Map cloned via intrinsic forEach');
      var st = new Set(['v']);
      st.forEach = function() { throw new Error('shadowed set.forEach ran'); };
      var stC = structuredClone(st);
      assertEq(stC.has('v'), true, 'Set cloned via intrinsic forEach');

      console.log('hardening-all-ok');
    "#;
    rt.eval_bundle(js, "hardening_test.js")
        .expect("hardening_test.js must pass cleanly");

    // Verify console.debug logged
    assert!(
        env.logs.iter().any(|l| l == "dbg-hello { ok: true }"),
        "expected console.debug output in {:?}",
        env.logs
    );
    assert!(
        env.logs.iter().any(|l| l == "hardening-all-ok"),
        "expected hardening-all-ok in {:?}",
        env.logs
    );

    // Verify timer delay coercions: '25' -> 25, valueOf -> 50, NaN -> 0, -10 -> 0, Infinity -> 0
    assert_eq!(env.timer_delays.len(), 5);
    assert_eq!(env.timer_delays[0].1, 25.0);
    assert_eq!(env.timer_delays[1].1, 50.0);
    assert_eq!(env.timer_delays[2].1, 0.0);
    assert_eq!(env.timer_delays[3].1, 0.0);
    assert_eq!(env.timer_delays[4].1, 0.0);

    // Verify clearTimeout(String(tid1)) cancelled tid1
    let tid1 = env.timer_delays[0].0;
    let tid2 = env.timer_delays[1].0;
    assert_eq!(env.cancelled_timers, vec![tid1]);

    // Firing tid1 must be a no-op; firing tid2 must run t2.
    rt.fire_timer(tid1);
    rt.fire_timer(tid2);
    rt.eval_bundle(b"globalThis.__dumpTimers();", "dump_timers.js")
        .expect("dumpTimers");
    assert!(
        env.logs.iter().any(|l| l == "fired=t2"),
        "expected only t2 to fire in {:?}",
        env.logs
    );

    drop(rt);
}

#[test]
fn hermes_adversarial_critic_fixes_crypto_perf_timers_clone_console_url() {
    let mut env = TestEnv::default();
    env.now = 123_456.75;
    let jsi_env = make_jsi_env(&mut env);
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let doc_ptr: *mut Doc<MockHostConfig> = &mut *doc;
    let rt = unsafe { BakeRuntime::new(doc_ptr, &jsi_env, 390.0, 844.0, 2.0) };

    let js = br#"
      function assertEq(a, b, msg) {
        if (!Object.is(a, b)) {
          throw new Error((msg || 'assertEq') + ': got ' + String(a) + ', want ' + String(b));
        }
      }
      function assertThrows(fn, check, msg) {
        var threw = false;
        try { fn(); } catch (e) {
          threw = true;
          if (!check(e)) {
            throw new Error((msg || 'assertThrows') + ': unexpected error ' + (e && e.name) + ': ' + (e && e.message));
          }
        }
        if (!threw) throw new Error((msg || 'assertThrows') + ': did not throw');
      }
      var isTypeErr = function(e) { return e instanceof TypeError; };

      // 1. crypto brand check resists globalThis.crypto mutation & spoofed TypedArray getters
      var origCrypto = globalThis.crypto;
      var fakeCrypto = Object.create(Object.getPrototypeOf(origCrypto));
      globalThis.crypto = fakeCrypto;
      try {
        assertThrows(function() { fakeCrypto.randomUUID(); }, isTypeErr, 'fake crypto randomUUID');
        assertThrows(function() { fakeCrypto.getRandomValues(new Uint8Array(4)); }, isTypeErr, 'fake crypto getRandomValues');
        assertThrows(function() { Object.create(origCrypto).randomUUID(); }, isTypeErr, 'inherited crypto randomUUID');
        var uuid = origCrypto.randomUUID();
        assertEq(uuid.length, 36, 'origCrypto still works when globalThis.crypto overwritten');
      } finally {
        globalThis.crypto = origCrypto;
      }

      var spoofU8 = new Uint8Array(16);
      Object.defineProperty(spoofU8, 'byteLength', { get: function() { return 1000000; } });
      Object.defineProperty(spoofU8, 'byteOffset', { get: function() { return 999999; } });
      Object.defineProperty(spoofU8, 'buffer', { get: function() { return new ArrayBuffer(1); } });
      var retU8 = crypto.getRandomValues(spoofU8);
      assertEq(retU8, spoofU8, 'spoofed TypedArray getters bypassed via intrinsics');
      var sumU8 = 0;
      for (var i = 0; i < 16; i++) sumU8 += spoofU8[i];
      if (sumU8 === 0) throw new Error('spoofed TypedArray backing buffer was not filled');

      // 2. performance.timeOrigin + performance.now() ~= Date.now()
      var drift = Math.abs((performance.timeOrigin + performance.now()) - Date.now());
      if (!(drift < 5000)) throw new Error('timeOrigin + now drift too large: ' + drift);

      // 3. Timers & queueMicrotask hardening
      assertEq(setTimeout.length, 1, 'setTimeout.length');
      assertEq(setInterval.length, 1, 'setInterval.length');
      assertEq(clearTimeout.length, 0, 'clearTimeout.length');
      assertEq(clearInterval.length, 0, 'clearInterval.length');
      assertEq(queueMicrotask.length, 1, 'queueMicrotask.length');

      assertThrows(function() { setTimeout(); }, isTypeErr, 'setTimeout 0 args');
      assertThrows(function() { setTimeout(123); }, isTypeErr, 'setTimeout non-fn');
      assertThrows(function() { setTimeout('code()'); }, isTypeErr, 'setTimeout string');
      assertThrows(function() { setInterval(); }, isTypeErr, 'setInterval 0 args');
      assertThrows(function() { setInterval(null); }, isTypeErr, 'setInterval null');
      assertThrows(function() { setTimeout(function() {}, 10n); }, isTypeErr, 'setTimeout BigInt delay');
      assertThrows(function() { setTimeout(function() {}, Object(10n)); }, isTypeErr, 'setTimeout boxed BigInt delay');
      assertThrows(function() { setTimeout(function() {}, { valueOf: function() { return 5n; } }); }, isTypeErr, 'setTimeout valueOf BigInt');
      assertThrows(function() { setTimeout(function() {}, Symbol()); }, isTypeErr, 'setTimeout Symbol delay');
      assertThrows(function() { queueMicrotask(); }, isTypeErr, 'queueMicrotask 0 args');
      assertThrows(function() { queueMicrotask(123); }, isTypeErr, 'queueMicrotask non-fn');

      var keptFired = false;
      var keepId = setTimeout(function() { keptFired = true; }, 2147483647);
      var clampedId = setTimeout(function() {}, 2147483648);
      var hugeId = setTimeout(function() {}, 1e15);
      // Fractional ID must NOT cancel keepId
      clearTimeout(keepId + 0.5);
      var rafKept = false;
      var keepRafId = requestAnimationFrame(function() { rafKept = true; });
      cancelAnimationFrame(keepRafId + 0.5);
      // Microtask scheduled before throwing timer callback must still drain
      var drainedAfterThrow = false;
      var throwTimerId = setTimeout(function() {
        queueMicrotask(function() { drainedAfterThrow = true; });
        throw new Error('timer-boom');
      }, 1);
      globalThis.__criticTimerCheck = function() {
        assertEq(keptFired, true, 'keepId not cancelled by +0.5');
        assertEq(rafKept, true, 'keepRafId not cancelled by +0.5');
        assertEq(drainedAfterThrow, true, 'microtask drained even after timer threw');
        console.log('critic-timers-ok');
      };
      globalThis.__criticTimerIds = [keepId, clampedId, hugeId, throwTimerId, keepRafId];

      // 4. Bare DOMException: options { name, cause }, Symbol rejection, length === 0, enumerable getters, codes
      assertEq(DOMException.length, 0, 'DOMException.length');
      assertEq(Object.getOwnPropertyDescriptor(DOMException.prototype, 'name').enumerable, true, 'DOMEx name enumerable');
      assertEq(Object.getOwnPropertyDescriptor(DOMException.prototype, 'message').enumerable, true, 'DOMEx message enumerable');
      assertEq(Object.getOwnPropertyDescriptor(DOMException.prototype, 'code').enumerable, true, 'DOMEx code enumerable');
      assertThrows(function() { new DOMException(Symbol()); }, isTypeErr, 'DOMEx Symbol message');
      assertThrows(function() { new DOMException('m', Symbol()); }, isTypeErr, 'DOMEx Symbol name');
      assertThrows(function() { new DOMException('m', { name: Symbol() }); }, isTypeErr, 'DOMEx Symbol options.name');
      assertEq(new DOMException('', 'DOMStringSizeError').code, 0, 'DOMStringSizeError code 0');
      assertEq(new DOMException('', 'NoDataAllowedError').code, 0, 'NoDataAllowedError code 0');
      assertEq(new DOMException('', 'ValidationError').code, 0, 'ValidationError code 0');
      assertEq(DOMException.DOMSTRING_SIZE_ERR, 2, 'DOMSTRING_SIZE_ERR');
      assertEq(DOMException.NO_DATA_ALLOWED_ERR, 6, 'NO_DATA_ALLOWED_ERR');
      assertEq(DOMException.VALIDATION_ERR, 16, 'VALIDATION_ERR');
      var deOpt = new DOMException('aborted', { name: 'AbortError', cause: { code: 99 } });
      assertEq(deOpt.name, 'AbortError', 'DOMEx opt name');
      assertEq(deOpt.code, 20, 'DOMEx opt code');
      assertEq(deOpt.cause.code, 99, 'DOMEx opt cause');
      assertEq(Object.getOwnPropertyDescriptor(deOpt, 'cause').enumerable, false, 'DOMEx cause non-enumerable');
      assertThrows(function() { return Object.create(deOpt).name; }, isTypeErr, 'Object.create(DOMEx) rejected');

      // 5. structuredClone: lone surrogates, defineProperty, getter deletion, Array options, fake DOMException, DOMEx cause
      assertEq(structuredClone('\uD800'), '\uD800', 'clone lone high surrogate');
      assertEq(structuredClone('\uDC00'), '\uDC00', 'clone lone low surrogate');
      assertEq(structuredClone('\uDC00\uD800'), '\uDC00\uD800', 'clone reversed surrogates');
      assertEq(structuredClone(new String('\uD800')).valueOf(), '\uD800', 'clone boxed lone surrogate');
      var surrObj = {};
      surrObj['\uD800'] = '\uDC00';
      var surrObjC = structuredClone(surrObj);
      assertEq(surrObjC['\uD800'], '\uDC00', 'clone lone surrogate key & value');

      // Getter deleting later property
      var mutObj = {};
      Object.defineProperty(mutObj, 'a', {
        enumerable: true,
        get: function() { delete this.b; return 1; }
      });
      mutObj.b = 2;
      var mutObjC = structuredClone(mutObj);
      assertEq(mutObjC.a, 1, 'getter a serialized');
      assertEq('b' in mutObjC, false, 'deleted property b not serialized');

      // Resists Array.prototype[0] and Object.prototype.x setters
      Object.defineProperty(Array.prototype, '0', {
        set: function() { throw new Error('Array.prototype[0] setter ran'); },
        configurable: true
      });
      Object.defineProperty(Object.prototype, '__cloneTrap', {
        set: function() { throw new Error('Object.prototype setter ran'); },
        configurable: true
      });
      try {
        var safeArr = structuredClone(['ok']);
        assertEq(safeArr[0], 'ok', 'Array clone bypassed Array.prototype[0] setter');
        var safeObj = structuredClone({ __cloneTrap: 'ok' });
        assertEq(safeObj.__cloneTrap, 'ok', 'Object clone bypassed Object.prototype setter');
      } finally {
        delete Array.prototype[0];
        delete Object.prototype.__cloneTrap;
      }

      // WebIDL StructuredSerializeOptions dictionary: raw Array is an object with
      // `transfer === undefined`, so it does not throw and does NOT transfer/detach `abForOpt`
      // (unlike Worker.postMessage(msg, [ab])); non-object primitives still throw TypeError.
      var abForOpt = new ArrayBuffer(4);
      assertEq(structuredClone(1, []), 1, 'structuredClone empty Array options uses default transfer');
      var abNotTransferred = structuredClone(abForOpt, [abForOpt]);
      assertEq(abNotTransferred.byteLength, 4, 'structuredClone raw Array options clones buffer');
      assertEq(abForOpt.byteLength, 4, 'structuredClone raw Array options must not detach original');
      assertThrows(function() { structuredClone(1, 42); }, isTypeErr, 'structuredClone primitive options');

      // Fake DOMException does not crash; real DOMException preserves .cause (including cyclic)
      var fakeDe = Object.setPrototypeOf({ tag: 'plain' }, DOMException.prototype);
      var fakeDeC = structuredClone(fakeDe);
      assertEq(fakeDeC instanceof DOMException, false, 'fake DOMEx cloned as plain object');
      assertEq(fakeDeC.tag, 'plain', 'fake DOMEx own property preserved');
      var deClone = structuredClone(deOpt);
      assertEq(deClone instanceof DOMException, true, 'real DOMEx cloned');
      assertEq(deClone.name, 'AbortError', 'cloned DOMEx name');
      assertEq(deClone.cause.code, 99, 'cloned DOMEx cause');
      var cycDe = new DOMException('cyc', 'AbortError');
      cycDe.cause = cycDe;
      var cycDeC = structuredClone(cycDe);
      assertEq(cycDeC.cause === cycDeC, true, 'cyclic DOMEx cause preserved');

      // Spoofed TypedArray / RegExp own getters do not crash or spoof structuredClone
      var spoofCloneU8 = new Uint8Array([1, 2, 3, 4]);
      Object.defineProperty(spoofCloneU8, 'byteLength', { get: function() { return 99999999; } });
      Object.defineProperty(spoofCloneU8, 'buffer', { get: function() { return {}; } });
      var spoofCloneU8C = structuredClone(spoofCloneU8);
      assertEq(spoofCloneU8C.byteLength, 4, 'spoofed TypedArray cloned via intrinsic getters');
      assertEq(spoofCloneU8C[3], 4, 'spoofed TypedArray bytes intact');
      var spoofRe = /abc/gi;
      Object.defineProperty(spoofRe, 'source', { get: function() { throw new Error('spoof source'); } });
      Object.defineProperty(spoofRe, 'flags', { get: function() { throw new Error('spoof flags'); } });
      var spoofReC = structuredClone(spoofRe);
      assertEq(spoofReC.source, 'abc', 'spoofed RegExp source via intrinsic getter');
      assertEq(spoofReC.flags, 'gi', 'spoofed RegExp flags via intrinsic getters');

      // 6. console sparse arrays fast & exact (no double counting, no O(N) hang)
      console.log(new Array(1024));
      console.log(new Array(1000000));
      console.log(new Array(1000000000));

      // 7. URL & URLSearchParams: double '?', separate brand checks, lone surrogates, canParse/parse ToString
      var uspQQ = new URLSearchParams('??a');
      assertEq(uspQQ.has('?a'), true, 'URLSearchParams(??a) keeps ?a');
      assertEq(uspQQ.toString(), '%3Fa=', 'URLSearchParams(??a) toString');
      var uQQ = new URL('https://example.com/??a');
      assertEq(uQQ.searchParams.has('?a'), true, 'URL(??a) searchParams keeps ?a');
      uQQ.search = '??b=1';
      assertEq(uQQ.searchParams.get('?b'), '1', 'URL.search = ??b=1 keeps ?b');

      assertThrows(function() { URL.canParse(Symbol()); }, isTypeErr, 'URL.canParse(Symbol()) throws');
      assertThrows(function() { URL.parse(Symbol()); }, isTypeErr, 'URL.parse(Symbol()) throws');
      assertThrows(
        function() { URL.canParse({ toString: function() { throw new RangeError('boom'); } }); },
        function(e) { return e instanceof RangeError; },
        'URL.canParse propagates toString throw'
      );
      assertThrows(
        function() { URL.parse({ toString: function() { throw new RangeError('boom'); } }); },
        function(e) { return e instanceof RangeError; },
        'URL.parse propagates toString throw'
      );
      // Cross-type brand checks
      var urlHrefGetter = Object.getOwnPropertyDescriptor(URL.prototype, 'href').get;
      var uspSizeGetter = Object.getOwnPropertyDescriptor(URLSearchParams.prototype, 'size').get;
      assertThrows(function() { urlHrefGetter.call(new URLSearchParams()); }, isTypeErr, 'URL getter on URLSearchParams');
      assertThrows(function() { uspSizeGetter.call(new URL('https://example.com')); }, isTypeErr, 'URLSearchParams getter on URL');

      // Lone surrogate replacement in usv() for consecutive low surrogates
      var uspSurr = new URLSearchParams();
      uspSurr.set('k', '\uDC00\uDC00');
      assertEq(uspSurr.get('k'), '\uFFFD\uFFFD', 'usv replaces consecutive lone low surrogates');

      console.log('critic-sync-ok');
    "#;
    rt.eval_bundle(js, "critic_fixes.js")
        .expect("critic_fixes.js must pass cleanly");

    assert!(env.logs.iter().any(|l| l == "critic-sync-ok"));
    assert!(
        env.logs.iter().any(|l| l == "[ <1024 empty items> ]"),
        "expected exact sparse 1024 formatting in {:?}",
        env.logs
    );
    assert!(
        env.logs.iter().any(|l| l == "[ <1000000 empty items> ]"),
        "expected exact sparse 1000000 formatting in {:?}",
        env.logs
    );
    assert!(
        env.logs.iter().any(|l| l == "[ <1000000000 empty items> ]"),
        "expected exact sparse 1e9 formatting in {:?}",
        env.logs
    );

    // Verify delay clamping: 2147483647 kept, 2147483648 and 1e15 clamped to 0.0
    assert_eq!(env.timer_delays.len(), 4);
    assert_eq!(env.timer_delays[0].1, 2147483647.0);
    assert_eq!(env.timer_delays[1].1, 0.0);
    assert_eq!(env.timer_delays[2].1, 0.0);
    // Fractional clearTimeout(keepId + 0.5) must NOT have cancelled anything
    assert!(env.cancelled_timers.is_empty(), "fractional clearTimeout cancelled a timer: {:?}", env.cancelled_timers);

    let keep_id = env.timer_delays[0].0;
    let throw_id = env.timer_delays[3].0;
    let keep_raf_id = env.pending_rafs[0];
    rt.fire_timer(keep_id);
    rt.fire_raf(keep_raf_id, 16.6);
    // Firing the throwing timer must still drain its queued microtask (do not panic on JS throw)
    rt.fire_timer(throw_id);

    rt.eval_bundle(b"globalThis.__criticTimerCheck();", "critic_timer_check.js")
        .expect("criticTimerCheck");
    assert!(env.logs.iter().any(|l| l == "critic-timers-ok"));

    drop(rt);
}

#[test]
fn hermes_performance_time_origin_tracks_initial_monotonic_offset() {
    let mut env = TestEnv::default();
    env.now = 50_000.0;
    let jsi_env = make_jsi_env(&mut env);
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let doc_ptr: *mut Doc<MockHostConfig> = &mut *doc;
    let rt = unsafe { BakeRuntime::new(doc_ptr, &jsi_env, 390.0, 844.0, 2.0) };

    rt.eval_bundle(
        br#"
          var t0 = performance.now();
          var origin = performance.timeOrigin;
          if (t0 !== 50000) throw new Error('expected t0=50000, got ' + t0);
          var drift = Math.abs((origin + t0) - Date.now());
          if (!(drift < 5000)) {
            throw new Error('expected timeOrigin + now ~= Date.now(), drift=' + drift);
          }
          globalThis.__origin0 = origin;
        "#,
        "perf_t0.js",
    )
    .expect("perf_t0");

    env.now = 50_250.5;
    rt.eval_bundle(
        br#"
          var t1 = performance.now();
          if (t1 !== 50250.5) throw new Error('expected t1=50250.5, got ' + t1);
          if (performance.timeOrigin !== globalThis.__origin0) {
            throw new Error('timeOrigin must remain constant');
          }
        "#,
        "perf_t1.js",
    )
    .expect("perf_t1");
    drop(rt);
}

#[test]
fn hermes_inline_only_opacity_and_transform_transitions_invoke_on_commit() {
    let mut env = TestEnv::default();
    let mut jsi_env = make_jsi_env(&mut env);
    jsi_env.on_commit = Some(j_on_commit);
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let doc_ptr: *mut Doc<MockHostConfig> = &mut *doc;
    let rt = unsafe { BakeRuntime::new(doc_ptr, &jsi_env, 390.0, 844.0, 2.0) };

    let script = format!(
        r#"
          __bn.stylesheet(".mover {{ width: 80px; height: 40px; transition: opacity 200ms linear, transform 200ms linear; }}");
          var root = __bn.root();
          var opacityBox = __bn.create({view_tag});
          __bn.className(opacityBox, "mover");
          __bn.style(opacityBox, {opacity_key}, 0.2, {unit_pt});
          __bn.insert(root, opacityBox, null);

          var transformBox = __bn.create({view_tag});
          __bn.className(transformBox, "mover");
          __bn.style(transformBox, {tx_key}, 0, {unit_pt});
          __bn.insert(root, transformBox, null);

          var inlineTransitionBox = __bn.create({view_tag});
          __bn.attr(inlineTransitionBox, "style", "transition: opacity 200ms linear, transform 200ms linear;");
          __bn.style(inlineTransitionBox, {width_key}, 80, {unit_pt});
          __bn.style(inlineTransitionBox, {height_key}, 40, {unit_pt});
          __bn.style(inlineTransitionBox, {opacity_key}, 0.25, {unit_pt});
          __bn.style(inlineTransitionBox, {tx_key}, 0, {unit_pt});
          __bn.insert(root, inlineTransitionBox, null);

          __bn.commit();

          globalThis.__stats = [];
          setTimeout(function() {{
            __bn.style(opacityBox, {opacity_key}, 0.9, {unit_pt});
            globalThis.__stats.push(__bn.commit());
          }}, 10);
          setTimeout(function() {{
            __bn.style(transformBox, {tx_key}, 40, {unit_pt});
            globalThis.__stats.push(__bn.commit());
          }}, 20);
          setTimeout(function() {{
            __bn.style(inlineTransitionBox, {opacity_key}, 1.0, {unit_pt});
            __bn.style(inlineTransitionBox, {tx_key}, 60, {unit_pt});
            globalThis.__stats.push(__bn.commit());
          }}, 30);
        "#,
        view_tag = Tag::View as u16,
        opacity_key = StyleKey::Opacity as u16,
        tx_key = StyleKey::TranslateX as u16,
        width_key = StyleKey::Width as u16,
        height_key = StyleKey::Height as u16,
        unit_pt = UNIT_POINT,
    );

    rt.eval_bundle(script.as_bytes(), "inline_transition_kick.js")
        .expect("eval inline_transition_kick.js");
    assert_eq!(env.pending_timers.len(), 3);
    assert!(!env.commit_events.is_empty(), "initial mount should invoke on_commit");

    // 1. Timer triggers ONLY inline opacity change (host_calls == 0, layout_ms == 0.0 on Frame 0)
    env.commit_events.clear();
    let opacity_timer = env.pending_timers[0];
    rt.fire_timer(opacity_timer);
    assert_eq!(
        u8::from(!doc.motion.is_empty()),
        1,
        "inline opacity change should activate CSS transition"
    );
    assert_eq!(
        env.commit_events.len(),
        1,
        "on_commit must fire for inline-only opacity transition even when host_calls == 0 && layout_ms == 0"
    );
    assert_eq!(env.commit_events[0].host_calls, 0);
    assert_eq!(env.commit_events[0].layout_ms, 0.0);

    // Finish opacity transition before testing transform-only
    unsafe {
        doc.tick_motion_and_flush(1000.0);
        doc.tick_motion_and_flush(1250.0);
        assert_eq!(doc.motion.active_count(), 0);
    }

    // 2. Timer triggers ONLY inline transform change (host_calls == 0, layout_ms == 0.0 on Frame 0)
    env.commit_events.clear();
    let transform_timer = env.pending_timers[1];
    rt.fire_timer(transform_timer);
    assert_eq!(
        u8::from(!doc.motion.is_empty()),
        1,
        "inline transform change should activate CSS transition"
    );
    assert_eq!(
        env.commit_events.len(),
        1,
        "on_commit must fire for inline-only transform transition even when host_calls == 0 && layout_ms == 0"
    );
    assert_eq!(env.commit_events[0].host_calls, 0);
    assert_eq!(env.commit_events[0].layout_ms, 0.0);

    unsafe {
        doc.tick_motion_and_flush(2000.0);
        doc.tick_motion_and_flush(2250.0);
        assert_eq!(doc.motion.active_count(), 0);
    }

    // 3. Timer triggers inline opacity + transform when `transition` itself is in inline `style` attr
    env.commit_events.clear();
    let inline_tr_timer = env.pending_timers[2];
    rt.fire_timer(inline_tr_timer);
    assert_eq!(
        u8::from(!doc.motion.is_empty()),
        1,
        "inline style transition attr should activate transition on inline opacity/transform update"
    );
    assert_eq!(
        env.commit_events.len(),
        1,
        "on_commit must fire when inline transition attribute drives active motion"
    );
    assert_eq!(env.commit_events[0].host_calls, 0);
    assert_eq!(env.commit_events[0].layout_ms, 0.0);

    drop(rt);
}
