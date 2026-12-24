//! The native CSS profile as a build gate (port of `Parser/Lint.swift`), fail closed.
//!
//! Everything the parser and cascade would silently skip (unknown properties, values that do not
//! parse, selectors that fail or can never match, unsupported at-rules) and everything they would
//! approximate are reported with a stable rule id from [`crate::support::RULES`].
//!
//! Escape hatches (both evaluated by browsers as ordinary `@supports`):
//!   `@supports not (-bake-native: true) { ... }`  web only, not linted, skipped on native
//!   `@supports (-bake-native: true) { ... }`      native only (linted)
//! and `/* bake-allow <id> */` on the reported line (applied by `bake build`).

use std::collections::BTreeSet;

use crate::lint_custom_prop::{self, bad_env, blank_comments};
use crate::lint_filter::{self, FilterFinding, FilterFindings};
pub use crate::lint_custom_prop::{Vars, collect_vars};
use crate::lint_vars::substitutions;
use crate::motion;
use crate::nesting;
use crate::properties::{self, Prop};
use crate::selectors::{self, SelectorLintIssue};
use crate::resolver;
use crate::shorthands;
use crate::stylesheet::CssParser;
use crate::types::SafeAreaInsets;
use crate::support::{self, rule};
use crate::text;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DiagnosticKind {
    Property,
    Value,
    Selector,
    AtRule,
}

impl DiagnosticKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            DiagnosticKind::Property => "property",
            DiagnosticKind::Value => "value",
            DiagnosticKind::Selector => "selector",
            DiagnosticKind::AtRule => "at-rule",
        }
    }
}

/// One place where an author stylesheet asks for something the native engine would drop or
/// approximate.
#[derive(Clone, Debug, PartialEq)]
pub struct CssDiagnostic {
    pub kind: DiagnosticKind,
    /// The [`crate::support::Rule`] id.
    pub id: &'static str,
    /// 1-based line and column in the linted text.
    pub line: usize,
    pub column: usize,
    pub message: String,
    /// The entry of `css.webOnly` (bake.config.ts) that leaves this declaration out on native.
    pub web_only: Option<String>,
}

/// Browser rendering hints with no native counterpart and no effect on layout or color: accepted
/// and ignored (native text is kerned by the platform). `-moz-osx-font-smoothing` is ignored as
/// Chromium ignores it; `-webkit-font-smoothing` is a property (glyph rasterization on macOS).
pub const IGNORED_HINTS: [&str; 6] = [
    "-moz-osx-font-smoothing", "text-rendering", "font-smooth",
    "-webkit-tap-highlight-color", "-webkit-text-size-adjust", "text-size-adjust",
];

/// SVG presentation properties supported by inline SVG (`bake-svg`; the core hands each SVG
/// element the app rules that match it, while HTML boxes ignore them as Chromium does). Values are
/// validated against the subset `bake-svg` parses and renders; `bake-document`'s tests keep this
/// list within `bake-svg`'s `CSS_PROPERTIES`.
pub const SVG_PROPERTIES: [&str; 17] = [
    "clip-rule", "dominant-baseline", "fill", "fill-opacity", "fill-rule", "mask-type", "stop-color", "stop-opacity",
    "stroke", "stroke-dasharray", "stroke-dashoffset", "stroke-linecap", "stroke-linejoin", "stroke-miterlimit",
    "stroke-opacity", "stroke-width", "text-anchor",
];

/// The declaration names accepted by the native build gate, excluding custom properties and hints.
pub fn supported_properties() -> Vec<&'static str> {
    let mut names: Vec<_> = Prop::names().keys().copied()
        .chain(shorthands::LONGHANDS.iter().map(|(name, _)| *name))
        .filter(|name| support::property_rule(name).is_none())
        .collect();
    names.sort_unstable();
    names.dedup();
    names
}

pub fn lint(css: &str) -> Vec<CssDiagnostic> {
    let mut vars = Vars::new();
    collect_vars(css, &mut vars);
    lint_with(css, None, &vars)
}

/// Lints for `target` (`ios`, `android`, `mac`, `windows`; None: target-independent checks) with
/// the custom properties of every source.
pub fn lint_with(css: &str, target: Option<&str>, vars: &Vars) -> Vec<CssDiagnostic> {
    lint_with_min_sdk(css, target, vars, crate::support::ANDROID_DEFAULT_MIN_SDK)
}

