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
use bake_core::style_keys::StyleKey;

thread_local! { static ANSWERS: Cell<Option<Vec<(usize, Vec<usize>)>>> = const { Cell::new(None) }; static LATE: Cell<bool> = const { Cell::new(false) }; static WEB: Cell<bool> = const { Cell::new(false) }; static WIDE: Cell<bool> = const { Cell::new(false) }; }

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
    Move(usize, usize, usize), Remove(usize), Insert(usize, usize, usize), Row(usize, u32), Partial, Clear(usize), On(usize, Option<&'static str>), Key(usize, StyleKey, f64, u8),
}
#[derive(Clone, Debug, Default)]
struct Case { rules: Vec<String>, items: Vec<Item>, first: Vec<usize>, bare: bool, baked: bool, steps: Vec<Vec<Op>> }
#[derive(Clone)]
struct State {
    items: Vec<Item>, live: Vec<bool>, kids: Vec<Vec<usize>>, sheets: Vec<(Option<&'static str>, String)>, size: (f32, f32), dark: bool, rtl: bool,
    dpr: f32, locale: &'static str, scale: f32, insets: f32, hover: Option<usize>, active: Option<usize>, focus: Option<usize>, rows: BTreeMap<usize, u32>, on: BTreeMap<usize, &'static str>, keys: BTreeMap<usize, Vec<(StyleKey, f64, u8)>>,
}
impl State {
    fn top(&self) -> usize { self.items.len() }
    fn on_page(&self, mut i: usize) -> bool { while i != self.top() { if !self.live[i] { return false; } i = self.items[i].parent; } true }
    fn inside(&self, mut i: usize, outer: usize) -> bool { loop { if i == outer { return true; } if i == self.top() { return false; } i = self.items[i].parent; } }
    fn holds(&self, parent: usize, child: usize) -> bool {
        let c = self.items[child].kind;
        if parent == self.top() { return c != Kind::Run; }
        let p = &self.items[parent];
        match p.kind { Kind::Boxy => true, Kind::List => c == Kind::Boxy, Kind::Plain => !p.leaf && (matches!(c, Kind::Plain | Kind::Run) || c == Kind::Boxy && WIDE.get()), _ => false }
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
    if item.kind == Kind::Field { doc.set_attr(node, "placeholder", Some(&item.text)); } else if !item.text.is_empty() || item.kind == Kind::Run && std::env::var("RV_EMPTY").is_ok() { doc.set_text(node, &item.text); }
    if item.style.is_some() { doc.set_attr(node, "style", item.style.as_deref()); }
    node
}
unsafe fn extra(doc: &mut MockDoc, s: &State, k: usize, n: *mut Node) {
    if let Some(v) = s.on.get(&k) { doc.set_attr(n, "data-on", Some(v)); }
    for &(key, v, unit) in s.keys.get(&k).into_iter().flatten() { doc.set_style(n, key, v, unit); }
}
unsafe fn fill(doc: &mut MockDoc, s: &State) -> Vec<*mut Node> {
    let mut nodes = vec![null_mut(); s.items.len()];
    unsafe fn walk(doc: &mut MockDoc, s: &State, at: usize, parent: *mut Node, nodes: &mut Vec<*mut Node>) {
        for &k in &s.kids[at] {
            let n = make(doc, &s.items[k]);
            nodes[k] = n;
            doc.insert_node(parent, n, null_mut());
            extra(doc, s, k, n);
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
            for (&k, &n) in s.kids[at].iter().zip(&own) { nodes[k] = n; bake_core::doc::Doc::retain_node(n); pair(s, k, n, nodes); } // The tree owns a restored node. The handle that JS gets takes a reference of its own (`retainNodeHandle`).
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
unsafe fn fresh(s: &State) -> Live { let mut l = build(s, false); for t in [0., 50.].into_iter().chain((1..=12).map(|k| f64::from(k) * 100000.)) { l.doc.tick_motion_and_flush(t); } l }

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
            held(live, s, *i);
            live.doc.remove_node(if p == top { root } else { live.nodes[p] }, live.nodes[*i]);
            s.kids[p].retain(|x| x != i); s.live[*i] = false; s.rows.remove(i); free(live, s, *i);
        }
        Op::On(i, v) => { if !s.on_page(*i) || s.items[*i].kind == Kind::Run { return false; } match v { Some(v) => { s.on.insert(*i, *v); } None => { s.on.remove(i); } } live.doc.set_attr(live.nodes[*i], "data-on", *v); }
        Op::Key(i, key, v, unit) => { if !s.on_page(*i) || s.items[*i].kind == Kind::Run { return false; } s.keys.entry(*i).or_default().push((*key, *v, *unit)); live.doc.set_style(live.nodes[*i], *key, *v, *unit); }
        Op::Clear(i) => {
            if !s.on_page(*i) || s.kids[*i].is_empty() { return false; }
            let all = s.kids[*i].clone();
            if all.iter().any(|&k| lost(s, k)) { let_go(live, s); }
            for &k in &all { held(live, s, k); }
            live.doc.clear_children(live.nodes[*i]);
            s.kids[*i].clear();
            for k in all { s.live[k] = false; s.rows.remove(&k); free(live, s, k); }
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
/// The last one: an a11y value without any content, or none. Counted apart (bit 64), not as wrong.
type Shown = BTreeMap<String, [String; 6]>;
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
                out.insert(path.clone(), [format!("{runs:?}"), format!("{w:?}"), format!("{:?}", v.a11y.as_ref().filter(|a| a.role != 0 || a.flags != 0 || a.heading_level != 0 || !a.label.is_empty() || !a.value.is_empty() || !a.test_id.is_empty() || !a.hint.is_empty())), format!("{:.2?}", v.frame), format!("{:?}", v.visual), if v.a11y.is_none() { "none".into() } else if *v.a11y.as_ref().unwrap() == no_a11y() { "empty".into() } else { String::new() }]);
            }
        }
        for (i, &c) in node.children.iter().enumerate() { walk(doc, c, format!("{path}/{i}"), loose, out); }
    }
    let mut out = Shown::new();
    walk(doc, doc.root, String::new(), loose, &mut out);
    out
}
thread_local! { /* The calls of each step of the last case by kind, and whether they are asked for. */ static KINDS: std::cell::RefCell<Vec<String>> = const { std::cell::RefCell::new(vec![]) }; static LAST: std::cell::RefCell<BTreeMap<String, String>> = const { std::cell::RefCell::new(BTreeMap::new()) }; static COUNTS: bool = std::env::var("RV_KINDS").is_ok(); }
/// The calls of a step by kind. One to a view that is not on the page has a name of its own.
unsafe fn kinds(doc: &MockDoc) -> String {
    unsafe fn walk(n: *mut Node, on: bool, out: &mut HashSet<String>) { let on = on && ((*n).is_root || (*n).view_attached); if on && !(*n).view.is_null() { out.insert(format!("{:?}", MockViewId((*n).view as usize))); } for &c in &(*n).children { walk(c, on, out); } }
    let mut seen = HashSet::new(); walk(doc.root, true, &mut seen);
    let mut out: BTreeMap<String, usize> = BTreeMap::new();
    for c in &doc.host.calls { let t = format!("{c:?}"); let name = t.split([' ', '{', '(']).next().unwrap(); let view = t.split("view: ").nth(1).and_then(|v| v.split_inclusive(')').next()).unwrap_or(""); let off = matches!(name, "SetA11y" | "SetText" | "SetVisual" | "SetFrame") && !seen.contains(view); 
        // The value that the host has already.
        // A box is drawn by its visual and by the words of its drawing, which are not in the call.
        let drawn = if name == "SetVisual" { doc.host.paint.iter().find(|(v, _)| format!("{v:?}") == view).map_or(0, |(_, w)| hash(w)) } else { 0 };
        let t = format!("{t}{drawn}");
        let same = matches!(name, "SetA11y" | "SetText" | "SetVisual" | "SetFrame") && LAST.with_borrow_mut(|l| l.insert(format!("{name}{view}"), t.clone())).is_some_and(|old| old == t);
        *out.entry(format!("{name}{}{}", if off { "-off" } else { "" }, if same { "-same" } else { "" })).or_default() += 1; }
    out.iter().map(|(k, n)| format!("{k}:{n}")).collect::<Vec<_>>().join(" ")
}
fn hash(x: &impl Hash) -> u32 { let mut h = std::collections::hash_map::DefaultHasher::new(); x.hash(&mut h); h.finish() as u32 }
fn wrong(now: &Shown, new: &Shown) -> Vec<(String, u8)> {
    let mut out = vec![];
    for path in now.keys().chain(new.keys().filter(|k| !now.contains_key(*k))) {
        let bits = match (now.get(path), new.get(path)) { (Some(a), Some(b)) => (0..5usize).fold(0u8, |m, k| m | (u8::from(a[k] != b[k]) << k)) | (u8::from(a[5] != b[5] && !a[5].is_empty() && !b[5].is_empty()) << 6), _ => 32 };
        if bits != 0 { out.push((path.clone(), bits)); }
    }
    out
}
fn sent(doc: &MockDoc) -> usize { doc.host.calls.iter().filter(|c| matches!(c, HostCall::SetText { .. })).count() }

const TAIL: [&str; 3] = ["same", "height", "safe area"];
/// Runs a case. Each step gives `sent,calls,texts,hash of the new page,hash of the host,wrong paths with their bits`.
unsafe fn run(c: &Case, out: &HashSet<String>, words: Option<&mut Vec<String>>, web: Option<&mut String>) -> Vec<String> {
    LATE.set(false); KINDS.with_borrow_mut(Vec::clear); LAST.with_borrow_mut(BTreeMap::clear);
    let n = c.items.len();
    let mut items = c.items.clone();
    let gone: Vec<bool> = (0..n).map(|i| { let mut i = i; loop { if out.contains(&format!("i{i}")) { return true; } if i >= n || c.items[i].parent >= n { return false; } i = c.items[i].parent; } }).collect();
    let live_now: Vec<bool> = (0..n).map(|i| items[i].born && !gone[i]).collect();
    let mut kids = vec![vec![]; n + 1];
    for i in 0..n { items[i].parent = items[i].parent.min(n); if live_now[i] { kids[items[i].parent].push(i); } }
    let css = joined(&c.rules, &c.first, out);
    let baked = c.baked && !out.contains("b");
    let mut s = State { items, live: live_now, kids, sheets: if c.bare || css.is_empty() { vec![] } else { vec![(if baked { None } else { Some("app.css") }, css)] }, size: (320., 480.), dark: false, rtl: false, dpr: 1., locale: "en", scale: 1., insets: 0., hover: None, active: None, focus: None, rows: BTreeMap::new(), on: BTreeMap::new(), keys: BTreeMap::new() };
    let mut live = build(&s, baked);
    let mut clock = 0.;
    let mut lines = vec![];
    let mut log = vec![];
    let mut settle = |live: &mut Live, half: bool| {
        live.doc.tick_motion_and_flush(clock);
        live.doc.tick_motion_and_flush(clock + 50.);
        clock += if half { 60. } else { 100000. };
        if !half { for _ in 0..12 { live.doc.tick_motion_and_flush(clock); clock += 100000.; } }
    };
    settle(&mut live, false);
    let mut judge = |live: &mut Live, s: &State, name: &str, done: String| {
        let (count, calls) = (sent(&live.doc), live.doc.host.calls.len());
        if COUNTS.with(|c| *c) { KINDS.with_borrow_mut(|k| k.push(kinds(&live.doc))); }
        let told: String = if std::env::var("RV_CALLS").is_ok() { live.doc.host.calls.iter().map(|c| format!("\n      CALL {}", format!("{c:?}").chars().take(330).collect::<String>())).collect() } else { String::new() };
        let new = shown(&fresh(s).doc, baked);
        let now = shown(&live.doc, baked);
        let bad = wrong(&now, &new);
        lines.push(format!("{count},{calls},{},{:08x},{:08x},{}", now.len(), hash(&new), hash(&now), bad.iter().map(|(p, b)| format!("{p}:{b}")).collect::<Vec<_>>().join(" ")));
        let mut why = String::new();
        for (p, bits) in &bad { for k in 0..5 { if *bits & (1u8 << k) != 0 { why += &format!("\n      {p} {}: host {} | new page {}", PARTS[k], now[p][k], new[p][k]); } } if *bits & 64 != 0 { why += "\n      (empty a11y against none)"; } if *bits == 32 { why += &format!("\n      {p} is {}", if now.contains_key(p) { format!("on the host only {:?}", now[p]) } else { format!("on the new page only {:?}", new[p]) }); } }
        log.push(format!("{name}: {done} -> sent {count} calls {calls}{told}{}", if why.is_empty() { " right".into() } else { format!(" WRONG{why}") }));
        if std::env::var("RV_NEW").is_ok() { for (p, v) in &new { log.push(format!("    NEW {p} {v:?}")); } }
        if std::env::var("RV_TREE").is_ok() { log.push(format!("    live {}", boxes(live, &s))); let new = fresh(&s); log.push(format!("    new  {}", boxes(&new, &s))); }
    };
    judge(&mut live, &s, "first", String::new());
    let mut open = String::new();
    for (k, ops) in c.steps.iter().enumerate() {
        live.doc.host.calls.clear();
        let mut half = false;
        for (j, op) in ops.iter().enumerate() {
            if out.contains(&format!("o{k}.{j}")) { continue; }
            if !LATELY.with(|l| *l) { ask(&live, &s); } /*A*/ let did = act(c, out, &mut live, &mut s, op); ask(&live, &s); /*B*/ tell(&live, &s, &format!("step {k} after op {j} {op:?}"), false); if did { half |= matches!(op, Op::Partial); open += &format!("{op:?}; "); }
        }
        if out.contains(&format!("c{k}")) { lines_skip(&mut open); continue; }
        live.doc.commit(s.size.0, s.size.1);
        settle(&mut live, half);
        if half { if COUNTS.with(|c| *c) { kinds(&live.doc); } open += "(half of a transition) "; continue; }
        ask(&live, &s); /*C*/ tell(&live, &s, &format!("step {k} committed"), true);
        judge(&mut live, &s, &format!("step {k}"), std::mem::take(&mut open));
    }
    for (k, name) in TAIL.iter().enumerate() {
        if out.contains(&format!("t{k}")) { continue; }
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
    LAYOUTS.set(live.doc.layout_runs);
    if let Some(web) = web { *web = page(&live, &s); }
    lines
}
thread_local! { /* How many layouts the page of the last case ran. */ static LAYOUTS: std::cell::Cell<u64> = const { std::cell::Cell::new(0) }; }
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
/// The pointer and the focus as a browser has them. A run is no element there, so the pointer is on the one around it.
/// As the tool gave them before: a run has no element in the page, so its state reached nothing there.
fn raw_states(s: &State) -> [i64; 3] { [s.hover, s.active, s.focus].map(|o| o.map_or(-1, |i| i as i64)) }
fn seen_states(s: &State) -> [i64; 3] {
    let run = |i: usize| s.items[i].kind == Kind::Run;
    let pointer = |o: Option<usize>| o.map_or(-1, |i| if run(i) { s.items[i].parent as i64 } else { i as i64 });
    [pointer(s.hover), pointer(s.active), s.focus.filter(|&i| !run(i)).map_or(-1, |i| i as i64)]
}
fn no_a11y() -> bake_host::OwnedA11y {
    bake_host::OwnedA11y { role: 0, heading_level: 0, flags: 0, label: String::new(), value: String::new(), test_id: String::new(), hint: String::new() }
}
/// Each box: display, the size that a container query sees, its place, whether its view is on the screen, its marks.
unsafe fn boxes(live: &Live, s: &State) -> String {
    (0..s.items.len()).filter(|&i| !live.nodes[i].is_null() && s.on_page(i)).map(|i| { let n = &*live.nodes[i]; format!("{i}:d{}{} c{:?} {:?}{}{}", n.computed.display, if n.computed.position == 0 { "" } else { "p" }, n.container_size, n.applied.frame.map(|f| (f.x, f.y, f.w, f.h)), if n.view_attached { "" } else { " off" }, if n.dirty == 0 { String::new() } else { format!(" m{:x}", n.dirty) }) }).collect::<Vec<_>>().join(" | ")
}
/// What the views of `n` and of everything inside it draw.
unsafe fn drawn(live: &Live, n: *const bake_core::node::Node, out: &mut Vec<String>) { drawn_in(live, n, 1., true, out) }
/// As `drawn`, with the opacity of the views inside the first one in the color, as the Chromium side counts it.
unsafe fn drawn_in(live: &Live, n: *const bake_core::node::Node, dim: f32, first: bool, out: &mut Vec<String>) {
    if (*n).computed.display == 3 { return; }
    let mut dim = dim;
    if (*n).view_attached && let Some(v) = live.doc.host.views.get(&MockViewId((*n).view as usize)) {
        if !first { dim *= v.opacity_direct.or(v.visual.as_ref().map(|v| v.opacity)).unwrap_or(1.); }
        if let Some(runs) = v.text_runs.as_ref() { out.extend(runs.runs.iter().map(|r| { let alpha = ((r.argb >> 24) as f32 * dim).round() as u32; format!("[{},\"{:08x}\",{}]", quote(&r.text), (r.argb & 0xff_ffff) | alpha << 24, r.font_size) })); }
    }
    for &c in &(*n).children { drawn_in(live, c, dim, false, out); }
}
unsafe fn owners(live: &Live, s: &State) -> String {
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
        let Some(runs) = view.filter(|_| on).and_then(|v| v.text_runs.as_ref()) else { out.push(format!("{{\"id\":{owner},\"on\":false,\"all\":[{all}]}}")); continue };
        let high = n.applied.frame.map_or(0., |f| f.h);
        out.push(format!("{{\"id\":{owner},\"on\":true,\"all\":[{all}],\"high\":{high},\"runs\":[{}]}}", runs.runs.iter().map(|r| format!("[{},\"{:08x}\",{}]", quote(&r.text), r.argb, r.font_size)).collect::<Vec<_>>().join(",")));
    }
    format!("[{}]", out.join(","))
}
unsafe fn page(live: &Live, s: &State) -> String {
    let css = s.sheets.iter().map(|x| quote(&x.1)).collect::<Vec<_>>().join(",");
    if let Some(answers) = ANSWERS.take() {
        // The same page with the answers that Chromium gave, as plain rules.
        let mut f = s.clone(); let mut nth = 0;
        for (_, css) in &mut f.sheets { let mut new = String::new(); let mut rest = css.as_str();
            while let Some(i) = rest.find("@container") { new += &rest[..i]; rest = &rest[i..]; let open = rest.find('{').unwrap(); let (mut depth, mut end) = (0, 0);
                for (j, c) in rest.char_indices() { match c { '{' => depth += 1, '}' => { depth -= 1; if depth == 0 { end = j; break; } } _ => {} } }
                let inner = rest[open + 1..end].trim(); let (sel, decl) = inner.split_once('{').unwrap(); let at = sel.rfind(".c").unwrap_or_else(|| panic!("no class in {sel}"));
                new += &format!("{}.m{nth}{} {{{decl}", &sel[..at], &sel[at + 3..]); nth += 1; rest = &rest[end + 1..]; }
            new += rest; *css = new; }
        for (i, rules) in answers { for r in rules { f.items[i].classes += &format!(" m{r}"); } }
        let less = std::env::var("RV_DROP").ok().map(|d| { let mut l = s.clone(); for (_, css) in &mut l.sheets { *css = css.replace(&d, ""); } l }); let s = less.as_ref().unwrap_or(s); let (page, flat) = (fresh(s), fresh(&f));
        let (st, raw) = (seen_states(s), raw_states(s)); return format!("{{\"state\":{st:?},\"rawState\":{raw:?},\"css\":[{}],\"html\":{},\"w\":{},\"h\":{},\"dark\":{},\"insets\":{},\"dpr\":{},\"rtl\":{},\"scale\":{},\"locale\":{},\"fresh\":{},\"flat\":{},\"boxes\":{},\"flatBoxes\":{}}}", f.sheets.iter().map(|x| quote(&x.1)).collect::<Vec<_>>().join(","), quote(&html(&f, f.top())), s.size.0, s.size.1, s.dark, s.insets, s.dpr, s.rtl, s.scale, quote(s.locale), owners(&page, s), owners(&flat, s), quote(&boxes(&page, s)), quote(&boxes(&flat, s)));
    }
    let (st, raw) = (seen_states(s), raw_states(s)); let new = fresh(s);
    format!("{{\"state\":{st:?},\"rawState\":{raw:?},\"css\":[{css}],\"html\":{},\"w\":{},\"h\":{},\"dark\":{},\"insets\":{},\"dpr\":{},\"rtl\":{},\"scale\":{},\"locale\":{},\"live\":{},\"fresh\":{},\"boxes\":{}}}", quote(&html(s, s.top())), s.size.0, s.size.1, s.dark, s.insets, s.dpr, s.rtl, s.scale, quote(s.locale), owners(live, s), owners(&new, s), quote(&boxes(&new, s)))
}

thread_local! { static LATELY: bool = std::env::var("RV_LATE").is_ok(); static OFFS: bool = std::env::var("RV_OFFS").is_ok(); }
/// RV_OFFS=1: the offsets of every box after each change, and after a commit against those of a new page. RV_LATE=1: nobody asked before the change.
unsafe fn tell(live: &Live, s: &State, when: &str, committed: bool) {
    if !OFFS.with(|o| *o) { return; }
    let new = committed.then(|| fresh(s));
    for i in 0..s.items.len() { if !s.on_page(i) || live.nodes[i].is_null() { continue; }
        let o = live.doc.offset_box(live.nodes[i]).offset;
        if let Some(new) = &new { let n = new.doc.offset_box(new.nodes[i]).offset; if o != n { println!("OFFBAD {when}: item {i} live {} {} {} {} | new page {} {} {} {}", o.x, o.y, o.w, o.h, n.x, n.y, n.w, n.h); } }
        println!("OFF {when}: item {i} {} {} {} {}", o.x, o.y, o.w, o.h);
    }
}
thread_local! { static ASK: bool = std::env::var("RV_ASK").is_ok(); }
/// RV_ASK=1: reads the offsets of every box, as an app can at any time.
unsafe fn ask(live: &Live, s: &State) { if ASK.with(|a| *a) { for i in 0..s.items.len() { if s.on_page(i) && !live.nodes[i].is_null() { std::hint::black_box(live.doc.offset_box(live.nodes[i])); } } } }
/// Each node on the page has two owners: the tree and the one handle of the app. `free` gives up the handle, once.
unsafe fn held(live: &Live, s: &State, i: usize) { assert_eq!((*live.nodes[i]).refs.load(std::sync::atomic::Ordering::Relaxed), 2, "SETUP: owners of item {i}"); for &k in &s.kids[i] { held(live, s, k); } }
/// RV_ASK=1: the app lets a removed part go, with what is in it, and the document frees it at once.
unsafe fn free(live: &mut Live, s: &State, i: usize) { if ASK.with(|a| *a) { fn walk(s: &State, i: usize, out: &mut Vec<usize>) { for &k in &s.kids[i] { walk(s, k, out); } out.push(i); } let mut all = vec![]; walk(s, i, &mut all); for k in all { if !live.nodes[k].is_null() { bake_core::doc::Doc::release_node_async(live.nodes[k]); } } live.doc.drain_release_queue(); } }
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

/// From this seed on, most rules are for a text in a text that is a container itself.
const NESTED: u64 = 900_000;
fn nested_rule(r: &mut Rng) -> String {
    match r.to(10) {
        0..=4 => {
            let mut d = String::new(); for _ in 0..1 + r.to(2) { d += r.of(DECLS); d += "; "; }
            let q = r.of(&["(min-width: 150px)", "(min-width: 150px)", "(max-width: 200px)", "(min-width: 260px)", "not (min-width: 150px)", "(width >= 0px)"]);
            format!(".c{} {{ container-type: {} }} @container {q} {{ .c{} {{ {d}}} }}", r.to(5), r.of(&["inline-size", "inline-size", "inline-size", "size"]), r.to(8))
        }
        5 | 6 => format!(".c{} {{ display: {} }}", r.to(8), r.of(&["grid", "grid", "flex", "block", "inline-block", "inline-block; width: 200px", "contents", "inline", "none"])),
        _ => rule(r, false),
    }
}
fn generate(seed: u64, web: bool) -> Case {
    let nested = !web && seed >= NESTED;
    let mut rng = Rng(seed.wrapping_mul(0x2545F4914F6CDD1D) ^ 0x1728);
    let r = &mut rng;
    let mut c = Case { baked: !web && r.one(35), bare: !web && r.one(4), ..Default::default() };
    c.rules.push(FRAMES.into());
    if web { c.rules.push("body { margin: 0; font: 10px/20px \"Liberation Mono\" } .b, .p { display: block } .i { display: inline }".into()); }
    let pool = 8 + r.to(10);
    for _ in 0..pool { let x = if nested { nested_rule(r) } else { rule(r, web) }; c.rules.push(x); }
    let fixed = if web { 2 } else { 1 };
    let pick = |r: &mut Rng| { let mut v: Vec<usize> = (0..fixed).collect(); for i in fixed..fixed + pool { if r.one(45) { v.push(i); } } v };
    c.first = pick(r);
    let texts = if web { WEB_TEXTS } else { TEXTS };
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
        if nested {
            let mut at = put(&mut c, r, Kind::Plain, false, page, true, false);
            for _ in 0..1 + r.to(4) { if r.one(30) { put(&mut c, r, Kind::Run, true, at, true, false); } let inner = put(&mut c, r, Kind::Plain, false, at, true, true); if r.one(25) { put(&mut c, r, Kind::Run, true, at, true, false); } at = inner; }
            put(&mut c, r, Kind::Run, true, at, true, false);
            continue;
        }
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
            let pick_op = if nested && r.one(60) { [0, 1, 2, 12, 17][r.to(5)] } else { r.to(if web { 20 } else { 30 }) };
            ops.push(match pick_op {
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
    // Rows that are used again for another entry.
    for look in ["font-family: Mono", "color: red", "display: flex; white-space: pre-line", "display: none"] {
        let mut items = vec![item(Kind::List, false, none, "", "")];
        for _ in 0..3 { let b = items.len(); items.push(item(Kind::Boxy, false, 0, "row", "")); items.push(item(Kind::Run, true, b, "", " row ")); }
        all.push((format!("rows used again, {look}"), Case { rules: vec![format!(".n {{ {look} }}")], items, first: vec![0], steps: vec![vec![Op::Row(1, 0), Op::Row(3, 1), Op::Row(5, 2)], vec![Op::Row(1, 3), Op::Text(2, " other ".into()), Op::Class(1, "row n".into())], vec![Op::Row(3, 4), Op::Class(1, "row".into()), Op::Class(3, "row n".into())]], ..Default::default() }));
    }
    all
}
const AIMED: u64 = 1_000_000;
/// RV_NOC=1: the same pages without containers. What an `@container` block holds applies always.
fn without_containers(css: &str) -> String {
    let (mut out, mut rest) = (String::new(), css);
    while let Some(at) = rest.find("@container") {
        out += &rest[..at]; rest = &rest[at..]; let open = rest.find('{').unwrap(); let (mut depth, mut end) = (0, 0);
        for (i, c) in rest.char_indices().skip(open) { match c { '{' => depth += 1, '}' => { depth -= 1; if depth == 0 { end = i; break; } } _ => {} } }
        out += &rest[open + 1..end]; rest = &rest[end + 1..];
    }
    out += rest;
    let mut all = String::new(); let mut rest = out.as_str();
    while let Some(at) = ["container-type:", "container-name:", "container:"].iter().filter_map(|w| rest.find(w)).min() { all += &rest[..at]; all += "left: auto"; let more = &rest[at..]; rest = &more[more.find([';', '}']).unwrap_or(more.len())..]; if rest.starts_with('}') { all.push(' '); } }
    all += rest; all
}
fn case(seed: u64, list: &[(String, Case)], web: bool) -> Case {
    WIDE.set(seed >= MINE);
    let mut c = if seed >= MINE { mine(seed) } else if seed >= AIMED { list[(seed - AIMED) as usize].1.clone() } else { generate(seed, web) };
    if std::env::var("RV_NOC").is_ok() {
        for r in &mut c.rules { *r = without_containers(r); }
        for i in &mut c.items { if let Some(s) = &mut i.style { *s = without_containers(s); } }
        for o in c.steps.iter_mut().flatten() { if let Op::Style(_, Some(s)) = o { *s = without_containers(s); } }
        assert!(!format!("{c:?}").contains("container-") && !format!("{c:?}").contains("@container"), "{c:?}");
    }
    c
}

// ---- The reviewer's own pages: trees of any depth, other selectors, values and texts. Seeds from 5,000,000 on, 6,000,000 on with containers.
const MINE: u64 = 5_000_000;
const MINE_BOXES: u64 = 6_000_000;
const LOOKS: &[&str] = &["display: contents", "display: contents", "display: none", "display: none", "display: none", "display: flex", "display: inline-flex", "display: grid", "display: inline-block", "display: inline", "display: block", "display: list-item", "display: table", "display: table-row", "display: table-cell", "display: flow-root", "display: inline-grid",
    "font: italic 700 18px/1.4 Mono, serif", "font-family: inherit", "font-family: initial", "font-family: unset", "font-family: Own, Thin, Mono", "font-family: \"Times\"", "font-family: Thin", "font-synthesis: style", "font-synthesis: none", "font-synthesis: weight style", "font-size: 0.8em", "font-size: larger", "font-size: 13.5px", "font-size: max(2vw, 12px)", "font-size: 2rem", "font-weight: bolder", "font-weight: 300",
    "white-space: pre", "white-space: pre-wrap", "white-space: pre-line", "white-space: break-spaces", "white-space: nowrap", "tab-size: 3", "tab-size: 8; white-space: pre-wrap", "word-break: break-all", "word-break: keep-all", "overflow-wrap: break-word", "text-transform: lowercase", "text-transform: capitalize", "text-transform: uppercase", "text-transform: none",
    "text-indent: 1em", "word-spacing: 4px", "letter-spacing: -0.5px", "letter-spacing: 0.2em", "line-height: 1", "line-height: 2.5", "line-height: normal", "text-align: justify", "text-align: end", "direction: rtl", "direction: ltr", "unicode-bidi: bidi-override; direction: rtl",
    "text-decoration: underline wavy red", "text-decoration: overline", "text-decoration: none", "text-wrap: balance", "text-wrap: balance; width: 110px", "text-wrap: nowrap", "-webkit-line-clamp: 2; display: -webkit-box; -webkit-box-orient: vertical; overflow: hidden", "text-overflow: ellipsis; overflow: hidden; white-space: nowrap; width: 70px",
    "width: 77.3px", "width: fit-content", "width: max-content", "width: min-content", "width: 33%", "max-width: 12vw", "min-width: 0; flex: 1 1 0", "height: 21px; overflow: hidden", "height: 4vh", "max-height: 10vh", "padding: 1px 3.5px", "padding: env(safe-area-inset-top) 2px 0", "margin: 0 auto", "margin: -2px 4px", "border-left: 2px solid blue", "border: 1px dashed", "border-radius: 4px; background-color: #ff08", "background-color: transparent", "background-color: var(--a, pink)",
    "color: currentColor", "color: inherit", "color: var(--a)", "color: rgb(10 20 30 / 50%)", "opacity: 0.25", "opacity: 1", "visibility: hidden", "visibility: visible", "position: absolute; left: 4px; top: 3px", "position: relative; top: 1.5px", "position: fixed; right: 0", "position: sticky; top: 0", "position: static", "transform: translateX(3px)", "z-index: -1; position: relative", "order: 2", "flex-wrap: wrap; gap: 5px", "flex-direction: column", "grid-template-columns: 1fr 2fr", "align-items: baseline", "justify-content: space-between", "float: left",
    "--a: red", "--a: #0a0", "font-variant-numeric: tabular-nums", "text-shadow: 0 1px 2px red", "pointer-events: none", "all: unset", "transition: color 100ms, letter-spacing 100ms", "transition: font-size 90ms linear", "transition: opacity 100ms, background-color 100ms", "transition: all 70ms", "animation: wide 100ms linear both", "animation: ink 100ms linear", "animation: slide 100ms linear forwards", "animation: gone 100ms linear forwards"];
const WORDS: &[&str] = &["alpha beta gamma", "  two  spaces  ", "\ttab\tin\tit", "a\r\nb", "line\n\n", "\n", " ", "", "supercalifragilisticexpialidocious", "co\u{ad}ope\u{ad}rate", "no\u{a0}break\u{a0}here", "zero\u{200b}width", "\u{1f469}\u{200d}\u{1f467} family", "\u{5e9}\u{5dc}\u{5d5}\u{5dd} abc", "abc \u{5e2}\u{5d5}\u{5dc}\u{5dd} 12", "\u{645}\u{631}\u{62d}\u{628}\u{627}", "\u{645}", "\u{62d} ", "stra\u{df}e i\u{307}", "e\u{301}t\u{e9}", "1,234.50", "don't stop-me/now", "A", "iIi", "a b c d e f g h i j k", "\u{4f60}\u{597d}\u{4e16}\u{754c}", "x\u{2028}y", "-", "tail \t", " \n lead"];
const MORE: &str = "@keyframes ink { from { color: red } to { color: blue } } @keyframes wide { from { letter-spacing: 0 } to { letter-spacing: 2px } } @keyframes slide { to { transform: translateX(9px); color: green } } @keyframes gone { to { opacity: 0; font-size: 20px } }";
fn my_rule(r: &mut Rng, boxes: bool) -> String {
    let (a, b) = (r.to(7), r.to(7));
    let mut d = String::new(); for _ in 0..1 + r.to(3) { d += r.of(LOOKS); d += "; "; }
    let who = match r.to(22) {
        0..=6 => format!(".k{a}"), 7 => format!(".k{a} .k{b}"), 8 => format!(".k{a} > .k{b}"), 9 => format!(".k{a} + *"), 10 => format!(".k{a} ~ .k{b}"), 11 => format!(".k{a}:not(.k{b})"), 12 => format!(".k{a} > :nth-child(2)"), 13 => format!(".k{a}:empty"), 14 => format!("[data-on] .k{a}"), 15 => format!(".k{a}[data-on]"), 16 => format!(".k{a} > :last-child"),
        17 => format!(".k{a}:hover .k{b}"), 18 => format!(":root, .k{a}"), 19 => format!(".k{a}:has(> .k{b})"), 20 => format!(".k{a}:focus-within"), _ => format!(".k{a}:is(.k{b}, :first-child)"),
    };
    let made = r.to(5) == 0;
    let (who, d) = if made { let c = r.of(&["\"\"", "\"> \"", "\" end\"", "attr(data-on)", "\"\u{62f}\"", "\"\\201C\"", "none", "\"a\\A b\""]); (format!("{who}::{}", r.of(&["before", "after"])), format!("content: {c}; {d}")) } else { (who, d) };
    if boxes && r.one(35) { let q = r.of(&["(min-width: 120px)", "(max-width: 200px)", "(min-width: 260px)", "not (min-width: 150px)"]); return format!(".k{a} {{ container-type: inline-size }} @container {q} {{ {who} {{ {d}}} }}"); }
    match r.to(12) {
        0 => format!("@media (min-width: 300.5px) {{ {who} {{ {d}}} }}"), 1 => format!("@media (max-width: 300px) {{ {who} {{ {d}}} }}"), 2 => format!("@media (orientation: landscape) {{ {who} {{ {d}}} }}"), 3 => format!("@media (min-height: 401px) {{ {who} {{ {d}}} }}"), 4 => format!("@media (prefers-color-scheme: dark) {{ {who} {{ {d}}} }}"), 5 => format!("@media (min-resolution: 2dppx) {{ {who} {{ {d}}} }}"),
        6 => format!("@layer low {{ {who} {{ {d}}} }}"), _ => format!("{who} {{ {d}}}"),
    }
}
fn my_classes(r: &mut Rng, base: &str) -> String { (0..r.to(4)).fold(base.to_owned(), |s, _| s + &format!(" k{}", r.to(7))) }
fn mine(seed: u64) -> Case {
    let boxes = seed >= MINE_BOXES;
    let mut rng = Rng(seed.wrapping_mul(0xD6E8FEB86659FD93) ^ 0x5EED_1728);
    let r = &mut rng;
    let mut c = Case { baked: r.one(40), bare: r.one(6), ..Default::default() };
    c.rules.push(MORE.into());
    let pool = 9 + r.to(12);
    for _ in 0..pool { let x = my_rule(r, boxes); c.rules.push(x); }
    let pick = |r: &mut Rng| { let mut v = vec![0]; for i in 1..=pool { if r.one(50) { v.push(i); } } v };
    c.first = pick(r);
    let none = usize::MAX;
    let base = |kind: Kind, r: &mut Rng| match kind { Kind::Boxy => "b", Kind::Plain => if r.one(50) { "i" } else { "p" }, Kind::Field => "f", Kind::List => "b", Kind::Run => "" };
    let put = |c: &mut Case, r: &mut Rng, kind: Kind, leaf: bool, parent: usize, born: bool| {
        let text = if leaf || kind == Kind::Field { r.of(WORDS).to_owned() } else { String::new() };
        let classes = if kind == Kind::Run { String::new() } else { let b = base(kind, r); my_classes(r, b) };
        let style = if kind != Kind::Run && r.one(12) { Some(r.of(LOOKS).to_owned()) } else { None };
        c.items.push(Item { kind, leaf, parent, classes, style, text, born }); c.items.len() - 1
    };
    let page = put(&mut c, r, Kind::Boxy, false, none, true);
    c.items[page].classes = "b page".into(); c.items[page].style = None;
    // The next one goes near the last one, so the trees are deep.
    for _ in 0..9 + r.to(14) {
        let open: Vec<usize> = (0..c.items.len()).filter(|&i| matches!(c.items[i].kind, Kind::Boxy) || c.items[i].kind == Kind::Plain && !c.items[i].leaf).collect();
        let at = if r.one(60) { *open.last().unwrap() } else { open[r.to(open.len())] };
        let in_text = c.items[at].kind == Kind::Plain;
        let (kind, leaf) = match r.to(20) { 0..=6 => (Kind::Run, true), 7..=12 => (Kind::Plain, false), 13..=15 => (Kind::Plain, true), 16 if !in_text => (Kind::Field, false), 17 if in_text && r.one(40) => (Kind::Boxy, false), _ if in_text => (Kind::Plain, false), _ => (Kind::Boxy, false) };
        put(&mut c, r, kind, leaf, at, true);
    }
    for k in 0..5 { let (kind, leaf) = [(Kind::Run, true), (Kind::Plain, true), (Kind::Plain, false), (Kind::Boxy, false), (Kind::Run, true)][k]; put(&mut c, r, kind, leaf, none, false); }
    let n = c.items.len();
    for _ in 0..3 + r.to(4) {
        let mut ops = vec![];
        for _ in 0..1 + r.to(4) {
            let i = r.to(n);
            ops.push(match r.to(40) {
                0..=4 => { let b = if i == 0 { "b page" } else { base(c.items[i].kind, r) }; Op::Class(i, my_classes(r, b)) }
                5..=8 => Op::Text(i, r.of(WORDS).into()),
                9 | 10 => Op::Style(i, if r.one(70) { Some(r.of(LOOKS).to_owned()) } else { None }),
                11..=14 => Op::Move(i, r.to(n), r.to(4)),
                15 | 16 => Op::Remove(1 + r.to(n - 1)),
                17..=19 => Op::Insert(n - 1 - r.to(5), r.to(n), r.to(4)),
                20 | 21 => Op::Clear(1 + r.to(n - 1)),
                22 | 23 => Op::On(i, if r.one(60) { Some(r.of(&["", "yes", " \u{645} "])) } else { None }),
                24 | 25 => { let v = pick(r); Op::Sheet(KEYS[r.to(3)], v) }
                26 => Op::Gone(KEYS[r.to(3)]),
                27 => { let v = pick(r); Op::Replace(v) }
                28 | 29 => Op::Width([300., 300.5, 411.43, 180., 700.][r.to(5)]),
                30 => Op::Height([400., 401., 731.4, 250.][r.to(4)]),
                31 => Op::Dpr([2.625, 1.25, 1., 2.][r.to(4)]),
                32 => Op::Insets([0., 3.3, 24.][r.to(3)]),
                33 => Op::Hover(if r.one(70) { Some(i) } else { None }),
                34 => Op::Focus(if r.one(70) { Some(i) } else { None }),
                35 => match r.to(3) { 0 => Op::Dark(r.one(50)), 1 => Op::Rtl(r.one(50)), _ => Op::Locale(r.of(&["en", "tr", "lt", "ja"])) },
                36 => Op::Scale([1., 1.3, 0.85][r.to(3)]),
                37 => Op::Late(r.one(60)),
                38 => Op::Partial,
                _ => { let p = [(StyleKey::Display, DISPLAYS[r.to(8)], 0), (StyleKey::FontSize, 17.5, 0), (StyleKey::Width, 90., 0), (StyleKey::Width, 40., 1), (StyleKey::WhiteSpace, r.to(5) as f64, 0), (StyleKey::TextTransform, r.to(4) as f64, 0), (StyleKey::LetterSpacing, 1.5, 0)][r.to(7)]; Op::Key(i, p.0, p.1, p.2) }
            });
        }
        if r.one(40) { let op = match r.to(4) { 0 => Op::Same(r.of(&["same1", "same2"])), 1 => Op::Height([400., 401., 620.][r.to(3)]), 2 => Op::Width([300., 300.5, 360.][r.to(3)]), _ => Op::Insets([0., 24.][r.to(2)]) }; let at = r.to(ops.len() + 1); ops.insert(at, op); }
        c.steps.push(ops);
    }
    c
}
const DISPLAYS: [f64; 8] = [0., 1., 2., 3., 4., 5., 6., 7.];

#[test]
fn rv_mine() {
    let env = |name: &str, or: u64| std::env::var(name).ok().and_then(|v| v.parse().ok()).unwrap_or(or);
    let mode = std::env::var("RV_MODE").unwrap_or_default();
    if mode != "list" { std::panic::set_hook(Box::new(|_| {})); }
    let list = aimed();
    let go = |seed: u64, out: &HashSet<String>| { let c = case(seed, &list, false); catch_unwind(AssertUnwindSafe(|| unsafe { run(&c, out, None, None) })).map_or_else(|_| "panic".to_owned(), |l| l.join("|")) };
    let parse = |s: &str| s.split([',', '\n']).filter(|x| !x.is_empty() && *x != "-").map(str::to_owned).collect::<HashSet<_>>();
    match mode.as_str() {
        "file" => {
            let (from, n) = (env("RV_FROM", 0), env("RV_SEEDS", 100));
            let n = if from >= MINE { n } else if from >= AIMED { n.min((AIMED + list.len() as u64).saturating_sub(from)) } else { n };
            let mut text = String::new();
            let (mut layouts, mut counted) = (String::new(), String::new());
            for seed in from..from + n { text += &format!("{seed}|{}\n", go(seed, &HashSet::new())); layouts += &format!("{seed} {}\n", LAYOUTS.get()); if COUNTS.with(|c| *c) { counted += &format!("{seed}|{}\n", KINDS.take().join("|")); } }
            if COUNTS.with(|c| *c) { std::fs::write(std::env::var("RV_OUT").unwrap() + ".kinds", counted).unwrap(); }
            let out = std::env::var("RV_OUT").unwrap(); std::fs::write(&out, text).unwrap(); if std::env::var("RV_LAYOUTS").is_ok() { std::fs::write(out + ".layouts", layouts).unwrap(); }
            /*PROBE*/
        }
        "shape" => { let c = case(env("RV_FROM", 0), &list, false); println!("SHAPE {} {} {} {}", c.rules.len(), c.items.len(), c.baked, c.steps.iter().map(|s| s.len().to_string()).collect::<Vec<_>>().join(",")); }
        "names" => { let t: String = list.iter().enumerate().map(|(i, x)| format!("{}|{}\n", AIMED + i as u64, x.0)).collect(); std::fs::write(std::env::var("RV_OUT").unwrap(), t).unwrap(); }
        "serve" => for line in std::io::stdin().lock().lines() {
            let line = line.unwrap(); let (seed, out) = line.split_once(' ').unwrap(); let seed: u64 = seed.parse().unwrap();
            if out == "shape" { let c = case(seed, &list, false); println!("ANSWER {} {} {} {}", c.rules.len(), c.items.len(), c.baked, c.steps.iter().map(|s| s.len().to_string()).collect::<Vec<_>>().join(",")); }
            else { let a = go(seed, &parse(out)); if COUNTS.with(|c| *c) { println!("ANSWER {a}\t{}", KINDS.take().join("|")); } else { println!("ANSWER {a}"); } }
        },
        "list" => for line in std::fs::read_to_string(std::env::var("RV_IN").unwrap()).unwrap().lines() {
            let (seed, out) = line.split_once(' ').unwrap(); let seed: u64 = seed.parse().unwrap();
            let c = case(seed, &list, false); let mut words = vec![];
            println!("==== {seed} without {out} {}", if seed >= AIMED && seed < MINE { list[(seed - AIMED) as usize].0.as_str() } else { "" });
            let r = catch_unwind(AssertUnwindSafe(|| unsafe { run(&c, &parse(out), Some(&mut words), None) })); if r.is_err() { println!("  panic"); }
            for w in words { println!("  {w}"); }
        },
        "answers" => {
            WEB.set(true); let mut text = String::new();
            for line in std::fs::read_to_string(std::env::var("RV_IN").unwrap()).unwrap().lines() {
                let mut words = line.split(' '); let seed: u64 = words.next().unwrap().parse().unwrap();
                ANSWERS.set(Some(words.filter(|w| !w.is_empty()).map(|w| { let (i, r) = w.split_once(':').unwrap(); (i.parse().unwrap(), r.split(',').map(|x| x.parse().unwrap()).collect()) }).collect()));
                let c = case(seed, &list, false); let mut page = String::new(); let r = catch_unwind(AssertUnwindSafe(|| unsafe { run(&c, &HashSet::new(), None, Some(&mut page)) })); ANSWERS.take();
                text += &if r.is_ok() { format!("{{\"seed\":{seed},\"page\":{page}}}\n") } else { format!("{{\"seed\":{seed},\"panic\":true}}\n") };
            }
            std::fs::write(std::env::var("RV_OUT").unwrap(), text).unwrap();
        }
        // How many random pages have a container rule, generated text, and both, at the start or in a step.
        "kinds" => { let (from, n) = (env("RV_FROM", 0), env("RV_SEEDS", 100)); let mut all = [0; 3]; for seed in from..from + n { let c = case(seed, &list, false); let t = format!("{:?} {:?}", c.rules, c.steps); let (a, b) = (t.contains("@container"), t.contains("::before") || t.contains("::after")); for (k, has) in [a, b, a && b].into_iter().enumerate() { all[k] += u32::from(has); } } println!("KINDS of {n} pages from {from}: a container rule {}, generated text {}, both {}", all[0], all[1], all[2]); }
        "web" => {
            WEB.set(true);
            let (from, n) = (env("RV_FROM", 0), env("RV_SEEDS", 100)); let mut text = String::new();
            for seed in from..from + n { let c = case(seed, &list, std::env::var("RV_ALL").is_err()); let mut page = String::new(); let r = catch_unwind(AssertUnwindSafe(|| unsafe { run(&c, &HashSet::new(), None, Some(&mut page)) })); text += &if r.is_ok() { format!("{{\"seed\":{seed},\"page\":{page}}}\n") } else { format!("{{\"seed\":{seed},\"panic\":true}}\n") }; }
            std::fs::write(std::env::var("RV_OUT").unwrap(), text).unwrap();
        }
        _ => println!("rv_seq: no RV_MODE, nothing ran; {} cases by hand", list.len()),
    }
}

/// The comparison forgives an extra empty run of an empty restored text and an a11y value without any content. It must
/// still find each real difference: a wrong value put into one of two equal pages has to be reported.
#[test]
fn rv_compare() { unsafe {
    use bake_host::OwnedA11y;
    let page = |text: &str| { let mut d = mock_doc(); let root = d.root; let p = d.create_node(Tag::Text); let r = d.create_node(Tag::Text); d.set_text(r, text); d.insert_node(p, r, null_mut()); d.insert_node(root, p, null_mut()); d.commit(320., 480.); let id = MockViewId((*p).view as usize); assert!(d.host.views[&id].text_runs.is_some(), "SETUP: the line has runs"); (d, id) };
    for text in ["", "words"] {
        for loose in [false, true] {
            let find = |what: &str, found: bool, change: &dyn Fn(&mut MockDoc, MockViewId)| { let (a, _) = page(text); let (mut b, id) = page(text); change(&mut b, id); let n = wrong(&shown(&b, loose), &shown(&a, loose)).iter().filter(|w| w.1 & 63 != 0).count(); assert_eq!(n > 0, found, "{what}, text {text:?}, loose {loose}"); };
            find("nothing", false, &|_, _| {});
            find("a hidden text", true, &|d, id| d.host.views.get_mut(&id).unwrap().a11y = Some(OwnedA11y { flags: 1, ..no_a11y() }));
            find("an empty a11y value", false, &|d, id| { let v = d.host.views.get_mut(&id).unwrap(); v.a11y = if v.a11y.is_none() { Some(no_a11y()) } else if v.a11y == Some(no_a11y()) { None } else { v.a11y.take() }; });
            find("a role", true, &|d, id| d.host.views.get_mut(&id).unwrap().a11y = Some(OwnedA11y { role: 1, ..no_a11y() }));
            find("another height", true, &|d, id| { let f = d.host.views.get_mut(&id).unwrap().frame.as_mut().unwrap(); f.h += 4.; });
            find("another width", true, &|d, id| { let f = d.host.views.get_mut(&id).unwrap().frame.as_mut().unwrap(); f.w += 1.; });
            find("another baseline inset", true, &|d, id| d.host.views.get_mut(&id).unwrap().text_runs.as_mut().unwrap().insets[0] += 1.);
            find("another colour", true, &|d, id| d.host.views.get_mut(&id).unwrap().text_runs.as_mut().unwrap().runs[0].argb ^= 1);
            find("another line height", true, &|d, id| d.host.views.get_mut(&id).unwrap().text_runs.as_mut().unwrap().runs[0].line_height += 1.);
            find("a letter more", true, &|d, id| { let t = &mut d.host.views.get_mut(&id).unwrap().text_runs.as_mut().unwrap().runs; let mut r = t[0].clone(); r.text = "x".into(); t.push(r); });
            find("an empty run more", !loose, &|d, id| { let t = &mut d.host.views.get_mut(&id).unwrap().text_runs.as_mut().unwrap().runs; let mut r = t[0].clone(); r.text.clear(); t.push(r); });
        }
    }
    for loose in [false, true] {
        let field = |h: f32| { let mut d = mock_doc(); let root = d.root; let f = d.create_node(Tag::TextInput); d.set_attr(f, "style", Some(&format!("height:{h}px;width:80px"))); d.insert_node(root, f, null_mut()); d.commit(320., 480.); shown(&d, loose) };
        println!("COMPARE an empty field is {} in the list", if field(20.).is_empty() { "NOT" } else { "" });
        assert!(wrong(&field(20.), &field(20.)).is_empty()); assert!(!wrong(&field(20.), &field(24.)).is_empty(), "the height of an empty field, loose {loose}");
    }
    println!("COMPARE finds each wrong value");
} }
