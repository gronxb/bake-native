//! The time of a frame with much text, in a real hidden window: script, commit, layout and paint.
//! It ends where GPUI hands the scene to the GPU, so the GPU's own work is not in it.
//!
//! Two scenes, each once in `sans-serif` and once in `system-ui`:
//!   scroll-*  a long text moves up 18 px a frame
//!   grow-*    a message under a chat gets a few more words each frame
//! The text is new in every cycle, so no cache from the cycle before helps.
//!
//! Copy this file into a checkout of the base too, and build both:
//!     cargo build --release -p bake-host-gpui --example text_frames
//! The argument says what `sans-serif` must be in that build. A wrong one stops the run:
//!     base/text_frames default          before installed fonts work
//!     head/text_frames own              after
//!     head/text_frames own self-check   proves that a frame 10% slower is seen, and an equal one is not
//! 30 pairs, alternating which side goes first:
//!     R="node benchmarks/paired-runs.mjs"; L=text-frames.jsonl
//!     $R init $L 30 scroll-sans grow-sans scroll-system grow-system
//!     for i in $(seq 30); do
//!       b="$R run $L base $i base/text_frames default"; h="$R run $L head $i head/text_frames own"
//!       if [ $((i % 2)) = 1 ]; then $b && $h; else $h && $b; fi || break
//!     done
//!     $R compare $L
//! The limit is on `high95` of scroll-sans and grow-sans. The two `system` rows are the control: the
//! change does not touch them, so their interval should hold zero.
//!
//! One line a row: name, median ns of a frame, p95 ns, heap bytes a frame, characters written and
//! texts painted in one cycle. The last two must be the same on both sides.

use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::RefCell;
use std::rc::Rc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering::Relaxed};
use std::time::Instant;

use bake_core::tags::Tag;
use bake_host_gpui::element::{BakeGpuiRootElement, SvgImageCache};
use bake_host_gpui::{BakeDesktopHost, PaintContent};
use gpui::{
    App, AppContext, Application, Bounds, Context, IntoElement, ParentElement, Render, Styled, Window, WindowBounds,
    WindowOptions, div, px, size,
};

const WIDTH: f32 = 800.0;
const HEIGHT: f32 = 900.0;
/// Timed frames of a cycle. One more frame before them puts the new text in place, untimed.
const FRAMES: usize = 240;
const SAMPLES: usize = 5;
const SELF_CHECK_SAMPLES: usize = 15;
const FAMILIES: [(&str, &str); 2] = [("sans", "sans-serif"), ("system", "system-ui")];

/// Counts requested bytes, only while `COUNTING`: never inside a timed frame.
struct Counter;
static COUNTING: AtomicBool = AtomicBool::new(false);
static BYTES: AtomicU64 = AtomicU64::new(0);

// SAFETY: every call goes to the system allocator unchanged.
unsafe impl GlobalAlloc for Counter {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        if COUNTING.load(Relaxed) {
            BYTES.fetch_add(layout.size() as u64, Relaxed);
        }
        unsafe { System.alloc(layout) }
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        unsafe { System.dealloc(ptr, layout) }
    }
    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, size: usize) -> *mut u8 {
        if COUNTING.load(Relaxed) {
            BYTES.fetch_add(size as u64, Relaxed);
        }
        unsafe { System.realloc(ptr, layout, size) }
    }
}

#[global_allocator]
static ALLOCATOR: Counter = Counter;

const CSS: &str = "
    body { margin: 0; font-size: 14px; line-height: 20px }
    .page { width: 800px; height: 900px }
    .probe { align-items: flex-start; height: 20px; flex-shrink: 0 }
    .paragraph { width: 700px; height: 120px; flex-shrink: 0 }
    .message { width: 700px; flex-shrink: 0 }
";

/// `step` runs once a frame. It logs the widths of the probe at the start, and in each cycle the
/// number of characters it wrote.
const JS: &str = r#"
var seed = 1, frame = 0, written = 0;
function random(n) {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return Math.floor(seed / 65536) % n;
}
function word() {
  for (var s = '', n = 2 + random(8); n > 0; n--) s += String.fromCharCode(97 + random(26));
  return s + ' ';
}
function words(length) {
  for (var s = ''; s.length < length; ) s += word();
  return s;
}
function make(tag, name, parent) {
  var node = __bn.create(tag);
  __bn.className(node, name);
  __bn.insert(parent, node, null);
  return node;
}
function write(node, text) {
  __bn.text(node, text);
  written += text.length;
}
var page = make(SCENE === 'scroll' ? SCROLL : VIEW, 'page', __bn.root());
var probe = make(VIEW, 'probe', page);
var probes = ['page', 'default'].map(function (name) {
  var node = make(TEXT, name === 'page' ? '' : 'default', probe);
  __bn.text(node, 'WWWWWiiiii office');
  return node;
});
var texts = [];
for (var i = 0; i < (SCENE === 'scroll' ? 45 : 6); i++)
  texts.push(make(TEXT, SCENE === 'scroll' ? 'paragraph' : 'message', page));