/// [`lint_with`] for an Android app whose minSdk is `android_min_sdk` (bake.config.ts
/// `android: { minSdk }`; other targets ignore it).
pub fn lint_with_min_sdk(css: &str, target: Option<&str>, vars: &Vars, android_min_sdk: u32) -> Vec<CssDiagnostic> {
    let mut var_refs = BTreeSet::new();
    lint_custom_prop::collect_var_refs(css, &mut var_refs);
    let bytes = blank_comments(css.as_bytes());
    let mut own = Vars::new();
    collect_vars(css, &mut own);
    let filters = lint_filter::check(&[&bytes], &lint_filter::outside(vars, &own)).remove(0);
    lint_with_refs(&bytes, target, vars, &var_refs, filters, android_min_sdk)
}

/// Validate a raw CSS inline `style` declaration list (e.g. `"box-shadow: banana;"`) using the
/// exact same `bake-css` parser and support rules as stylesheets. Returns the first rejected
/// declaration diagnostic, or `None` when every declaration is supported and parseable.
pub fn lint_inline_declarations(style_attr: &str, target: Option<&str>, vars: &Vars) -> Option<CssDiagnostic> {
    let trimmed = text::trim(style_attr);
    if trimmed.is_empty() {
        return None;
    }
    let wrapped = format!("x {{ {trimmed} }}");
    let mut merged = vars.clone();
    collect_vars(&wrapped, &mut merged);
    // `css-line-clamp-overflow` inspects sibling `overflow`, which may be encoded directly via
    // `STYLE_KEY.overflow` or an author stylesheet class outside the inline CSS text block.
    lint_with(&wrapped, target, &merged)
        .into_iter()
        .find(|d| d.id != "css-line-clamp-overflow")
}

/// `bytes`: a source with its comments blanked; `filters`: its `filter` findings.
fn lint_with_refs(
    bytes: &[u8],
    target: Option<&str>,
    vars: &Vars,
    var_refs: &BTreeSet<String>,
    filters: FilterFindings,
    android_min_sdk: u32,
) -> Vec<CssDiagnostic> {
    let mut l = Linter::new(bytes, target, vars, var_refs);
    l.filters = filters;
    l.android_min_sdk = android_min_sdk;
    l.rules(0, bytes.len());
    l.out
}

/// A backdrop can only be sampled by the blur compositor. Use the declaration
/// parser for length validation, including the ban on negative radii and percentages.
fn backdrop_supported(value: &str) -> bool {
    let value = text::trim(value);
    if properties::wide(&text::lower(value)).is_some() || value.eq_ignore_ascii_case("none") {
        return true;
    }
    !value.is_empty()
        && properties::parse(Prop::BackdropFilter, value).is_some()
        && text::split_top_level(value, b' ').iter().filter(|op| !op.is_empty()).all(|op| {
            text::function(op).is_some_and(|(name, _)| name.eq_ignore_ascii_case("blur"))
        })
}

/// `@supports` conditions that gate on the native host. None: any other condition.
pub(crate) fn native_gate(condition: &str) -> Option<bool> {
    let c: String = text::lower(condition).chars().filter(|c| !c.is_whitespace()).collect();
    if c == "(-bake-native:true)" {
        return Some(true);
    }
    if c == "not(-bake-native:true)" {
        return Some(false);
    }
    let lower = text::lower(text::trim(condition));
    let query = lower.strip_prefix("not ").unwrap_or(&lower).trim();
    let (name, value) = query.strip_prefix('(')?.strip_suffix(')')?.split_once(':')?;
    if !matches!(name.trim(), "backdrop-filter" | "-webkit-backdrop-filter") {
        return None;
    }
    let probe = text::function(value.trim()).is_some_and(|(func, args)| {
        func == "var" && args.trim().starts_with("--") && args.trim().len() > 2
    });
    Some((probe || backdrop_supported(value)) != lower.starts_with("not "))
}

struct Linter<'a> {
    b: &'a [u8],
    line_starts: Vec<usize>,
    target: Option<&'a str>,
    /// The Android app's minSdk (rules the host lifts from an API level).
    android_min_sdk: u32,
    vars: &'a Vars,
    var_refs: &'a BTreeSet<String>,
    /// The declarations that make a `filter` draw, by offset.
    filters: FilterFindings,
    out: Vec<CssDiagnostic>,
    /// The declarations (lowercased name, value) of the rule being linted: CSS c1 checks
    /// properties that only work together (the line clamp idiom).
    block: Vec<(String, String)>,
    /// True while linting declarations directly belonging to a selector targeting `::placeholder`.
    in_placeholder: bool,
}

