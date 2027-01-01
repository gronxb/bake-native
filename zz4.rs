//! Reviewer's probe: random changes in the middle of animations; at rest the page has to be the one of a new document.
#![allow(unsafe_op_in_unsafe_fn, dangerous_implicit_autorefs)]
mod support;
use bake_core::events::bounding_client_rect;
use bake_core::node::Node;
use bake_core::tags::Tag;
use std::collections::BTreeMap;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};
trait Ext { unsafe fn ext(&self) -> (f32, f32, bool); }
//IMPL
const W: (f32, f32) = (280., 160.);
struct R(u64);
impl R {
    fn n(&mut self, k: usize) -> usize { self.0 ^= self.0 << 13; self.0 ^= self.0 >> 7; self.0 ^= self.0 << 17; ((self.0 >> 20) % k as u64) as usize }
    fn p<T: Copy>(&mut self, a: &[T]) -> T { a[self.n(a.len())] }
    fn one(&mut self, k: usize) -> bool { self.n(k) == 0 }
}
#[derive(Clone)]
struct Kid { up: i32, text: Option<(char, usize)>, style: String, tf: String, cls: String }
#[derive(Clone)]
struct Now { css: String, kids: Vec<Kid>, hov: i32, h: f32 }
fn tf(r: &mut R) -> String {
    match r.n(9) { 0 => "translateX(0)".into(), 1 => "none".into(), 2 => format!("scale({})", r.p(&[0.5, 2., 3.])), 3 => "rotate(90deg)".into(), 4 => format!("translate({}px, {}px)", r.p(&[-300, -40, 60, 250]), r.p(&[-80, 0, 30, 150])), 5 => "translateY(100%)".into(), _ => format!("translateY({}px)", r.p(&[-90, -20, 15, 60, 100, 140, 200, 330])) }
}
fn letters(t: (char, usize)) -> String { format!("{}en letter", t.0).repeat(t.1) }
fn words(r: &mut R) -> (char, usize) { (r.p(&['t', 'T', 'd']), r.p(&[1, 1, 2, 3, 5, 9])) }
fn cls(r: &mut R, i: usize) -> String { if r.one(3) { format!("s{i}") } else { format!("s{i} a{}", r.n(8)) } }
fn start(r: &mut R) -> Now {
    let base = r.p(&["html, body, #root { height: 100%; margin: 0 }", "body { margin: 0 }", "html, body, #root { height: 100%; margin: 0 }", "html { direction: rtl } body { margin: 0 }", "html { overflow: auto } body { overflow: hidden; margin: 0; height: 120px }", "html { overflow: auto } body { overflow: auto; margin: 0; height: 130px }", "html { direction: rtl } html, body, #root { height: 100%; margin: 0 }", "html { height: 300px } body { margin: 0; transform: translateX(0) }"]);
    let mut css = String::from(base);
    for i in 0..8 {
        let (a, b) = (tf(r), tf(r));
        css += &match r.n(4) { 0 => format!(" @keyframes k{i} {{ from, to {{ transform: {a} }} }}"), 1 => format!(" @keyframes k{i} {{ 50% {{ transform: {a} }} }}"), 2 => format!(" @keyframes k{i} {{ from {{ transform: {a} }} to {{ transform: {b} }} }}"), _ => format!(" @keyframes k{i} {{ to {{ transform: {a} }} }}") };
        css += &format!(" .a{i} {{ animation: k{i} 100ms {} {} {} }}", r.p(&["linear", "ease", "steps(3)", "steps(2, start)"]), r.p(&["forwards", "forwards", ""]), r.p(&["", "", "2"]));
    }
    let n = 2 + r.n(5);
    let mut kids: Vec<Kid> = vec![];
    for i in 0..n {
        let boxes: Vec<usize> = (0..i).filter(|&k| kids[k].text.is_none()).collect();
        let up = if boxes.is_empty() || r.one(3) { -1 } else { boxes[r.n(boxes.len())] as i32 };
        let text = (i > 0 && !r.one(3)).then(|| words(r));
        let mut style = if text.is_some() { format!("font-size: 16px; line-height: 20px; width: 100px; height: {}px; flex-shrink: 0; ", r.p(&[20, 20, 40, 0])) } else { format!("flex-shrink: 0; {}{}", if r.one(2) { format!("height: {}px; ", r.p(&[10, 40, 90, 150])) } else { String::new() }, if r.one(3) { format!("width: {}px; ", r.p(&[30, 120, 400])) } else { String::new() }) };
        if r.one(4) { style += r.p(&["position: absolute; top: 120px; left: 10px; ", "position: fixed; top: 50px; left: 0; ", "overflow: hidden; ", "position: relative; top: 30px; ", "overflow: auto; ", "transform-origin: 0 0; ", "padding: 7px; ", "border: 3px solid red; "]); }
        if r.one(3) { style += "transition: transform 100ms linear; "; }
        css += &format!(" .s{i}:hover {{ transform: {} }}", tf(r));
        kids.push(Kid { up, text, style, tf: if r.one(3) { format!("transform: {}", tf(r)) } else { String::new() }, cls: cls(r, i) });
    }
    Now { css, kids, hov: -1, h: W.1 }
}
unsafe fn make(s: &Now) -> (Box<MockDoc>, Vec<*mut Node>) {
    let mut d = mock_doc();
    d.load_stylesheet(&s.css);
    let mut n: Vec<*mut Node> = vec![];
    for k in &s.kids {
        let node = d.create_node(if k.text.is_some() { Tag::Text } else { Tag::View });
        d.set_class_list(node, &k.cls);
        d.set_attr(node, "style", Some(&format!("{}{}", k.style, k.tf)));
        if let Some(t) = k.text { d.set_text(node, &letters(t)); }
        d.insert_node(if k.up < 0 { d.root } else { n[k.up as usize] }, node, null_mut());
        n.push(node);
    }
    if s.hov >= 0 { d.input.set_hover(n[s.hov as usize]); }
    (d, n)
}
unsafe fn rest(d: &mut MockDoc, t: &mut f64, h: f32) { d.commit(W.0, h); for dt in [0., 50., 60., 100., 110.] { *t += dt; d.tick_motion_and_flush(*t); } }
type Seen = (Vec<f32>, Vec<f32>);
unsafe fn seen(d: &mut MockDoc, n: &[*mut Node]) -> Seen {
    let root = d.root;
    let e = d.ext();
    d.scroll_to(root, 0., 0., false);
    let boxes = n.iter().flat_map(|&n| { let b = bounding_client_rect(n); [b.x, b.y, b.w, b.h] }).collect();
    let dir = if (*root).computed.inherited.direction == 1 { -1. } else { 1. };
    d.scroll_to(root, dir * 9999., 9999., false);
    let l = d.scroll_from_start(root, ((*root).scroll_x, (*root).scroll_y));
    d.scroll_to(root, 0., 0., false);
    (vec![e.0, e.1, l.0, l.1, d.host.page_heights.last().copied().unwrap_or(0.)], boxes)
}
#[test]
fn rest_is_a_new_document() {
    let cases: u64 = std::env::var("N").ok().and_then(|n| n.parse().ok()).unwrap_or(6000);
    let out: Vec<(Vec<String>, BTreeMap<&str, usize>)> = std::thread::scope(|s| { let hs: Vec<_> = (0..4u64).map(|w| s.spawn(move || unsafe {
        let (mut bad, mut saw) = (vec![], BTreeMap::new());
        for case in (w..cases).step_by(4) {
            let mut r = R(0x51ed_270b_90fc_a1d3 ^ (case + 1).wrapping_mul(0xff51_afd7_ed55_8ccd));
            let mut now = start(&mut r);
            let (mut d, n) = make(&now);
            let mut t = 0.;
            d.commit(W.0, now.h);
            let mut log = vec![];
            for _ in 0..3 {
                for _ in 0..1 + r.n(7) {
                    let i = r.n(n.len());
                    let op = r.n(10);
                    let runs = d.layout_runs;
                    match op {
                        0..=2 => { let texts: Vec<usize> = (0..n.len()).filter(|&k| now.kids[k].text.is_some()).collect(); if texts.is_empty() { continue; } let i = texts[r.n(texts.len())]; let v = words(&mut r); now.kids[i].text = Some(v); d.set_text(n[i], &letters(v)); log.push(format!("text {i} {v:?}")); }
                        3 => { now.kids[i].cls = cls(&mut r, i); d.set_class_list(n[i], &now.kids[i].cls); log.push(format!("class {i} {}", now.kids[i].cls)); }
                        4 => { now.hov = if r.one(3) { -1 } else { i as i32 }; d.input.set_hover(if now.hov < 0 { null_mut() } else { n[i] }); log.push(format!("hover {}", now.hov)); }
                        5 => { now.kids[i].tf = format!("transform: {}", tf(&mut r)); d.set_attr(n[i], "style", Some(&format!("{}{}", now.kids[i].style, now.kids[i].tf))); log.push(format!("style {i} {}", now.kids[i].tf)); }
                        6 if r.one(3) => { now.h = r.p(&[160., 200., 120.]); log.push(format!("window {}", now.h)); }
                        _ => { t += r.p(&[0., 10., 16., 34., 50., 100.]); d.tick_motion_and_flush(t); log.push(format!("tick {t}")); *saw.entry("frames").or_insert(0) += 1; continue; }
                    }
                    if !r.one(5) { d.commit(W.0, now.h); log.push("commit".into()); let k = match (op, d.layout_runs == runs) { (0..=2, true) => "text, no layout", (0..=2, _) => "text, layout", (_, true) => "other, no layout", _ => "other, layout" }; *saw.entry(k).or_insert(0) += 1; }
                }
                rest(&mut d, &mut t, now.h);
                let (mut f, m) = make(&now);
                let mut ft = 0.;
                rest(&mut f, &mut ft, now.h);
                let (a, b) = (seen(&mut d, &n), seen(&mut f, &m));
                *saw.entry("rests").or_insert(0) += 1;
                let same = |a: &[f32], b: &[f32]| a.iter().zip(b).all(|(a, b)| (a - b).abs() < 0.02);
                // The same page after a layout that nothing skips: says which of the two is stale.
                let force = |d: &mut MockDoc, n: &[*mut Node]| { d.commit(W.0, now.h + 7.); d.commit(W.0, now.h); unsafe { seen(d, n) } };
                let (fa, fb) = (force(&mut d, &n), force(&mut f, &m));
                let lim = |s: &Seen| s.0[..4].to_vec();
                for (k, x, y) in [("STALE after changes", &a, &fa), ("STALE new document", &b, &fb)] { if !same(&lim(x), &lim(y)) { *saw.entry(k).or_insert(0) += 1; } }
                if !same(&lim(&fa), &lim(&fb)) { *saw.entry("UNLIKE after a layout").or_insert(0) += 1; }
                if !same(&lim(&a), &lim(&b)) || !same(&lim(&a), &lim(&fa)) || !same(&lim(&b), &lim(&fb)) || !same(&a.1, &b.1) {
                    bad.push(format!("BAD {case} {} | is {:?} new {:?} forced {:?} {:?} | boxes {} | {} | {:?} | {}", if same(&lim(&a), &lim(&b)) && same(&lim(&a), &lim(&fa)) && same(&lim(&b), &lim(&fb)) { "boxes" } else { "page" }, a.0, b.0, lim(&fa), lim(&fb), same(&a.1, &b.1), now.css, now.kids.iter().map(|k| format!("{} {} {:?} {}{}", k.up, k.cls, k.text, k.style, k.tf)).collect::<Vec<_>>(), log.join("; ")));
                    break;
                }
                log.push("REST".into());
            }
        }
        (bad, saw) })).collect(); hs.into_iter().map(|h| h.join().unwrap()).collect() });
    let mut saw = BTreeMap::new();
    let mut bad = vec![];
    for (b, s) in out { bad.extend(b); for (k, v) in s { *saw.entry(k).or_insert(0) += v; } }
    println!("REACHED {saw:?}");
    println!("ZZ4 {} of {cases} bad, page {}", bad.len(), bad.iter().filter(|b| b.contains(" page | ")).count());
    bad.sort_by_key(String::len);
    for b in bad.iter().take(std::env::var("SHOW").ok().and_then(|n| n.parse().ok()).unwrap_or(1)) { println!("{b}"); }
    assert!(bad.is_empty());
}
