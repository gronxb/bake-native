//! Unified cross-platform GPUI `parity5` test host (`bakenative-parity5`) for Windows & macOS.
//!
//! Launches a frameless GPUI window at the exact requested CSS viewport (`--size WxH`), registers
//! `<bundle>/fonts/*.ttf|*.otf` into GPUI's `TextSystem` (DirectWrite on Windows, CoreText on macOS),
//! holds the `.baked` snapshot frame for `snapshot.json`/`snapshot.png`, hydrates Hermes for
//! `hydrated.json`/`hydrated.png`, waits 400ms for `hydrated-again.json`/`hydrated-again.png`,
//! and exits cleanly.
//!
//! Usage:
//!   bakenative-parity5 --bundle <dir> --size WxH --scheme light|dark --out <dir>
//!                      [--font "Bake Parity Sans"] [--inner-scroll "root=0,400;list=0,120"]
//!                      [--external-capture]

#[path = "bakenative_parity5/a11y_dump.rs"]
mod a11y_dump;
#[path = "bakenative_parity5/capture.rs"]
mod capture;
#[path = "bakenative_parity5/cli.rs"]
mod cli;

use std::cell::RefCell;
use std::rc::Rc;
use std::time::Duration;

use bake_host_gpui::element::{BakeGpuiRootElement, SvgImageCache};
use bake_host_gpui::BakeDesktopHost;
use gpui::{
    div, point, px, rgba, size, App, AppContext, Application, Bounds, Context, IntoElement,
    ParentElement, Render, Styled, Task, Window, WindowBounds, WindowDecorations, WindowOptions,
};
use serde_json::{json, Value};

use capture::{capture_window_png, platform_capture};
use cli::{load_bundle_fonts, os_label, parse_args, r3, run_action, Args};

struct Parity5View {
    host: Rc<RefCell<BakeDesktopHost>>,
    svg_cache: Rc<RefCell<SvgImageCache>>,
    drag_origin: Rc<RefCell<Option<(f32, f32)>>>,
    bg_dark: bool,
    _driver: Task<()>,
}

