//! Review probe: one kind of work, N times, for an instruction counter around the process. Judged outside.
#![allow(unsafe_op_in_unsafe_fn, dangerous_implicit_autorefs)]
mod support;
use bake_core::tags::Tag;
use std::alloc::{GlobalAlloc, Layout, System};
use std::ptr::null_mut;
use std::sync::atomic::{AtomicUsize, Ordering::Relaxed};
use support::mock_doc;
struct Count;
static CALLS: AtomicUsize = AtomicUsize::new(0);
static BYTES: AtomicUsize = AtomicUsize::new(0);
#[global_allocator]
static A: Count = Count;
unsafe impl GlobalAlloc for Count {
    unsafe fn alloc(&self, l: Layout) -> *mut u8 { CALLS.fetch_add(1, Relaxed); BYTES.fetch_add(l.size(), Relaxed); System.alloc(l) }
    unsafe fn dealloc(&self, p: *mut u8, l: Layout) { System.dealloc(p, l) }
}
#[test]
fn cost() {
    let Ok(what) = std::env::var("COST") else { return };
    let n: usize = std::env::var("N").unwrap().parse().unwrap();
    let (kind, depth) = what.split_once(':').unwrap();
    let depth: usize = depth.parse().unwrap();
    // kind@page: which styles the page has, and whether a View holds the chain
    let (kind, page) = kind.split_once('@').unwrap_or((kind, "margin"));
    let start = (CALLS.load(Relaxed), BYTES.load(Relaxed));
    unsafe {
        if kind == "mount" || kind == "layout" || kind == "paint" {
            // depth: paragraphs of six texts each. Nobody reads an offset.
            let screen = || {
                let mut doc = mock_doc();
                doc.set_stylesheet("page", "body{margin:8px;position:relative}");
                let (root, mut tops) = (doc.root, vec![]);
                for i in 0..depth {
                    let row = doc.create_node(Tag::View); doc.set_attr(row, "style", Some("position:relative;padding:2px")); doc.insert_node(root, row, null_mut());
                    let p = doc.create_node(Tag::Text); doc.set_attr(p, "style", Some("font-size:10px;width:200px")); doc.insert_node(row, p, null_mut());
                    for k in 0..6 { let t = doc.create_node(Tag::Text); doc.set_text(t, ["abcd abcd ", "ab ", "abcdef gh "][(i + k) % 3]); doc.insert_node(p, t, null_mut()); }
                    tops.push(p);
                }
                doc.commit(320., 480.);
                (doc, tops)
            };
            if kind == "mount" { for _ in 0..n { std::hint::black_box(screen()); } }
            else {
                let (mut doc, tops) = screen();
                for k in 0..n { let s = if kind == "layout" { format!("font-size:10px;width:{}px", 150 + k % 2 * 30) } else { format!("font-size:10px;width:200px;opacity:0.{}", 5 + k % 2) };
                    for &p in &tops { doc.set_attr(p, "style", Some(&s)); } doc.commit(320., 480.); }
            }
        } else {
            let mut doc = mock_doc();
            match page {
                "none" => {}
                "full" => doc.set_stylesheet("page", "html,body,#root{height:100%} body{margin:0} #root{display:flex;flex-direction:column}"),
                "rel" => doc.set_stylesheet("page", "body{margin:8px;position:relative}"),
                _ => doc.set_stylesheet("page", "body{margin:8px}"),
            }
            let mut at = doc.root;
            if page == "held" { let v = doc.create_node(Tag::View); doc.set_attr(v, "style", Some("position:relative;width:200px;height:200px;flex-shrink:0")); doc.insert_node(at, v, null_mut()); at = v; }
            for _ in 0..depth { let v = doc.create_node(Tag::View); doc.set_attr(v, "style", Some("margin:1px;width:100px;height:50px;flex-shrink:0")); doc.insert_node(at, v, null_mut()); at = v; }
            if kind == "fixedText" { let p = doc.create_node(Tag::Text); doc.insert_node(at, p, null_mut()); at = p; }
            let leaf = doc.create_node(if kind == "fixedText" { Tag::Text } else { Tag::View });
            if kind == "fixedText" { doc.set_text(leaf, "ab"); }
            doc.set_attr(leaf, "style", Some(match kind { "static" => "width:10px;height:10px;flex-shrink:0", "absolute" => "position:absolute;left:5px;top:6px;width:10px;height:10px", "fixed" => "position:fixed;left:5px;top:6px;width:10px;height:10px", _ => "position:fixed" }));
            doc.insert_node(at, leaf, null_mut());
            doc.commit(320., 480.);
            for _ in 0..n { std::hint::black_box(doc.offset_box(std::hint::black_box(leaf))); }
            let b = doc.offset_box(leaf);
            println!("VALUE {what} {} {}", b.offset.x, b.offset.y);
        }
    }
    println!("ALLOC {what} {n} {} {}", CALLS.load(Relaxed) - start.0, BYTES.load(Relaxed) - start.1);
}