impl<'a> Linter<'a> {
    fn new(b: &'a [u8], target: Option<&'a str>, vars: &'a Vars, var_refs: &'a BTreeSet<String>) -> Self {
        let mut starts = vec![0];
        for (k, &c) in b.iter().enumerate() {
            if c == b'\n' {
                starts.push(k + 1);
            }
        }
        Linter {
            b,
            line_starts: starts,
            target,
            android_min_sdk: crate::support::ANDROID_DEFAULT_MIN_SDK,
            vars,
            var_refs,
            filters: FilterFindings::new(),
            out: Vec::new(),
            block: Vec::new(),
            in_placeholder: false,
        }
    }

    fn str(&self, start: usize, end: usize) -> String {
        text::decode(&self.b[start..end])
    }

    fn position(&self, offset: usize) -> (usize, usize) {
        let (mut lo, mut hi) = (0usize, self.line_starts.len() - 1);
        while lo < hi {
            let mid = (lo + hi).div_ceil(2);
            if self.line_starts[mid] <= offset {
                lo = mid;
            } else {
                hi = mid - 1;
            }
        }
        (lo + 1, offset - self.line_starts[lo] + 1)
    }

    /// Reports rule `id` at `offset`; `what` names the input ("`display: table`").
    fn report(&mut self, kind: DiagnosticKind, id: &'static str, offset: usize, what: String) {
        let (line, column) = self.position(offset);
        let message = support::message(rule(id), &what);
        self.out.push(CssDiagnostic { kind, id, line, column, message, web_only: None });
    }

    fn report_filter(&mut self, offset: usize, finding: FilterFinding) {
        self.report(DiagnosticKind::Value, "css-filter-function", offset, finding.what);
        self.out.last_mut().unwrap().web_only = finding.web_only;
    }

    fn first_non_ws(&self, from: usize, to: usize) -> usize {
        let mut j = from;
        while j < to && text::is_ws(self.b[j]) {
            j += 1;
        }
        j
    }

    fn rules(&mut self, start: usize, end: usize) {
        let parser = CssParser::new(self.b);
        let b = self.b;
        let mut i = start;
        loop {
            i = self.first_non_ws(i, end);
            if i >= end {
                return;
            }
            if b[i] == b'}' || b[i] == b';' {
                i += 1;
                continue;
            }
            if &b[i..end.min(i + 4)] == b"<!--" {
                i += 4;
                continue;
            }
            if &b[i..end.min(i + 3)] == b"-->" {
                i += 3;
                continue;
            }
            let prelude_end = parser.scan_prelude(i, end);
            let is_block = prelude_end < end && b[prelude_end] == b'{';
            let close = if is_block { parser.matching_brace(prelude_end, end) } else { prelude_end };
            let next = end.min(close + 1);
            if b[i] == b'@' {
                let mut name_end = i + 1;
                while name_end < prelude_end && !text::is_ws(b[name_end]) && b[name_end] != b'(' {
                    name_end += 1;
                }
                let name = text::lower(&self.str(i + 1, name_end));
                let condition = text::trim(&self.str(name_end, prelude_end)).to_owned();
                if !is_block {
                    let layer_order = name == "layer" && !crate::layers::parse_layer_statement(&condition).is_empty();
                    if name != "import" && name != "charset" && !layer_order {
                        self.report(DiagnosticKind::AtRule, "css-at-rule", i, format!("@{name}"));
                    }
                    i = next;
                    continue;
                }
                match name.as_str() {
                    "layer" if condition.is_empty() || crate::layers::parse_layer_name(&condition).is_some() => {
                        self.rules(prelude_end + 1, close);
                    }
                    "property" => {
                        let body = self.str(prelude_end + 1, close);
                        if crate::registered_props::parse_property_rule(&condition, &body).is_none() {
                            self.report(DiagnosticKind::AtRule, "css-at-rule", i, format!("invalid @property {condition}"));
                        }
                    }
                    "container" => { self.container_condition(&condition, i); self.rules(prelude_end + 1, close); }
                    "media" => { self.media_condition(&condition, i); self.rules(prelude_end + 1, close); }
                    "keyframes" | "-webkit-keyframes" => self.keyframes(prelude_end + 1, close),
                    "supports" => match native_gate(&condition) {
                        Some(true) => self.rules(prelude_end + 1, close),
                        Some(false) => {} // web only
                        None => self.report(DiagnosticKind::AtRule, "css-supports", i, format!("@supports {condition}")),
                    },
                    "font-face" => {
                        // Bundled fonts are supported; what a host could not honour fails.
                        if let Err(errors) = crate::font_face::parse_font_face_for(&self.str(prelude_end + 1, close), self.target) {
                            for e in errors {
                                self.report(DiagnosticKind::AtRule, e.id, i, e.what);
                            }
                        }
                    }
                    _ => self.report(DiagnosticKind::AtRule, "css-at-rule", i, format!("@{name}")),
                }
                i = next;
                continue;
            }
            if !is_block {
                self.report(DiagnosticKind::Selector, "css-selector", i, "a rule without a block".to_owned());
                i = next;
                continue;
            }
            let selector = text::trim(&self.str(i, prelude_end)).to_owned();
            self.style_rule(&selector, i, prelude_end + 1, close);
            i = next;
        }
    }

