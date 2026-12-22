//! Batch layout probe for comparing `bake-core` (Taffy 0.16 + `bake-css`) layout rects against
//! Playwright Chromium `getBoundingClientRect()`. Reads a JSON array of cases from stdin and
//! writes a JSON array of `{ id, rects }` results to stdout.

#![allow(unsafe_op_in_unsafe_fn)]

use bake_core::doc::Doc;
use bake_host::MockHostConfig;
use bake_core::node::Node;
use bake_core::tags::Tag;
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::io::Read;

#[path = "../tests/support/mono.rs"]
mod mono;

fn tag_from_name(name: &str) -> Tag {
    match name {
        "div" => Tag::View,
        "input" | "textarea" => Tag::TextInput,
        "span" => Tag::Text,
        _ => panic!("unsupported layout fixture tag: {name}"),
    }
}

unsafe fn build_node(
    doc: &mut Doc<MockHostConfig>,
    parent: *mut Node,
    v: &Value,
    path: &str,
    key_paths: &mut BTreeMap<String, String>,
) {
    let tag = v.get("tag").and_then(Value::as_str).unwrap_or("div");
    let node = doc.create_node(tag_from_name(tag));
    if tag == "textarea" { doc.set_attr(node, "multiline", Some("true")); }
    if let Some(text) = v.get("text").and_then(Value::as_str) { doc.set_text(node, text); }
    if let Some(id) = v.get("id").and_then(Value::as_str) {
        doc.set_attr(node, "id", Some(id));
    }
    if let Some(classes) = v.get("classes").and_then(Value::as_array) {
        let joined: Vec<&str> = classes.iter().filter_map(Value::as_str).collect();
        if !joined.is_empty() {
            doc.set_class_list(node, &joined.join(" "));
        }
    }
    if let Some(attrs) = v.get("attrs").and_then(Value::as_object) {
        for (k, val) in attrs {
            if let Some(s) = val.as_str() {
                doc.set_attr(node, k, Some(s));
            }
        }
    }
    doc.insert_node(parent, node, std::ptr::null_mut());
    if let Some(key) = v.get("key").and_then(Value::as_str) {
        key_paths.insert(key.to_owned(), path.to_owned());
    }
    if let Some(children) = v.get("children").and_then(Value::as_array) {
        for (i, child) in children.iter().enumerate() {
            let child_path = format!("{path}/{i}");
            build_node(doc, node, child, &child_path, key_paths);
        }
    }
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).expect("read stdin");
    let cases: Vec<Value> = serde_json::from_str(&input).expect("parse json array");

    let mut results = Vec::with_capacity(cases.len());
    for c in &cases {
        let id = c.get("id").and_then(Value::as_str).unwrap_or("");
        let css = c.get("css").and_then(Value::as_str).unwrap_or("");
        let vp = c.get("viewport").and_then(Value::as_array);
        let vw = vp.and_then(|a| a.first()).and_then(Value::as_f64).unwrap_or(400.0) as f32;
        let vh = vp.and_then(|a| a.get(1)).and_then(Value::as_f64).unwrap_or(300.0) as f32;

        let mut key_paths = BTreeMap::new();
        let dump = unsafe {
            let mut doc = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
            doc.dpr = 1.0;
            mono::install(&mut doc);
            // Fixtures describe regular block boxes. Keep their initial CSS local to the harness.
            doc.load_stylesheet(&format!(
                ":where(bake-container) {{ display:block; flex-direction:row; box-sizing:content-box }} {css}"
            ));
            let root = doc.root;
            if let Some(tree) = c.get("tree") {
                build_node(&mut doc, root, tree, "0", &mut key_paths);
            }
            doc.commit(vw, vh);
            doc.layout_dump_json()
        };

        let dump_val: Value = serde_json::from_str(&dump).expect("valid dump json");
        let mut path_rects: BTreeMap<String, Value> = BTreeMap::new();
        if let Some(nodes) = dump_val.get("nodes").and_then(Value::as_array) {
            for n in nodes {
                if let (Some(p), Some(r)) = (n.get("path").and_then(Value::as_str), n.get("rect")) {
                    path_rects.insert(p.to_owned(), r.clone());
                }
            }
        }
        let mut rects = serde_json::Map::new();
        for (key, path) in &key_paths {
            rects.insert(key.clone(), path_rects.get(path).cloned().unwrap_or(Value::Null));
        }
        results.push(json!({ "id": id, "rects": rects }));
    }

    println!("{}", serde_json::to_string(&results).expect("serialize output"));
}
