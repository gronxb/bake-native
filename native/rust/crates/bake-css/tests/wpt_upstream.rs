//! Upstream W3C Web Platform Tests (WPT) CSS parsing conformance runner for `bake-css`.
//!
//! Runs thousands of upstream `test_valid_value`, `test_invalid_value`, and `test_computed_value`
//! assertions extracted from `web-platform-tests/wpt` (`tests/conformance/wpt/css/upstream/*.json`)
//! against both `bake_css::lint` (fail-closed build gate) and `bake_css::StyleSheet::new` (runtime
//! parser) in pure Rust with zero browser/network overhead:
//!
//! - `invalid`: BOTH `lint` and `StyleSheet` must reject `.t { prop: value; }` (no lenient parse).
//! - `valid` / `computed`: if `lint` rejects it, it is classified as out-of-profile (fail-closed
//!   verified); if `lint` accepts it (in-profile), `StyleSheet` MUST parse >= 1 valid declaration
//!   (zero lint-vs-runtime divergence).
//! - Tracked temporary gaps live in `tests/conformance/css/upstream-xfail.json` with a strict
//!   zero-stale gate.

mod support;
mod wpt_support;

use std::collections::BTreeMap;
use std::path::PathBuf;

use bake_css::*;
use serde_json::Value;

use wpt_support::{CssCaseOutcome, evaluate_css_conformance, parse_xfail_manifest};

fn conformance_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../../tests/conformance")
}

fn load_json(path: &PathBuf) -> Value {
    let raw = std::fs::read_to_string(path)
        .unwrap_or_else(|e| panic!("failed to read {}: {e}", path.display()));
    serde_json::from_str(&raw)
        .unwrap_or_else(|e| panic!("failed to parse {}: {e}", path.display()))
}