    fn media_condition(&mut self, condition: &str, at: usize) {
        if resolver::has_env(condition.as_bytes()) {
            self.report(DiagnosticKind::AtRule, "css-env", at, format!("env() in the condition `@media {condition}`"));
        } else if let Some(feature) = crate::media::unknown_feature(condition) {
            self.report(DiagnosticKind::AtRule, "css-media-feature", at, format!("the media feature `{feature}`"));
        }
    }

    fn container_condition(&mut self, condition: &str, at: usize) {
        if resolver::has_env(condition.as_bytes()) {
            self.report(DiagnosticKind::AtRule, "css-env", at, format!("env() in the condition `@container {condition}`"));
        } else if let Some(feature) = crate::media::unknown_container_feature(condition) {
            self.report(DiagnosticKind::AtRule, "css-container-feature", at, format!("the container query `{feature}`"));
        }
    }

    /// A style rule (selector list `selector` at `at`, block `start..end`) and its nested rules
    /// as the parser lowers them ([`crate::nesting`]).
    fn style_rule(&mut self, selector: &str, at: usize, start: usize, end: usize) {
        self.selector_text(selector, at);
        let prev_placeholder = self.in_placeholder;
        self.in_placeholder = selectors::parse_list(selector, false).is_some_and(|list| {
            list.iter().any(|s| s.subject().pseudo_element == Some(selectors::PseudoElement::Placeholder))
        });
        if !nesting::has_nested_rule(self.b, start, end) {
            self.declarations(start, end);
            self.in_placeholder = prev_placeholder;
            return;
        }
        let items = nesting::split_body(self.b, start, end);
        let decls: Vec<(usize, usize)> =
            items.iter().filter_map(|i| if let nesting::BodyItem::Decl(s, e) = *i { Some((s, e)) } else { None }).collect();
        self.block = decls.iter().flat_map(|&(s, e)| self.block_declarations(s, e)).collect();
        for &(s, e) in &decls {
            self.declaration(s, e);
        }
        self.block.clear();
        self.in_placeholder = prev_placeholder;
        for item in items {
            let nesting::BodyItem::Rule { prelude, body } = item else { continue };
            let p_at = self.first_non_ws(prelude.0, prelude.1);
            let p = text::trim(&self.str(prelude.0, prelude.1)).to_owned();
            if let Some(rest) = p.strip_prefix('@') {
                let name_len = rest.find(|c: char| c.is_whitespace() || c == '(').unwrap_or(rest.len());
                let name = text::lower(&rest[..name_len]);
                let condition = text::trim(&rest[name_len..]).to_owned();
                match name.as_str() {
                    "layer" if condition.is_empty() || crate::layers::parse_layer_name(&condition).is_some() => {
                        self.style_rule(selector, p_at, body.0, body.1);
                    }
                    "container" => { self.container_condition(&condition, p_at); self.style_rule(selector, p_at, body.0, body.1); }
                    "media" => { self.media_condition(&condition, p_at); self.style_rule(selector, p_at, body.0, body.1); }
                    "supports" => match native_gate(&condition) {
                        Some(true) => self.style_rule(selector, p_at, body.0, body.1),
                        Some(false) => {} // web only
                        None => self.report(DiagnosticKind::AtRule, "css-supports", p_at, format!("@supports {condition}")),
                    },
                    _ => self.report(DiagnosticKind::AtRule, "css-at-rule", p_at, format!("@{name}")),
                }
            } else {
                self.style_rule(&nesting::nest_selector(selector, &p), p_at, body.0, body.1);
            }
        }
    }

