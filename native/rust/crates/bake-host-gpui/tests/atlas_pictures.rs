//! What the painters leave in GPUI's atlas, and what they must not lose. Each case paints a page for many frames in a real, hidden
//! window and counts the pictures made and not dropped yet, after each frame.
//!
//! The count is the host's own: GPUI has no public way to ask its atlas.
//! It has its own `main`: AppKit wants the window on the main thread, which libtest does not give.
//! `cargo test --test atlas_pictures [<case>…]`

use std::cell::RefCell;
use std::io::{Read, Write};
use std::rc::Rc;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

use bake_core::tags::Tag;
use bake_host_gpui::element::{BakeGpuiRootElement, SvgImageCache};
use bake_host_gpui::images::{decode_base64_str, decode_media_from_bytes};
use bake_host_gpui::{BakeDesktopHost, SharedMediaCache};
use gpui::{
    App, AppContext, Application, Bounds, Context, IntoElement, ParentElement, Render, Styled,
    Window, WindowBounds, WindowHandle, WindowOptions, div, px, size,
};

const WIDTH: f32 = 400.0;
const HEIGHT: f32 = 300.0;
/// 96 x 96 pixels, more than any page here draws. For a picture that is drawn larger than its pixels another thread
/// makes a copy, and until that ends it holds the pixels, so the picture would go some frames later.
const PNG: &str = "iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAAAAADH8yjkAAAAO0lEQVR42u3NMQ0AAAwDoEqv9KrYsQQMkB6LQCAQCAQCgUAgEAgEAoFAIBAIBAKBQCAQCAQCgUAg+BoMVB0BDwvUQvEAAAAASUVORK5CYII=";

/// 2 x 2 pixels, for turned pictures: they never get such a copy. The cache rounds their transform, which holds the scale
/// from these pixels to the screen, so a larger picture that is shown small has fewer different angles.
const SMALL_PNG: &str = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFElEQVR42mP4z8DAAMIM////ZwAAHu8E/HMcU8wAAAAASUVORK5CYII=";

#[derive(Clone, Copy)]
enum Level {
    /// After each frame there are at most so many.
    AtMost(usize),
    /// Nothing changes, so the first frame makes all there will ever be.
    AsAfterTheFirstFrame,
}

struct Case {
    name: &'static str,
    css: &'static str,
    /// Builds the page. It may set `step`, which then runs before each frame with `n` counting up.
    js: &'static str,
    frames: usize,
    /// A page that shows less than this proves nothing.
    at_least: usize,
    level: Level,
    /// A dev reload before each frame.
    reload: bool,
}

const TURN: &str = "function turn(node, degrees) { __bn.attr(node, 'style', 'transform: rotate(' + degrees + 'deg)'); }";
const SVG: &str = "'<svg viewBox=\"0 0 24 24\"><path d=\"M2 2h20v9h-20z\"/></svg>'";

