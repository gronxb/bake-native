//! WPT-aligned CSS Layout conformance runner for `bake-core` (Taffy 0.16 + `bake-css`).
//!
//! Runs fixtures from `tests/conformance/wpt/css/css-layout.json` through `Doc::commit` and
//! `Doc::layout_dump_json` (which matches Chromium `getBoundingClientRect`), enforcing a
//! zero-stale expected-failure manifest at `tests/conformance/css/layout-xfail.json`.

#![allow(unsafe_op_in_unsafe_fn)]

#[path = "support/mono.rs"]
mod mono;
mod support;
use support::mock_doc;
use support::MockDoc as Doc;
use bake_core::node::Node;
use bake_core::tags::Tag;
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;

const RECT_TOLERANCE_PX: f32 = 0.5;

#[derive(Debug, Clone)]
struct LayoutNodeSpec {
    tag: String,
    text: Option<String>,
    key: Option<String>,
    id: Option<String>,
    classes: Vec<String>,
    attrs: BTreeMap<String, String>,
    children: Vec<LayoutNodeSpec>,
}

#[derive(Debug, Clone)]
struct LayoutCase {
    id: String,
    css: String,
    viewport: [f32; 2],
    tree: LayoutNodeSpec,
    expect: BTreeMap<String, Option<[f32; 4]>>,
}

fn repo_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../..")
}

fn parse_node(v: &Value) -> LayoutNodeSpec {
    let tag = v.get("tag").and_then(Value::as_str).unwrap_or("div").to_owned();
    let key = v.get("key").and_then(Value::as_str).map(str::to_owned);
    let id = v.get("id").and_then(Value::as_str).map(str::to_owned);
    let classes = v
        .get("classes")
        .and_then(Value::as_array)
        .map(|arr| arr.iter().filter_map(Value::as_str).map(str::to_owned).collect())
        .unwrap_or_default();
    let attrs = v
        .get("attrs")
        .and_then(Value::as_object)
        .map(|obj| {
            obj.iter()
                .filter_map(|(k, val)| val.as_str().map(|s| (k.clone(), s.to_owned())))
                .collect()
        })
        .unwrap_or_default();
    let children = v
        .get("children")
        .and_then(Value::as_array)
        .map(|arr| arr.iter().map(parse_node).collect())
        .unwrap_or_default();
    let text = v.get("text").and_then(Value::as_str).map(str::to_owned);
    LayoutNodeSpec { tag, text, key, id, classes, attrs, children }
}

fn parse_viewport(v: Option<&Value>, default_vp: [f32; 2]) -> [f32; 2] {
    let Some(arr) = v.and_then(Value::as_array) else {
        return default_vp;
    };
    if arr.len() != 2 {
        return default_vp;
    }
    [
        arr[0].as_f64().unwrap_or(default_vp[0] as f64) as f32,
        arr[1].as_f64().unwrap_or(default_vp[1] as f64) as f32,
    ]
}

fn parse_rect(v: &Value) -> Option<[f32; 4]> {
    if v.is_null() {
        return None;
    }
    let arr = v.as_array().expect("expected rect array or null");
    assert_eq!(arr.len(), 4, "rect must have 4 elements [x, y, w, h]");
    Some([
        arr[0].as_f64().unwrap() as f32,
        arr[1].as_f64().unwrap() as f32,
        arr[2].as_f64().unwrap() as f32,
        arr[3].as_f64().unwrap() as f32,
    ])
}

fn load_cases() -> Vec<LayoutCase> {
    let path = repo_root().join("tests/conformance/wpt/css/css-layout.json");
    let raw = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("read {}: {e}", path.display()));
    let json: Value = serde_json::from_str(&raw).expect("parse css-layout.json");
    let default_vp = parse_viewport(json.get("viewport"), [400.0, 300.0]);
    json.get("cases")
        .and_then(Value::as_array)
        .expect("cases array")
        .iter()
        .map(|c| {
            let id = c.get("id").and_then(Value::as_str).expect("case id").to_owned();
            let css = c.get("css").and_then(Value::as_str).expect("case css").to_owned();
            let viewport = parse_viewport(c.get("viewport"), default_vp);
            let tree = parse_node(c.get("tree").expect("case tree"));
            let expect = c
                .get("expect")
                .and_then(Value::as_object)
                .expect("case expect")
                .iter()
                .map(|(k, val)| (k.clone(), parse_rect(val)))
                .collect();
            LayoutCase { id, css, viewport, tree, expect }
        })
        .collect()
}

fn load_xfails() -> BTreeSet<String> {
    let path = repo_root().join("tests/conformance/css/layout-xfail.json");
    let raw = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("read {}: {e}", path.display()));
    let json: Value = serde_json::from_str(&raw).expect("parse layout-xfail.json");
    json.get("entries")
        .and_then(Value::as_array)
        .expect("xfail entries array")
        .iter()
        .map(|e| e.get("id").and_then(Value::as_str).expect("xfail id").to_owned())
        .collect()
}

fn tag_from_name(name: &str) -> Tag {
    match name {
        // Pressable renders a button on the web and a View with role="button" on native.
        "div" | "button" => Tag::View,
        "span" => Tag::Text,
        _ => panic!("unsupported layout fixture tag: {name}"),
    }
}

