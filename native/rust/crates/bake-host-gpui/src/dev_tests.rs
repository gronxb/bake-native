//! The dev control protocol end to end: a dev server on a real TCP socket, and a headless host
//! that applies its `css`, `js`, `reload` and `restart` frames as the window's tick loop does
//! (`BakeDesktopHost::drain_host_commands`).

use std::future::Future;
use std::io::ErrorKind;
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::{Value, json};

use crate::dev_client::{read_frame, write_frame};
use bake_jsi::JsiValue;
use crate::host::{BakeDesktopHost, BundleSource, DesktopHostHandle, DesktopModuleResult, WakeSignal};

/// A build directory under the system temp directory, removed when dropped.
struct BuildDir(PathBuf);

impl BuildDir {
    fn new(name: &str, js: &str, css: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("bake-gpui-dev-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("app.js"), js).unwrap();
        if !css.is_empty() {
            std::fs::write(dir.join("app.css"), css).unwrap();
        }
        Self(dir)
    }

    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for BuildDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// The `bake dev` side of one connection.
struct Server {
    listener: TcpListener,
    stream: TcpStream,
    /// The `console` frames read while waiting for another frame.
    console: Vec<(String, String)>,
}

impl Server {
    fn listen() -> (TcpListener, String) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap().to_string();
        (listener, addr)
    }

    fn accept(listener: TcpListener) -> Self {
        let (stream, _) = listener.accept().unwrap();
        stream.set_read_timeout(Some(Duration::from_millis(10))).unwrap();
        Self { listener, stream, console: Vec::new() }
    }

    fn send(&mut self, header: Value, payload: &[u8]) {
        write_frame(&mut self.stream, &header, payload).unwrap();
    }

    /// The next frame that is not a `console` line, with the host draining its commands as the
    /// window's tick loop does while we wait.
    fn next(&mut self, host: &mut BakeDesktopHost) -> Value {
        let deadline = Instant::now() + Duration::from_secs(20);
        loop {
            host.drain_host_commands();
            // A frame is written whole, so a read that starts gets all of it.
            let mut first = [0u8; 1];
            match self.stream.peek(&mut first) {
                Ok(0) => panic!("the host closed the dev connection"),
                Ok(_) => {
                    self.stream.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
                    let (header, payload) = read_frame(&mut self.stream).unwrap();
                    self.stream.set_read_timeout(Some(Duration::from_millis(10))).unwrap();
                    assert!(payload.is_empty(), "host frames carry no payload");
                    if header["type"] == "console" {
                        self.console.push((
                            header["level"].as_str().unwrap().to_owned(),
                            header["text"].as_str().unwrap().to_owned(),
                        ));
                        continue;
                    }
                    return header;
                }
                Err(e) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {}
                Err(e) => panic!("dev connection: {e}"),
            }
            assert!(Instant::now() < deadline, "no frame from the host");
        }
    }
}

/// A host showing `dir`, connected to a dev server that has read its `hello`.
fn connected_host(dir: &Path, build: u32) -> (BakeDesktopHost, Server) {
    let (listener, addr) = Server::listen();
    let mut host = BakeDesktopHost::new(400.0, 300.0, 2.0);
    host.connect_dev_server(&addr, build);
    let mut server = Server::accept(listener);
    assert_eq!(
        server.next(&mut host),
        json!({ "type": "hello", "platform": if cfg!(target_os = "macos") { "mac" } else { "windows" }, "protocol": 1, "build": build })
    );
    host.load_bundle(&BundleSource::from_dir(dir, None, None).unwrap()).expect("the bundle loads");
    host.commit_current();
    (host, server)
}

/// The app of these tests: one `.box` div and a label, with a counter in a closure.
const APP_JS: &str = r#"
  var count = 0;
  var box = __bn.create(0); // View
  __bn.className(box, 'box');
  __bn.insert(__bn.root(), box, null);
  globalThis.__app = { box: box, hit: function () { count += 1; return count; }, name: 'v1' };
  __bn.stylesheet('.box { height: 20px; }', 'theme.css');
  __bn.commit();
  console.log('booted ' + globalThis.__app.name + ' ' + typeof globalThis.__left);
"#;

const APP_CSS: &str = "* { margin: 0; padding: 0; } .box { width: 10px; height: 10px; }";

/// The laid-out size of the first element under the root.
fn box_size(host: &BakeDesktopHost) -> (f32, f32) {
    unsafe {
        let node = (&(*host.doc.root).children)[0];
        let f = (*node).applied.frame.unwrap();
        (f.w, f.h)
    }
}

fn has_log(host: &BakeDesktopHost, line: &str) -> bool {
    host.logs().iter().any(|(_, m)| m == line)
}

/// `css`: the keyed stylesheet is replaced where it stands (`theme.css`, loaded after it by the
/// app, still wins the height), the live nodes restyle, and the host answers `applied` level 0.
#[test]
fn a_css_frame_replaces_the_keyed_stylesheet_in_place() {
    let dir = BuildDir::new("css", APP_JS, APP_CSS);
    let (mut host, mut server) = connected_host(dir.path(), 1);
    assert_eq!(box_size(&host), (10.0, 20.0));

    server.send(json!({ "type": "css", "seq": 5, "key": "app.css" }), b"* { margin: 0; } .box { width: 30px; height: 30px; }");
    let applied = server.next(&mut host);
    assert_eq!((&applied["type"], &applied["seq"], &applied["level"]), (&json!("applied"), &json!(5), &json!(0)));
    assert!(applied["ms"].as_f64().unwrap() >= 0.0);
    assert_eq!(box_size(&host), (30.0, 20.0), "app.css changed in place; theme.css still after it");

    // Another key appends: it comes last and wins.
    server.send(json!({ "type": "css", "seq": 6, "key": "late.css" }), b".box { height: 44px; }");
    assert_eq!(server.next(&mut host)["seq"], 6);
    assert_eq!(box_size(&host), (30.0, 44.0));

    // Empty text removes a keyed stylesheet.
    server.send(json!({ "type": "css", "seq": 7, "key": "late.css", "len": 0 }), &[]);
    assert_eq!(server.next(&mut host)["seq"], 7);
    assert_eq!(box_size(&host), (30.0, 20.0));
}

/// `js`: the patch runs on the live runtime (the app's closure state is still there), the host
/// commits and answers `applied` with the level the patch reported, 1 when it reported none.
/// A patch that throws is an `error`, with `needsReload` when it threw the reload marker.
#[test]
fn a_js_frame_patches_the_live_runtime() {
    let dir = BuildDir::new("js", APP_JS, APP_CSS);
    let (mut host, mut server) = connected_host(dir.path(), 1);

    let patch = r#"
      var app = globalThis.__app;
      app.hit(); app.hit();
      app.name = 'v2';
      __bn.className(app.box, 'box wide');
      __bn.stylesheet('.wide { width: 77px; }', 'patch.css');
      console.warn('patched ' + app.name + ' ' + app.hit());
    "#;
    server.send(json!({ "type": "js", "seq": 1, "modules": ["src/App.tsx"] }), patch.as_bytes());
    let applied = server.next(&mut host);
    assert_eq!((&applied["type"], &applied["seq"], &applied["level"]), (&json!("applied"), &json!(1), &json!(1)));
    // The console lines came first, in order: the app's own from its boot, then the patch's.
    assert_eq!(
        server.console,
        [("log".to_owned(), "booted v1 undefined".to_owned()), ("warn".to_owned(), "patched v2 3".to_owned())]
    );
    assert_eq!(box_size(&host), (77.0, 20.0), "the host committed what the patch changed");

    // The patch says how far it went.
    server.send(json!({ "type": "js", "seq": 2, "modules": [] }), b"globalThis.__bakeHmrLastLevel = 2;");
    assert_eq!(server.next(&mut host)["level"], 2);
    // The level is read once: the next patch reports none and gets 1.
    server.send(json!({ "type": "js", "seq": 3, "modules": [] }), b"globalThis.__app.hit();");
    assert_eq!(server.next(&mut host)["level"], 1);

    server.send(json!({ "type": "js", "seq": 4, "modules": [] }), b"throw new Error('boom in render');");
    let error = server.next(&mut host);
    assert_eq!((&error["type"], &error["seq"], &error["needsReload"]), (&json!("error"), &json!(4), &json!(false)));
    assert!(error["message"].as_str().unwrap().contains("boom in render"), "{error}");

    server.send(json!({ "type": "js", "seq": 5, "modules": [] }), b"throw new Error('__BAKE_HMR_RELOAD__: exports changed');");
    let error = server.next(&mut host);
    assert_eq!((&error["type"], &error["seq"], &error["needsReload"]), (&json!("error"), &json!(5), &json!(true)));

    // The runtime survived both: its state is the app's, five hits in.
    server.send(json!({ "type": "js", "seq": 6, "modules": [] }), b"console.log('hits ' + globalThis.__app.hit());");
    assert_eq!(server.next(&mut host)["seq"], 6);
    assert!(has_log(&host, "hits 5"), "{:?}", host.logs());
}

/// `reload`: a new runtime over a new document from the new build's directory, on the same host
/// and the same connection. The host answers `applied` level 3, then `shown` for the build.
#[test]
fn a_reload_frame_loads_the_new_build_in_place() {
    let dir = BuildDir::new("reload-1", APP_JS, APP_CSS);
    let (mut host, mut server) = connected_host(dir.path(), 1);

    // A promise of the first runtime that is still pending when the reload comes.
    let pending: Arc<Mutex<Vec<(u32, DesktopHostHandle)>>> = Arc::new(Mutex::new(Vec::new()));
    let seen = pending.clone();
    host.set_module_handler(Arc::new(move |req_id, module, _method, _args, handle| {
        if module != "Slow" {
            return DesktopModuleResult::Unhandled;
        }
        seen.lock().unwrap().push((req_id, handle.clone()));
        DesktopModuleResult::AsyncPending
    }));
    let ask = "__bn.invokeModule('Slow', 'wait', []).then(function (v) { console.log('slow ' + globalThis.__app.name + ' ' + v); });";
    server.send(json!({ "type": "js", "seq": 1, "modules": [] }), format!("globalThis.__left = 1; {ask}").as_bytes());
    assert_eq!(server.next(&mut host)["type"], "applied");
    let (old_req, old_handle) = pending.lock().unwrap().pop().expect("the first runtime asked");
    let epoch = host.document_epoch();

    let next = BuildDir::new(
        "reload-2",
        &format!("{}\n{ask}", APP_JS.replace("'v1'", "'v2'")),
        "* { margin: 0; padding: 0; } .box { width: 64px; height: 64px; }",
    );
    server.send(json!({ "type": "reload", "seq": 2, "build": 2, "dir": next.path().to_string_lossy(), "len": 0 }), &[]);
    let applied = server.next(&mut host);
    assert_eq!((&applied["type"], &applied["seq"], &applied["level"]), (&json!("applied"), &json!(2), &json!(3)));
    let shown = server.next(&mut host);
    assert_eq!((&shown["type"], &shown["build"], &shown["phase"]), (&json!("shown"), &json!(2), &json!("hydrated")));
    assert_eq!(shown["ms"], applied["ms"]);

    // The new build's bundle and stylesheet, in a new document; nothing of the old runtime.
    assert!(has_log(&host, "booted v2 undefined"), "{:?}", host.logs());
    assert_eq!(box_size(&host), (64.0, 20.0));
    assert_eq!(host.document_epoch(), epoch + 1);
    assert_eq!(host.bundle_dir.as_deref(), Some(next.path()));
    assert_eq!(unsafe { (&(*host.doc.root).children).len() }, 1, "one box, the new build's");

    let (new_req, new_handle) = pending.lock().unwrap().pop().expect("the new runtime asked");
    assert_ne!(new_req, old_req, "a reload must not restart request IDs");
    // Even with a matching ID, a handle from the old epoch cannot settle a new promise.
    old_handle.settle_promise(new_req, Ok(JsiValue::String("stale".to_owned())));
    host.drain_host_commands();
    assert!(!host.logs().iter().any(|(_, m)| m.starts_with("slow ")), "{:?}", host.logs());
    new_handle.settle_promise(new_req, Ok(JsiValue::String("fresh".to_owned())));
    host.drain_host_commands();
    assert!(has_log(&host, "slow v2 fresh"), "{:?}", host.logs());

    // The connection is the same one, and the new document takes frames.
    server.send(json!({ "type": "css", "seq": 3, "key": "app.css" }), b".box { width: 12px; }");
    assert_eq!(server.next(&mut host)["seq"], 3);
    assert_eq!(box_size(&host).0, 12.0);

    // A directory with no bundle: an error, and the build on screen stays.
    let empty = std::env::temp_dir().join(format!("bake-gpui-dev-{}-none", std::process::id()));
    server.send(json!({ "type": "reload", "seq": 4, "build": 3, "dir": empty.to_string_lossy(), "len": 0 }), &[]);
    let error = server.next(&mut host);
    assert_eq!((&error["type"], &error["seq"], &error["needsReload"]), (&json!("error"), &json!(4), &json!(false)));
    assert_eq!(host.document_epoch(), epoch + 1);
    assert_eq!(box_size(&host).0, 12.0);

    // The server goes away and comes back: the host connects again and names the build it shows.
    let Server { listener, stream, .. } = server;
    drop(stream);
    let mut server = Server::accept(listener);
    assert_eq!(server.next(&mut host)["build"], 2);
}

/// `restart`: the host is asked to exit, which its window does on `should_quit`.
#[test]
fn a_restart_frame_asks_the_host_to_quit() {
    let dir = BuildDir::new("restart", APP_JS, APP_CSS);
    let (mut host, mut server) = connected_host(dir.path(), 1);
    server.send(json!({ "type": "restart", "seq": 9, "len": 0 }), &[]);
    let deadline = Instant::now() + Duration::from_secs(20);
    loop {
        let (_, quit) = host.drain_host_commands();
        if quit {
            break;
        }
        assert!(Instant::now() < deadline, "the restart frame never arrived");
        std::thread::sleep(Duration::from_millis(2));
    }
}

/// The host reports the build it was started with as `shown` once its window has it.
#[test]
fn the_launch_build_is_reported_as_shown() {
    let dir = BuildDir::new("shown", APP_JS, APP_CSS);
    let (mut host, mut server) = connected_host(dir.path(), 4);
    host.report_dev_shown();
    let shown = server.next(&mut host);
    assert_eq!((&shown["type"], &shown["build"], &shown["phase"]), (&json!("shown"), &json!(4), &json!("hydrated")));
    assert!(shown["ms"].as_f64().unwrap() > 0.0);
}

fn block_on<F: Future>(future: F) -> F::Output {
    struct Unpark(std::thread::Thread);
    impl std::task::Wake for Unpark {
        fn wake(self: Arc<Self>) {
            self.0.unpark();
        }
    }
    let waker = Arc::new(Unpark(std::thread::current())).into();
    let mut cx = std::task::Context::from_waker(&waker);
    let mut future = std::pin::pin!(future);
    loop {
        if let std::task::Poll::Ready(out) = future.as_mut().poll(&mut cx) {
            return out;
        }
        std::thread::park_timeout(Duration::from_secs(10));
    }
}

/// The tick loop's sleep ends at once when another thread notifies (a dev frame arrived), and
/// otherwise when its timer does.
#[test]
fn the_wake_signal_ends_the_tick_loop_s_sleep() {
    let signal = Arc::new(WakeSignal::default());
    // Not notified: the sleep's own end.
    block_on(signal.notified_or(std::future::ready(())));

    // Notified from another thread while a sleep that never ends is pending.
    let remote = signal.clone();
    let started = Instant::now();
    let notifier = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(20));
        remote.notify();
    });
    block_on(signal.notified_or(std::future::pending()));
    assert!(started.elapsed() < Duration::from_secs(5));
    notifier.join().unwrap();

    // Notified before the wait starts: it does not wait. The notification is used once.
    signal.notify();
    block_on(signal.notified_or(std::future::pending()));
    let mut polls = 0;
    block_on(signal.notified_or(std::future::poll_fn(|_| {
        polls += 1;
        std::task::Poll::Ready(())
    })));
    assert_eq!(polls, 1, "nothing was left to notify: the sleep was polled");
}

