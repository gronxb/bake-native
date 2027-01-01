//! `RV_N` commits that each change one text of 1,000. For callgrind: the difference of two values of `RV_N` is the cost without the setup.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, tags::Tag};
use std::ptr::null_mut;
use support::mock_doc;
#[test]
fn rv_ir() { unsafe {
    let n: usize = std::env::var("RV_N").unwrap().parse().unwrap();
    let style = std::env::var("RV_STYLE").unwrap();
    let mut d = mock_doc();
    d.set_stylesheet("a", &format!(".p {{ color: black; {style} }}"));
    let root = d.root;
    let nodes: Vec<*mut Node> = (0..1000).map(|i| { let n = d.create_node(Tag::Text); d.set_class_list(n, "p"); d.set_text(n, &format!("text number {i:04}")); d.insert_node(root, n, null_mut()); n }).collect();
    d.commit(320., 480.);
    d.host.calls.clear(); d.host.calls.reserve(100_000);
    for i in 0..n {
        d.set_text(nodes[i * 7 % 1000], &format!("text number {:04}", 2000 + i));
        d.commit(320., 480.);
    }
    println!("CALLS {}", d.host.calls.len());
} }
