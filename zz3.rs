//! Reviewer's probe: writes what the core says for each page and state. It asserts nothing about the values.
#![allow(unsafe_op_in_unsafe_fn, dangerous_implicit_autorefs)]
mod support;
use bake_core::events::bounding_client_rect;
use bake_core::node::Node;
use bake_core::tags::Tag;
use bake_host::HostCall;
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};
trait Ext { unsafe fn ext(&self) -> (f32, f32, bool); }
//IMPL
const W: f32 = 280.;
fn read(f: &str) -> Vec<Value> { serde_json::from_str(&std::fs::read_to_string(format!("{}/{f}.json", std::env::var("P").unwrap())).unwrap()).unwrap() }
/// The page as it is now, so that a new document can be made from it.
struct Now { css: String, style: Vec<String>, text: Vec<Option<String>>, dead: Vec<bool>, hov: i64, open: i64, h: f32 }
struct Page { d: Box<MockDoc>, n: Vec<*mut Node>, t: f64, most: [usize; 4], ends: [usize; 3], calls: [BTreeMap<String, usize>; 4] }
fn css(s: &str) -> String { s.replace("%H", ":hover") }
fn gone(c: &Value, now: &Now, i: usize) -> bool { let mut j = i as i64; while j >= 0 { if now.dead[j as usize] { return true; } j = c["kids"][j as usize][0].as_i64().unwrap(); } false }
unsafe fn make(c: &Value, now: &Now) -> Page {
    let mut d = mock_doc();
    d.set_environment(false, c["dpr"].as_f64().unwrap() as f32, false, "en");
    if let Some(s) = c["safe"].as_array() { let s: Vec<f32> = s.iter().map(|v| v.as_f64().unwrap() as f32).collect(); d.set_root_insets(s[0], s[1], s[2], s[3]); }
    d.load_stylesheet(&css(&now.css));
    let root = d.root;
    let mut n: Vec<*mut Node> = vec![];
    for (i, kid) in c["kids"].as_array().unwrap().iter().enumerate() {
        if gone(c, now, i) { n.push(null_mut()); continue; }
        let node = d.create_node(if now.text[i].is_some() { Tag::Text } else { Tag::View });
        d.set_class_list(node, &format!("s{i}"));
        d.set_attr(node, "style", Some(&now.style[i]));
        if let Some(t) = &now.text[i] { d.set_text(node, t); }
        let p = kid[0].as_i64().unwrap();
        d.insert_node(if p < 0 { root } else { n[p as usize] }, node, null_mut());
        n.push(node);
    }
    if now.hov >= 0 && !n[now.hov as usize].is_null() { d.input.set_hover(n[now.hov as usize]); }
    if now.open >= 0 { d.show_modal(n[now.open as usize]); }
    Page { d, n, t: 0., most: [0; 4], ends: [0; 3], calls: Default::default() }
}
/// Commits, lets each animation end, and counts what the host hears: [most offsets in one commit or frame, most heights, equal offsets, equal heights].
unsafe fn settle(p: &mut Page, h: f32) {
    let mut last = (( *p.d.root).scroll_x, (*p.d.root).scroll_y);
    let mut at_end: Vec<Value> = vec![];
    for k in 0..6 {
        let ran = p.d.motion.active_nodes().len();
        let was = (p.d.host.calls.len(), p.d.host.page_heights.len());
        if k == 0 { p.d.commit(W, h); } else { p.t += [0., 0., 50., 50., 100., 100.][k]; p.d.tick_motion_and_flush(p.t); }
        let runs = p.d.motion.active_nodes().len();
        if runs < ran { p.ends[0] += 1; }
        // The frame in which the last one ends: the page has to be the one that it stays.
        if k > 0 && ran > 0 && runs == 0 { p.ends[1] += 1; let e = p.d.ext(); at_end.push(json!([e.0, e.1, p.d.host.page_heights.last().copied().unwrap_or(0.)])); }
        for call in &p.d.host.calls[was.0..] { let name = format!("{call:?}"); let name = name.split(|c: char| !c.is_alphanumeric()).next().unwrap().to_string(); *p.calls[usize::from(k > 0)].entry(name).or_insert(0) += 1; }
        p.calls[usize::from(k > 0)].entry("frames".into()).and_modify(|n| *n += 1).or_insert(1);
        p.calls[usize::from(k > 0)].entry("heights".into()).and_modify(|n| *n += p.d.host.page_heights.len() - was.1).or_insert(p.d.host.page_heights.len() - was.1);
        let mut sent = 0;
        let root = bake_host::MockHostConfig::ROOT_ID;
        for call in &p.d.host.calls[was.0..] { if let HostCall::SetScrollTo { view, x, y, .. } = call { if *view == root { sent += 1; if (*x, *y) == last { p.most[2] += 1; } last = (*x, *y); } } }
        let hs = &p.d.host.page_heights;
        p.most[0] = p.most[0].max(sent); p.most[1] = p.most[1].max(hs.len() - was.1);
        for i in was.1.max(1)..hs.len() { if hs[i] == hs[i - 1] { p.most[3] += 1; } }
    }
    let e = p.d.ext();
    let now = json!([e.0, e.1, p.d.host.page_heights.last().copied().unwrap_or(0.)]);
    if at_end.iter().any(|e| !same(e, &now)) { p.ends[2] += 1; }
}
/// The page scrolls by itself, as under a finger: what the host hears of it, then a commit and a frame in which nothing changed.
unsafe fn scrolls(p: &mut Page, h: f32) {
    let root = p.d.root;
    let dir = rtl(&p.d);
    for k in 1..=4 {
        let was = (p.d.host.calls.len(), p.d.host.page_heights.len());
        p.d.set_scroll_offset(root, 3. * dir * k as f32, 7. * k as f32);
        if k > 2 { p.d.commit(W, h); p.d.tick_motion_and_flush(p.t); }
        let m = &mut p.calls[if k > 2 { 3 } else { 2 }];
        for call in &p.d.host.calls[was.0..] { let name = format!("{call:?}"); let name = name.split(|c: char| !c.is_alphanumeric()).next().unwrap().to_string(); *m.entry(name).or_insert(0) += 1; }
        *m.entry("frames".into()).or_insert(0) += 1;
        *m.entry("heights".into()).or_insert(0) += p.d.host.page_heights.len() - was.1;
    }
    p.d.scroll_to(root, 0., 0., false);
}
unsafe fn rtl(d: &MockDoc) -> f32 { if (*d.root).computed.inherited.direction == 1 { -1. } else { 1. } }
unsafe fn in_open(c: &Value, open: i64, i: usize) -> bool { let mut j = i as i64; while j >= 0 { if j == open { return true; } j = c["kids"][j as usize][0].as_i64().unwrap(); } false }
unsafe fn rects(c: &Value, p: &Page, open: i64) -> Value {
    Value::Array(p.n.iter().enumerate().map(|(i, &n)| if n.is_null() || in_open(c, open, i) { Value::Null } else { let r = bounding_client_rect(n); let f = |v: f32| (f64::from(v) * 100.).round() / 100.; json!([f(r.x), f(r.y), f(r.w), f(r.h)]) }).collect())
}
unsafe fn widest_in(children: &[*mut Node]) -> f32 {
    children.iter().fold(0., |right: f32, &c| {
        if (*c).computed.display == bake_core::tags::DISPLAY_CONTENTS { return right.max(widest_in(&(*c).children)); }
        if (*c).computed.is_hidden() { return right; }
        let f = bounding_client_rect(c);
        right.max(f.x + f.w)
    })
}
/// The widest view in the view of the page, as iOS asks UIKit at the parent.
unsafe fn widest(d: &MockDoc) -> f32 { if d.content_height() > 0. { widest_in(&(*d.root).children) + (*d.root).scroll_x } else { 0. } }
unsafe fn state(c: &Value, p: &mut Page, open: i64) -> Value {
    let root = p.d.root;
    let keep = p.d.scroll_from_start(root, ((*root).scroll_x, (*root).scroll_y));
    let dir = rtl(&p.d);
    p.d.scroll_to(root, 0., 0., false);
    let a = rects(c, p, open);
    let of = Value::Array(p.n.iter().enumerate().map(|(i, &n)| if n.is_null() || in_open(c, open, i) { Value::Null } else { let o = p.d.offset_box(n).offset; json!([o.x, o.y]) }).collect());
    p.d.scroll_to(root, 40. * dir, 40., false);
    let w = rects(c, p, open);
    p.d.scroll_to(root, 0., 0., false);
    // Each box of the page where the host draws it at the far end is the same rule, so the places at 40 are enough.
    let far = dir * 99999.;
    p.d.scroll_to(root, far, 99999., false);
    let l = p.d.scroll_from_start(root, ((*root).scroll_x, (*root).scroll_y));
    p.d.scroll_to(root, 0., 0., false);
    let e = p.d.ext();
    json!({"lim": [l.0, l.1], "ext": [e.0, e.1, e.2], "lock": p.d.root_scroll_locked(), "wide": widest(&p.d), "keep": [keep.0, keep.1], "a": a, "w": w, "of": of})
}
fn same(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(a), Value::Number(b)) => (a.as_f64().unwrap() - b.as_f64().unwrap()).abs() < 0.02,
        (Value::Array(a), Value::Array(b)) => a.len() == b.len() && a.iter().zip(b).all(|(a, b)| same(a, b)),
        _ => a == b,
    }
}
unsafe fn run(c: &Value) -> Value {
    let kids = c["kids"].as_array().unwrap();
    let mut now = Now { css: c["css"].as_str().unwrap().into(), style: kids.iter().map(|k| k[1].as_str().unwrap().into()).collect(), text: kids.iter().map(|k| k[2]["text"].as_str().map(Into::into)).collect(), dead: vec![false; kids.len()], hov: -1, open: -1, h: 160. };
    let mut p = make(c, &now);
    settle(&mut p, now.h);
    let mut out = vec![state(c, &mut p, -1)];
    scrolls(&mut p, now.h);
    for s in c["steps"].as_array().unwrap() {
        let (root, dir) = (p.d.root, rtl(&p.d));
        p.d.scroll_to(root, 40. * dir, 40., false);
        let i = s[1].as_i64().unwrap_or(-1);
        match s[0].as_str().unwrap() {
            "css" => { now.css = s[1].as_str().unwrap().into(); p.d.replace_stylesheet(&css(&now.css)); }
            "style" => { now.style[i as usize] = s[2].as_str().unwrap().into(); p.d.set_attr(p.n[i as usize], "style", s[2].as_str()); }
            "text" => { now.text[i as usize] = Some(s[2].as_str().unwrap().into()); p.d.set_text(p.n[i as usize], s[2].as_str().unwrap()); }
            "hov" => { now.hov = i; p.d.input.set_hover(if i < 0 { null_mut() } else { p.n[i as usize] }); }
            "h" => now.h = i as f32,
            "rm" => { let parent = (*p.n[i as usize]).parent; p.d.remove_node(parent, p.n[i as usize]); now.dead[i as usize] = true; for j in 0..p.n.len() { if gone(c, &now, j) { p.n[j] = null_mut(); if now.open == j as i64 { now.open = -1; } } } }
            "open" => { now.open = i; p.d.show_modal(p.n[i as usize]); }
            "close" => { now.open = -1; p.d.hide_overlay(p.n[i as usize]); }
            other => panic!("{other}"),
        }
        settle(&mut p, now.h);
        let mut st = state(c, &mut p, now.open);
        scrolls(&mut p, now.h);
        let mut f = make(c, &now);
        settle(&mut f, now.h);
        let fresh = state(c, &mut f, now.open);
        let bad: Vec<&str> = ["lim", "ext", "lock", "a", "w", "of"].into_iter().filter(|k| !same(&st[k], &fresh[k])).collect();
        if !bad.is_empty() { st["bad"] = json!(bad); st["fresh"] = fresh; }
        out.push(st);
    }
    json!([out, p.most, p.ends, p.calls])
}
#[test]
fn dump() {
    let set = std::env::var("SET").unwrap();
    let all = read(&set);
    let text: String = std::thread::scope(|s| {
        let hs: Vec<_> = (0..4).map(|t| { let all = &all; s.spawn(move || unsafe {
            let mut out = String::new();
            for c in all.iter().skip(t).step_by(4) { let r = std::panic::catch_unwind(|| run(c)).unwrap_or_else(|e| json!({"panic": e.downcast_ref::<String>().cloned().unwrap_or_else(|| e.downcast_ref::<&str>().map_or(String::new(), |s| s.to_string()))})); out.push_str(&format!("{}\t{r}\n", c["id"].as_str().unwrap())); }
            out }) }).collect();
        hs.into_iter().map(|h| h.join().unwrap()).collect()
    });
    std::fs::write(format!("{}/core-{set}-{}.tsv", std::env::var("OUT").unwrap(), std::env::var("SIDE").unwrap()), text).unwrap();
}
