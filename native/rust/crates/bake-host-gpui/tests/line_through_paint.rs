//! Where the desktop painters put a line-through, read from the pixels of a real window (#442).
//!
//! It has its own `main`: AppKit wants the window on the main thread, which libtest does not give. Each case is a
//! process of its own. It is not in the default test run: it needs a visible window that may be captured.
//! `cargo test -p bake-host-gpui --test line_through_paint`
//!
//! Chromium 159 confirmed the rule of the expected numbers in 114 of 114 lines (docs/design/text-line-through.md).

#[allow(dead_code)]
#[path = "../src/bin/bakenative_parity5/capture.rs"]
mod capture;

use std::cell::RefCell;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::rc::Rc;
use std::time::Duration;

use bake_core::tags::Tag;
use bake_host_gpui::BakeDesktopHost;
use bake_host_gpui::element::{BakeGpuiRootElement, SvgImageCache};
use gpui::{
    App, AppContext, Application, Bounds, Context, IntoElement, ParentElement, Render, Styled, Window, WindowBounds,
    WindowDecorations, WindowOptions, div, point, px, rgba, size,
};

const WIDTH: f32 = 240.0;
const HEIGHT: f32 = 200.0;
/// The struck text stands this far below the same text without a line.
const STEP: u32 = 100;
const FONT_SIZE: f32 = 40.0;
/// Bake Parity Sans at 40 px: 2376 / 2048 * 40 = 46.4.
const ASCENT: f32 = 46.0;
/// The middle of the gap in "H   H", clear of both letters.
const GAP: u32 = 45;

/// The painters: macOS draws a font of the system and one of the app in two ways. Windows has one way for both.
const CASES: [(&str, &str); 2] = [("system font", "Bake Parity Sans"), ("app font", "Probe")];

fn main() {
    if !cfg!(any(target_os = "macos", target_os = "windows")) {
        return println!("BakeNative has desktop apps on macOS and Windows only");
    }
    let args: Vec<String> = std::env::args().skip(1).collect();
    if let [flag, family, dir] = args.as_slice() {
        if flag == "--child" {
            return child(family.clone(), PathBuf::from(dir));
        }
    }
    let mut failed = false;
    for (name, family) in CASES {
        let result = check(family);
        println!("{} {name}: {}", if result.is_ok() { "ok  " } else { "FAIL" }, result.as_ref().unwrap_or_else(|e| e));
        failed |= result.is_err();
    }
    std::process::exit(failed.into());
}

/// Top and thickness in CSS px as Chromium computes them, for a text with this baseline.
fn chromium(baseline: f32) -> (f32, f32) {
    let thickness = (FONT_SIZE / 10.0).max(1.0);
    let box_top = (baseline - ASCENT).round();
    ((box_top + 2.0 * ASCENT / 3.0 - thickness / 2.0 + 0.5).floor(), thickness.floor())
}

fn check(family: &str) -> Result<String, String> {
    let dir = std::env::temp_dir().join(format!("bake-line-through-{}-{}", std::process::id(), family.replace(' ', "-")));
    let result = capture_case(family, &dir).and_then(|image| judge(&image));
    let _ = std::fs::remove_dir_all(&dir);
    result
}

fn capture_case(family: &str, dir: &Path) -> Result<image::RgbaImage, String> {
    let text = |e: std::io::Error| e.to_string();
    std::fs::create_dir_all(dir.join("fonts")).map_err(text)?;
    let font = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../../tests/e2e/parity5/fonts/BakeParitySans-Regular.ttf");
    std::fs::copy(&font, dir.join("fonts/BakeParitySans-Regular.ttf")).map_err(|e| format!("{}: {e}", font.display()))?;
    let manifest = r#"{"fonts":[{"css":"font-family: Probe; src: url(\"fonts/BakeParitySans-Regular.ttf\");"}]}"#;
    std::fs::write(dir.join("manifest.json"), manifest).map_err(text)?;
    let out = Command::new(std::env::current_exe().map_err(text)?)
        .args(["--child", family])
        .arg(dir)
        .output()
        .map_err(text)?;
    image::open(dir.join("window.png"))
        .map(|image| image.to_rgba8())
        .map_err(|e| format!("no picture of the window ({e}): {}", String::from_utf8_lossy(&out.stderr)))
}

