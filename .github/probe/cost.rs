//! What a frame costs: CASE NODES FRAMES from the environment, read with callgrind.
#![allow(unsafe_op_in_unsafe_fn, unused_imports)]
mod support;
use bake_core::{node::Node, tags::Tag};
use std::ptr::null_mut;
#[test]
fn cost() {
    let env = |name: &str| std::env::var(name).unwrap();
    let (case, nodes, frames) = (env("CASE"), env("NODES").parse::<usize>().unwrap(), env("FRAMES").parse::<usize>().unwrap());
    println!("SIZE Node {} StyleComputed {}", std::mem::size_of::<Node>(), std::mem::size_of::<bake_core::style::StyleComputed>());
    if case.starts_with("ends") { return unsafe { ends(case == "endsout", nodes, frames) }; }
    unsafe {
        let mut doc = support::mock_doc();
        doc.load_stylesheet("body { margin: 0 } .b { width: 20px; height: 1px; flex-shrink: 0 } .t { transition: transform 10000000ms linear }");
        let root = doc.root;
        for _ in 0..nodes { let n = doc.create_node(Tag::View); doc.set_class_list(n, "b"); doc.insert_node(root, n, null_mut()); }
        let ball = doc.create_node(Tag::View);
        doc.set_attr(ball, "style", Some("position: absolute; top: 0; left: 0; width: 20px; height: 20px"));
        if case == "animation" { doc.set_class_list(ball, "t"); }
        doc.insert_node(root, ball, null_mut());
        doc.commit(280., 160.);
        if case == "animation" {
            doc.set_attr(ball, "style", Some("position: absolute; top: 0; left: 0; width: 20px; height: 20px; transform: translateX(100px)"));
            doc.commit(280., 160.);
            doc.tick_motion_and_flush(0.);
        }
        let at = doc.host.calls.len() + doc.host.page_heights.len();
        let runs = doc.layout_runs;
        for i in 0..frames {
            match case.as_str() {
                "animation" => { doc.tick_motion_and_flush(16. * (i + 1) as f64); }
                "direct" => { doc.set_transform_direct(ball, bake_core::style::Transform2D { tx: (i % 90 + 1) as f32, ..Default::default() }); doc.commit(280., 160.); }
                "style" => {
                    use bake_core::style_keys::{StyleKey, UNIT_POINT};
                    doc.set_style(ball, StyleKey::TranslateY, (i % 90 + 1) as f64, UNIT_POINT);
                    doc.commit(280., 160.);
                }
                _ => {
                    let y = if case == "inside" { i % 90 + 1 } else { 6000 + i };
                    doc.set_attr(ball, "style", Some(&format!("position: absolute; top: 0; left: 0; width: 20px; height: 20px; transform: translateY({y}px)")));
                    doc.commit(280., 160.);
                }
            }
        }
        println!("HOSTCALLS {}/{}", doc.host.calls.len() + doc.host.page_heights.len() - at, doc.layout_runs - runs);
    }
}

/// 20 pages, each with a transition in its middle. `frames` of them get their last frame.
unsafe fn ends(out: bool, nodes: usize, frames: usize) {
    let y = if out { 6000 } else { 50 };
    let mut docs: Vec<_> = (0..20).map(|_| {
        let mut doc = support::mock_doc();
        doc.load_stylesheet(&format!("body {{ margin: 0 }} .b {{ width: 20px; height: 1px; flex-shrink: 0 }} .t {{ transform: translateX(0) }} .t:hover {{ transform: translateY({y}px); transition: transform 100ms linear }}"));
        let root = doc.root;
        for _ in 0..nodes { let n = doc.create_node(Tag::View); doc.set_class_list(n, "b"); doc.insert_node(root, n, null_mut()); }
        let ball = doc.create_node(Tag::View);
        doc.set_class_list(ball, "t");
        doc.set_attr(ball, "style", Some("position: absolute; top: 0; left: 0; width: 20px; height: 20px"));
        doc.insert_node(root, ball, null_mut());
        doc.commit(280., 160.);
        doc.input.set_hover(ball);
        doc.commit(280., 160.);
        doc.tick_motion_and_flush(0.);
        doc.tick_motion_and_flush(50.);
        doc
    }).collect();
    let (mut calls, mut runs) = (0, 0);
    for doc in docs.iter_mut().take(frames) {
        let (at, before) = (doc.host.calls.len() + doc.host.page_heights.len(), doc.layout_runs);
        doc.tick_motion_and_flush(100.);
        calls += doc.host.calls.len() + doc.host.page_heights.len() - at;
        runs += doc.layout_runs - before;
    }
    println!("HOSTCALLS {calls}/{runs}");
}
