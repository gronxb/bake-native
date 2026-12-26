//! A picture that is drawn larger than its pixels shows only its own colours, up to its edges.
//!
//! GPUI packs the pictures of a window side by side in one texture and reads them with a linear
//! filter, which can reach the picture next to it. So a bright picture is painted first, then a
//! small one with a dark border, enlarged in several ways, in a real window. Each pixel on the
//! screen is compared with a linear filter that stops at the picture's edge, as in Chromium.
//!
//! A second page has more enlarged pictures than a window makes copies for. It stands still, so
//! after the first copies no further one may start.
//!
//! The window must be on screen: a hidden one draws nothing that can be read.
//! It has its own `main`: AppKit wants the window on the main thread, which libtest does not give.
//! `BAKE_CHECK_DESKTOP_TESTS=1 cargo test --test picture_edges`; without the variable it is skipped, because the
//! computer belongs to a person. A line with SETUP says that the test itself did not work.

#[path = "../src/bin/bakenative_parity5/capture.rs"]
mod capture;

use std::cell::RefCell;
use std::io::Cursor;
use std::rc::Rc;
use std::time::Duration;

use bake_core::tags::Tag;
use bake_host_gpui::element::{BakeGpuiRootElement, SvgImageCache};
use bake_host_gpui::images::decode_media_from_bytes;
use bake_host_gpui::{BakeDesktopHost, SharedMediaCache};
use gpui::{
    App, AppContext, Application, AsyncApp, Bounds, Context, IntoElement, ParentElement, Render,
    Styled, Window, WindowBounds, WindowDecorations, WindowHandle, WindowOptions, div, point, px,
    size,
};
use image::{Rgb, RgbImage};

/// The page, in device pixels.
const PAGE: [u32; 2] = [400, 200];
const PAGE_COLOR: [u8; 3] = [224; 3];
const BRIGHT: [u8; 3] = [255, 0, 255];
const BORDER: [u8; 3] = [33; 3];
const TILE: u32 = 16;
/// The GPU's filter has steps of 1/256 between two pixels, and the result is rounded.
const TOLERANCE: u8 = 3;

/// The second page: pictures of 256 x 256 at 1.5 times. A copy has 768 x 768 pixels of four bytes
/// and counts twice, and a window has 32 MiB for all.
const MANY: usize = 12;
const COPIES_THAT_FIT: usize = 7;

struct Drawn {
    name: &'static str,
    /// In device pixels.
    at: [u32; 2],
    side: u32,
    radius: u32,
    background: bool,
}

const DRAWN: &[Drawn] = &[
    Drawn {
        name: "4 times",
        at: [40, 10],
        side: 64,
        radius: 0,
        background: false,
    },
    Drawn {
        name: "4 times, rounded",
        at: [120, 10],
        side: 64,
        radius: 16,
        background: false,
    },
    Drawn {
        name: "1.5 times",
        at: [200, 10],
        side: 24,
        radius: 0,
        background: false,
    },
    Drawn {
        name: "4 times, as a background",
        at: [240, 10],
        side: 64,
        radius: 0,
        background: true,
    },
];

/// A dark border of one pixel around four colours.
fn tile() -> RgbImage {
    RgbImage::from_fn(TILE, TILE, |x, y| {
        let last = TILE - 1;
        Rgb(match (x, y) {
            _ if x == 0 || y == 0 || x == last || y == last => BORDER,
            _ if x < TILE / 2 && y < TILE / 2 => [229, 57, 53],
            _ if y < TILE / 2 => [67, 160, 71],
            _ if x < TILE / 2 => [30, 136, 229],
            _ => [253, 216, 53],
        })
    })
}

/// The pixel of the tile drawn at `side`: linear between the centres of its pixels, and the
/// outermost pixel up to the edge.
fn expected(tile: &RgbImage, side: u32, x: u32, y: u32) -> [f32; 3] {
    let place = |at: u32| {
        let at = (at as f32 + 0.5) * TILE as f32 / side as f32 - 0.5;
        let at = at.clamp(0.0, (TILE - 1) as f32);
        let first = at.floor();
        (first as u32, (first as u32 + 1).min(TILE - 1), at - first)
    };
    let ((x0, x1, fx), (y0, y1, fy)) = (place(x), place(y));
    std::array::from_fn(|c| {
        let read = |x, y| f32::from(tile.get_pixel(x, y).0[c]);
        let row = |y| read(x0, y) * (1.0 - fx) + read(x1, y) * fx;
        row(y0) * (1.0 - fy) + row(y1) * fy
    })
}

