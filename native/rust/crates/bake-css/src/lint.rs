//! The native CSS profile as a build gate (port of `Parser/Lint.swift`), fail closed.
//!
//! Everything the parser and cascade would silently skip (unknown properties, values that do not
//! parse, selectors that fail or can never match, unsupported at-rules) and everything they would
//! approximate ([`crate::support::RULES`]: `display: table` as a block, `position: sticky` as
//! relative, ...) is reported instead, with a rule id.
//!
//! Escape hatches (both evaluated by browsers as ordinary `@supports`):
//!   `@supports not (-bake-native: true) { ... }`  web only, not linted, skipped on native
//!   `@supports (-bake-native: true) { ... }`      native only (linted)
//! and `/* bake-allow <id> */` on the reported line (applied by `bake build`).

use std::collections::BTreeMap;

use crate::motion;
use crate::nesting;
use crate::properties::{self, Prop};
use crate::selectors::{self, LEGACY_PSEUDO_ELEMENTS, NEVER_PSEUDOS};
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

/// The declaration names recognized by the engine, excluding custom properties and hints.
pub fn supported_properties() -> Vec<&'static str> {
    let mut names: Vec<_> = Prop::names().keys().copied()
        .chain(shorthands::LONGHANDS.iter().map(|(name, _)| *name))
        .collect();
    names.sort_unstable();
    names.dedup();
    names
}

/// Custom property values declared anywhere in the linted sources: `var()` uses are checked with
/// every value their property is declared with.
pub type Vars = BTreeMap<String, Vec<String>>;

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
    let bytes = blank_comments(css.as_bytes());
    let mut l = Linter::new(&bytes, target, vars);
    l.android_min_sdk = android_min_sdk;
    l.rules(0, bytes.len());
    l.out
}

/// Adds the `--name: value` declarations of `css` to `vars`.
pub fn collect_vars(css: &str, vars: &mut Vars) {
    let b = blank_comments(css.as_bytes());
    let s = text::decode(&b);
    let bytes = s.as_bytes();
    let mut i = 0;
    while i + 2 < bytes.len() {
        let boundary = i == 0 || matches!(bytes[i - 1], b'{' | b';' | b' ' | b'\n' | b'\t' | b'\r');
        if boundary && bytes[i] == b'-' && bytes[i + 1] == b'-' {
            let mut j = i + 2;
            while j < bytes.len() && (bytes[j].is_ascii_alphanumeric() || bytes[j] == b'-' || bytes[j] == b'_') {
                j += 1;
            }
            let name = s[i..j].to_owned();
            let mut k = j;
            while k < bytes.len() && text::is_ws(bytes[k]) {
                k += 1;
            }
            if k < bytes.len() && bytes[k] == b':' {
                let start = k + 1;
                let mut depth = 0i32;
                let mut e = start;
                while e < bytes.len() {
                    match bytes[e] {
                        b'(' | b'[' => depth += 1,
                        b')' | b']' => depth -= 1,
                        b';' | b'}' if depth <= 0 => break,
                        _ => {}
                    }
                    e += 1;
                }
                let mut value = text::trim(&s[start..e]).to_owned();
                if let Some(bang) = value.rfind('!')
                    && text::lower(text::trim(&value[bang + 1..])) == "important"
                {
                    value = text::trim(&value[..bang]).to_owned();
                }
                let lower_val = text::lower(&value);
                if !matches!(lower_val.as_str(), "initial" | "inherit" | "unset" | "revert" | "revert-layer") {
                    let list = vars.entry(name).or_default();
                    if !list.contains(&value) {
                        list.push(value);
                    }
                }
                i = e;
                continue;
            }
            i = j;
            continue;
        }
        i += 1;
    }
}

/// `value` with every `var()` replaced, once per combination of declared values (and fallbacks).
/// Empty when a `var()` has neither: a value set at run time (inline style) is not checked.
///
/// Sequential sibling `var()` calls (e.g. Tailwind's 5-slot `font-variant-numeric`) do not consume
/// nesting depth; only recursive expansion of a custom property's own value increments `nest_depth`.
/// When the cartesian product exceeds 64 combinations, every slot's distinct candidates are still
/// swept individually with default/fallback values in the other slots so no unsupported value can
/// fail open behind the cap.
fn substitutions(value: &str, vars: &Vars, nest_depth: u32) -> Vec<String> {
    let mut active = Vec::new();
    substitutions_inner(value, vars, nest_depth, &mut active)
}