const CASES: &[Case] = &[
    Case {
        name: "a_shadowed_text_that_changes",
        css: ".text { text-shadow: 2px 3px 4px red }",
        js: "var text = make(TEXT, 'text', page); \
             step = function () { __bn.text(text, 'Frame ' + (1000 + n)); };",
        frames: 300,
        at_least: 2,
        // The last two frames: a line and a shadow each, or on macOS nine glyphs and a shadow.
        level: Level::AtMost(20),
        reload: false,
    },
    Case {
        name: "a_shadowed_text_that_stays",
        css: ".text { text-shadow: 2px 3px 4px red, 1px 1px 0 blue }",
        js: "__bn.text(make(TEXT, 'text', page), 'Hello');",
        frames: 10,
        at_least: 2,
        level: Level::AsAfterTheFirstFrame,
        reload: false,
    },
    Case {
        name: "an_svg_that_turns",
        css: ".icon { width: 24px; height: 24px; margin: 20px }",
        js: "var icon = make(SVG_TAG, 'icon', page); __bn.customPayload(icon, SVG); \
             step = function () { turn(icon, 0.5 + n * 0.8); };",
        frames: 400,
        at_least: 1,
        // The cache's limit and the one that passes it.
        level: Level::AtMost(257),
        reload: false,
    },
    Case {
        name: "a_large_svg_that_turns",
        css: ".icon { width: 800px; height: 800px; flex-shrink: 0 }",
        js: "var icon = make(SVG_TAG, 'icon', page); __bn.customPayload(icon, SVG); \
             step = function () { turn(icon, 0.5 + n * 0.8); };",
        frames: 60,
        at_least: 1,
        // 64 MiB hold 26 of them at one device pixel a CSS px, and fewer at more. Then the last two
        // frames.
        level: Level::AtMost(28),
        reload: false,
    },
    Case {
        // 30 of 2.5 MB and more: they stay, and are not drawn again in each frame.
        name: "more_on_screen_than_the_bytes_for_unused_pictures",
        css: ".icon { position: absolute; left: 0; top: 0; width: 800px; height: 800px }",
        js: "for (var i = 0; i < 30; i++) { \
               var icon = make(SVG_TAG, 'icon', page); __bn.customPayload(icon, SVG); turn(icon, 1 + i); \
             }",
        frames: 5,
        at_least: 30,
        level: Level::AsAfterTheFirstFrame,
        reload: false,
    },
    Case {
        name: "an_image_that_turns",
        css: ".image { width: 24px; height: 24px; margin: 20px }",
        js: "var image = make(IMAGE, 'image', page); __bn.image(image, png(0)); \
             step = function () { turn(image, 0.5 + n * 0.8); };",
        frames: 400,
        at_least: 2,
        // The cache's limit, the one that passes it, and the decoded image.
        level: Level::AtMost(130),
        reload: false,
    },
    Case {
        name: "more_turned_images_in_a_frame_than_the_limit",
        css: ".image { width: 8px; height: 8px; margin: 2px }",
        js: "for (var i = 0; i < 200; i++) { \
               var image = make(IMAGE, 'image', page); __bn.image(image, SMALL); turn(image, 1 + i * 0.4); \
             }",
        frames: 10,
        at_least: 201,
        level: Level::AsAfterTheFirstFrame,
        reload: false,
    },
    Case {
        name: "an_image_with_another_source_each_frame",
        css: ".image { width: 24px; height: 24px }",
        js: "var image = make(IMAGE, 'image', page); step = function () { __bn.image(image, png(n)); };",
        frames: 400,
        at_least: 1,
        level: Level::AtMost(258),
        reload: false,
    },
    Case {
        // The cache is full in the middle of the frame, and all of them are on screen.
        name: "more_images_in_a_frame_than_the_limit",
        css: ".image { width: 4px; height: 4px }",
        js: "for (var i = 0; i < 300; i++) __bn.image(make(IMAGE, 'image', page), png(i));",
        frames: 10,
        at_least: 300,
        level: Level::AsAfterTheFirstFrame,
        reload: false,
    },
    Case {
        name: "more_blurred_boxes_than_sixteen",
        css: ".box { width: 20px; height: 20px; margin: 5px; backdrop-filter: blur(4px) }",
        js: "for (var i = 0; i < 20; i++) make(VIEW, 'box', page);",
        frames: 10,
        at_least: 20,
        level: Level::AsAfterTheFirstFrame,
        reload: false,
    },
    Case {
        // Nothing drops a picture where the cache is replaced: it must go by itself.
        name: "a_dev_reload",
        css: ".icon { width: 24px; height: 24px }",
        js: "__bn.customPayload(make(SVG_TAG, 'icon', page), SVG);",
        frames: 20,
        at_least: 1,
        // The last two frames.
        level: Level::AtMost(2),
        reload: true,
    },
];

struct Scene {
    host: Rc<RefCell<BakeDesktopHost>>,
    images: Rc<RefCell<SvgImageCache>>,
}

impl Scene {
    fn new(css: &str, js: &str, images: SvgImageCache, window: &Window) -> Self {
        let mut host = BakeDesktopHost::new(WIDTH, HEIGHT, window.scale_factor());
        host.ensure_text_system(window.text_system().clone());
        host.set_environment(false, window.scale_factor(), false, "en-US");
        host.load_stylesheet(&format!(
            ".page {{ width: 400px; height: 300px; flex-direction: row; flex-wrap: wrap; align-content: flex-start; \
             background-color: white }} {css}"
        ));
        let js = format!(
            "var VIEW = {}, TEXT = {}, IMAGE = {}, SVG_TAG = {}, SVG = {SVG}, SMALL = 'data:image/png;base64,{SMALL_PNG}', n = 0, step = function () {{}}; {TURN} \
             function png(i) {{ return 'data:image/png;n=' + i + ';base64,{PNG}'; }} \
             function make(tag, name, parent) {{ \
               var node = __bn.create(tag); __bn.className(node, name); __bn.insert(parent, node, null); return node; \
             }} \
             var page = make(VIEW, 'page', __bn.root()); {js} \
             function tick() {{ n++; step(); requestAnimationFrame(tick); }} \
             __bn.commit(); requestAnimationFrame(tick);",
            Tag::View as u32,
            Tag::Text as u32,
            Tag::Image as u32,
            Tag::Svg as u32,
        );
        host.boot_hermes_and_eval(js.as_bytes(), "atlas_pictures.js")
            .expect("the script runs");
        Self {
            host: Rc::new(RefCell::new(host)),
            images: Rc::new(RefCell::new(images)),
        }
    }