    /// Keyframe blocks may only animate what native runs: the hosts' compositor properties and the
    /// paint properties the core samples ([`motion::keyframes_accepted`]).
    fn keyframes(&mut self, start: usize, end: usize) {
        let parser = CssParser::new(self.b);
        let b = self.b;
        let mut i = start;
        loop {
            i = self.first_non_ws(i, end);
            if i >= end {
                return;
            }
            let pe = parser.scan_prelude(i, end);
            if !(pe < end && b[pe] == b'{') {
                return;
            }
            let close = parser.matching_brace(pe, end);
            for (j, k) in crate::syntax::split_declaration_spans(b, pe + 1, close) {
                let at = self.first_non_ws(j, k);
                let item = self.str(at, k);
                if let Some(colon) = item.find(':') {
                    let name = text::lower(text::trim(&item[..colon]));
                    if support::property_rule(&name).is_some() || !motion::keyframes_accepted(&name) {
                        self.report(DiagnosticKind::Property, "css-keyframes-property", at, format!("`{name}` in @keyframes"));
                    } else if let Some(finding) = self.filters.remove(&at) {
                        self.report_filter(at, finding);
                    } else if let Some(call) = bad_env(&item[colon + 1..]) {
                        self.report(DiagnosticKind::Value, "css-env", at, format!("{call} (in @keyframes `{}`)", text::trim(&item)));
                    }
                }
            }
            i = close + 1;
        }
    }

    /// Checks a selector list `text` (a nested rule's resolved against its parent), reported at
    /// `start`. Uses the `selectors 0.44` AST directly (no hand-rolled char scanning).
    fn selector_text(&mut self, text: &str, start: usize) {
        let issues = selectors::lint_selector_ast(text);
        for issue in issues {
            match issue {
                SelectorLintIssue::HtmlOverlay => {
                    self.report(DiagnosticKind::Selector, "css-html-overlay", start, format!("the selector `{text}`"));
                }
                SelectorLintIssue::InvalidSelector => {
                    self.report(DiagnosticKind::Selector, "css-selector", start, format!("the selector `{text}`"));
                }
                SelectorLintIssue::PseudoElement(name) => {
                    self.report(DiagnosticKind::Selector, "css-pseudo-element", start, format!("the pseudo-element ::{name}"));
                }
                SelectorLintIssue::InteractionPseudo { name, on_generated } => {
                    if on_generated || self.target.is_some_and(|t| !crate::support::INPUT_TARGETS.contains(&t)) {
                        self.report(DiagnosticKind::Selector, "css-interaction-pseudo", start, format!(":{name}"));
                    }
                }
                SelectorLintIssue::HasOnDocumentElement => {
                    self.report(DiagnosticKind::Selector, "css-pseudo-never", start, ":has() on the document element".to_owned());
                }
                SelectorLintIssue::ForgivingInvalid(desc) => {
                    self.report(DiagnosticKind::Selector, "css-forgiving-selector", start, desc);
                }
                SelectorLintIssue::PseudoNever(desc) => {
                    self.report(DiagnosticKind::Selector, "css-pseudo-never", start, desc);
                }
            }
        }
    }

    fn declarations(&mut self, start: usize, end: usize) {
        self.block = self.block_declarations(start, end);
        self.declaration_items(start, end);
        self.block.clear();
    }

    /// (lowercased name, value without `!important`) of every declaration in `start..end`.
    fn block_declarations(&self, start: usize, end: usize) -> Vec<(String, String)> {
        let text = self.str(start, end);
        let mut out = Vec::new();
        for item in crate::text::split_top_level(&text, b';') {
            let Some(colon) = item.find(':') else { continue };
            let name = text::lower(text::trim(&item[..colon]));
            let mut value = text::trim(&item[colon + 1..]).to_owned();
            if let Some(bang) = value.rfind('!')
                && text::lower(text::trim(&value[bang + 1..])) == "important"
            {
                value = text::trim(&value[..bang]).to_owned();
            }
            out.push((name, text::lower(&value)));
        }
        out
    }

