//! The core's answer for every case of RV_IN: hit at two points, then the topmost box in the mock host's view tree there.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{events::{hit_test, paint_children}, node::Node, tags::Tag};
use bake_host::{MockHostConfig, MockViewId};
use serde_json::Value;
use std::{collections::HashMap, ptr::null_mut};
use support::{MockDoc, mock_doc};

unsafe fn make(doc: &mut MockDoc, tag: &str, native: bool) -> *mut Node {
    if tag == "Custom" && native { let id = doc.register_custom_view("Panes"); return doc.create_custom_node(id); }
    doc.create_node(Tag::from_name(tag).unwrap())
}
unsafe fn shown(doc: &MockDoc, nodes: &[*mut Node], skip: &[bool], px: f32, py: f32) -> i64 {
    let of: HashMap<usize, usize> = nodes.iter().enumerate().map(|(i, &n)| ((*n).view as usize, i)).collect();
    unsafe fn walk(doc: &MockDoc, of: &HashMap<usize, usize>, nodes: &[*mut Node], skip: &[bool], view: MockViewId, o: (f32, f32), p: (f32, f32), top: &mut i64) {
        for c in &doc.host.views[&view].children {
            let st = &doc.host.views[c]; let f = st.frame.unwrap_or_default(); let (tx, ty) = st.transform.map_or((0., 0.), |(t, _, _)| (t.tx, t.ty));
            let (mut x, mut y) = (o.0 + f.x + tx, o.1 + f.y + ty);
            if let Some(&i) = of.get(&c.0) { let (lx, ly) = bake_core::node::list_slot_offset(nodes[i]); x += lx; y += ly;
                if !skip[i] && p.0 >= x && p.0 < x + f.w && p.1 >= y && p.1 < y + f.h { *top = i as i64; } }
            walk(doc, of, nodes, skip, *c, (x, y), p, top);
        }
    }
    let mut top = -1; walk(doc, &of, nodes, skip, MockHostConfig::ROOT_ID, (0., 0.), (px, py), &mut top); top
}
#[test]
fn rv_order() {
    let Ok(path) = std::env::var("RV_IN") else { return };
    let step: usize = std::env::var("RV_STEP").ok().and_then(|s| s.parse().ok()).unwrap_or(1);
    let all: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let (css, cases) = (all["css"].as_str().unwrap(), all["cases"].as_array().unwrap());
    let out: Vec<String> = std::thread::scope(|s| { let hs: Vec<_> = (0..4usize).map(|t| s.spawn(move || { let mut out = String::new();
        for c in cases.iter().step_by(step).skip(t).step_by(4) { unsafe {
            let mut doc = mock_doc(); doc.load_stylesheet(css); let mut nodes: Vec<*mut Node> = vec![]; let mut skip = vec![];
            for n in c["n"].as_array().unwrap() { let (p, tag, cls, role) = (n[0].as_i64().unwrap(), n[1].as_str().unwrap(), n[2].as_str().unwrap(), n[3].as_str().unwrap());
                let node = make(&mut doc, tag, true); doc.set_class_list(node, cls); if !role.is_empty() { doc.set_attr(node, "role", Some(role)); }
                let parent = if p < 0 { doc.root } else { nodes[p as usize] }; doc.insert_node(parent, node, null_mut()); nodes.push(node); skip.push(cls.contains("pw") || cls == "con" || cls == "con rel"); }
            doc.commit(240., 200.);
            let hit = |x| { let h = hit_test(doc.root, &doc.overlays, x, 30.); nodes.iter().position(|&n| n == h).map_or(-1, |i| i as i64) };
            let r: Vec<_> = nodes.iter().map(|&n| { let r = doc.node_rect(n); format!("{},{},{},{}", r.x, r.y, r.w, r.h) }).collect();
            out += &format!("{}\t{} {} {} {}\t{}\n", c["k"].as_str().unwrap(), hit(50.), hit(120.), shown(&doc, &nodes, &skip, 50., 30.), shown(&doc, &nodes, &skip, 120., 30.), r.join(";"));
        } } out })).collect(); hs.into_iter().map(|h| h.join().unwrap()).collect() });
    std::fs::write(std::env::var("RV_OUT").unwrap(), out.concat()).unwrap();
}
/// A List with a style (`bake-list`, rows in the flow) and one without (packages/react/src/list.js VirtualDivList: a plain box with absolute rows).
#[test]
fn rv_list() { unsafe {
    let doc = mock_doc(); println!("LIST root display {} (1 is block)", (*doc.root).computed.display);
    for styled in [true, false] { for css in ["", "opacity:.5", "transform:translateX(3px)", "isolation:isolate", "z-index:0", "z-index:1", "opacity:.5;z-index:1"] { for rel in [false, true] { for deep in [false, true] {
        let mut doc = mock_doc();
        doc.load_stylesheet(&format!("body{{margin:0}} .list{{width:100px;height:200px}} .port{{position:relative;height:128px;width:100px}} .row{{width:100%;height:64px;flex-shrink:0}} .r0{{position:absolute;left:0;right:0;top:0;height:64px}} .r1{{position:absolute;left:0;right:0;top:64px;height:64px}} .box{{{css};{}height:100px;flex-shrink:0}} .next{{height:64px}}", if rel { "position:relative;" } else { "" }));
        let root = doc.root; let mut add = |doc: &mut MockDoc, p: *mut Node, tag: Tag, c: &str| { let n = doc.create_node(tag); doc.set_class_list(n, c); doc.insert_node(p, n, null_mut()); n };
        let list = add(&mut doc, root, if styled { Tag::List } else { Tag::View }, if styled { "list" } else { "port" });
        let a = add(&mut doc, list, Tag::View, if styled { "row" } else { "r0" }); let w = if deep { add(&mut doc, a, Tag::View, "") } else { a }; let layer = add(&mut doc, w, Tag::View, "box");
        let b = add(&mut doc, list, Tag::View, if styled { "row" } else { "r1" }); let next = add(&mut doc, b, Tag::View, "next");
        doc.commit(240., 200.); if styled { doc.set_list_slot_layout(a, Some(0), 0., 0.); doc.set_list_slot_layout(b, Some(1), 0., 64.); }
        let h = hit_test(root, &doc.overlays, 50., 80.); let nodes = [list, a, layer, b, next]; let s = shown(&doc, &nodes, &[true, true, false, true, false], 50., 80.);
        println!("LIST {} | {css} | {} | {} | hit {} | shown {} | order {}", if styled { "with style" } else { "without style" }, if rel { "relative" } else { "static" }, if deep { "in a wrapper" } else { "direct" },
            if h == layer { "box" } else if h == next { "next row" } else { "?" }, match s { 2 => "box", 4 => "next row", _ => "?" }, paint_children(list, &doc.overlays).len());
    } } } }
} }