    fn live(&self) -> usize {
        self.images.borrow().live_pictures()
    }
}

struct Page {
    shown: Option<Rc<Scene>>,
}

impl Render for Page {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        // Not `size_full`: on Windows a window that was never shown has no size yet, and a page without
        // a size leaves out every SVG and every blur.
        div()
            .w(px(WIDTH))
            .h(px(HEIGHT))
            .children(self.shown.iter().map(|scene| BakeGpuiRootElement {
                host: scene.host.clone(),
                svg_cache: scene.images.clone(),
                drag_origin: Default::default(),
                focus_handle: None,
                ime_register: None,
                select_menu: None,
            }))
    }
}

/// The app's run loop empties the pool of Objective-C objects after each frame. This program never
/// returns to the run loop, so it does that itself.
#[cfg(target_os = "macos")]
fn with_pool(frame: impl FnOnce()) {
    objc::rc::autoreleasepool(frame);
}

#[cfg(not(target_os = "macos"))]
fn with_pool(frame: impl FnOnce()) {
    frame();
}

fn open(cx: &mut App) -> WindowHandle<Page> {
    let options = WindowOptions {
        window_bounds: Some(WindowBounds::Windowed(Bounds::centered(
            None,
            size(px(WIDTH), px(HEIGHT)),
            cx,
        ))),
        show: false,
        focus: false,
        ..Default::default()
    };
    cx.open_window(options, |_, cx| cx.new(|_| Page { shown: None }))
        .expect("a window")
}

fn show(
    window: WindowHandle<Page>,
    css: &str,
    js: &str,
    images: SvgImageCache,
    cx: &mut App,
) -> Rc<Scene> {
    window
        .update(cx, |page, window, _| {
            let scene = Rc::new(Scene::new(css, js, images, window));
            page.shown = Some(scene.clone());
            scene
        })
        .expect("the window is open")
}

/// One frame, as the app's window makes it. Returns the pictures there are after it.
fn frame(window: WindowHandle<Page>, scene: &Scene, cx: &mut App) -> usize {
    with_pool(|| {
        {
            let mut host = scene.host.borrow_mut();
            assert_eq!(host.flush_rafs(), 1, "the script runs once a frame");
            host.commit_current();
        }
        cx.update_window(window.into(), |_, window, cx| window.draw(cx).clear())
            .expect("the window is open");
    });
    assert_eq!(
        scene.images.borrow().copies_started(),
        0,
        "SETUP: no picture is drawn larger than its pixels"
    );
    scene.live()
}

fn check(case: &Case, window: WindowHandle<Page>, cx: &mut App) -> Result<String, String> {
    let scene = show(window, case.css, case.js, SvgImageCache::default(), cx);
    let first = frame(window, &scene, cx);
    let (mut lowest, mut highest, mut last) = (first, first, first);
    for _ in 1..case.frames {
        if case.reload {
            scene
                .images
                .borrow_mut()
                .start_document(None, SharedMediaCache::default());
        }
        last = frame(window, &scene, cx);
        lowest = lowest.min(last);
        highest = highest.max(last);
    }
    let seen = format!(
        "{} frames, pictures: {first} after the first, {highest} at most, {last} after the last",
        case.frames
    );
    if lowest < case.at_least {
        return Err(format!(
            "{seen}, only {lowest} at least: expected {}",
            case.at_least
        ));
    }
    match case.level {
        Level::AtMost(limit) if highest > limit => Err(format!("{seen}, expected at most {limit}")),
        Level::AsAfterTheFirstFrame if (lowest, highest) != (first, first) => {
            Err(format!("{seen}, expected {first} after each"))
        }
        _ => Ok(seen),
    }
}

