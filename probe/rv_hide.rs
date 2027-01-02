//! Review probe: a control that is hidden while its name changes. Not for merging.
#![allow(unsafe_op_in_unsafe_fn, dangerous_implicit_autorefs)]
mod support;
use bake_core::{custom_view::{CUSTOM_TYPE_PROGRESS, CUSTOM_TYPE_SELECT}, node::Node, style_keys::HANDLER_PRESS, tags::Tag};
use bake_host::HostCall;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};
const CSS: &str = ".gn{display:none}.hi{visibility:hidden}.fb{width:200px;height:20px}";
struct Page { d: Box<MockDoc>, words: *mut Node, around: *mut Node, control: *mut Node }
#[derive(Clone, Copy, PartialEq)]
struct State { hidden: bool, name: &'static str }
unsafe fn set(p: &mut Page, how: &str, by: &str, s: State, was: Option<State>) {
    if was.is_none_or(|w| w.name != s.name) { if by == "attribute" { p.d.set_attr(p.control, "aria-label", if s.name.is_empty() { None } else { Some(s.name) }); } else { p.d.set_text(p.words, s.name); } }
    if was.is_some_and(|w| w.hidden == s.hidden) { return; }
    match how { "display" => p.d.set_class_list(p.control, if s.hidden { "gn" } else { "" }), "ancestor" => p.d.set_class_list(p.around, if s.hidden { "gn" } else { "" }), "visibility" => p.d.set_class_list(p.control, if s.hidden { "hi" } else { "" }), "aria-hidden" => p.d.set_attr(p.control, "aria-hidden", if s.hidden { Some("true") } else { None }), _ => {} }
}
unsafe fn page(kind: &str, how: &str, by: &str, fixed: bool, s: State) -> Page {
    let mut d = mock_doc(); d.load_stylesheet(CSS); let root = d.root; let control = match kind { "toggle" => d.create_node(Tag::Switch), "range" => d.create_node(Tag::Slider), "spinner" => d.create_node(Tag::ActivityIndicator), "select" => d.create_custom_node(CUSTOM_TYPE_SELECT), _ => d.create_custom_node(CUSTOM_TYPE_PROGRESS) };
    let around = d.create_node(Tag::View); let words = d.create_node(Tag::Text); if fixed { d.set_class_list(words, "fb"); } d.insert_node(around, control, null_mut());
    match by { "label" => { let l = d.create_node(Tag::Text); d.set_handlers(l, HANDLER_PRESS); d.insert_node(l, words, null_mut()); d.insert_node(l, around, null_mut()); d.insert_node(root, l, null_mut()); }
        "box" => { let b = d.create_node(Tag::View); d.set_attr(b, "id", Some("t")); d.insert_node(b, words, null_mut()); d.insert_node(root, b, null_mut()); d.insert_node(root, around, null_mut()); d.set_attr(control, "aria-labelledby", Some("t")); }
        _ => { d.set_attr(words, "id", Some("t")); d.insert_node(root, words, null_mut()); d.insert_node(root, around, null_mut()); if by == "text" { d.set_attr(control, "aria-labelledby", Some("t")); } } }
    let mut p = Page { d, words, around, control }; set(&mut p, how, by, s, None); p.d.commit(320., 480.); p
}
#[test]
fn rv_hide() { let s = |hidden, name| State { hidden, name }; for kind in ["toggle", "range", "select", "spinner", "progress"] { for by in ["text", "box", "label", "attribute"] { for how in ["display", "ancestor", "visibility", "aria-hidden", "not hidden"] { for fixed in [false, true] { for (order, list) in [
    ("stays X", vec![s(false, ""), s(true, ""), s(true, "X"), s(false, "X")]), ("X and back", vec![s(false, ""), s(true, ""), s(true, "X"), s(true, ""), s(false, "")]), ("first hidden, stays X", vec![s(true, ""), s(true, "X"), s(false, "X")]), ("first hidden, X and back", vec![s(true, ""), s(true, "X"), s(true, ""), s(false, "")]), ("X goes while hidden", vec![s(false, "X"), s(true, "X"), s(true, ""), s(false, "")]), ("X, Y, back to X", vec![s(false, "X"), s(true, "X"), s(true, "Y"), s(true, "X"), s(false, "X")])] { unsafe {
    let mut p = page(kind, how, by, fixed, list[0]); let (mut first, mut second) = (String::new(), String::new()); let mut out = vec![];
    for (i, &now) in list.iter().enumerate() { if i > 0 { set(&mut p, how, by, now, Some(list[i - 1])); p.d.commit(320., 480.); } let v = (*p.control).view as usize; let mut sent = vec![];
        for c in std::mem::take(&mut p.d.host.calls) { if let HostCall::SetA11y { view, a11y } = c { if view.0 == v { sent.push(format!("{:?}", a11y.label)); if !a11y.label.is_empty() { first = a11y.label.clone(); } second = a11y.label.clone(); } } }
        out.push(format!("{{\"hidden\":{},\"want\":{:?},\"sent\":[{}],\"first\":{first:?},\"second\":{second:?}}}", now.hidden && how != "not hidden", now.name, sent.join(","))); }
    println!("HIDE {{\"kind\":{kind:?},\"by\":{by:?},\"how\":{how:?},\"fixed\":{fixed},\"order\":{order:?},\"steps\":[{}]}}", out.join(",")); } } } } } } }
