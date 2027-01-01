//! Allocations and host calls per operation. The same file runs on both commits.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, style::Transform2D, style_keys::{StyleKey, UNIT_POINT}, tags::Tag};
use std::{cell::Cell, collections::BTreeMap, ptr::null_mut};
use support::MockDoc as Doc;

struct Count;
thread_local! { static SEEN: Cell<Option<(usize, usize)>> = const { Cell::new(None) }; }
#[global_allocator]
static ALLOCATOR: Count = Count;
fn note(size: usize) {
    SEEN.with(|s| if let Some((n, b)) = s.get() { s.set(Some((n + 1, b + size))) });
}
// SAFETY: every operation forwards the original pointer and layout to System.
unsafe impl std::alloc::GlobalAlloc for Count {
    unsafe fn alloc(&self, l: std::alloc::Layout) -> *mut u8 { note(l.size()); std::alloc::System.alloc(l) }
    unsafe fn alloc_zeroed(&self, l: std::alloc::Layout) -> *mut u8 { note(l.size()); std::alloc::System.alloc_zeroed(l) }
    unsafe fn realloc(&self, p: *mut u8, l: std::alloc::Layout, n: usize) -> *mut u8 { note(n); std::alloc::System.realloc(p, l, n) }
    unsafe fn dealloc(&self, p: *mut u8, l: std::alloc::Layout) { std::alloc::System.dealloc(p, l) }
}

const CSS: &str = "body { margin: 0 } .b { width: 100px; height: 60px; background: blue }
    .l { width: 100px; height: 60px; margin-top: -50px; background: red }
    .o5 { opacity: .5 } .press:active { opacity: .5 } .tint:hover { background: green } .hov:hover { opacity: .5 } .full:hover { opacity: 1 }
    .t { transition: opacity 100000ms linear }";

unsafe fn div(d: &mut Doc, p: *mut Node, c: &str) -> *mut Node {
    let n = d.create_node(Tag::View);
    d.set_class_list(n, c);
    d.insert_node(p, n, null_mut());
    n
}

/// 20 groups of two plain wrappers, a box and a later sibling that overlaps it. Returns the first wrapper and box.
unsafe fn scene(wrap: &str, class: &str) -> (Box<Doc>, *mut Node, *mut Node) {
    let mut d = support::mock_doc();
    d.load_stylesheet(CSS);
    let mut first = None;
    for _ in 0..20 {
        let root = d.root;
        let page = div(&mut d, root, "");
        let outer = div(&mut d, page, "");
        let inner = div(&mut d, outer, wrap);
        let boxed = div(&mut d, inner, &format!("b {class}"));
        div(&mut d, page, "l");
        first.get_or_insert((inner, boxed));
    }
    d.commit(390., 844.);
    let (wrapper, boxed) = first.unwrap();
    (d, wrapper, boxed)
}

unsafe fn measure(name: &str, wrap: &str, class: &str, mut op: impl FnMut(&mut Doc, *mut Node, *mut Node, usize)) {
    let (mut d, wrapper, boxed) = scene(wrap, class);
    const WARM: usize = 64;
    const RUNS: usize = 1000;
    let (mut count, mut bytes, mut most) = (0, 0, 0);
    let mut calls: BTreeMap<String, usize> = BTreeMap::new();
    for i in 0..WARM + RUNS {
        d.host.calls.clear();
        SEEN.set(Some((0, 0)));
        op(&mut d, wrapper, boxed, i);
        let (n, b) = SEEN.replace(None).unwrap();
        if i >= WARM {
            count += n;
            bytes += b;
            most = most.max(n);
            for call in &d.host.calls {
                let text = format!("{call:?}");
                *calls.entry(text.split([' ', '{', '(']).next().unwrap().to_owned()).or_default() += 1;
            }
        }
    }
    let calls: Vec<String> = calls.iter().map(|(k, v)| format!("{k} {}", *v as f64 / RUNS as f64)).collect();
    println!("COUNT | {name} | allocations {} (most {most}) | bytes {} | calls {}", count as f64 / RUNS as f64, bytes as f64 / RUNS as f64, calls.join(", "));
}

