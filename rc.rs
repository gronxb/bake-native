//! What ratio boxes with limits that hold cost: CASE N PHASE. Callgrind counts only between two `toggle`s.
#![allow(unsafe_op_in_unsafe_fn)]
#[path = "../tests/support/mono.rs"]
mod mono;
use bake_core::{doc::Doc, tags::Tag};
use bake_host::MockHostConfig;
use std::{alloc::{GlobalAlloc, Layout, System}, ptr::null_mut, sync::atomic::{AtomicU64, Ordering::Relaxed}};
struct Count;
static N: AtomicU64 = AtomicU64::new(0);
static B: AtomicU64 = AtomicU64::new(0);
unsafe impl GlobalAlloc for Count {
    unsafe fn alloc(&self, l: Layout) -> *mut u8 { N.fetch_add(1, Relaxed); B.fetch_add(l.size() as u64, Relaxed); System.alloc(l) }
    unsafe fn dealloc(&self, p: *mut u8, l: Layout) { System.dealloc(p, l) }
    unsafe fn realloc(&self, p: *mut u8, l: Layout, n: usize) -> *mut u8 { N.fetch_add(1, Relaxed); B.fetch_add(n as u64, Relaxed); System.realloc(p, l, n) }
}
#[global_allocator]
static A: Count = Count;
#[inline(never)]
fn toggle() { let request: [u64; 6] = [0x4354_0002, 0, 0, 0, 0, 0]; unsafe { std::arch::asm!("rol rdi, 3", "rol rdi, 13", "rol rdi, 61", "rol rdi, 51", "xchg rbx, rbx", inout("rax") request.as_ptr() => _, inout("rdx") 0u64 => _) }; }
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let (case, n, phase) = (a[1].as_str(), a[2].parse::<usize>().unwrap(), a[3].as_str());
    let (shape, depth) = case.split_once('@').map_or((case, 1), |(s, d)| (s, d.parse().unwrap()));
    let (outer, inner) = match shape {
        "plain" => ("", "width: 100%; height: 20px"), "plain-grid" => ("display: grid", "width: 100%; height: 20px"),
        "ratio-only" => ("", "width: 100%; aspect-ratio: 2"),
        "col" => ("", "width: 100%; aspect-ratio: 2; min-height: 200px"), "row" => ("flex-direction: row", "width: 100px; aspect-ratio: 1; max-height: 50px; flex-direction: row"),
        "grid" => ("display: grid", "display: grid; width: 100%; aspect-ratio: 2; min-height: 200px"), "block" => ("display: block", "display: block; width: 100%; aspect-ratio: 2; min-height: 200px"),
        "placed" => ("position: relative; height: 90px", "position: absolute; width: 100%; aspect-ratio: 2; min-height: 200px"), _ => panic!("{case}") };
    unsafe {
        let mut d: Box<Doc<MockHostConfig>> = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
        d.set_environment(false, 1., false, "en"); mono::install(&mut d); d.load_stylesheet("body { margin: 0 }");
        let root = d.root;
        let mut add = |d: &mut Box<Doc<MockHostConfig>>, p, s: &str| { let x = d.create_node(Tag::View); d.set_attr(x, "style", Some(s)); d.insert_node(p, x, null_mut()); x };
        let panel = add(&mut d, root, "flex-shrink: 0");
        for _ in 0..n / 10 / depth { let g = add(&mut d, panel, outer); for _ in 0..10 { let mut at = g; for _ in 0..depth { at = add(&mut d, at, inner); } add(&mut d, at, "width: 9px; height: 9px"); } }
        let look = |d: &Box<Doc<MockHostConfig>>| { let c = &d.layout.tree.counters; [N.load(Relaxed), B.load(Relaxed), (d.host.calls.len() + d.host.page_heights.len()) as u64, c.requests, c.computed] };
        let first = phase == "first";
        let mut from = look(&d);
        if first { toggle(); }
        d.commit(390., 160.);
        if first { toggle(); }
        let mut to = look(&d);
        if !first { from = to; toggle(); for i in 0..20 { d.set_attr(panel, "style", Some(["flex-shrink: 0; width: 300px", "flex-shrink: 0; width: 340px"][i % 2])); d.commit(390., 160.); } toggle(); to = look(&d); }
        let r: Vec<u64> = to.iter().zip(from).map(|(a, b)| a - b).collect();
        println!("RC {case} {n} {phase} allocations {} bytes {} host calls {} layouts asked {} computed {}", r[0], r[1], r[2], r[3], r[4]);
    }
}
