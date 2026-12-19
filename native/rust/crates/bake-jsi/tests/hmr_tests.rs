//! Hot updates on one live runtime: a second bundle evaluated on the `BakeRuntime` that ran the
//! first sees its globals and closures, replaces what it redefines, and swaps a keyed
//! stylesheet in place (`__bn.stylesheet(css, key)`).

#![allow(unsafe_op_in_unsafe_fn)]

use std::ffi::{c_char, c_int, c_void, CStr};
use std::path::PathBuf;
use std::process::Command;

use bake_core::doc::Doc;
use bake_host::MockHostConfig;
use bake_jsi::{BakeRuntime, JsiEnvC};

#[derive(Default)]
struct Env {
    logs: Vec<String>,
}

unsafe extern "C" fn console_log(ctx: *mut c_void, _lvl: c_int, msg: *const c_char) {
    let e = &mut *(ctx as *mut Env);
    e.logs.push(CStr::from_ptr(msg).to_string_lossy().into_owned());
}

/// hermesc as the build finds it: `$BAKE_HERMESC`, else the Hermes artifacts of this checkout.
fn hermesc() -> Option<PathBuf> {
    let artifacts = std::env::var_os("BAKE_HERMES_ARTIFACTS")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../hermes/artifacts"));
    let exe = if cfg!(windows) { "hermesc.exe" } else { "hermesc" };
    std::env::var_os("BAKE_HERMESC")
        .map(PathBuf::from)
        .into_iter()
        .chain([artifacts.join("bin").join(exe), artifacts.join("windows/x64").join(exe)])
        .find(|p| p.is_file())
}

/// `js` compiled to Hermes bytecode, as `bake build` ships it and `bake dev` sends its patches.
fn compile_hbc(hermesc: &PathBuf, name: &str, js: &str) -> Vec<u8> {
    let dir = std::env::temp_dir().join(format!("bake-jsi-hmr-{}-{name}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let (src, out) = (dir.join("in.js"), dir.join("out.hbc"));
    std::fs::write(&src, js).unwrap();
    let run = Command::new(hermesc).arg("-emit-binary").arg("-out").arg(&out).arg(&src).output().expect("hermesc runs");
    assert!(run.status.success(), "hermesc failed: {}", String::from_utf8_lossy(&run.stderr));
    let bytes = std::fs::read(&out).unwrap();
    let _ = std::fs::remove_dir_all(&dir);
    bytes
}

/// The app: a counter closure, a function a patch replaces, and a box styled by `app.css`.
const APP: &str = r#"
  var count = 0;
  globalThis.__app = {
    hit: function () { count += 1; return count; },
    label: function () { return 'v1:' + count; },
  };
  __bn.stylesheet('.late { height: 7px; }');
  __bn.stylesheet('.box { width: 10px; height: 10px; }', 'app.css');
  __bn.stylesheet('.box { height: 20px; }', 'theme.css');
  var box = __bn.create(11); // div
  __bn.className(box, 'box');
  __bn.insert(__bn.root(), box, null);
  globalThis.__box = box;
  __app.hit();
  __app.hit();
  __bn.commit();
  var r = __bn.rect(box);
  console.log('app ' + __app.label() + ' ' + r.width + 'x' + r.height);
"#;

/// The patch: `label` replaced (it still closes over the app's `count` through `hit`), and
/// `app.css` replaced under its key. `theme.css` came after `app.css` and still wins the height.
const PATCH: &str = r#"
  var app = globalThis.__app;
  var hit = app.hit;
  app.label = function () { return 'v2:' + hit(); };
  __bn.stylesheet('.box { width: 30px; height: 30px; }', 'app.css');
  __bn.commit();
  var r = __bn.rect(globalThis.__box);
  console.log('patch ' + app.label() + ' ' + r.width + 'x' + r.height);
  globalThis.__bakeHmrLastLevel = 1;
"#;

/// Removing a keyed sheet (empty text) lets the sheet before it show again.
const REMOVE_THEME: &str = r#"
  __bn.stylesheet('', 'theme.css');
  __bn.commit();
  var r = __bn.rect(globalThis.__box);
  console.log('removed ' + globalThis.__app.label() + ' ' + r.width + 'x' + r.height);
"#;

fn run(bundle: impl Fn(&str, &str) -> Vec<u8>) {
    let mut env = Env::default();
    let ctx = &mut env as *mut Env as *mut c_void;
    let jsi_env =
        JsiEnvC { ctx, console_log: Some(console_log), platform_os: c"windows".as_ptr(), ..Default::default() };
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    let doc_ptr: *mut Doc<MockHostConfig> = &mut *doc;
    let rt = unsafe { BakeRuntime::new(doc_ptr, &jsi_env, 390.0, 844.0, 2.0) };

    rt.eval_bundle(&bundle("app", APP), "app.hbc").expect("the app runs");
    assert_eq!(env.logs.last().map(String::as_str), Some("app v1:2 10x20"));
    assert_eq!(rt.take_global_number("__bakeHmrLastLevel"), None, "the app set no level");
    let (nodes, views) = (doc.live_nodes, doc.host.views_created);

    rt.eval_bundle(&bundle("patch", PATCH), "hmr-1.hbc").expect("the patch runs");
    // v2 took effect, on the count the app had reached (2, then 3); app.css changed in place.
    assert_eq!(env.logs.last().map(String::as_str), Some("patch v2:3 30x20"));
    assert_eq!((doc.live_nodes, doc.host.views_created), (nodes, views), "the patch kept the app's tree");
    assert_eq!(rt.take_global_number("__bakeHmrLastLevel"), Some(1.0));
    assert_eq!(rt.take_global_number("__bakeHmrLastLevel"), None, "read once");

    rt.eval_bundle(&bundle("remove", REMOVE_THEME), "hmr-2.hbc").expect("the second patch runs");
    assert_eq!(env.logs.last().map(String::as_str), Some("removed v2:4 30x30"));

    // A patch that throws leaves the runtime usable, and reports why.
    let err = rt
        .eval_bundle(&bundle("throw", "throw new Error('__BAKE_HMR_RELOAD__: module graph changed');"), "hmr-3.hbc")
        .expect_err("the patch throws");
    assert!(err.contains("__BAKE_HMR_RELOAD__"), "{err}");
    rt.eval_bundle(&bundle("after", "console.log('after ' + globalThis.__app.label());"), "hmr-4.hbc")
        .expect("the runtime still runs");
    assert_eq!(env.logs.last().map(String::as_str), Some("after v2:5"));

    drop(rt);
}

#[test]
fn a_patch_bundle_updates_the_live_runtime_from_source() {
    run(|_, js| js.as_bytes().to_vec());
}

#[test]
fn a_patch_bundle_updates_the_live_runtime_from_bytecode() {
    let hermesc = hermesc().expect("hermesc: run `pnpm hermes`, or set BAKE_HERMESC");
    run(|name, js| {
        let hbc = compile_hbc(&hermesc, name, js);
        assert_ne!(hbc, js.as_bytes(), "bytecode, not source");
        hbc
    });
}
