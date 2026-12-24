//! Time of one style change in a large tree, for #1060. The host does nothing, so the time is the core's:
//! styles, layout and the walk that hands boxes to the host. Not for `main`.
//! Prints one JSON line: the median time, the instructions per change, and what the changes made the core do.
#![allow(unsafe_op_in_unsafe_fn)]
use bake_core::{doc::Doc, node::Node, tags::Tag};
use bake_host::*;
use std::{ffi::c_void, hint::black_box, ptr::null_mut, time::Instant};

const SCALE: f32 = 2.625;
const CARDS: usize = 600;
/// Changes that are made first and not counted, then the counted ones.
const WARM_UP: usize = 100;
const CHANGES: usize = 400;
/// The picture grows by this much with every change, 16.8 units of 1/64 device px: no size comes twice,
/// so no width that the title gets was measured before.
const STEP: f32 = 0.1;

#[derive(Default)]
struct NoHost {
    views: usize,
    frames: usize,
    calls: std::collections::BTreeMap<(&'static str, &'static str), u64>,
}

impl NativeHostConfig for NoHost {
    type View = usize;
    fn view_to_raw(v: usize) -> *mut c_void { std::ptr::without_provenance_mut(v) }
    fn view_from_raw(v: *mut c_void) -> usize { v.addr() }
    fn null_view() -> usize { 0 }
    fn create_view(&mut self, _: HostNodeKind, _: u32) -> usize {
        self.views += 1;
        self.views + 1
    }
    fn set_text(&mut self, view: usize, _: &ResolvedTextRuns) { self.count("set_text", view);}
    fn set_text_insets(&mut self, view: usize, _: [f32; 4]) -> bool { self.count("set_text_insets", view); true }
    /// One line of 20 units per 8 px of letter, broken at the width, on whole units like a real measurer.
    fn measure_text(&mut self, req: &TextMeasureReq) -> Size {
        let letters = req.text_len;
        let width = letters as f32 * 8.0;
        let line = if req.line_height > 0.0 { req.line_height } else { 20.0 };
        if req.max_width.is_finite() && req.max_width > 0.0 && width > req.max_width {
            Size::new(req.max_width, (width / req.max_width).ceil() * line)
        } else {
            Size::new(width, line)
        }
    }
    fn insert_child(&mut self, view: usize, _: usize, _: u32) { self.count("insert_child", view);}
    fn remove_child(&mut self, _: usize, _: usize) {}
    fn release_view(&mut self, _: usize) {}
    fn set_frame(&mut self, view: usize, _: f32, _: f32, _: f32, _: f32) { self.count("set_frame", view); self.frames += 1 }
    fn set_visual(&mut self, view: usize, _: &ResolvedVisual) { self.count("set_visual", view);}
    fn set_transform(&mut self, view: usize, _: &Transform2D, _: f32, _: f32) { self.count("set_transform", view);}
    fn set_image(&mut self, _: usize, _: &ResolvedImage) {}
    fn set_control(&mut self, _: usize, _: &ControlPatch) {}
    fn set_custom(&mut self, _: usize, _: &CustomPayload) {}
    fn set_sticky(&mut self, view: usize, _: Option<&StickyConstraint>) { self.count("set_sticky", view);}
    fn set_scroll_to(&mut self, _: usize, _: f32, _: f32, _: bool) {}
    fn set_transform_direct(&mut self, _: usize, _: &Transform2D, _: f32, _: f32) {}
    fn set_opacity_direct(&mut self, _: usize, _: f32) {}
    fn set_list_config(&mut self, _: usize, _: &ListConfig) {}
    fn list_scroll_to(&mut self, _: usize, _: f32, _: bool) {}
    fn set_handlers(&mut self, view: usize, _: NodeId, _: u32) { self.count("set_handlers", view);}
    fn set_a11y(&mut self, view: usize, _: &ResolvedA11y) { self.count("set_a11y", view);}
    fn set_focus(&mut self, _: usize, _: bool) {}
    fn on_commit_end(&mut self) {}
    fn request_frame(&mut self) {}
    fn start_http(&mut self, _: &HttpReq) {}
    fn invoke_module(&mut self, _: &ModuleCall) {}
}

const ROLES: [&str; 7] = ["card", "head", "picture", "title", "bar", "fill", "body"];
impl NoHost {
    fn count(&mut self, what: &'static str, view: usize) {
        let role = if view < 3 { "page" } else { ROLES[(view - 3) % 7] };
        *self.calls.entry((what, role)).or_default() += 1;
    }
}
type D = Box<Doc<NoHost>>;

unsafe fn add(doc: &mut D, parent: *mut Node, tag: Tag, style: &str) -> *mut Node {
    let node = doc.create_node(tag);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(parent, node, null_mut());
    node
}

/// 8 nodes per card, with the lengths of an ordinary page: rem, px, a percentage, a share, a line-height factor.
unsafe fn mount() -> (D, *mut Node) {
    let mut doc = Doc::new_with_host(NoHost::default(), 1);
    doc.dpr = SCALE;
    let root = doc.root;
    let page = add(&mut doc, root, Tag::View, "padding: 1rem; gap: 0.75rem");
    let mut target = null_mut();
    for i in 0..CARDS {
        let card = add(&mut doc, page, Tag::View, "padding: 0.9rem; border: 1px solid #000; gap: 0.35rem");
        let head = add(&mut doc, card, Tag::View, "flex-direction: row; align-items: center; gap: 0.6rem");
        let picture = add(&mut doc, head, Tag::View, "width: 2.4rem; height: 2.4rem; flex-shrink: 0");
        let title = add(&mut doc, head, Tag::Text, "flex: 1; font-size: 0.95rem; line-height: 1.6");
        doc.set_text(title, "A title of a card");
        let bar = add(&mut doc, card, Tag::View, "height: 0.3rem; width: 66.6%");
        add(&mut doc, bar, Tag::View, "height: 100%; width: calc(50% - 2.4px)");
        let body = add(&mut doc, card, Tag::Text, "font-size: 0.82rem; line-height: 1.4");
        doc.set_text(body, "Two or three lines of text that say what the card is for and why one would open it.");
        if i == CARDS / 2 {
            target = picture;
        }
    }
    doc.commit(411.4, 900.0);
    (doc, target)
}

