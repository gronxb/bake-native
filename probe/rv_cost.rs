//! Review probe: rv_cost <mode> <rounds>. Work for texts, counted under callgrind and as allocations.
#![allow(unsafe_op_in_unsafe_fn)]
use bake_core::{doc::Doc, node::Node, tags::Tag};
use bake_host::MockHostConfig;
use std::alloc::{GlobalAlloc, Layout, System};
use std::ptr::null_mut;
use std::sync::atomic::{AtomicU64, Ordering::Relaxed};
static N: AtomicU64 = AtomicU64::new(0);
static B: AtomicU64 = AtomicU64::new(0);
struct Count;
unsafe impl GlobalAlloc for Count {
    unsafe fn alloc(&self, l: Layout) -> *mut u8 { N.fetch_add(1, Relaxed); B.fetch_add(l.size() as u64, Relaxed); System.alloc(l) }
    unsafe fn dealloc(&self, p: *mut u8, l: Layout) { System.dealloc(p, l) }
}
#[global_allocator]
static A: Count = Count;
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let (mode, rounds) = (a[1].as_str(), a[2].parse::<usize>().unwrap());
    unsafe {
        let mut doc = Doc::<MockHostConfig>::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        let signs = mode.ends_with("-signs");
        doc.load_stylesheet(".t{font-size:10px;line-height:20px}.u{color:red}.s::before{content:\"- \"}.s::after{content:\"!\"}");
        let mut all: Vec<*mut Node> = vec![];
        for i in 0..200 {
            let t = doc.create_node(Tag::Text);
            doc.set_class_list(t, if signs { "t s" } else { "t" });
            if i % 2 == 0 { doc.set_attr(t, "role", Some("heading")); }
            if i % 3 == 0 { for w in ["some ", "words"] { let r = doc.create_node(Tag::Text); doc.set_attr(r, "data-bake-text", Some("1")); doc.set_text(r, w); doc.insert_node(t, r, null_mut()); } } else { doc.set_text(t, "some words"); }
            let root = doc.root;
            doc.insert_node(root, t, null_mut());
            all.push(t);
        }
        doc.commit(400., 900.);
        doc.host.calls.clear();
        let (n, b) = (N.load(Relaxed), B.load(Relaxed));
        let mut len = 0;
        for k in 0..rounds {
            match mode.trim_end_matches("-signs") {
                "text" => for (i, &t) in all.iter().enumerate() { if i % 3 != 0 { doc.set_text(t, if k % 2 == 0 { "other word" } else { "some words" }); } },
                "class" => for &t in &all { doc.set_class_list(t, match (k % 2, signs) { (0, false) => "t u", (_, false) => "t", (0, true) => "t s u", _ => "t s" }); },
                "tree" => len += doc.a11y_json().len(),
                _ => {}
            }
            doc.commit(400., 900.);
        }
        println!("COUNT {mode} rounds {rounds}: allocations {} bytes {} host calls {} json {len}", N.load(Relaxed) - n, B.load(Relaxed) - b, doc.host.calls.len());
    }
}
