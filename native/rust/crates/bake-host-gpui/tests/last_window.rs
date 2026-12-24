//! How a desktop app ends while a module call is still running. Each case is a process of its own
//! with a real, hidden window: only the end of a process shows what is lost with it.
//!
//! It has its own `main`: AppKit wants the window on the main thread, which libtest does not give.
//! `cargo test --test last_window [<case>…]`

use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use bake_host_gpui::{
    DesktopAppConfig, DesktopModuleResult, JsiValue, ModuleDefinition, run_desktop_window,
};

const WRITE: Duration = Duration::from_secs(1);
/// What the app waits for at most (`LAST_CALLS_LIMIT` in host/module_calls.rs).
const LIMIT: Duration = Duration::from_secs(5);
/// What the end itself may take on a busy PC.
const SLACK: Duration = Duration::from_millis(1500);
const CLOSING: &str = "closing";
/// The window code is done, its wait for module calls included. Only the end of the process is left.
/// Not every way out comes here: AppKit and a sign-out end the process themselves.
const RETURNED: &str = "returned";

#[derive(Clone, Copy, PartialEq)]
enum Way {
    /// The close button of the last window.
    Close,
    /// `DesktopHostHandle::request_quit`: "Quit" in an app's menu or tray.
    Quit,
    /// Windows signs the user out: it tells the window, then stops the process.
    SignOut,
}

struct Case {
    name: &'static str,
    way: Way,
    /// What the page starts shortly before the app ends.
    js: &'static str,
    saved: bool,
    ends: std::ops::Range<Duration>,
    /// What stderr says about calls the app did not wait for any longer.
    log: Option<&'static str>,
}

const AT_ONCE: std::ops::Range<Duration> = Duration::ZERO..SLACK;
const AFTER_WRITE: std::ops::Range<Duration> = Duration::ZERO..WRITE.saturating_add(SLACK);
const AT_LIMIT: std::ops::Range<Duration> = LIMIT..LIMIT.saturating_add(SLACK);
const SAVE: &str = "__bn.invokeModule('Store', 'save', []);";

const CASES: &[Case] = &[
    Case { name: "close_saves", way: Way::Close, js: SAVE, saved: true, ends: AFTER_WRITE, log: None },
    Case { name: "quit_saves", way: Way::Quit, js: SAVE, saved: true, ends: AFTER_WRITE, log: None },
    #[cfg(target_os = "windows")]
    Case { name: "sign_out_saves", way: Way::SignOut, js: SAVE, saved: true, ends: AFTER_WRITE, log: None },
    Case {
        name: "a_call_that_never_ends_holds_until_the_limit",
        way: Way::Close,
        js: "__bn.invokeModule('Store', 'save', []); __bn.invokeModule('Store', 'never', []);",
        saved: true,
        ends: AT_LIMIT,
        log: Some("Store.never"),
    },
    Case { name: "no_call", way: Way::Close, js: "", saved: false, ends: AT_ONCE, log: None },
    Case {
        name: "an_answered_call",
        way: Way::Close,
        js: "for (let i = 0; i < 100; i++) __bn.invokeModule('Store', 'quick', []);",
        saved: false,
        ends: AT_ONCE,
        log: None,
    },
    Case {
        name: "a_subscription_a_timer_and_a_fetch_hold_nothing",
        way: Way::Close,
        js: "__bn.invokeModule('Store', 'onChange', [true]); __bn.invokeModule('Platform', 'delay', [60000]); \
             setTimeout(() => {}, 60000); fetch('http://127.0.0.1:PORT/').catch(() => {});",
        saved: false,
        ends: AT_ONCE,
        log: None,
    },
];

fn main() {
    if !cfg!(any(target_os = "macos", target_os = "windows")) {
        return println!("BakeNative has desktop apps on macOS and Windows only");
    }
    let args: Vec<String> = std::env::args().skip(1).collect();
    if let [flag, name, dir, port] = args.as_slice() {
        if flag == "--child" {
            let case = CASES.iter().find(|c| c.name == name).expect("known case");
            return child(case, PathBuf::from(dir), port);
        }
    }
    let wanted: Vec<_> = args.iter().filter(|a| !a.starts_with('-')).collect();
    // macOS keeps an app without windows running, so there its last window ends nothing.
    let runs = |c: &&Case| {
        (wanted.is_empty() || wanted.iter().any(|w| c.name.contains(w.as_str())))
            && !(cfg!(target_os = "macos") && c.way == Way::Close)
    };
    let mut failed = false;
    for case in CASES.iter().filter(runs) {
        let result = check(case);
        println!("{} {}: {}", if result.is_ok() { "ok  " } else { "FAIL" }, case.name, result.as_ref().unwrap_or_else(|e| e));
        failed |= result.is_err();
    }
    std::process::exit(failed.into());
}

