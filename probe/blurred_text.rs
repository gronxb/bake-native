//! A text behind `backdrop-filter: blur()` has the lines it has on the page. Each case paints a page in a real, hidden
//! window. Then `DrawnText` has two counts for the text: what the page drew, and what the copy behind the blur drew.
//!
//! The letters of the titles are more than 8 px wider than their boxes without `letter-spacing`, so a copy that forgets
//! the spacing breaks them.
//!
//! It has its own `main`: AppKit wants the window on the main thread, which libtest does not give.
//! `cargo test --features layout-dump --test blurred_text [<case>…]`: without the feature nothing is counted, and cargo
//! leaves this test out.

use std::cell::RefCell;
use std::rc::Rc;

use bake_core::tags::Tag;
use bake_host_gpui::BakeDesktopHost;
use bake_host_gpui::element::{BakeGpuiModalOverlayElement, BakeGpuiRootElement, SvgImageCache};
use gpui::{
    App, AppContext, Application, Bounds, Context, IntoElement, ParentElement, Render, Styled, Window, WindowBounds,
    WindowHandle, WindowOptions, div, px, size,
};

const WINDOW: [f32; 2] = [400.0, 300.0];
const CSS: &str = "body { margin: 0 } \
    .page { position: relative; width: 100%; height: 100%; background-color: white } \
    .title { position: absolute; left: 16px; top: 16px; font-size: 20px; letter-spacing: -1px } \
    .header { position: absolute; left: 0; top: 0; width: 100%; height: 120px; backdrop-filter: blur(8px) } \
    .scroll { position: absolute; left: 0; top: 0; width: 100%; height: 100% } \
    .tall { position: relative; width: 100%; height: 900px } \
    .low { top: 116px } \
    .narrow { width: 150px } .os { overflow: scroll } .oa { overflow: auto } .oh { overflow: hidden } \
    .px { position: absolute; left: 0; top: 0; width: 400px; height: 300px } .flow { width: 100%; height: 100% } .grow { flex: 1 } \
    .dialog { position: absolute; left: 0; top: 0; width: 300px; height: 120px; margin: 0; padding: 0; border: none; \
      background-color: transparent; backdrop-filter: blur(8px) }";
const TITLE: &str = "'Warm layers for the winter'";

struct Case {
    name: &'static str,
    js: &'static str,
    /// Of the page in the window: left, top, width, height.
    root: [f32; 4],
    /// How far the scroll view is scrolled after the first frame.
    scroll: f32,
    /// A title of one line, else of more.
    one_line: bool,
}

const FULL: [f32; 4] = [0.0, 0.0, WINDOW[0], WINDOW[1]];
const OFFSET: [f32; 4] = [37.0, 53.0, 340.0, 200.0];
const PLAIN: &str = "make(TEXT, 'title', page, TITLE); make(VIEW, 'header', page);";
const SCROLLED: &str = "var scroll = make(SCROLL, 'scroll', page); __bn.attr(scroll, 'data-testid', 'scroll'); \
    make(TEXT, 'title low', make(VIEW, 'tall', scroll), TITLE); make(VIEW, 'header', page);";

const CASES: &[Case] = &[
    Case { name: "a_title_under_a_header", js: PLAIN, root: FULL, scroll: 0.0, one_line: true },
    Case { name: "in_a_smaller_root_with_an_offset", js: PLAIN, root: OFFSET, scroll: 0.0, one_line: true },
    Case { name: "in_a_scrolled_view", js: SCROLLED, root: FULL, scroll: 100.0, one_line: true },
    Case { name: "in_a_scrolled_view_with_an_offset", js: SCROLLED, root: OFFSET, scroll: 100.0, one_line: true },
    Case { name: "p_view_same_classes", js: "make(TEXT, 'title low', make(VIEW, 'tall', make(VIEW, 'scroll', page)), TITLE);", root: FULL, scroll: 0.0, one_line: true },
    Case { name: "p_scroll_plain", js: "make(TEXT, 'title low', make(VIEW, 'tall', make(SCROLL, 'scroll', page)), TITLE);", root: FULL, scroll: 0.0, one_line: true },
    Case { name: "p_scroll_overflow_scroll", js: "make(TEXT, 'title low', make(VIEW, 'tall', make(SCROLL, 'scroll os', page)), TITLE);", root: FULL, scroll: 0.0, one_line: true },
    Case { name: "p_scroll_px", js: "make(TEXT, 'title low', make(VIEW, 'tall', make(SCROLL, 'px', page)), TITLE);", root: FULL, scroll: 0.0, one_line: true },
    Case { name: "p_view_overflow_auto", js: "make(TEXT, 'title low', make(VIEW, 'tall', make(VIEW, 'scroll oa', page)), TITLE);", root: FULL, scroll: 0.0, one_line: true },
    Case { name: "p_view_overflow_hidden", js: "make(TEXT, 'title low', make(VIEW, 'tall', make(VIEW, 'scroll oh', page)), TITLE);", root: FULL, scroll: 0.0, one_line: true },
    Case { name: "p_scroll_in_flow", js: "make(TEXT, 'title low', make(VIEW, 'tall', make(SCROLL, 'flow', page)), TITLE);", root: FULL, scroll: 0.0, one_line: true },
    Case { name: "p_scroll_flex", js: "make(TEXT, 'title low', make(VIEW, 'tall', make(SCROLL, 'grow', page)), TITLE);", root: FULL, scroll: 0.0, one_line: true },
    Case { name: "p_scroll_in_root", js: "make(TEXT, 'title low', make(VIEW, 'tall', make(SCROLL, 'scroll', __bn.root())), TITLE);", root: FULL, scroll: 0.0, one_line: true },
    Case { name: "p_scroll_text_direct", js: "make(TEXT, 'title low', make(SCROLL, 'scroll', page), TITLE);", root: FULL, scroll: 0.0, one_line: true },
    Case {
        name: "a_title_of_several_lines",
        js: "make(TEXT, 'title narrow', page, TITLE); make(VIEW, 'header', page);",
        root: FULL,
        scroll: 0.0,
        one_line: false,
    },
];

