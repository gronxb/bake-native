//! Cases by hand of the reviewer: what the host has after a change, and what a page has that is opened with the change.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, style_keys::StyleKey, tags::Tag};
use std::ptr::null_mut;
use bake_host::MockViewId;
use support::{MockDoc, mock_doc};
#[derive(Clone)]
struct El { tag: Tag, class: &'static str, text: &'static str, kids: Vec<El> }
fn run(text: &'static str) -> El { El { tag: Tag::Text, class: "#", text, kids: vec![] } }
fn span(class: &'static str, kids: Vec<El>) -> El { El { tag: Tag::Text, class, text: "", kids } }
fn leaf(class: &'static str, text: &'static str) -> El { El { tag: Tag::Text, class, text, kids: vec![] } }
fn div(class: &'static str, kids: Vec<El>) -> El { El { tag: Tag::View, class, text: "", kids } }
unsafe fn add(d: &mut MockDoc, parent: *mut Node, e: &El, all: &mut Vec<(&'static str, *mut Node)>) {
    let n = d.create_node(e.tag);
    if e.class == "#" { d.set_attr(n, "data-bake-text", Some("")); } else { d.set_class_list(n, e.class); }
    if !e.text.is_empty() { d.set_text(n, e.text); }
    d.insert_node(parent, n, null_mut()); all.push((e.class, n));
    for k in &e.kids { add(d, n, k, all); }
}
#[derive(Clone, Copy, Debug)]
enum Do { Class(&'static str, &'static str), Style(&'static str, f64), Sheet(&'static str), Width(f32) }
unsafe fn act(d: &mut MockDoc, all: &[(&'static str, *mut Node)], w: &mut f32, x: Do) {
    let at = |c: &str| all.iter().find(|a| a.0 == c).unwrap().1;
    match x { Do::Class(a, b) => d.set_class_list(at(a), b), Do::Style(a, v) => { d.set_style(at(a), StyleKey::Display, v, 0); } Do::Sheet(css) => d.set_stylesheet("more", css), Do::Width(v) => *w = v }
}
unsafe fn has(d: &MockDoc, n: *mut Node, out: &mut Vec<String>) {
    if !(*n).is_root { if !(*n).view_attached || (*n).view.is_null() { return; }
        if (*n).kind == Tag::Text && let Some(v) = d.host.views.get(&MockViewId((*n).view as usize)) && let Some(r) = &v.text_runs { out.push(format!("{:?} {:?}", r.runs.iter().map(|r| r.text.to_string()).collect::<Vec<_>>(), (*n).applied.frame.map(|f| [f.w, f.h]))); } }
    for &c in &(*n).children { has(d, c, out); }
}
thread_local! { static SENT: std::cell::Cell<usize> = const { std::cell::Cell::new(0) }; }
unsafe fn page(css: &str, e: &El, first: &[Do], then: &[Do]) -> (Vec<String>, Vec<String>) {
    let mut d = mock_doc(); d.set_stylesheet("a", css); let mut all = vec![]; let root = d.root; add(&mut d, root, e, &mut all); let mut w = 320.;
    for &x in first { act(&mut d, &all, &mut w, x); } d.commit(w, 480.); let (mut a, mut b) = (vec![], vec![]); has(&d, root, &mut a);
    if !then.is_empty() { for &x in then { act(&mut d, &all, &mut w, x); } d.host.calls.clear(); d.commit(w, 480.); SENT.set(SENT.get() + d.host.calls.iter().filter(|c| matches!(c, bake_host::HostCall::SetText { .. })).count()); has(&d, root, &mut b); }
    (a, b)
}
#[test]
fn cases() { unsafe {
    let icon = || div("icon", vec![]);
    let base = ".line { display: block } .icon { width: 10px; height: 10px } .in { display: inline-flex } .ib { display: inline-block } .bl { display: block } .fl { display: flex } .gr { display: grid } .no { display: none } .ct { display: contents } @media (max-width: 300px) { .hid { display: none } } .hid { display: inline-flex } @media (min-width: 400px) { .up, .show { display: inline-flex } .dn { display: inline-flex } } .show { display: none }";
    let line = |kids: Vec<El>| div("page", vec![span("line", { let mut k = vec![icon()]; k.extend(kids); k })]);
    let badge = |c| line(vec![span(c, vec![run("New"), span("more", vec![run(" item")])])]);
    let shapes: Vec<(&str, String, El)> = vec![
        ("a part with a space, icon beside", base.into(), badge("x")), ("a part with a space, no icon", base.into(), div("page", vec![span("line", vec![run("see "), span("x", vec![run("New"), span("more", vec![run(" item")])])])])),
        ("::after with a space, icon beside", format!("{base} .x::after, .in::after, .up::after, .ib::after {{ content: \" end\" }}"), line(vec![leaf("x", "New")])), ("::after with a space, no icon", format!("{base} .x::after, .in::after, .up::after, .ib::after {{ content: \" end\" }}"), div("page", vec![span("line", vec![run("see "), leaf("x", "New")])])),
        ("::before with a space, icon beside", format!("{base} .x::before, .in::before, .up::before, .ib::before {{ content: \"No. \" }}"), line(vec![leaf("x", "12")])),
        ("two parts and a space between", base.into(), line(vec![span("x", vec![span("p", vec![run("one")]), run(" "), span("q", vec![run("two")])])])),
        ("a part that ends in a space", base.into(), line(vec![span("x", vec![span("p", vec![run("one ")]), run("two")])])),
    ];
    for (name, css, e) in &shapes { for (how, first, then) in [("style inline-flex", vec![], vec![Do::Style("x", 6.)]), ("class inline-flex", vec![], vec![Do::Class("x", "in")]), ("class inline-block to inline-flex", vec![Do::Class("x", "ib")], vec![Do::Class("x", "in")]), ("class inline-flex to inline-block", vec![Do::Class("x", "in")], vec![Do::Class("x", "ib")]), ("inline-flex gone", vec![Do::Class("x", "in")], vec![Do::Class("x", "x")]),
        ("class flex", vec![], vec![Do::Class("x", "fl")]), ("flex to inline-flex", vec![Do::Class("x", "fl")], vec![Do::Class("x", "in")]), ("hidden to inline-flex", vec![Do::Class("x", "no")], vec![Do::Class("x", "in")]), ("media hidden to inline-flex", vec![Do::Class("x", "show")], vec![Do::Width(500.)]), ("style inline-flex on inline-block", vec![Do::Class("x", "ib")], vec![Do::Style("x", 6.)]), ("media inline-flex", vec![Do::Class("x", "up")], vec![Do::Width(500.)]), ("media inline-flex back", vec![Do::Class("x", "up"), Do::Width(500.)], vec![Do::Width(320.)]), ("sheet inline-flex", vec![], vec![Do::Sheet(".x { display: inline-flex }")]), ("sheet inline-flex on inline-block", vec![Do::Class("x", "ib")], vec![Do::Sheet(".ib { display: inline-flex }")])] {
        let (before, live) = page(css, e, &first, &then); let all: Vec<Do> = first.iter().chain(&then).copied().collect(); let (new, _) = page(css, e, &all, &[]);
        let n = SENT.replace(0); println!("CASE {name} | sent {n} | {how} | {} | before {} | host {} | new page {}", if live == new { "right" } else { "WRONG" }, before.join(" "), live.join(" "), new.join(" "));
    } }
} }
