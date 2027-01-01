#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::node::{Node, RV_VISITS};
use bake_core::tags::Tag;
use std::{collections::BTreeMap, ptr::null_mut, sync::atomic::Ordering::Relaxed};
use support::{MockDoc, mock_doc};

unsafe fn add(doc: &mut MockDoc, parent: *mut Node, tag: Tag, style: &str) -> *mut Node {
    let node = doc.create_node(tag);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(parent, node, null_mut());
    node
}

unsafe fn fill(doc: &mut MockDoc, node: *mut Node, tree: &str) {
    match tree {
        "1000 direct" => for _ in 0..1000 { add(doc, node, Tag::View, "width: 300px; height: 20px; flex-shrink: 0"); },
        "10 x 100" => for _ in 0..10 {
            let card = add(doc, node, Tag::View, "width: 300px; height: 2000px; flex-shrink: 0");
            for _ in 0..100 { add(doc, card, Tag::View, "width: 290px; height: 20px; flex-shrink: 0"); }
        },
        "50 levels" => {
            let mut at = node;
            for _ in 0..50 { at = add(doc, at, Tag::View, "width: 300px; height: 250px; flex-shrink: 0"); }
        }
        "10 inner ScrollViews" => for _ in 0..10 {
            let inner = add(doc, node, Tag::ScrollView, "width: 300px; height: 100px; flex-shrink: 0; direction: ltr");
            add(doc, inner, Tag::View, "width: 500px; height: 300px; flex-shrink: 0");
        },
        "fits" => { add(doc, node, Tag::View, "width: 50px; height: 50px"); }
        _ => unreachable!(),
    }
}

#[test]
fn rv_cost() {
    unsafe {
        let trees = ["1000 direct", "10 x 100", "50 levels", "10 inner ScrollViews"];
        let mut rows = vec![];
        for tree in trees {
            rows.push((tree, "rtl", "column", "hidden auto", "clip auto", "start moves"));
            rows.push((tree, "ltr", "column-reverse", "auto hidden", "auto clip", "start moves"));
            rows.push((tree, "ltr", "column", "auto hidden", "auto clip", "range only"));
            rows.push((tree, "ltr", "column", "hidden", "hidden clip", "plain View"));
            rows.push((tree, "rtl", "column", "hidden auto", "hidden auto; background-color: red", "colour"));
            rows.push((tree, "rtl", "column", "clip auto", "clip auto; background-color: red", "colour"));
        }
        rows.push(("fits", "rtl", "column", "hidden auto", "clip auto", "range stays"));
        rows.push(("fits", "ltr", "column", "auto hidden", "auto clip", "range stays"));
        for (tree, dir, flow, from, to, what) in rows {
            for scrolled in [false, true] {
                let mut doc = mock_doc();
                doc.load_stylesheet(&format!(".s {{ width: 100px; height: 100px; flex-shrink: 0; direction: {dir}; flex-direction: {flow}; overflow: {from} }} .s:active {{ overflow: {to} }}"));
                let root = doc.root;
                let node = add(&mut doc, root, Tag::View, "");
                doc.set_class_list(node, "s");
                fill(&mut doc, node, tree);
                doc.commit(390., 844.);
                if scrolled { doc.scroll_to(node, if dir == "rtl" { -60. } else { 60. }, if flow == "column" { 30. } else { -30. }, false); doc.commit(390., 844.); }
                for (way, active) in [("on", node), ("off", null_mut())] {
                    let (layouts, visits) = (doc.layout_runs, RV_VISITS.load(Relaxed));
                    (doc.host.calls.clear(), doc.host.scroll_ranges.clear(), doc.host.scroll_events.clear());
                    doc.input.set_active(active);
                    let stats = doc.commit(390., 844.);
                    let mut calls = BTreeMap::new();
                    for call in &doc.host.calls { *calls.entry(format!("{call:?}").split([' ', '{', '(']).next().unwrap().to_owned()).or_insert(0) += 1; }
                    println!("COST {tree} | {what}: {dir} {flow} {from} -> {to} {way} scrolled {scrolled} | layouts {} restyle visits {} apply visits {} calls {} {calls:?} ranges {} events {}",
                        doc.layout_runs - layouts, stats.nodes_visited, RV_VISITS.load(Relaxed) - visits, doc.host.calls.len(), doc.host.scroll_ranges.len(), doc.host.scroll_events.len());
                }
            }
        }
    }
}
