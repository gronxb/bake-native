//! What a host was last told of each text after a sequence of changes, against a page built new in the same final state.
//! The same seed gives the same sequence in every checkout. Modes, by RV_MODE: `file` (one line for each seed), `serve` (cases
//! with parts left out, from stdin), `list` (a case in words), `web` (the final states as HTML for a browser).
#![allow(unsafe_op_in_unsafe_fn, dead_code)]
mod support;
use bake_core::{baked::{encode_baked_from_doc, load_baked}, node::Node, tags::Tag};
use bake_core::doc::HostFontMetrics;
use bake_host::{HostCall, MockViewId};
use std::{cell::Cell, collections::{BTreeMap, HashSet}, hash::{Hash, Hasher}, io::BufRead, panic::{AssertUnwindSafe, catch_unwind}, ptr::null_mut};
use support::{MockDoc, mock_doc};

thread_local! { static LATE: Cell<bool> = const { Cell::new(false) }; static WEB: Cell<bool> = const { Cell::new(false) }; }

#[derive(Clone, Copy, PartialEq, Debug)]
enum Kind { Boxy, Plain, Run, Field, List }
/// `leaf`: an element with a text of its own. `born`: on the page from the start.
#[derive(Clone, Debug)]
struct Item { kind: Kind, leaf: bool, parent: usize, classes: String, style: Option<String>, text: String, born: bool }
#[derive(Clone, Debug)]
enum Op {
    Height(f32), Width(f32), Same(&'static str), Sheet(&'static str, Vec<usize>), Gone(&'static str), Replace(Vec<usize>), Insets(f32),
    Dark(bool), Rtl(bool), Dpr(f32), Locale(&'static str), Scale(f32), Late(bool),
    Class(usize, String), Style(usize, Option<String>), Text(usize, String), Hover(Option<usize>), Active(Option<usize>), Focus(Option<usize>),
    Move(usize, usize, usize), Remove(usize), Insert(usize, usize, usize), Row(usize, u32), Partial,
}
#[derive(Clone, Debug, Default)]
struct Case { rules: Vec<String>, items: Vec<Item>, first: Vec<usize>, bare: bool, baked: bool, steps: Vec<Vec<Op>> }
#[derive(Clone)]
struct State {
    items: Vec<Item>, live: Vec<bool>, kids: Vec<Vec<usize>>, sheets: Vec<(Option<&'static str>, String)>, size: (f32, f32), dark: bool, rtl: bool,
    dpr: f32, locale: &'static str, scale: f32, insets: f32, hover: Option<usize>, active: Option<usize>, focus: Option<usize>, rows: BTreeMap<usize, u32>,
}
impl State {
    fn top(&self) -> usize { self.items.len() }
    fn on_page(&self, mut i: usize) -> bool { while i != self.top() { if !self.live[i] { return false; } i = self.items[i].parent; } true }
    fn inside(&self, mut i: usize, outer: usize) -> bool { loop { if i == outer { return true; } if i == self.top() { return false; } i = self.items[i].parent; } }
    fn holds(&self, parent: usize, child: usize) -> bool {
        let c = self.items[child].kind;
        if parent == self.top() { return c != Kind::Run; }
        let p = &self.items[parent];
        match p.kind { Kind::Boxy => true, Kind::List => c == Kind::Boxy, Kind::Plain => !p.leaf && matches!(c, Kind::Plain | Kind::Run), _ => false }
    }
}
struct Live { doc: Box<MockDoc>, nodes: Vec<*mut Node> }

fn new_doc() -> Box<MockDoc> {
    let mut doc = mock_doc();
    // Without the metrics the core counts a text with a `line-height` as one line. Every real host gives them.
    doc.styled_font_metrics = Some(|_, _, size, _, _| {
        let line = size * if WEB.get() { 1.2 } else { 1.25 };
        Some(HostFontMetrics { ascent: line * 0.75, descent: line * 0.25, normal_line_height: line, ..Default::default() })
    });
    doc.styled_measure = Some(|_, families, text, size, weight, italic, _, width, _, _| {
        if WEB.get() {
            // Liberation Mono, lines between words, 1.2 times the size each.
            let letter = f64::from(size) * 1229. / 2048.;
            let (mut lines, mut widest) = (0, 0f64);
            for hard in text.split('\n') {
                let (mut at, mut count) = (0f64, 1);
                for word in hard.split_inclusive(' ') {
                    let ink = word.trim_end_matches(' ').chars().count() as f64 * letter;
                    if at > 0. && at + ink > f64::from(width) + 0.02 { count += 1; at = 0.; }
                    widest = widest.max(at + ink);
                    at += word.chars().count() as f64 * letter;
                }
                lines += count;
            }
            return Some((widest.min(f64::from(width)) as f32, lines as f32 * size * 1.2));
        }
        let f = match families.first().map(String::as_str) { Some("Mono") => 0.75, Some("Own") => if LATE.get() { 1.0 } else { 0.55 }, Some("Thin") => 0.35, _ => 0.5 };
        let letter = size * f * if weight >= 600 { 1.1 } else { 1. } * if italic { 0.95 } else { 1. };
        let all = text.chars().count() as f32 * letter;
        Some((all.min(width), (all / width.max(letter)).ceil().max(1.) * size * 1.25))
    });
    doc
}
unsafe fn make(doc: &mut MockDoc, item: &Item) -> *mut Node {
    let node = doc.create_node(match item.kind { Kind::Boxy => Tag::View, Kind::Field => Tag::TextInput, Kind::List => Tag::List, _ => Tag::Text });
    doc.set_class_list(node, &item.classes);
    if item.kind == Kind::Run { doc.set_attr(node, "data-bake-text", Some("")); }
    if item.kind == Kind::Field { doc.set_attr(node, "placeholder", Some(&item.text)); } else if !item.text.is_empty() { doc.set_text(node, &item.text); }
    if item.style.is_some() { doc.set_attr(node, "style", item.style.as_deref()); }
    node
}
unsafe fn fill(doc: &mut MockDoc, s: &State) -> Vec<*mut Node> {
    let mut nodes = vec![null_mut(); s.items.len()];
    unsafe fn walk(doc: &mut MockDoc, s: &State, at: usize, parent: *mut Node, nodes: &mut Vec<*mut Node>) {
        for &k in &s.kids[at] {
            let n = make(doc, &s.items[k]);
            nodes[k] = n;
            doc.insert_node(parent, n, null_mut());
            if let Some(row) = s.rows.get(&k) { doc.set_list_slot_row(n, Some(*row)); }
            walk(doc, s, k, n, nodes);
        }
    }
    let root = doc.root;
    walk(doc, s, s.top(), root, &mut nodes);
    nodes
}
unsafe fn build(s: &State, baked: bool) -> Live {
    let mut doc = new_doc();
    doc.set_environment(s.dark, s.dpr, s.rtl, s.locale);
    doc.set_font_scale(s.scale);
    doc.set_root_insets(s.insets, 0., s.insets, 0.);
    let nodes = if baked {
        let mut source = new_doc();
        fill(&mut source, s);
        let css = s.sheets.iter().map(|x| x.1.as_str()).collect::<Vec<_>>().join("\n");
        load_baked(&mut doc, &encode_baked_from_doc(&source, &css, 0, 0, s.size.0, s.size.1), None).unwrap();
        let mut nodes = vec![null_mut(); s.items.len()];
        unsafe fn pair(s: &State, at: usize, node: *mut Node, nodes: &mut Vec<*mut Node>) {
            let own: Vec<*mut Node> = (&(*node).children).iter().copied().filter(|&c| (*c).generated.is_none()).collect();
            assert_eq!(own.len(), s.kids[at].len(), "SETUP: the restored page has the same nodes");
            for (&k, &n) in s.kids[at].iter().zip(&own) { nodes[k] = n; pair(s, k, n, nodes); }
        }
        pair(s, s.top(), doc.root, &mut nodes);
        nodes
    } else {
        for (key, css) in &s.sheets { match key { Some(k) => doc.set_stylesheet(k, css), None => doc.load_stylesheet(css) } }
        fill(&mut doc, s)
    };
    let mut live = Live { doc, nodes };
    states(&mut live, s);
    live.doc.commit(s.size.0, s.size.1);
    live
}
unsafe fn states(live: &mut Live, s: &State) {
    let at = |o: Option<usize>| o.map_or(null_mut(), |i| live.nodes[i]);
    let (h, a, f) = (at(s.hover), at(s.active), at(s.focus));
    live.doc.input.set_hover(h); live.doc.input.set_active(a); live.doc.focus_node(f, false);
}
/// A page built new, after its animations.
unsafe fn fresh(s: &State) -> Live { let mut l = build(s, false); for t in [0., 50., 100000.] { l.doc.tick_motion_and_flush(t); } l }

fn joined(rules: &[String], pick: &[usize], dropped: &HashSet<String>) -> String {
    pick.iter().filter(|i| !dropped.contains(&format!("r{i}"))).map(|&i| rules[i].as_str()).collect::<Vec<_>>().join(" ")
}
unsafe fn act(c: &Case, out: &HashSet<String>, live: &mut Live, s: &mut State, op: &Op) -> bool {
    let (root, top) = (live.doc.root, s.top());
    let lost = |s: &State, i: usize| [s.hover, s.active, s.focus].into_iter().flatten().any(|x| s.inside(x, i));
    unsafe fn let_go(live: &mut Live, s: &mut State) { (s.hover, s.active, s.focus) = (None, None, None); states(live, s); }
    match op {
        Op::Height(h) => s.size.1 = *h, Op::Width(w) => s.size.0 = *w, Op::Partial => {}
        Op::Same(k) => {
            let all = s.sheets.iter().map(|x| x.1.as_str()).collect::<Vec<_>>().join("\n");
            if all.is_empty() || s.sheets.iter().any(|x| x.0 == Some(*k)) { return false; }
            live.doc.set_stylesheet(k, &all); s.sheets.push((Some(*k), all));
        }
        Op::Sheet(k, pick) => {
            let css = joined(&c.rules, pick, out);
            let at = s.sheets.iter().position(|x| x.0 == Some(*k));
            match at { Some(a) if css.is_empty() => { s.sheets.remove(a); } Some(a) => s.sheets[a].1 = css.clone(), None if css.is_empty() => return false, None => s.sheets.push((Some(*k), css.clone())) }
            live.doc.set_stylesheet(k, &css);
        }
        Op::Gone(k) => { let Some(a) = s.sheets.iter().position(|x| x.0 == Some(*k)) else { return false }; s.sheets.remove(a); live.doc.set_stylesheet(k, ""); }
        Op::Replace(pick) => { let css = joined(&c.rules, pick, out); s.sheets.clear(); if !css.is_empty() { s.sheets.push((None, css.clone())); } live.doc.replace_stylesheet(&css); }
        Op::Insets(v) => { s.insets = *v; live.doc.set_root_insets(*v, 0., *v, 0.); }
        Op::Dark(v) => { s.dark = *v; live.doc.set_environment(s.dark, s.dpr, s.rtl, s.locale); }
        Op::Rtl(v) => { s.rtl = *v; live.doc.set_environment(s.dark, s.dpr, s.rtl, s.locale); }
        Op::Dpr(v) => { s.dpr = *v; live.doc.set_environment(s.dark, s.dpr, s.rtl, s.locale); }
        Op::Locale(v) => { s.locale = *v; live.doc.set_environment(s.dark, s.dpr, s.rtl, s.locale); }
        Op::Scale(v) => { s.scale = *v; live.doc.set_font_scale(*v); }
        Op::Late(v) => { LATE.set(*v); live.doc.invalidate_font_metrics(); }
        Op::Class(i, v) => { if !s.on_page(*i) || s.items[*i].kind == Kind::Run { return false; } s.items[*i].classes = v.clone(); live.doc.set_class_list(live.nodes[*i], v); }
        Op::Style(i, v) => { if !s.on_page(*i) || s.items[*i].kind == Kind::Run { return false; } s.items[*i].style = v.clone(); live.doc.set_attr(live.nodes[*i], "style", v.as_deref()); }
        Op::Text(i, v) => { if !s.on_page(*i) || !s.items[*i].leaf { return false; } s.items[*i].text = v.clone(); live.doc.set_text(live.nodes[*i], v); }
        Op::Hover(i) => { if i.is_some_and(|i| !s.on_page(i)) { return false; } s.hover = *i; live.doc.input.set_hover(i.map_or(null_mut(), |i| live.nodes[i])); }
        Op::Active(i) => { if i.is_some_and(|i| !s.on_page(i)) { return false; } s.active = *i; live.doc.input.set_active(i.map_or(null_mut(), |i| live.nodes[i])); }
        Op::Focus(i) => { if i.is_some_and(|i| !s.on_page(i)) { return false; } s.focus = *i; live.doc.focus_node(i.map_or(null_mut(), |i| live.nodes[i]), false); }
        Op::Row(i, r) => { if !s.on_page(*i) || s.items[*i].parent == top || s.items[s.items[*i].parent].kind != Kind::List { return false; } s.rows.insert(*i, *r); live.doc.set_list_slot_row(live.nodes[*i], Some(*r)); }
        Op::Move(i, p, at) => {
            if !s.on_page(*i) || (*p != top && !s.on_page(*p)) || s.inside(*p, *i) || !s.holds(*p, *i) { return false; }
            if lost(s, *i) { let_go(live, s); }
            let old = s.items[*i].parent;
            s.kids[old].retain(|x| x != i);
            let at = (*at).min(s.kids[*p].len());
            let before = s.kids[*p].get(at).map_or(null_mut(), |&x| live.nodes[x]);
            s.kids[*p].insert(at, *i);
            s.items[*i].parent = *p;
            s.rows.remove(i);
            live.doc.insert_node(if *p == top { root } else { live.nodes[*p] }, live.nodes[*i], before);
        }
        Op::Remove(i) => {
            if !s.on_page(*i) { return false; }
            if lost(s, *i) { let_go(live, s); }
            let p = s.items[*i].parent;
            live.doc.remove_node(if p == top { root } else { live.nodes[p] }, live.nodes[*i]);
            s.kids[p].retain(|x| x != i); s.live[*i] = false; s.rows.remove(i);
        }
        Op::Insert(i, p, at) => {
            if out.contains(&format!("i{i}")) || s.live[*i] || !live.nodes[*i].is_null() || (*p != top && !s.on_page(*p)) || !s.holds(*p, *i) { return false; }
            let n = make(&mut live.doc, &s.items[*i]);
            live.nodes[*i] = n; s.live[*i] = true; s.items[*i].parent = *p;
            let at = (*at).min(s.kids[*p].len());
            let before = s.kids[*p].get(at).map_or(null_mut(), |&x| live.nodes[x]);
            s.kids[*p].insert(at, *i);
            live.doc.insert_node(if *p == top { root } else { live.nodes[*p] }, n, before);
        }
    }
    true
}

const PARTS: [&str; 5] = ["text", "pieces", "accessibility", "frame", "visual"];
type Shown = BTreeMap<String, [String; 5]>;
/// What was sent last for each text that is on the screen. `loose`: a restored line has empty runs for its elements, which draw nothing.
unsafe fn shown(doc: &MockDoc, loose: bool) -> Shown {
    unsafe fn walk(doc: &MockDoc, n: *mut Node, path: String, loose: bool, out: &mut Shown) {
        let node = &*n;
        if !node.is_root && (!node.view_attached || node.view.is_null()) { return; }
        if !node.is_root && matches!(node.kind, Tag::Text | Tag::TextInput) {
            let id = MockViewId(node.view as usize);
            if let Some(v) = doc.host.views.get(&id) && let Some(runs) = &v.text_runs && (node.kind == Tag::TextInput || node.effective_view_kind() == 1) {
                let mut runs = runs.clone();
                // The pieces name a run by its number: without the empty ones the others get new numbers.
                let mut number: Vec<u32> = (0..runs.runs.len() as u32).collect();
                if loose && runs.runs.iter().all(|r| r.text.is_empty()) { runs.runs.truncate(1); runs.runs[0].font_family.clear(); }
                if loose && runs.runs.iter().any(|r| !r.text.is_empty()) {
                    let mut n = 0;
                    for (k, r) in runs.runs.iter().enumerate() { number[k] = n; n += u32::from(!r.text.is_empty()); }
                    runs.runs.retain(|r| !r.text.is_empty());
                }
                let mut w = if node.text_fragments().is_empty() { vec![] } else { doc.host.paint.get(&id).cloned().unwrap_or_default() };
                for item in w.chunks_mut(16) { if item.len() == 16 { (item[2], item[3]) = (0, 0); if item[0] == 12 { let k = item[1] & 0xffff; item[1] = item[1] & !0xffff | number.get(k as usize).copied().unwrap_or(k); } } }
                out.insert(path.clone(), [format!("{runs:?}"), format!("{w:?}"), format!("{:?}", v.a11y), format!("{:.2?}", v.frame), format!("{:?}", v.visual)]);
            }
        }
        for (i, &c) in node.children.iter().enumerate() { walk(doc, c, format!("{path}/{i}"), loose, out); }
    }
    let mut out = Shown::new();
    walk(doc, doc.root, String::new(), loose, &mut out);
    out
}
fn hash(x: &impl Hash) -> u32 { let mut h = std::collections::hash_map::DefaultHasher::new(); x.hash(&mut h); h.finish() as u32 }
fn wrong(now: &Shown, new: &Shown) -> Vec<(String, u8)> {
    let mut out = vec![];
    for path in now.keys().chain(new.keys().filter(|k| !now.contains_key(*k))) {
        let bits = match (now.get(path), new.get(path)) { (Some(a), Some(b)) => (0..5usize).fold(0u8, |m, k| m | (u8::from(a[k] != b[k]) << k)), _ => 32 };
        if bits != 0 { out.push((path.clone(), bits)); }
    }
    out
}
fn sent(doc: &MockDoc) -> usize { doc.host.calls.iter().filter(|c| matches!(c, HostCall::SetText { .. })).count() }

thread_local! { static TAILS: Cell<usize> = const { Cell::new(3) }; }
const TAIL: [&str; 3] = ["same", "height", "safe area"];
/// Runs a case. Each step gives `sent,calls,texts,hash of the new page,hash of the host,wrong paths with their bits`.
unsafe fn run(c: &Case, out: &HashSet<String>, words: Option<&mut Vec<String>>, web: Option<&mut String>) -> Vec<String> {
    LATE.set(false);
    let n = c.items.len();
    let mut items = c.items.clone();
    let gone: Vec<bool> = (0..n).map(|i| { let mut i = i; loop { if out.contains(&format!("i{i}")) { return true; } if i >= n || c.items[i].parent >= n { return false; } i = c.items[i].parent; } }).collect();
    let live_now: Vec<bool> = (0..n).map(|i| items[i].born && !gone[i]).collect();
    let mut kids = vec![vec![]; n + 1];
    for i in 0..n { items[i].parent = items[i].parent.min(n); if live_now[i] { kids[items[i].parent].push(i); } }
    let css = joined(&c.rules, &c.first, out);
    let baked = c.baked && !out.contains("b");
    let mut s = State { items, live: live_now, kids, sheets: if c.bare || css.is_empty() { vec![] } else { vec![(if baked { None } else { Some("app.css") }, css)] }, size: (320., 480.), dark: false, rtl: false, dpr: 1., locale: "en", scale: 1., insets: 0., hover: None, active: None, focus: None, rows: BTreeMap::new() };
    let mut live = build(&s, baked);
    let mut clock = 0.;
    let mut lines = vec![];
    let mut log = vec![];
    let mut settle = |live: &mut Live, half: bool| {
        live.doc.tick_motion_and_flush(clock);
        live.doc.tick_motion_and_flush(clock + 50.);
        clock += if half { 60. } else { 100000. };
        if !half { live.doc.tick_motion_and_flush(clock); }
    };
    settle(&mut live, false);
    let mut judge = |live: &mut Live, s: &State, name: &str, done: String| {
        let (count, calls) = (sent(&live.doc), live.doc.host.calls.len());
        let new = shown(&fresh(s).doc, baked);
        let now = shown(&live.doc, baked);
        let bad = wrong(&now, &new);
        lines.push(format!("{count},{calls},{},{:08x},{:08x},{}", now.len(), hash(&new), hash(&now), bad.iter().map(|(p, b)| format!("{p}:{b}")).collect::<Vec<_>>().join(" ")));
        let mut why = String::new();
        for (p, bits) in &bad { for k in 0..5 { if *bits & (1u8 << k) != 0 { why += &format!("\n      {p} {}: host {} | new page {}", PARTS[k], now[p][k], new[p][k]); } } if *bits == 32 { why += &format!("\n      {p} is on one side only"); } }
        log.push(format!("{name}: {done} -> sent {count}{}", if why.is_empty() { " right".into() } else { format!(" WRONG{why}") }));
    };
    judge(&mut live, &s, "first", String::new());
    let mut open = String::new();
    for (k, ops) in c.steps.iter().enumerate() {
        live.doc.host.calls.clear();
        let mut half = false;
        for (j, op) in ops.iter().enumerate() {
            if out.contains(&format!("o{k}.{j}")) { continue; }
            if act(c, out, &mut live, &mut s, op) { half |= matches!(op, Op::Partial); open += &format!("{op:?}; "); }
        }
        if out.contains(&format!("c{k}")) { lines_skip(&mut open); continue; }
        live.doc.commit(s.size.0, s.size.1);
        settle(&mut live, half);
        if half { open += "(half of a transition) "; continue; }
        judge(&mut live, &s, &format!("step {k}"), std::mem::take(&mut open));
    }
    for (k, name) in TAIL.iter().enumerate() {
        if out.contains(&format!("t{k}")) || k >= TAILS.get() { continue; }
        live.doc.host.calls.clear();
        match k { 0 => { act(c, out, &mut live, &mut s, &Op::Same("tail")); } 1 => s.size.1 += 11., _ => { s.insets += 3.; live.doc.set_root_insets(s.insets, 0., s.insets, 0.); } }
        live.doc.commit(s.size.0, s.size.1);
        settle(&mut live, false);
        judge(&mut live, &s, name, std::mem::take(&mut open));
    }
    if let Some(words) = words {
        words.push(format!("rules {:#?}", c.rules.iter().enumerate().filter(|(i, _)| !out.contains(&format!("r{i}"))).collect::<Vec<_>>()));
        words.push(format!("first sheet {:?}, no sheet at first {}, restored {baked}", c.first, c.bare));
        for i in 0..n { if !gone[i] { words.push(format!("item {i} {:?}", c.items[i])); } }
        words.extend(log);
    }
    if let Some(web) = web { *web = page(&mut live, &s); }
    lines
}
fn lines_skip(open: &mut String) { *open += "(no commit here) "; }

// The final state for a browser.
fn quote(s: &str) -> String { let mut o = String::from("\""); for c in s.chars() { match c { '"' => o += "\\\"", '\\' => o += "\\\\", '\n' => o += "\\n", '\t' => o += "\\t", c if (c as u32) < 32 => o += &format!("\\u{:04x}", c as u32), c => o.push(c) } } o + "\"" }
fn html(s: &State, at: usize) -> String {
    let e = |t: &str| t.replace('&', "&amp;").replace('<', "&lt;").replace('"', "&quot;");
    s.kids[at].iter().map(|&k| { let i = &s.items[k]; match i.kind {
        Kind::Run => e(&i.text),
        _ => { let tag = if i.kind == Kind::Boxy { "div" } else { "span" }; format!("<{tag} id=\"n{k}\" class=\"{}\" style=\"{}\">{}{}</{tag}>", i.classes, e(i.style.as_deref().unwrap_or("")), if i.leaf { e(&i.text) } else { String::new() }, html(s, k)) }
    } }).collect()
}
/// What the views of `n` and of everything inside it draw.
unsafe fn drawn(live: &Live, n: *const bake_core::node::Node, out: &mut Vec<String>) {
    if (*n).computed.display == 3 { return; }
    if (*n).view_attached && let Some(runs) = live.doc.host.views.get(&MockViewId((*n).view as usize)).and_then(|v| v.text_runs.as_ref()) { out.extend(runs.runs.iter().map(|r| format!("[{},\"{:08x}\",{}]", quote(&r.text), r.argb, r.font_size))); }
    for &c in &(*n).children { drawn(live, c, out); }
}
unsafe fn owners(live: &Live, s: &State) -> String {
    if BOXES.get() { boxes(live); println!("  --"); }
    let mut out = vec![];
    for (i, item) in s.items.iter().enumerate() {
        if !s.on_page(i) || live.nodes[i].is_null() { continue; }
        // A line, a text, or the only text in a box.
        let owner = match item.kind { Kind::Plain if s.items.get(item.parent).is_none_or(|p| p.kind != Kind::Plain) => i, Kind::Run if s.items[item.parent].kind == Kind::Boxy && s.kids[item.parent].len() == 1 => item.parent, _ => continue };
        let n = &*live.nodes[i];
        let mut up = live.nodes[i]; let mut on = true;
        while !(*up).is_root { on &= (*up).view_attached; up = (*up).parent; }
        let view = live.doc.host.views.get(&MockViewId(n.view as usize));
        // A box in a hidden one keeps its view and its old words, but is not on the page.
        let mut up = live.nodes[i]; let mut hidden = false; while !(*up).is_root { hidden |= (*up).computed.display == 3; up = (*up).parent; }
        let mut all = vec![]; if !hidden { drawn(live, live.nodes[i], &mut all); } let all = all.join(",");
        let Some(runs) = view.filter(|_| on).and_then(|v| v.text_runs.as_ref()) else {
            // A flex or grid text has no words of its own, but a box. `contents` and `none` have none.
            let high = n.applied.frame.filter(|_| on && !matches!(n.computed.display, 3 | 7)).map_or(String::new(), |f| format!(",\"high\":{}", f.h));
            out.push(format!("{{\"id\":{owner},\"on\":false,\"all\":[{all}]{high}}}")); continue };
        // `compare.mjs` of the review reads `lines`: the height in lines of 20px. `high` is the height itself.
        let lines = (n.applied.frame.map_or(0., |f| f.h) / 20.).round();
        let high = n.applied.frame.map_or(0., |f| f.h);
        out.push(format!("{{\"id\":{owner},\"on\":true,\"all\":[{all}],\"lines\":{lines},\"high\":{high},\"runs\":[{}]}}", runs.runs.iter().map(|r| format!("[{},\"{:08x}\",{}]", quote(&r.text), r.argb, r.font_size)).collect::<Vec<_>>().join(",")));
    }
    format!("[{}]", out.join(","))
}
/// `chromium`: the same page with the answers that Chromium gives to the containers, from the lines "item rule" of RV_ON.
/// RV_SETTLE=1: the heights after a change that is none for the page (another height of the window; another width and back),
/// and of the page drawn from the start with the answers of its containers written as plain rules.
unsafe fn settled(live: &Live, s: &State, chromium: Option<&HashSet<String>>) -> String {
    let mut plain = s.clone();
    for (_, css) in &mut plain.sheets { for k in 0..4 { let mut out = String::new(); let mut rest = css.as_str();
        while let Some(at) = rest.find("@container (") { let (front, back) = rest.split_at(at); out += front; let end = back.find(") { ").unwrap(); let rule = &back[end + 4..]; if rule.starts_with(&format!(".l{k} ")) { let close = rule.find("} }").unwrap(); out += &format!(".on{k} {}", &rule[4..close + 1]); rest = &rule[close + 3..]; } else { out += &back[..end + 4]; rest = rule; } }
        *css = out + rest; } }
    let text: String = s.sheets.iter().map(|x| x.1.as_str()).collect::<Vec<_>>().join(" ");
    for (i, item) in s.items.iter().enumerate() { if !s.on_page(i) || live.nodes[i].is_null() { continue; }
        let mut up = (*live.nodes[i]).parent; let mut room = None;
        while !up.is_null() { if (*up).css_computed.as_deref().is_some_and(|c| c.c1.container_type != bake_css::CssContainerType::Normal) { room = (*up).container_size; break; } up = (*up).parent; }
        let classes = item.classes.split(' ').map(|c| { let Some(k) = c.strip_prefix('l') else { return c.to_owned() };
            let Some(at) = text.find(&format!(") {{ .l{k} ")) else { return c.to_owned() }; let q = &text[text[..at].rfind('(').unwrap() + 1..at]; let (edge, px) = q.split_once(": ").unwrap(); let px: f32 = px.trim_end_matches("px").parse().unwrap();
            if chromium.map_or(room.is_some_and(|(w, _)| if edge == "min-width" { w >= px } else { w <= px }), |on| on.contains(&format!("{i} {k}"))) { format!("on{k}") } else { c.to_owned() } }).collect::<Vec<_>>().join(" ");
        plain.items[i].classes = classes; }
    owners(&fresh(&plain), &plain)
}
unsafe fn moved(live: &mut Live, s: &State, width: bool) -> String {
    if width { live.doc.commit(s.size.0 - 1., s.size.1); live.doc.commit(s.size.0, s.size.1); } else { live.doc.commit(s.size.0, s.size.1 + 10.); }
    for t in [200000., 300000.] { live.doc.tick_motion_and_flush(t); } owners(live, s)
}
unsafe fn page(live: &mut Live, s: &State) -> String {
    if std::env::var("RV_SETTLE").is_ok() {
        let (mut a, mut b) = (fresh(s), fresh(s));
        let on: HashSet<String> = std::env::var("RV_ON").map(|f| std::fs::read_to_string(f).unwrap()).unwrap_or_default().lines().map(str::to_owned).collect();
        let (l, f, plain, web) = (owners(live, s), owners(&a, s), settled(&a, s, None), if on.is_empty() { "[]".into() } else { settled(&a, s, Some(&on)) });
        return format!("{{\"live\":{l},\"fresh\":{f},\"plain\":{plain},\"chromium\":{web},\"height\":{},\"width\":{},\"liveHeight\":{},\"liveWidth\":{}}}", moved(&mut a, s, false), moved(&mut b, s, true), moved(live, s, false), moved(live, s, true));
    }
    let css = s.sheets.iter().map(|x| quote(&x.1)).collect::<Vec<_>>().join(",");
    format!("{{\"css\":[{css}],\"html\":{},\"w\":{},\"h\":{},\"dark\":{},\"live\":{},\"fresh\":{}}}", quote(&html(s, s.top())), s.size.0, s.size.1, s.dark, owners(live, s), owners(&fresh(s), s))
}

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 { self.0 = self.0.wrapping_add(0x9e3779b97f4a7c15); let mut z = self.0; z = (z ^ (z >> 30)).wrapping_mul(0xbf58476d1ce4e5b9); z = (z ^ (z >> 27)).wrapping_mul(0x94d049bb133111eb); z ^ (z >> 31) }
    fn to(&mut self, n: usize) -> usize { (self.next() % n.max(1) as u64) as usize }
    fn one(&mut self, percent: usize) -> bool { self.to(100) < percent }
    fn of(&mut self, v: &[&'static str]) -> &'static str { v[self.to(v.len())] }
}
const DECLS: &[&str] = &["color: red", "color: var(--a)", "font-size: 20px", "font-size: 1.5rem", "font-size: 1.2em", "font-size: 5vw", "font-size: 4vh", "font-weight: 700", "font-style: italic", "font-family: Mono", "font-family: Own, Mono", "font-family: Thin", "font-family: Own", "font-synthesis: none", "font-synthesis: weight",
    "letter-spacing: 1px", "letter-spacing: 0.1em", "line-height: 30px", "line-height: 1.5", "white-space: pre", "white-space: pre-wrap", "white-space: pre-line", "white-space: nowrap", "word-break: break-all", "word-break: keep-all", "overflow-wrap: anywhere", "tab-size: 2", "text-align: center", "text-align: right", "text-transform: uppercase", "text-transform: capitalize",
    "text-decoration: underline", "text-decoration: line-through", "overflow: hidden; text-overflow: ellipsis; white-space: nowrap", "display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 1; overflow: hidden", "display: none", "display: none", "display: none", "display: flex", "display: flex", "display: grid", "display: block", "display: inline-block", "display: inline-flex", "display: contents", "display: inline",
    "direction: rtl", "visibility: hidden", "text-wrap: balance", "text-wrap: pretty", "padding: 3px", "padding-top: env(safe-area-inset-top)", "opacity: 0.5", "width: 90px", "width: 50vw", "max-width: 60px", "width: 20px", "height: 30px", "font-variant-numeric: tabular-nums", "background-color: yellow", "position: relative; left: 2px", "position: absolute", "border: 1px solid", "--a: blue", "--a: green", "text-underline-offset: 3px", "margin-left: 5px", "order: -1",
    "transition: color 100ms linear", "transition: all 100ms linear", "animation: ink 100ms linear both", "animation: fade 100ms linear", "container-type: inline-size"];
const WEB_DECLS: &[&str] = &["color: red", "color: var(--a)", "font-size: 20px", "font-size: 5vw", "white-space: pre-wrap", "white-space: nowrap", "text-transform: uppercase", "display: none", "display: none", "display: flex", "display: block", "width: 90px", "width: 50vw", "--a: blue", "--a: green", "transition: color 100ms linear", "animation: ink 100ms linear both", "font-weight: 700", "text-decoration: underline", "background-color: yellow"];
const TEXTS: &[&str] = &["words", " some longer words of a text ", "a\tb", "two\nlines\n", "one two three four five six seven", "x", "Un", "\u{645}\u{62d}", "\u{645}\u{62f} \u{645}", "12 34.5 ", " ends ", "ends "];
const WEB_TEXTS: &[&str] = &["words", " some longer words of a text ", "one two three four five six seven", "x", " ends ", "ends ", "a few more words here"];
const MIX_DECLS: &[&str] = &["display: contents", "display: contents", "display: flex; white-space: pre-line", "display: grid; white-space: pre-line", "display: inline-flex; white-space: pre", "display: block", "display: flex", "display: none", "font-family: Mono", "font-family: Own, Mono", "font-family: Thin", "font-synthesis: none", "font-synthesis: weight", "padding-top: env(safe-area-inset-top)", "font-size: calc(10px + env(safe-area-inset-top))", "margin-left: env(safe-area-inset-bottom)", "white-space: pre-line", "letter-spacing: 1px", "color: red", "text-transform: uppercase", "width: 60px", "display: grid; grid-template: 30px / 90px", "container-type: inline-size"];
const MIX_TEXTS: &[&str] = &[" some words ", "\nwords\n", "\tends ", " ends", "ends ", "\n two\nlines \n", "one two three four ", " "];
const KEYS: [&str; 3] = ["app.css", "module", "extra"];
const FRAMES: &str = "@keyframes ink { from { color: red } to { color: blue } } @keyframes fade { from { opacity: 0 } to { opacity: 1 } }";

fn rule(rng: &mut Rng, web: bool) -> String {
    let c = rng.to(8);
    let all = if web { WEB_DECLS } else { DECLS };
    let mut d = String::new(); for _ in 0..1 + rng.to(2) { d += rng.of(all); d += "; "; }
    match rng.to(if web { 14 } else { 20 }) {
        0..=4 => format!(".c{c} {{ {d}}}"), 5 | 6 => format!("@media (max-height: 400px) {{ .c{c} {{ {d}}} }}"), 7 | 8 => format!("@media (max-width: 300px) {{ .c{c} {{ {d}}} }}"), 9 => format!("@media (prefers-color-scheme: dark) {{ .c{c} {{ {d}}} }}"),
        10 => format!(".c{c} .c{} {{ {d}}}", rng.to(8)), 11 => format!(".c{c} {{ container-type: inline-size }} @container (min-width: 150px) {{ .c{} {{ {d}}} }}", rng.to(8)), 12 => format!(".c{c} > :first-child {{ {d}}}"), 13 => format!(".page {{ {d}}}"),
        14 => format!(".c{c}:hover {{ {d}}}"), 15 => format!(".c{c}:active {{ {d}}}"), 16 => format!(".c{c}:focus {{ {d}}}"), 17 => format!(".c{c}:has(.c{}) {{ {d}}}", rng.to(8)),
        _ => format!(".c{c}::{} {{ content: \"{}\"; {d}}}", rng.of(&["before", "after"]), rng.of(&["*", "gen ", " g"])),
    }
}
fn classes(rng: &mut Rng, base: &str) -> String { (0..rng.to(4)).fold(base.to_owned(), |s, _| s + &format!(" c{}", rng.to(8))) }
fn base(kind: Kind, inner: bool) -> &'static str { match kind { Kind::Boxy | Kind::List => "b", Kind::Plain if inner => "i", Kind::Plain => "p", Kind::Field => "f", Kind::Run => "" } }

/// Text elements inside each other, two to five deep. Each can be a container. Seeds from 800,000 on.
fn nested(seed: u64) -> Case {
    let mut rng = Rng(seed.wrapping_mul(0x9E3779B97F4A7C15) ^ 0x1728);
    let r = &mut rng;
    const OUTER: &[&str] = &["display: block", "display: grid", "display: flex", "display: inline-flex", "display: inline-block", "display: inline", "display: contents"];
    const LOOK: &[&str] = &["font-family: Thin", "font-family: Mono", "font-synthesis: none", "color: red", "font-size: 20px", "text-transform: uppercase", "display: none", "display: grid", "display: flex; white-space: pre-line", "display: block", "display: inline-block", "letter-spacing: 1px", "font-weight: 700", "width: 60px", "white-space: pre"];
    const QUERY: &[&str] = &["min-width: 150px", "min-width: 250px", "max-width: 200px", "max-width: 300px", "min-width: 1px"];
    let mut c = Case { baked: r.one(20), ..Default::default() };
    c.rules.push(FRAMES.into());
    // k0, k1: containers. d0..d3: a display for a text around others. l0..l3: what a query changes.
    c.rules.push(".k0 { container-type: inline-size }".into()); c.rules.push("@media (max-width: 300px) { .k1 { container-type: inline-size } }".into());
    for k in 0..4 { let d = r.of(OUTER); c.rules.push(format!(".d{k} {{ {d} }}")); }
    for k in 0..4 { let (q, l) = (r.of(QUERY), r.of(LOOK)); c.rules.push(format!("@container ({q}) {{ .l{k} {{ {l} }} }}")); }
    c.rules.push(".page { padding-top: env(safe-area-inset-top) } .half { width: 160px }".into());
    let all = c.rules.len();
    let pick = |r: &mut Rng| (0..all).filter(|&i| i == 0 || r.one(70)).collect::<Vec<_>>();
    c.first = pick(r);
    let classes = |r: &mut Rng, base: &str| { let mut s = base.to_owned(); if r.one(55) { s += " k0"; } if r.one(15) { s += " k1"; } if r.one(60) { s += &format!(" d{}", r.to(4)); } if r.one(65) { s += &format!(" l{}", r.to(4)); } s };
    let none = usize::MAX;
    let put = |c: &mut Case, kind: Kind, parent: usize, classes: String, text: &str| { c.items.push(Item { kind, leaf: kind == Kind::Run, parent, classes, style: None, text: text.into(), born: true }); c.items.len() - 1 };
    let page = put(&mut c, Kind::Boxy, none, if r.one(30) { "page half".into() } else { "page".into() }, "");
    for _ in 0..1 + r.to(2) {
        let mut at = page;
        if r.one(30) { let k = classes(r, "b"); at = put(&mut c, Kind::Boxy, page, k, ""); }
        for depth in 0..2 + r.to(4) {
            let k = classes(r, if depth == 0 { "p" } else { "i" });
            at = put(&mut c, Kind::Plain, at, k, "");
            if depth > 0 && r.one(35) || r.one(10) { let t = r.of(MIX_TEXTS); put(&mut c, Kind::Run, at, String::new(), t); }
        }
        let t = r.of(&["some words", " some words ", "one two three four", "two\nlines"]); put(&mut c, Kind::Run, at, String::new(), t);
    }
    let n = c.items.len();
    for _ in 0..2 + r.to(3) {
        let mut ops = vec![];
        for _ in 0..1 + r.to(2) {
            let i = r.to(n);
            ops.push(match r.to(10) {
                0..=2 => { let b = match c.items[i].kind { Kind::Boxy => if i == page { "page" } else { "b" }, _ => "i" }; Op::Class(i, classes(r, b)) }
                3..=5 => { let v = pick(r); Op::Sheet(KEYS[r.to(3)], v) }
                6 => Op::Width([240., 320., 290., 600.][r.to(4)]),
                7 => Op::Insets(r.to(3) as f32 * 7.),
                8 => Op::Text(i, r.of(MIX_TEXTS).into()),
                _ => Op::Move(i, r.to(n), r.to(3)),
            });
        }
        c.steps.push(ops);
    }
    // From 890,000 on also: an element shows, a narrow window hides it, its text changes, and it shows again.
    if seed >= 890_000 {
        c.rules.push("@media (max-width: 250px) { .h.h { display: none } }".into()); c.first.push(all);
        for ops in &mut c.steps { ops.retain(|op| !matches!(op, Op::Width(_) | Op::Move(..))); for op in ops { if let Op::Sheet(_, v) = op { v.push(all); } } }
        let at = 1 + r.to(n - 1); let mut h = at; while c.items[h].kind == Kind::Run || (c.items[h].parent != page && r.one(40)) { h = c.items[h].parent; }
        // Half of them: an element that holds its text itself, without a node for it.
        if r.one(50) { let classes = classes(r, "i"); c.items.push(Item { kind: Kind::Plain, leaf: true, parent: h, classes, style: None, text: " own words ".into(), born: true }); h = n; }
        let n = c.items.len();
        c.items[h].classes += " h"; for ops in &mut c.steps { for op in ops { if let Op::Class(i, k) = op && *i == h { *k += " h"; } } }
        let inside: Vec<usize> = (0..n).filter(|&i| { let mut up = i; while up != h && up != page { up = c.items[up].parent; } c.items[i].leaf && up == h }).collect();
        let change = vec![Op::Text(inside[r.to(inside.len())], r.of(&["other", " new words ", "x"]).into())];
        c.steps.extend([vec![Op::Width(240.)], change, vec![Op::Width(320.)]]);
    }
    c
}

fn generate(seed: u64, web: bool) -> Case {
    let mix = !web && (700_000..AIMED).contains(&seed);
    let mut rng = Rng(seed.wrapping_mul(0x2545F4914F6CDD1D) ^ 0x1728);
    let r = &mut rng;
    let mut c = Case { baked: !web && r.one(35), bare: !web && r.one(4), ..Default::default() };
    c.rules.push(FRAMES.into());
    if web { c.rules.push("body { margin: 0; font: 10px/20px \"Liberation Mono\" } .b, .p { display: block } .i { display: inline }".into()); }
    let pool = 8 + r.to(10);
    for _ in 0..pool { let mut x = rule(r, web); if mix { let at = x.rfind("{ ").unwrap() + 2; let d = format!("{}; {}", r.of(MIX_DECLS), if r.one(40) { format!("{}; ", r.of(MIX_DECLS)) } else { String::new() }); let end = at + x[at..].find('}').unwrap(); let kept = x[at..end].split(';').find(|d| d.trim_start().starts_with("content:")).map_or(String::new(), |d| format!("{}; ", d.trim())); x.replace_range(at..end, &format!("{kept}{d}")); } c.rules.push(x); }
    let fixed = if web { 2 } else { 1 };
    let pick = |r: &mut Rng| { let mut v: Vec<usize> = (0..fixed).collect(); for i in fixed..fixed + pool { if r.one(45) { v.push(i); } } v };
    c.first = pick(r);
    let texts = if web { WEB_TEXTS } else if mix { MIX_TEXTS } else { TEXTS };
    let none = usize::MAX;
    let put = |c: &mut Case, r: &mut Rng, kind: Kind, leaf: bool, parent: usize, born: bool, inner: bool| {
        let text = if leaf || kind == Kind::Field { r.of(texts).to_owned() } else { String::new() };
        let classes = if kind == Kind::Run { String::new() } else { classes(r, base(kind, inner)) };
        c.items.push(Item { kind, leaf, parent, classes, style: None, text, born });
        c.items.len() - 1
    };
    let page = put(&mut c, r, Kind::Boxy, false, none, true, false);
    c.items[page].classes = "b page".into();
    for _ in 0..2 + r.to(4) {
        match r.to(if web { 8 } else { 10 }) {
            0 | 1 => { put(&mut c, r, Kind::Plain, true, page, true, false); }
            2..=4 => { let b = put(&mut c, r, Kind::Boxy, false, page, true, false); for _ in 0..if web { 1 } else { 1 + r.to(3) } { if web || r.one(65) { put(&mut c, r, Kind::Run, true, b, true, false); } else { put(&mut c, r, Kind::Plain, true, b, true, false); } } }
            5..=7 => { let l = put(&mut c, r, Kind::Plain, false, page, true, false); for _ in 0..1 + r.to(4) { if r.one(45) { put(&mut c, r, Kind::Run, true, l, true, false); } else { let p = put(&mut c, r, Kind::Plain, false, l, true, true); put(&mut c, r, Kind::Run, true, p, true, false); if r.one(35) { let q = put(&mut c, r, Kind::Plain, false, p, true, true); put(&mut c, r, Kind::Run, true, q, true, false); } } } }
            8 => { put(&mut c, r, Kind::Field, false, page, true, false); }
            _ => { let l = put(&mut c, r, Kind::List, false, page, true, false); for _ in 0..2 { let b = put(&mut c, r, Kind::Boxy, false, l, true, false); put(&mut c, r, Kind::Run, true, b, true, false); } }
        }
    }
    for k in 0..4 { let inner = k % 2 == 0; let kind = if k < 2 { Kind::Run } else { Kind::Plain }; put(&mut c, r, kind, true, none, false, inner); }
    let n = c.items.len();
    for _ in 0..2 + r.to(4) {
        let mut ops = vec![];
        for _ in 0..1 + r.to(3) {
            let i = r.to(n);
            ops.push(match r.to(if web { 20 } else { 30 }) {
                0..=2 => { let inner = c.items[i].classes.starts_with('i'); let b = if i == 0 { "b page" } else { base(c.items[i].kind, inner) }; Op::Class(i, classes(r, b)) }
                3..=5 => Op::Text(i, r.of(texts).into()),
                6 => Op::Style(i, r.one(70).then(|| r.of(if web { WEB_DECLS } else { DECLS }).to_owned())),
                7 | 8 => { let p = if r.one(10) { n } else { r.to(n) }; Op::Move(i, p, r.to(4)) }
                9 => Op::Remove(1 + r.to(n - 1)),
                10 | 11 => Op::Insert(n - 1 - r.to(4), r.to(n), r.to(4)),
                12 | 13 => { let v = pick(r); Op::Sheet(KEYS[r.to(3)], v) }
                14 => Op::Gone(KEYS[1 + r.to(2)]),
                15 => Op::Partial,
                16 => Op::Dark(r.one(50)),
                17 => Op::Width([240., 320., 290.][r.to(3)]),
                18 => Op::Height([300., 480., 390.][r.to(3)]),
                19 => Op::Same(r.of(&["same1", "same2"])),
                20 => Op::Insets(r.to(3) as f32 * 7.),
                21 => Op::Hover(r.one(65).then_some(i)),
                22 => Op::Active(r.one(65).then_some(i)),
                23 => Op::Focus(r.one(65).then_some(i)),
                24 => Op::Rtl(r.one(50)),
                25 => Op::Dpr([1., 2., 3., 1.5][r.to(4)]),
                26 => if r.one(50) { Op::Locale(r.of(&["en", "tr", "ar"])) } else { Op::Scale([1., 1.5][r.to(2)]) },
                27 => Op::Late(r.one(60)),
                28 => if r.one(50) { let v = pick(r); Op::Replace(v) } else { Op::Gone("app.css") },
                _ => Op::Row(i, r.to(9) as u32),
            });
        }
        // What restyles the whole page, in the same commit, or later.
        if r.one(45) { let i = ops.len(); let op = match r.to(5) { 0 => Op::Width([240., 320.][r.to(2)]), 1 => Op::Height([300., 480., 390.][r.to(3)]), 2 => Op::Same(r.of(&["same1", "same2"])), 3 => { let v = pick(r); Op::Sheet(KEYS[1 + r.to(2)], v) } _ => if web { Op::Gone("module") } else { Op::Insets(r.to(3) as f32 * 7.) } }; ops.insert(r.to(i + 1), op); }
        if mix && r.one(75) {
            let v = pick(r); let sheet = if r.one(70) { Op::Sheet(KEYS[r.to(3)], v) } else { Op::Same(r.of(&["same1", "same2"])) };
            let inset = Op::Insets(r.to(4) as f32 * 7.);
            let at = r.to(ops.len() + 1); ops.insert(at, sheet); let at = r.to(ops.len() + 1); ops.insert(at, inset);
        }
        c.steps.push(ops);
    }
    c
}

/// Cases made by hand for what the commit changes. Each is a seed from 1,000,000 on.
fn aimed() -> Vec<(String, Case)> {
    let mut all = vec![];
    let item = |kind, leaf, parent, classes: &str, text: &str| Item { kind, leaf, parent, classes: classes.into(), style: None, text: text.into(), born: true };
    let none = usize::MAX;
    const LOOKS: &[&str] = &["font-family: Mono", "font-family: Own, Mono", "font-synthesis: none", "display: flex; white-space: pre-line", "display: grid; white-space: pre-line", "display: inline-flex; white-space: pre-line", "display: flex", "display: contents", "display: none", "white-space: pre", "tab-size: 2; white-space: pre", "word-break: break-all", "text-transform: uppercase",
        "text-decoration: underline", "color: red", "opacity: 0.5", "font-size: 20px", "letter-spacing: 1px", "direction: rtl", "visibility: hidden", "font-variant-numeric: tabular-nums", "text-wrap: balance; width: 90px", "width: 20px", "overflow: hidden; text-overflow: ellipsis; white-space: nowrap; width: 40px", "display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 1; overflow: hidden; width: 60px", "text-shadow: 1px 1px red", "padding: 3px"];
    let text = " some\twords ";
    for look in LOOKS { for back in [false, true] {
        let (a, b) = if back { ("t", "f") } else { ("f", "t") };
        // A text, or an element with one, goes from one box or line to another one.
        for (what, moved) in [("a text", 3), ("an element", 4)] { for (place, kind) in [("box", Kind::Boxy), ("line", Kind::Plain)] { for (pl, k2) in [("box", Kind::Boxy), ("line", Kind::Plain)] {
            let items = vec![item(Kind::Boxy, false, none, "page", ""), item(kind, false, 0, a, ""), item(k2, false, 0, b, ""), item(Kind::Run, true, 1, "", text), item(Kind::Plain, true, 1, "e", text), item(Kind::Run, true, 2, "", "stays")];
            all.push((format!("{what} moves, {place} to {pl}, {}{look}", if back { "from " } else { "to " }), Case { rules: vec![format!(".t {{ {look} }}")], items, first: vec![0], steps: vec![vec![Op::Move(moved, 2, 0)]], ..Default::default() }));
        } } }
        // Into a hidden box, or while the old one is hidden. Then it shows.
        for hidden in [1, 2] {
            let items = vec![item(Kind::Boxy, false, none, "page", ""), item(Kind::Boxy, false, 0, &format!("{a} {}", if hidden == 1 { "h" } else { "" }), ""), item(Kind::Boxy, false, 0, &format!("{b} {}", if hidden == 2 { "h" } else { "" }), ""), item(Kind::Run, true, 1, "", text), item(Kind::Run, true, 2, "", "stays")];
            all.push((format!("a text moves, box {hidden} is hidden, back {back}, {look}"), Case { rules: vec![format!(".t {{ {look} }}"), "@media (max-width: 300px) { .h.h { display: none } }".into()], items, first: vec![0, 1], steps: vec![vec![Op::Width(240.)], vec![Op::Move(3, 2, 0)], vec![Op::Width(320.)]], ..Default::default() }));
        }
        // A look comes or goes in each way, on each kind, by way of what restyles the page.
        for (what, kind) in [("box", 0), ("text", 1), ("line", 2), ("part", 3), ("text in a flex text", 4)] { for (way, css, op) in [
            ("width", format!("@media (max-width: 300px) {{ .n {{ {look} }} }}"), Op::Width(240.)), ("sheet", String::new(), Op::Sheet("m", vec![1])), ("safe area", format!(".page {{ padding-top: env(safe-area-inset-top) }} .n {{ {look} }}"), Op::Insets(7.)),
            ("container", format!(".page {{ container-type: inline-size }} @container (max-width: 300px) {{ .n {{ {look} }} }}"), Op::Width(240.)), ("own container", format!(".n, .l {{ container-type: inline-size }} @container (max-width: 300px) {{ .n, .q {{ {look} }} }}"), Op::Width(240.)), ("class above", format!(".on .n {{ {look} }}"), Op::Class(0, "page on".into())), ("hover", format!(".n:hover {{ {look} }}"), Op::Hover(Some(1)))] {
            for hidden in [false, true] {
                let mut items = vec![item(Kind::Boxy, false, none, "page", "")];
                match kind {
                    0 => { items.push(item(Kind::Boxy, false, 0, "n", "")); items.push(item(Kind::Run, true, 1, "", text)); }
                    1 => items.push(item(Kind::Plain, true, 0, "n", text)),
                    2 => { items.push(item(Kind::Plain, false, 0, "n l", "")); items.push(item(Kind::Run, true, 1, "", "un")); items.push(item(Kind::Plain, false, 1, "q", "")); items.push(item(Kind::Run, true, 3, "", " words ")); }
                    3 => { items.push(item(Kind::Plain, false, 0, "l", "")); items.push(item(Kind::Run, true, 1, "", "un ")); items.push(item(Kind::Plain, false, 1, "n", "")); items.push(item(Kind::Run, true, 3, "", " words ")); items.push(item(Kind::Plain, false, 3, "q", "")); items.push(item(Kind::Run, true, 5, "", " deep ")); }
                    _ => { items.push(item(Kind::Plain, false, 0, "fl n", "")); items.push(item(Kind::Run, true, 1, "", text)); items.push(item(Kind::Plain, false, 1, "q", "")); items.push(item(Kind::Run, true, 3, "", " words ")); }
                }
                let rules = vec![format!(".fl {{ display: flex }} .h.h {{ display: none }} {css}"), format!(".n {{ {look} }}")];
                let n = items[1].classes.clone();
                let leaf = items.iter().position(|i| i.leaf).unwrap();
                let mut steps = vec![vec![op.clone()]];
                if hidden { steps = vec![vec![Op::Class(1, format!("{n} h"))], vec![Op::Text(leaf, " other ".into()), op.clone()], vec![Op::Class(1, n)]]; }
                steps.push(match &op { Op::Width(_) => vec![Op::Width(320.)], Op::Sheet(..) => vec![Op::Gone("m")], Op::Insets(_) => vec![Op::Insets(0.)], Op::Hover(_) => vec![Op::Hover(None)], _ => vec![Op::Class(0, "page".into())] });
                for baked in [false, true] { if back && !baked { continue; } if !back && baked { continue; } all.push((format!("{look} on a {what} by {way}, hidden {hidden}, restored {baked}"), Case { rules: rules.clone(), items: items.clone(), first: vec![0], baked, steps: steps.clone(), ..Default::default() })); }
            }
        } }
    } }
    // Two changes of what is around the page while a text is hidden, by itself or by its box. Then it shows.
    for (what, op) in [("ratio", Op::Dpr(2.)), ("scale", Op::Scale(1.5)), ("late font", Op::Late(true)), ("dark", Op::Dark(true)), ("direction", Op::Rtl(true)), ("language", Op::Locale("tr"))] { for own in [false, true] { for baked in [false, true] {
        let items = vec![item(Kind::Boxy, false, none, "page", ""), item(Kind::Boxy, false, 0, if own { "" } else { "h" }, ""), item(Kind::Plain, true, 1, if own { "h" } else { "" }, "some words"), item(Kind::Run, true, 1, "", text)];
        all.push((format!("{what} while hidden, own {own}, restored {baked}"), Case { rules: vec![".page { font: 1rem Own } @media (max-width: 300px) { .h { display: none } } @media (prefers-color-scheme: dark) { .page { color: blue } }".into()], items, first: vec![0], baked, steps: vec![vec![Op::Width(240.)], vec![op.clone()], vec![Op::Width(320.)]], ..Default::default() }));
    } } }
    // Without any stylesheet: a style of its own gives an element a font family.
    for style in ["padding: 4px", "color: red", "font-family: Mono", "font-size: 20px"] { for gone in [false, true] { for kind in [Kind::Boxy, Kind::Plain] {
        let mut items = vec![item(Kind::Boxy, false, none, "", ""), item(kind, false, 0, "", ""), item(Kind::Run, true, 1, "", text)];
        if gone { items[1].style = Some(style.into()); }
        all.push((format!("no stylesheet, {style} {} on a {kind:?}", if gone { "goes" } else { "comes" }), Case { rules: vec![String::new()], items, first: vec![0], bare: true, steps: vec![vec![Op::Style(1, if gone { None } else { Some(style.into()) })]], ..Default::default() }));
    } } }
    // A text alone in its box goes to an empty box. What restyles the whole page comes in the same commit, or later in the tail.
    for look in LOOKS { for back in [false, true] { for (what, op) in [("nothing else", None), ("same", Some(Op::Same("s"))), ("height", Some(Op::Height(300.))), ("sheet", Some(Op::Sheet("m", vec![1]))), ("safe area", Some(Op::Insets(7.)))] { for first in [false, true] { for (place, kind) in [("box", Kind::Boxy), ("line", Kind::Plain)] {
        let (a, b) = if back { ("t", "f") } else { ("f", "t") };
        let items = vec![item(Kind::Boxy, false, none, "page", ""), item(kind, false, 0, a, ""), item(kind, false, 0, b, ""), item(Kind::Run, true, 1, "", "12 34.5 ")];
        let mut ops = vec![Op::Move(3, 2, 0)];
        if let Some(op) = op.clone() { if first { ops.insert(0, op) } else { ops.push(op) } } else if first { continue; }
        all.push((format!("alone: a text moves, {place}, {what}, before {first}, {}{look}", if back { "from " } else { "to " }), Case { rules: vec![format!(".page {{ padding-top: env(safe-area-inset-top); max-height: 100vh }} .t {{ {look} }}"), ".other { color: red }".into()], items, first: vec![0], steps: vec![ops], ..Default::default() }));
    } } } } }
    // A text of a fixed box goes straight to the host, then its box changes.
    for (x, y) in [("flex", "block"), ("block", "flex"), ("grid", "block")] { for same in [false, true] {
        let items = vec![item(Kind::Boxy, false, none, "page", ""), item(Kind::Boxy, false, 0, "a", ""), item(Kind::Run, true, 1, "", "words")];
        let ops = vec![Op::Text(2, " new ".into()), Op::Sheet("m", vec![1])];
        all.push((format!("straight text, {x} to {y}, one commit {same}"), Case { rules: vec![format!(".a {{ display: {x}; width: 100px; height: 30px; white-space: pre-line }}"), format!(".a {{ display: {y} }}")], items, first: vec![0], steps: if same { vec![ops] } else { ops.into_iter().map(|o| vec![o]).collect() }, ..Default::default() }));
    } }
    // Found in the review: a text that is a container itself, in another text. 706515, 743556, and the same in each place.
    for outer in ["display: block", "display: grid", "display: flex", "display: inline-flex", "display: inline-block", "display: inline"] { for look in ["font-family: Thin", "color: red", "font-size: 20px", "font-synthesis: none", "text-transform: uppercase", "display: none", "display: grid"] { for deep in 0..3usize { for (way, query) in [("a new sheet", "min-width: 150px"), ("the sheet goes", "min-width: 150px"), ("the class comes", "min-width: 150px"), ("the class goes", "min-width: 150px"), ("narrower", "min-width: 250px"), ("wider", "max-width: 250px")] {
        let cq = if way == "the class comes" { "i" } else { "i c" };
        let mut items = vec![item(Kind::Boxy, false, none, "page", ""), item(Kind::Plain, false, 0, "p o", "")];
        for _ in 0..deep { let at = items.len() - 1; items.push(item(Kind::Plain, false, at, "i", "")); }
        let at = items.len() - 1; items.push(item(Kind::Plain, false, at, cq, "")); let q = items.len() - 1;
        items.push(item(Kind::Plain, false, q, "i t", "")); items.push(item(Kind::Run, true, q + 1, "", " some words "));
        let steps = match way { "a new sheet" => vec![vec![Op::Sheet("m", vec![1])], vec![Op::Gone("m")]], "the sheet goes" => vec![vec![Op::Gone("m")], vec![Op::Sheet("m", vec![1])], vec![Op::Gone("m")]], "the class comes" => vec![vec![Op::Class(q, "i c".into())], vec![Op::Class(q, "i".into())]], "the class goes" => vec![vec![Op::Class(q, "i".into())], vec![Op::Class(q, "i c".into())]], _ => vec![vec![Op::Width(240.)], vec![Op::Width(600.)], vec![Op::Width(240.)]] };
        all.push((format!("nested container: {outer}, {deep} between, {look}, {way}"), Case { rules: vec![format!(".o {{ {outer}; white-space: pre-line }} .c {{ container-type: inline-size }}"), format!("@container ({query}) {{ .t {{ {look} }} }}")], items, first: if way == "a new sheet" || way == "the sheet goes" { vec![0] } else { vec![0, 1] }, steps, ..Default::default() }));
    } } } }
    {
        let text = |k, p, c: &str| item(k, k == Kind::Run, p, c, if k == Kind::Run { " some words " } else { "" });
        all.push(("fixed: 706515".into(), Case { rules: vec![".c1 { display: grid; white-space: pre-line }".into(), ".c4 { container-type: inline-size } @container (min-width: 150px) { .c2 { font-family: Thin } }".into()], items: vec![text(Kind::Boxy, none, "b page"), text(Kind::Plain, 0, "p c2 c1"), text(Kind::Plain, 1, "i c4"), text(Kind::Plain, 2, "i c4 c2"), text(Kind::Run, 3, "")], first: vec![0], steps: vec![vec![Op::Sheet("extra", vec![1])], vec![Op::Text(4, "other".into())]], ..Default::default() }));
        all.push(("fixed: 743556".into(), Case { rules: vec![".c2 { container-type: inline-size } @container (min-width: 150px) { .c0 { display: grid; grid-template: 30px / 90px; color: red } }".into(), ".c7 { display: block }".into()], items: vec![text(Kind::Boxy, none, "b page"), text(Kind::Plain, 0, "p c2"), text(Kind::Plain, 1, "i"), text(Kind::Plain, 2, "i c7 c0"), text(Kind::Run, 3, "")], first: vec![0, 1], steps: vec![vec![Op::Sheet("module", vec![0]), Op::Class(2, "i c2".into())]], ..Default::default() }));
    }
    // Rows that are used again for another entry.
    for look in ["font-family: Mono", "color: red", "display: flex; white-space: pre-line", "display: none"] {
        let mut items = vec![item(Kind::List, false, none, "", "")];
        for _ in 0..3 { let b = items.len(); items.push(item(Kind::Boxy, false, 0, "row", "")); items.push(item(Kind::Run, true, b, "", " row ")); }
        all.push((format!("rows used again, {look}"), Case { rules: vec![format!(".n {{ {look} }}")], items, first: vec![0], steps: vec![vec![Op::Row(1, 0), Op::Row(3, 1), Op::Row(5, 2)], vec![Op::Row(1, 3), Op::Text(2, " other ".into()), Op::Class(1, "row n".into())], vec![Op::Row(3, 4), Op::Class(1, "row".into()), Op::Class(3, "row n".into())]], ..Default::default() }));
    }
    all
}
/// Usual pages with a container query, for the browser. Seeds from 2,000,000 on.
fn cards() -> Vec<(String, Case)> {
    let mut all = vec![];
    let none = usize::MAX;
    let item = |kind, leaf, parent, classes: &str, text: &str| Item { kind, leaf, parent, classes: classes.into(), style: None, text: text.into(), born: true };
    let base = "body { margin: 0; font: 10px/20px \"Liberation Mono\" } .b, .p { display: block } .i { display: inline } .half { width: 160px } .row { display: flex }";
    for look in ["color: red", "font-size: 20px", "display: none", "text-transform: uppercase", "display: block", "white-space: nowrap", "font-weight: 700", "display: inline-block; width: 90px"] { for query in ["min-width: 150px", "min-width: 250px", "max-width: 200px", "max-width: 300px"] { for half in [false, true] {
        let (b, p) = (Kind::Boxy, Kind::Plain);
        let h = if half { " half" } else { "" };
        let long = "one two three four five six seven eight";
        let mut shapes: Vec<(&str, &str, Vec<Item>)> = vec![];
        for (name, class) in [("card: its title", "title"), ("card: its text", "desc"), ("card: a part of its text", "part"), ("card: its foot", "meta")] {
            shapes.push((name, class, vec![item(b, false, none, "b page", ""), item(b, false, 0, &format!("b cq{h}"), ""), item(p, true, 1, "p title", "The title of a card"), item(p, false, 1, "p desc", ""), item(Kind::Run, true, 3, "", "Some words "), item(p, false, 3, "i part", ""), item(Kind::Run, true, 5, "", "and a link"), item(Kind::Run, true, 3, "", " after it"), item(b, false, 1, "b meta", ""), item(Kind::Run, true, 8, "", "12 comments")]));
        }
        for (name, class) in [("list: the title of a row", "title"), ("list: a part of a row", "part")] {
            let mut v = vec![item(b, false, none, "b page", ""), item(b, false, 0, &format!("b cq{h}"), "")];
            for k in 0..3 { let row = v.len(); v.push(item(b, false, 1, "b", "")); v.push(item(p, true, row, "p title", ["First", "The second row", long][k])); let l = v.len(); v.push(item(p, false, row, "p", "")); v.push(item(Kind::Run, true, l, "", "by ")); let q = v.len(); v.push(item(p, false, l, "i part", "")); v.push(item(Kind::Run, true, q, "", "somebody")); }
            shapes.push((name, class, v));
        }
        { let mut v = vec![item(b, false, none, "b page", ""), item(b, false, 0, &format!("b{h}"), "")]; for k in 0..3 { let row = v.len(); v.push(item(b, false, 1, "b cq", "")); v.push(item(p, true, row, "p title", ["First", "The second row", long][k])); } shapes.push(("each row is a container", "title", v)); }
        shapes.push(("the page is the container", "title", vec![item(b, false, none, &format!("b page cq{h}"), ""), item(p, true, 0, "p title", "The title of a page"), item(b, false, 0, "b", ""), item(p, true, 2, "p title", long)]));
        for (name, class) in [("heading is the container: a part", "part"), ("heading is the container: a deep part", "deep")] {
            shapes.push((name, class, vec![item(b, false, none, "b page", ""), item(p, false, 0, &format!("p title cq{h}"), ""), item(Kind::Run, true, 1, "", "A title "), item(p, false, 1, "i part", ""), item(Kind::Run, true, 3, "", "with a part "), item(p, false, 3, "i deep", ""), item(Kind::Run, true, 5, "", "and more words"), item(Kind::Run, true, 1, "", " after it"), item(p, true, 0, "p", "under it")]));
        }
        shapes.push(("heading without parts is the container", "title", vec![item(b, false, none, "b page", ""), item(p, true, 0, &format!("p title cq{h}"), long)]));
        shapes.push(("heading and its card are containers", "part", vec![item(b, false, none, "b page", ""), item(b, false, 0, &format!("b cq{h}"), ""), item(p, false, 1, "p title cq", ""), item(Kind::Run, true, 2, "", "A title "), item(p, false, 2, "i part", ""), item(Kind::Run, true, 4, "", "with a part of it")]));
        shapes.push(("a part is the container", "deep", vec![item(b, false, none, "b page", ""), item(p, false, 0, "p title", ""), item(Kind::Run, true, 1, "", "A title "), item(p, false, 1, "i cq", ""), item(Kind::Run, true, 3, "", "with "), item(p, false, 3, "i deep", ""), item(Kind::Run, true, 5, "", "a deep part")]));
        for (name, class, items) in shapes { for wide in [false, true] {
            all.push((format!("{name} | {look} | {query} | half {half} | then wider {wide}"), Case { rules: vec![FRAMES.into(), base.into(), format!(".cq {{ container-type: inline-size }} @container ({query}) {{ .{class} {{ {look} }} }}")], items: items.clone(), first: vec![0, 1, 2], steps: if wide { vec![vec![Op::Width(240.)], vec![Op::Width(600.)]] } else { vec![] }, ..Default::default() }));
        } }
    } } }
    // A container that is a box in a line, or is not any more: each kind of condition.
    for query in ["(min-width: 0px)", "(min-width: 150px)", "(max-width: 200px)", "(max-width: 9999px)", "(width >= 0px)", "(min-height: 0px)", "(max-height: 9999px)", "(orientation: landscape)", "not (min-width: 150px)", "not (max-width: 200px)", "not (min-height: 1px)", "(min-width: 0px) and (max-width: 9999px)", "(min-width: 150px) or (max-width: 150px)", "not ((max-width: 200px) and (min-width: 1px))", "n (min-width: 0px)", "n (max-width: 200px)", "n not (min-width: 150px)", "o (min-width: 150px)", "o (max-width: 200px)", "n"] {
        for look in ["color: red", "display: none", "font-size: 20px", "text-transform: uppercase"] { for (around, css) in [("no container around", ""), ("a container around", ".o { container-type: inline-size }"), ("a container with a name around", ".o { container: o / inline-size }"), ("a container with the same name around", ".o { container: n / inline-size }")] {
            for (kind, text) in [("inline-size", false), ("size", false), ("inline-size", true)] { for (way, from, to) in [("stays inline", "q", "q"), ("inline to block", "q", "q k"), ("block to inline", "q k", "q"), ("inline to inline-block", "q", "q j"), ("inline-block to inline", "q j", "q")] {
                if kind == "size" && way != "stays inline" { continue; }
                // `text`: the box around is a text element too.
                let items = vec![item(Kind::Boxy, false, none, "b page", ""), item(if text { Kind::Plain } else { Kind::Boxy }, false, 0, if text { "p o" } else { "b o" }, ""), item(Kind::Plain, false, if text { 1 } else { 1 }, "p", ""), item(Kind::Run, true, 2, "", "A title "), item(Kind::Plain, false, 2, &format!("i {from}"), ""), item(Kind::Run, true, 4, "", "with "), item(Kind::Plain, false, 4, "i t", ""), item(Kind::Run, true, 6, "", "a deep part")];
                let css = format!(".i.k {{ display: block }} .i.j {{ display: inline-block }} .q {{ container: n / {kind} }} {css} @container {query} {{ .t {{ {look} }} }}");
                all.push((format!("inline: {way} | {look} | {query} | {around} | {kind}, a text around {text}"), Case { rules: vec![FRAMES.into(), base.into(), css], items, first: vec![0, 1, 2], steps: if from == to { vec![] } else { vec![vec![Op::Class(4, format!("i {to}"))]] }, ..Default::default() }));
            } }
        } }
    }
    all
}
const CARDS: u64 = 2_000_000;
const AIMED: u64 = 1_000_000;
fn case(seed: u64, list: &[(String, Case)], web: bool) -> Case { if seed >= CARDS { CARD.with(|c| c[(seed - CARDS) as usize].1.clone()) } else if seed >= AIMED { list[(seed - AIMED) as usize].1.clone() } else if seed >= 800_000 { nested(seed) } else { generate(seed, web) } }
thread_local! { static CARD: Vec<(String, Case)> = cards(); }

#[test]
fn rv_seq() {
    let env = |name: &str, or: u64| std::env::var(name).ok().and_then(|v| v.parse().ok()).unwrap_or(or);
    let mode = std::env::var("RV_MODE").unwrap_or_default();
    if mode != "list" { std::panic::set_hook(Box::new(|_| {})); }
    let list = aimed();
    let go = |seed: u64, out: &HashSet<String>| { let c = case(seed, &list, false); catch_unwind(AssertUnwindSafe(|| unsafe { run(&c, out, None, None) })).map_or_else(|_| "panic".to_owned(), |l| l.join("|")) };
    let parse = |s: &str| s.split([',', '\n']).filter(|x| !x.is_empty() && *x != "-").map(str::to_owned).collect::<HashSet<_>>();
    match mode.as_str() {
        "file" => {
            let (from, n) = (env("RV_FROM", 0), env("RV_SEEDS", 100));
            let n = if from >= CARDS { n.min((CARDS + CARD.with(|c| c.len()) as u64).saturating_sub(from)) } else if from >= AIMED { n.min((AIMED + list.len() as u64).saturating_sub(from)) } else { n };
            let mut text = String::new();
            for seed in from..from + n { text += &format!("{seed}|{}\n", go(seed, &HashSet::new())); }
            std::fs::write(std::env::var("RV_OUT").unwrap(), text).unwrap();
        }
        "shape" => { let c = case(env("RV_FROM", 0), &list, false); println!("SHAPE {} {} {} {}", c.rules.len(), c.items.len(), c.baked, c.steps.iter().map(|s| s.len().to_string()).collect::<Vec<_>>().join(",")); }
        "cards" => { let t: String = CARD.with(|c| c.iter().enumerate().map(|(i, x)| format!("{}|{}\n", CARDS + i as u64, x.0)).collect()); std::fs::write(std::env::var("RV_OUT").unwrap(), t).unwrap(); }
        "names" => { let t: String = list.iter().enumerate().map(|(i, x)| format!("{}|{}\n", AIMED + i as u64, x.0)).collect(); std::fs::write(std::env::var("RV_OUT").unwrap(), t).unwrap(); }
        "serve" => for line in std::io::stdin().lock().lines() {
            let line = line.unwrap(); let (seed, out) = line.split_once(' ').unwrap(); let seed: u64 = seed.parse().unwrap();
            if out == "shape" { let c = case(seed, &list, false); println!("ANSWER {} {} {} {}", c.rules.len(), c.items.len(), c.baked, c.steps.iter().map(|s| s.len().to_string()).collect::<Vec<_>>().join(",")); }
            else { println!("ANSWER {}", go(seed, &parse(out))); }
        },
        "list" => for line in std::fs::read_to_string(std::env::var("RV_IN").unwrap()).unwrap().lines() {
            let (seed, out) = line.split_once(' ').unwrap(); let seed: u64 = seed.parse().unwrap();
            let c = case(seed, &list, false); let mut words = vec![];
            println!("==== {seed} without {out} {}", if (AIMED..CARDS).contains(&seed) { list[(seed - AIMED) as usize].0.as_str() } else { "" });
            let r = catch_unwind(AssertUnwindSafe(|| unsafe { run(&c, &parse(out), Some(&mut words), None) })); if r.is_err() { println!("  panic"); }
            for w in words { println!("  {w}"); }
        },
        "web" => {
            WEB.set(true);
            TAILS.set(env("RV_TAIL", 3) as usize);
            let (from, n) = (env("RV_FROM", 0), env("RV_SEEDS", 100)); let mut text = String::new();
            let n = if from >= CARDS { n.min((CARDS + CARD.with(|c| c.len()) as u64).saturating_sub(from)) } else { n };
            for seed in from..from + n { let c = case(seed, &list, true); let mut page = String::new(); let r = catch_unwind(AssertUnwindSafe(|| unsafe { run(&c, &HashSet::new(), None, Some(&mut page)) })); text += &if r.is_ok() { format!("{{\"seed\":{seed},\"page\":{page}}}\n") } else { format!("{{\"seed\":{seed},\"panic\":true}}\n") }; }
            std::fs::write(std::env::var("RV_OUT").unwrap(), text).unwrap();
        }
        _ => println!("rv_seq: no RV_MODE, nothing ran; {} cases by hand", list.len()),
    }
}

/// Each box of some pages: RV_LIST, as 801091,801880. New pages only.
#[test]
fn rv_boxes() {
    let Ok(list) = std::env::var("RV_LIST") else { return };
    WEB.set(true); TAILS.set(1);
    for seed in list.split(',').map(|x| x.parse::<u64>().unwrap()) { unsafe {
        let mut page = String::new();
        let c = case(seed, &aimed(), true);
        println!("BOXES {seed}");
        BOXES.set(true); run(&c, &HashSet::new(), None, Some(&mut page)); BOXES.set(false);
    } }
}
thread_local! { static BOXES: Cell<bool> = const { Cell::new(false) }; }
unsafe fn boxes(live: &Live) {
    for (i, &n) in live.nodes.iter().enumerate() { if n.is_null() { continue; } let n = &*n; let t = &n.computed.inherited;
        println!("  n{i} {:?} display {} size {} weight {} ls {} ws {} frame {:?} container {:?} fonts {:?} lines {:?} text {:?}", n.kind, n.computed.display, t.font_size, t.font_weight, t.letter_spacing, t.white_space, n.applied.frame.map(|f| (f.x, f.y, f.w, f.h)), n.container_size, live.doc.host.views.get(&MockViewId(n.view as usize)).and_then(|v| v.text_runs.as_ref()).map(|r| r.runs.iter().map(|r| (r.text.clone(), r.font_family.clone(), r.font_size)).collect::<Vec<_>>()), live.doc.text_lines(live.nodes[i]), n.text); }
}
