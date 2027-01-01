//! What a held key presses after the window lost focus and got it back. A process with a real window, because only the
//! window hears of that. It has its own `main`: a window wants the main thread, which libtest does not give.
//! `cargo test --test window_focus`

#[cfg(target_os = "windows")]
fn main() {
    windows::main()
}

#[cfg(not(target_os = "windows"))]
fn main() {
    println!("window_focus DID NOT RUN: its keys and its focus are messages of Windows");
}

#[cfg(target_os = "windows")]
mod windows {
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    use ::windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
    use ::windows::Win32::UI::WindowsAndMessaging::{PostMessageW, WM_ACTIVATE, WM_KEYDOWN, WM_KEYUP};
    use bake_host_gpui::{DesktopAppConfig, DesktopModuleResult, JsiValue, ModuleDefinition, run_desktop_window};

    /// What the page does on the first key down, the steps, and what Chromium 159.0.8154.6 on macOS gave for a `<button>`:
    /// `d` keydown, `u` keyup, `P` click. It also sends `blur` and `focus` to the button, which the desktop host does not.
    /// A step is a key down, `*` its repeat, `-` its key up; the window is `away` and `back`.
    const ROWS: &[(&str, &str, &str)] = &[
        ("", "Space -Space", "duP"),
        ("", "Space away back -Space", "du"),
        ("", "Space away back *Space -Space", "dduP"),
        ("", "Space away back -Space Space -Space", "duduP"),
        ("", "away back -Space", "u"),
        ("", "away back Space -Space", "duP"),
        ("", "Enter away back -Enter", "dPu"),
        ("", "Enter away back *Enter -Enter", "dPdPu"),
        ("disable", "Space -Space", "d"),
        ("remove", "Space -Space", "d"),
    ];

    /// Rows that differ from Chromium for a known reason, with what they give now. A row that gives anything else fails,
    /// also when it is right: then take it out of here.
    /// A browser takes the focus from a button that gets disabled. The core does so only for a hidden node.
    const LIMITS: &[(&str, &str, &str)] = &[("disable", "Space -Space", "duP")];

    const PAGE: &str = r#"
        var first = "", x, gone = true, other = __bn.create(0);
        __bn.attr(other, "role", "button");
        __bn.handlers(other, 1);
        __bn.insert(__bn.root(), other, null);
        function say(what) { __bn.invokeModule("Row", "heard", [what]); }
        function next() {
            first = __bn.invokeModule("Row", "first", []);
            if (!gone) __bn.remove(__bn.root(), x);
            gone = false;
            x = __bn.create(0);
            __bn.attr(x, "role", "button");
            __bn.attr(x, "style", "width: 50px; height: 20px");
            __bn.handlers(x, PRESS);
            __bn.insert(__bn.root(), x, other);
            __bn.commit();
            __bn.focus(x);
            __bn.commit();
        }
        globalThis.__bnDispatch = function (key, type, payload, extra) {
            if (key !== __bn.key(x)) return 0;
            if (type === "press") { say("P"); return 1; }
            if (type !== "keydown" && type !== "keyup") return 0;
            say(type === "keydown" ? "d" : "u");
            if (type === "keydown" && first === "disable") __bn.attr(x, "disabled", "");
            if (type === "keydown" && first === "remove") { __bn.remove(__bn.root(), x); gone = true; }
            if (first) __bn.commit();
            return 0;
        };
        (function wait() {
            if (__bn.invokeModule("Row", "wanted", [])) next();
            setTimeout(wait, 10);
        })();
    "#;

    #[derive(Default)]
    struct Row {
        first: String,
        wanted: bool,
        heard: String,
    }

    pub fn main() {
        let row = Arc::new(Mutex::new(Row::default()));
        let (first, wanted, heard) = (row.clone(), row.clone(), row.clone());
        let module = ModuleDefinition::new("Row")
            .raw_function("first", move |_, _, _| {
                DesktopModuleResult::Sync(Ok(JsiValue::String(first.lock().unwrap().first.clone())))
            })
            .raw_function("wanted", move |_, _, _| {
                let wanted = std::mem::take(&mut wanted.lock().unwrap().wanted);
                DesktopModuleResult::Sync(Ok(JsiValue::Bool(wanted)))
            })
            .raw_function("heard", move |_, args, _| {
                if let [JsiValue::String(what)] = args {
                    heard.lock().unwrap().heard.push_str(what);
                }
                DesktopModuleResult::Sync(Ok(JsiValue::Null))
            });
        let js = PAGE.replace("PRESS", &bake_core::style_keys::HANDLER_PRESS.to_string());
        run_desktop_window(DesktopAppConfig {
            title: "window focus".into(),
            width: 200.0,
            height: 100.0,
            bundle_bytes: js.into_bytes(),
            source_url: "window_focus.js".into(),
            modules: vec![module],
            on_window_ready: Some(Box::new(move |window, _, _| {
                let window = bake_host_gpui::visibility::extract_native_window_handle(window);
                std::thread::spawn(move || std::process::exit(run(window, &row)));
            })),
            ..Default::default()
        })
        .expect("a window");
    }

    fn run(window: usize, row: &Mutex<Row>) -> i32 {
        let pause = || std::thread::sleep(Duration::from_millis(250));
        let post = |message, w: usize, l: u32| {
            unsafe { PostMessageW(Some(HWND(window as *mut _)), message, WPARAM(w), LPARAM(l as isize)) }.expect("the window")
        };
        std::thread::sleep(Duration::from_secs(1));
        let mut wrong = 0;
        for (first, steps, chromium) in ROWS {
            *row.lock().unwrap() = Row { first: (*first).into(), wanted: true, heard: String::new() };
            pause();
            for step in steps.split(' ') {
                match step {
                    "away" => post(WM_ACTIVATE, 0, 0),
                    "back" => post(WM_ACTIVATE, 1, 0),
                    key => {
                        let (code, scan) = if key.ends_with("Space") { (0x20, 0x39 << 16) } else { (0x0d, 0x1c << 16) };
                        match key.as_bytes()[0] {
                            b'-' => post(WM_KEYUP, code, 0xc000_0001 | scan),
                            b'*' => post(WM_KEYDOWN, code, 0x4000_0001 | scan),
                            _ => post(WM_KEYDOWN, code, 1 | scan),
                        }
                    }
                }
                pause();
            }
            let heard = row.lock().unwrap().heard.clone();
            let limit = LIMITS.iter().find(|limit| (limit.0, limit.1) == (*first, *steps));
            let right = heard == limit.map_or(*chromium, |limit| limit.2);
            wrong += i32::from(!right);
            let result = match (right, limit) {
                (true, None) => "ok",
                (true, Some(_)) => "LIMIT",
                (false, _) => "FAIL",
            };
            println!("{result:5} {first:8} {steps:40} {heard:6} Chromium {chromium}");
        }
        println!("{wrong} of {} rows failed, {} known to differ from Chromium", ROWS.len(), LIMITS.len());
        i32::from(wrong > 0)
    }
}