#[test]
fn wpt_css_upstream_parsing_conformance() {
    let root = conformance_root();
    let upstream_dir = root.join("wpt/css/upstream");
    let manifest = load_json(&upstream_dir.join("manifest.json"));
    let specs = manifest["specs"].as_array().expect("upstream manifest.specs array");
    assert!(!specs.is_empty(), "upstream WPT manifest must list at least one spec");

    let xfail_json = load_json(&root.join("css/upstream-xfail.json"));
    let xfails = parse_xfail_manifest(&xfail_json)
        .unwrap_or_else(|e| panic!("invalid tests/conformance/css/upstream-xfail.json: {e}"));

    let mut outcomes: Vec<CssCaseOutcome> = Vec::new();
    let mut in_profile_valid = 0usize;
    let mut out_of_profile_valid = 0usize;
    let mut invalid_rejected = 0usize;
    let mut failures_by_prop: BTreeMap<String, usize> = BTreeMap::new();

    for spec_entry in specs {
        let spec = spec_entry["spec"].as_str().expect("spec name").to_owned();
        let file = spec_entry["file"].as_str().expect("spec file");
        let data = load_json(&upstream_dir.join(file));
        let cases = data["cases"].as_array().expect("spec cases array");

        for case in cases {
            let kind = case["kind"].as_str().expect("case kind");
            let property = case["property"].as_str().expect("case property");
            let value = case["value"].as_str().expect("case value");
            let css = format!(".t {{ {property}: {value}; }}");
            let lint_ok = lint(&css).is_empty();
            let runtime_parsed = StyleSheet::new(&css).rule_count() > 0;

            let (passed, error) = match kind {
                "invalid" => {
                    if !lint_ok && !runtime_parsed {
                        invalid_rejected += 1;
                        (true, None)
                    } else {
                        let detail = match (lint_ok, runtime_parsed) {
                            (true, true) => "accepted by BOTH lint and runtime",
                            (true, false) => "accepted by lint (runtime rejected)",
                            (false, true) => "accepted by runtime (lint rejected)",
                            (false, false) => unreachable!(),
                        };
                        (false, Some(format!("invalid WPT value {detail}")))
                    }
                }
                "valid" | "computed" => {
                    if !lint_ok {
                        out_of_profile_valid += 1;
                        (true, None)
                    } else if runtime_parsed {
                        in_profile_valid += 1;
                        (true, None)
                    } else {
                        (
                            false,
                            Some("lint accepted in-profile value, but runtime StyleSheet dropped it".to_owned()),
                        )
                    }
                }
                other => panic!("unknown upstream WPT case kind: {other}"),
            };

            if !passed {
                *failures_by_prop.entry(format!("{spec}::{property}::{kind}")).or_default() += 1;
            }

            outcomes.push(CssCaseOutcome {
                spec: spec.clone(),
                suite: kind.to_owned(),
                test: format!("{property}: {}", value.trim()),
                passed,
                error,
            });
        }
    }

    let audit = evaluate_css_conformance(&outcomes, &xfails);
    if std::env::var("BAKE_UPDATE_UPSTREAM_XFAIL").as_deref() == Ok("1") {
        let mut entries: Vec<Value> = outcomes
            .iter()
            .filter(|o| !o.passed)
            .map(|o| {
                serde_json::json!({
                    "spec": o.spec,
                    "suite": o.suite,
                    "test": o.test,
                    "phase": "wpt-upstream-baseline",
                    "reason": o.error.as_deref().unwrap_or("upstream WPT conformance gap"),
                })
            })
            .collect();
        entries.sort_by(|a, b| {
            let key = |v: &Value| {
                (
                    v["spec"].as_str().unwrap_or("").to_owned(),
                    v["suite"].as_str().unwrap_or("").to_owned(),
                    v["test"].as_str().unwrap_or("").to_owned(),
                )
            };
            key(a).cmp(&key(b))
        });
        let lines: Vec<String> = entries
            .iter()
            .map(|e| format!("    {}", serde_json::to_string(e).unwrap()))
            .collect();
        let body = format!(
            "{{\n  \"$comment\": \"Tracked upstream WPT CSS parsing/conformance gaps for bake-css. Zero stale entries allowed.\",\n  \"format\": 1,\n  \"entries\": [\n{}\n  ]\n}}\n",
            lines.join(",\n")
        );
        std::fs::write(root.join("css/upstream-xfail.json"), body)
            .expect("write tests/conformance/css/upstream-xfail.json");
        eprintln!(
            "Updated tests/conformance/css/upstream-xfail.json with {} entries (total={}, passed={}, in_profile_valid={}, out_of_profile_fail_closed={}, invalid_rejected={})",
            entries.len(),
            outcomes.len(),
            outcomes.iter().filter(|o| o.passed).count(),
            in_profile_valid,
            out_of_profile_valid,
            invalid_rejected,
        );
        return;
    }
    if std::env::var("BAKE_WPT_REPORT").as_deref() == Ok("1") || !audit.ok {
        eprintln!(
            "Upstream WPT CSS summary: total={}, passed={}, in_profile_valid={}, out_of_profile_fail_closed={}, invalid_rejected={}, xfail={}, unexpected={}, stale={}, missing={}",
            audit.total,
            audit.passed,
            in_profile_valid,
            out_of_profile_valid,
            invalid_rejected,
            audit.expected_failures,
            audit.unexpected_failures.len(),
            audit.stale_xfails.len(),
            audit.missing_xfails.len(),
        );
        if !failures_by_prop.is_empty() {
            eprintln!("Failures by spec::property::kind ({} groups):", failures_by_prop.len());
            for (k, count) in &failures_by_prop {
                eprintln!("  {count:>4}  {k}");
            }
        }
    }

    if !audit.ok {
        let mut msg = format!(
            "Upstream WPT CSS conformance failed (total={}, passed={}, xfail={}, unexpected={}, stale={}, missing={}):\n",
            audit.total,
            audit.passed,
            audit.expected_failures,
            audit.unexpected_failures.len(),
            audit.stale_xfails.len(),
            audit.missing_xfails.len(),
        );
        for f in audit.unexpected_failures.iter().take(40) {
            msg.push_str(&format!(
                "  - [{} / {}] {} => {}\n",
                f.spec,
                f.suite,
                f.test,
                f.error.as_deref().unwrap_or("unknown")
            ));
        }
        if audit.unexpected_failures.len() > 40 {
            msg.push_str(&format!("  ... and {} more unexpected failures\n", audit.unexpected_failures.len() - 40));
        }
        for x in audit.stale_xfails.iter().take(20) {
            msg.push_str(&format!("  - STALE xfail: [{} / {}] {}\n", x.spec, x.suite, x.test));
        }
        for x in audit.missing_xfails.iter().take(20) {
            msg.push_str(&format!("  - MISSING xfail: [{} / {}] {}\n", x.spec, x.suite, x.test));
        }
        panic!("{msg}");
    }
}
