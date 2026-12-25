//! Not for merge: what one key press costs in a text field, until the window has drawn it, and what the cache of
//! drawn lines holds. A hidden window, `window.draw` as in the app's frame.
use std::cell::RefCell;
use std::rc::Rc;
use std::time::Instant;

use bake_core::tags::Tag;
use bake_host_gpui::BakeDesktopHost;
use bake_host_gpui::element::{BakeGpuiRootElement, SvgImageCache};
use gpui::*;

#[link(name = "kernel32")]
unsafe extern "system" {
    fn GetCurrentThread() -> isize;
    fn QueryThreadCycleTime(thread: isize, cycles: *mut u64) -> i32;
}

/// GPUI gives a window that was never shown no size on Windows, and then clips every letter and picture. This sets it, without
/// showing, moving or activating the window. Not inside of an update: the window tells GPUI at once.
fn size_window(hwnd: isize, wide: i32, high: i32) {
    #[link(name = "user32")]
    unsafe extern "system" {
        fn SetWindowPos(window: isize, after: isize, x: i32, y: i32, wide: i32, high: i32, flags: u32) -> i32;
        fn GetClientRect(window: isize, rect: *mut [i32; 4]) -> i32;
        fn IsWindowVisible(window: isize) -> i32;
    }
    const NO_MOVE_NO_ORDER_NO_ACTIVATE: u32 = 0x2 | 0x4 | 0x10;
    let (mut w, mut h) = (wide, high);
    for _ in 0..3 {
        let mut inner = [0; 4];
        assert!(unsafe { SetWindowPos(hwnd, 0, 0, 0, w, h, NO_MOVE_NO_ORDER_NO_ACTIVATE) } != 0);
        assert!(unsafe { GetClientRect(hwnd, &mut inner) } != 0);
        (w, h) = (w + wide - inner[2], h + high - inner[3]);
    }
    assert!(unsafe { IsWindowVisible(hwnd) } == 0, "the window is not hidden");
}

thread_local!(static CYCLES: RefCell<Vec<f64>> = const { RefCell::new(Vec::new()) });

/// The CPU cycles of this thread so far.
fn cycles() -> u64 {
    let mut now = 0;
    assert!(unsafe { QueryThreadCycleTime(GetCurrentThread(), &mut now) } != 0);
    now
}

struct Page {
    shown: Option<(Rc<RefCell<BakeDesktopHost>>, Rc<RefCell<SvgImageCache>>)>,
}

impl Render for Page {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        div().w(px(400.0)).h(px(300.0)).children(self.shown.iter().map(|(host, images)| BakeGpuiRootElement {
            host: host.clone(),
            svg_cache: images.clone(),
            drag_origin: Default::default(),
            focus_handle: None,
            ime_register: None,
            select_menu: None,
        }))
    }
}

type Shown = (Rc<RefCell<BakeDesktopHost>>, Rc<RefCell<SvgImageCache>>);

fn show(window: WindowHandle<Page>, area: bool, family: &str, value: &str, cx: &mut App) -> Shown {
    window
        .update(cx, |page, window, _| {
            let mut host = BakeDesktopHost::new(400.0, 300.0, window.scale_factor());
            host.set_bundle_dir(None);
            host.ensure_text_system(window.text_system().clone());
            host.load_stylesheet(&format!("input, textarea {{ font-family: {family} }}"));
            host.load_stylesheet("body { margin: 0 } input, textarea { box-sizing: border-box; width: 300px; height: 40px; padding: 8px; font-size: 16px } .area { height: 280px }");
            let js = format!(
                "var i = __bn.create({}); {} __bn.attr(i, 'value', {value:?}); __bn.insert(__bn.root(), i, null); __bn.commit(); globalThis.__bnDispatch = function () {{ return 0; }};",
                Tag::TextInput as u32,
                if area { "__bn.attr(i, 'multiline', 'true'); __bn.className(i, 'area');" } else { "" }
            );
            host.boot_hermes_and_eval(js.as_bytes(), "bench.js").expect("the script runs");
            let _ = host.build_scene(400.0, 300.0, window.scale_factor());
            host.handle_click(20.0, 20.0);
            assert!(host.focused_is_text_input());
            // The end of the value, also in a text area.
            let end = value.encode_utf16().count();
            host.ime_replace_text_in_range(Some(end..end), "x");
            let shown = (Rc::new(RefCell::new(host)), Rc::new(RefCell::new(SvgImageCache::default())));
            page.shown = Some(shown.clone());
            shown
        })
        .expect("the window")
}