#[test]
fn counts() {
    unsafe {
        for (page, class) in [("plain", ""), ("translucent", "o5")] {
            let n = |op: &str| format!("{page} box: {op}");
            measure(&n("empty commit"), "", class, |d, _, _, _| { d.commit(390., 844.); });
            measure(&n("prop commit, width"), "", class, |d, _, b, i| {
                d.set_style(b, StyleKey::Width, 90. + (i % 2) as f64, UNIT_POINT);
                d.commit(390., 844.);
            });
            measure(&n("prop commit, height of the wrapper"), "", class, |d, w, _, i| {
                d.set_style(w, StyleKey::Height, 90. + (i % 2) as f64, UNIT_POINT);
                d.commit(390., 844.);
            });
            measure(&n("direct opacity .8/.9 and commit"), "", class, |d, _, b, i| {
                d.set_opacity_direct(b, 0.8 + (i % 2) as f32 / 10.);
                d.commit(390., 844.);
            });
            measure(&n("direct opacity 1/.9 and commit"), "", class, |d, _, b, i| {
                d.set_opacity_direct(b, 0.9 + (i % 2) as f32 / 10.);
                d.commit(390., 844.);
            });
            measure(&n("direct transform and commit"), "", class, |d, _, b, i| {
                d.set_transform_direct(b, Transform2D { tx: 1. + (i % 9) as f32, ..Transform2D::IDENTITY });
                d.commit(390., 844.);
            });
            measure(&n("direct opacity of the wrapper and commit"), "", class, |d, w, _, i| {
                d.set_opacity_direct(w, 0.5 + (i % 9) as f32 / 100.);
                d.commit(390., 844.);
            });
            measure(&n("press and release, no rule"), "", class, |d, _, b, _| {
                for target in [b, null_mut()] { d.input.set_active(target); d.commit(390., 844.); }
            });
            measure(&n("press and release, pressed opacity"), "", &format!("{class} press"), |d, _, b, _| {
                for target in [b, null_mut()] { d.input.set_active(target); d.commit(390., 844.); }
            });
            measure(&n("press and release of a wrapper with a pressed opacity"), "press", class, |d, w, _, _| {
                for target in [w, null_mut()] { d.input.set_active(target); d.commit(390., 844.); }
            });
            measure(&n("hover and leave, hovered background"), "", &format!("{class} tint"), |d, _, b, _| {
                for target in [b, null_mut()] { d.input.set_hover(target); d.commit(390., 844.); }
            });
            measure(&n("hover and leave, hovered opacity"), "", &format!("{class} hov"), |d, _, b, _| {
                for target in [b, null_mut()] { d.input.set_hover(target); d.commit(390., 844.); }
            });
            measure(&n("hover and leave, hovered opacity with a transition"), "", &format!("{class} hov t"), |d, _, b, _| {
                for target in [b, null_mut()] { d.input.set_hover(target); d.commit(390., 844.); }
            });
            measure(&n("hover and leave, translucent at rest and opaque under the pointer"), "", "o5 full", |d, _, b, _| {
                for target in [b, null_mut()] { d.input.set_hover(target); d.commit(390., 844.); }
            });
            measure(&n("style at rest opacity on and off"), "", class, |d, _, b, _| {
                for c in ["b o5", "b"] { d.set_class_list(b, c); d.commit(390., 844.); }
            });
            // The first round starts the fade, every later one is a tick of it.
            measure(&n("tick of a fading wrapper"), "t", class, |d, w, _, i| {
                if i == 0 { d.set_class_list(w, "t o5"); d.commit(390., 844.); d.tick_motion_and_flush(0.); }
                d.tick_motion_and_flush(20. * (i + 1) as f64);
            });
        }
    }
}
