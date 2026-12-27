//! Where the desktop painters put an underline and a line-through, read from the pixels of a real window (#442, #1007).
//!
//! It has its own `main`: AppKit wants the window on the main thread, which libtest does not give. Each case is a
//! process of its own. It is not in the default test run: it needs a visible window that may be captured.
//! `cargo test -p bake-host-gpui --test text_lines_paint`
//!
//! The expected rows are the ones Chromium drew at the scale of the window (`text-lines.tsv`).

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
const HEIGHT: f32 = 384.0;
/// Four rows: plain, struck, underlined and underlined half a device pixel lower.
/// 96 CSS px is an integer number of device pixels at all four measured scales.
const STEP: u32 = 96;
const FONT_SIZE: f32 = 40.0;
/// Bake Parity Sans has an ascent of 2376 units in an em of 2048.
const ASCENT: f32 = 2376.0 / 2048.0;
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

/// Top from the baseline and thickness, in device px, as Chromium drew them. A line that was not measured is an error.
fn chromium(line: &str, offset: &str, scale: f32) -> Result<(i32, i32), String> {
    let ascent = (ASCENT * FONT_SIZE * scale).round();
    let key = format!("{line}\t{offset}\t{scale}\t{FONT_SIZE}\t{ascent}\t");
    let row = include_str!("../../bake-text/corpus/text-lines.tsv").lines().find_map(|row| row.strip_prefix(key.as_str()));
    let cells: Vec<i32> = row.unwrap_or_default().split('\t').filter_map(|cell| cell.parse().ok()).collect();
    match cells[..] {
        [top, thickness] => Ok((top, thickness)),
        _ => Err(format!("Chromium's line was not measured: {key:?}")),
    }
}

fn check(family: &str) -> Result<String, String> {
    let dir = std::env::temp_dir().join(format!("bake-text-lines-{}-{}", std::process::id(), family.replace(' ', "-")));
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
    let letter = (0..device(STEP)).rev().find(|&y| (0..device(30)).any(|x| dark(x, y)));
    let baseline = letter.ok_or("the text was not drawn")? + 1;
    if (0..device(STEP)).any(|y| dark(device(GAP), y)) {
        return Err("the column of the gap has ink without a line: this proves nothing".into());
    }
    let (mut seen, mut wrong) = (vec![format!("scale {scale}")], false);
    for (text, line, offset) in [(1, "line-through", "-"), (2, "underline", "auto"), (3, "underline", "auto")] {
        let rows: Vec<u32> = (device(text * STEP)..device((text + 1) * STEP)).filter(|&y| dark(device(GAP), y)).collect();
        let (Some(first), Some(last)) = (rows.first(), rows.last()) else {
            return Err(format!("no {line} was drawn"));
        };
        let mut glyph = device(text * STEP) + baseline;
        if text == 3 {
            // At +0.5 both the H and the underline move one device row. Read the H above the line.
            let ink = (device(text * STEP)..*first).rev().find(|&y| (0..device(30)).any(|x| dark(x, y)));
            let actual = ink.ok_or("no glyph above the half-pixel underline")? + 1;
            if actual != glyph + 1 {
                return Err(format!("half-pixel glyph baseline {actual}, expected {}", glyph + 1));
            }
            glyph = actual;
            seen.push(format!("half-pixel glyph at {glyph}"));
        }
        let got = (*first as i32 - glyph as i32, (last - first + 1) as i32);
        let want = chromium(line, offset, scale)?;
        wrong |= got != want;
        seen.push(format!("{line}: {} from the baseline, {} thick, Chromium {} and {}", got.0, got.1, want.0, want.1));
    }
    let seen = seen.join("; ");
    if wrong { Err(seen) } else { Ok(seen) }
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
            host.load_stylesheet(&format!(
                "body {{ margin: 0 }}
                 .text {{ height: {STEP}px; font-family: '{family}'; font-size: {FONT_SIZE}px; line-height: 58px; color: #000 }}
                 .struck {{ text-decoration: line-through }}
                 .underlined {{ text-decoration: underline }}
                 .half {{ padding-top: {}px }}",
                0.5 / scale,
            ));
            unsafe {
                let doc = host.document_mut();
                for class in ["text", "text struck", "text underlined", "text underlined half"] {
                    let row = doc.create_node(Tag::View);
                    doc.set_class_list(row, class);
                    doc.insert_node(doc.root, row, std::ptr::null_mut());
                    let text = doc.create_node(Tag::Text);
                    doc.set_text(text, "H\u{a0}\u{a0}\u{a0}H");
                    doc.insert_node(row, text, std::ptr::null_mut());
                }
            }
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
