//! Reads pages from ACC_IN, and writes what the core draws and hits to ACC_OUT. It asserts nothing.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{events::hit_test, node::Node, tags::Tag};
use std::{ffi::c_void, fmt::Write, ptr::null_mut};
use support::{MockDoc as Doc, mock_doc};

fn order(doc: &Doc, view: *mut c_void, out: &mut Vec<*mut c_void>) {
    out.push(view);
    for child in &doc.host.views[&bake_host::MockViewId(view as usize)].children { order(doc, child.0 as *mut c_void, out) }
}

#[test]
fn acc_order() {
    let text = std::fs::read_to_string(std::env::var("ACC_IN").unwrap()).unwrap();
    let mut out = String::new();
    for page in text.split("\nE\n").filter(|page| !page.trim().is_empty()) {
        let mut doc = mock_doc();
        let mut nodes: Vec<*mut Node> = vec![];
        let mut slots = vec![];
        let mut seen: Option<Vec<*mut c_void>> = None;
        let mut id = "";
        for line in page.lines() {
            let f: Vec<&str> = line.split('\t').collect();
            unsafe {
                match f[0] {
                    "S" => { id = f[1]; doc.load_stylesheet(f[2]) }
                    "N" => {
                        let tag = match f[2] { "View" => Tag::View, "ScrollView" => Tag::ScrollView, "List" => Tag::List, "Custom" => Tag::Custom, other => panic!("{other}") };
                        let node = doc.create_node(tag);
                        doc.set_class_list(node, &format!("n{}", nodes.len()));
                        let parent = f[1].parse::<usize>().map_or(doc.root, |at| nodes[at]);
                        doc.insert_node(parent, node, null_mut());
                        if f[3] != "-" { doc.set_attr(node, "role", Some(f[3])) }
                        if f[4] != "0" { doc.bind_keyboard(node, f[4].parse().unwrap(), 0., 0.) }
                        if f[5] != "-" { slots.push((node, f[5].parse::<u32>().unwrap(), f[6].parse::<f32>().unwrap())) }
                        nodes.push(node);
                    }
                    "Q" => {
                        if seen.is_none() {
                            doc.commit(240., 240.);
                            for &(node, row, y) in &slots { doc.set_list_slot_layout(node, Some(row), 0., y) }
                            let mut views = vec![];
                            order(&doc, (*doc.root).view, &mut views);
                            seen = Some(views);
                        }
                        let (t, o): (usize, usize) = (f[1].parse().unwrap(), f[2].parse().unwrap());
                        let at = |n: usize| seen.as_ref().unwrap().iter().position(|&v| v == (*nodes[n]).view).unwrap();
                        let hit = hit_test(doc.root, &doc.overlays, f[3].parse().unwrap(), f[4].parse().unwrap());
                        let hit = nodes.iter().position(|&n| n == hit).map_or(-1, |n| n as i32);
                        writeln!(out, "{id}\t{}\t{hit}", i32::from(at(t) > at(o))).unwrap();
                    }
                    other => panic!("{other}"),
                }
            }
        }
    }
    std::fs::write(std::env::var("ACC_OUT").unwrap(), out).unwrap();
}