var growing = texts[texts.length - 1], grown = '';
function step() {
  if (frame === 0) {
    texts.forEach(function (node) { write(node, words(SCENE === 'scroll' ? 450 : 60)); });
    write(growing, (grown = words(60)));
    if (SCENE === 'scroll') __bn.scrollTo(page, 0, 0, false);
  } else if (SCENE === 'scroll') {
    __bn.scrollTo(page, 0, frame * 18, false);
  } else {
    write(growing, grown += words(10));
  }
  if (frame === FRAMES) {
    console.log('written=' + written);
    written = 0;
  }
  frame = (frame + 1) % (FRAMES + 1);
  requestAnimationFrame(step);
}
__bn.commit();
console.log('probe=' + probes.map(function (node) { return __bn.rect(node).width; }).join(','));
requestAnimationFrame(step);
"#;

struct Scene {
    name: String,
    host: Rc<RefCell<BakeDesktopHost>>,
    images: Rc<RefCell<SvgImageCache>>,
}

impl Scene {
    fn new(scene: &str, (short, family): (&str, &str), window: &Window) -> Self {
        let mut host = BakeDesktopHost::new(WIDTH, HEIGHT, window.scale_factor());
        host.ensure_text_system(window.text_system().clone());
        host.set_environment(false, window.scale_factor(), false, "en-US");
        host.load_stylesheet(&format!(
            "{CSS} .page {{ font-family: {family} }} .default {{ font-family: system-ui }}"
        ));
        let js = format!(
            "var SCENE = '{scene}', FRAMES = {FRAMES}, VIEW = {}, TEXT = {}, SCROLL = {};{JS}",
            Tag::View as u32,
            Tag::Text as u32,
            Tag::ScrollView as u32,
        );
        host.boot_hermes_and_eval(js.as_bytes(), "text_frames.js")
            .expect("the script runs");
        Self {
            name: format!("{scene}-{short}"),
            host: Rc::new(RefCell::new(host)),
            images: Default::default(),
        }
    }

    /// The last value the script logged under `name`.
    fn logged(&self, name: &str) -> Option<String> {
        let host = self.host.borrow();
        let mut found = host
            .logs()
            .iter()
            .rev()
            .filter_map(|(_, line)| line.strip_prefix(name)?.strip_prefix('='));
        found.next().map(str::to_owned)
    }

    /// `sans-serif` has a font of its own, not the default one.
    fn has_own_font(&self) -> bool {
        let line = self.logged("probe").expect("the script logs its probe");
        let widths: Vec<f32> = line.split(',').map(|width| width.parse().unwrap()).collect();
        assert!(widths.len() == 2 && widths[0] > 0.0 && widths[1] > 0.0, "probe {line}");
        (widths[0] - widths[1]).abs() > 0.5
    }

    /// The painted texts as `(node, characters)`.
    fn painted(&self, scale: f32) -> Vec<(usize, usize)> {
        let scene = self.host.borrow_mut().build_scene(WIDTH, HEIGHT, scale);
        let text_of = |content: &PaintContent| match content {
            PaintContent::Text { text, .. } => Some(text.len()),
            _ => None,
        };
        scene
            .records
            .iter()
            .filter_map(|rec| Some((rec.node_ptr, text_of(&rec.content)?)))
            .collect()
    }
}

struct Page {
    shown: Rc<Scene>,
}

