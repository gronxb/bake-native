//! Review probe: `::before` and `::after` inside a hidden element, and after it shows again. Not for merging.
#![allow(unsafe_op_in_unsafe_fn, dangerous_implicit_autorefs)]
mod support;
use bake_core::{a11y::BAKE_A11Y_HIDDEN, node::Node, tags::Tag};
use bake_host::MockViewId;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};
const CSS: &str = ".gn{display:none}.hi{visibility:hidden}.off .h{display:none}.a1 .p::after{content:'!'}.a2 .p::after{content:'?'}.a1 .q::before{content:'B'}.a2 .q::before{content:'C'}";
unsafe fn body(d: &MockDoc) -> *mut Node { (&(*d.root).children)[0] }
/// The class of the root matches no rule, so the page is in a box.
fn page_doc() -> Box<MockDoc> { let mut d = mock_doc(); unsafe { let b = d.create_node(Tag::View); let root = d.root; d.insert_node(root, b, null_mut()); } d }
#[derive(Clone, Copy)]
struct State { hidden: bool, root: usize, word: &'static str }
struct Page { d: Box<MockDoc>, outer: *mut Node, el: *mut Node, words: *mut Node, names: [*mut Node; 2] }
const ROOT: [&str; 3] = ["", "a1", "a2"];
unsafe fn set(p: &mut Page, how: &str, pseudo: &str, s: State) {
    let root = body(&p.d); let mut c = ROOT[s.root].to_owned(); if how == "rule" && s.hidden { c += " off"; } p.d.set_class_list(root, &c);
    let hide = if s.hidden { match how { "class" => " gn", "visibility" => " hi", _ => "" } } else { "" }; p.d.set_class_list(p.el, &format!("h {}{hide}", if pseudo == "after" { "p" } else { "q" }));
    p.d.set_class_list(p.outer, if how == "parent" && s.hidden { "gn" } else { "" }); if how == "aria-hidden" { p.d.set_attr(p.el, "aria-hidden", if s.hidden { Some("true") } else { None }); }
    p.d.set_text(p.words, s.word);
}
unsafe fn page(shape: &str, how: &str, pseudo: &str, s: State) -> Page {
    let mut d = page_doc(); d.load_stylesheet(CSS); let root = body(&d); let outer = d.create_node(Tag::View); d.set_attr(outer, "id", Some("o"));
    let el = d.create_node(if shape == "view" { Tag::View } else { Tag::Text }); d.set_attr(el, "id", Some("t")); let words = if shape == "text" { el } else { let w = d.create_node(Tag::Text); d.insert_node(el, w, null_mut()); w };
    d.insert_node(outer, el, null_mut()); let mut names = [null_mut(); 2]; for (i, id) in ["t", "o"].into_iter().enumerate() { let n = d.create_node(Tag::View); d.set_attr(n, "role", Some("group")); d.set_attr(n, "aria-labelledby", Some(id)); names[i] = n; }
    let mut p = Page { d, outer, el, words, names }; set(&mut p, how, pseudo, s); p.d.insert_node(root, outer, null_mut()); for n in names { p.d.insert_node(root, n, null_mut()); } p.d.commit(320., 480.); p
}
/// What a reader reaches in the host: attached views, not inside one with the sign of a hidden element.
unsafe fn reach(d: &MockDoc, n: *mut Node, top: bool, out: &mut Vec<String>) {
    if !top { if !(*n).view_attached { return; } let v = d.host.views.get(&MockViewId((*n).view as usize)); let a = v.and_then(|v| v.a11y.as_ref()); if a.is_some_and(|a| a.flags & BAKE_A11Y_HIDDEN != 0) { return; }
        let words = v.and_then(|v| v.text_runs.as_ref()).map(|r| r.runs.iter().map(|r| r.text.as_str()).collect::<String>()).unwrap_or_default();
        out.push(format!("{}{:?}:{}:{}", if (*n).generated.is_some() { "gen " } else { "" }, (*n).kind, a.map(|a| format!("{} {} {}", a.role, a.flags, a.label)).unwrap_or_default(), words)); }
    for &c in &(*n).children { reach(d, c, false, out); }
}
unsafe fn view(p: &Page) -> (Vec<String>, String) { let mut out = vec![]; reach(&p.d, p.d.root, true, &mut out); let n = |i: usize| (*p.names[i]).applied.a11y.as_ref().map(|a| a.label.clone()).unwrap_or_default(); (out, format!("[{:?},{:?}]", n(0), n(1))) }
#[test]
fn rv_hidden() { for shape in ["text", "text>text", "view"] { for pseudo in ["after", "before"] { for how in ["class", "rule", "parent", "visibility", "aria-hidden"] { for start in [false, true] { for (from, to, word) in [(1, 1, "w"), (1, 2, "w"), (1, 0, "w"), (0, 1, "w"), (1, 1, "z"), (1, 2, "z")] { unsafe {
    let mut list = vec![State { hidden: start, root: from, word: "w" }]; if !start { list.push(State { hidden: true, root: from, word: "w" }); } list.push(State { hidden: true, root: to, word }); list.push(State { hidden: false, root: to, word });
    let mut p = page(shape, how, pseudo, list[0]); let mut steps = vec![];
    for (i, &s) in list.iter().enumerate() { if i > 0 { set(&mut p, how, pseudo, s); p.d.commit(320., 480.); } let (a, f) = (view(&p), view(&page(shape, how, pseudo, s)));
        let leak = s.hidden && a.0.iter().any(|l| l.starts_with("gen ") || l.contains(['!', '?', 'B', 'C']) && !l.contains(":15 ") && !l.starts_with("View:"));
        steps.push(format!("{{\"hidden\":{},\"root\":{},\"word\":{word:?},\"names\":{},\"same\":{},\"leak\":{leak},\"has\":{:?},\"fresh\":{:?}}}", s.hidden, s.root, a.1, a.0 == f.0, a.0.join(" | "), f.0.join(" | "), word = s.word)); }
    println!("HID {{\"shape\":{shape:?},\"pseudo\":{pseudo:?},\"how\":{how:?},\"start\":{start},\"steps\":[{}]}}", steps.join(",")); } } } } } } }