fn show_text(window: WindowHandle<Page>, family: &str, value: &str, cx: &mut App) -> Shown {
    window
        .update(cx, |page, window, _| {
            let mut host = BakeDesktopHost::new(400.0, 300.0, window.scale_factor());
            host.set_bundle_dir(None);
            host.ensure_text_system(window.text_system().clone());
            host.load_stylesheet(&format!("body {{ margin: 0 }} .line {{ font-family: {family}; font-size: 16px; white-space: nowrap }}"));
            let js = format!(
                "var t = __bn.create({}); __bn.className(t, 'line'); __bn.text(t, {value:?}); __bn.insert(__bn.root(), t, null); __bn.commit(); globalThis.__bnDispatch = function () {{ return 0; }};",
                Tag::Text as u32
            );
            host.boot_hermes_and_eval(js.as_bytes(), "bench.js").expect("the script runs");
            let _ = host.build_scene(400.0, 300.0, window.scale_factor());
            let shown = (Rc::new(RefCell::new(host)), Rc::new(RefCell::new(SvgImageCache::default())));
            page.shown = Some(shown.clone());
            shown
        })
        .expect("the window")
}

fn press(window: WindowHandle<Page>, shown: &Shown, text: &str, cx: &mut App) -> f64 {
    let t = Instant::now();
    assert!(shown.0.borrow_mut().ime_replace_text_in_range(None, text));
    shown.0.borrow_mut().commit_current();
    cx.update_window(window.into(), |_, window, cx| window.draw(cx).clear()).expect("the window");
    t.elapsed().as_secs_f64() * 1000.0
}

/// One frame after an event: until the window has drawn it.
fn frame(window: WindowHandle<Page>, cx: &mut App, event: impl FnOnce()) -> f64 {
    let before = cycles();
    let t = Instant::now();
    event();
    cx.update_window(window.into(), |_, window, cx| window.draw(cx).clear()).expect("the window");
    let us = t.elapsed().as_secs_f64() * 1e6;
    let used = cycles() - before;
    CYCLES.with_borrow_mut(|all| all.push(used as f64));
    us
}

#[derive(Clone, Copy, PartialEq)]
enum Mode {
    Short,
    Judge,
    /// As `Judge`, without the clicks.
    Plant,
    /// No times: the calls of the functions that paint letters and pictures, in frames after those of the row.
    Calls,
}

const CALLS: usize = 2;

fn print_calls(row: &str) {
    let (calls, all) = steps::take_calls();
    println!("T\t{row}\t{}", all / CALLS as u64);
    for (function, n) in calls {
        if ["paint_glyph", "paint_emoji", "paint_image", "insert_primitive", "bounds_tree", "shape_item", "layout_line", "layout_pass", "7compute", "__rust_alloc", "__rust_realloc"].iter().any(|part| function.contains(part)) {
            println!("C\t{row}\t{function}\t{:.1}", n as f64 / CALLS as f64);
        }
    }
}

/// The calls of a press or a click, only when asked for by name (`calls "row=press, named, latin 20"`): counting one can take minutes.
fn count_named(row: &str, mut one: impl FnMut(usize)) {
    if std::env::args().any(|a| a.strip_prefix("row=") == Some(row)) {
        (0..CALLS).for_each(|i| steps::count(|| one(i)));
        print_calls(row);
        CYCLES.with_borrow_mut(Vec::clear);
    }
}