fn substitutions_inner(value: &str, vars: &Vars, nest_depth: u32, active: &mut Vec<String>) -> Vec<String> {
    const MAX_NEST_DEPTH: u32 = 8;
    const MAX_CARTESIAN: usize = 64;

    if nest_depth > MAX_NEST_DEPTH {
        return Vec::new();
    }

    // Split `value` into literal spans and top-level `var(...)` slots.
    let mut literals: Vec<&str> = Vec::new();
    let mut slots: Vec<(String, Option<String>)> = Vec::new();
    let mut cursor = 0usize;
    let b = value.as_bytes();
    while cursor < b.len() {
        let lower_rest = text::lower(&value[cursor..]);
        let Some(rel) = lower_rest.find("var(") else { break };
        let at = cursor + rel;
        let Some(close) = text::matching_paren(b, at + 3) else { return Vec::new() };
        literals.push(&value[cursor..at]);
        let args = &value[at + 4..close];
        let parts = text::split_top_level(args, b',');
        let name = text::trim(parts.first().map(String::as_str).unwrap_or("")).to_owned();
        let fallback = args.find(',').map(|c| text::trim(&args[c + 1..]).to_owned());
        slots.push((name, fallback));
        cursor = close + 1;
    }
    if slots.is_empty() {
        return vec![value.to_owned()];
    }
    literals.push(&value[cursor..]);

    // Expand each slot's declared values + fallback independently.
    let mut slot_values: Vec<Vec<String>> = Vec::with_capacity(slots.len());
    let mut slot_defaults: Vec<String> = Vec::with_capacity(slots.len());
    for (name, fallback) in slots {
        let mut expanded: Vec<String> = Vec::new();
        let push_unique = |list: &mut Vec<String>, s: String| {
            if !list.contains(&s) {
                list.push(s);
            }
        };
        if !active.iter().any(|a| a == &name) {
            if let Some(decls) = vars.get(&name) {
                active.push(name.clone());
                for d in decls {
                    for r in substitutions_inner(d, vars, nest_depth + 1, active) {
                        push_unique(&mut expanded, r);
                    }
                }
                active.pop();
            }
        }
        let mut default_val: Option<String> = None;
        if let Some(fb) = fallback {
            for r in substitutions_inner(&fb, vars, nest_depth + 1, active) {
                if default_val.is_none() {
                    default_val = Some(r.clone());
                }
                push_unique(&mut expanded, r);
            }
        }
        if expanded.is_empty() {
            return Vec::new();
        }
        let def = default_val.unwrap_or_else(|| expanded[0].clone());
        slot_defaults.push(def);
        slot_values.push(expanded);
    }

    // CSS Variables Level 1: adjacent `var()` calls (e.g. minified `var(--a)var(--b)`)
    // remain separate tokens and must not glue into a single identifier/dimension.
    fn push_piece(out: &mut String, piece: &str) {
        if piece.is_empty() {
            return;
        }
        if let (Some(&prev), Some(&next)) = (out.as_bytes().last(), piece.as_bytes().first())
            && !prev.is_ascii_whitespace()
            && !matches!(prev, b'(' | b'[' | b',' | b'/' | b':' | b';')
            && !next.is_ascii_whitespace()
            && !matches!(next, b')' | b']' | b',' | b'/' | b':' | b';')
        {
            out.push(' ');
        }
        out.push_str(piece);
    }

    let build = |chosen: &[&str]| -> String {
        let mut s = String::new();
        for (i, c) in chosen.iter().enumerate() {
            push_piece(&mut s, literals[i]);
            push_piece(&mut s, c);
        }
        push_piece(&mut s, literals[chosen.len()]);
        s
    };

    let mut total: usize = 1;
    for sv in &slot_values {
        total = total.saturating_mul(sv.len());
    }

    let mut out: Vec<String> = Vec::new();
    let mut chosen: Vec<&str> = Vec::with_capacity(slot_values.len());
    fn emit_cartesian<'a>(
        idx: usize,
        slot_values: &'a [Vec<String>],
        chosen: &mut Vec<&'a str>,
        build: &dyn Fn(&[&str]) -> String,
        out: &mut Vec<String>,
        limit: usize,
    ) {
        if out.len() >= limit {
            return;
        }
        if idx == slot_values.len() {
            let s = build(chosen);
            if !out.contains(&s) {
                out.push(s);
            }
            return;
        }
        for v in &slot_values[idx] {
            chosen.push(v.as_str());
            emit_cartesian(idx + 1, slot_values, chosen, build, out, limit);
            chosen.pop();
            if out.len() >= limit {
                return;
            }
        }
    }
    emit_cartesian(0, &slot_values, &mut chosen, &build, &mut out, MAX_CARTESIAN);

    // If the cartesian product overflowed MAX_CARTESIAN, sweep every candidate of every slot
    // against defaults for all other slots so no unsupported value in any slot can hide past the cap.
    if total > MAX_CARTESIAN {
        let base: Vec<&str> = slot_defaults.iter().map(String::as_str).collect();
        for (slot_idx, sv) in slot_values.iter().enumerate() {
            let mut row = base.clone();
            for v in sv {
                row[slot_idx] = v.as_str();
                let s = build(&row);
                if !out.contains(&s) {
                    out.push(s);
                }
            }
        }
    }
    out
}

