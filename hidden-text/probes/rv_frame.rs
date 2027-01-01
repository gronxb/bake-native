//! What one frame of a color transition costs: host calls, allocations, time. And the sizes of a node.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, style::Applied, tags::Tag};
use std::alloc::{GlobalAlloc, Layout, System};
use std::{cell::Cell, ptr::null_mut, time::Instant};
use support::mock_doc;
struct Count;
thread_local! { static N: Cell<u64> = const { Cell::new(0) }; }
#[global_allocator]
static A: Count = Count;
unsafe impl GlobalAlloc for Count {
    unsafe fn alloc(&self, l: Layout) -> *mut u8 { let _ = N.try_with(|n| n.set(n.get() + 1)); System.alloc(l) }
    unsafe fn dealloc(&self, p: *mut u8, l: Layout) { System.dealloc(p, l) }
}
#[test]
fn rv_frame() { unsafe {
    println!("SIZE Applied {} Node {}", size_of::<Applied>(), size_of::<Node>());
    for (what, style, text) in [("plain", "", "some plain words"), ("uppercase", "text-transform: uppercase", "some plain words"), ("tab stops", "white-space: pre", "a\tb"), ("break-all", "word-break: break-all", "long words")] {
        let mut d = mock_doc();
        d.set_stylesheet("a", &format!(".p {{ color: black; transition: color 1000ms linear; {style} }} .p.n {{ color: red }}"));
        let root = d.root;
        let nodes: Vec<*mut Node> = (0..100).map(|_| { let n = d.create_node(Tag::Text); d.set_class_list(n, "p"); d.set_text(n, text); d.insert_node(root, n, null_mut()); n }).collect();
        d.commit(320., 480.);
        for &n in &nodes { d.set_class_list(n, "p n"); }
        d.commit(320., 480.);
        d.tick_motion_and_flush(0.); d.tick_motion_and_flush(5.);
        d.host.calls.clear(); d.host.calls.reserve(100_000);
        let (a, t) = (N.with(Cell::get), Instant::now());
        let mut fast = 0;
        for i in 0..100 { fast += usize::from(d.tick_motion_and_flush(10. + 9. * i as f64)); }
        println!("FRAME {what}: 100 texts, per frame {:.2} calls, {:.2} allocations (the mock host copies each text), {:.1} us, {fast} of 100 without a commit", d.host.calls.len() as f64 / 100., (N.with(Cell::get) - a) as f64 / 100., t.elapsed().as_secs_f64() * 1e4);
    }
} }
