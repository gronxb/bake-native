//! RV_N state changes with `RV_CASE=<depth>-<texts>-<color|words|come>`: callgrind counts the difference of two values of RV_N.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::tags::Tag;
use std::ptr::null_mut;
use support::mock_doc;
fn run() { unsafe {
    let n: usize = std::env::var("RV_N").unwrap().parse().unwrap();
    let case = std::env::var("RV_CASE").unwrap(); let p: Vec<&str> = case.split('-').collect();
    let (depth, many): (usize, usize) = (p[0].parse().unwrap(), p[1].parse().unwrap());
    let (base, on) = match p[2] { "color" => ("content: '*'; color: black", "color: red"), "words" => ("content: '*'", "content: '+'"), _ => ("color: black", "content: '+'") };
    let mut d = mock_doc(); d.set_stylesheet("a", &format!(".t::after {{ {base} }} .on .t::after {{ {on} }}"));
    let mut last = d.root; let mut shared = last;
    for i in 0..depth { let v = d.create_node(Tag::View); if i == 0 { d.set_attr(v, "role", Some("button")); } d.insert_node(last, v, null_mut()); last = v; shared = v; }
    for i in 0..many { let t = d.create_node(Tag::Text); d.set_class_list(t, "t"); d.set_text(t, &format!("w{i}")); d.insert_node(last, t, null_mut()); }
    d.commit(320., 480.);
    for i in 0..n { d.host.calls.clear(); d.set_class_list(shared, if i % 2 == 0 { "on" } else { "" }); d.commit(320., 480.); }
    println!("calls in the last commit {}", d.host.calls.len());
} }
#[test]
fn rv_deep() { std::thread::Builder::new().stack_size(1 << 30).spawn(run).unwrap().join().unwrap(); }