/// The first `env()` in `value` the engine does not provide: a name other than
/// `safe-area-inset-top | right | bottom | left` (keyboard-inset-*, titlebar-area-*,
/// viewport-segment-* with its indices, safe-area-max-inset-*, ...) or an unclosed call.
/// Fallbacks are checked too.
/// A `filter` value in `@keyframes` (its `var()`s not substituted yet) names a filter function
/// native does not draw.
fn keyframe_filter_unsupported(value: &str) -> bool {
    const OK: [&str; 27] = [
        "blur", "brightness", "contrast", "grayscale", "opacity", "saturate", "drop-shadow", "var", "calc", "min", "max",
        "clamp", "env", "rgb", "rgba", "hsl", "hsla", "hwb", "lab", "lch", "oklab", "oklch", "color", "color-mix", "light-dark",
        "round", "abs",
    ];
    let v = text::lower(value);
    let b = v.as_bytes();
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'(' {
            let mut j = i;
            while j > 0 && (b[j - 1].is_ascii_alphanumeric() || b[j - 1] == b'-' || b[j - 1] == b'_') {
                j -= 1;
            }
            if j < i && !OK.contains(&&v[j..i]) {
                return true;
            }
        }
        i += 1;
    }
    false
}

pub(crate) fn bad_env(value: &str) -> Option<String> {
    let b = value.as_bytes();
    let mut i = 0;
    while i < b.len() {
        if resolver::is_env_at(b, i) {
            let Some(close) = text::matching_paren(b, i + 3) else {
                return Some(format!("the unclosed `{}`", text::trim(&value[i..])));
            };
            let inner = &value[i + 4..close];
            let name = text::split_top_level(inner, b',').into_iter().next().unwrap_or_default();
            if !SafeAreaInsets::NAMES.contains(&text::trim(&name)) {
                return Some(format!("`{}`", &value[i..=close]));
            }
            i += 4;
            continue;
        }
        i += 1;
    }
    None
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
    None
}

/// Comments become spaces; newlines stay so line numbers survive.
fn blank_comments(b: &[u8]) -> Vec<u8> {
    let mut out = b.to_vec();
    let mut i = 0;
    let mut quote: u8 = 0;
    while i < b.len() {
        let c = b[i];
        if quote != 0 {
            if c == b'\\' {
                i += 2;
                continue;
            }
            if c == quote {
                quote = 0;
            }
            i += 1;
            continue;
        }
        if c == b'"' || c == b'\'' {
            quote = c;
            i += 1;
            continue;
        }
        if c == b'/' && i + 1 < b.len() && b[i + 1] == b'*' {
            let start = i;
            i += 2;
            while i + 1 < b.len() && !(b[i] == b'*' && b[i + 1] == b'/') {
                i += 1;
            }
            i = b.len().min(i + 2);
            for k in start..i {
                if out[k] != b'\n' {
                    out[k] = b' ';
                }
            }
            continue;
        }
        i += 1;
    }
    out
}