impl Parity5View {
    fn new(
        host: BakeDesktopHost,
        args: Rc<Args>,
        hbc_bytes: Vec<u8>,
        baked_bytes: Option<Vec<u8>>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let shared_media = host.shared_media_cache();
        let host = Rc::new(RefCell::new(host));
        let svg_cache = Rc::new(RefCell::new(SvgImageCache::with_shared(
            Some(args.bundle.clone()),
            shared_media,
        )));
        let scale = window.scale_factor();
        let bg_dark = args.scheme == "dark";
        let mut has_baked = false;
        {
            let mut h = host.borrow_mut();
            h.ensure_text_system(window.text_system().clone());
            h.set_environment(bg_dark, scale, false, "en-US");
            h.set_viewport(args.width, args.height, scale);
            if let Some(baked) = &baked_bytes {
                if h.load_baked_first_frame(baked, Some(&hbc_bytes)).is_ok() {
                    has_baked = true;
                }
            }
            h.commit_current();
        }
        platform_capture::make_window_borderless(args.width as f64, args.height as f64);

        let driver = cx.spawn(async move |this, cx| {
            let errors: Rc<RefCell<Vec<String>>> = Rc::new(RefCell::new(Vec::new()));
            let write_json = |name: &str, v: &Value| {
                let p = args.out.join(name);
                if let Ok(s) = serde_json::to_string_pretty(v) {
                    let _ = std::fs::write(&p, s);
                }
            };

            // Give GPUI 2 frames to paint the held snapshot (or initial frame)
            cx.background_executor().timer(Duration::from_millis(350)).await;

            if has_baked {
                if let Err(e) = capture_window_png(&args.out, "snapshot", args.external_capture) {
                    errors.borrow_mut().push(e);
                }
                let snap = json!({
                    "phase": "frame",
                    "viewport": [r3(args.width as f64), r3(args.height as f64)],
                    "window": [r3(args.width as f64), r3(args.height as f64)],
                    "scale": r3(scale as f64),
                    "colorScheme": args.scheme,
                    "os": os_label(),
                    "errors": *errors.borrow(),
                });
                write_json("snapshot.json", &snap);
            }

            // Phase 2: hydrate Hermes, adopt baked tree, and apply optional innerScroll
            let mut inner_scrolled = serde_json::Map::new();
            let boot_res = this.update(cx, |view, cx| {
                let mut h = view.host.borrow_mut();
                let source_url = args.bundle.join("app.hbc").to_string_lossy().into_owned();
                if let Err(e) = h.boot_hermes_and_eval(&hbc_bytes, &source_url) {
                    errors.borrow_mut().push(format!("boot_hermes: {e}"));
                }
                for (id, x, y) in &args.inner_scroll {
                    let tid = if id == "root" { None } else { Some(id.as_str()) };
                    if let Some((ox, oy)) = h.scroll_container_for_test(tid, *x, *y) {
                        inner_scrolled.insert(id.clone(), json!([r3(ox as f64), r3(oy as f64)]));
                    } else {
                        errors
                            .borrow_mut()
                            .push(format!("--inner-scroll: no container with data-testid {id}"));
                    }
                }
                h.flush_due_timers();
                h.flush_rafs();
                h.commit_current();
                cx.notify();
            });
            if boot_res.is_err() {
                return;
            }

            if let Some(text) = &args.ready_text {
                let spec = format!("text:{text}");
                let end = std::time::Instant::now() + Duration::from_secs(30);
                loop {
                    let ready = this.update(cx, |view, cx| {
                        let mut h = view.host.borrow_mut();
                        h.drain_host_commands();
                        h.flush_due_timers();
                        h.flush_rafs();
                        h.commit_current();
                        cx.notify();
                        h.has_test_target(&spec)
                    });
                    match ready {
                        Err(_) => return,
                        Ok(true) => break,
                        Ok(false) if std::time::Instant::now() > end => {
                            errors.borrow_mut().push(format!("no text \"{text}\" after 30 s"));
                            break;
                        }
                        Ok(false) => cx.background_executor().timer(Duration::from_millis(50)).await,
                    }
                }
            }

            if !args.actions.is_empty() {
                cx.background_executor().timer(Duration::from_millis(120)).await;
                for act in &args.actions {
                    let _ = this.update(cx, |view, cx| {
                        let mut h = view.host.borrow_mut();
                        if let Err(e) = run_action(&mut h, act, true) {
                            errors.borrow_mut().push(e);
                        }
                        h.flush_due_timers();
                        h.flush_rafs();
                        h.commit_current();
                        cx.notify();
                    });
                    cx.background_executor().timer(Duration::from_millis(120)).await;
                }
            }

            // Settle async dynamic imports, WebGPU device/pipeline init + first GPU readback,
            // timers, and bundled images before capturing. Static screens finish after 2 idle ticks.
            cx.background_executor().timer(Duration::from_millis(250)).await;
            let mut idle_ticks = 0u32;
            for tick in 0..10u32 {
                let mut still_busy = false;
                let _ = this.update(cx, |view, cx| {
                    let mut h = view.host.borrow_mut();
                    if tick == 0 {
                        h.wait_for_pending_images(Duration::from_secs(5));
                    }
                    h.drain_host_commands();
                    let timers = h.flush_due_timers();
                    let rafs = h.flush_rafs();
                    h.commit_current();
                    still_busy = timers > 0 || rafs > 0 || h.has_pending_rafs();
                    cx.notify();
                });
                if still_busy {
                    idle_ticks = 0;
                } else {
                    idle_ticks += 1;
                    if idle_ticks >= 2 && tick >= 2 {
                        break;
                    }
                }
                cx.background_executor().timer(Duration::from_millis(120)).await;
            }

            if let Err(e) = capture_window_png(&args.out, "hydrated", args.external_capture) {
                errors.borrow_mut().push(e);
            }
            let _ = std::fs::copy(
                args.out.join("hydrated.png"),
                args.out.join("hydrated-screen.png"),
            );

            let dump1 = this.update(cx, |view, _cx| {
                let h = view.host.borrow();
                let tree: Value = serde_json::from_str(&h.layout_dump_json_with(&view.svg_cache.borrow().drawn_text))
                    .unwrap_or_else(|_| json!({"nodes": []}));
                let phase = if h.baked_loaded { "adopted" } else { "mounted" };
                let diff_count = if h.baked_loaded {
                    h.views_created_on_adopt
                } else {
                    0
                };
                let mut obj = json!({
                    "phase": phase,
                    "viewport": [r3(args.width as f64), r3(args.height as f64)],
                    "window": [r3(args.width as f64), r3(args.height as f64)],
                    "scale": r3(scale as f64),
                    "colorScheme": args.scheme,
                    "os": os_label(),
                    "tree": tree,
                    "launch": {
                        "phase": phase,
                        "matched": h.views_before_hermes,
                        "viewsCreated": h.views_created_on_adopt,
                        "detail": if diff_count == 0 { "adopted".to_owned() } else { format!("{diff_count} views created on adopt") }
                    },
                    "adoption": {
                        "visible_differences": diff_count,
                        "check": if diff_count > 0 { format!("{diff_count} view(s) created on adopt") } else { String::new() }
                    },
                    "errors": *errors.borrow(),
                });
                if !inner_scrolled.is_empty() {
                    obj["innerScrolled"] = Value::Object(inner_scrolled.clone());
                }
                #[cfg(target_os = "windows")]
                if let Some(hdr) = h.chrome_headers().first() {
                    if hdr.bounds.h > 0.0 {
                        let bh = r3(hdr.bounds.h as f64);
                        obj["header"] = json!({
                            "title": hdr.title,
                            "subtitle": hdr.subtitle,
                            "largeTitle": hdr.large_title,
                        });
                        obj["navigationBar"] = json!({
                            "frame": [0.0, 0.0, r3(hdr.bounds.w as f64), bh],
                        });
                        obj["viewportInWindow"] = json!([
                            0.0,
                            bh,
                            r3(args.width as f64),
                            r3((args.height as f64 - bh).max(0.0)),
                        ]);
                    }
                }
                if let Some(tb) = h.chrome_tab_bars().first() {
                    let ids: Vec<String> = tb.items.iter().map(|it| it.id.clone()).collect();
                    let sel = tb
                        .items
                        .iter()
                        .find(|it| it.selected)
                        .map(|it| it.id.clone())
                        .unwrap_or_default();
                    obj["coreTabBar"] = json!({
                        "items": ids,
                        "selected": sel,
                    });
                    if let Some(toolbar_state) = platform_capture::sync_tab_toolbar(tb) {
                        obj["tabToolbar"] = toolbar_state;
                    }
                }
                obj
            });
            if let Ok(d1) = dump1 {
                write_json("hydrated.json", &d1);
            }

            // Phase 3: 400ms later, capture again for determinism & stillness check
            cx.background_executor().timer(Duration::from_millis(400)).await;
            if let Err(e) = capture_window_png(&args.out, "hydrated-again", args.external_capture) {
                errors.borrow_mut().push(e);
            }
            let dump2 = this.update(cx, |view, _cx| {
                let h = view.host.borrow();
                let tree: Value = serde_json::from_str(&h.layout_dump_json_with(&view.svg_cache.borrow().drawn_text))
                    .unwrap_or_else(|_| json!({"nodes": []}));
                let phase = if h.baked_loaded { "adopted" } else { "mounted" };
                json!({
                    "phase": phase,
                    "viewport": [r3(args.width as f64), r3(args.height as f64)],
                    "window": [r3(args.width as f64), r3(args.height as f64)],
                    "scale": r3(scale as f64),
                    "colorScheme": args.scheme,
                    "os": os_label(),
                    "tree": tree,
                    "errors": *errors.borrow(),
                })
            });
            if let Ok(d2) = dump2 {
                write_json("hydrated-again.json", &d2);
            }

            let _ = cx.update(|cx| cx.quit());
        });

        Self {
            host,
            svg_cache,
            drag_origin: Rc::new(RefCell::new(None)),
            bg_dark,
            _driver: driver,
        }
    }
}

