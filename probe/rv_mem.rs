//! The bytes that a first screen and a change of the pixel ratio need at most, and those that stay. One page for each run: RV_KIND, RV_COUNT.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, tags::Tag};
use std::alloc::{GlobalAlloc, Layout, System};
use std::{ptr::null_mut, sync::atomic::{AtomicUsize, Ordering::Relaxed}};
use support::{MockDoc, mock_doc};
static NOW: AtomicUsize = AtomicUsize::new(0);
static MOST: AtomicUsize = AtomicUsize::new(0);
struct Count;
unsafe impl GlobalAlloc for Count {
    unsafe fn alloc(&self, l: Layout) -> *mut u8 { let n = NOW.fetch_add(l.size(), Relaxed) + l.size(); MOST.fetch_max(n, Relaxed); System.alloc(l) }
    unsafe fn dealloc(&self, p: *mut u8, l: Layout) { NOW.fetch_sub(l.size(), Relaxed); System.dealloc(p, l) }
}
#[global_allocator]
static ALLOC: Count = Count;
unsafe fn add(d: &mut MockDoc, parent: *mut Node, tag: Tag, class: &str, text: &str) -> *mut Node {
    let n = d.create_node(tag); d.set_class_list(n, class); if class.is_empty() { d.set_attr(n, "data-bake-text", Some("")); }
    if !text.is_empty() { d.set_text(n, text); } d.insert_node(parent, n, null_mut()); n
}
#[test]
fn rv_mem() { unsafe {
    let Ok(kind) = std::env::var("RV_KIND") else { return }; let count: usize = std::env::var("RV_COUNT").unwrap().parse().unwrap();
    let mut d = mock_doc();
    // The host of the tests notes each call. This one measures without a note, so the notes are in no number.
    d.styled_measure = Some(|_, _, text, size, _, _, _, width, _, _| { let all = text.chars().count() as f32 * size * 0.5; Some((all.min(width), (all / width.max(size)).ceil().max(1.) * size * 1.25)) });
    d.set_stylesheet("a", ".page { padding: 1px } .p { color: black } .grid { display: grid } .box { container-type: inline-size } .row { display: flex; flex-direction: row } .trow { display: flex } .grow { flex: 1 } @container (min-width: 100px) { .p { color: blue } }");
    let root = d.root; let page = add(&mut d, root, Tag::View, "page box", "");
    for i in 0..count { if kind == "grid" { let g = add(&mut d, page, Tag::View, "box grid", ""); add(&mut d, g, Tag::Text, "", &format!("some words {i} beside")); let b = add(&mut d, g, Tag::View, "box", ""); add(&mut d, b, Tag::Text, "p", "some plain words"); }
        else if kind.ends_with("row") { let t = if kind == "row" { Tag::View } else { Tag::Text }; let g = add(&mut d, page, t, &kind, ""); let w = add(&mut d, g, Tag::Text, "t", ""); add(&mut d, w, Tag::Text, "", &format!("some words {i} beside")); let b = add(&mut d, g, t, "box grow", ""); let p = add(&mut d, b, Tag::Text, "p", ""); add(&mut d, p, Tag::Text, "", "some plain words"); }
        else { add(&mut d, page, Tag::Text, "p", &format!("paragraph {i} {}", "of a long page with many words ".repeat(20))); } }
    for name in ["first screen", "pixel ratio"] {
        if name == "pixel ratio" { d.set_environment(false, 2., false, "en"); }
        d.host.calls = vec![]; let before = NOW.load(Relaxed); MOST.store(before, Relaxed);
        d.commit(320., 480.); d.host.calls = vec![];
        println!("MEM {kind} {count} | {name}: most {} stays {} cached {}", MOST.load(Relaxed) - before, NOW.load(Relaxed) as i64 - before as i64, d.text_cache.len());
    }
} }
