//! Only the work of RV_N changes, each with its commit, after the first screen. Counted from outside (callgrind), N and 2N.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, style_keys::{HANDLER_CHANGE, HANDLER_PRESS}, tags::Tag};
use bake_host::HostCall;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};
unsafe fn add(d: &mut MockDoc, parent: *mut Node, tag: Tag, attrs: &[(&str, &str)], text: &str) -> *mut Node {
    let n = d.create_node(tag);
    for (k, v) in attrs { d.set_attr(n, k, Some(v)); }
    if !text.is_empty() { d.set_text(n, text); }
    d.insert_node(parent, n, null_mut());
    n
}
/// What `input-props.js` sends for one new value.
unsafe fn value(d: &mut MockDoc, n: *mut Node, v: usize) {
    d.set_attr(n, "type", Some("range")); d.set_attr(n, "min", Some("0")); d.set_attr(n, "max", Some("1000000"));
    let v = v.to_string(); d.set_attr(n, "value", Some(&v));
    d.set_custom_payload(n, &format!("{{\"min\":0,\"max\":1000000,\"value\":{v}}}"));
}
/// RV_KIND: what changes, how many rows, how deep, and what the rows are: `text`, or `label` (a text with a `for` and its field).
#[test]
fn rv_range() { unsafe {
    let kind = std::env::var("RV_KIND").unwrap_or_default(); let n: usize = std::env::var("RV_N").ok().and_then(|v| v.parse().ok()).unwrap_or(0);
    if kind == "build" { println!("DEBUG ASSERTIONS {}", cfg!(debug_assertions)); return; } if n == 0 { return; }
    let p: Vec<&str> = kind.split('-').collect(); let (what, rows, depth, row) = (p[0], p[1].parse::<usize>().unwrap(), p[2].parse::<usize>().unwrap(), p[3]);
    let mut d = mock_doc(); let d = &mut *d; let root = d.root;
    d.set_stylesheet("a", ".p { color: black }");
    for i in 0..rows { let r = add(d, root, Tag::View, &[("class", "p")], ""); let id = format!("f{i}");
        if row == "label" { add(d, r, Tag::Text, &[("for", &id)], &format!("label {i:04}")); add(d, r, Tag::TextInput, &[("id", &id)], ""); } else { add(d, r, Tag::Text, &[("class", "p")], &format!("text number {i:04}")); } }
    let mut at = root; for _ in 0..depth { at = add(d, at, Tag::View, &[], ""); }
    let (named, what) = (what.ends_with("id"), what.trim_end_matches("id")); let count = if what == "hundred" { 100 } else { 1 };
    let ranges: Vec<*mut Node> = (0..count).map(|k| { let id = format!("s{k}"); let attrs = [("id", id.as_str())]; let s = add(d, at, Tag::Slider, &attrs[..usize::from(named)], ""); value(d, s, 0); if what == "handled" { d.set_handlers(s, HANDLER_CHANGE); } s }).collect();
    let button = add(d, at, Tag::View, &[], ""); add(d, button, Tag::Text, &[], "press");
    d.commit(320., 480.); d.host.calls.clear();
    for i in 1..=n {
        match what {
            "range" | "hundred" => for &s in &ranges { value(d, s, i); },
            "handled" => { value(d, ranges[0], i); d.set_handlers(ranges[0], HANDLER_CHANGE); }
            "parent" => {}
            "press" => d.set_handlers(button, if i % 2 == 1 { HANDLER_PRESS } else { 0 }),
            _ => unreachable!(),
        }
        d.commit(320., 480.);
    }
    let names = d.host.calls.iter().filter(|c| matches!(c, HostCall::SetA11y { .. })).count();
    println!("CALLS {} names {names}", d.host.calls.len());
} }