fn wrong(seen: [u8; 3], expected: [f32; 3]) -> bool {
    seen.iter()
        .zip(expected)
        .any(|(&seen, expected)| (f32::from(seen) - expected).abs() > f32::from(TOLERANCE))
}

/// What of the picture is wrong: its outermost pixels at each edge, and the rest.
fn check(screen: &RgbImage, drawn: &Drawn) -> Result<String, String> {
    let (tile, side) = (tile(), drawn.side);
    let seen = |x: u32, y: u32| screen.get_pixel(drawn.at[0] + x, drawn.at[1] + y).0;
    let is_wrong = |x, y| wrong(seen(x, y), expected(&tile, side, x, y));
    // Where the corners are not cut.
    let straight = |along: u32| (drawn.radius..side - drawn.radius).contains(&along);
    let middle = side / 2;
    let last = side - 1;
    let mut errors = Vec::new();
    type At = fn(u32, u32) -> (u32, u32);
    let edges: [(&str, At); 4] = [
        ("left", |along, _| (0, along)),
        ("top", |along, _| (along, 0)),
        ("right", |along, last| (last, along)),
        ("bottom", |along, last| (along, last)),
    ];
    for (edge, at) in edges {
        let bad = (0..side).filter(|&along| straight(along)).filter(|&along| {
            let (x, y) = at(along, last);
            is_wrong(x, y)
        });
        let count = bad.count();
        if count > 0 {
            let (x, y) = at(middle, last);
            errors.push(format!("{edge} {:?} ({count} pixels)", seen(x, y)));
        }
    }
    let inside = (1..last)
        .flat_map(|y| (1..last).map(move |x| (x, y)))
        .filter(|&(x, y)| straight(x) || straight(y))
        .filter(|&(x, y)| is_wrong(x, y))
        .count();
    if inside > 0 {
        errors.push(format!("{inside} pixels inside"));
    }
    if errors.is_empty() {
        Ok(format!("every pixel, the border is {BORDER:?}"))
    } else {
        Err(format!(
            "{}, expected {BORDER:?} at the edges",
            errors.join(", ")
        ))
    }
}

struct Page {
    host: Rc<RefCell<BakeDesktopHost>>,
    images: Rc<RefCell<SvgImageCache>>,
}

impl Render for Page {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        div().size_full().child(BakeGpuiRootElement {
            host: self.host.clone(),
            svg_cache: self.images.clone(),
            drag_origin: Default::default(),
            focus_handle: None,
            ime_register: None,
            select_menu: None,
        })
    }
}

fn png(picture: &RgbImage) -> Vec<u8> {
    let mut bytes = Cursor::new(Vec::new());
    picture
        .write_to(&mut bytes, image::ImageFormat::Png)
        .expect("a PNG");
    bytes.into_inner()
}