    /// The last value of `name` in the rule being linted.
    fn block_value(&self, name: &str) -> Option<&str> {
        self.block.iter().rev().find(|(n, _)| n == name).map(|(_, v)| v.as_str())
    }

    /// The rule is the line clamp idiom: `display: -webkit-box`,
    /// `-webkit-box-orient: vertical` and a `-webkit-line-clamp`.
    fn line_clamp_idiom(&self) -> bool {
        self.block_value("display") == Some("-webkit-box")
            && matches!(self.block_value("-webkit-box-orient"), Some("vertical" | "block-axis"))
            && self.block_value("-webkit-line-clamp").is_some_and(|v| v != "none")
    }

    /// The rule clips its overflow in the block direction (`overflow` / `overflow-y`).
    fn block_clips(&self) -> bool {
        let clips = |v: &str| matches!(v, "hidden" | "clip");
        let mut y = None;
        for (n, v) in &self.block {
            match n.as_str() {
                "overflow" => y = text::split_spaces(v).last().map(|w| clips(w)),
                "overflow-y" | "overflow-block" => y = Some(clips(v)),
                _ => {}
            }
        }
        y == Some(true)
    }

    fn declaration_items(&mut self, start: usize, end: usize) {
        for (s, e) in crate::syntax::split_declaration_spans(self.b, start, end) {
            self.declaration(s, e);
        }
    }

    fn declaration(&mut self, start: usize, end: usize) {
        let at = self.first_non_ws(start, end);
        if at >= end {
            return;
        }
        let item = self.str(at, end);
        if item.starts_with('@') {
            self.report(DiagnosticKind::AtRule, "css-at-rule", at, item);
            return;
        }
        let Some(colon) = item.find(':') else {
            self.report(DiagnosticKind::Property, "css-not-declaration", at, format!("`{}`", text::trim(&item)));
            return;
        };
        let raw_name = text::trim(&item[..colon]);
        let name = text::lower(raw_name);
        let mut value = text::trim(&item[colon + 1..]).to_owned();
        if let Some(bang) = value.rfind('!')
            && text::lower(text::trim(&value[bang + 1..])) == "important"
        {
            value = text::trim(&value[..bang]).to_owned();
        }
        // Only the four safe-area insets exist in env() (custom properties too: they
        // carry the env() to the declaration that uses them).
        if let Some(call) = bad_env(&value) {
            self.report(DiagnosticKind::Value, "css-env", at, format!("{call} (in `{raw_name}: {value}`)"));
            return;
        }
        if raw_name.starts_with("--") {
            let is_ref = self.var_refs.contains(raw_name);
            match (lint_custom_prop::check(raw_name, &value, is_ref), self.filters.remove(&at)) {
                (None | Some(("css-filter-function", _)), Some(finding)) => self.report_filter(at, finding),
                (Some((id, what)), _) => self.report(DiagnosticKind::Value, id, at, what),
                (None, None) => {}
            }
            return;
        }
        if IGNORED_HINTS.contains(&name.as_str()) {
            return;
        }
        if self.in_placeholder && !matches!(name.as_str(), "color" | "opacity") {
            self.report(
                DiagnosticKind::Property,
                "css-placeholder-property",
                at,
                format!("`{name}` in ::placeholder"),
            );
            return;
        }
        if let Some(id) = support::property_rule(&name) {
            self.report(DiagnosticKind::Property, id, at, format!("`{name}: {value}`"));
            return;
        }
        if name == "backdrop-filter" || name == "-webkit-backdrop-filter" {
            // `none` draws nothing on the web either; anything else needs the backdrop.
            let v = text::lower(text::trim(&value));
            if matches!(v.as_str(), "none" | "inherit" | "initial" | "unset" | "revert" | "revert-layer") {
                return;
            }
            // Portable builds require blur support on every native target.
            let pending = &support::BACKDROP_BLUR_PENDING_TARGETS;
            let allows_blur = self.target.map_or(pending.is_empty(), |t| !pending.contains(&t));
            if allows_blur && substitutions(&value, self.vars, 0).iter().all(|candidate| {
                text::trim(candidate).is_empty() || backdrop_supported(candidate)
            }) {
                return;
            }
            self.report(DiagnosticKind::Property, "css-backdrop-filter", at, format!("`{name}: {value}`"));
            return;
        }
        if name == "line-clamp" {
            self.report(DiagnosticKind::Property, "css-line-clamp", at, "the property `line-clamp`".to_owned());
            return;
        }
        // `direction: ltr | rtl` and `unicode-bidi: normal | isolate` are supported on every
        // native target; anything else fails the build instead of being dropped.
        if name == "direction" || name == "unicode-bidi" {
            for candidate in substitutions(&value, self.vars, 0) {
                let v = text::lower(text::trim(&candidate));
                let id = match (name.as_str(), v.as_str()) {
                    (_, "inherit" | "initial" | "unset" | "revert" | "revert-layer") => None,
                    ("direction", "ltr" | "rtl") | ("unicode-bidi", "normal" | "isolate") => None,
                    ("direction", _) => Some("css-value"),
                    _ => Some("css-unicode-bidi"),
                };
                if let Some(id) = id {
                    let what = if candidate == value {
                        format!("`{name}: {value}`")
                    } else {
                        format!("`{name}: {candidate}` (from `{name}: {value}`)")
                    };
                    self.report(DiagnosticKind::Value, id, at, what);
                    return;
                }
            }
            return;
        }
        let is_svg_only = Prop::by_name(&name).is_none() && shorthands::longhands(&name).is_none();
        if is_svg_only && !SVG_PROPERTIES.contains(&name.as_str()) {
            self.report(DiagnosticKind::Property, "css-property", at, format!("the property `{name}`"));
            return;
        }
        // A value with var() is checked with every value its custom properties are declared with.
        let has_var = text::lower(&value).contains("var(");
        for candidate in substitutions(&value, self.vars, 0) {
            // Tailwind's composed utilities (`var(--tw-a,) var(--tw-b,)`) produce an empty
            // candidate when every optional slot falls back to empty (invalid at computed-value
            // time -> `unset` in Chromium, never a silent native approximation).
            if has_var && text::trim(&candidate).is_empty() {
                continue;
            }
            // env(safe-area-inset-*) is a length on every host (0px where there is no safe area).
            let candidate = if resolver::has_env(candidate.as_bytes()) {
                resolver::substitute_env(&candidate, &SafeAreaInsets::default()).unwrap_or(candidate)
            } else {
                candidate
            };
            let diag = if is_svg_only {
                crate::svg::check_property(&name, &candidate).map(|(id, what)| (DiagnosticKind::Value, id, what))
            } else {
                self.check_value(&name, &candidate)
            };
            if let Some((kind, id, what)) = diag {
                let what = if candidate == value { what } else { format!("{what} (from `{name}: {value}`)") };
                self.report(kind, id, at, what);
                return;
            }
        }
        if let Some(finding) = self.filters.remove(&at) {
            self.report_filter(at, finding);
        }
    }

