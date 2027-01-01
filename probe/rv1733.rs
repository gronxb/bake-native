//! Review probe: prints and writes what the core says. Judged outside.
#![allow(unsafe_op_in_unsafe_fn, dangerous_implicit_autorefs)]
mod support;
use bake_core::node::Node;
use bake_core::style_keys::{StyleKey as K, UNIT_POINT as U};
use bake_core::tags::Tag;
use serde_json::Value;
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::collections::HashMap;
use std::fmt::Write;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};
type D = bake_core::doc::Doc;

/// Gives the address of the last freed node to the next one, and counts.
struct Lifo;
thread_local! {
    static ON: Cell<bool> = const { Cell::new(false) };
    static TOP: Cell<*mut u8> = const { Cell::new(null_mut()) };
    static BACK: Cell<usize> = const { Cell::new(0) };
    static N: Cell<(usize, usize)> = const { Cell::new((0, 0)) };
}
#[global_allocator]
static A: Lifo = Lifo;
const NODE: Layout = Layout::new::<Node>();
unsafe impl GlobalAlloc for Lifo {
    unsafe fn alloc(&self, l: Layout) -> *mut u8 {
        let _ = N.try_with(|n| n.set((n.get().0 + 1, n.get().1 + l.size())));
        if l == NODE && ON.try_with(Cell::get).unwrap_or(false) {
            let top = TOP.get();
            if !top.is_null() { TOP.set(top.cast::<*mut u8>().read()); BACK.set(BACK.get() + 1); return top; }
        }
        System.alloc(l)
    }
    unsafe fn dealloc(&self, p: *mut u8, l: Layout) {
        if l == NODE && ON.try_with(Cell::get).unwrap_or(false) { p.cast::<*mut u8>().write(TOP.get()); TOP.set(p); return; }
        System.dealloc(p, l)
    }
}
fn env(n: &str) -> String { std::env::var(n).unwrap_or_default() }
unsafe extern "C" fn letter(_: *mut std::ffi::c_void, size: f32, _: u16, up: *mut f32, down: *mut f32, line: *mut f32) -> u8 {
    (*up, *down, *line) = ((size * 0.8).round(), (size * 0.2).round(), size);
    1
}
fn tag_of(t: &str) -> Tag { match t { "view" => Tag::View, "modal" => Tag::Modal, "list" => Tag::List, "img" => Tag::Image, "input" => Tag::TextInput, _ => Tag::Text } }
/// Every transform without a move, for a page where a rectangle is the sum of the places.
fn flat(s: &str) -> String {
    if env("FLAT").is_empty() { return s.into(); }
    let mut out = String::new(); let mut rest = s;
    while let Some(i) = rest.find("transform:") {
        let own = i == 0 || !rest[..i].ends_with('-');
        out += &rest[..i]; rest = &rest[i + 10..]; out += "transform:";
        if own { out += "translate(0px)"; rest = &rest[rest.find([';', '}']).unwrap_or(rest.len())..]; }
    }
    out + rest
}
unsafe fn build(c: &Value, window: bool) -> (Box<MockDoc>, Vec<(String, *mut Node)>) {
    let mut doc = mock_doc();
    doc.hooks_mut().font_metrics = Some(letter);
    if window { doc.set_modal_viewport(320., 480., 0., 0., 0., 0.); }
    doc.set_environment(false, c["dpr"].as_f64().unwrap_or(1.) as f32, false, "en");
    doc.set_stylesheet("page", &flat(c["page"].as_str().unwrap()));
    if c["inlineText"].is_number() { doc.load_stylesheet(":where(bake-text) { display: inline }"); }
    let mut by: HashMap<String, *mut Node> = HashMap::from([("root".into(), doc.root)]);
    let (mut all, mut modals) = (vec![("root".to_string(), doc.root)], vec![]);
    for n in c["nodes"].as_array().unwrap() {
        let tag = n["tag"].as_str().unwrap();
        let node = doc.create_node(tag_of(tag));
        if tag == "run" { doc.set_attr(node, "data-bake-text", Some("1")); }
        D::retain_node(node);
        if tag == "list" {
            if n["rows"].is_number() { doc.set_style(node, K::ListItemCount, n["rows"].as_f64().unwrap(), U); }
            doc.set_style(node, K::ListItemHeight, 40., U);
            if n["hor"].is_number() { doc.set_style(node, K::ListHorizontal, 1., U); }
            if let Some(f) = n["flags"].as_f64() { doc.set_style(node, K::ListFlags, f, U); }
        }
        let s = &flat(n["s"].as_str().unwrap())[..];
        if !s.is_empty() { doc.set_attr(node, "style", Some(s)); }
        if let Some(t) = n["t"].as_str() { doc.set_text(node, t); }
        doc.insert_node(by[n["p"].as_str().unwrap()], node, null_mut());
        let name = n["n"].as_str().unwrap().to_string();
        by.insert(name.clone(), node);
        all.push((name, node));
        if tag == "modal" { modals.push(node); }
    }
    for m in modals { doc.show_modal(m); }
    doc.commit(320., 480.);
    for s in c["scroll"].as_array().unwrap().iter().filter(|_| env("FLAT").is_empty()) { doc.scroll_to(by[s[0].as_str().unwrap()], s[1].as_f64().unwrap() as f32, s[2].as_f64().unwrap() as f32, false); }
    doc.commit(320., 480.);
    (doc, all)
}
/// Every number of every element of a file of pages.
#[test]
fn dump() {
    let (f, win, side) = (env("F"), !env("WIN").is_empty(), env("SIDE"));
    if f.is_empty() { return; }
    let dir = env("RV_OUT");
    let cases: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/{f}.json", env("RV_P"))).unwrap()).unwrap();
    let (mut out, mut same) = (String::new(), (0, 0));
    for c in cases.as_array().unwrap() {
        unsafe {
            let (doc, all) = build(c, win);
            writeln!(out, "{}\t$\t-\t{}", c["id"].as_str().unwrap(), doc.rv_page().iter().flatten().map(|v| v.to_string()).collect::<Vec<_>>().join("\t")).unwrap();
            for (n, node) in &all {
                let (b, r) = (doc.offset_box(*node), doc.measure_in_window(*node, 0., 0.));
                let (o, k) = (b.offset, b.client);
                let p = if b.parent.is_null() { "-" } else { all.iter().find(|a| a.1 == b.parent).map_or("?", |a| &a.0) };
                same = doc.rv_same_count();
                writeln!(out, "{}\t{n}\t{p}\t{}", c["id"].as_str().unwrap(), [r.x, r.y, r.w, r.h, o.x, o.y, o.w, o.h, k.x, k.y, k.w, k.h].map(|v| f64::from(v).to_string()).join("\t")).unwrap();
            }
        }
    }
    println!("SAME {f} {win} {side} old and new call equal {} different {}", same.0, same.1);
    std::fs::write(format!("{dir}/core-{f}{}-{side}{}.tsv", if win { "-win" } else { "" }, if env("FLAT").is_empty() { "" } else { "-flat" }), out).unwrap();
}

