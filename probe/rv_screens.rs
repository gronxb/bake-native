//! The first screens of the repository (RV_DIR: `*.baked` with `*.css` beside them) after each kind of change, next to a page that starts there.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{baked::load_baked, node::Node, tags::Tag};
use bake_host::{HostCall, MockHostConfig};
use std::{hash::{DefaultHasher, Hash, Hasher}, path::{Path, PathBuf}};
use support::{MockDoc, mock_doc};
#[derive(Clone)]
struct Now { css: Option<String>, size: (f32, f32), inset: f32, dark: bool, ratio: f32, texts: usize }
fn find(dir: &Path, out: &mut Vec<PathBuf>) { let mut all: Vec<_> = std::fs::read_dir(dir).unwrap().map(|e| e.unwrap().path()).collect(); all.sort(); for p in all { if p.is_dir() { find(&p, out); } else if p.extension().is_some_and(|e| e == "baked") { out.push(p); } } }
unsafe fn texts(d: &MockDoc) -> Vec<*mut Node> { let (mut out, mut stack) = (vec![], vec![d.root]); while let Some(n) = stack.pop() { if (*n).kind == Tag::Text && (*n).text.as_deref().is_some_and(|t| !t.trim().is_empty()) { out.push(n); } stack.extend((&(*n).children).iter().rev()); } out }
unsafe fn apply(d: &mut MockDoc, was: Option<&Now>, now: &Now) {
    let other = |f: fn(&Now) -> String| was.is_none_or(|w| f(w) != f(now));
    if other(|n| format!("{} {}", n.dark, n.ratio)) { d.set_environment(now.dark, now.ratio, false, "en"); }
    if other(|n| n.inset.to_string()) { d.set_root_insets(now.inset, 0., now.inset, 0.); }
    if other(|n| format!("{:?}", n.css)) && let Some(css) = &now.css { d.set_stylesheet("registered", css); }
    let all = texts(d); for k in was.map_or(0, |w| w.texts)..now.texts { if !all.is_empty() { d.set_text(all[(all.len() / 2 + k) % all.len()], &format!("another text {k}")); } }
    d.commit(now.size.0, now.size.1);
}
fn drawn(d: &MockDoc) -> Vec<String> { let (mut out, mut stack) = (vec![], vec![(MockHostConfig::ROOT_ID, 0)]); while let Some((id, deep)) = stack.pop() { let Some(v) = d.host.views.get(&id) else { continue }; out.push(format!("{deep} {:?} {:?} {:?}", v.frame, v.text_runs, d.host.paint.get(&id))); stack.extend(v.children.iter().rev().map(|&c| (c, deep + 1))); } out }
fn hash(v: &[String]) -> u64 { let mut h = DefaultHasher::new(); v.hash(&mut h); h.finish() }
fn page(bytes: &[u8]) -> Option<Box<MockDoc>> { let mut d = mock_doc(); d.styled_measure = Some(|_, _, text, size, weight, _, _, _, width, _| { let _ = weight; let w = text.chars().count() as f32 * size * 0.55; let _ = width; Some((w, size * 1.25)) }); load_baked(&mut d, bytes, None).ok()?; Some(d) }
#[test]
fn rv_screens() { unsafe {
    let Ok(dir) = std::env::var("RV_DIR") else { return }; let mut files = vec![]; find(Path::new(&dir), &mut files);
    for file in files {
        let bytes = std::fs::read(&file).unwrap(); let name = file.strip_prefix(&dir).unwrap().display().to_string();
        let mut css: Vec<PathBuf> = std::fs::read_dir(file.parent().unwrap()).unwrap().map(|e| e.unwrap().path()).filter(|p| p.extension().is_some_and(|e| e == "css")).collect(); css.sort();
        let css: String = css.iter().map(|p| std::fs::read_to_string(p).unwrap()).collect();
        let Some(mut live) = page(&bytes) else { println!("SCREEN {name}|does not load"); continue };
        let mut now = Now { css: None, size: (390., 844.), inset: 0., dark: false, ratio: 3., texts: 0 }; apply(&mut live, None, &now);
        let count = texts(&live).len(); if std::env::var("RV_DUMP").is_ok() { for l in drawn(&live) { println!("DUMP {name} {l}"); } let mut stack = vec![(live.root, 0)]; while let Some((n, deep)) = stack.pop() { println!("NODE {name} {deep} {:?} {:?} view {} class {:?}", (*n).kind, (*n).text, (*n).effective_view_kind(), (*n).classes); stack.extend((&(*n).children).iter().rev().map(|&c| (c, deep + 1))); } } println!("SCREEN {name}|first|{}|-|{}|{}|{count}", hash(&drawn(&live)), sent(&live), live.host.calls.len());
        let steps: [(&str, fn(&mut Now)); 11] = [("same css", |_| {}), ("height", |n| n.size.1 = 700.), ("safe area", |n| n.inset = 34.), ("one text", |n| n.texts += 1), ("width", |n| n.size.0 = 320.), ("dark", |n| n.dark = true), ("height and a text", |n| { n.size.1 = 844.; n.texts += 1; }), ("light", |n| n.dark = false), ("pixel ratio", |n| n.ratio = 2.), ("landscape", |n| n.size = (844., 390.)), ("nothing", |_| {})];
        for (step, change) in steps { let was = now.clone(); if step == "same css" { now.css = Some(css.clone()); } else { change(&mut now); } live.host.calls.clear(); apply(&mut live, Some(&was), &now);
            let mut new = page(&bytes).unwrap(); apply(&mut new, None, &now); println!("SCREEN {name}|{step}|{}|{}|{}|{}|{count}", hash(&drawn(&live)), hash(&drawn(&new)), sent(&live), live.host.calls.len()); }
    }
} }
fn sent(d: &MockDoc) -> usize { d.host.calls.iter().filter(|c| matches!(c, HostCall::SetText { .. })).count() }
