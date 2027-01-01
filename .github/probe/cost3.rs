//! Reviewer's probe: one scene and F frames of it, for an instruction counter around the process.
#![allow(unsafe_op_in_unsafe_fn, dangerous_implicit_autorefs)]
mod support;
use bake_core::node::Node;
use bake_core::style_keys::{StyleKey, UNIT_POINT};
use bake_core::tags::Tag;
use std::alloc::{GlobalAlloc, Layout, System};
use std::ptr::null_mut;
use std::sync::atomic::{AtomicUsize, Ordering::Relaxed};
use support::{MockDoc, mock_doc};
struct Count;
static CALLS: AtomicUsize = AtomicUsize::new(0);
#[global_allocator]
static A: Count = Count;
unsafe impl GlobalAlloc for Count {
    unsafe fn alloc(&self, l: Layout) -> *mut u8 { CALLS.fetch_add(1, Relaxed); System.alloc(l) }
    unsafe fn dealloc(&self, p: *mut u8, l: Layout) { System.dealloc(p, l) }
}
/// A page of `boxes` in rows of ten, in one box under the page. Returns the cells.
unsafe fn page(boxes: usize, css: &str) -> (Box<MockDoc>, Vec<*mut Node>) {
    let mut d = mock_doc();
    d.load_stylesheet(&format!("html, body, #root {{ height: 100%; margin: 0 }} {css}"));
    let all = d.create_node(Tag::View);
    d.set_attr(all, "style", Some("flex-shrink: 0"));
    d.insert_node(d.root, all, null_mut());
    let mut cells = vec![];
    while cells.len() < boxes {
        let row = d.create_node(Tag::View);
        d.set_attr(row, "style", Some("flex-shrink: 0; flex-direction: row; height: 20px"));
        d.insert_node(all, row, null_mut());
        for _ in 0..9 { let c = d.create_node(Tag::View); d.set_attr(c, "style", Some("width: 20px; height: 10px; flex-shrink: 0")); d.insert_node(row, c, null_mut()); cells.push(c); }
    }
    d.commit(390., 844.);
    (d, cells)
}
#[test]
fn cost() {
    let Ok(scene) = std::env::var("SCENE") else { return };
    let f: usize = std::env::var("F").unwrap().parse().unwrap();
    let p: Vec<&str> = scene.split(':').collect();
    let (kind, n) = (p[0], p[1].parse::<usize>().unwrap());
    let boxes = p.get(2).map_or(5000, |v| v.parse().unwrap());
    let mut css = String::from("@keyframes k { from { transform: translateX(0) } to { transform: translateX(5px) } } @keyframes o { from { opacity: 0 } to { opacity: 1 } } @keyframes far { to { transform: translateY(99999px) } } .hov:hover { transform: translateX(3px) } .hov { transform: translateX(0) } ");
    for i in 0..n.max(1) {
        let ms = if kind.ends_with("each") { 160 + 16 * i } else { 160 };
        let (name, more) = match kind { "sameopacity" | "opacityeach" => ("o", ""), "loop" => ("k", "infinite"), "steps" | "stepseach" => ("k", "steps(4)"), "forwardseach" => ("k", "forwards"), "fareach" => ("far", "forwards"), _ => ("k", "") };
        css += &format!(".a{i} {{ animation: {name} {ms}ms linear {more} }} .t{i} {{ transition: transform {ms}ms linear; transform: translateX(0) }} .t{i}.on {{ transform: translateX(4px) }} ");
    }
    unsafe {
        let (mut d, cells) = page(boxes, &css);
        let animated = !matches!(kind, "height" | "layout" | "width" | "transform" | "idle" | "scroll" | "hover" | "mount");
        let class = |i: usize| if kind.starts_with("transition") { format!("t{i}") } else { format!("a{i}") };
        if animated {
            for i in 0..n { d.set_class_list(cells[i], &class(i)); }
            d.commit(390., 844.);
            if kind.starts_with("transition") { for i in 0..n { d.set_class_list(cells[i], &format!("t{i} on")); } d.commit(390., 844.); }
            d.tick_motion_and_flush(0.);
        }
        if kind == "hover" { d.set_class_list(cells[0], "hov"); d.commit(390., 844.); }
        if kind == "transform" { d.set_style(cells[0], StyleKey::TranslateX, 1., UNIT_POINT); d.commit(390., 844.); }
        let (calls, host, heights, runs) = (CALLS.load(Relaxed), d.host.calls.len(), d.host.page_heights.len(), d.layout_runs);
        let root = d.root;
        for k in 1..=f {
            match kind {
                "height" => { std::hint::black_box(d.content_height()); }
                "layout" => { d.set_attr(cells[7], "style", Some(&format!("width: 20px; height: {}px; flex-shrink: 0", 9 + k % 2))); d.commit(390., 844.); }
                "width" => { d.set_style(cells[7], StyleKey::Width, (20 + k % 2) as _, UNIT_POINT); d.commit(390., 844.); }
                "transform" => { d.set_style(cells[0], StyleKey::TranslateX, (1 + k % 2) as _, UNIT_POINT); d.commit(390., 844.); }
                "hover" => { d.input.set_hover(if k % 2 == 1 { cells[0] } else { null_mut() }); d.commit(390., 844.); }
                "idle" => { d.commit(390., 844.); }
                "scroll" => { d.set_scroll_offset(root, 0., (k % 50) as f32); d.commit(390., 844.); }
                "mount" => { std::hint::black_box(page(boxes, "")); }
                "cancelall" if k == 5 => { for i in 0..n { d.set_class_list(cells[i], ""); } d.commit(390., 844.); }
                "cancel" if k >= 2 && k - 2 < n => { d.set_class_list(cells[k - 2], ""); d.commit(390., 844.); d.tick_motion_and_flush(k as f64 * 16.); }
                _ => { d.tick_motion_and_flush(k as f64 * 16.); }
            }
        }
        println!("GOT alloc {} host {} heights {} layouts {} {}", CALLS.load(Relaxed) - calls, d.host.calls.len() - host, d.host.page_heights.len() - heights, d.layout_runs - runs, walks());
    }
}
fn walks() -> String { String::new() }