/// The bright picture at its own size, then the enlarged ones.
fn page(window: &Window) -> Page {
    let scale = window.scale_factor();
    let css = |device: u32| device as f32 / scale;
    let shared = SharedMediaCache::default();
    let mut put = |name: &str, picture: &RgbImage| {
        shared.set_ready(
            name,
            decode_media_from_bytes(&png(picture)).expect("a picture"),
        );
    };
    put(
        "asset://bright.png",
        &RgbImage::from_pixel(TILE, TILE, Rgb(BRIGHT)),
    );
    let place = |[x, y]: [u32; 2], side: u32, radius: u32| {
        format!(
            "position: absolute; left: {}px; top: {}px; width: {w}px; height: {w}px; border-radius: {}px",
            css(x),
            css(y),
            css(radius),
            w = css(side)
        )
    };
    let mut style = format!(
        ".page {{ width: {}px; height: {}px; background-color: rgb(224, 224, 224) }} .bright {{ {} }}",
        css(PAGE[0]),
        css(PAGE[1]),
        place([10, 10], TILE, 0)
    );
    let mut script = format!(
        "function make(tag, name, parent) {{ var node = __bn.create(tag); __bn.className(node, name); \
           __bn.insert(parent, node, null); return node; }} \
         var page = make({view}, 'page', __bn.root()); \
         __bn.image(make({image}, 'bright', page), 'asset://bright.png');",
        view = Tag::View as u32,
        image = Tag::Image as u32
    );
    for (i, drawn) in DRAWN.iter().enumerate() {
        // Each has a picture of its own, so that none shows another one's.
        let source = format!("asset://tile{i}.png");
        put(&source, &tile());
        style += &format!(" .tile{i} {{ {}", place(drawn.at, drawn.side, drawn.radius));
        if drawn.background {
            style += &format!("; background-image: url(\"{source}\"); background-size: 100% 100%");
            script += &format!("make({}, 'tile{i}', page);", Tag::View as u32);
        } else {
            script += &format!(
                "__bn.image(make({}, 'tile{i}', page), '{source}');",
                Tag::Image as u32
            );
        }
        style += " }";
    }
    script += "__bn.commit();";
    start(window, &style, &script, shared)
}

/// More enlarged pictures than there is room for copies of, one over the other.
fn page_of_many(window: &Window) -> Page {
    let scale = window.scale_factor();
    let shared = SharedMediaCache::default();
    let mut style = format!(
        ".many {{ position: absolute; left: 0px; top: 0px; width: {w}px; height: {w}px }}",
        w = 384.0 / scale
    );
    style += " .page { width: 100%; height: 100% }";
    let mut script = format!(
        "var page = __bn.create({}); __bn.className(page, 'page'); \
         __bn.insert(__bn.root(), page, null); var node;",
        Tag::View as u32
    );
    for i in 0..MANY {
        let source = format!("asset://many{i}.png");
        let picture = RgbImage::from_pixel(256, 256, Rgb([i as u8 * 20, 90, 160]));
        shared.set_ready(
            &source,
            decode_media_from_bytes(&png(&picture)).expect("a picture"),
        );
        script += &format!(
            "node = __bn.create({}); __bn.className(node, 'many'); \
             __bn.insert(page, node, null); __bn.image(node, '{source}');",
            Tag::Image as u32
        );
    }
    script += "__bn.commit();";
    start(window, &style, &script, shared)
}

fn start(window: &Window, style: &str, script: &str, shared: SharedMediaCache) -> Page {
    let scale = window.scale_factor();
    let css = |device: u32| device as f32 / scale;
    let mut host = BakeDesktopHost::new(css(PAGE[0]), css(PAGE[1]), scale);
    host.ensure_text_system(window.text_system().clone());
    host.set_environment(false, scale, false, "en-US");
    host.load_stylesheet(style);
    host.boot_hermes_and_eval(script.as_bytes(), "picture_edges.js")
        .expect("the script runs");
    host.commit_current();
    Page {
        host: Rc::new(RefCell::new(host)),
        images: Rc::new(RefCell::new(SvgImageCache::with_shared(None, shared))),
    }
}

fn open(cx: &mut App) -> WindowHandle<Page> {
    // At one CSS px a device pixel the window is large enough at every scale.
    let (width, height) = (PAGE[0] as f32, PAGE[1] as f32);
    let options = WindowOptions {
        window_bounds: Some(WindowBounds::Windowed(Bounds {
            origin: point(px(40.0), px(40.0)),
            size: size(px(width), px(height)),
        })),
        titlebar: None,
        window_decorations: Some(WindowDecorations::Client),
        focus: false,
        show: true,
        ..Default::default()
    };
    cx.open_window(options, |window, cx| {
        let page = page(window);
        capture::platform_capture::make_window_borderless(width.into(), height.into());
        cx.new(|_| page)
    })
    .expect("a window")
}

