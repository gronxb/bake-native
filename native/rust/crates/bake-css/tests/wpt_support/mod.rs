//! Shared pure helpers for WPT CSS conformance tests and `examples/css_probe.rs`.
#![allow(dead_code)]

use std::collections::{BTreeMap, BTreeSet};

use bake_css::*;
use serde_json::Value;

use crate::support::{N, Tree};

/// Builds a `support::N` node tree from a JSON object `{ tag, id?, classes?, attrs?, style?, key?, children? }`.
pub fn node_from_json(v: &Value) -> N {
    let tag = v["tag"].as_str().expect("node.tag must be a string");
    let mut node = N { tag: tag.to_owned(), ..N::default() };
    if let Some(id) = v.get("id").and_then(Value::as_str) {
        node.id = Some(id.to_owned());
    }
    if let Some(arr) = v.get("classes").and_then(Value::as_array) {
        node.classes = arr.iter().filter_map(Value::as_str).map(str::to_owned).collect();
    }
    if let Some(obj) = v.get("attrs").and_then(Value::as_object) {
        for (k, val) in obj {
            if let Some(s) = val.as_str() {
                node.attrs.push((k.clone(), s.to_owned()));
            }
        }
    }
    if let Some(obj) = v.get("style").and_then(Value::as_object) {
        let mut decls = Vec::new();
        for (k, val) in obj {
            let iv = match val {
                Value::String(s) => InlineValue::Str(s.clone()),
                Value::Number(n) => InlineValue::Number(n.as_f64().unwrap_or(0.0)),
                Value::Bool(b) => InlineValue::Bool(*b),
                _ => InlineValue::Null,
            };
            decls.push((k.clone(), iv));
        }
        node.style = Some(decls);
    }
    if let Some(key) = v.get("key").and_then(Value::as_str) {
        node.key = Some(key.to_owned());
    }
    if let Some(arr) = v.get("children").and_then(Value::as_array) {
        node.children = arr.iter().map(node_from_json).collect();
    }
    node
}

/// Resolves every node in `tree` top-down and returns the `ComputedStyle` of the node keyed `target_key`.
pub fn resolve_key(resolver: &StyleResolver, tree: &Tree, target_key: &str) -> ComputedStyle {
    let target_idx = tree.by_key(target_key);
    let mut styles: Vec<Option<ComputedStyle>> = vec![None; tree.nodes.len()];
    fn walk(resolver: &StyleResolver, tree: &Tree, idx: usize, parent: &ComputedStyle, out: &mut [Option<ComputedStyle>]) {
        let inline = tree.nodes[idx].style.as_deref();
        let style = resolver.resolve(&tree.node(idx), inline, Some(parent));
        let children = tree.nodes[idx].children.clone();
        out[idx] = Some(style);
        let st_ref = out[idx].as_ref().unwrap().clone();
        for c in children {
            walk(resolver, tree, c, &st_ref, out);
        }
    }
    walk(resolver, tree, 0, resolver.root_style(), &mut styles);
    styles[target_idx].take().expect("target node must be resolved")
}

/// Formats a CSS `Length` as a CSSOM-like resolved value string.
pub fn format_length(l: Length) -> String {
    match l {
        Length::Px(v) => format!("{}px", format_num(v)),
        Length::Percent(p) => format!("{}%", format_num(p)),
        Length::Auto => "auto".to_owned(),
        Length::None => "none".to_owned(),
        Length::Calc { px, percent } => format!("calc({}% + {}px)", format_num(percent), format_num(px)),
        Length::Math(_) => "calc(...)".to_owned(),
    }
}

pub fn format_num(v: f64) -> String {
    let r = (v * 1000.0).round() / 1000.0;
    let r = if r == 0.0 { 0.0 } else { r };
    if (r - r.round()).abs() < 1e-6 {
        format!("{}", r.round() as i64)
    } else {
        let mut s = format!("{r:.3}");
        while s.ends_with('0') {
            s.pop();
        }
        if s.ends_with('.') {
            s.pop();
        }
        s
    }
}