fn check(case: &Case) -> Result<String, String> {
    let dir = std::env::temp_dir().join(format!("bake-last-window-{}-{}", std::process::id(), case.name));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    // A server that accepts and never answers.
    let server = std::net::TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let port = server.local_addr().map_err(|e| e.to_string())?.port().to_string();
    let mut child = Command::new(std::env::current_exe().map_err(|e| e.to_string())?)
        .args(["--child", case.name])
        .arg(&dir)
        .arg(port)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    let mut errors = child.stderr.take().unwrap();
    let errors = std::thread::spawn(move || {
        let mut text = String::new();
        let _ = errors.read_to_string(&mut text);
        text
    });
    let mut closing = None;
    let mut returned = None;
    let mut too_early = false;
    for line in BufReader::new(child.stdout.take().unwrap()).lines().map_while(Result::ok) {
        if line == CLOSING {
            closing = Some(Instant::now());
            too_early = saved(&dir);
        } else if line == RETURNED {
            returned = closing.map(|at| at.elapsed());
        }
    }
    let status = child.wait().map_err(|e| e.to_string())?;
    let took = closing.map(|at| at.elapsed());
    let errors = errors.join().unwrap();
    let saved = saved(&dir);
    let _ = std::fs::remove_dir_all(&dir);

    let returned = returned.map_or("never".into(), |at| format!("after {} ms", at.as_millis()));
    let ended = took.map_or("unknown".into(), |at| format!("after {} ms", at.as_millis()));
    let seen = format!("window code returned: {returned}, process ended: {ended}, {status}, saved: {saved}");
    match judge(case, took, too_early, status.success(), saved, &errors) {
        Ok(()) => Ok(seen),
        // What the app printed tells a call it waited for from a slow end or a crash.
        Err(why) => Err(format!("{why}\n  {seen}\n  stderr of the app:\n{errors}")),
    }
}

fn judge(
    case: &Case,
    took: Option<Duration>,
    too_early: bool,
    success: bool,
    saved: bool,
    errors: &str,
) -> Result<(), String> {
    let took = took.ok_or("the window never opened")?;
    if too_early {
        return Err("the write was over before the app was told to end: this proves nothing".into());
    }
    if !success {
        return Err("the app did not end with exit code 0".into());
    }
    if saved != case.saved {
        return Err(format!("expected saved: {}", case.saved));
    }
    if !case.ends.contains(&took) {
        return Err(format!("expected the end within {:?}", case.ends));
    }
    let lines: Vec<_> = errors.lines().filter(|l| l.contains("Store.")).collect();
    match case.log {
        Some(name) if lines.len() != 1 || !lines[0].contains(name) => {
            Err(format!("expected one line with {name}, got {lines:?}"))
        }
        None if !lines.is_empty() => Err(format!("unexpected {lines:?}")),
        _ => Ok(()),
    }
}

fn saved(dir: &Path) -> bool {
    std::fs::read_to_string(dir.join("saved")).is_ok_and(|text| text == "all of it")
}

fn child(case: &'static Case, dir: PathBuf, port: &str) {
    let (started, calls_started) = std::sync::mpsc::channel();
    let window_ready = Arc::new(AtomicBool::new(false));
    let ready = window_ready.clone();
    // The page runs before the window is ready, and that takes longer than a write.
    let js = format!(
        "(function start() {{ \
           if (!__bn.invokeModule('Store', 'windowReady', [])) return setTimeout(start, 10); \
           {}; __bn.invokeModule('Store', 'started', []); \
         }})();",
        case.js.replace("PORT", port),
    );
    let store = ModuleDefinition::new("Store")
        .raw_function("windowReady", move |_, _, _| {
            DesktopModuleResult::Sync(Ok(JsiValue::Bool(ready.load(Ordering::Acquire))))
        })
        .raw_function("started", move |_, _, _| {
            started.send(()).expect("the closing thread");
            DesktopModuleResult::Sync(Ok(JsiValue::Null))
        })
        // What the generated modules do with a `Promise` member.
        .raw_function("save", move |id, _, host| {
            let file = dir.join("saved");
            host.run_blocking(id, move || {
                std::thread::sleep(WRITE);
                std::fs::write(file, "all of it").map_err(|e| e.to_string())?;
                Ok(JsiValue::Null)
            });
            DesktopModuleResult::AsyncPending
        })
        .raw_function("never", |_, _, _| DesktopModuleResult::AsyncPending)
        .async_function("quick", || async { Ok(1) })
        .raw_function("onChange", |_, _, _| DesktopModuleResult::Sync(Ok(JsiValue::Null)));
    run_desktop_window(DesktopAppConfig {
        title: "last window".into(),
        width: 200.0,
        height: 100.0,
        bundle_bytes: js.into_bytes(),
        source_url: "last_window.js".into(),
        modules: vec![store],
        start_visible: false,
        on_window_ready: Some(Box::new(move |window, _, host| {
            let window = bake_host_gpui::visibility::extract_native_window_handle(window);
            window_ready.store(true, Ordering::Release);
            std::thread::spawn(move || {
                calls_started.recv().expect("the page starts its calls");
                std::thread::sleep(Duration::from_millis(300));
                println!("{CLOSING}");
                match case.way {
                    Way::Quit => host.request_quit(),
                    way => tell_window(window, way),
                }
            });
        })),
        ..Default::default()
    })
    .expect("a window");
    println!("{RETURNED}");
}

#[cfg(target_os = "windows")]
fn tell_window(window: usize, way: Way) {
    use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{
        PostMessageW, SendMessageW, WM_CLOSE, WM_ENDSESSION, WM_QUERYENDSESSION,
    };
    let window = HWND(window as *mut _);
    unsafe {
        if way == Way::Close {
            PostMessageW(Some(window), WM_CLOSE, WPARAM(0), LPARAM(0)).expect("a window to close");
            return;
        }
        let none = Some(LPARAM(0));
        SendMessageW(window, WM_QUERYENDSESSION, Some(WPARAM(0)), none);
        SendMessageW(window, WM_ENDSESSION, Some(WPARAM(1)), none);
    }
    // Windows stops the process once every window has answered.
    std::process::exit(0);
}

#[cfg(not(target_os = "windows"))]
fn tell_window(_: usize, _: Way) {
    unreachable!("only Windows ends an app through its window");
}
