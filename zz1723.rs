//! Reviewer's probe: dumps what the core says for each page. It asserts nothing about the values.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::node::Node;
use bake_core::tags::Tag;
use serde_json::Value;
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::fmt::Write;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};
//SHIM
struct Count;
thread_local! { static N: Cell<u64> = const { Cell::new(0) }; }
unsafe impl GlobalAlloc for Count {
    unsafe fn alloc(&self, l: Layout) -> *mut u8 { let _ = N.try_with(|n| n.set(n.get() + 1)); System.alloc(l) }
    unsafe fn dealloc(&self, p: *mut u8, l: Layout) { System.dealloc(p, l) }
}
#[global_allocator]
static A: Count = Count;
fn dir() -> String { std::env::var("R1723").unwrap() }
fn read(f: &str) -> Vec<Value> { serde_json::from_str(&std::fs::read_to_string(format!("{}/{f}.json", dir())).unwrap()).unwrap() }
fn save(f: &str, s: &str) { std::fs::write(format!("{}/core-{f}-{}.tsv", dir(), std::env::var("SIDE").unwrap()), s).unwrap(); }
unsafe fn build(c: &Value, css: &str) -> (Box<MockDoc>, Vec<*mut Node>) {
    let mut doc = mock_doc();
    doc.set_environment(false, c["dpr"].as_f64().unwrap() as f32, false, "en");
    doc.load_stylesheet(css);
    let root = doc.root;
    let mut nodes: Vec<*mut Node> = vec![];
    for kid in c["kids"].as_array().unwrap() {
        let node = doc.create_node(Tag::View);
        doc.set_attr(node, "style", kid[1].as_str());
        let p = kid[0].as_i64().unwrap();
        doc.insert_node(if p < 0 { root } else { nodes[p as usize] }, node, null_mut());
        nodes.push(node);
    }
    (doc, nodes)
}
unsafe fn rects(d: &MockDoc, nodes: &[*mut Node]) -> String {
    nodes.iter().map(|&n| { let r = d.node_rect(n); format!("{:.2},{:.2},{:.2},{:.2}", r.x, r.y, r.w, r.h) }).collect::<Vec<_>>().join(" ")
}
/// The left end of the leftmost view under the page.
unsafe fn leftmost(d: &MockDoc) -> f32 {
    (*d.root).children.iter().filter(|&&n| !(*n).computed.is_hidden()).filter_map(|&n| (*n).applied.frame).map(|f| f.x).fold(0., f32::min)
}
/// The right end of the widest view under the page, as the iOS host looks for it.
unsafe fn widest(d: &MockDoc) -> f32 {
    (*d.root).children.iter().filter(|&&n| !(*n).computed.is_hidden()).filter_map(|&n| (*n).applied.frame).map(|f| f.x + f.w).fold(0., f32::max)
}
unsafe fn state(d: &MockDoc, nodes: &[*mut Node]) -> String {
    format!("{}\t{}\t{}\t{}\t{}", d.root_scroll_locked(), d.content_height(), d.page_ends_sideways(), widest(d), rects(d, nodes))
}
#[test]
fn dump_cases() {
    let all = read("cases");
    let parts: Vec<String> = std::thread::scope(|s| {
        let hs: Vec<_> = all.chunks(all.len().div_ceil(4)).map(|part| s.spawn(move || unsafe {
            let mut out = String::new();
            for c in part {
                let css = c["css"].as_str().unwrap();
                let (mut d, nodes) = build(c, css);
                d.commit(280., 160.);
                let first = (d.host.calls.len(), d.host.page_heights.len(), d.host.frame_requests);
                let now = state(&d, &nodes);
                d.commit(280., 160.);
                let again = (d.host.calls.len() - first.0, d.host.page_heights.len() - first.1);
                let (mut e, _) = build(c, css);
                e.set_wraps_content(true);
                let wraps = [1., 160., 844.].map(|h| { e.commit(280., h); e.content_height() });
                writeln!(out, "{}\t{now}\t{first:?}\t{again:?}\t{wraps:?}\t{}", c["id"].as_str().unwrap(), leftmost(&d)).unwrap();
            }
            out
        })).collect();
        hs.into_iter().map(|h| h.join().unwrap()).collect()
    });
    save("cases", &parts.concat());
}
#[test]
fn dump_seq() {
    unsafe {
        let mut out = String::new();
        for c in read("seq") {
            let mut css = c["css"].as_str().unwrap();
            let (mut d, nodes) = build(&c, css);
            d.commit(280., 160.);
            let root = d.root;
            write!(out, "{}", c["id"].as_str().unwrap()).unwrap();
            for step in c["steps"].as_array().unwrap() {
                let was = (d.host.calls.len(), d.host.page_heights.len(), d.host.scroll_events.len());
                if step[0] == "to" { d.scroll_to(root, 0., step[1].as_f64().unwrap() as f32, false); }
                else { css = step[1].as_str().unwrap(); d.replace_stylesheet(css); }
                d.commit(280., 160.);
                let host = (d.host.calls.len() - was.0, d.host.page_heights.len() - was.1, d.host.scroll_events.len() - was.2);
                let y = (*root).scroll_y;
                let (mut f, fresh) = build(&c, css);
                f.commit(280., 160.);
                d.set_scroll_offset(root, 0., 0.);
                let same = state(&d, &nodes) == state(&f, &fresh);
                d.set_scroll_offset(root, 0., y);
                write!(out, "\t{y} {} {} {same} {host:?}", d.content_height(), d.root_scroll_locked()).unwrap();
            }
            out.push('\n');
        }
        save("seq", &out);
    }
}
#[test]
fn cost() {
    unsafe {
        let mut out = String::new();
        for css in ["body { margin: 0 }", "html, body, #root { height: 100% } html { overflow: auto } body { overflow: hidden }", "body { overflow: hidden }", "body { position: fixed; width: 100% }"] {
            for n in [10usize, 5000] {
                let kids: Vec<Value> = (0..n).map(|_| serde_json::json!([-1, "height: 20px; flex-shrink: 0"])).collect();
                let (mut d, _) = build(&serde_json::json!({"dpr": 1, "kids": kids}), css);
                let a = N.get(); d.commit(280., 160.); let mount = N.get() - a;
                let calls = (d.host.calls.len(), d.host.page_heights.len());
                let a = N.get(); let h = d.content_height(); let query = N.get() - a;
                let a = N.get(); std::hint::black_box((d.root_scroll_locked(), d.page_ends_sideways())); let bits = N.get() - a;
                let (a, c) = (N.get(), d.host.calls.len()); d.commit(280., 160.); let idle = (N.get() - a, d.host.calls.len() - c);
                let root = d.root;
                let (a, c) = (N.get(), d.host.calls.len()); d.set_scroll_offset(root, 0., 50.); d.commit(280., 160.); let scroll = (N.get() - a, d.host.calls.len() - c);
                let (c, p) = (d.host.calls.len(), d.host.page_heights.len());
                d.replace_stylesheet("body { margin: 0 } html { overflow: hidden }"); d.commit(280., 160.);
                let lock = (d.host.calls.len() - c, d.host.page_heights.len() - p);
                writeln!(out, "{css} | {n} children: height {h}; allocations: mount {mount}, height query {query}, bits query {bits}; (allocations, host calls): idle {idle:?}, scroll {scroll:?}; (host calls, page heights): mount {calls:?}, lock {lock:?}").unwrap();
            }
        }
        save("cost", &out); println!("{out}");
    }
}
/// Small and first: the sideways bit for a 600px wide box, in the flow, absolute and fixed.
#[test]
fn point5() {
    unsafe {
        let mut out = String::new();
        for (name, css) in [
            ("body static", "html { overflow-y: auto } body { overflow-x: hidden }"),
            ("body static, clip", "html { overflow-y: auto } body { overflow-x: clip }"),
            ("html auto, body hidden", "html { overflow: auto } body { overflow: hidden }"),
            ("body relative", "html { overflow-y: auto } body { overflow-x: hidden; position: relative }"),
            ("body transform", "html { overflow-y: auto } body { overflow-x: hidden; transform: translateX(0) }"),
            ("#root relative", "html { overflow-y: auto } body { overflow-x: hidden } #root { position: relative }"),
            ("html fixed", "html { overflow-y: auto; position: fixed; width: 100% } body { overflow-x: hidden }"),
            ("body alone", "body { overflow-x: hidden }"),
        ] {
            for (kind, wide) in [("flow", "width: 600px; height: 30px"), ("absolute", "position: absolute; top: 0; left: 0; width: 600px; height: 30px"), ("fixed", "position: fixed; top: 0; left: 0; width: 600px; height: 30px")] {
                let (mut d, _) = build(&serde_json::json!({"dpr": 1, "kids": [[-1, "height: 400px; flex-shrink: 0"], [-1, wide]]}), &format!("body {{ margin: 0 }} {css}"));
                d.commit(280., 160.);
                writeln!(out, "P5 {name} | {kind}: ends sideways {}, locked {}, height {}, widest view {}", d.page_ends_sideways(), d.root_scroll_locked(), d.content_height(), widest(&d)).unwrap();
            }
        }
        for (name, css) in [("no cut", "html { overflow-y: auto }"), ("body cuts", "html { overflow-y: auto } body { overflow-x: hidden }"), ("window cuts", "body { overflow-x: hidden }"), ("auto, body hidden", "html { overflow: auto } body { overflow: hidden }"), ("body cuts, relative", "html { overflow-y: auto } body { overflow-x: hidden; position: relative }")] {
            for (kind, wide) in [("flow 600", "width: 600px; height: 30px; flex-shrink: 0"), ("absolute left -50", "position: absolute; top: 0; left: -50px; width: 200px; height: 30px"), ("absolute right 0, 600", "position: absolute; top: 0; right: 0; width: 600px; height: 30px"), ("drawer", "position: absolute; top: 0; left: -240px; width: 240px; height: 30px")] {
                let (mut d, n) = build(&serde_json::json!({"dpr": 1, "kids": [[-1, "height: 400px; flex-shrink: 0"], [-1, wide]]}), &format!("html {{ direction: rtl }} body {{ margin: 0 }} {css}"));
                d.commit(280., 160.);
                let f = |n: *mut Node| (*n).applied.frame.map(|f| (f.x, f.w));
                writeln!(out, "P5 rtl {name} | {kind}: ends sideways {}, locked {}, scroll_x {}, view x and w: normal child {:?}, wide child {:?}; rects {}", d.page_ends_sideways(), d.root_scroll_locked(), (*d.root).scroll_x, f(n[0]), f(n[1]), rects(&d, &n)).unwrap();
            }
        }
        save("p5", &out); println!("{out}");
    }
}
