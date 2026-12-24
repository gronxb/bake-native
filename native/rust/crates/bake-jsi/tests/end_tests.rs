//! A page ends before its runtime is freed: its cleanups run, then the promise callbacks that wait (#715).

#![allow(unsafe_op_in_unsafe_fn)]

use std::ffi::{CStr, c_char, c_int, c_void};
use std::process::{Command, Stdio};
use std::time::Duration;

use bake_core::doc::Doc;
use bake_host::MockHostConfig;
use bake_jsi::{BakeJsiValueRaw, BakeRuntime, JsiEnvC, JsiValue};

/// What `host-runtime.js` installs in a release build, where nobody takes the errors.
const ROOT_END: &str = include_str!("../../../../../packages/core/src/root-end.js");
const PAGE: &str = r#"
  const save = (text) => __bn.invokeModule("Screen", "save", [text]);
  const rootEnd = createRootEnd(undefined, __bn);
  globalThis.__bakeEnd = rootEnd.end;
  const root = (dispose) => rootEnd.add({ dispose });
"#;

#[derive(Default)]
struct Host {
    saved: Vec<String>,
    logs: Vec<(c_int, String)>,
    commits: usize,
    started: usize,
}

unsafe extern "C" fn log(ctx: *mut c_void, level: c_int, text: *const c_char) {
    let text = CStr::from_ptr(text).to_string_lossy().into_owned();
    (*ctx.cast::<Host>()).logs.push((level, text));
}

unsafe extern "C" fn committed(ctx: *mut c_void, _stats: bake_core::doc::CommitStats) {
    (*ctx.cast::<Host>()).commits += 1;
}

unsafe extern "C" fn timer(ctx: *mut c_void, _id: u32, _ms: f64, _repeat: u8) {
    (*ctx.cast::<Host>()).started += 1;
}

unsafe extern "C" fn frame(ctx: *mut c_void, _id: u32) {
    (*ctx.cast::<Host>()).started += 1;
}

unsafe extern "C" fn fetch(
    ctx: *mut c_void,
    _id: u32,
    _url: *const c_char,
    _method: *const c_char,
    _headers: *const BakeJsiValueRaw,
    _body: *const c_char,
) {
    (*ctx.cast::<Host>()).started += 1;
}

unsafe extern "C" fn invoke(
    ctx: *mut c_void,
    _req: u32,
    _module: *const c_char,
    _method: *const c_char,
    args: *const BakeJsiValueRaw,
    out: *mut *mut BakeJsiValueRaw,
    _err: *mut c_char,
    _cap: usize,
) -> c_int {
    let args = JsiValue::from_raw(args);
    let text = args.as_array().unwrap()[0].as_str().unwrap().to_owned();
    *out = JsiValue::String(format!("saved {text}")).to_raw();
    (*ctx.cast::<Host>()).saved.push(text);
    1
}

/// Runs a page, closes it from outside, and returns what the host has got since the close.
fn close(app: &str) -> Host {
    let mut doc = Box::new(Doc::new_with_host(
        MockHostConfig::default(),
        MockHostConfig::ROOT_ID,
    ));
    let host = Box::into_raw(Box::new(Host::default()));
    let env = JsiEnvC {
        ctx: host.cast(),
        schedule_timeout: Some(timer),
        request_raf: Some(frame),
        fetch_start: Some(fetch),
        console_log: Some(log),
        on_commit: Some(committed),
        invoke_module: Some(invoke),
        ..Default::default()
    };
    unsafe {
        let runtime = BakeRuntime::new(&mut *doc, &env, 320., 480., 1.);
        let source = format!("{}\n{PAGE}\n{app}", ROOT_END.replace("export ", ""));
        runtime.eval_bundle(source.as_bytes(), "app.js").unwrap();
        *host = Host::default();
        drop(runtime);
        *Box::from_raw(host)
    }
}