struct Linter<'a> {
    b: &'a [u8],
    line_starts: Vec<usize>,
    target: Option<&'a str>,
    /// The Android app's minSdk (rules the host lifts from an API level).
    android_min_sdk: u32,
    vars: &'a Vars,
    out: Vec<CssDiagnostic>,
    /// The declarations (lowercased name, value) of the rule being linted: CSS c1 checks
    /// properties that only work together (the line clamp idiom).
    block: Vec<(String, String)>,
    /// True while linting declarations directly belonging to a selector targeting `::placeholder`.
    in_placeholder: bool,
}

impl<'a> Linter<'a> {
    fn new(b: &'a [u8], target: Option<&'a str>, vars: &'a Vars) -> Self {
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
        self.out.push(CssDiagnostic { kind, id, line, column, message });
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
                    if name != "import" && name != "charset" {
                        self.report(DiagnosticKind::AtRule, "css-at-rule", i, format!("@{name}"));
                    }
                    i = next;
                    continue;
                }
                match name.as_str() {
                    "media" => {
                        self.media_condition(&condition, i);
                        self.rules(prelude_end + 1, close)
                    }
                    "container" => {
                        self.container_condition(&condition, i);
                        self.rules(prelude_end + 1, close)
                    }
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
                    "media" => {
                        self.media_condition(&condition, p_at);
                        self.style_rule(selector, p_at, body.0, body.1);
                    }
                    "container" => {
                        self.container_condition(&condition, p_at);
                        self.style_rule(selector, p_at, body.0, body.1);
                    }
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
            let mut j = pe + 1;
            while j < close {
                let mut k = j;
                while k < close && b[k] != b';' {
                    k += 1;
                }
                let at = self.first_non_ws(j, k);
                let item = self.str(at, k);
                if let Some(colon) = item.find(':') {
                    let name = text::lower(text::trim(&item[..colon]));
                    if !motion::keyframes_accepted(&name) {
                        self.report(DiagnosticKind::Property, "css-keyframes-property", at, format!("`{name}` in @keyframes"));
                    } else if name == "filter" && keyframe_filter_unsupported(&item[colon + 1..]) {
                        self.report(DiagnosticKind::Value, "css-filter-function", at, format!("`{}` in @keyframes", text::trim(&item)));
                    } else if let Some(call) = bad_env(&item[colon + 1..]) {
                        self.report(DiagnosticKind::Value, "css-env", at, format!("{call} (in @keyframes `{}`)", text::trim(&item)));
                    }
                }
                j = k + 1;
            }
            i = close + 1;
        }
    }

    /// Checks a selector list `text` (a nested rule's resolved against its parent), reported at
    /// `start`.
    fn selector_text(&mut self, text: &str, start: usize) {
        let text = text.to_owned();
        if selectors::parse_list(&text, false).is_none() {
            self.report(DiagnosticKind::Selector, "css-selector", start, format!("the selector `{text}`"));
            return;
        }
        // Parsed, but parts of it can never match on native, or would be dropped.
        let s: Vec<char> = text.chars().collect();
        let mut k = 0;
        while k < s.len() {
            // An escaped character is part of a name (`.\:has\(x`, a Tailwind class), not syntax.
            if s[k] == '\\' {
                k += 2;
                continue;
            }
            if s[k] != ':' {
                k += 1;
                continue;
            }
            let element = k + 1 < s.len() && s[k + 1] == ':';
            let mut j = k + if element { 2 } else { 1 };
            let mut name = String::new();
            while j < s.len() && (s[j].is_alphanumeric() || s[j] == '-' || s[j] == '_') {
                name.push(s[j]);
                j += 1;
            }
            let name = text::lowercased(&name);
            k = j;
            // Functional arguments (balanced parentheses).
            let args = if j < s.len() && s[j] == '(' {
                let mut depth = 0;
                let mut e = j;
                while e < s.len() {
                    if s[e] == '\\' {
                        e += 2;
                        continue;
                    }
                    if s[e] == '(' {
                        depth += 1;
                    } else if s[e] == ')' {
                        depth -= 1;
                        if depth == 0 {
                            break;
                        }
                    }
                    e += 1;
                }
                Some(s[j + 1..e.min(s.len())].iter().collect::<String>())
            } else {
                None
            };
            if (element || LEGACY_PSEUDO_ELEMENTS.contains(&name.as_str())) && selectors::PseudoElement::from_name(&name).is_some() {
                // Generated content (`::before` / `::after`).
            } else if element || LEGACY_PSEUDO_ELEMENTS.contains(&name.as_str()) {
                self.report(DiagnosticKind::Selector, "css-pseudo-element", start, format!("the pseudo-element ::{name}"));
            } else if crate::support::INTERACTION_PSEUDOS.contains(&name.as_str()) {
                // Matched by the core on hosts that feed it raw input; never on a generated
                // box (`::before:hover`: it has no interaction state of its own).
                let compound = compound_start(&s[..k]);
                let on_generated = s[compound..k].windows(2).any(|w| w == [':', ':']);
                if on_generated || self.target.is_some_and(|t| !crate::support::INPUT_TARGETS.contains(&t)) {
                    self.report(DiagnosticKind::Selector, "css-interaction-pseudo", start, format!(":{name}"));
                }
            } else if name == "has" && {
                // `:has()` on html / body / `:root` / `#root`: the native document chain has no
                // children to search, so it would never match.
                let head: String = s[compound_start(&s[..k])..k].iter().collect::<String>().to_ascii_lowercase();
                let tag_end = head.find(|c: char| !(c.is_ascii_alphanumeric() || c == '-' || c == '_')).unwrap_or(head.len());
                matches!(&head[..tag_end], "html" | "body") || head.contains(":root") || head.contains("#root")
            } {
                self.report(DiagnosticKind::Selector, "css-pseudo-never", start, format!(":has() on the document element"));
            } else if NEVER_PSEUDOS.contains(&name.as_str()) || name.starts_with("-webkit-") || name == "host-context" {
                self.report(DiagnosticKind::Selector, "css-pseudo-never", start, format!(":{name}"));
            } else if let Some(args) = args {
                match name.as_str() {
                    "is" | "where" | "matches" | "any" if selectors::parse_list(&args, false).is_none() => {
                        self.report(DiagnosticKind::Selector, "css-forgiving-selector", start, format!(":{name}({args})"));
                    }
                    n if n.starts_with("nth-") && text::lower(&args).contains(" of ") => {
                        self.report(DiagnosticKind::Selector, "css-nth-of", start, format!(":{name}({args})"));
                    }
                    "dir" if !matches!(text::lower(text::trim(&args)).as_str(), "ltr" | "rtl") => {
                        self.report(DiagnosticKind::Selector, "css-pseudo-never", start, format!(":dir({args})"));
                    }
                    _ => {}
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
        let b = self.b;
        let mut i = start;
        let mut item_start = start;
        let mut depth = 0i32;
        let mut quote: u8 = 0;
        while i <= end {
            let c = if i < end { b[i] } else { b';' };
            if quote != 0 {
                if c == b'\\' {
                    i += 2;
                    continue;
                }
                if c == quote {
                    quote = 0;
                }
            } else {
                match c {
                    b'"' | b'\'' => quote = c,
                    b'(' | b'[' | b'{' => depth += 1,
                    b')' | b']' | b'}' => depth = (depth - 1).max(0),
                    b';' if depth == 0 => {
                        self.declaration(item_start, i);
                        item_start = i + 1;
                    }
                    _ => {}
                }
            }
            i += 1;
        }
        if item_start < end {
            self.declaration(item_start, end);
        }
    }

    fn declaration(&mut self, start: usize, end: usize) {
        let at = self.first_non_ws(start, end);
        if at >= end {
            return;
        }
        let item = self.str(at, end);
        let Some(colon) = item.find(':') else {
            self.report(DiagnosticKind::Property, "css-not-declaration", at, format!("`{}`", text::trim(&item)));
            return;
        };
        let name = text::lower(text::trim(&item[..colon]));
        let mut value = text::trim(&item[colon + 1..]).to_owned();
        if let Some(bang) = value.rfind('!')
            && text::lower(text::trim(&value[bang + 1..])) == "important"
        {
            value = text::trim(&value[..bang]).to_owned();
        }
        // Only the four safe-area insets exist in env() (custom properties too: they
        // carry the env() to the declaration that uses them).
        if let Some(call) = bad_env(&value) {
            self.report(DiagnosticKind::Value, "css-env", at, format!("{call} (in `{name}: {value}`)"));
            return;
        }
        if name.starts_with("--") || IGNORED_HINTS.contains(&name.as_str()) {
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
        if name == "backdrop-filter" || name == "-webkit-backdrop-filter" {
            // `none` draws nothing on the web either; anything else needs the backdrop.
            // Targets with native backdrop blur (currently all four native targets) accept
            // `blur(...)` and `@supports` `var(...)` feature probes; other functions fail closed.
            let v = text::lower(text::trim(&value));
            if matches!(v.as_str(), "none" | "inherit" | "initial" | "unset" | "revert" | "revert-layer") {
                return;
            }
            let allows_blur = self.target.is_some_and(|t| !support::BACKDROP_BLUR_PENDING_TARGETS.contains(&t));
            if allows_blur {
                let any_len = |s: &str| crate::lengths::lin(s).is_some().then_some(0.0);
                let any_col = |s: &str| crate::colors::parse(s).map(|_| crate::Rgba::rgb(0.0, 0.0, 0.0));
                let mut ok = true;
                for candidate in substitutions(&value, self.vars, 0) {
                    let c = text::lower(text::trim(&candidate));
                    if c.is_empty()
                        || matches!(c.as_str(), "none" | "inherit" | "initial" | "unset" | "revert" | "revert-layer")
                    {
                        continue;
                    }
                    let Some(ops) = crate::effects::filters(&candidate, &any_len, &any_col, crate::Rgba::rgb(0.0, 0.0, 0.0)) else {
                        ok = false;
                        break;
                    };
                    if !ops.iter().all(|op| matches!(op, crate::CssFilterOp::Blur(_))) {
                        ok = false;
                        break;
                    }
                }
                if ok {
                    return;
                }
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
                if !motion::transition_accepted(&p) {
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
        if name == "list-style" {
            for tok in text::components(value) {
                let lt = text::lower(&tok);
                if lt == "inside" || lt.starts_with("url(") {
                    return Some((DiagnosticKind::Value, "css-list-style", decl()));
                }
            }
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
                    format!("{} (one linear-gradient(), radial-gradient() or conic-gradient() or one url() only: no repeating gradients, color hints, interpolation methods, 3- / 4-value positions or several layers)", decl()),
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
/// stdout: `[{"file", "line", "column", "kind", "id", "message"}]`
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
    for s in sources {
        let file = s.get("file").and_then(Json::as_str).ok_or("source without `file`")?;
        let css = s.get("css").and_then(Json::as_str).ok_or("source without `css`")?;
        let first = match s.get("line") {
            None | Some(Json::Null) => 1,
            Some(l) => l.as_i64().ok_or("`line` is not an integer")?,
        };
        collect_vars(css, &mut vars);
        parsed.push((file, css, first));
    }
    let mut out = Vec::new();
    for (file, css, first) in parsed {
        for d in lint_with_min_sdk(css, target, &vars, android_min_sdk) {
            out.push(Json::obj(vec![
                ("file", Json::Str(file.to_owned())),
                ("line", Json::Int(d.line as i64 + first - 1)),
                ("column", Json::Int(d.column as i64)),
                ("kind", Json::Str(d.kind.as_str().to_owned())),
                ("id", Json::Str(d.id.to_owned())),
                ("message", Json::Str(d.message)),
            ]));
        }
    }
    Json::Arr(out).encode().map_err(|_| "non-finite number".to_owned())
}

/// Where the compound selector that ends at the end of `s` starts: after the last combinator,
/// comma or open parenthesis that is not escaped (`.\:has\(x\)` is one class name).
fn compound_start(s: &[char]) -> usize {
    let mut start = 0;
    let mut i = 0;
    while i < s.len() {
        if s[i] == '\\' {
            i += 2;
            continue;
        }
        if " >+~,(".contains(s[i]) {
            start = i + 1;
        }
        i += 1;
    }
    start
}
