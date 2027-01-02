//! Probe: the boxes of each page, how far the page and each scroller go, and the boxes at the end.
#![allow(unsafe_op_in_unsafe_fn, dangerous_implicit_autorefs)]
mod support;
use bake_core::events::bounding_client_rect;
use bake_core::node::Node;
use bake_core::tags::Tag;
use serde_json::{Value, json};
use std::ptr::null_mut;
use support::mock_doc;
fn r2(v: f32) -> f64 { (f64::from(v) * 100.).round() / 100. }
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
    d.commit(w, h);
    let a = rects(&n);
    let from: Vec<f32> = scrollers.iter().map(|&s| { let at = (*s).scroll_x; d.scroll_to(s, -99999., 0., false); let least = (*s).scroll_x; d.scroll_to(s, at, 0., false); least }).collect();
    for &s in scrollers.iter().rev() { d.scroll_to(s, 99999., 99999., false); }
    let lim: Value = scrollers.iter().zip(&from).map(|(&s, from)| json!([r2((*s).scroll_x - from), r2((*s).scroll_y)])).collect();
    json!({"a": a, "lim": lim, "e": rects(&n)})
}
#[test]
fn dump() {
    let all: Vec<Value> = serde_json::from_str(&std::fs::read_to_string(std::env::var("P").unwrap()).unwrap()).unwrap();
    let text: String = all.iter().map(|c| unsafe { format!("{}\t{}\n", c["id"].as_str().unwrap(), run(c)) }).collect();
    std::fs::write(std::env::var("OUT").unwrap(), text).unwrap();
}