/// What one change made the core do, from the counters that the core has on both sides.
const NAMES: [&str; 7] = [
    "nodes asked for", "nodes laid out", "nodes placed", "texts asked for", "texts measured", "host calls", "frames set",
];

fn work(doc: &D, host_calls: u64) -> [u64; 7] {
    let ([asked, computed, performed], text) = (doc.layout.work(), doc.text_cache.stats());
    [asked, computed, performed, text.hits + text.misses, text.misses, host_calls, doc.host.frames as u64]
}

/// Instructions of this process so far. Only macOS tells them without a further dependency.
#[cfg(target_os = "macos")]
fn instructions() -> Option<u64> {
    unsafe extern "C" {
        fn proc_pid_rusage(pid: i32, flavor: i32, buffer: *mut c_void) -> i32;
    }
    // `rusage_info_v4` of <sys/resource.h>: a uuid of 16 bytes and 35 numbers, `ri_instructions` is number 29.
    let mut info = [0_u64; 64];
    let code = unsafe { proc_pid_rusage(std::process::id() as i32, 4, info.as_mut_ptr().cast()) };
    (code == 0 && info[31] > 0).then_some(info[31])
}
#[cfg(not(target_os = "macos"))]
fn instructions() -> Option<u64> {
    None
}

fn main() {
    unsafe {
        let (mut doc, target) = mount();
        let styles: Vec<String> = (1..=WARM_UP + CHANGES)
            .map(|i| {
                let size = 38.4 + STEP * i as f32;
                format!("width: {size:.1}px; height: {size:.1}px; flex-shrink: 0")
            })
            .collect();
        doc.host.calls.clear();
        let runs = doc.layout_runs;
        let mut host_calls = 0;
        let mut done = Vec::with_capacity(styles.len());
        let mut times = Vec::with_capacity(styles.len());
        let mut start_instructions = None;
        for (i, style) in styles.iter().enumerate() {
            if i == WARM_UP {
                start_instructions = instructions();
            }
            let before = work(&doc, host_calls);
            let start = Instant::now();
            doc.set_attr(target, "style", Some(style));
            let stats = black_box(doc.commit(411.4, 900.0));
            times.push(start.elapsed().as_secs_f64() * 1e3);
            host_calls += u64::from(stats.host_calls);
            let after = work(&doc, host_calls);
            done.push(std::array::from_fn::<u64, 7, _>(|k| after[k] - before[k]));
        }
        let used = instructions().zip(start_instructions).map(|(end, start)| (end - start) / CHANGES as u64);
        // Every change lays out once, moves the cards below it, and measures its text again. A change that a
        // cache answered would do less than the very first one. Some do a little more: the layout keeps a few sizes
        // of each box, and the new widths of the title push its smallest width out now and then.
        assert_eq!(doc.layout_runs - runs, styles.len() as u64);
        for (i, now) in done.iter().enumerate() {
            assert!((0..5).all(|k| now[k] >= done[0][k]), "change {i} does less than the first: {now:?} {:?} {NAMES:?}", done[0]);
            assert!(now[4] > 0 && now[6] > CARDS as u64 / 4, "change {i}: {now:?}");
        }
        let mut counted = times.split_off(WARM_UP);
        counted.sort_by(f64::total_cmp);
        let ms = (counted[CHANGES / 2 - 1] + counted[CHANGES / 2]) / 2.0;
        let rows: Vec<String> = (0..NAMES.len())
            .map(|k| {
                let of = done[WARM_UP..].iter().map(|d| d[k]);
                let (low, high, sum) = (of.clone().min().unwrap(), of.clone().max().unwrap(), of.sum::<u64>());
                format!(
                    "\"{}\":{{\"first\":{},\"low\":{low},\"high\":{high},\"mean\":{}}}",
                    NAMES[k], done[0][k], sum as f64 / CHANGES as f64
                )
            })
            .collect();
        let used = used.map_or("null".to_owned(), |n| n.to_string());
        for ((what, role), n) in &doc.host.calls { println!("CALL {what} {role} {:.2}", *n as f64 / styles.len() as f64); }
        let unit = |v: f32| (f64::from(v) * f64::from(SCALE) * 64.0 * 1000.0).round() / 1000.0;
        let page = (&(*doc.root).children)[0];
        for k in [400, 401] {
            let card = (&(*page).children)[k];
            let (head, bar, body) = ((&(*card).children)[0], (&(*card).children)[1], (&(*card).children)[2]);
            for (role, n) in ROLES.into_iter().zip([card, head, (&(*head).children)[0], (&(*head).children)[1], bar, (&(*bar).children)[0], body]) {
                let f = (*n).applied.frame.unwrap();
                println!("UNITS card {k} {role} x {} y {} w {} h {}", unit(f.x), unit(f.y), unit(f.w), unit(f.h));
            }
        }
        println!(
            "{{\"ms\":{ms},\"instructions\":{used},\"warmUp\":{WARM_UP},\"changes\":{CHANGES},\"work\":{{{}}}}}",
            rows.join(",")
        );
    }
}