/// Two windows show one decoded image. Each has it in its own atlas and drops it only there.
fn two_windows(first: WindowHandle<Page>, cx: &mut App) -> Result<String, String> {
    let second = open(cx);
    let decoded = || decode_media_from_bytes(&decode_base64_str(PNG).unwrap()).expect("an image");
    let shared = SharedMediaCache::default();
    shared.set_ready("asset://shown.png", decoded());
    let scenes = [first, second].map(|window| {
        let scene = show(
            window,
            ".image { width: 24px; height: 24px }",
            "var image = make(IMAGE, 'image', page); __bn.image(image, 'asset://shown.png'); \
             step = function () { if (n === 4) __bn.remove(page, image); };",
            SvgImageCache::with_shared(None, shared.clone()),
            cx,
        );
        (window, scene)
    });
    let mut frames = |i: usize, count: usize| {
        let (window, scene) = &scenes[i];
        (0..count)
            .map(|_| frame(*window, scene, cx))
            .last()
            .unwrap()
    };
    let mut steps = vec![("shown in both", [frames(0, 3), frames(1, 3)], [1, 1])];
    steps.push((
        "hidden, still decoded",
        [frames(0, 3), frames(1, 3)],
        [1, 1],
    ));
    std::thread::spawn(move || {
        for i in 0..300 {
            shared.set_ready(&format!("asset://{i}.png"), decoded());
        }
    })
    .join()
    .unwrap();
    let left = scenes[0].1.live();
    steps.push((
        "out of the cache, one window paints",
        [left, frames(1, 2)],
        [1, 0],
    ));
    steps.push(("then the other", [frames(0, 2), scenes[1].1.live()], [0, 0]));
    second
        .update(cx, |_, window, _| window.remove_window())
        .expect("the window is open");
    match steps.iter().find(|(_, seen, expected)| seen != expected) {
        Some((step, seen, expected)) => {
            Err(format!("{step}: pictures {seen:?}, expected {expected:?}"))
        }
        None => Ok(format!("{} steps", steps.len())),
    }
}

/// The opacity of an SVG changes in each frame. It is painted with the picture, not drawn into it.
fn an_svg_that_fades_in(window: WindowHandle<Page>, cx: &mut App) -> Result<String, String> {
    let scene = show(
        window,
        ".icon { width: 136px; height: 136px }",
        "var icon = make(SVG_TAG, 'icon', page); __bn.customPayload(icon, SVG); \
         step = function () { __bn.attr(icon, 'style', 'opacity: ' + n / 20); };",
        SvgImageCache::default(),
        cx,
    );
    for n in 1..=20u8 {
        let live = frame(window, &scene, cx);
        let host = scene.host.borrow();
        // SAFETY: the page and the icon are in the document, and nothing else runs.
        let opacity = unsafe {
            let page = (&(*host.document().root).children)[0];
            (*(&(*page).children)[0]).computed.opacity
        };
        if live != 1 || (opacity - f32::from(n) / 20.0).abs() > 0.001 {
            return Err(format!("frame {n}: {live} pictures, opacity {opacity}"));
        }
    }
    let draws = scene.images.borrow().svg_rasterize_count();
    match draws {
        1 => Ok("20 steps, the SVG drawn once".into()),
        _ => Err(format!("20 steps, the SVG drawn {draws} times, expected 1")),
    }
}

/// A blurred box moves over an SVG. The blur is made again in each frame, the SVG is not drawn again.
fn an_svg_under_a_moving_blur(window: WindowHandle<Page>, cx: &mut App) -> Result<String, String> {
    let scene = show(
        window,
        ".icon { width: 200px; height: 200px } \
         .box { position: absolute; top: 20px; width: 40px; height: 40px; backdrop-filter: blur(4px) }",
        "__bn.customPayload(make(SVG_TAG, 'icon', page), SVG); var box = make(VIEW, 'box', page); \
         step = function () { __bn.attr(box, 'style', 'left: ' + (20 + n * 5) + 'px'); };",
        SvgImageCache::default(),
        cx,
    );
    let live = (0..20).map(|_| frame(window, &scene, cx)).last().unwrap();
    let draws = scene.images.borrow().svg_rasterize_count();
    let seen = format!("{live} pictures, the SVG drawn {draws} times");
    // The SVG and the blur of the last two frames: a blur that stays would be one. The SVG is drawn
    // once for the screen and once for the blur.
    if (live, draws) == (3, 2) {
        Ok(seen)
    } else {
        Err(format!("{seen}, expected 3 and 2"))
    }
}

/// Serves the image for any request and counts them.
fn image_server() -> (u16, Arc<AtomicUsize>) {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("a port");
    let port = listener.local_addr().unwrap().port();
    let requests = Arc::new(AtomicUsize::new(0));
    let count = requests.clone();
    std::thread::spawn(move || {
        let png = decode_base64_str(PNG).unwrap();
        for mut stream in listener.incoming().map_while(Result::ok) {
            let _ = stream.read(&mut [0u8; 2048]);
            count.fetch_add(1, Ordering::SeqCst);
            let head = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: image/png\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                png.len()
            );
            let _ = stream
                .write_all(head.as_bytes())
                .and_then(|()| stream.write_all(&png));
        }
    });
    (port, requests)
}

