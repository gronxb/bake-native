//! Batch JSON probe for `bake-css` ↔ Playwright Chromium differential testing.
//!
//! Reads a JSON array of cases from stdin:
//! `[{ "id": "...", "css": "...", "tree": {...}, "targetKey": "target", "properties": [...], "viewport": [800, 600], "colorScheme": "light" }]`
//! Writes a JSON array of results to stdout:
//! `[{ "id": "...", "lintDiagnostics": [{"id": "...", "kind": "...", "message": "..."}], "computed": { "color": "rgb(...)" } }]`

#[path = "../tests/support/mod.rs"]
mod support;
#[path = "../tests/wpt_support/mod.rs"]
mod wpt_support;

use std::io::{self, Read, Write};

use bake_css::*;
use serde_json::{Map, Value, json};

use support::Tree;
use wpt_support::{node_from_json, resolve_key, serialize_computed_prop};

fn run_case(case: &Value) -> Value {
    let id = case["id"].as_str().unwrap_or("");
    let css = case["css"].as_str().unwrap_or("");
    let scheme = match case.get("colorScheme").and_then(Value::as_str) {
        Some("dark") => ColorScheme::Dark,
        _ => ColorScheme::Light,
    };
    let (vw, vh) = case
        .get("viewport")
        .and_then(Value::as_array)
        .and_then(|a| Some((a.first()?.as_f64()?, a.get(1)?.as_f64()?)))
        .unwrap_or((800.0, 600.0));
    let mut env = MediaEnvironment::new(scheme, vw, vh);
    // Match headless Chromium default 1x device pixel ratio for border-width snapping.
    env.device_pixel_ratio = 1.0;
    env.line_width_scale = 1.0;

    let diags: Vec<Value> = lint(css)
        .into_iter()
        .map(|d| json!({ "id": d.id, "kind": d.kind.as_str(), "message": d.message }))
        .collect();

    let sheet = StyleSheet::new(css);
    let resolver = StyleResolver::new(&[&sheet], env);
    let tree = Tree::new(node_from_json(&case["tree"]));
    let target_key = case.get("targetKey").and_then(Value::as_str).unwrap_or("target");
    let computed = resolve_key(&resolver, &tree, target_key);

    let mut out_props = Map::new();
    if let Some(props) = case.get("properties").and_then(Value::as_array) {
        for p in props {
            if let Some(name) = p.as_str() {
                out_props.insert(name.to_owned(), Value::String(serialize_computed_prop(&computed, name)));
            }
        }
    }

    json!({
        "id": id,
        "lintDiagnostics": diags,
        "computed": Value::Object(out_props),
    })
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input)?;
    let cases: Value = serde_json::from_str(&input)?;
    let arr = cases.as_array().ok_or("stdin must be a JSON array of probe cases")?;
    let results: Vec<Value> = arr.iter().map(run_case).collect();
    let stdout = io::stdout();
    let mut handle = stdout.lock();
    serde_json::to_writer(&mut handle, &results)?;
    handle.write_all(b"\n")?;
    Ok(())
}
