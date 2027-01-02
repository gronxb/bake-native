//! Review probe. Reads RV_IN (pages.json of gen.mjs), writes RV_OUT: one JSON line per page with every state.
#![allow(unsafe_op_in_unsafe_fn, dangerous_implicit_autorefs)]
mod support;
use bake_core::a11y::{AxNodeSnapshot, compute_applied_a11y, inline_accessibility};
use bake_core::baked::{encode_baked_from_doc, load_baked};
use bake_core::node::{GeneratedKind, Node};
use bake_core::tags::{DISPLAY_NONE, Tag};
use bake_host::{HostCall, MockViewId};
use serde_json::{Value, json};
use std::{io::Write, ptr::null_mut};
use support::{MockDoc, mock_doc};

#[derive(Clone)]
struct El { p: i64, t: char, c: String, x: Option<String>, a: Vec<(String, String)>, gone: bool, new: bool, seq: usize }
struct Page { doc: Box<MockDoc>, nodes: Vec<*mut Node>, runs: Vec<*mut Node> }

unsafe fn has_run(e: &El, child: bool) -> bool { child && e.x.as_deref().is_some_and(|x| !x.is_empty()) && e.t != 'i' }
unsafe fn run_of(doc: &mut MockDoc, n: *mut Node, text: &str) -> *mut Node {
    let r = doc.create_node(Tag::Text);
    doc.set_attr(r, "data-bake-text", Some("1"));
    doc.set_text(r, text);
    let before = (&(*n).children).iter().copied().find(|&c| (*c).generated.is_none()).unwrap_or(null_mut());
    doc.insert_node(n, r, before);
    r
}
/// Whether the text of `els[i]` is in a child: `child`, or the element has other children, as the renderers do it.
fn in_child(els: &[El], i: usize, child: bool) -> bool { child || els.iter().any(|e| e.p == i as i64) }
unsafe fn make(doc: &mut MockDoc, els: &[El], i: usize, child: bool) -> (*mut Node, *mut Node) {
    let e = &els[i];
    let n = doc.create_node(match e.t { 't' | 'l' => Tag::Text, 'i' => Tag::TextInput, _ => Tag::View });
    let mut run = null_mut();
    doc.set_class_list(n, &format!("{}{}", match e.t { 't' | 'l' => "T ", 'i' => "", _ => "V " }, e.c));
    for (k, v) in &e.a { doc.set_attr(n, k, Some(v)); }
    if has_run(e, in_child(els, i, child)) { run = run_of(doc, n, e.x.as_deref().unwrap()); }
    else if let Some(x) = &e.x { doc.set_text(n, x); }
    if e.t == 'l' && !e.a.iter().any(|a| a.0 == "for") { doc.set_handlers(n, bake_core::style_keys::HANDLER_PRESS); }
    (n, run)
}
/// `i` and all in it.
fn under(els: &[El], i: usize) -> Vec<usize> { (0..els.len()).filter(|&j| { let mut q = j as i64; while q >= 0 && q != i as i64 { q = els[q as usize].p; } q >= 0 }).collect() }
unsafe fn fill(doc: &mut MockDoc, els: &[El], child: bool) -> (Vec<*mut Node>, Vec<*mut Node>) {
    let (mut nodes, mut runs): (Vec<*mut Node>, Vec<*mut Node>) = (vec![], vec![]);
    for i in 0..els.len() { let (n, run) = if els[i].new { (null_mut(), null_mut()) } else { make(doc, els, i, child) }; nodes.push(n); runs.push(run); }
    let mut order: Vec<usize> = (0..els.len()).filter(|&i| !els[i].gone).collect();
    order.sort_by_key(|&i| els[i].seq);
    for i in order { let parent = if els[i].p < 0 { doc.root } else { nodes[els[i].p as usize] }; doc.insert_node(parent, nodes[i], null_mut()); }
    (nodes, runs)
}
unsafe fn fresh(els: &[El], child: bool, sheet: &str, hover: i64, active: i64, focus: i64) -> Page {
    let mut doc = mock_doc();
    doc.load_stylesheet(sheet);
    let (nodes, runs) = fill(&mut doc, els, child);
    if hover >= 0 { doc.input.set_hover(nodes[hover as usize]); }
    if active >= 0 { doc.input.set_active(nodes[active as usize]); }
    if focus >= 0 { doc.focus_node(nodes[focus as usize], false); }
    doc.commit(400., 900.);
    Page { doc, nodes, runs }
}
/// A document from the bytes of another. `els` tells where each element is.
unsafe fn restored(bytes: &[u8], els: &[El]) -> Option<Page> {
    if els.iter().any(|e| e.gone) { return None; }
    let mut doc = mock_doc();
    load_baked(&mut doc, bytes, None).ok()?;
    let (mut nodes, mut runs): (Vec<*mut Node>, Vec<*mut Node>) = (vec![], vec![]);
    let mut seen = vec![0usize; els.len() + 1];
    for e in els {
        let parent = if e.p < 0 { doc.root } else { nodes[e.p as usize] };
        let list: Vec<*mut Node> = (&(*parent).children).iter().copied().filter(|&c| (*c).generated.is_none() && (*c).get_attr("data-bake-text").is_none()).collect();
        let at = &mut seen[(e.p + 1) as usize];
        let n = *list.get(*at)?;
        *at += 1;
        nodes.push(n);
        runs.push((&(*n).children).iter().copied().find(|&c| (*c).get_attr("data-bake-text").is_some()).unwrap_or(null_mut()));
    }
    doc.commit(400., 900.);
    Some(Page { doc, nodes, runs })
}
/// Every text the host has of `n` and of what is in it, in order.
unsafe fn shown(doc: &MockDoc, n: *mut Node, out: &mut Vec<String>) {
    if (*n).computed.display == DISPLAY_NONE || (*n).removed { return; }
    if let Some(v) = doc.host.views.get(&MockViewId((*n).view as usize)).filter(|v| !v.released) && let Some(r) = &v.text_runs {
        out.extend(r.runs.iter().map(|r| r.text.clone()).filter(|t| !t.is_empty()));
    }
    if !(*n).text_fragments().is_empty() { return; }
    for i in 0..(&(*n).children).len() { shown(doc, (&(*n).children)[i], out); }
}
fn find(tree: &AxNodeSnapshot, key: u64) -> Option<&AxNodeSnapshot> { if tree.node_key == key { return Some(tree); } tree.children.iter().find_map(|c| find(c, key)) }
fn strip(v: &mut Value) { match v { Value::Object(m) => { m.retain(|k, _| !k.to_lowercase().contains("key")); m.values_mut().for_each(strip) } Value::Array(a) => a.iter_mut().for_each(strip), _ => {} } }
unsafe fn read(p: &Page, els: &[El]) -> Value {
    let tree = p.doc.a11y_snapshot();
    let all: Value = serde_json::from_str(&p.doc.a11y_json()).unwrap();
    let dump = p.doc.layout_dump_json();
    let texts: Vec<Value> = serde_json::from_str::<Value>(&dump).ok().and_then(|d| d.as_array().cloned().or_else(|| d.get("nodes").and_then(|n| n.as_array().cloned()))).unwrap_or_default().iter().map(|n| json!([n["path"], n["text"], n["lineCount"], n["lines"], n["role"]])).collect();
    let mut a11y = all;
    strip(&mut a11y);
    let rows: Vec<Value> = els.iter().enumerate().map(|(i, e)| {
        if e.gone { return Value::Null; }
        let n = p.nodes[i];
        let mut runs = vec![];
        shown(&p.doc, n, &mut runs);
        let r = p.doc.node_rect(n);
        let view = p.doc.host.views.get(&MockViewId((*n).view as usize));
        let host = view.and_then(|v| v.a11y.as_ref()).map(|a| json!([a.role, a.flags, a.heading_level, a.label, a.value]));
        let now = compute_applied_a11y(n);
        let snap = tree.as_ref().and_then(|t| find(t, n as u64)).map(|s| json!([s.role.aria_name(), s.label, s.value, s.text, s.hint]));
        let fr: Vec<Value> = (*n).text_fragments().iter().filter(|f| !f.text.is_empty()).map(|f| json!([f.text, f.frame.x, f.frame.y, f.frame.w, f.frame.h, f.baseline, f.line, f.is_ellipsis])).collect();
        let styles = view.and_then(|v| v.text_runs.as_ref()).map(|r| json!([r.runs.iter().filter(|r| !r.text.is_empty()).map(|r| format!("{r:?}")).collect::<Vec<_>>(), r.max_lines, r.text_align, r.text_overflow, r.text_transform, r.insets, r.unbroken]));
        let kids: Vec<Value> = (&(*n).children).iter().map(|&c| { let q = p.doc.node_rect(c); json!([format!("{:?}", if (*c).generated.is_none() && (*c).get_attr("data-bake-text").is_some() { Some(GeneratedKind::AnonymousText) } else { (*c).generated }), (*c).text.as_deref(), q.x, q.y, q.w, q.h]) }).collect();
        json!({"s": runs, "r": [r.x, r.y, r.w, r.h], "h": host, "l": now.label, "a": snap, "f": fr, "st": styles, "k": kids, "in": inline_accessibility(n, std::ptr::null()).len(), "er": (*n).applied.a11y.as_ref().map(|a| a.error.as_str()), "en": now.error})
    }).collect();
    json!({"e": rows, "ax": a11y, "d": texts})
}
/// The elements that got accessibility data, and how often one got the data that it had (a new error alone counts as new).
thread_local! { static ERRORS: std::cell::RefCell<Vec<String>> = const { std::cell::RefCell::new(vec![]) }; }
/// The error of the element at each `SetA11y`: the call does not say it. Call it after each change, so that a later one cannot replace it. An element that is gone is freed: it is never read.
unsafe fn errors(p: &Page, els: &[El]) { ERRORS.with_borrow_mut(|e| for c in p.doc.host.calls.iter().filter(|c| matches!(c, HostCall::SetA11y { .. })).skip(e.len()).collect::<Vec<_>>() {
    let HostCall::SetA11y { view, .. } = c else { unreachable!() };
    e.push(p.nodes.iter().zip(els).find(|&(&n, el)| !el.gone && !n.is_null() && !(*n).view.is_null() && MockViewId((*n).view as usize) == *view).map_or(String::new(), |(&n, _)| format!("{:?}", (*n).applied.a11y.as_ref().map(|a| &a.error))));
}); }
unsafe fn told(p: &Page, els: &[El], had: &mut std::collections::HashMap<usize, String>) -> Value {
    let (mut who, mut again) = (vec![], 0); errors(p, els); let errors = ERRORS.take();
    for (c, error) in p.doc.host.calls.iter().filter(|c| matches!(c, HostCall::SetA11y { .. })).zip(&errors) { if let HostCall::SetA11y { view, a11y } = c && let Some(i) = p.nodes.iter().zip(els).position(|(&n, el)| !el.gone && !n.is_null() && !(*n).view.is_null() && MockViewId((*n).view as usize) == *view) {
        let now = format!("{view:?} {a11y:?} {error}");
        if had.get(&i) == Some(&now) { again += 1; }
        had.insert(i, now);
        who.push(i);
    } }
    json!([who, again])
}
fn calls(doc: &mut MockDoc) -> Value {
    let mut kinds = std::collections::BTreeMap::new();
    let mut all = String::new();
    for c in std::mem::take(&mut doc.host.calls) {
        let name = format!("{c:?}");
        *kinds.entry(name.split([' ', '(', '{']).next().unwrap().to_owned()).or_insert(0) += 1;
        if !matches!(c, HostCall::SetHandlers { .. }) { all.push_str(&name); all.push('\n'); }
    }
    let h = all.bytes().fold(0xcbf2_9ce4_8422_2325u64, |h, b| (h ^ u64::from(b)).wrapping_mul(0x100_0000_01b3));
    json!([kinds, format!("{h:x}")])
}
unsafe fn step(p: &mut Page, els: &mut [El], ops: &[Value], child: bool, hover: &mut i64, active: &mut i64) {
    for o in ops {
        let (k, at) = (o[0].as_str().unwrap(), o[1].as_i64().unwrap());
        let i = at.max(0) as usize;
        match k {
            "text" => {
                let x = o[2].as_str().unwrap();
                els[i].x = Some(x.into());
                if !in_child(els, i, child) { p.doc.set_text(p.nodes[i], x); }
                else if p.runs[i].is_null() { if !x.is_empty() { p.runs[i] = run_of(&mut p.doc, p.nodes[i], x); } }
                else if x.is_empty() { p.doc.remove_node(p.nodes[i], p.runs[i]); p.runs[i] = null_mut(); }
                else { p.doc.set_text(p.runs[i], x); }
            }
            "class" => { els[i].c = o[2].as_str().unwrap().into(); p.doc.set_class_list(p.nodes[i], &format!("{}{}", if matches!(els[i].t, 't' | 'l') { "T " } else { "V " }, els[i].c)); }
            "attr" => { let (a, v) = (o[2].as_str().unwrap(), o[3].as_str()); els[i].a.retain(|q| q.0 != a); if let Some(v) = v { els[i].a.push((a.into(), v.into())); } p.doc.set_attr(p.nodes[i], a, v); }
            "move" | "insert" => { if k == "move" { els[i].p = o[2].as_i64().unwrap(); } els[i].gone = false; els[i].seq = els.iter().map(|e| e.seq).max().unwrap() + 1; let to = if els[i].p < 0 { p.doc.root } else { p.nodes[els[i].p as usize] }; p.doc.insert_node(to, p.nodes[i], null_mut()); }
            "focus" => { p.doc.focus_node(if at < 0 { null_mut() } else { p.nodes[i] }, false); }
            "hover" => { *hover = at; p.doc.input.set_hover(if at < 0 { null_mut() } else { p.nodes[i] }); }
            "active" => { *active = at; p.doc.input.set_active(if at < 0 { null_mut() } else { p.nodes[i] }); }
            "insertnew" => {
                // As a renderer: each element gets what is in it, then the box goes into the page.
                let all = under(els, i);
                let seq = els.iter().map(|e| e.seq).max().unwrap() + 1;
                for (at, &j) in all.iter().enumerate() { els[j].new = false; els[j].gone = false; els[j].seq = seq + at; }
                for &j in &all { let (n, run) = make(&mut p.doc, els, j, child); p.nodes[j] = n; p.runs[j] = run; }
                for &j in all.iter().rev() { let to = if els[j].p < 0 { p.doc.root } else { p.nodes[els[j].p as usize] }; let before = (&(*to).children).iter().copied().filter(|c| all.iter().any(|&q| p.nodes[q] == *c)).next().unwrap_or(null_mut()); p.doc.insert_node(to, p.nodes[j], if j == i { null_mut() } else { before }); }
            }
            "remove" => { errors(p, els); for j in under(els, i) { els[j].gone = true; } let parent = (*p.nodes[i]).parent; p.doc.remove_node(parent, p.nodes[i]); }
            _ => panic!("{k}"),
        }
        errors(p, els);
    }
    p.doc.commit(400., 900.);
}
fn els_of(page: &Value) -> Vec<El> {
    let mut els: Vec<El> = page["nodes"].as_array().unwrap().iter().enumerate().map(|(seq, n)| El { seq, p: n["p"].as_i64().unwrap(), t: n["t"].as_str().unwrap().chars().next().unwrap(), c: n["c"].as_str().unwrap().into(), x: n.get("x").and_then(|x| x.as_str()).map(Into::into), a: n["a"].as_object().unwrap().iter().map(|(k, v)| (k.clone(), v.as_str().unwrap().into())).collect(), gone: n.get("late").is_some(), new: n.get("late").is_some_and(|l| l == "new") }).collect();
    for i in 0..els.len() { if els[i].new { for j in under(&els, i) { els[j].new = true; els[j].gone = true; } } }
    els
}
#[test]
fn rv_pages() {
    let src: Value = serde_json::from_slice(&std::fs::read(std::env::var("RV_IN").unwrap()).unwrap()).unwrap();
    let sheet = src["sheet"].as_str().unwrap();
    let dir = std::env::var("RV_BAKED").ok();
    let other = std::env::var("RV_OTHER").ok();
    let mut out = std::io::BufWriter::new(std::fs::File::create(std::env::var("RV_OUT").unwrap()).unwrap());
    let mut states = 0;
    for page in src["pages"].as_array().unwrap() { unsafe {
        let id = page["id"].as_i64().unwrap();
        let first = els_of(page);
        let mut line = json!({"id": id});
        for (name, child) in [("own", false), ("child", true)] {
            let bytes = { let mut d = mock_doc(); d.load_stylesheet(sheet); fill(&mut d, &first, child); encode_baked_from_doc(&d, sheet, 0, 0, 400., 900.) };
            if let Some(dir) = &dir { std::fs::write(format!("{dir}/{id}-{name}.baked"), &bytes).unwrap(); }
            if let Some(other) = &other {
                // A file that the other core wrote.
                let theirs = std::fs::read(format!("{other}/{id}-{name}.baked")).unwrap();
                line[format!("{name}-theirs")] = json!([theirs == bytes, restored(&theirs, &first).map(|p| read(&p, &first))]);
                continue;
            }
            for (kind, baked) in [(name.to_owned(), false), (format!("{name}-baked"), true)] {
                let mut els = first.clone();
                let (mut hover, mut active) = (-1, -1);
                let mut p = if baked { match restored(&bytes, &els) { Some(p) => p, None => { line[kind] = json!("no restore"); continue; } } } else { fresh(&els, child, sheet, -1, -1, -1) };
                let mut had = Default::default();
                told(&p, &els, &mut had);
                let mut rows = vec![json!({"v": read(&p, &els), "c": calls(&mut p.doc)})];
                for ops in page["steps"].as_array().unwrap() {
                    step(&mut p, &mut els, ops.as_array().unwrap(), child, &mut hover, &mut active);
                    let who = told(&p, &els, &mut had);
                    let c = calls(&mut p.doc);
                    let focus = p.nodes.iter().zip(&els).position(|(&n, el)| !el.gone && !n.is_null() && n == p.doc.input.focused).map_or(-1, |i| i as i64);
                    let v = read(&p, &els);
                    let seen = p.doc.commit(400., 900.).nodes_visited;
                    let left = (*p.doc.root).dirty;
                    let idle = calls(&mut p.doc);
                    let f = fresh(&els, child, sheet, hover, active, focus);
                    let w = read(&f, &els);
                    rows.push(json!({"c": c, "i": idle[0], "t": who, "z": [seen, left], "same": v == w, "w": if v == w { Value::Null } else { w }, "v": v}));
                    states += 1;
                }
                line[kind] = json!(rows);
            }
        }
        writeln!(out, "{line}").unwrap();
    } }
    println!("states after a change: {states}");
}
