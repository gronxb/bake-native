//! Review probe. One JSON page per stdin line, one JSON answer per stdout line. It judges nothing.
//! {vw, vh, kids: [[parent, style, {text?}]], steps: [[op, ...]]}; parent -1 is the page.
#![allow(unsafe_op_in_unsafe_fn, dangerous_implicit_autorefs)]
#[path = "../tests/support/mono.rs"]
mod mono;
use bake_core::{doc::Doc, events::bounding_client_rect, node::Node, tags::Tag};
use bake_host::MockHostConfig;
use serde_json::{Value, json};
use std::io::{BufRead, Write};
use std::ptr::null_mut;
type D = Box<Doc<MockHostConfig>>;
#[derive(Clone)]
struct Model { style: Vec<String>, text: Vec<Option<String>>, own: Vec<Option<(Tag, Option<(f32, f32)>)>>, sub: Vec<Vec<usize>>, top: Vec<usize>, vw: f32, vh: f32, dpr: f32, css: String }
struct Live { d: D, n: Vec<*mut Node> }
fn r2(v: f32) -> f64 { (f64::from(v) * 1000.).round() / 1000. }
impl Model {
    fn list(&mut self, p: i64) -> &mut Vec<usize> { if p < 0 { &mut self.top } else { &mut self.sub[p as usize] } }
    fn cut(&mut self, i: usize) { self.top.retain(|&x| x != i); for s in &mut self.sub { s.retain(|&x| x != i); } }
    fn alive(&self) -> Vec<bool> { let mut a = vec![false; self.style.len()]; let mut q = self.top.clone(); while let Some(i) = q.pop() { a[i] = true; q.extend(&self.sub[i]); } a }
}
unsafe fn node(d: &mut D, m: &Model, i: usize) -> *mut Node {
    let n = d.create_node(match m.own[i] { Some((tag, _)) => tag, None if m.text[i].is_some() => Tag::Text, None => Tag::View });
    d.set_attr(n, "style", Some(&m.style[i]));
    if let Some(t) = &m.text[i] { d.set_text(n, t); }
    if let Some((_, Some((w, h)))) = m.own[i] { d.set_intrinsic_size(n, w, h); }
    n
}
unsafe fn put(l: &mut Live, m: &Model, p: *mut Node, i: usize) { let n = node(&mut l.d, m, i); l.n[i] = n; l.d.insert_node(p, n, null_mut()); for &c in &m.sub[i] { put(l, m, n, c); } }
unsafe fn fresh(m: &Model) -> Live {
    let mut d: D = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
    d.set_environment(false, m.dpr, false, "en");
    mono::install(&mut d);
    d.load_stylesheet(&m.css);
    let root = d.root;
    let mut l = Live { d, n: vec![null_mut(); m.style.len()] };
    for &i in &m.top { put(&mut l, m, root, i); }
    l
}
unsafe fn rects(l: &Live, a: &[bool]) -> Value { l.n.iter().enumerate().map(|(i, &n)| if n.is_null() || !a[i] { Value::Null } else { let r = bounding_client_rect(n); json!([r2(r.x), r2(r.y), r2(r.w), r2(r.h)]) }).collect() }
unsafe fn read(l: &mut Live, m: &Model) -> Value {
    let a = m.alive();
    let boxes = rects(l, &a);
    let root = l.d.root;
    let mut s: Vec<(i64, *mut Node)> = vec![(-1, root)];
    for i in 0..a.len() { if a[i] && m.style[i].contains("overflow:auto") { s.push((i as i64, l.n[i])); } }
    for &(_, n) in s.iter().rev() { l.d.scroll_to(n, 99999., 99999., false); }
    let end: Vec<(f32, f32)> = s.iter().map(|&(_, n)| l.d.scroll_from_start(n, ((*n).scroll_x, (*n).scroll_y))).collect();
    for &(_, n) in s.iter().rev() { l.d.scroll_to(n, -99999., 0., false); }
    let lim: Value = s.iter().zip(end).map(|(&(i, n), e)| json!([i, r2(e.0), r2(e.1), r2(l.d.scroll_from_start(n, ((*n).scroll_x, (*n).scroll_y)).0)])).collect();
    for &(_, n) in s.iter() { l.d.scroll_to(n, 0., 0., false); }
    json!({"a": boxes, "lim": lim})
}
unsafe fn cost(l: &Live) -> [u64; 4] { let c = &l.d.layout.tree.counters; [(l.d.host.calls.len() + l.d.host.page_heights.len()) as u64, c.requests, c.computed, c.performed] }
fn same(a: &Value, b: &Value) -> bool { match (a, b) {
    (Value::Number(a), Value::Number(b)) => (a.as_f64().unwrap() - b.as_f64().unwrap()).abs() < 0.02,
    (Value::Array(a), Value::Array(b)) => a.len() == b.len() && a.iter().zip(b).all(|(a, b)| same(a, b)),
    (Value::Object(a), Value::Object(b)) => a.iter().all(|(k, v)| same(v, &b[k])), _ => a == b } }
