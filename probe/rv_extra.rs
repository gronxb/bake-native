//! Review probe: each call that is one more than at the parent: who got it, the name it had, the new one, and what a new page has.
#![allow(unsafe_op_in_unsafe_fn, dangerous_implicit_autorefs)]
mod support;
use bake_core::{node::Node, tags::Tag};
use bake_host::{HostCall, MockViewId};
use std::{collections::BTreeMap, ptr::null_mut};
use support::{MockDoc, mock_doc};
unsafe fn add(d: &mut MockDoc, p: *mut Node, tag: Tag, a: &[(&str, &str)], x: &str) -> *mut Node { let n = d.create_node(tag); for (k, v) in a { if *k == "class" { d.set_class_list(n, v) } else { d.set_attr(n, k, Some(v)) } } if !x.is_empty() { d.set_text(n, x); } d.insert_node(p, n, null_mut()); n }
unsafe fn name(d: &MockDoc, n: *mut Node) -> String { d.host.views.get(&MockViewId((*n).view as usize)).and_then(|v| v.a11y.as_ref()).map(|a| a.label.clone()).unwrap_or_default() }
fn short(s: &str) -> String { format!("{}{}", s.chars().take(14).collect::<String>(), if s.len() > 14 { format!("..({} bytes)", s.len()) } else { String::new() }) }
/// 1,000 texts; `who` points at the first or is a button around all. Returns the page, who is named, the box and the first text.
unsafe fn page(kind: &str, class: &str, first: &str) -> (Box<MockDoc>, Vec<*mut Node>, *mut Node, *mut Node) {
    let mut d = mock_doc();
    d.load_stylesheet(".on .t::after{content:'+'}.fb{width:200px;height:20px}");
    let root = d.root;
    let b = add(&mut d, root, Tag::View, if kind == "signs" { &[("role", "button")] } else { &[] }, "");
    let inner = add(&mut d, b, Tag::View, &[("class", class)], "");
    let t = if kind == "fixed" { "t fb" } else { "t" };
    let mut one = null_mut();
    for i in 0..1000 { let n = if i == 0 { add(&mut d, inner, Tag::Text, &[("class", t), ("id", "s")], first) } else { add(&mut d, inner, Tag::Text, &[("class", t)], "w") }; if i == 0 { one = n; } }
    let mut who = vec![if kind == "signs" { b } else { add(&mut d, root, Tag::View, &[("role", "group"), ("aria-labelledby", "s")], "") }];
    if kind == "error" { who = vec![add(&mut d, root, Tag::TextInput, &[("aria-label", "box"), ("aria-invalid", "true"), ("aria-errormessage", "s")], "")]; }
    d.commit(320., 480.);
    (d, who, inner, one)
}
#[test]
fn rv_extra() { unsafe {
    for (kind, what, from, to) in [("signs", "come", ("", "a"), ("on", "a")), ("signs", "go", ("on", "a"), ("", "a")), ("signs", "no change", ("", "a"), ("other", "a")), ("flow", "a new text", ("", "a"), ("", "b")), ("fixed", "a new text", ("", "a"), ("", "b")), ("flow", "only spaces", ("", "a"), ("", " a ")), ("fixed", "only spaces", ("", "a"), ("", " a "))] {
        let (mut d, who, inner, one) = page(kind, from.0, from.1);
        let before: Vec<String> = who.iter().map(|&n| name(&d, n)).collect();
        d.host.calls.clear();
        if from.0 != to.0 { d.set_class_list(inner, to.0); } else { d.set_text(one, to.1); }
        d.commit(320., 480.);
        let mut kinds: BTreeMap<String, usize> = BTreeMap::new();
        let mut told = vec![];
        for c in &d.host.calls { let text = format!("{c:?}"); *kinds.entry(text.split(|c: char| !c.is_alphanumeric()).next().unwrap().to_owned()).or_default() += 1; if let HostCall::SetA11y { view, a11y } = c { told.push((who.iter().position(|&n| MockViewId((*n).view as usize) == *view), short(&a11y.label))); } }
        let (f, other, ..) = page(kind, to.0, to.1);
        for (i, &n) in who.iter().enumerate() { let (now, new) = (name(&d, n), name(&f, other[i])); println!("EXTRA {kind}, {what}: {} calls {kinds:?}; told {:?}; the name was {:?}, is {:?}, of a new page {:?}: {}", d.host.calls.len(), &told[..told.len().min(4)], short(&before[i]), short(&now), short(&new), if now == new { "RIGHT" } else { "OLD" }); }
    }
} }