impl Render for Page {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        div().size_full().child(BakeGpuiRootElement {
            host: self.shown.host.clone(),
            svg_cache: self.shown.images.clone(),
            drag_origin: Default::default(),
            focus_handle: None,
            ime_register: None,
            select_menu: None,
        })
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

/// One frame, as the app's window makes it.
fn frame(scene: &Scene, window: &mut Window, cx: &mut App) {
    with_pool(|| draw(scene, window, cx));
}

fn draw(scene: &Scene, window: &mut Window, cx: &mut App) {
    {
        let mut host = scene.host.borrow_mut();
        assert_eq!(host.flush_rafs(), 1, "{}: the script runs once a frame", scene.name);
        host.commit_current();
    }
    window.draw(cx).clear();
}

/// Timed frames of one cycle in ns. `slower` adds that share of each frame's own time to it.
fn cycle(scene: &Scene, slower: f64, window: &mut Window, cx: &mut App) -> Vec<f64> {
    frame(scene, window, cx);
    let mut times = Vec::with_capacity(FRAMES);
    for _ in 0..FRAMES {
        let start = Instant::now();
        frame(scene, window, cx);
        if slower > 0.0 {
            let end = start.elapsed().mul_f64(1.0 + slower);
            while start.elapsed() < end {}
        }
        times.push(start.elapsed().as_nanos() as f64);
    }
    times
}

struct Work {
    bytes: u64,
    written: u64,
    painted: usize,
}

/// A cycle that is not timed: what it allocates and paints, and that each frame shows something new.
fn count(scene: &Scene, window: &mut Window, cx: &mut App) -> Work {
    let scale = window.scale_factor();
    frame(scene, window, cx);
    let mut before = scene.painted(scale);
    let first = before.clone();
    let mut painted = 0;
    BYTES.store(0, Relaxed);
    for _ in 0..FRAMES {
        COUNTING.store(true, Relaxed);
        frame(scene, window, cx);
        COUNTING.store(false, Relaxed);
        let now = scene.painted(scale);
        assert!(!now.is_empty(), "{}: no text is painted", scene.name);
        if scene.name.starts_with("grow") {
            assert!(
                now.last().unwrap().1 > before.last().unwrap().1,
                "{}: the text grows",
                scene.name
            );
        }
        painted += now.len();
        before = now;
    }
    if scene.name.starts_with("scroll") {
        assert!(
            first.iter().all(|text| !before.contains(text)),
            "{}: the page did not scroll",
            scene.name
        );
    }
    Work {
        bytes: BYTES.load(Relaxed) / FRAMES as u64,
        written: scene
            .logged("written")
            .expect("the script logs each cycle")
            .parse()
            .unwrap(),
        painted,
    }
}

fn mean(times: &[f64]) -> f64 {
    times.iter().sum::<f64>() / times.len() as f64
}

/// The value at `percent` of the sorted list.
fn at(values: &mut [f64], percent: usize) -> f64 {
    values.sort_unstable_by(f64::total_cmp);
    values[(values.len() * percent).div_ceil(100).max(1) - 1]
}

fn show(page: &gpui::Entity<Page>, scene: &Rc<Scene>, cx: &mut App) {
    page.update(cx, |page, _| page.shown = scene.clone());
}

fn measure(scenes: &[Rc<Scene>], page: &gpui::Entity<Page>, window: &mut Window, cx: &mut App) {
    let mut cycles = vec![Vec::new(); scenes.len()];
    let mut frames = vec![Vec::new(); scenes.len()];
    // One sample of each scene in turn, so that a slow moment does not fall on one scene alone.
    for sample in 0..=SAMPLES {
        for (i, scene) in scenes.iter().enumerate() {
            show(page, scene, cx);
            let times = cycle(scene, 0.0, window, cx);
            // The first cycle warms up.
            if sample > 0 {
                cycles[i].push(mean(&times));
                frames[i].extend(times);
            }
        }
    }
    for (i, scene) in scenes.iter().enumerate() {
        show(page, scene, cx);
        let work = count(scene, window, cx);
        println!(
            "{}\t{:.1}\t{:.1}\t{}\t{}\t{}",
            scene.name,
            at(&mut cycles[i], 50),
            at(&mut frames[i], 95),
            work.bytes,
            work.written,
            work.painted
        );
    }
}

/// Two equal arms and one 10% slower, by turns. The program is fit only if it tells them apart.
fn self_check(scenes: &[Rc<Scene>], page: &gpui::Entity<Page>, window: &mut Window, cx: &mut App) -> bool {
    let mut fit = true;
    for scene in scenes {
        show(page, scene, cx);
        count(scene, window, cx);
        let arms = [0.0, 0.0, 0.1];
        let mut values = [const { Vec::new() }; 3];
        for sample in 0..SELF_CHECK_SAMPLES {
            for turn in 0..arms.len() {
                let arm = (sample + turn) % arms.len();
                values[arm].push(mean(&cycle(scene, arms[arm], window, cx)));
            }
        }
        let [first, equal, slower] = values.map(|mut arm| at(&mut arm, 50));
        let percent = |value: f64| (value / first - 1.0) * 100.0;
        let ok = percent(equal).abs() < 2.0 && (7.0..13.0).contains(&percent(slower));
        println!(
            "{} {}: equal {:+.2} %, 10 % slower {:+.2} %",
            if ok { "ok  " } else { "FAIL" },
            scene.name,
            percent(equal),
            percent(slower)
        );
        fit &= ok;
    }
    fit
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let (own_font, check) = match args[..] {
        ["own"] => (true, false),
        ["default"] => (false, false),
        ["own", "self-check"] => (true, true),
        ["default", "self-check"] => (false, true),
        _ => panic!("usage: text_frames own|default [self-check]"),
    };
    Application::new().run(move |cx: &mut App| {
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
        let mut scenes = Vec::new();
        let handle = cx
            .open_window(options, |window, cx| {
                for scene in ["scroll", "grow"] {
                    scenes.extend(FAMILIES.map(|family| Rc::new(Scene::new(scene, family, window))));
                }
                cx.new(|_| Page {
                    shown: scenes[0].clone(),
                })
            })
            .expect("a window");
        let page = handle.entity(cx).expect("the page of the window");
        let done = cx.update_window(handle.into(), |_, window, cx| {
            for scene in &scenes {
                let own = scene.name.ends_with("sans") && own_font;
                assert_eq!(
                    scene.has_own_font(),
                    own,
                    "{}: not the build this argument is for",
                    scene.name
                );
            }
            eprintln!(
                "# {} device pixels a CSS px, {FRAMES} frames a cycle",
                window.scale_factor()
            );
            if check {
                return self_check(&scenes, &page, window, cx);
            }
            measure(&scenes, &page, window, cx);
            true
        });
        std::process::exit(if done.expect("the window is open") { 0 } else { 1 });
    });
}