/// The timed frames of each row, from all passes: us and CPU cycles.
#[derive(Default)]
struct Samples(Vec<(String, Vec<f64>, Vec<f64>)>);

impl Samples {
    /// Also takes the cycles of the same frames: the last ones that ran.
    fn add(&mut self, row: String, us: Vec<f64>) {
        let mut cycles = CYCLES.with_borrow_mut(std::mem::take);
        let cycles = cycles.split_off(cycles.len() - us.len());
        match self.0.iter_mut().find(|(name, ..)| *name == row) {
            Some((_, all_us, all_cycles)) => {
                all_us.extend(us);
                all_cycles.extend(cycles);
            }
            None => self.0.push((row, us, cycles)),
        }
    }
}

fn median(all: &mut [f64]) -> f64 {
    all.sort_by(f64::total_cmp);
    all[all.len() / 2]
}

/// Median time in us of each row, as JSON. Every row has its own page, and 10 events before the first one that counts.
/// With `judge` a row's frames are taken in 4 passes over all rows, each on new pages, so that a slow spell of the PC meets
/// only a part of them: 1,600 for a repaint and a scroll, 800, 400 or 160 clicks, and the letters of 4 pages for a press.
fn rows(window: WindowHandle<Page>, cx: &mut App, mode: Mode) {
    let mut samples = Samples::default();
    let passes = if matches!(mode, Mode::Judge | Mode::Plant) { 4 } else { 1 };
    (0..passes).for_each(|_| pass(window, cx, mode, &mut samples));
    let (mut us, mut cycles) = (Vec::new(), Vec::new());
    for (name, time, used) in &mut samples.0 {
        us.push(format!("{name:?}:{:.2}", median(time)));
        cycles.push(format!("{name:?}:{}", median(used)));
    }
    let calls = samples.0.iter().map(|(name, time, _)| format!("{name:?}:{}", time.len())).collect::<Vec<_>>().join(",");
    println!("{{\"window\":[400,300],\"us\":{{{}}},\"cycles\":{{{}}},\"calls\":{{{calls}}}}}", us.join(","), cycles.join(","));
}

