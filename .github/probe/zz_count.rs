//! Probe: the boxes of each page, how far the page and each scroller go, and the boxes at the end.
#![allow(unsafe_op_in_unsafe_fn, dangerous_implicit_autorefs)]
mod support;
use bake_core::events::bounding_client_rect;
use bake_core::node::Node;
use bake_core::tags::Tag;
use serde_json::{Value, json};
use std::ptr::null_mut;
use support::mock_doc;
unsafe extern "C" { static BAKE_LAYOUTS: std::sync::atomic::AtomicU64; }
unsafe fn layouts() -> u64 { BAKE_LAYOUTS.load(std::sync::atomic::Ordering::Relaxed) }
fn r2(v: f32) -> f64 { (f64::from(v) * 100.).round() / 100. }
#[allow(dead_code)]
unsafe fn rects(n: &[*mut Node]) -> Value { n.iter().map(|&n| { let r = bounding_client_rect(n); json!([r2(r.x), r2(r.y), r2(r.w), r2(r.h)]) }).collect() }
unsafe fn run(c: &Value) -> Value {
    let (w, h) = (c["w"].as_f64().unwrap() as f32, c["h"].as_f64().unwrap() as f32);
    let mut d = mock_doc();
    d.set_environment(false, 1., false, "en");
    d.load_stylesheet(c["css"].as_str().unwrap());
    let root = d.root;
    let (mut n, mut scrollers): (Vec<*mut Node>, Vec<*mut Node>) = (vec![], vec![root]);
    for kid in c["kids"].as_array().unwrap() {
        let text = kid[2]["text"].as_str();
        let node = d.create_node(if text.is_some() { Tag::Text } else { Tag::View });
        d.set_attr(node, "style", kid[1].as_str());
        if let Some(text) = text { d.set_text(node, text); }
        let p = kid[0].as_i64().unwrap();
        d.insert_node(if p < 0 { root } else { n[p as usize] }, node, null_mut());
        n.push(node);
        if kid[2]["scroll"] == json!(true) { scrollers.push(node); }
    }
    let start = (layouts(), d.host.calls.len());
    d.commit(w, h);
    let first = (layouts(), d.host.calls.len());
    let last = c["kids"].as_array().unwrap().last().unwrap()[1].as_str().unwrap();
    d.set_attr(*n.last().unwrap(), "style", Some(&format!("{last}; height: 11px")));
    d.commit(w, h);
    json!([first.0 - start.0, layouts() - first.0, first.1 - start.1, d.host.calls.len() - first.1])
}
#[test]
fn dump() {
    let all: Vec<Value> = serde_json::from_str(&std::fs::read_to_string(std::env::var("P").unwrap()).unwrap()).unwrap();
    let text: String = all.iter().map(|c| unsafe { format!("{}\t{}\n", c["id"].as_str().unwrap(), run(c)) }).collect();
    std::fs::write(std::env::var("OUT").unwrap(), text).unwrap();
}