unsafe fn build_subtree(
    doc: &mut Doc,
    parent: *mut Node,
    spec: &LayoutNodeSpec,
    path: &str,
    key_paths: &mut BTreeMap<String, String>,
) {
    let node = doc.create_node(tag_from_name(&spec.tag));
    if let Some(text) = &spec.text { doc.set_text(node, text); }
    if let Some(id) = &spec.id {
        doc.set_attr(node, "id", Some(id));
    }
    if !spec.classes.is_empty() {
        doc.set_class_list(node, &spec.classes.join(" "));
    }
    for (k, v) in &spec.attrs {
        doc.set_attr(node, k, Some(v));
    }
    doc.insert_node(parent, node, std::ptr::null_mut());
    if let Some(key) = &spec.key {
        key_paths.insert(key.clone(), path.to_owned());
    }
    for (i, child) in spec.children.iter().enumerate() {
        let child_path = format!("{path}/{i}");
        build_subtree(doc, node, child, &child_path, key_paths);
    }
}

fn extract_dump_rects(dump_json: &str) -> BTreeMap<String, [f32; 4]> {
    let v: Value = serde_json::from_str(dump_json).expect("valid layout_dump_json");
    let mut map = BTreeMap::new();
    if let Some(nodes) = v.get("nodes").and_then(Value::as_array) {
        for n in nodes {
            if let (Some(path), Some(rect)) = (n.get("path").and_then(Value::as_str), n.get("rect").and_then(Value::as_array)) {
                if rect.len() == 4 {
                    map.insert(
                        path.to_owned(),
                        [
                            rect[0].as_f64().unwrap() as f32,
                            rect[1].as_f64().unwrap() as f32,
                            rect[2].as_f64().unwrap() as f32,
                            rect[3].as_f64().unwrap() as f32,
                        ],
                    );
                }
            }
        }
    }
    map
}

fn rects_match(actual: Option<[f32; 4]>, expected: Option<[f32; 4]>, tol: f32) -> bool {
    match (actual, expected) {
        (None, None) => true,
        (Some(a), Some(e)) => (0..4).all(|i| (a[i] - e[i]).abs() <= tol),
        _ => false,
    }
}

fn run_case(case: &LayoutCase) -> Result<(), Vec<String>> {
    unsafe {
        let mut doc = mock_doc();
        doc.dpr = 1.0;
        mono::install(&mut doc);
        // Fixtures describe regular block boxes. Keep their initial CSS local to the harness.
        doc.load_stylesheet(&format!(
            ":where(bake-container) {{ display:block; flex-direction:row; box-sizing:content-box }} {}",
            case.css
        ));
        let mut key_paths = BTreeMap::new();
        let root = doc.root;
        build_subtree(&mut doc, root, &case.tree, "0", &mut key_paths);
        doc.commit(case.viewport[0], case.viewport[1]);
        let dump = doc.layout_dump_json();
        let rects = extract_dump_rects(&dump);

        let mut errs = Vec::new();
        for (key, expected) in &case.expect {
            let Some(path) = key_paths.get(key) else {
                errs.push(format!("key `{key}` not found in tree"));
                continue;
            };
            let actual = rects.get(path).copied();
            if !rects_match(actual, *expected, RECT_TOLERANCE_PX) {
                errs.push(format!("key `{key}` (path {path}): expected {expected:?}, got {actual:?}"));
            }
        }
        if errs.is_empty() { Ok(()) } else { Err(errs) }
    }
}

#[test]
fn wpt_css_layout_conformance() {
    let cases = load_cases();
    assert!(!cases.is_empty(), "css-layout.json must contain cases");
    let xfails = load_xfails();
    let mut seen_ids = BTreeSet::new();
    let mut unexpected_failures = Vec::new();
    let mut stale_xfails = Vec::new();

    for case in &cases {
        assert!(seen_ids.insert(case.id.clone()), "duplicate layout case id: {}", case.id);
        let is_xfail = xfails.contains(&case.id);
        match run_case(case) {
            Ok(()) => {
                if is_xfail {
                    stale_xfails.push(case.id.clone());
                }
            }
            Err(errs) => {
                if !is_xfail {
                    unexpected_failures.push(format!("{}: {}", case.id, errs.join("; ")));
                }
            }
        }
    }

    let missing_xfails: Vec<String> = xfails.difference(&seen_ids).cloned().collect();
    assert!(
        unexpected_failures.is_empty() && stale_xfails.is_empty() && missing_xfails.is_empty(),
        "WPT CSS layout conformance audit failed:\n  unexpected failures ({}): {:#?}\n  stale xfails ({}): {:?}\n  missing xfails ({}): {:?}",
        unexpected_failures.len(),
        unexpected_failures,
        stale_xfails.len(),
        stale_xfails,
        missing_xfails.len(),
        missing_xfails
    );
}

#[test]
fn rect_matching_respects_tolerance_and_hidden_none() {
    assert!(rects_match(None, None, 0.5));
    assert!(!rects_match(Some([0.0, 0.0, 10.0, 10.0]), None, 0.5));
    assert!(rects_match(Some([10.2, 20.0, 99.7, 40.0]), Some([10.0, 20.0, 100.0, 40.0]), 0.5));
    assert!(!rects_match(Some([10.6, 20.0, 100.0, 40.0]), Some([10.0, 20.0, 100.0, 40.0]), 0.5));
}

#[test]
#[should_panic(expected = "unsupported layout fixture tag")]
fn layout_fixtures_reject_unknown_elements() {
    tag_from_name("section");
}
