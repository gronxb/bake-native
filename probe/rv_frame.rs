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
        let (calls, a) = (d.host.calls.len(), N.with(Cell::get));
        for _ in 0..100 { d.tick_motion_and_flush(901.); }
        let first = (d.host.calls.len() - calls, N.with(Cell::get) - a); let a = (d.host.calls.len(), N.with(Cell::get));
        for _ in 0..100 { d.tick_motion_and_flush(901.); }
        println!("SAME FRAME {what}: 100 frames after one change {} calls {} allocations, 100 frames without a change {} calls {} allocations", first.0, first.1, d.host.calls.len() - a.0, N.with(Cell::get) - a.1);
    }
} }
/// A commit that changes one text of 1,000. One size of text, so its box stays.
#[test]
fn rv_one() { unsafe {
    for (what, style) in [("plain", ""), ("uppercase", "text-transform: uppercase;"), ("plain in a fixed box", "width: 200px; height: 20px;"), ("uppercase in a fixed box", "width: 200px; height: 20px; text-transform: uppercase;")] {
        let mut d = mock_doc();
        d.set_stylesheet("a", &format!(".p {{ color: black; {style} }}"));
        let root = d.root;
        let nodes: Vec<*mut Node> = (0..1000).map(|i| { let n = d.create_node(Tag::Text); d.set_class_list(n, "p"); d.set_text(n, &format!("text number {i:04}")); d.insert_node(root, n, null_mut()); n }).collect();
        d.commit(320., 480.);
        d.host.calls.clear(); d.host.calls.reserve(100_000);
        let (mut times, mut allocations) = (Vec::new(), Vec::new());
        for i in 0..2000 {
            let text = format!("text number {:04}", 2000 + i);
            let (a, t) = (N.with(Cell::get), Instant::now());
            d.set_text(nodes[i * 7 % 1000], &text);
            d.commit(320., 480.);
            times.push(t.elapsed().as_secs_f64() * 1e6);
            allocations.push(N.with(Cell::get) - a);
        }
        times.sort_by(f64::total_cmp); allocations.sort();
        println!("TIME one text of 1000, {what} | median {:.2} us, p10 {:.2}, p90 {:.2} | allocations median {} max {} | host calls {:.2} a commit", times[1000], times[200], times[1800], allocations[1000], allocations[1999], d.host.calls.len() as f64 / 2000.);
    }
} }