// ---------------------------------------------------------------- reads after changes
struct Rnd(u32);
impl Rnd {
    fn to(&mut self, n: usize) -> usize { self.0 = self.0.wrapping_mul(1664525).wrapping_add(1013904223); ((self.0 >> 8) as usize) % n }
    fn p(&mut self, of100: usize) -> bool { self.to(100) < of100 }
    fn pick<'a>(&mut self, a: &[&'a str]) -> &'a str { a[self.to(a.len())] }
}
#[derive(Clone)]
struct M { tag: Tag, css: String, text: Option<String>, kids: Vec<usize>, up: usize }
struct Page { m: Vec<Option<M>>, sheet: usize, font: f32, dpr: f32, w: f32, dark: bool }
const SHEETS: [&str; 2] = ["body{margin:0} .x{color:red}", "body{margin:3px 0 0 5px;position:relative} .x{padding-left:7px}"];
/// Whole-page restyles that change a text, its display or its size without a mark on it.
const MORE: [&str; 2] = ["body{margin:0} bake-text bake-text:nth-child(3n){display:none} @media (prefers-color-scheme: dark){bake-text{letter-spacing:1px}}", "body{margin:3px 0 0 5px;position:relative} bake-text bake-text:nth-child(2n){padding-left:7px} @media (prefers-color-scheme: dark){bake-text bake-text:nth-child(4n+1){display:none} bake-text bake-text{font-size:13px}}"];
fn sheet(i: usize) -> &'static str { if env("SQ").is_empty() { SHEETS[i] } else { MORE[i] } }
fn words(r: &mut Rnd) -> String { (0..1 + r.to(4)).map(|_| &"abcdefghij"[..1 + r.to(9)]).collect::<Vec<_>>().join(" ") }
fn span_css(r: &mut Rnd) -> String {
    let mut s = match r.to(12) { 0 => "display:inline-block;", 1 => "display:inline-block;width:50px;", 2 => "display:inline-flex;", 3 => "display:none;", 4 => "display:contents;", 5 => "display:block;", 6 => "display:inline;", _ => "" }.to_string();
    s += r.pick(&["", "", "", "padding:0 9px;", "margin-left:14px;", "border:2px solid red;", "font-size:20px;", "font-size:1.5rem;", "color:blue;", "opacity:0.5;"]);
    s += r.pick(&["", "", "", "", "position:relative;left:3px;", "position:relative;", "position:absolute;left:4px;top:2px;", "letter-spacing:2px;", "white-space:nowrap;"]);
    s
}
fn para_css(r: &mut Rnd) -> String {
    format!("font-size:10px;line-height:{}px;{}{}", [12, 20][r.to(2)], r.pick(&["", "width:120px;", "width:90px;", "width:250px;", "width:60%;"]),
        r.pick(&["", "", "position:relative;", "position:relative;padding:5px;border:2px solid red;", "direction:rtl;", "text-align:right;", "white-space:pre-wrap;", "-webkit-line-clamp:2;overflow:hidden;", "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"]))
}
impl Page {
    fn live(&self, want: impl Fn(&M) -> bool) -> Vec<usize> { self.m.iter().enumerate().filter(|(_, m)| m.as_ref().is_some_and(&want)).map(|(i, _)| i).collect() }
    fn order(&self, i: usize, out: &mut Vec<usize>) { out.push(i); for &k in &self.m[i].as_ref().unwrap().kids { self.order(k, out); } }
    fn inside(&self, mut i: usize, of: usize) -> bool { loop { if i == of { return true; } if i == 0 { return false; } i = self.m[i].as_ref().unwrap().up; } }
}
unsafe fn make(doc: &mut MockDoc, m: &M) -> *mut Node {
    let n = doc.create_baked_node(m.tag);
    if !m.css.is_empty() { doc.set_attr(n, "style", Some(&m.css)); }
    if let Some(t) = &m.text { doc.set_text(n, t); }
    n
}
unsafe fn grow(doc: &mut MockDoc, p: &Page, i: usize, at: &mut HashMap<usize, *mut Node>) {
    for &k in &p.m[i].as_ref().unwrap().kids { let n = make(doc, p.m[k].as_ref().unwrap()); doc.insert_node(at[&i], n, null_mut()); at.insert(k, n); grow(doc, p, k, at); }
}
unsafe fn setup(p: &Page) -> Box<MockDoc> {
    let mut d = mock_doc();
    d.hooks_mut().font_metrics = Some(letter);
    d.set_environment(p.dark, p.dpr, false, "en");
    d.set_font_scale(p.font);
    d.set_stylesheet("page", sheet(p.sheet));
    d
}
unsafe fn numbers(d: &MockDoc, at: &HashMap<usize, *mut Node>, i: usize) -> ([f32; 8], [f32; 4], i64) {
    let (b, r) = (d.offset_box(at[&i]), d.measure_in_window(at[&i], 0., 0.));
    let par = if b.parent.is_null() { -1 } else { at.iter().find(|a| *a.1 == b.parent).map_or(-2, |a| *a.0 as i64) };
    ([b.offset.x, b.offset.y, b.offset.w, b.offset.h, b.client.x, b.client.y, b.client.w, b.client.h], [r.x, r.y, r.w, r.h], par)
}
/// Each page lives through many changes. After each commit it must read as one that was just made.
#[test]
fn sequences() {
    let n: u32 = env("SEQ").parse().unwrap_or(0);
    let hands: Vec<_> = (0..4).map(|t| std::thread::Builder::new().stack_size(1 << 28).spawn(move || unsafe { one_thread(t, n / 4) }).unwrap()).collect();
    let mut sum = [0usize; 7];
    for h in hands { for (a, b) in sum.iter_mut().zip(h.join().unwrap()) { *a += b; } }
    println!("SEQ pages {n} commits {} reads {} moved {} differ: offsets only {} with the rectangle {} addresses used again {} reads before a commit {}", sum[0], sum[1], sum[2], sum[3], sum[4], sum[5], sum[6]);
}
unsafe fn one_thread(t: u32, n: u32) -> [usize; 7] {
    ON.set(true);
    let mut sum = [0usize; 7];
    for seed in 0..n {
        let mut r = Rnd(env("SQ").parse().unwrap_or(17330900) + (seed * 4 + t) * 7919);
        let v = |css: &str, up| Some(M { tag: Tag::View, css: css.into(), text: None, kids: vec![], up });
        let mut p = Page { m: vec![v("", 0), v("width:300px", 0), v("width:160px;position:relative;margin:4px", 0)], sheet: 0, font: 1., dpr: 1., w: 320., dark: false };
        p.m[0].as_mut().unwrap().kids = vec![1, 2];
        for up in [1, 2, 2] {
            let i = p.m.len();
            p.m.push(Some(M { tag: Tag::Text, css: para_css(&mut r), text: None, kids: vec![], up })); p.m[up].as_mut().unwrap().kids.push(i);
            for _ in 0..2 + r.to(6) { add_span(&mut p, &mut r, i); }
        }
        let mut doc = setup(&p);
        let mut at = HashMap::from([(0, doc.root)]);
        grow(&mut doc, &p, 0, &mut at);
        doc.commit(p.w, 480.);
        let mut log: Vec<String> = vec![];
        for step in 0..14 {
            if step > 0 {
                log.clear();
                for _ in 0..1 + r.to(3) {
                    let spans = p.live(|m| m.tag == Tag::Text && m.css.find("line-height").is_none());
                    let paras = p.live(|m| m.css.contains("line-height"));
                    let op = r.to(14);
                    log.push(format!("{op}"));
                    match op {
                        0 | 1 => if let Some(&i) = spans.get(r.to(spans.len().max(1))).filter(|&&i| p.m[i].as_ref().unwrap().text.is_some()) { let t = words(&mut r); doc.set_text(at[&i], &t); p.m[i].as_mut().unwrap().text = Some(t); },
                        2 | 3 => if !spans.is_empty() { let i = spans[r.to(spans.len())]; let s = span_css(&mut r); doc.set_attr(at[&i], "style", Some(&s)); p.m[i].as_mut().unwrap().css = s; },
                        4 => { let i = paras[r.to(paras.len())]; let s = para_css(&mut r); doc.set_attr(at[&i], "style", Some(&s)); p.m[i].as_mut().unwrap().css = s; }
                        5 => { let i = 1 + r.to(2); let s = format!("width:{}px;{}", 60 + r.to(240), if i == 2 { "position:relative;margin:4px" } else { "" }); doc.set_attr(at[&i], "style", Some(&s)); p.m[i].as_mut().unwrap().css = s; }
                        6 | 7 => { let hold: Vec<_> = p.live(|m| m.tag == Tag::Text && m.text.is_none()); let up = hold[r.to(hold.len())]; let i = p.m.len(); add_span(&mut p, &mut r, up);
                            let pos = p.m[up].as_ref().unwrap().kids.iter().position(|&k| k == i).unwrap(); let next = p.m[up].as_ref().unwrap().kids.get(pos + 1).map_or(null_mut(), |k| at[k]);
                            let n = make(&mut doc, p.m[i].as_ref().unwrap()); doc.insert_node(at[&up], n, next); at.insert(i, n); grow(&mut doc, &p, i, &mut at); }
                        8 | 9 => if spans.len() > 2 { let i = spans[r.to(spans.len())]; let up = p.m[i].as_ref().unwrap().up; doc.remove_node(at[&up], at[&i]); p.m[up].as_mut().unwrap().kids.retain(|&k| k != i); let mut o = vec![]; p.order(i, &mut o); for k in o { p.m[k] = None; at.remove(&k); } }
                        10 => if !spans.is_empty() { let i = spans[r.to(spans.len())]; let hold: Vec<_> = p.live(|m| m.tag == Tag::Text && m.text.is_none()).into_iter().filter(|&h| !p.inside(h, i)).collect(); let up = hold[r.to(hold.len())]; let old = p.m[i].as_ref().unwrap().up;
                            p.m[old].as_mut().unwrap().kids.retain(|&k| k != i); let kids = &mut p.m[up].as_mut().unwrap().kids; let pos = r.to(kids.len() + 1); let next = kids.get(pos).map_or(null_mut(), |k| at[k]); kids.insert(pos, i); p.m[i].as_mut().unwrap().up = up; doc.insert_node(at[&up], at[&i], next); },
                        11 => { p.font = [1., 1.5, 2.][r.to(3)]; doc.set_font_scale(p.font); }
                        12 => if r.p(50) { p.dpr = [1., 2., 3.][r.to(3)]; doc.set_environment(p.dark, p.dpr, false, "en"); } else { p.w = [320., 200., 400.][r.to(3)]; },
                        _ if !env("SQ").is_empty() && r.p(50) => { p.dark = !p.dark; doc.set_environment(p.dark, p.dpr, false, "en"); }
                        _ => { p.sheet = r.to(2); doc.set_stylesheet("page", sheet(p.sheet)); }
                    }
                    // A read at the wrong time: nobody trusts it, but it must leave nothing behind.
                    if r.p(30) { for (_, &n) in &at { std::hint::black_box(doc.offset_box(n)); sum[6] += 1; } }
                }
                doc.commit(p.w, 480.);
                if r.p(15) { doc.commit(p.w, 480.); }
            }
            sum[0] += 1;
            if step < 13 && r.p(12) { continue; }
            let mut new = setup(&p);
            let mut to = HashMap::from([(0, new.root)]);
            grow(&mut new, &p, 0, &mut to);
            new.commit(p.w, 480.);
            let mut o = vec![]; p.order(0, &mut o);
            for i in o {
                let (a, b) = (numbers(&doc, &at, i), numbers(&new, &to, i));
                sum[1] += 1;
                if (*at[&i]).applied.frame.is_some_and(|f| (f.x - a.0[0]).abs() > 0.5) { sum[2] += 1; }
                let near = |a: &[f32], b: &[f32]| a.iter().zip(b).all(|(a, b)| (a - b).abs() < 0.02);
                if !near(&a.0, &b.0) || a.2 != b.2 {
                    let rect = !near(&a.1, &b.1);
                    sum[if rect { 4 } else { 3 }] += 1;
                    if sum[3] + sum[4] < 4 { println!("SEQDIFF {} seed {seed} thread {t} step {step} ops {} node {i} is {a:?} new {b:?} css {:?}", env("SIDE"), log.join(","), p.m[i].as_ref().unwrap().css); }
                }
            }
            drop(new);
        }
    }
    sum[5] = BACK.get();
    ON.set(false);
    sum
}
fn add_span(p: &mut Page, r: &mut Rnd, up: usize) {
    let i = p.m.len();
    let holds = r.p(25);
    p.m.push(Some(M { tag: Tag::Text, css: span_css(r), text: (!holds).then(|| words(r)), kids: vec![], up }));
    let kids = &mut p.m[up].as_mut().unwrap().kids;
    let pos = r.to(kids.len() + 1); kids.insert(pos, i);
    if holds { for _ in 0..1 + r.to(3) { add_leaf(p, r, i); } }
}
fn add_leaf(p: &mut Page, r: &mut Rnd, up: usize) { let i = p.m.len(); let (css, t) = (span_css(r), words(r)); p.m.push(Some(M { tag: Tag::Text, css, text: Some(t), kids: vec![], up })); p.m[up].as_mut().unwrap().kids.push(i); }