/// Once over all rows.
fn pass(window: WindowHandle<Page>, cx: &mut App, mode: Mode, out: &mut Samples) {
    let judge = matches!(mode, Mode::Judge | Mode::Plant);
    let take = |s: &str, n: usize| s.chars().cycle().take(n).collect::<String>();
    let latin = "The quick brown fox jumps over the lazy dog. ";
    let korean = "빠른 갈색 여우가 게으른 개를 뛰어넘는다. ";
    let url = "https://example.com/a?token=Zm9vYmFyYmF6";
    for (kind, latin_font, korean_font) in [("default", "system-ui", "system-ui"), ("named", "Georgia", "'Malgun Gothic'")] {
        // The last number: the clicks of one judged pass.
        for (name, area, value, count, clicks) in [
            ("latin 20", false, take(latin, 20), 200, 200),
            ("latin 200", false, take(latin, 200), 200, 200),
            ("korean 20", false, take(korean, 20), 200, 200),
            ("area 50 lines", true, vec![take(latin, 40); 50].join("\n"), 100, 100),
            ("url 2000", false, take(url, 2000), 50, 200),
            ("latin 10000", false, take(latin, 10_000), 40, 40),
            ("korean 10000", false, take(korean, 10_000), 40, 40),
        ] {
            let family = if name.starts_with("korean") { korean_font } else { latin_font };
            let (many, clicks) = match mode {
                Mode::Judge => (400, clicks),
                // The planted program answers for the repaint and scroll rows only.
                Mode::Plant => (400, 1),
                Mode::Short => (count, count),
                Mode::Calls => (16, 1),
            };
            let shown = show(window, area, family, &value, cx);
            let host = &shown.0;
            let press: Vec<f64> = (0..count + 10)
                .map(|i| {
                    frame(window, cx, || {
                        assert!(host.borrow_mut().ime_replace_text_in_range(None, ["a", "e", "n", "t", "o"][i % 5]));
                        host.borrow_mut().commit_current();
                    })
                })
                .skip(10)
                .collect();
            out.add(format!("press, {kind}, {name}"), press);
            let letters = |host: &Rc<RefCell<BakeDesktopHost>>| host.borrow().focused_text_edit_state().expect("focus").0.chars().count();
            assert_eq!(letters(host), value.chars().count() + 1 + count + 10, "{name}: the letters were not typed at the end");
            if mode == Mode::Calls {
                count_named(&format!("press, {kind}, {name}"), |i| {
                    frame(window, cx, || {
                        assert!(host.borrow_mut().ime_replace_text_in_range(None, ["a", "e"][i]));
                        host.borrow_mut().commit_current();
                    });
                });
            }
            // Nothing changes: what a caret that blinks, or any other repaint, costs.
            let repaint: Vec<f64> = (0..many + 10).map(|_| frame(window, cx, || ())).skip(10).collect();
            out.add(format!("repaint, {kind}, {name}"), repaint);
            if mode == Mode::Calls {
                (0..CALLS).for_each(|_| steps::count(|| drop(frame(window, cx, || ()))));
                print_calls(&format!("repaint, {kind}, {name}"));
                CYCLES.with_borrow_mut(Vec::clear);
            }
            let place = |i: usize| (10.0 + (i * 37 % 270) as f32, if area { 10.0 + (i * 53 % 260) as f32 } else { 20.0 });
            let click: Vec<f64> = (0..clicks + 10)
                .map(|i| {
                    let (x, y) = place(i);
                    frame(window, cx, || {
                        host.borrow_mut().handle_click(x, y);
                    })
                })
                .skip(10)
                .collect();
            out.add(format!("click, {kind}, {name}"), click);
            if mode == Mode::Calls {
                count_named(&format!("click, {kind}, {name}"), |i| {
                    let (x, y) = place(i);
                    frame(window, cx, || {
                        host.borrow_mut().handle_click(x, y);
                    });
                });
            }
            // A page of its own, with the caret at the end: the clicks have moved the text.
            let shown = show(window, area, family, &value, cx);
            let host = &shown.0;
            frame(window, cx, || {
                assert!(host.borrow_mut().ime_replace_text_in_range(None, "a"));
                host.borrow_mut().commit_current();
            });
            assert_eq!(letters(host), value.chars().count() + 2, "{name}");
            // 20 letters have nothing to scroll. Longer lines scroll towards the start, a short one to and fro.
            if name.ends_with(" 20") {
                continue;
            }
            let steps = if value.len() > 1000 && !area { if judge { 300 } else { usize::MAX } } else { 8 };
            let mut moved = 0;
            let scroll: Vec<f64> = (0..many + 10)
                .map(|i| {
                    let by = if i / steps % 2 == 0 { -40.0 } else { 40.0 };
                    let (dx, dy) = if area { (0.0, by) } else { (by, 0.0) };
                    frame(window, cx, || moved += usize::from(host.borrow_mut().handle_scroll(20.0, 20.0, dx, dy)))
                })
                .skip(10)
                .collect();
            assert!(moved * 4 >= many * 3, "{name}: only {moved} of {many} steps scrolled");
            out.add(format!("scroll, {kind}, {name}"), scroll);
            if mode == Mode::Calls {
                for by in [-40.0, 40.0] {
                    let (dx, dy) = if area { (0.0, by) } else { (by, 0.0) };
                    let mut moved = false;
                    steps::count(|| drop(frame(window, cx, || moved = host.borrow_mut().handle_scroll(20.0, 20.0, dx, dy))));
                    assert!(moved, "{name}: did not scroll");
                }
                print_calls(&format!("scroll, {kind}, {name}"));
                CYCLES.with_borrow_mut(Vec::clear);
            }
            // The typed letters of the row "repaint" have moved the other lines of the area out of view to the left.
            if area {
                let left = host.borrow().ime_bounds_for_utf16_range(0..0).expect("a place").x;
                assert!(left > -100.0, "{name}: the lines start at {left}, out of view");
                let repaint: Vec<f64> = (0..many + 10).map(|_| frame(window, cx, || ())).skip(10).collect();
                out.add(format!("repaint with the lines in view, {kind}, {name}"), repaint);
                if mode == Mode::Calls {
                    (0..CALLS).for_each(|_| steps::count(|| drop(frame(window, cx, || ()))));
                    print_calls(&format!("repaint with the lines in view, {kind}, {name}"));
                    CYCLES.with_borrow_mut(Vec::clear);
                }
            }
        }
    }
}