impl Render for Parity5View {
    fn render(&mut self, window: &mut Window, _cx: &mut Context<Self>) -> impl IntoElement {
        // A draw can schedule another frame to present its asynchronous GPU readback.
        let mut host = self.host.borrow_mut();
        if host.flush_rafs() > 0 {
            host.commit_current();
        }
        if host.has_pending_rafs() {
            window.request_animation_frame();
        }
        let bg = if self.bg_dark {
            rgba(0x000000FF)
        } else {
            rgba(0xFFFFFFFF)
        };
        div()
            .size_full()
            .overflow_hidden()
            .bg(bg)
            .child(BakeGpuiRootElement {
                host: self.host.clone(),
                svg_cache: self.svg_cache.clone(),
                drag_origin: self.drag_origin.clone(),
                focus_handle: None,
                ime_register: None,
                select_menu: None,
            })
    }
}

fn main() {
    let args = match parse_args() {
        Ok(a) => Rc::new(a),
        Err(e) => {
            eprintln!("bakenative-parity5: {e}");
            std::process::exit(1);
        }
    };
    if let Err(e) = std::fs::create_dir_all(&args.out) {
        eprintln!("bakenative-parity5: create {}: {e}", args.out.display());
        std::process::exit(1);
    }

    let hbc_path = args.bundle.join("app.hbc");
    let hbc_bytes = std::fs::read(&hbc_path).unwrap_or_else(|e| {
        eprintln!("bakenative-parity5: read {}: {e}", hbc_path.display());
        std::process::exit(1);
    });
    let baked_bytes = std::fs::read(args.bundle.join("frame.baked"))
        .or_else(|_| std::fs::read(args.bundle.join("app.baked")))
        .ok();
    if args.a11y_only {
        a11y_dump::run_a11y_only(&args, &hbc_bytes, baked_bytes.as_deref());
        return;
    }
    let fonts = load_bundle_fonts(&args.bundle);
    let ellipsis_cmap_glyph = fonts
        .iter()
        .find_map(|b| bake_host_gpui::host::ttf_cmap_glyph_id(b, '\u{2026}'));

    let app_args = args.clone();
    Application::new().run(move |cx: &mut App| {
        if !fonts.is_empty() {
            if let Err(e) = cx.text_system().add_fonts(fonts) {
                eprintln!("bakenative-parity5: add_fonts failed: {e:?}");
            }
        }
        let mut host = BakeDesktopHost::new(app_args.width, app_args.height, 1.0);
        host.set_bundle_dir(Some(app_args.bundle.clone()));
        host.set_default_font_family(Some(app_args.font.clone()), true);
        host.set_ellipsis_cmap_glyph(ellipsis_cmap_glyph);
        host.set_environment(app_args.scheme == "dark", 1.0, false, "en-US");
        host.try_load_sibling_css(&app_args.bundle);

        let bounds = Bounds {
            origin: point(px(40.0), px(40.0)),
            size: size(px(app_args.width), px(app_args.height)),
        };
        let win_args = app_args.clone();
        let _ = cx.open_window(
            WindowOptions {
                window_bounds: Some(WindowBounds::Windowed(bounds)),
                titlebar: None,
                window_decorations: Some(WindowDecorations::Client),
                focus: false,
                show: true,
                ..Default::default()
            },
            move |window, cx| {
                cx.new(|cx| Parity5View::new(host, win_args, hbc_bytes, baked_bytes, window, cx))
            },
        );
    });
}