// ---------------------------------------------------------------- work, memory, calls to the host
#[test]
fn work() {
    std::thread::Builder::new().stack_size(1 << 30).spawn(|| unsafe {
        for shape in ["plain", "wraps", "inline-block", "nested in one chip", "nested deep by 4", "read backwards", "siblings"] {
            for n in [500usize, 1000, 2000] {
                let mut doc = mock_doc();
                let text = shape != "siblings";
                let start = N.get();
                let top = doc.create_node(if text { Tag::Text } else { Tag::View });
                doc.set_attr(top, "style", Some("position:relative;width:300px;font-size:10px"));
                let root = doc.root;
                doc.insert_node(root, top, null_mut());
                let mut hold = top;
                if shape == "nested in one chip" { hold = doc.create_node(Tag::Text); doc.set_attr(hold, "style", Some("display:inline-block;width:200px")); doc.insert_node(top, hold, null_mut()); }
                let mut nodes = vec![];
                for i in 0..n {
                    let x = doc.create_node(if text { Tag::Text } else { Tag::View });
                    if shape == "inline-block" { doc.set_attr(x, "style", Some("display:inline-block;width:40px")); }
                    let leaf = shape != "nested deep by 4" || i % 4 == 3;
                    if text && leaf { doc.set_text(x, if shape == "wraps" { "abcd abcd abc " } else { "ab " }); }
                    doc.insert_node(if shape == "nested deep by 4" && i % 4 != 0 { nodes[i - 1] } else { hold }, x, null_mut());
                    nodes.push(x);
                }
                doc.commit(320., 480.);
                for k in 0..5 { doc.set_attr(top, "style", Some(&format!("position:relative;width:{}px;font-size:10px", 299 - k))); doc.commit(320., 480.); }
                let (mount, work0, calls) = (N.get(), doc.rv_work(), doc.host.calls.len());
                if shape == "read backwards" { nodes.reverse(); }
                let mut time = [0.; 2]; let mut work = [0; 2]; let mut alloc = [(0, 0); 2];
                for k in 0..2 { let (w, a, s) = (doc.rv_work(), N.get(), std::time::Instant::now()); for &x in &nodes { std::hint::black_box(doc.offset_box(x)); } time[k] = s.elapsed().as_secs_f64() * 1e3; work[k] = doc.rv_work() - w; alloc[k] = (N.get().0 - a.0, N.get().1 - a.1); }
                println!("WORK {} {shape} n {n} | work in mount and 5 frames {work0} allocations {} bytes {} | read all: work {} then {} ms {:.2} then {:.2} allocations {:?} then {:?} host calls {}", env("SIDE"), mount.0 - start.0, mount.1 - start.1, work[0], work[1], time[0], time[1], alloc[0], alloc[1], doc.host.calls.len() - calls);
            }
        }
    }).unwrap().join().unwrap();
}
