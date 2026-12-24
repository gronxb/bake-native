//! Probe, not for main: a module method that JavaScript calls closes the window it is shown in.
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant};

use bake_core::style_keys::{HANDLER_PRESS, StyleKey, UNIT_POINT};
use bake_core::tags::Tag;
use bake_host_gpui::{DesktopAppConfig, JsiValue, ModuleDefinition, run_desktop_window};
use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
use windows::Win32::UI::WindowsAndMessaging::{
    DestroyWindow, PostMessageW, SendMessageW, WM_CLOSE, WM_LBUTTONDOWN, WM_LBUTTONUP, WM_MOUSEMOVE,
};

static WINDOW: AtomicUsize = AtomicUsize::new(0);
/// `outside`: the control, another thread closes the window while no JavaScript runs.
const HOWS: [&str; 6] = ["nothing", "outside", "post", "quit", "send", "destroy"];
const FROM: [&str; 4] = ["timer", "raf", "promise", "press"];

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().is_some_and(|a| a == "--child") {
        return child(&args[1], &args[2]);
    }
    for how in HOWS {
        for from in FROM {
            let start = Instant::now();
            let mut p = Command::new(std::env::current_exe().unwrap())
                .args(["--child", how, from])
                .env("RUST_BACKTRACE", "0")
                .stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().unwrap();
            while p.try_wait().unwrap().is_none() && start.elapsed() < Duration::from_secs(if how == "nothing" { 3 } else { 12 }) {
                std::thread::sleep(Duration::from_millis(20));
            }
            let hung = p.try_wait().unwrap().is_none();
            if hung { p.kill().unwrap(); }
            let out = p.wait_with_output().unwrap();
            let text = |b: &[u8]| String::from_utf8_lossy(b).lines().map(str::trim).filter(|l| !l.is_empty()).collect::<Vec<_>>().join(" | ");
            println!("{how:8} {from:8} {} code {:#x} after {} ms\n   out: {}\n   err: {}", if hung { "STILL OPEN" } else { "ended" },
                out.status.code().unwrap_or(-1), start.elapsed().as_millis(), text(&out.stdout), text(&out.stderr));
        }
    }
}

fn child(how: &str, from: &str) {
    let how = HOWS.iter().find(|h| **h == how).unwrap();
    let module = ModuleDefinition::new("Closer").raw_function("close", move |_, _, host| {
        let window = HWND(WINDOW.load(Ordering::Acquire) as *mut _);
        println!("call starts");
        unsafe {
            match *how {
                "post" => PostMessageW(Some(window), WM_CLOSE, WPARAM(0), LPARAM(0)).unwrap(),
                "quit" => host.request_quit(),
                "send" => { SendMessageW(window, WM_CLOSE, Some(WPARAM(0)), Some(LPARAM(0))); }
                "destroy" => DestroyWindow(window).unwrap(),
                _ => {}
            }
        }
        println!("call returns");
        bake_host_gpui::DesktopModuleResult::Sync(Ok(JsiValue::Null))
    });
    let module = module.raw_function("shown", |_, _, _| {
        bake_host_gpui::DesktopModuleResult::Sync(Ok(JsiValue::Bool(WINDOW.load(Ordering::Acquire) != 0)))
    });
    let start = match from { "press" => "0", "timer" => "whenShown(() => setTimeout(run, 300))", "raf" => "whenShown(() => setTimeout(() => requestAnimationFrame(run), 300))", _ => "whenShown(() => setTimeout(() => Promise.resolve().then(run), 300))" };
    // The page still allocates and logs after the call, so a freed runtime shows itself.
    let button = format!("var b = __bn.create({view}); __bn.handlers(b, {HANDLER_PRESS}); __bn.style(b, {w}, 200, {UNIT_POINT}); __bn.style(b, {h}, 100, {UNIT_POINT}); __bn.insert(__bn.root(), b, null); __bn.commit(); globalThis.__bnDispatch = (key, type) => {{ console.log('event ' + type); if (type === 'press') run(); return 1; }};",
        view = Tag::View as u32, w = StyleKey::Width as u32, h = StyleKey::Height as u32);
    let js = format!("function whenShown(f) {{ if (__bn.invokeModule('Closer', 'shown', [])) f(); else setTimeout(() => whenShown(f), 20); }} function run() {{ __bn.invokeModule('Closer', 'close', []); let a = []; for (let i = 0; i < 200000; i++) a.push({{ i }}); console.log('JS goes on ' + a.length); }} {start}; {button}");
    let (press, outside) = (from == "press", *how == "outside");
    run_desktop_window(DesktopAppConfig {
        title: "close in call".into(), width: 200.0, height: 100.0,
        bundle_bytes: js.into_bytes(), source_url: "close_in_call.js".into(),
        modules: vec![module], start_visible: false,
        show_titlebar: false,
        on_window_ready: Some(Box::new(move |window, _, _| {
            WINDOW.store(bake_host_gpui::visibility::extract_native_window_handle(window), Ordering::Release);
            std::thread::spawn(move || unsafe {
                let at = |x: isize, y: isize| LPARAM(y << 16 | x);
                let window = HWND(WINDOW.load(Ordering::Acquire) as *mut _);
                std::thread::sleep(Duration::from_millis(500));
                if press {
                    for (message, buttons) in [(WM_MOUSEMOVE, 0), (WM_LBUTTONDOWN, 1), (WM_LBUTTONUP, 0)] {
                        PostMessageW(Some(window), message, WPARAM(buttons), at(60, 60)).unwrap();
                    }
                }
                if outside {
                    std::thread::sleep(Duration::from_millis(500));
                    SendMessageW(window, WM_CLOSE, Some(WPARAM(0)), Some(LPARAM(0)));
                }
            });
        })),
        ..Default::default()
    }).unwrap();
    println!("run returned");
}