/// The rows of a default field that cost more than on main, and one named row. `measure` gets the name and one frame of
/// the row, to call with a number that counts up from 0.
fn short_rows(window: WindowHandle<Page>, cx: &mut App, measure: &mut dyn FnMut(&str, &mut dyn FnMut(usize, &mut App) -> f64, &mut App)) {
    let take = |s: &str, n: usize| s.chars().cycle().take(n).collect::<String>();
    let latin = "The quick brown fox jumps over the lazy dog. ";
    for (kind, font, name, area, value, typed) in [
        ("default", "system-ui", "latin 20", false, take(latin, 20), 210),
        ("default", "system-ui", "latin 200", false, take(latin, 200), 210),
        ("default", "system-ui", "korean 20", false, take("빠른 갈색 여우가 게으른 개를 뛰어넘는다. ", 20), 210),
        ("default", "system-ui", "area 50 lines", true, vec![take(latin, 40); 50].join("\n"), 110),
        ("default", "system-ui", "url 2000", false, take("https://example.com/a?token=Zm9vYmFyYmF6", 2000), 60),
        ("named", "Georgia", "area 50 lines", true, vec![take(latin, 40); 50].join("\n"), 110),
    ] {
        if kind == "default" {
            let shown = show(window, area, font, &value, cx);
            for i in 0..typed {
                press(window, &shown, ["a", "e", "n", "t", "o"][i % 5], cx);
            }
            measure(&format!("repaint, {kind}, {name}"), &mut |_, cx| frame(window, cx, || ()), cx);
        }
        if name.ends_with(" 20") {
            continue;
        }
        let shown = show(window, area, font, &value, cx);
        let host = &shown.0;
        press(window, &shown, "a", cx);
        let mut moved = (0, 0);
        measure(
            &format!("scroll, {kind}, {name}"),
            &mut |i, cx| {
                let by = if i / 8 % 2 == 0 { -40.0 } else { 40.0 };
                let (dx, dy) = if area { (0.0, by) } else { (by, 0.0) };
                moved.1 += 1;
                frame(window, cx, || moved.0 += usize::from(host.borrow_mut().handle_scroll(20.0, 20.0, dx, dy)))
            },
            cx,
        );
        assert!(moved.0 * 4 >= moved.1 * 3, "{name}: only {} of {} steps scrolled", moved.0, moved.1);
        if area && kind == "default" {
            measure(&format!("repaint with the lines in view, {kind}, {name}"), &mut |_, cx| frame(window, cx, || ()), cx);
        }
    }
}

