//! Review probe: host calls of one commit, by depth, number of texts, and boxes around them that are named by their content.
#![allow(unsafe_op_in_unsafe_fn, dangerous_implicit_autorefs)]
mod support;
use bake_core::{node::Node, tags::Tag};
use bake_host::{HostCall, MockViewId};
use std::{collections::BTreeMap, ptr::null_mut};
use support::{MockDoc, mock_doc};
const CSS: &str = ".come .t::after{content:'+'} .empty .t::after{content:''} .w .t::after{content:'1'} .w.x .t::after{content:'2'} .c .t::after{content:'1';color:red} .c.x .t::after{content:'1';color:blue}";
unsafe fn page(depth: usize, many: usize, named: usize, own: bool, class: &str) -> (Box<MockDoc>, Vec<*mut Node>, *mut Node) {
    let mut d = mock_doc();
    d.set_stylesheet("a", CSS);
    let (mut last, mut boxes) = (d.root, vec![]);
    for i in 0..depth {
        let v = d.create_node(Tag::View);
        if i < named { d.set_attr(v, "role", Some(["button", "heading", "link"][i % 3])); }
        if own && i + 1 == depth { d.set_attr(v, "aria-label", Some("own")); }
        d.insert_node(last, v, null_mut());
        boxes.push(v);
        last = v;
    }
    d.set_class_list(last, class);
    for i in 0..many { let t = d.create_node(Tag::Text); d.set_class_list(t, "t"); d.set_text(t, &format!("w{i}")); d.insert_node(last, t, null_mut()); }
    d.commit(320., 480.);
    (d, boxes, last)
}
unsafe fn name(d: &MockDoc, n: *mut Node) -> String { d.host.views.get(&MockViewId((*n).view as usize)).and_then(|v| v.a11y.as_ref()).map(|a| a.label.clone()).unwrap_or_default() }
fn run() { unsafe {
    println!("NODE {} bytes", size_of::<Node>());
    let mut rows = vec![];
    for depth in [1, 10, 100, 500] { for many in [1, 10, 1000, 5000] { rows.push((depth, many, 1)); } }
    for (depth, named) in [(10, 0), (10, 2), (10, 3), (10, 10), (100, 10), (100, 100)] { for many in [1, 1000] { rows.push((depth, many, named)); } }
    for (depth, many, named) in rows { for own in [false, true] { for (what, a, b) in [("come", "", "come"), ("go", "come", ""), ("words", "w", "w x"), ("color", "c", "c x"), ("empty box", "", "empty")] {
        if own && (what == "go" || named < 1) { continue; }
        let (mut d, boxes, last) = page(depth, many, named, own, a);
        d.host.calls.clear();
        d.set_class_list(last, b);
        d.commit(320., 480.);
        let (mut kinds, mut told): (BTreeMap<String, usize>, Vec<String>) = Default::default();
        for call in &d.host.calls {
            let text = format!("{call:?}");
            *kinds.entry(text.split(|c: char| !c.is_alphanumeric()).next().unwrap().to_owned()).or_default() += 1;
            if let HostCall::SetA11y { view, a11y } = call && let Some(i) = boxes.iter().position(|&n| MockViewId((*n).view as usize) == *view) { if told.len() < 3 { told.push(format!("box {i} role {} {:?}", a11y.role, a11y.label.chars().take(12).collect::<String>())); } }
        }
        let calls = d.host.calls.len();
        let (f, other, _) = page(depth, many, named, own, b);
        let wrong = boxes.iter().zip(&other).filter(|&(&x, &y)| name(&d, x) != name(&f, y)).count();
        println!("CALLS depth {depth} texts {many} named {named} own {own} {what}: {calls} {kinds:?} wrong names {wrong} {told:?}");
    } } }
} }
#[test]
fn rv_calls() { std::thread::Builder::new().stack_size(1 << 30).spawn(run).unwrap().join().unwrap(); }
