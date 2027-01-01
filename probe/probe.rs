//! Acceptance probe: pages come in as JSON, numbers go out as TSV. Judged outside.
#![allow(unsafe_op_in_unsafe_fn, dangerous_implicit_autorefs)]
mod support;
use bake_core::node::Node;
use bake_core::style_keys::{StyleKey as K, UNIT_POINT as U};
use bake_core::tags::Tag;
use serde_json::Value;
use std::alloc::{GlobalAlloc, Layout, System};
use std::collections::HashMap;
use std::fmt::Write;
use std::ptr::null_mut;
use std::sync::atomic::{AtomicUsize, Ordering::Relaxed};
use support::{MockDoc, mock_doc};
type D = bake_core::doc::Doc;
struct Count;
static ALLOCS: AtomicUsize = AtomicUsize::new(0);
static BYTES: AtomicUsize = AtomicUsize::new(0);
#[global_allocator]
static A: Count = Count;
unsafe impl GlobalAlloc for Count {
    unsafe fn alloc(&self, l: Layout) -> *mut u8 { ALLOCS.fetch_add(1, Relaxed); BYTES.fetch_add(l.size(), Relaxed); System.alloc(l) }
    unsafe fn dealloc(&self, p: *mut u8, l: Layout) { System.dealloc(p, l) }
}
fn env(n: &str) -> String { std::env::var(n).unwrap_or_default() }
fn st<'a>(v: &'a Value, k: &str) -> &'a str { v[k].as_str().unwrap_or("") }
fn load(f: &str) -> Value { serde_json::from_str(&std::fs::read_to_string(f).unwrap()).unwrap() }
unsafe extern "C" fn letter(_: *mut std::ffi::c_void, size: f32, _: u16, up: *mut f32, down: *mut f32, line: *mut f32) -> u8 { (*up, *down, *line) = (size * 0.8, size * 0.2, size); 1 }
struct Built { doc: Box<MockDoc>, by: HashMap<String, *mut Node>, all: Vec<String> }
unsafe fn add(b: &mut Built, n: &Value) -> bool {
    let tag = st(n, "tag");
    let node = b.doc.create_node(match tag { "view" => Tag::View, "text" | "run" => Tag::Text, "list" => Tag::List, "modal" => Tag::Modal, _ => panic!("{tag}") });
    D::retain_node(node);
    if tag == "run" { b.doc.set_attr(node, "data-bake-text", Some("1")); }
    if tag == "list" { b.doc.set_style(node, K::ListItemCount, n["rows"].as_f64().unwrap(), U); b.doc.set_style(node, K::ListItemHeight, 40., U); }
    if !st(n, "s").is_empty() { b.doc.set_attr(node, "style", Some(st(n, "s"))); }
    if let Some(t) = n["t"].as_str() { b.doc.set_text(node, t); }
    b.doc.insert_node(b.by[st(n, "p")], node, null_mut());
    b.by.insert(st(n, "n").into(), node);
    b.all.push(st(n, "n").into());
    tag == "modal"
}
unsafe fn build(c: &Value, window: bool) -> Built {
    let mut doc = mock_doc();
    doc.hooks_mut().font_metrics = Some(letter);
    if window { doc.set_modal_viewport(320., 480., 0., 0., 0., 0.); }
    doc.set_environment(false, c["dpr"].as_f64().unwrap_or(1.) as f32, false, "en");
    doc.set_stylesheet("page", st(c, "page"));
    let root = doc.root;
    let mut b = Built { doc, by: HashMap::from([("root".into(), root)]), all: vec!["root".into()] };
    let mut modals = vec![];
    for n in c["nodes"].as_array().unwrap() { if add(&mut b, n) { modals.push(b.by[st(n, "n")]); } }
    for m in modals { b.doc.show_modal(m); }
    let w = c["w"].as_f64().unwrap_or(320.) as f32;
    b.doc.commit(w, 480.);
    for s in c["scroll"].as_array().into_iter().flatten() { b.doc.scroll_to(b.by[s[0].as_str().unwrap()], s[1].as_f64().unwrap() as f32, s[2].as_f64().unwrap() as f32, false); }
    b.doc.commit(w, 480.);
    b
}
unsafe fn read(b: &Built, n: &str) -> (String, [f32; 12]) {
    let node = b.by[n];
    let (o, r) = (b.doc.offset_box(node), b.doc.measure_in_window(node, 0., 0.));
    let p = if o.parent.is_null() { "-" } else { b.by.iter().find(|a| *a.1 == o.parent).map_or("?", |a| a.0) };
    (p.to_string(), [r.x, r.y, r.w, r.h, o.offset.x, o.offset.y, o.offset.w, o.offset.h, o.client.x, o.client.y, o.client.w, o.client.h])
}
/// F: files of pages, OUT: where the numbers go.
#[test]
fn dump() {
    for f in env("F").split_whitespace() {
        for win in [false, true] {
            let mut out = String::new();
            for c in load(&format!("{}/{f}.json", env("IN"))).as_array().unwrap() {
                unsafe {
                    let b = build(c, win);
                    for n in &b.all { let (p, v) = read(&b, n); writeln!(out, "{}\t{n}\t{p}\t{}", st(c, "id"), v.map(|v| f64::from(v).to_string()).join("\t")).unwrap(); }
                }
            }
            std::fs::write(format!("{}/{f}{}.tsv", env("OUT"), if win { "-win" } else { "" }), out).unwrap();
        }
    }
}
/// Pages that change. Each step must read as the page that was just made like it.
#[test]
fn steps() {
    if env("S").is_empty() { return; }
    let (mut n, mut moved, mut differ, mut rect, mut shown) = (0, 0, 0, 0, 0);
    for c in load(&env("S")).as_array().unwrap() {
        for win in [false, true] {
            unsafe {
                let mut b = build(&c["first"], win);
                let mut last: HashMap<String, [f32; 12]> = HashMap::new();
                for (i, step) in c["steps"].as_array().unwrap().iter().enumerate() {
                    for op in step["ops"].as_array().unwrap() {
                        let name = st(op, "n");
                        match st(op, "op") {
                            "style" => b.doc.set_attr(b.by[name], "style", Some(st(op, "s"))),
                            "text" => b.doc.set_text(b.by[name], st(op, "t")),
                            "sheet" => b.doc.set_stylesheet("page", st(op, "s")),
                            "remove" => { let (p, x) = (b.by[st(op, "p")], b.by[name]); b.doc.remove_node(p, x); D::release_node_async(x); b.by.remove(name); b.all.retain(|a| a != name); }
                            "add" => { add(&mut b, &op["node"]); }
                            "width" => {}
                            other => panic!("{other}"),
                        };
                        // A read at the wrong time must leave nothing behind.
                        for a in &b.all { std::hint::black_box(b.doc.offset_box(b.by[a])); }
                    }
                    b.doc.commit(step["like"]["w"].as_f64().unwrap_or(320.) as f32, 480.);
                    let new = build(&step["like"], win);
                    for a in &b.all {
                        let (x, y) = (read(&b, a), read(&new, a));
                        n += 12;
                        let near = |r: std::ops::Range<usize>| r.into_iter().all(|k| (x.1[k] - y.1[k]).abs() < 0.02);
                        if last.get(a).is_some_and(|l| l[4..] != x.1[4..]) { moved += 1; }
                        last.insert(a.clone(), x.1);
                        if x.0 != y.0 || !near(4..12) { if near(0..4) { differ += 1 } else { rect += 1 } if shown < 3 { shown += 1; println!("DIFF {} step {i} {a} {x:?} new {y:?}", st(c, "id")); } }
                    }
                }
            }
        }
    }
    println!("STEPS values {n} boxes that moved {moved} old values: offsets alone {differ} with the rectangle {rect}");
}
/// What a screen without a reader takes, and what a read of every span takes.
#[test]
fn cost() {
    if env("COST").is_empty() { return; }
    for paragraphs in [1usize, 50, 200] {
        unsafe {
            let at = || (ALLOCS.load(Relaxed), BYTES.load(Relaxed));
            let less = |a: (usize, usize), b: (usize, usize)| (a.0 - b.0, a.1 - b.1);
            let screen = || { let mut doc = mock_doc(); doc.set_stylesheet("page", "body{margin:8px}"); let root = doc.root; let mut ps = vec![];
                for _ in 0..paragraphs { let p = doc.create_node(Tag::Text); doc.set_attr(p, "style", Some("font-size:10px;width:200px")); doc.insert_node(root, p, null_mut()); for k in 0..5 { let t = doc.create_node(Tag::Text); doc.set_text(t, ["abcd abcd abc ", "ab "][k % 2]); doc.insert_node(p, t, null_mut()); } ps.push(p); } (doc, ps) };
            drop({ let (mut d, _) = screen(); d.commit(320., 480.); d });
            let (mut doc, ps) = screen();
            let a = at(); doc.commit(320., 480.); let mount = less(at(), a);
            for w in [150, 200] { for &p in &ps { doc.set_attr(p, "style", Some(&format!("font-size:10px;width:{w}px"))); } doc.commit(320., 480.); }
            for &p in &ps { doc.set_attr(p, "style", Some("font-size:10px;width:150px")); }
            let a = at(); doc.commit(320., 480.); let layout = less(at(), a);
            for &p in &ps { doc.set_attr(p, "style", Some("font-size:10px;width:150px;opacity:0.5")); }
            let a = at(); doc.commit(320., 480.); let paint = less(at(), a);
            let a = at(); doc.commit(320., 480.); let idle = less(at(), a);
            println!("COST {paragraphs} paragraphs, allocations and bytes: mount {mount:?} layout {layout:?} paint {paint:?} nothing {idle:?}");
        }
    }
}