/// Counts the instructions of this thread: the processor stops after each one and calls `step`.
mod steps {
    use std::collections::BTreeMap;
    use std::ffi::c_void;
    use std::sync::atomic::{AtomicBool, AtomicPtr, AtomicU64, AtomicUsize, Ordering::Relaxed};

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn AddVectoredExceptionHandler(first: u32, handler: unsafe extern "system" fn(*mut [*mut u8; 2]) -> i32) -> *mut c_void;
        fn GetModuleHandleW(name: *const u16) -> *mut u8;
        fn GetCurrentProcess() -> isize;
    }
    #[link(name = "dbghelp")]
    unsafe extern "system" {
        fn SymSetOptions(options: u32) -> u32;
        fn SymInitialize(process: isize, path: *const u8, invade: i32) -> i32;
        fn SymFromAddr(process: isize, address: u64, displacement: *mut u64, symbol: *mut u8) -> i32;
    }

    static ON: AtomicBool = AtomicBool::new(false);
    static COUNTS: AtomicPtr<u32> = AtomicPtr::new(std::ptr::null_mut());
    static BASE: AtomicUsize = AtomicUsize::new(0);
    static SIZE: AtomicUsize = AtomicUsize::new(0);
    /// The last place, so that a repeated copy (`rep movsb`) counts once and not once for each byte.
    static LAST: AtomicU64 = AtomicU64::new(0);
    /// Places outside of this program and how often: a table that is searched from the place's hash on.
    static OTHERS: AtomicPtr<[u64; 2]> = AtomicPtr::new(std::ptr::null_mut());
    const OTHERS_LEN: usize = 1 << 18;

    unsafe extern "system" fn step(info: *mut [*mut u8; 2]) -> i32 {
        unsafe {
            let [record, context] = *info;
            if record.cast::<u32>().read() != 0x8000_0004 {
                return 0;
            }
            if ON.load(Relaxed) {
                let place = context.add(0xF8).cast::<u64>().read();
                let at = (place as usize).wrapping_sub(BASE.load(Relaxed));
                if place == LAST.swap(place, Relaxed) {
                    // The same copy goes on.
                } else if at < SIZE.load(Relaxed) {
                    *COUNTS.load(Relaxed).add(at) += 1;
                } else {
                    let mut i = (place.wrapping_mul(0x9E37_79B9_7F4A_7C15) >> 46) as usize;
                    loop {
                        let slot = OTHERS.load(Relaxed).add(i);
                        if (*slot)[0] == place || (*slot)[0] == 0 {
                            *slot = [place, (*slot)[1] + 1];
                            break;
                        }
                        i = (i + 1) % OTHERS_LEN;
                    }
                }
                *context.add(0x44).cast::<u32>() |= 0x100;
            }
            -1
        }
    }

    pub fn start() {
        unsafe {
            let base = GetModuleHandleW(std::ptr::null());
            let header = base.add(base.add(0x3C).cast::<u32>().read() as usize);
            let size = header.add(0x50).cast::<u32>().read() as usize;
            COUNTS.store(Box::leak(vec![0u32; size].into_boxed_slice()).as_mut_ptr(), Relaxed);
            OTHERS.store(Box::leak(vec![[0u64; 2]; OTHERS_LEN].into_boxed_slice()).as_mut_ptr(), Relaxed);
            BASE.store(base as usize, Relaxed);
            SIZE.store(size, Relaxed);
            assert!(!AddVectoredExceptionHandler(1, step).is_null());
            SymSetOptions(0x2);
            assert!(SymInitialize(GetCurrentProcess(), c".".as_ptr().cast(), 1) != 0);
        }
    }

    #[inline(never)]
    pub fn count(f: impl FnOnce()) {
        ON.store(true, Relaxed);
        unsafe { std::arch::asm!("pushfq", "or qword ptr [rsp], 0x100", "popfq") };
        f();
        ON.store(false, Relaxed);
    }

    fn name(place: u64) -> String {
        let mut symbol = [0u64; 300];
        let bytes = symbol.as_mut_ptr().cast::<u8>();
        unsafe {
            bytes.cast::<u32>().write(88);
            bytes.add(80).cast::<u32>().write(2000);
            if SymFromAddr(GetCurrentProcess(), place, &mut 0, bytes) == 0 {
                return "?".to_owned();
            }
            std::ffi::CStr::from_ptr(bytes.add(84).cast()).to_string_lossy().into_owned()
        }
    }

    /// How often each function of this program was entered since the last call, by the steps at its first instruction, and
    /// all steps in this program. A program without symbols has only the second.
    pub fn take_calls() -> (BTreeMap<String, u64>, u64) {
        let (counts, size, base) = (COUNTS.load(Relaxed), SIZE.load(Relaxed), BASE.load(Relaxed));
        let (mut calls, mut all) = (BTreeMap::new(), 0);
        for at in 0..size {
            let n = std::mem::take(unsafe { &mut *counts.add(at) });
            if n > 0 {
                all += u64::from(n);
                let mut symbol = [0u64; 300];
                let (bytes, mut after) = (symbol.as_mut_ptr().cast::<u8>(), 0);
                unsafe {
                    bytes.cast::<u32>().write(88);
                    bytes.add(80).cast::<u32>().write(2000);
                    if SymFromAddr(GetCurrentProcess(), (base + at) as u64, &mut after, bytes) != 0 && after == 0 {
                        *calls.entry(name((base + at) as u64)).or_default() += u64::from(n);
                    }
                }
            }
        }
        (0..OTHERS_LEN).for_each(|i| unsafe { *OTHERS.load(Relaxed).add(i) = [0; 2] });
        (calls, all)
    }

    /// The counts of each function since the last call: outside of this program, and in it.
    pub fn take() -> (BTreeMap<String, u64>, BTreeMap<String, u64>) {
        let (counts, size, base) = (COUNTS.load(Relaxed), SIZE.load(Relaxed), BASE.load(Relaxed));
        let (mut own, mut others) = (BTreeMap::new(), BTreeMap::new());
        for at in 0..size {
            let n = std::mem::take(unsafe { &mut *counts.add(at) });
            if n > 0 {
                *own.entry(name((base + at) as u64)).or_default() += u64::from(n);
            }
        }
        for i in 0..OTHERS_LEN {
            let [place, n] = std::mem::take(unsafe { &mut *OTHERS.load(Relaxed).add(i) });
            if n > 0 {
                *others.entry(format!("out: {}", name(place))).or_default() += n;
            }
        }
        (others, own)
    }
}