#[test]
fn every_cleanup_can_save_before_the_free() {
    let host = close(
        r#"
        root(() => save(save("first root")));
        root(() => save("last root"));
        "#,
    );
    assert_eq!(host.saved, ["last root", "first root", "saved first root"]);
    assert!(host.logs.is_empty(), "{:?}", host.logs);
}

#[test]
fn a_save_after_finished_promises_arrives() {
    let host = close(
        r#"
        root(async () => {
          await null;
          await Promise.resolve();
          save("after two");
          queueMicrotask(() => save("microtask"));
        });
        "#,
    );
    assert_eq!(host.saved, ["after two", "microtask"]);
}

#[test]
fn an_error_reaches_the_log_and_stops_nothing() {
    let host = close(
        r#"
        root(() => save("other root"));
        root(() => {
          queueMicrotask(() => { throw new Error("in a microtask"); });
          queueMicrotask(() => save("next microtask"));
          throw new Error("in a cleanup");
        });
        "#,
    );
    assert_eq!(host.saved, ["other root", "next microtask"]);
    for text in ["in a cleanup", "in a microtask"] {
        let lines = host
            .logs
            .iter()
            .filter(|(level, line)| *level == 2 && line.contains(text))
            .count();
        assert_eq!(lines, 1, "{text}: {:?}", host.logs);
    }
}

#[test]
fn an_end_that_throws_itself_is_logged_and_the_promise_callbacks_still_run() {
    let host = close(
        r#"
        __bakeEnd = () => {
          Promise.resolve().then(() => save("promise"));
          throw new Error("the end");
        };
        "#,
    );
    assert_eq!(host.saved, ["promise"]);
    assert!(
        host.logs
            .iter()
            .any(|(level, line)| *level == 2 && line.contains("the end")),
        "{:?}",
        host.logs
    );
}

#[test]
fn a_cleanup_changes_the_page_without_a_commit() {
    // `commit` of the real `__bn` is replaced, not only hidden: the page would lay out for nobody.
    let host = close(r#"root(() => { __bn.commit(); save(String(__bn.commit)); });"#);
    assert_eq!(host.commits, 0);
    assert!(!host.saved[0].contains("native code"), "{:?}", host.saved);
}

#[test]
fn what_needs_the_page_later_does_not_start_and_one_error_says_so() {
    let host = close(
        r#"
        root(() => {
          setTimeout(() => save("timer"), 0);
          requestAnimationFrame(() => save("frame"));
          fetch("https://example.com");
          save("module");
        });
        "#,
    );
    assert_eq!((host.started, host.saved), (0, vec!["module".to_owned()]));
    let refused: Vec<_> = host
        .logs
        .iter()
        .filter(|(_, line)| line.contains("while its page closes"))
        .collect();
    assert_eq!(refused.len(), 1, "{:?}", host.logs);
    assert_eq!(refused[0].0, 2);
}

#[test]
fn a_page_without_a_bundle_is_freed() {
    let mut doc = Box::new(Doc::new_with_host(
        MockHostConfig::default(),
        MockHostConfig::ROOT_ID,
    ));
    drop(unsafe { BakeRuntime::new(&mut *doc, &JsiEnvC::default(), 320., 480., 1.) });
}

/// Promise callbacks without an end hold the close: there is no limit, and the docs say so.
#[test]
fn an_endless_chain_of_promises_holds_the_close() {
    const CHILD: &str = "BAKE_TEST_ENDLESS_END";
    if std::env::var_os(CHILD).is_some() {
        close(
            r#"
            const again = () => { Promise.resolve().then(again); };
            root(() => { again(); });
            "#,
        );
        return;
    }
    let mut child = Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "an_endless_chain_of_promises_holds_the_close"])
        .env(CHILD, "1")
        .stdout(Stdio::null())
        .spawn()
        .unwrap();
    std::thread::sleep(Duration::from_secs(2));
    let ended = child.try_wait().unwrap();
    let _ = child.kill();
    let _ = child.wait();
    assert_eq!(ended, None, "the close has returned");
}