    /// The first problem with `name: value` (no var() left in `value`).
    fn check_value(&self, name: &str, value: &str) -> Option<(DiagnosticKind, &'static str, String)> {
        let decl = || format!("`{name}: {value}`");
        if Prop::by_name(name) == Some(Prop::TransitionProperty) || name == "transition" {
            let props: Vec<String> = if name == "transition" {
                motion::expand_transition(value)
                    .and_then(|v| v.into_iter().next())
                    .map(|(_, l)| motion::list(&l))
                    .unwrap_or_default()
            } else {
                motion::list(value)
            };
            for p in props.iter().map(|p| text::lower(p)) {
                if !motion::transition_accepted(&p)
                    || (!matches!(p.as_str(), "none" | "all") && !p.starts_with("--") && support::property_rule(&p).is_some())
                {
                    return Some((DiagnosticKind::Value, "css-transition-property", format!("a transition of `{p}`")));
                }
            }
        }
        if name == "-webkit-line-clamp" && text::lower(text::trim(value)) != "none" && self.line_clamp_idiom() && !self.block_clips() {
            return Some((DiagnosticKind::Value, "css-line-clamp-overflow", decl()));
        }
        if name == "animation" && text::split_spaces(&text::lower(value)).contains(&"paused") {
            return Some((DiagnosticKind::Value, "css-animation-paused", decl()));
        }
        let pairs: Vec<(Prop, String)> = if let Some(p) = Prop::by_name(name) {
            vec![(p, value.to_owned())]
        } else {
            let longs = shorthands::longhands(name).unwrap_or(&[]);
            match shorthands::expand(name, value) {
                Some(ps) if !longs.is_empty() => ps,
                _ => return Some((DiagnosticKind::Value, "css-value", decl())),
            }
        };
        for (p, v) in &pairs {
            if *p == Prop::BackgroundImage && properties::wide(&text::lower(text::trim(v))).is_none() && !properties::is_supported_image(v) {
                return Some((
                    DiagnosticKind::Value,
                    "css-value",
                    format!("{} (one linear-gradient(), radial-gradient(), conic-gradient() or url() only: no repeating gradients, color hints, interpolation methods, 3- / 4-value positions or several layers)", decl()),
                ));
            }
            if properties::parse(*p, v).is_none() {
                return Some((DiagnosticKind::Value, "css-value", decl()));
            }
        }
        for (p, v) in &pairs {
            if let Some((id, what)) = support::check_longhand(*p, v, self.target) {
                if !support::rule_applies(id, self.target, self.android_min_sdk) {
                    continue;
                }
                // The line clamp idiom is the one supported `-webkit-box`.
                if id == "css-display-legacy-box" && text::lower(text::trim(v)) == "-webkit-box" && self.line_clamp_idiom() {
                    continue;
                }
                let what = if pairs.len() > 1 { format!("{what} (from `{name}: {value}`)") } else { what };
                return Some((DiagnosticKind::Value, id, what));
            }
        }
        None
    }
}