fn main() {
    Application::new().run(|cx: &mut App| {
        let options = WindowOptions {
            window_bounds: Some(WindowBounds::Windowed(Bounds::centered(None, size(px(400.0), px(300.0)), cx))),
            show: false,
            focus: false,
            ..Default::default()
        };
        let window = cx.open_window(options, |_, cx| cx.new(|_| Page { shown: None })).expect("a window");
        let (hwnd, scale) = window
            .update(cx, |_, window, _| match raw_window_handle::HasWindowHandle::window_handle(window).expect("a handle").as_raw() {
                raw_window_handle::RawWindowHandle::Win32(handle) => (handle.hwnd.get(), window.scale_factor()),
                other => panic!("{other:?}"),
            })
            .expect("the window");
        cx.spawn(async move |cx| {
            // Only for the proof: what the same rows cost when GPUI clips everything.
            let no_size = std::env::args().any(|a| a == "no-size");
            if !no_size {
                size_window(hwnd, (400.0 * scale).round() as i32, (300.0 * scale).round() as i32);
            }
            cx.update(|cx| work(window, no_size, cx)).expect("the app");
        })
        .detach();
    });
}

fn work(window: WindowHandle<Page>, no_size: bool, cx: &mut App) {
        let given = window.update(cx, |_, window, _| window.viewport_size()).expect("the window");
        let calls = std::env::args().any(|a| a == "calls");
        if (given == size(px(400.0), px(300.0))) == no_size || (no_size && !calls) {
            eprintln!("STOPPED: GPUI reports a window of {given:?}, not 400 x 300");
            std::process::exit(8);
        }
        if calls {
            steps::start();
            rows(window, cx, Mode::Calls);
            std::process::exit(0);
        }
        if std::env::args().any(|a| a == "probe") {
            let value = "The quick brown fox jumps over the lazy dog. ".repeat(5);
            let shown = show(window, false, "Georgia", &value, cx);
            let host = &shown.0;
            let wheel = |cx: &mut App, what: &str| {
                let moved: Vec<bool> = [-40.0, 40.0, 40.0, -40.0].iter().map(|by| {
                    let mut m = false;
                    frame(window, cx, || m = host.borrow_mut().handle_scroll(20.0, 20.0, *by, 0.0));
                    m
                }).collect();
                let host = host.borrow();
                println!("{what}: {moved:?}, focus {}, caret {:?}", host.focused_is_text_input(), host.focused_text_edit_state().map(|(v, e)| (v.len(), format!("{e:?}"))));
            };
            wheel(cx, "shown");
            press(window, &shown, "a", cx);
            wheel(cx, "after a letter");
            for i in 0..210 {
                frame(window, cx, || { host.borrow_mut().handle_click(10.0 + (i * 37 % 270) as f32, 20.0); });
                if [0, 1, 9, 209].contains(&i) { wheel(cx, &format!("after click {}", i + 1)); }
            }
            std::process::exit(0);
        } else if std::env::args().any(|a| a == "count") {
            steps::start();
            const FRAMES: usize = 16;
            short_rows(window, cx, &mut |name, one, cx| {
                for i in 0..32 {
                    one(i, cx);
                }
                for i in 0..FRAMES {
                    steps::count(|| {
                        one(i, cx);
                    });
                }
                let (other, own) = steps::take();
                println!("ROW\t{name}\t{}\t{}", own.values().sum::<u64>() / FRAMES as u64, other.values().sum::<u64>() / FRAMES as u64);
                for (function, n) in own.into_iter().chain(other) {
                    println!("F\t{name}\t{function}\t{:.1}", n as f64 / FRAMES as f64);
                }
            });
            std::process::exit(0);
        } else if std::env::args().any(|a| a == "few") {
            let mut out = Vec::new();
            short_rows(window, cx, &mut |name, one, cx| {
                let mut us: Vec<f64> = (0..1632).map(|i| one(i, cx)).skip(32).collect();
                us.sort_by(f64::total_cmp);
                out.push(format!("{name:?}:{:.2}", us[us.len() / 2]));
            });
            println!("{{\"us\":{{{}}}}}", out.join(","));
            std::process::exit(0);
        } else if std::env::args().any(|a| a == "info") {
            println!("PaintContent {} bytes, PaintRecord {} bytes", size_of::<bake_host_gpui::scene::PaintContent>(), size_of::<bake_host_gpui::scene::PaintRecord>());
            println!("scale {}", window.update(cx, |_, w, _| w.scale_factor()).unwrap());
        } else {
            let has = |word: &str| std::env::args().any(|a| a == word);
            rows(window, cx, if has("plant") { Mode::Plant } else if has("judge") { Mode::Judge } else { Mode::Short });
            std::process::exit(0);
        }
        let words = "The quick brown fox jumps over the lazy dog. ";
        let take = |s: &str, n: usize| s.chars().cycle().take(n).collect::<String>();
        let lines50 = vec![take(words, 40); 50].join("\n");
        for (name, area, value) in [("500 letters typed", false, String::new()), ("500 letters typed under 50 lines", true, lines50)] {
            let shown = show(window, area, "Georgia", &value, cx);
            let (mut most, mut most_bytes, mut last) = (0, 0, (0, 0, 0));
            for i in 0..500 {
                press(window, &shown, ["a", "e", "n", "t", "o"][i % 5], cx);
                last = shown.1.borrow().bench_lines();
                most = most.max(last.0);
                most_bytes = most_bytes.max(last.1);
            }
            println!("{name}: {} pictures, {} KB at the end; at most {most}, {} KB", last.0, last.1 / 1024, most_bytes / 1024);
        }
        // Is a line above the widest picture (8192 device px) of a `<Text>` drawn? "refused" pictures are not.
        for family in ["system-ui", "Georgia"] {
            for letters in [20, 400, 2000] {
                let shown = show_text(window, family, &take(words, letters), cx);
                cx.update_window(window.into(), |_, window, cx| window.draw(cx).clear()).expect("the window");
                let (drawn, _, refused) = shown.1.borrow().bench_lines();
                println!("<Text> nowrap, {family}, {letters} letters: {drawn} pictures drawn, {refused} refused");
            }
        }
        std::process::exit(0);
}