struct Page {
    host: Rc<RefCell<BakeDesktopHost>>,
    images: Rc<RefCell<SvgImageCache>>,
    root: [f32; 4],
    /// What the next frame paints.
    page: bool,
    dialog: bool,
}

impl Render for Page {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        // Sizes in px: on Windows a window that was never shown has none of its own yet.
        let place = |[x, y, w, h]: [f32; 4]| div().absolute().left(px(x)).top(px(y)).w(px(w)).h(px(h));
        div()
            .relative()
            .w(px(WINDOW[0]))
            .h(px(WINDOW[1]))
            .children(self.page.then(|| {
                place(self.root).child(BakeGpuiRootElement {
                    host: self.host.clone(),
                    svg_cache: self.images.clone(),
                    drag_origin: Default::default(),
                    focus_handle: None,
                    ime_register: None,
                    select_menu: None,
                })
            }))
            .children(self.dialog.then(|| {
                place(FULL).child(BakeGpuiModalOverlayElement {
                    host: self.host.clone(),
                    svg_cache: self.images.clone(),
                    drag_origin: Default::default(),
                    focus_handle: None,
                    ime_register: None,
                    select_menu: None,
                })
            }))
    }
}

/// The app's run loop empties the pool of Objective-C objects after each frame. This program never returns to it.
#[cfg(target_os = "macos")]
fn with_pool(frame: impl FnOnce()) {
    objc::rc::autoreleasepool(frame);
}

#[cfg(not(target_os = "macos"))]
fn with_pool(frame: impl FnOnce()) {
    frame();
}

fn open(js: &str, root: [f32; 4], dialog: bool, cx: &mut App) -> WindowHandle<Page> {
    let options = WindowOptions {
        window_bounds: Some(WindowBounds::Windowed(Bounds::centered(None, size(px(WINDOW[0]), px(WINDOW[1])), cx))),
        show: false,
        focus: false,
        ..Default::default()
    };
    let script = format!(
        "var VIEW = {}, TEXT = {}, SCROLL = {}, MODAL = {}, TITLE = {TITLE}; \
         function make(tag, name, parent, text) {{ \
           var node = __bn.create(tag); __bn.className(node, name); if (text) __bn.text(node, text); \
           __bn.insert(parent, node, null); return node; \
         }} \
         var page = make(VIEW, 'page', __bn.root()); {js} __bn.commit();",
        Tag::View as u32,
        Tag::Text as u32,
        Tag::ScrollView as u32,
        Tag::Modal as u32,
    );
    cx.open_window(options, |window, cx| {
        let mut host = BakeDesktopHost::new(root[2], root[3], window.scale_factor());
        host.ensure_text_system(window.text_system().clone());
        host.set_environment(false, window.scale_factor(), false, "en-US");
        host.set_separate_modal_layer(dialog);
        host.load_stylesheet(CSS);
        host.boot_hermes_and_eval(script.as_bytes(), "blurred_text.js").expect("the script runs");
        let (host, images) = (Rc::new(RefCell::new(host)), Rc::new(RefCell::new(SvgImageCache::default())));
        cx.new(|_| Page { host, images, root, page: true, dialog })
    })
    .expect("a window")
}