/// The window's pixels, once the bright picture and the page are where they belong.
fn read_screen() -> Result<RgbImage, String> {
    let folder = std::env::temp_dir().join(format!("bake-picture-edges-{}", std::process::id()));
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let screen = capture::capture_window_png(&folder, "screen", false)
        .and_then(|()| image::open(folder.join("screen.png")).map_err(|e| e.to_string()));
    let _ = std::fs::remove_dir_all(&folder);
    let screen = screen?.into_rgb8();
    let (w, h) = screen.dimensions();
    if w < PAGE[0] || h < PAGE[1] {
        return Err(format!(
            "the capture has {w} x {h} pixels, the page {} x {}",
            PAGE[0], PAGE[1]
        ));
    }
    for (name, at, color) in [
        ("bright picture", [18, 18], BRIGHT),
        // Not at the edge: Windows leaves the outermost 8 pixels of the window out.
        ("page", [20, 150], PAGE_COLOR),
    ] {
        let seen = screen.get_pixel(at[0], at[1]).0;
        if wrong(seen, color.map(f32::from)) {
            return Err(format!(
                "the {name} is {seen:?} at {at:?}, expected {color:?}"
            ));
        }
    }
    Ok(screen)
}

async fn wait(cx: &mut AsyncApp, ms: u64) {
    cx.background_executor()
        .timer(Duration::from_millis(ms))
        .await;
}

/// Until the page is drawn with all its copies. Returns how many were started.
async fn settle(window: WindowHandle<Page>, cx: &mut AsyncApp) -> usize {
    let mut copies = (0, 0);
    for _ in 0..40 {
        wait(cx, 250).await;
        copies = window
            .update(cx, |page, _, _| {
                let images = page.images.borrow();
                (images.copies_started(), images.copies_being_made())
            })
            .unwrap_or_else(|error| setup_failed(&error.to_string()));
        if copies.0 > 0 && copies.1 == 0 {
            // The last copy orders one more frame.
            wait(cx, 1000).await;
            return copies.0;
        }
    }
    println!(
        "FAIL copies: {} started, {} not ready after 10 seconds",
        copies.0, copies.1
    );
    std::process::exit(1);
}

fn setup_failed(error: &str) -> ! {
    println!("FAIL SETUP: {error}");
    std::process::exit(1);
}

/// Draws the second page many times and counts the copies.
async fn check_many(window: WindowHandle<Page>, cx: &mut AsyncApp) -> Result<String, String> {
    let changed = window.update(cx, |page, window, _| {
        *page = page_of_many(window);
        window.refresh();
    });
    changed.unwrap_or_else(|error| setup_failed(&error.to_string()));
    let first = settle(window, cx).await;
    for _ in 0..10 {
        let _ = window.update(cx, |_, window, _| window.refresh());
        wait(cx, 100).await;
    }
    let after = settle(window, cx).await;
    let result = format!("{first} copies for {MANY} pictures, {after} after 10 more frames");
    if (first, after) == (COPIES_THAT_FIT, COPIES_THAT_FIT) {
        Ok(result)
    } else {
        Err(format!("{result}, expected {COPIES_THAT_FIT} both times"))
    }
}

fn main() {
    if !cfg!(any(target_os = "macos", target_os = "windows")) {
        return println!("SKIPPED picture_edges: BakeNative has desktop apps on macOS and Windows only");
    }
    if std::env::var("BAKE_CHECK_DESKTOP_TESTS").as_deref() != Ok("1") {
        return println!("SKIPPED picture_edges: it opens a window and reads the screen (BAKE_CHECK_DESKTOP_TESTS=1 runs it)");
    }
    Application::new().run(|cx: &mut App| {
        let window = open(cx);
        cx.spawn(async move |cx| {
            settle(window, cx).await;
            let scale = window.update(cx, |_, window, _| window.scale_factor());
            println!("the window's scale: {scale:?}");
            let screen = read_screen().unwrap_or_else(|error| setup_failed(&error));
            let mut results: Vec<_> = DRAWN
                .iter()
                .map(|drawn| (drawn.name, check(&screen, drawn)))
                .collect();
            results.push(("more than fit", check_many(window, cx).await));
            let mut failed = false;
            for (name, result) in results {
                let word = if result.is_ok() { "ok  " } else { "FAIL" };
                println!("{word} {name}: {}", result.as_ref().unwrap_or_else(|e| e));
                failed |= result.is_err();
            }
            println!("RAN picture_edges on {}: {}", std::env::consts::OS, if failed { "failed" } else { "passed" });
            std::process::exit(failed.into());
        })
        .detach();
    });
}
