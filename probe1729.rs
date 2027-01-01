//! Review probe: reads PAGES, writes OUT. NUM=old sends the numbers of older JavaScript, NUM=new those of the new.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::node::Node;
use bake_core::style_keys::{StyleKey, UNIT_POINT, UNIT_UNSET};
use bake_core::tags::Tag;
use bake_host::{MockViewId, HostCall};
use std::hash::{Hash, Hasher};
use std::{fmt::Write, ptr::null_mut};
use support::{MockDoc, mock_doc};

#[derive(Clone)]
struct El { parent: i32, kind: char, class: String, align: String, dirstyle: String, dirattr: String }
struct Page { doc: Box<MockDoc>, nodes: Vec<*mut Node>, parts: Vec<Vec<*mut Node>> }
fn dash(s: &str) -> String { if s == "-" { String::new() } else { s.to_owned() } }
fn number(word: &str, new: bool) -> Option<f64> {
    Some(match word { "start" => 0., "center" => 1., "justify" => 3., "left" => if new { 4. } else { 0. },
        "right" => if new { 2.5 } else { 2. }, "end" => if new { 2.25 } else { 2. }, _ => return None })
}
unsafe fn class(p: &mut Page, i: usize, e: &El) {
    let base = if matches!(e.kind, 'b' | 's') { "" } else { "w " };
    p.doc.set_class_list(p.nodes[i], &format!("{base}{}", e.class));
}
unsafe fn align(p: &mut Page, i: usize, e: &El, new: bool, fresh: bool) {
    let n = p.nodes[i];
    match number(&e.align, new) {
        Some(v) => { if !fresh && (*n).get_attr("style").is_some() { p.doc.set_attr(n, "style", None); } p.doc.set_style(n, StyleKey::TextAlign, v, UNIT_POINT) }
        None => {
            if !fresh { p.doc.set_style(n, StyleKey::TextAlign, 0., UNIT_UNSET); }
            if !e.align.is_empty() { p.doc.set_attr(n, "style", Some(&format!("text-align:{}", e.align))) }
            else if !fresh { p.doc.set_attr(n, "style", None) }
        }
    }
}
unsafe fn dirstyle(p: &mut Page, i: usize, e: &El, fresh: bool) {
    let n = p.nodes[i];
    if !e.dirstyle.is_empty() { p.doc.set_style(n, StyleKey::Direction, f64::from(u8::from(e.dirstyle == "rtl")), UNIT_POINT) }
    else if !fresh { p.doc.set_style(n, StyleKey::Direction, 0., UNIT_UNSET) }
}
unsafe fn dirattr(p: &mut Page, i: usize, e: &El, fresh: bool) {
    let n = p.nodes[i];
    if !e.dirattr.is_empty() { p.doc.set_attr(n, "dir", Some(&e.dirattr)) } else if !fresh { p.doc.set_attr(n, "dir", None) }
}
unsafe fn build(els: &[El], css: bool, new: bool, sheet: &str) -> Page {
    let mut doc = mock_doc();
    if css { doc.load_stylesheet(sheet); }
    let mut p = Page { doc, nodes: vec![], parts: vec![] };
    for (i, e) in els.iter().enumerate() {
        let tag = match e.kind { 'b' => Tag::View, 'i' | 'a' => Tag::TextInput, _ => Tag::Text };
        let n = p.doc.create_node(tag);
        p.nodes.push(n);
        p.parts.push(vec![]);
        if css { class(&mut p, i, e) } else if !matches!(e.kind, 'b' | 's') { p.doc.set_style(n, StyleKey::Width, 200., UNIT_POINT) }
        if e.kind == 'a' { p.doc.set_attr(n, "multiline", Some("true")) }
        align(&mut p, i, e, new, true);
        dirstyle(&mut p, i, e, true);
        dirattr(&mut p, i, e, true);
        match e.kind { 't' => p.doc.set_text(n, "words"), 'h' => p.doc.set_text(n, "אבגד"), 's' => p.doc.set_text(n, "span"), _ => {} }
        let parent = if e.parent < 0 { p.doc.root } else { p.nodes[e.parent as usize] };
        p.doc.insert_node(parent, n, null_mut());
        if e.kind == 's' { p.parts[e.parent as usize].push(n); }
        if e.kind == 'p' {
            for (text, c) in [("words", ""), ("x", "b")] {
                let k = p.doc.create_node(Tag::Text);
                if css { p.doc.set_class_list(k, c) }
                else if c == "b" { p.doc.set_style(k, StyleKey::Display, 5., UNIT_POINT); p.doc.set_style(k, StyleKey::Width, 10., UNIT_POINT); }
                p.doc.set_text(k, text);
                p.doc.insert_node(n, k, null_mut());
                p.parts[i].push(k);
            }
        }
    }
    p.doc.commit(400., 900.);
    p
}
unsafe fn leaves(p: &Page, els: &[El]) -> Vec<String> {
    let mut out = vec![];
    for (i, e) in els.iter().enumerate() {
        if matches!(e.kind, 'b' | 's') { continue; }
        let n = p.nodes[i];
        let (a, d) = p.doc.host.views.get(&MockViewId((*n).view as usize)).and_then(|v| v.text_runs.as_ref()).map_or((99, 99), |r| (r.text_align, r.direction));
        let css = (*n).css_computed.as_deref().map_or("none".to_owned(), |c| format!("{:?}", c.text_align));
        let placed = if e.kind == 'p' {
            let b = p.doc.node_rect(n);
            let (mut l, mut r) = (f32::MAX, f32::MIN);
            for &k in &p.parts[i] { let q = p.doc.node_rect(k); if q.w > 0. { l = l.min(q.x); r = r.max(q.x + q.w); } }
            let (l, r) = (l - b.x, b.x + b.w - r);
            if (l - r).abs() < 1.5 { 'C' } else if l.abs() < 1. { 'L' } else if r.abs() < 1. { 'R' } else { '?' }
        } else { '-' };
        out.push(format!("{i}\t{}\t{a}\t{d}\t{}\t{}\t{css}\t{placed}", e.kind, (*n).computed.inherited.text_align, (*n).computed.inherited.direction));
    }
    out
}
fn calls(doc: &mut MockDoc) -> String {
    let c = std::mem::take(&mut doc.host.calls);
    let text = c.iter().filter(|c| matches!(c, HostCall::SetText { .. })).count();
    let mut h = std::collections::hash_map::DefaultHasher::new();
    format!("{c:?}").hash(&mut h);
    format!("{}\t{text}\t{:x}", c.len(), h.finish())
}
#[test]
fn pages() {
    let env = |k: &str| std::env::var(k).unwrap_or_else(|_| panic!("{k}"));
    let (src, sheet, new) = (std::fs::read_to_string(env("PAGES")).unwrap(), std::fs::read_to_string(env("SHEET")).unwrap(), env("NUM") == "new");
    let mut out = String::new();
    let (mut set, mut id, mut css, mut step) = (String::new(), String::new(), true, 0);
    let mut els: Vec<El> = vec![];
    let mut page: Option<Page> = None;
    for line in src.lines() {
        let w: Vec<&str> = line.split(' ').collect();
        match w[0] {
            "page" => { (set, id, css, step) = (w[1].into(), w[2].into(), w[3] == "1", 0); els.clear(); page = None; }
            "n" => { let z = w.len(); els.push(El { parent: w[2].parse().unwrap(), kind: w[3].chars().next().unwrap(), class: dash(&w[4..z - 3].join(" ")), align: dash(w[z - 3]), dirstyle: dash(w[z - 2]), dirattr: dash(w[z - 1]) }); }
            "set" => unsafe {
                let (i, v) = (w[1].parse::<usize>().unwrap(), dash(&w[3..].join(" ")));
                let p = page.as_mut().unwrap();
                match w[2] {
                    "class" => { els[i].class = v; let e = els[i].clone(); class(p, i, &e) }
                    "align" => { els[i].align = v; let e = els[i].clone(); align(p, i, &e, new, false) }
                    "dirstyle" => { els[i].dirstyle = v; let e = els[i].clone(); dirstyle(p, i, &e, false) }
                    _ => { els[i].dirattr = v; let e = els[i].clone(); dirattr(p, i, &e, false) }
                }
            },
            "commit" => unsafe {
                if page.is_none() { page = Some(build(&els, css, new, &sheet)); } else { page.as_mut().unwrap().doc.commit(400., 900.); }
                let p = page.as_mut().unwrap();
                let got = leaves(p, &els);
                for l in &got { writeln!(out, "V\t{set}\t{id}\t{step}\t{l}").unwrap(); }
                writeln!(out, "C\t{set}\t{id}\t{step}\t{}", calls(&mut p.doc)).unwrap();
                // One more commit in which nothing changed.
                p.doc.commit(400., 900.);
                writeln!(out, "I\t{set}\t{id}\t{step}\t{}", calls(&mut p.doc)).unwrap();
                let fresh = leaves(&build(&els, css, new, &sheet), &els);
                for (a, b) in got.iter().zip(&fresh) { if a != b { writeln!(out, "F\t{set}\t{id}\t{step}\t{a}\t!=\t{b}").unwrap(); } }
                step += 1;
            },
            _ => {}
        }
    }
    std::fs::write(env("OUT"), out).unwrap();
}