/// A page shows one remote image, then 300 others are loaded: more than the cache holds. With
/// `comes_back` the image is hidden while they load, and shown again after that.
fn remote_image(
    comes_back: bool,
    window: WindowHandle<Page>,
    cx: &mut App,
) -> Result<String, String> {
    let (port, requests) = image_server();
    let step = if comes_back {
        "if (n === 4) __bn.attr(image, 'style', 'display: none'); if (n === 11) __bn.attr(image, 'style', '');"
    } else {
        ""
    };
    let scene = show(
        window,
        ".image { width: 24px; height: 24px }",
        &format!(
            "var image = make(IMAGE, 'image', page); __bn.image(image, 'http://127.0.0.1:{port}/shown.png'); \
             step = function () {{ {step} }};"
        ),
        SvgImageCache::default(),
        cx,
    );
    let shared = scene.host.borrow().shared_media_cache();
    scene
        .images
        .borrow_mut()
        .start_document(None, shared.clone());
    let load = |scene: &Scene| {
        scene
            .host
            .borrow_mut()
            .wait_for_pending_images(Duration::from_secs(5))
    };
    assert!(load(&scene), "the image is loaded");
    let mut frames = |count: usize| {
        (0..count)
            .map(|_| frame(window, &scene, cx))
            .last()
            .unwrap()
    };
    let mut steps = vec![("shown", frames(3), 1)];
    if comes_back {
        steps.push(("hidden, still decoded", frames(3), 1));
    }
    std::thread::spawn(move || {
        let bytes = decode_base64_str(PNG).unwrap();
        for i in 0..300 {
            shared.set_ready(
                &format!("asset://{i}.png"),
                decode_media_from_bytes(&bytes).unwrap(),
            );
        }
    })
    .join()
    .unwrap();
    if comes_back {
        // Frames 7 to 10.
        steps.push(("thrown out", frames(4), 0));
        // The first of these frames asks for it.
        frames(2);
        assert!(load(&scene), "nothing is left to load");
        steps.push(("shown again", frames(2), 1));
    } else {
        steps.push(("after the others", frames(5), 1));
    }
    let requests = requests.load(Ordering::SeqCst);
    let expected = if comes_back { 2 } else { 1 };
    match steps.iter().find(|(_, seen, expected)| seen != expected) {
        Some((step, seen, expected)) => Err(format!(
            "{step}: {seen} pictures, expected {expected} ({requests} requests)"
        )),
        None if requests != expected => Err(format!("{requests} requests, expected {expected}")),
        None => Ok(format!("{} steps, {requests} requests", steps.len())),
    }
}

fn main() {
    if !cfg!(any(target_os = "macos", target_os = "windows")) {
        return println!("BakeNative has desktop apps on macOS and Windows only");
    }
    let wanted: Vec<_> = std::env::args()
        .skip(1)
        .filter(|a| !a.starts_with('-'))
        .collect();
    Application::new().run(move |cx: &mut App| {
        let runs =
            |name: &str| wanted.is_empty() || wanted.iter().any(|w| name.contains(w.as_str()));
        let window = open(cx);
        let given = window.update(cx, |_, window, _| window.viewport_size());
        println!("the hidden window: {given:?}, the page: {WIDTH} x {HEIGHT}");
        let mut failed = false;
        let mut report = |name: &str, result: Result<String, String>| {
            println!(
                "{} {name}: {}",
                if result.is_ok() { "ok  " } else { "FAIL" },
                result.as_ref().unwrap_or_else(|e| e)
            );
            failed |= result.is_err();
        };
        for case in CASES.iter().filter(|case| runs(case.name)) {
            report(case.name, check(case, window, cx));
        }
        let name = "two_windows_with_one_decoded_image";
        if runs(name) {
            report(name, two_windows(window, cx));
        }
        let name = "an_svg_that_fades_in";
        if runs(name) {
            report(name, an_svg_that_fades_in(window, cx));
        }
        let name = "an_svg_under_a_moving_blur";
        if runs(name) {
            report(name, an_svg_under_a_moving_blur(window, cx));
        }
        for (name, comes_back) in [
            (
                "a_remote_image_on_screen_stays_while_300_others_load",
                false,
            ),
            (
                "a_remote_image_that_was_thrown_out_is_loaded_when_it_comes_back",
                true,
            ),
        ] {
            if runs(name) {
                report(name, remote_image(comes_back, window, cx));
            }
        }
        std::process::exit(failed.into());
    });
}