/// The `bake-css-lint` build gate: JSON sources in, JSON diagnostics out.
///
/// stdin:  `[{"file": "src/styles.css", "line": 1, "css": "..."}]` (`line`: where `css` starts)
/// stdout: `[{"file", "line", "column", "kind", "id", "message"}]`, with `webOnly` for a
/// declaration that `css.webOnly` can leave out ([`CssDiagnostic::web_only`]).
#[doc(hidden)]
pub fn lint_cli(input: &str) -> Result<String, String> {
    lint_cli_target(input, None)
}

/// [`lint_cli`] for one native target.
#[doc(hidden)]
pub fn lint_cli_target(input: &str, target: Option<&str>) -> Result<String, String> {
    lint_cli_min_sdk(input, target, crate::support::ANDROID_DEFAULT_MIN_SDK)
}

/// [`lint_cli_target`] for an Android app whose minSdk is `android_min_sdk`.
pub fn lint_cli_min_sdk(input: &str, target: Option<&str>, android_min_sdk: u32) -> Result<String, String> {
    use crate::json::{self, Json};
    let sources = json::parse(input).ok_or("input is not JSON")?;
    let sources = sources.as_array().ok_or("expected an array of sources")?;
    let mut parsed = Vec::new();
    let mut vars = Vars::new();
    let mut var_refs = BTreeSet::new();
    for s in sources {
        let file = s.get("file").and_then(Json::as_str).ok_or("source without `file`")?;
        let css = s.get("css").and_then(Json::as_str).ok_or("source without `css`")?;
        let first = match s.get("line") {
            None | Some(Json::Null) => 1,
            Some(l) => l.as_i64().ok_or("`line` is not an integer")?,
        };
        collect_vars(css, &mut vars);
        lint_custom_prop::collect_var_refs(css, &mut var_refs);
        parsed.push((file, blank_comments(css.as_bytes()), first));
    }
    let bytes: Vec<&[u8]> = parsed.iter().map(|(_, bytes, _)| bytes.as_slice()).collect();
    let filters = lint_filter::check(&bytes, &Vars::new());
    let mut out = Vec::new();
    for ((file, bytes, first), filters) in parsed.iter().zip(filters) {
        for d in lint_with_refs(bytes, target, &vars, &var_refs, filters, android_min_sdk) {
            let mut finding = vec![
                ("file", Json::Str((*file).to_owned())),
                ("line", Json::Int(d.line as i64 + first - 1)),
                ("column", Json::Int(d.column as i64)),
                ("kind", Json::Str(d.kind.as_str().to_owned())),
                ("id", Json::Str(d.id.to_owned())),
                ("message", Json::Str(d.message)),
            ];
            finding.extend(d.web_only.map(|entry| ("webOnly", Json::Str(entry))));
            out.push(Json::obj(finding));
        }
    }
    Json::Arr(out).encode().map_err(|_| "non-finite number".to_owned())
}
