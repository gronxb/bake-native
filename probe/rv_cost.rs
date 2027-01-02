//! Review probe: instructions of one update with its commit (callgrind, release). Not for merging.
#![allow(unsafe_op_in_unsafe_fn, dangerous_implicit_autorefs)]
mod support;
use bake_core::{node::Node, style_keys::HANDLER_PRESS, tags::Tag};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};
struct Page { d: Box<MockDoc>, sliders: Vec<*mut Node>, deep: *mut Node, press: *mut Node }
/// `rows` rows of a box, a text and, with `pressed`, a press handler; `sliders` fields; a button under `depth` boxes.
unsafe fn page(rows: usize, pressed: bool, sliders: usize, depth: usize) -> Page {
    let mut d = mock_doc(); d.load_stylesheet(".row{padding:4px}"); let root = d.root; let list = d.create_node(Tag::View); d.insert_node(root, list, null_mut());
    for i in 0..rows { let r = d.create_node(Tag::View); d.set_class_list(r, "row"); if pressed { d.set_handlers(r, HANDLER_PRESS); } let t = d.create_node(Tag::Text); d.set_text(t, &format!("row {i}")); d.insert_node(r, t, null_mut()); d.insert_node(list, r, null_mut()); }
    let sliders = (0..sliders).map(|_| { let s = d.create_node(Tag::Slider); d.set_attr(s, "aria-label", Some("Volume")); d.insert_node(root, s, null_mut()); slide(&mut d, s, 1); s }).collect();
    let mut deep = root; for _ in 0..depth { let b = d.create_node(Tag::View); d.insert_node(deep, b, null_mut()); deep = b; } let press = d.create_node(Tag::View); d.insert_node(deep, press, null_mut());
    d.commit(400., 900.); d.commit(400., 900.); Page { d, sliders, deep, press }
}
/// What `applyInputPropsPayload` and the attribute pass of the renderer send for one new value of a range.
unsafe fn slide(d: &mut MockDoc, s: *mut Node, v: usize) { let v = format!("{v}"); d.set_attr(s, "type", Some("range")); d.set_attr(s, "min", Some("0")); d.set_attr(s, "max", Some("100")); d.set_attr(s, "step", Some("1")); d.set_attr(s, "value", Some(&v)); d.set_custom_payload(s, &format!("{{\"min\":0,\"max\":100,\"value\":{v},\"step\":1}}")); }
#[inline(never)] #[unsafe(no_mangle)]
unsafe fn rv_measured(p: &mut Page, what: &str, rounds: usize) { let mut calls = 0; for i in 0..rounds { match what {
    "slide" => { let s = p.sliders[0]; slide(&mut p.d, s, 2 + i); } "slide all" => { for k in 0..p.sliders.len() { let s = p.sliders[k]; slide(&mut p.d, s, 2 + i); } }
    "press on and off" => { let n = p.press; p.d.set_handlers(n, if i % 2 == 0 { HANDLER_PRESS } else { 0 }); } "same handlers" => { let n = p.press; let m = (*n).handlers; p.d.set_handlers(n, m); } _ => panic!() }
    p.d.commit(400., 900.); calls += p.d.host.calls.len(); p.d.host.calls.clear(); } let _ = p.deep; println!("CALLS {calls} in {rounds} commits"); }
#[test]
fn rv_cost() { let Ok(c) = std::env::var("RV_COST") else { return }; let v: Vec<&str> = c.split('|').collect(); let n = |i: usize| v[i].parse::<usize>().unwrap(); unsafe { let mut p = page(n(1), v[2] == "press", n(3), n(4)); let mut w = v[0]; if w == "slide id" { w = "slide"; let s = p.sliders[0]; p.d.set_attr(s, "id", Some("volume")); p.d.commit(400., 900.); } p.d.commit(400., 900.); p.d.host.calls.clear(); rv_measured(&mut p, w, 20); } }