/// Serializes a `ComputedStyle` property into Chromium-compatible CSSOM strings for conformance checks.
pub fn serialize_computed_prop(style: &ComputedStyle, prop: &str) -> String {
    if prop.starts_with("--") {
        return style.custom_properties.get(prop).cloned().unwrap_or_default();
    }
    match prop {
        "display" => style.display.as_str().to_owned(),
        "position" => style.position.as_str().to_owned(),
        "visibility" => style.visibility.as_str().to_owned(),
        "box-sizing" => style.box_sizing.as_str().to_owned(),
        "direction" => style.direction.as_str().to_owned(),
        "overflow-x" => style.overflow_x.as_str().to_owned(),
        "overflow-y" => style.overflow_y.as_str().to_owned(),
        "text-align" => style.text_align.as_str().to_owned(),
        "white-space" => style.white_space.as_str().to_owned(),
        "text-transform" => style.text_transform.as_str().to_owned(),
        "flex-direction" => style.flex_direction.as_str().to_owned(),
        "flex-wrap" => style.flex_wrap.as_str().to_owned(),
        "justify-content" => style.justify_content.as_str().to_owned(),
        "align-items" => style.align_items.as_str().to_owned(),
        "align-self" => style.align_self.as_str().to_owned(),
        "align-content" => style.align_content.as_str().to_owned(),
        "justify-items" => style.justify_items.as_str().to_owned(),
        "justify-self" => style.justify_self.as_str().to_owned(),
        "pointer-events" => style.c1.pointer_events.as_str().to_owned(),
        "color" => style.color.to_string(),
        "background-color" => style.background_color.unwrap_or(Rgba::TRANSPARENT).to_string(),
        "border-top-color" => style.border_color.top.to_string(),
        "border-right-color" => style.border_color.right.to_string(),
        "border-bottom-color" => style.border_color.bottom.to_string(),
        "border-left-color" => style.border_color.left.to_string(),
        "border-top-style" => style.border_style.top.clone(),
        "border-right-style" => style.border_style.right.clone(),
        "border-bottom-style" => style.border_style.bottom.clone(),
        "border-left-style" => style.border_style.left.clone(),
        "border-top-width" => format!("{}px", format_num(style.border_width.top)),
        "border-right-width" => format!("{}px", format_num(style.border_width.right)),
        "border-bottom-width" => format!("{}px", format_num(style.border_width.bottom)),
        "border-left-width" => format!("{}px", format_num(style.border_width.left)),
        "border-top-left-radius" => format_length(style.border_radius.top_left),
        "border-top-right-radius" => format_length(style.border_radius.top_right),
        "border-bottom-right-radius" => format_length(style.border_radius.bottom_right),
        "border-bottom-left-radius" => format_length(style.border_radius.bottom_left),
        "width" => format_length(style.width),
        "height" => format_length(style.height),
        "min-width" => format_length(style.min_width),
        "min-height" => format_length(style.min_height),
        "max-width" => format_length(style.max_width),
        "max-height" => format_length(style.max_height),
        "top" => format_length(style.top),
        "right" => format_length(style.right),
        "bottom" => format_length(style.bottom),
        "left" => format_length(style.left),
        "margin-top" => format_length(style.margin.top),
        "margin-right" => format_length(style.margin.right),
        "margin-bottom" => format_length(style.margin.bottom),
        "margin-left" => format_length(style.margin.left),
        "padding-top" => format_length(style.padding.top),
        "padding-right" => format_length(style.padding.right),
        "padding-bottom" => format_length(style.padding.bottom),
        "padding-left" => format_length(style.padding.left),
        "row-gap" => format_length(style.row_gap),
        "column-gap" => format_length(style.column_gap),
        "opacity" => format_num(style.opacity),
        "z-index" => style.z_index.map_or_else(|| "auto".to_owned(), |z| z.to_string()),
        "font-size" => format!("{}px", format_num(style.font_size)),
        "font-weight" => style.font_weight.to_string(),
        "font-style" => if style.italic { "italic" } else { "normal" }.to_owned(),
        "line-height" => match style.line_height {
            CssLineHeight::Normal => "normal".to_owned(),
            CssLineHeight::Px(v) => format!("{}px", format_num(v)),
            CssLineHeight::Factor(f) => format!("{}px", format_num(f * style.font_size)),
        },
        "letter-spacing" => {
            if style.letter_spacing == 0.0 {
                "normal".to_owned()
            } else {
                format!("{}px", format_num(style.letter_spacing))
            }
        }
        "flex-grow" => format_num(style.flex_grow),
        "flex-shrink" => format_num(style.flex_shrink),
        "order" => style.order.to_string(),
        other => panic!("unsupported property in wpt_support::serialize_computed_prop: {other}"),
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CssXfailEntry {
    pub spec: String,
    pub suite: String,
    pub test: String,
    pub phase: String,
    pub reason: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CssCaseOutcome {
    pub spec: String,
    pub suite: String,
    pub test: String,
    pub passed: bool,
    pub error: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CssManifestAudit {
    pub ok: bool,
    pub total: usize,
    pub passed: usize,
    pub expected_failures: usize,
    pub unexpected_failures: Vec<CssCaseOutcome>,
    pub stale_xfails: Vec<CssXfailEntry>,
    pub missing_xfails: Vec<CssXfailEntry>,
}

fn entry_key(suite: &str, test: &str) -> (String, String) {
    (suite.to_owned(), test.to_owned())
}

pub fn parse_xfail_manifest(raw: &Value) -> Result<Vec<CssXfailEntry>, String> {
    if raw.get("format").and_then(Value::as_u64) != Some(1) {
        return Err("xfail manifest must have format: 1".to_owned());
    }
    let arr = raw.get("entries").and_then(Value::as_array).ok_or("xfail manifest missing entries array")?;
    let mut out = Vec::with_capacity(arr.len());
    let mut seen = BTreeSet::new();
    for (i, item) in arr.iter().enumerate() {
        let field = |name: &str| -> Result<String, String> {
            let s = item.get(name).and_then(Value::as_str).map(str::trim).unwrap_or("");
            if s.is_empty() { Err(format!("xfail entry #{i} missing non-empty \"{name}\"")) } else { Ok(s.to_owned()) }
        };
        let entry = CssXfailEntry {
            spec: field("spec")?,
            suite: field("suite")?,
            test: field("test")?,
            phase: field("phase")?,
            reason: field("reason")?,
        };
        if !seen.insert(entry_key(&entry.suite, &entry.test)) {
            return Err(format!("duplicate xfail entry for {} / {}", entry.suite, entry.test));
        }
        out.push(entry);
    }
    Ok(out)
}

/// Pure conformance gate evaluator:
/// - Failing test not in `xfails` => `unexpected_failures` (fails CI)
/// - Passing test in `xfails` => `stale_xfails` (fails CI, forces removal)
/// - `xfails` entry whose test never executed => `missing_xfails` (fails CI)
pub fn evaluate_css_conformance(results: &[CssCaseOutcome], xfails: &[CssXfailEntry]) -> CssManifestAudit {
    let mut xfail_map: BTreeMap<(String, String), CssXfailEntry> = BTreeMap::new();
    for x in xfails {
        xfail_map.insert(entry_key(&x.suite, &x.test), x.clone());
    }
    let mut seen_keys = BTreeSet::new();
    let mut passed = 0usize;
    let mut expected_failures = 0usize;
    let mut unexpected_failures = Vec::new();
    let mut stale_xfails = Vec::new();

    for r in results {
        let key = entry_key(&r.suite, &r.test);
        seen_keys.insert(key.clone());
        match (r.passed, xfail_map.get(&key)) {
            (true, None) => passed += 1,
            (true, Some(x)) => {
                passed += 1;
                stale_xfails.push(x.clone());
            }
            (false, Some(_)) => expected_failures += 1,
            (false, None) => unexpected_failures.push(r.clone()),
        }
    }

    let missing_xfails: Vec<CssXfailEntry> =
        xfails.iter().filter(|x| !seen_keys.contains(&entry_key(&x.suite, &x.test))).cloned().collect();

    let ok = unexpected_failures.is_empty() && stale_xfails.is_empty() && missing_xfails.is_empty();
    CssManifestAudit {
        ok,
        total: results.len(),
        passed,
        expected_failures,
        unexpected_failures,
        stale_xfails,
        missing_xfails,
    }
}

#[cfg(test)]
mod unit_tests {
    use super::*;

    fn outcome(suite: &str, test: &str, passed: bool) -> CssCaseOutcome {
        CssCaseOutcome {
            spec: "css-cascade-5".to_owned(),
            suite: suite.to_owned(),
            test: test.to_owned(),
            passed,
            error: if passed { None } else { Some("mismatch".to_owned()) },
        }
    }

    fn xfail(suite: &str, test: &str) -> CssXfailEntry {
        CssXfailEntry {
            spec: "css-cascade-5".to_owned(),
            suite: suite.to_owned(),
            test: test.to_owned(),
            phase: "phase-2".to_owned(),
            reason: "known gap".to_owned(),
        }
    }

    #[test]
    fn evaluate_detects_unexpected_stale_and_missing_xfails() {
        let results = vec![
            outcome("css-cascade", "ok-case", true),
            outcome("css-cascade", "expected-fail", false),
            outcome("css-cascade", "stale-case", true),
            outcome("css-cascade", "unexpected-fail", false),
        ];
        let xfails = vec![
            xfail("css-cascade", "expected-fail"),
            xfail("css-cascade", "stale-case"),
            xfail("css-cascade", "never-ran"),
        ];
        let audit = evaluate_css_conformance(&results, &xfails);
        assert!(!audit.ok);
        assert_eq!(audit.total, 4);
        assert_eq!(audit.passed, 2);
        assert_eq!(audit.expected_failures, 1);
        assert_eq!(audit.unexpected_failures.len(), 1);
        assert_eq!(audit.unexpected_failures[0].test, "unexpected-fail");
        assert_eq!(audit.stale_xfails.len(), 1);
        assert_eq!(audit.stale_xfails[0].test, "stale-case");
        assert_eq!(audit.missing_xfails.len(), 1);
        assert_eq!(audit.missing_xfails[0].test, "never-ran");
    }

    #[test]
    fn evaluate_passes_when_failures_match_xfail_manifest_exactly() {
        let results = vec![
            outcome("css-cascade", "ok-case", true),
            outcome("css-cascade", "expected-fail", false),
        ];
        let xfails = vec![xfail("css-cascade", "expected-fail")];
        let audit = evaluate_css_conformance(&results, &xfails);
        assert!(audit.ok);
        assert_eq!(audit.passed, 1);
        assert_eq!(audit.expected_failures, 1);
    }
}