/// Paints one frame. Returns the counts of each text: of the page first, then of each copy.
fn frame(window: WindowHandle<Page>, cx: &mut App) -> Vec<Vec<u32>> {
    let page = window
        .update(cx, |page, window, _| {
            page.host.borrow_mut().commit_current();
            window.refresh();
            page.images.clone()
        })
        .expect("the window is open");
    with_pool(|| {
        cx.update_window(window.into(), |_, window, cx| window.draw(cx).clear()).expect("the window is open");
    });
    let counts = page.borrow().drawn_text.counts();
    window.update(cx, |p, _, _| {
        let dump: String = p.host.borrow().layout_dump_json_with(&page.borrow().drawn_text).chars().take(2600).collect();
        println!("  PROBE {counts:?} {:?}\n  PROBE dump {}", page.borrow().drawn_text, dump.replace('\n', " "));
    }).expect("open");
    counts
}

fn expect(step: &str, seen: &[Vec<u32>], painters: usize, one_line: bool) -> Result<(), String> {
    let right = match seen {
        [text] => text.len() == painters && text.iter().all(|&n| n == text[0]) && (text[0] == 1) == one_line,
        _ => false,
    };
    let lines = if one_line { "one line" } else { "the same lines, more than one," };
    if right { Ok(()) } else { Err(format!("{step}: {seen:?}, expected one text with {lines} from {painters} painters")) }
}

fn check(case: &Case, cx: &mut App) -> Result<String, String> {
    println!("  PROBE case {}", case.name);
    let window = open(case.js, case.root, false, cx);
    let mut result = expect("first frame", &frame(window, cx), 2, case.one_line);
    if case.scroll > 0.0 {
        let scrolled = window
            .update(cx, |page, _, _| page.host.borrow_mut().scroll_container_for_test(Some("scroll"), 0.0, case.scroll))
            .expect("the window is open");
        if scrolled != Some((0.0, case.scroll)) {
            result = result.and(Err(format!("SETUP: scrolled to {scrolled:?}")));
        }
        let scrolled = expect("scrolled", &frame(window, cx), 2, case.one_line);
        println!("  PROBE scrolled: {scrolled:?}");
        result = result.and(scrolled);
    }
    // Nothing has changed: the kept picture has the same lines.
    result = result.and_then(|()| expect("the frame after", &frame(window, cx), 2, case.one_line));
    let _ = window.update(cx, |_, window, _| window.remove_window());
    result.map(|()| "the lines of the page".to_owned())
}

/// The dialog has a layer of its own. It moves, so its blur is made again from a page that is not painted again.
fn only_the_dialog_is_painted_again(cx: &mut App) -> Result<String, String> {
    let window = open(
        "make(TEXT, 'title', page, TITLE); var dialog = make(MODAL, 'dialog', __bn.root()); \
         __bn.commit(); __bn.showModal(dialog); \
         function tick() { __bn.attr(dialog, 'style', 'left: 20px'); __bn.commit(); } requestAnimationFrame(tick);",
        OFFSET,
        true,
        cx,
    );
    let mut result = expect("page and dialog", &frame(window, cx), 2, true);
    window
        .update(cx, |page, _, _| {
            page.page = false;
            assert_eq!(page.host.borrow_mut().flush_rafs(), 1, "the dialog moves");
        })
        .expect("the window is open");
    // Only a frame of the page starts the counts anew.
    result = result.and_then(|()| expect("the dialog alone", &frame(window, cx), 3, true));
    result = result.and_then(|()| expect("the dialog once more", &frame(window, cx), 4, true));
    let _ = window.update(cx, |_, window, _| window.remove_window());
    result.map(|()| "the lines of the page".to_owned())
}

fn main() {
    if !cfg!(any(target_os = "macos", target_os = "windows")) {
        return println!("BakeNative has desktop apps on macOS and Windows only");
    }
    let wanted: Vec<_> = std::env::args().skip(1).filter(|a| !a.starts_with('-')).collect();
    Application::new().run(move |cx: &mut App| {
        let runs = |name: &str| wanted.is_empty() || wanted.iter().any(|w| name.contains(w.as_str()));
        let mut failed = false;
        let mut report = |name: &str, result: Result<String, String>| {
            println!("{} {name}: {}", if result.is_ok() { "ok  " } else { "FAIL" }, result.as_ref().unwrap_or_else(|e| e));
            failed |= result.is_err();
        };
        for case in CASES.iter().filter(|case| runs(case.name)) {
            report(case.name, check(case, cx));
        }
        let name = "only_the_dialog_is_painted_again";
        if runs(name) {
            report(name, only_the_dialog_is_painted_again(cx));
        }
        std::process::exit(failed.into());
    });
}
