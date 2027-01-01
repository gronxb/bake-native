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
    if case == "measure" { return unsafe { measure() }; }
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
        let from = (doc.host.calls.len(), doc.host.page_heights.len());
        let at = doc.host.calls.len() + doc.host.page_heights.len();
        let runs = doc.layout_runs;
        toggle();
        let begin = std::time::Instant::now();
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
        let nanos = begin.elapsed().as_nanos();
        toggle();
        println!("NANOS {}", nanos / frames.max(1) as u128);
        println!("HOSTCALLS {}/{}", doc.host.calls.len() + doc.host.page_heights.len() - at, doc.layout_runs - runs);
        println!("KINDS {case} {nodes}: {:?}", kinds(&doc, from));
    }
}

/// Callgrind counts only between two of these (`--collect-atstart=no`), so the page's own construction is in no count. Nothing happens without valgrind.
#[inline(never)]
fn toggle() {
    let request: [u64; 6] = [0x4354_0002, 0, 0, 0, 0, 0];
    unsafe { std::arch::asm!("rol rdi, 3", "rol rdi, 13", "rol rdi, 61", "rol rdi, 51", "xchg rbx, rbx", inout("rax") request.as_ptr() => _, inout("rdx") 0u64 => _) };
}

/// 20 pages, each with a transition in its middle. `frames` of them get their last frame.
unsafe fn ends(out: bool, nodes: usize, frames: usize) {
    let y = if out { 6000 } else { 50 };
    let mut docs: Vec<_> = (0..frames.max(20)).map(|_| {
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
    let (mut calls, mut runs, mut nanos) = (0, 0, 0);
    let mut all = std::collections::BTreeMap::new();
    for doc in docs.iter_mut().take(frames) {
        let from = (doc.host.calls.len(), doc.host.page_heights.len());
        let (at, before) = (doc.host.calls.len() + doc.host.page_heights.len(), doc.layout_runs);
        toggle();
        let begin = std::time::Instant::now();
        doc.tick_motion_and_flush(100.);
        nanos += begin.elapsed().as_nanos();
        toggle();
        calls += doc.host.calls.len() + doc.host.page_heights.len() - at;
        runs += doc.layout_runs - before;
        for (kind, n) in kinds(doc, from) { *all.entry(kind).or_insert(0) += n; }
    }
    println!("NANOS {}", nanos / frames.max(1) as u128);
    println!("HOSTCALLS {calls}/{runs}");
    println!("KINDS ends, out {out}, {nodes}: {all:?}");
}

/// How many texts the host measures: in a commit that changes only words, in a frame of an animation, and in a page without one.
unsafe fn measure() {
    const LONG: &str = "one two three four five six seven eight nine ten eleven twelve";
    for (name, class, words, ticks) in [
        ("price, nothing moves", "", ["1.10", "1.25"], false), ("long words, nothing moves", "", [LONG, "a b c d e f g h i j k l m"], false),
        ("price, box moved before", "at", ["1.10", "1.25"], false), ("long words, box moved before", "at", [LONG, "a b c d e f g h i j k l m"], false),
        ("price in a moving box", "go", ["1.10", "1.25"], true), ("long words in a moving box", "go", [LONG, "a b c d e f g h i j k l m"], true),
        ("moving box, same words", "go", ["1.00", "1.00"], true), ("another box moves", "other", ["1.10", "1.25"], true),
    ] {
        let mut doc = support::mock_doc();
        doc.load_stylesheet("body { margin: 0 } @keyframes go { from { transform: translateY(0) } to { transform: translateY(900px) } } .go { animation: go 10000ms linear } .at { transform: translateY(40px) }");
        let root = doc.root;
        let (outer, other, text, below) = (doc.create_node(Tag::View), doc.create_node(Tag::View), doc.create_node(Tag::Text), doc.create_node(Tag::View));
        doc.set_class_list(if class == "other" { other } else { outer }, if class == "other" { "go" } else { class });
        doc.set_attr(text, "style", Some("font-size: 16px; line-height: 20px; width: 50px; height: 20px"));
        doc.set_attr(below, "style", Some("height: 800px; flex-shrink: 0"));
        doc.insert_node(root, outer, null_mut()); doc.insert_node(root, other, null_mut()); doc.insert_node(outer, text, null_mut()); doc.insert_node(root, below, null_mut());
        doc.set_text(text, "1.00"); doc.commit(390., 844.);
        if ticks { doc.tick_motion_and_flush(0.); }
        let count = |doc: &support::MockDoc| doc.host.calls.iter().filter(|c| matches!(c, bake_host::HostCall::MeasureText { .. })).count();
        let (at, runs) = (count(&doc), doc.layout_runs);
        for i in 0..100 {
            // New words each time.
            let to = if words[0] == words[1] { words[0].to_string() } else if words[0].len() < 9 { format!("1.{:02}", i) } else { format!("{} {i}", words[i % 2]) };
            doc.set_text(text, &to); doc.commit(390., 844.);
            if ticks { doc.tick_motion_and_flush(16. * (i + 1) as f64); }
        }
        println!("MEASURE {name}: {} measures, {} layouts in 100 updates", count(&doc) - at, doc.layout_runs - runs);
    }
}

/// The calls since `from`, by kind. The heights of the page are a list of their own in this host.
fn kinds(doc: &support::MockDoc, from: (usize, usize)) -> std::collections::BTreeMap<String, usize> {
    let mut all = std::collections::BTreeMap::new();
    for call in &doc.host.calls[from.0..] { *all.entry(format!("{call:?}").split(|c: char| !c.is_alphanumeric()).next().unwrap().to_string()).or_insert(0) += 1; }
    let heights = &doc.host.page_heights[from.1..];
    if !heights.is_empty() { all.insert("set_page_height".into(), heights.len()); }
    let same = heights.windows(2).filter(|pair| pair[0] == pair[1]).count();
    if same > 0 { all.insert("set_page_height, same value".into(), same); }
    all
}
