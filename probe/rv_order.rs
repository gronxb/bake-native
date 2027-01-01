//! For every tree of RV_IN: the boxes that the mock host draws over (50,30) and (50,80), the topmost first, and the hit.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{events::hit_test, node::Node, tags::Tag};
use bake_host::{MockHostConfig, MockViewId};
use serde_json::Value;
use std::{collections::HashMap, ptr::null_mut};
use support::{MockDoc, mock_doc};
unsafe fn walk(doc: &MockDoc, of: &HashMap<usize, usize>, nodes: &[*mut Node], view: MockViewId, o: (f32, f32), p: (f32, f32), out: &mut Vec<usize>) {
    for c in &doc.host.views[&view].children {
        let st = &doc.host.views[c]; let f = st.frame.unwrap_or_default(); let (tx, ty) = st.transform.map_or((0., 0.), |(t, _, _)| (t.tx, t.ty));
        let (mut x, mut y) = (o.0 + f.x + tx, o.1 + f.y + ty); let mut clip = false;
        if let Some(&i) = of.get(&c.0) { let n = &*nodes[i]; let (lx, ly) = bake_core::node::list_slot_offset(nodes[i]); x += lx; y += ly;
            let inside = p.0 >= x && p.0 < x + f.w && p.1 >= y && p.1 < y + f.h; if inside { out.push(i); } clip = !inside && (n.computed.overflow_x != 0 || n.computed.overflow_y != 0); }
        if !clip { walk(doc, of, nodes, *c, (x, y), p, out); }
    }
}
#[test]
fn rv_order() {
    let Ok(path) = std::env::var("RV_IN") else { return };
    let all: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let (css, cases) = (all["css"].as_str().unwrap(), all["cases"].as_array().unwrap());
    let out: Vec<String> = std::thread::scope(|s| { let hs: Vec<_> = (0..4usize).map(|t| s.spawn(move || { let mut out = String::new();
        for c in cases.iter().skip(t).step_by(4) { unsafe {
            let mut doc = mock_doc(); doc.load_stylesheet(css); let mut nodes: Vec<*mut Node> = vec![]; let mut lists = vec![];
            for (i, n) in c["n"].as_array().unwrap().iter().enumerate() { let (p, tag, cls, role, key) = (n[0].as_i64().unwrap(), n[1].as_str().unwrap(), n[2].as_str().unwrap(), n[3].as_str().unwrap(), n[4].as_u64().unwrap());
                let node = if tag == "Custom" { let id = doc.register_custom_view("Panes"); doc.create_custom_node(id) } else { doc.create_node(Tag::from_name(tag).unwrap()) };
                doc.set_class_list(node, cls); if !role.is_empty() { doc.set_attr(node, "role", Some(role)); } if tag == "List" { lists.push(i); }
                let parent = if p < 0 { doc.root } else { nodes[p as usize] }; doc.insert_node(parent, node, null_mut()); if key > 0 { doc.bind_keyboard(node, key as u8, 0., 0.); } nodes.push(node); }
            doc.commit(240., 200.);
            for l in lists { for (r, slot) in (*nodes[l]).children.clone().into_iter().enumerate() { doc.set_list_slot_layout(slot, Some(r as u32), 0., 64. * r as f32); } }
            let of: HashMap<usize, usize> = nodes.iter().enumerate().map(|(i, &n)| ((*n).view as usize, i)).collect();
            let r: Vec<String> = [30., 80.].iter().map(|&y| { let mut v = vec![]; walk(&doc, &of, &nodes, MockHostConfig::ROOT_ID, (0., 0.), (50., y), &mut v); v.reverse(); let h = hit_test(doc.root, &doc.overlays, 50., y);
                format!("{}:{}", nodes.iter().position(|&n| n == h).map_or(-1, |i| i as i64), v.iter().map(|i| i.to_string()).collect::<Vec<_>>().join(",")) }).collect();
            out += &format!("{}\t{}\n", c["k"].as_str().unwrap(), r.join(" "));
        } } out })).collect(); hs.into_iter().map(|h| h.join().unwrap()).collect() });
    std::fs::write(std::env::var("RV_OUT").unwrap(), out.concat()).unwrap();
}