unsafe fn run(c: &Value) -> Value {
    let kids = c["kids"].as_array().unwrap();
    let mut m = Model { style: vec![], text: vec![], own: vec![], sub: vec![vec![]; kids.len()], top: vec![], vw: c["vw"].as_f64().unwrap() as f32, vh: c["vh"].as_f64().unwrap() as f32, dpr: c["dpr"].as_f64().unwrap_or(1.) as f32, css: c["css"].as_str().unwrap_or("body{margin:0}").into() };
    for (i, k) in kids.iter().enumerate() { m.style.push(k[1].as_str().unwrap().into()); m.text.push(k[2]["text"].as_str().map(Into::into)); m.own.push(k[2]["tag"].as_str().map(|t| (Tag::from_name(t).unwrap(), k[2]["size"].as_array().map(|s| (s[0].as_f64().unwrap() as f32, s[1].as_f64().unwrap() as f32))))); m.list(k[0].as_i64().unwrap()).push(i); }
    let mut l = fresh(&m);
    l.d.commit(m.vw, m.vh);
    let first = cost(&l);
    let mut out = read(&mut l, &m);
    out["cost"] = json!(first);
    let (mut bad, mut moved, mut each) = (vec![], 0, [0u64; 4]);
    let mut last = out["a"].clone();
    for (at, s) in c["steps"].as_array().unwrap_or(&vec![]).iter().enumerate() {
        let i = s[1].as_i64().unwrap();
        let old = cost(&l);
        match s[0].as_str().unwrap() {
            "style" => { m.style[i as usize] = s[2].as_str().unwrap().into(); l.d.set_attr(l.n[i as usize], "style", s[2].as_str()); }
            "vw" => m.vw = i as f32,
            "rm" => { let n = l.n[i as usize]; let p = (*n).parent; l.d.remove_node(p, n); m.cut(i as usize); let a = m.alive(); for j in 0..a.len() { if !a[j] { l.n[j] = null_mut(); } } }
            // ins parent style index-in-parent: a new box
            "ins" => { let id = m.style.len(); m.style.push(s[2].as_str().unwrap().into()); m.text.push(None); m.own.push(None); m.sub.push(vec![]);
                let list = m.list(i); let pos = (s[3].as_u64().unwrap() as usize).min(list.len()); let before = list.get(pos).copied(); list.insert(pos, id);
                let n = node(&mut l.d, &m, id); l.n.push(n); let p = if i < 0 { l.d.root } else { l.n[i as usize] }; let b = before.map_or(null_mut(), |b| l.n[b]); l.d.insert_node(p, n, b); }
            // mv box new-parent: to the end of another box
            "mv" => { let to = s[2].as_i64().unwrap(); let n = l.n[i as usize]; let old = (*n).parent; l.d.remove_node(old, n); m.cut(i as usize);
                // a removed box is gone, so it is made again in its new place, as a renderer does
                m.list(to).push(i as usize); let p = if to < 0 { l.d.root } else { l.n[to as usize] }; put(&mut l, &m, p, i as usize); }
            o => panic!("{o}"),
        }
        l.d.commit(m.vw, m.vh);
        for (e, (x, y)) in each.iter_mut().zip(cost(&l).iter().zip(old)) { *e += x - y; }
        let got = read(&mut l, &m);
        let mut f = fresh(&m);
        f.d.commit(m.vw, m.vh);
        let want = read(&mut f, &m);
        if !same(&got["a"], &last) { moved += 1; }
        last = got["a"].clone();
        if !same(&got, &want) { bad.push(json!({"step": at, "got": got, "want": want})); }
    }
    out["steps"] = json!(each); out["moved"] = json!(moved); out["bad"] = json!(bad);
    out
}
fn main() {
    std::panic::set_hook(Box::new(|_| {}));
    std::thread::Builder::new().stack_size(256 << 20).spawn(|| {
        let out = std::io::stdout();
        for line in std::io::stdin().lock().lines() {
            let c: Value = serde_json::from_str(&line.unwrap()).unwrap();
            let r = std::panic::catch_unwind(|| unsafe { run(&c) }).unwrap_or_else(|e| json!({"panic": e.downcast_ref::<String>().cloned().or(e.downcast_ref::<&str>().map(|s| s.to_string())).unwrap_or_default()}));
            let mut o = out.lock(); writeln!(o, "{r}").unwrap(); o.flush().unwrap();
        }
    }).unwrap().join().unwrap();
}