#[test]
fn reload_cancels_module_subscriptions_and_drops_old_notifications_only() {
    let mut host = BakeDesktopHost::new(300.0, 200.0, 1.0);
    let global = host.host_handle();
    let calls = Arc::new(Mutex::new(Vec::new()));
    let captured = calls.clone();
    let module = crate::ModuleDefinition::new("Sensor").raw_function("onChange", move |_, args, handle| {
        captured.lock().unwrap().push((args[0].as_bool().unwrap(), handle.clone()));
        DesktopModuleResult::Sync(Ok(JsiValue::Null))
    });
    host.register_module(module).unwrap();
    host.boot_hermes_and_eval(b"__bn.invokeModule('Sensor', 'onChange', [true])", "old.js").unwrap();
    let old = calls.lock().unwrap()[0].1.clone();
    old.emit_host_event("Sensor.onChange", "queued".into());
    let next = BuildDir::new("module-reload", "globalThis.__bnHostEvent = (name, value) => console.log(name + ' ' + value)", "");
    let bundle = BundleSource::from_dir(next.path(), None, None).unwrap();
    host.reload_bundle(&bundle).unwrap();
    assert_eq!(calls.lock().unwrap().iter().map(|(start, _)| *start).collect::<Vec<_>>(), [true, false]);
    old.emit_host_event("Sensor.onChange", "late".into());
    global.emit_host_event("window", "live".into());
    host.drain_host_commands();
    assert!(!has_log(&host, "Sensor.onChange queued"));
    assert!(!has_log(&host, "Sensor.onChange late"));
    assert!(has_log(&host, "window live"));
    host.reload_bundle(&bundle).unwrap();
    assert_eq!(calls.lock().unwrap().len(), 2, "no second cancellation of an inactive source");
}
