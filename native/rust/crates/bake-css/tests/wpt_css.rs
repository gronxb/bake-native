//! W3C/WPT CSS conformance suite runner for `bake-css`.
//!
//! Loads structured fixtures from `tests/conformance/wpt/css/*.json`, resolves each case through
//! `StyleResolver`, checks fail-closed lint consistency (`inProfile`), and enforces the mechanical
//! xfail gate in `tests/conformance/css/xfail.json` (zero unexpected failures, zero stale xfails,
//! zero missing xfails).

mod support;
mod wpt_support;

use std::path::PathBuf;

use bake_css::*;
use serde_json::Value;

use support::Tree;
use wpt_support::{
    CssCaseOutcome, evaluate_css_conformance, node_from_json, parse_xfail_manifest, resolve_key,
    serialize_computed_prop,
};

const SUITES: [&str; 6] = [
    "css-syntax.json",
    "css-cascade.json",
    "css-selectors.json",
    "css-variables.json",
    "css-values.json",
    "css-color.json",
];

fn conformance_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../../tests/conformance")
}

fn load_json(path: &PathBuf) -> Value {
    let raw = std::fs::read_to_string(path)
        .unwrap_or_else(|e| panic!("failed to read {}: {e}", path.display()));
    serde_json::from_str(&raw)
        .unwrap_or_else(|e| panic!("failed to parse {}: {e}", path.display()))
}

fn build_env(case: &Value) -> MediaEnvironment {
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
    if let Some(arr) = case.get("safeArea").and_then(Value::as_array)
        && arr.len() == 4
    {
        env.safe_area = SafeAreaInsets {
            top: arr[0].as_f64().unwrap_or(0.0),
            right: arr[1].as_f64().unwrap_or(0.0),
            bottom: arr[2].as_f64().unwrap_or(0.0),
            left: arr[3].as_f64().unwrap_or(0.0),
        };
    }
    env
}

#[test]
fn wpt_css_conformance_suite() {
    let root = conformance_root();
    let xfail_json = load_json(&root.join("css/xfail.json"));
    let xfails = parse_xfail_manifest(&xfail_json)
        .unwrap_or_else(|e| panic!("invalid tests/conformance/css/xfail.json: {e}"));

    let mut outcomes: Vec<CssCaseOutcome> = Vec::new();

    for file in SUITES {
        let data = load_json(&root.join("wpt/css").join(file));
        let spec = data["spec"].as_str().expect("suite spec").to_owned();
        let suite = data["suite"].as_str().expect("suite name").to_owned();
        let cases = data["cases"].as_array().expect("cases array");

        for case in cases {
            let name = case["name"].as_str().expect("case name").to_owned();
            let css = case["css"].as_str().expect("case css");
            let env = build_env(case);
            let sheet = StyleSheet::new(css);
            let resolver = StyleResolver::with_user_agent(crate::support::html_user_agent(), &[&sheet], env);
            let tree = Tree::new(node_from_json(&case["tree"]));
            let target_key = case.get("targetKey").and_then(Value::as_str).unwrap_or("target");
            let computed = resolve_key(&resolver, &tree, target_key);

            let mut errors: Vec<String> = Vec::new();
            let expect = case["expect"].as_object().expect("case expect object");
            for (prop, expected_val) in expect {
                let expected = expected_val.as_str().expect("expected value string");
                let actual = serialize_computed_prop(&computed, prop);
                if actual != expected {
                    errors.push(format!("{prop}: expected {expected:?}, got {actual:?}"));
                }
            }

            // Fail-closed consistency check: when a case is marked `inProfile: true` and fails
            // spec expectations, surface whether lint also allowed it through silently.
            if let Some(in_profile) = case.get("inProfile").and_then(Value::as_bool) {
                let diags = lint(css);
                if in_profile && !diags.is_empty() {
                    let ids: Vec<&str> = diags.iter().map(|d| d.id).collect();
                    errors.push(format!("marked inProfile=true but bake_css::lint rejected with {ids:?}"));
                } else if !in_profile && diags.is_empty() && !errors.is_empty() {
                    errors.push("marked inProfile=false and failed spec, yet bake_css::lint allowed it silently".to_owned());
                }
            }

            outcomes.push(CssCaseOutcome {
                spec: spec.clone(),
                suite: suite.clone(),
                test: name,
                passed: errors.is_empty(),
                error: if errors.is_empty() { None } else { Some(errors.join("; ")) },
            });
        }
    }

    let audit = evaluate_css_conformance(&outcomes, &xfails);
    if !audit.ok {
        let mut msg = format!(
            "WPT CSS conformance failed (total={}, passed={}, xfail={}):\n",
            audit.total, audit.passed, audit.expected_failures
        );
        if !audit.unexpected_failures.is_empty() {
            msg.push_str("\nUnexpected failures (fix bake-css or track in tests/conformance/css/xfail.json):\n");
            for f in &audit.unexpected_failures {
                msg.push_str(&format!(
                    "  - [{} / {}] {}: {}\n",
                    f.spec,
                    f.suite,
                    f.test,
                    f.error.as_deref().unwrap_or("unknown")
                ));
            }
        }
        if !audit.stale_xfails.is_empty() {
            msg.push_str("\nStale xfails (now PASSING — remove from tests/conformance/css/xfail.json):\n");
            for x in &audit.stale_xfails {
                msg.push_str(&format!("  - [{} / {}] {}\n", x.spec, x.suite, x.test));
            }
        }
        if !audit.missing_xfails.is_empty() {
            msg.push_str("\nMissing xfails (listed in xfail.json but never ran):\n");
            for x in &audit.missing_xfails {
                msg.push_str(&format!("  - [{} / {}] {}\n", x.spec, x.suite, x.test));
            }
        }
        panic!("{msg}");
    }
}
