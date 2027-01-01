//! Prints what the core gives for every mix of words, numbers, parents and directions.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, style_keys::{StyleKey, UNIT_POINT, UNIT_UNSET}, tags::Tag};
use bake_host::{HostCall, MockViewId};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};
const CSS: &str = "body{margin:0} .ltr{direction:ltr} .rtl{direction:rtl} .p{width:200px} .i{width:200px} .b{display:inline-block;width:10px;height:10px}
 .start{text-align:start} .center{text-align:center} .right{text-align:right} .end{text-align:end} .justify{text-align:justify} .left{text-align:left} .inherit{text-align:inherit} .unset{text-align:unset} .initial{text-align:initial}";
struct Page { doc: Box<MockDoc>, parent: *mut Node, kids: [*mut Node; 3], word: *mut Node, bx: *mut Node }
unsafe fn page(css: bool, pc: &str, pd: usize, oc: &str, od: Option<usize>) -> Page {
    let mut doc = mock_doc();
    if css { doc.load_stylesheet(CSS); }
    let add = |doc: &mut MockDoc, p: *mut Node, t: Tag, c: &str| { let n = doc.create_node(t); if css { doc.set_class_list(n, c); } doc.insert_node(p, n, null_mut()); n };
    let dir = ["ltr", "rtl"];
    let root = doc.root;
    let parent = add(&mut doc, root, Tag::View, &format!("p {pc} {}", dir[pd]));
    let kids = [Tag::Text, Tag::Text, Tag::TextInput].map(|t| add(&mut doc, parent, t, &format!("i {oc} {}", od.map_or("", |d| dir[d]))));
    doc.set_text(kids[0], "words");
    let word = add(&mut doc, kids[1], Tag::Text, ""); doc.set_text(word, "words");
    let bx = add(&mut doc, kids[1], Tag::Text, "b"); doc.set_text(bx, "x");
    if !css {
        doc.set_style(parent, StyleKey::Direction, pd as f64, UNIT_POINT);
        if let Some(d) = od { for k in kids { doc.set_style(k, StyleKey::Direction, d as f64, UNIT_POINT); } }
    }
    Page { doc, parent, kids, word, bx }
}
unsafe fn sent(p: &Page, k: usize) -> (u8, u8) { let r = p.doc.host.views[&MockViewId((*p.kids[k]).view as usize)].text_runs.as_ref().unwrap(); (r.text_align, r.direction) }
unsafe fn placed(p: &Page) -> &'static str {
    let (q, b, w) = (p.doc.node_rect(p.kids[1]), p.doc.node_rect(p.bx), p.doc.node_rect(p.word));
    let x0 = b.x.min(w.x) - q.x; let x1 = q.x + q.w - (b.x + b.w).max(w.x + w.w);
    if x0.abs() < 1. { "L" } else if x1.abs() < 1. { "R" } else { "C" }
}
fn nums() -> Vec<(&'static str, f64)> {
    std::env::var("NUMS").unwrap().split(',').map(|e| { let (w, n) = e.split_once('=').unwrap(); (&*Box::leak(w.to_owned().into_boxed_str()), n.parse().unwrap()) }).collect()
}
#[test]
fn dump() { unsafe {
    let nums = nums(); let mut out = String::new();
    let classes = ["", "start", "left", "center", "right", "end", "justify", "inherit", "unset", "initial"];
    for css in [true, false] { for pd in 0..2 { for od in [None, Some(0), Some(1)] {
        for pc in classes.iter().take(if css { 7 } else { 1 }) { for oc in classes.iter().take(if css { 10 } else { 1 }) {
            for ps in std::iter::once(None).chain(nums.iter().map(Some)) { for os in std::iter::once(None).chain(nums.iter().map(Some)) {
                let mut p = page(css, pc, pd, oc, od);
                if let Some((_, n)) = ps { p.doc.set_style(p.parent, StyleKey::TextAlign, *n, UNIT_POINT); }
                if let Some((_, n)) = os { for k in p.kids { p.doc.set_style(k, StyleKey::TextAlign, *n, UNIT_POINT); } }
                p.doc.commit(400., 400.);
                let raw = |k: usize| (*p.kids[k]).computed.inherited.text_align;
                let pl = if css { placed(&p) } else { "-" };
                out += &format!("S|{css}|{pd}|{}|{pc}|{oc}|{}|{}|{}|{}|{}|{}|{pl}\n", od.unwrap_or(pd), ps.map_or("", |x| x.0), os.map_or("", |x| x.0), sent(&p, 0).0, raw(0), sent(&p, 2).0, raw(2));
            } }
        } }
    } } }
    // Calls of each change of a word, on the parent and on the texts, by a style and by a class.
    for d in 0..2 { for on_parent in [true, false] { for class in [false, true] { for (a, na) in &nums { for (b, nb) in &nums {
        if class && (!classes.contains(a) || !classes.contains(b)) { continue; }
        let mut p = page(true, "", d, "", None);
        let mut more = vec![];
        for _ in 0..8 { let t = p.doc.create_node(Tag::Text); p.doc.set_text(t, "words"); p.doc.set_class_list(t, "i"); p.doc.insert_node(p.parent, t, null_mut()); more.push(t); }
        let nodes: Vec<_> = if on_parent { vec![p.parent] } else { p.kids.iter().copied().chain(more).collect() };
        let mut go = |w: &str, n: f64| { for &k in &nodes {
            if class { p.doc.set_class_list(k, &format!("{} {w}", if on_parent { format!("p {}", ["ltr", "rtl"][d]) } else { "i".into() })); } else { p.doc.set_style(k, StyleKey::TextAlign, n, UNIT_POINT); } }
            p.doc.host.calls.clear(); p.doc.commit(400., 400.);
            (p.doc.host.calls.iter().filter(|c| matches!(c, HostCall::SetText { .. })).count(), p.doc.host.calls.len()) };
        go(a, *na); let (t, all) = go(b, *nb);
        out += &format!("C|{d}|{on_parent}|{class}|{a}|{b}|{t}|{all}\n");
    } } } } }
    let _ = UNIT_UNSET;
    std::fs::write(std::env::var("OUT").unwrap(), out).unwrap();
} }