fn judge(image: &image::RgbaImage) -> Result<String, String> {
    let scale = image.width() as f32 / WIDTH;
    let device = |css: u32| (css as f32 * scale).round() as u32;
    let dark = |x: u32, y: u32| image.get_pixel(x, y).0[0] < 128;
    let (plain, struck) = (0..device(STEP), device(STEP)..image.height());

    let letter = plain.clone().rev().find(|&y| (0..device(30)).any(|x| dark(x, y)));
    let baseline = (letter.ok_or("the text was not drawn")? + 1) as f32 / scale + STEP as f32;
    if plain.clone().any(|y| dark(device(GAP), y)) {
        return Err("the column of the gap has ink without a line: this proves nothing".into());
    }
    let rows: Vec<u32> = struck.filter(|&y| dark(device(GAP), y)).collect();
    let (Some(first), Some(last)) = (rows.first(), rows.last()) else {
        return Err("no line was drawn".into());
    };
    let got = (*first as f32 / scale, (last - first + 1) as f32 / scale);
    let want = chromium(baseline);
    let seen = format!(
        "baseline {baseline}, scale {scale}: the line is at {:?} from it and {:?} thick, expected {:?} and {:?}",
        got.0 - baseline, got.1, want.0 - baseline, want.1
    );
    if got == want { Ok(seen) } else { Err(seen) }
}

struct Page {
    host: Rc<RefCell<BakeDesktopHost>>,
    svg_cache: Rc<RefCell<SvgImageCache>>,
}

impl Render for Page {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        div().size_full().bg(rgba(0xFFFF_FFFF)).child(BakeGpuiRootElement {
            host: self.host.clone(),
            svg_cache: self.svg_cache.clone(),
            drag_origin: Rc::new(RefCell::new(None)),
            focus_handle: None,
            ime_register: None,
            select_menu: None,
        })
    }
}

fn child(family: String, dir: PathBuf) {
    Application::new().run(move |cx: &mut App| {
        let font = std::fs::read(dir.join("fonts/BakeParitySans-Regular.ttf")).expect("the font");
        cx.text_system().add_fonts(vec![font.into()]).expect("a font GPUI can load");
        let mut host = BakeDesktopHost::new(WIDTH, HEIGHT, 1.0);
        host.set_bundle_dir(Some(dir.clone()));
        host.set_default_font_family(Some("Bake Parity Sans".into()));
        host.load_stylesheet(&format!(
            "body {{ margin: 0 }}
             .text {{ height: {STEP}px; font-family: '{family}'; font-size: {FONT_SIZE}px; line-height: 58px; color: #000 }}
             .struck {{ text-decoration: line-through }}"
        ));
        unsafe {
            let doc = host.document_mut();
            for class in ["text", "text struck"] {
                let row = doc.create_node(Tag::View);
                doc.set_class_list(row, class);
                doc.insert_node(doc.root, row, std::ptr::null_mut());
                let text = doc.create_node(Tag::Text);
                doc.set_text(text, "H\u{a0}\u{a0}\u{a0}H");
                doc.insert_node(row, text, std::ptr::null_mut());
            }
        }
        let options = WindowOptions {
            window_bounds: Some(WindowBounds::Windowed(Bounds {
                origin: point(px(40.0), px(40.0)),
                size: size(px(WIDTH), px(HEIGHT)),
            })),
            titlebar: None,
            window_decorations: Some(WindowDecorations::Client),
            focus: false,
            show: true,
            ..Default::default()
        };
        cx.open_window(options, move |window, cx| {
            let scale = window.scale_factor();
            host.ensure_text_system(window.text_system().clone());
            host.set_environment(false, scale, false, "en-US");
            host.set_viewport(WIDTH, HEIGHT, scale);
            host.commit_current();
            capture::platform_capture::make_window_borderless(f64::from(WIDTH), f64::from(HEIGHT));
            let shared = host.shared_media_cache();
            cx.new(|cx: &mut Context<Page>| {
                cx.spawn(async move |_, cx| {
                    // The time the parity host gives the first frame, and some more.
                    cx.background_executor().timer(Duration::from_millis(700)).await;
                    if let Err(e) = capture::capture_window_png(&dir, "window", false) {
                        eprintln!("{e}");
                    }
                    let _ = cx.update(|cx| cx.quit());
                })
                .detach();
                Page {
                    host: Rc::new(RefCell::new(host)),
                    svg_cache: Rc::new(RefCell::new(SvgImageCache::with_shared(None, shared))),
                }
            })
        })
        .expect("a window");
    });
}
