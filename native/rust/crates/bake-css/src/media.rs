//! Media Queries Level 4 subset evaluator (port of `Parser/Media.swift`).

use crate::lengths::{self, LenCtx};
use crate::text::{self, parse_double, parse_int, smax};
use crate::types::{ColorScheme, MediaEnvironment};

/// Media features [`plain`] and range syntax evaluate (anything else is false: the lint rejects it).
const KNOWN_FEATURES: &[&str] = &[
    "prefers-color-scheme", "min-width", "min-device-width", "max-width", "max-device-width", "width", "device-width",
    "min-height", "min-device-height", "max-height", "max-device-height", "height", "device-height", "orientation",
    "min-aspect-ratio", "max-aspect-ratio", "aspect-ratio", "device-aspect-ratio", "prefers-reduced-motion", "prefers-contrast",
    "prefers-reduced-transparency", "prefers-reduced-data", "forced-colors", "inverted-colors", "hover", "any-hover", "pointer",
    "any-pointer", "display-mode", "scripting", "update", "color-gamut", "dynamic-range", "video-dynamic-range", "color",
    "min-color", "grid", "-webkit-min-device-pixel-ratio", "min--moz-device-pixel-ratio", "-webkit-max-device-pixel-ratio",
    "-webkit-device-pixel-ratio", "min-resolution", "max-resolution", "resolution",
];

/// The first media feature in a `@media` prelude the engine does not evaluate.
pub(crate) fn unknown_feature(list: &str) -> Option<String> {
    let t = text::lower(list);
    let b = t.as_bytes();
    let mut i = 0;
    while i < b.len() {
        if b[i] != b'(' {
            i += 1;
            continue;
        }
        let Some(close) = text::matching_paren(b, i) else { return Some(t[i..].to_owned()) };
        let inner = text::trim(&t[i + 1..close]);
        if inner.starts_with('(') || inner.starts_with("not") {
            i += 1; // nested condition: its own parentheses are visited next
            continue;
        }
        let names: Vec<&str> = if let Some(colon) = inner.find(':') {
            vec![text::trim(&inner[..colon])]
        } else {
            inner
                .split(['<', '>', '=', ' '])
                .map(text::trim)
                .filter(|w| w.starts_with(|c: char| c.is_ascii_alphabetic() || c == '-') && !w.starts_with("-0") && text::dimension(w).is_none())
                .collect()
        };
        for n in names {
            if !KNOWN_FEATURES.contains(&n) {
                return Some(n.to_owned());
            }
        }
        i = close + 1;
    }
    None
}

pub(crate) fn matches(list: &str, env: &MediaEnvironment) -> bool {
    let t = text::lower(text::trim(list));
    if t.is_empty() {
        return true;
    }
    text::split_top_level(&t, b',').iter().any(|q| query(q, env))
}

fn query(q: &str, env: &MediaEnvironment) -> bool {
    let s = text::trim(q);
    if s.is_empty() {
        return false;
    }
    if s.starts_with('(') || s.starts_with("not (") || s.starts_with("not(") {
        return condition(s, env).unwrap_or(false);
    }
    // Swift `split(separator: " ", maxSplits: 2, omittingEmptySubsequences: true)`.
    let mut words = split_max(s, 2);
    let mut negate = false;
    if words.first().map(|w| w.as_str()) == Some("not") {
        negate = true;
        words.remove(0);
    } else if words.first().map(|w| w.as_str()) == Some("only") {
        words.remove(0);
    }
    let Some(ty) = words.first().cloned() else { return false };
    let rest = words[1..].join(" ");
    let type_ok = ty == "all" || ty == "screen";
    let mut result = type_ok;
    let r = text::trim(&rest);
    if !r.is_empty() {
        let Some(after) = r.strip_prefix("and") else { return false };
        let cond = text::trim(after);
        let Some(c) = condition(cond, env) else { return false };
        result = result && c;
    }
    if negate { !result } else { result }
}

/// Swift `split(separator: " ", maxSplits:, omittingEmptySubsequences: true)`.
fn split_max(s: &str, max_splits: usize) -> Vec<String> {
    let b = s.as_bytes();
    let mut out: Vec<String> = Vec::new();
    let mut start = 0usize;
    let mut end = 0usize;
    while end < b.len() {
        if b[end] == b' ' {
            let appended = if start != end {
                out.push(s[start..end].to_owned());
                true
            } else {
                false
            };
            end += 1;
            start = end;
            if appended && out.len() == max_splits {
                break;
            }
            continue;
        }
        end += 1;
    }
    if start != b.len() {
        out.push(s[start..].to_owned());
    }
    out
}

/// condition := 'not' in-parens | in-parens (('and' | 'or') in-parens)*
fn condition(s: &str, env: &MediaEnvironment) -> Option<bool> {
    let mut p = Scanner { b: s.as_bytes(), i: 0 };
    let v = p.condition(env)?;
    p.ws();
    if p.i == p.b.len() { Some(v) } else { None }
}

struct Scanner<'a> {
    b: &'a [u8],
    i: usize,
}

impl Scanner<'_> {
    fn ws(&mut self) {
        while self.i < self.b.len() && text::is_ws(self.b[self.i]) {
            self.i += 1;
        }
    }
    fn keyword(&mut self, k: &str) -> bool {
        let kb = k.as_bytes();
        if !(self.i + kb.len() <= self.b.len() && &self.b[self.i..self.i + kb.len()] == kb) {
            return false;
        }
        let after = self.i + kb.len();
        if after < self.b.len() && !(text::is_ws(self.b[after]) || self.b[after] == b'(') {
            return false;
        }
        self.i = after;
        true
    }
    fn condition(&mut self, env: &MediaEnvironment) -> Option<bool> {
        self.ws();
        if self.keyword("not") {
            self.ws();
            return self.in_parens(env).map(|v| !v);
        }
        let mut v = self.in_parens(env)?;
        loop {
            self.ws();
            if self.keyword("and") {
                let r = self.in_parens(env)?;
                v = v && r;
                continue;
            }
            if self.keyword("or") {
                let r = self.in_parens(env)?;
                v = v || r;
                continue;
            }
            return Some(v);
        }
    }
    fn in_parens(&mut self, env: &MediaEnvironment) -> Option<bool> {
        self.ws();
        if !(self.i < self.b.len() && self.b[self.i] == b'(') {
            return None;
        }
        let close = text::matching_paren(self.b, self.i)?;
        let inner_s = text::decode(&self.b[self.i + 1..close]);
        let inner = text::trim(&inner_s);
        self.i = close + 1;
        if inner.starts_with('(') || inner.starts_with("not ") || inner.starts_with("not(") {
            return Some(condition(inner, env).unwrap_or(false));
        }
        Some(feature(inner, env))
    }
}

fn length(s: &str, env: &MediaEnvironment) -> Option<f64> {
    let l = lengths::lin(text::trim(s))?;
    if l.has_pct {
        return None;
    }
    // em / rem in a media query are the initial font size (Media Queries 4), which follows the
    // system text size as a browser's default font size setting does.
    let c = LenCtx::new(env.root_font_size, env.root_font_size, env.viewport_width, env.viewport_height);
    Some(c.px(&l))
}

fn ratio(s: &str) -> Option<f64> {
    // Swift `split(separator: "/")` omits empty pieces.
    let parts: Vec<&str> = s.split('/').filter(|p| !p.is_empty()).map(text::trim).collect();
    if parts.len() == 2
        && let (Some(a), Some(b)) = (parse_double(parts[0]), parse_double(parts[1]))
        && b != 0.0
    {
        return Some(a / b);
    }
    parse_double(text::trim(s))
}

fn resolution(s: &str) -> Option<f64> {
    let (v, u) = text::dimension(text::trim(s))?;
    match u.as_str() {
        "dppx" | "x" => Some(v),
        "dpi" => Some(v / 96.0),
        "dpcm" => Some(v * 2.54 / 96.0),
        _ => None,
    }
}

fn feature(s: &str, env: &MediaEnvironment) -> bool {
    if let Some(colon) = s.find(':') {
        let name = text::trim(&s[..colon]);
        let value = text::trim(&s[colon + 1..]);
        return plain(name, value, env);
    }
    // Range syntax: `width >= 600px`, `400px <= width <= 700px`.
    const OPS: [&str; 5] = ["<=", ">=", "<", ">", "="];
    let mut tokens: Vec<String> = Vec::new();
    let mut cur = String::new();
    let mut idx = 0usize;
    while idx < s.len() {
        let rest = &s[idx..];
        if let Some(op) = OPS.iter().find(|op| rest.starts_with(**op)) {
            tokens.push(text::trim(&cur).to_owned());
            cur.clear();
            tokens.push((*op).to_owned());
            idx += op.len();
        } else {
            let ch = rest.chars().next().unwrap();
            cur.push(ch);
            idx += ch.len_utf8();
        }
    }
    tokens.push(text::trim(&cur).to_owned());
    if tokens.len() == 1 {
        return boolean(&tokens[0], env);
    }
    fn cmp(a: f64, op: &str, b: f64) -> bool {
        match op {
            "<" => a < b,
            "<=" => a <= b,
            ">" => a > b,
            ">=" => a >= b,
            _ => (a - b).abs() < 0.0001,
        }
    }
    let value = |name: &str| -> Option<f64> {
        match name {
            "width" | "device-width" => Some(env.viewport_width),
            "height" | "device-height" => Some(env.viewport_height),
            "aspect-ratio" | "device-aspect-ratio" => Some(env.viewport_width / smax(1.0, env.viewport_height)),
            "resolution" => Some(env.device_pixel_ratio),
            _ => None,
        }
    };
    let operand = |s: &str, feature: &str| -> Option<f64> {
        if feature.contains("aspect-ratio") {
            return ratio(s);
        }
        if feature == "resolution" {
            return resolution(s);
        }
        length(s, env)
    };
    if tokens.len() == 3 {
        if let Some(f) = value(&tokens[0])
            && let Some(v) = operand(&tokens[2], &tokens[0])
        {
            return cmp(f, &tokens[1], v);
        }
        if let Some(f) = value(&tokens[2])
            && let Some(v) = operand(&tokens[0], &tokens[2])
        {
            return cmp(v, &tokens[1], f);
        }
        return false;
    }
    if tokens.len() == 5
        && let Some(f) = value(&tokens[2])
        && let Some(a) = operand(&tokens[0], &tokens[2])
        && let Some(c) = operand(&tokens[4], &tokens[2])
    {
        return cmp(a, &tokens[1], f) && cmp(f, &tokens[3], c);
    }
    false
}

fn boolean(name: &str, env: &MediaEnvironment) -> bool {
    match name {
        "width" | "height" | "color" | "grid" | "orientation" | "device-width" | "device-height" | "aspect-ratio"
        | "resolution" => name != "grid",
        "hover" | "any-hover" => env.has_fine_pointer,
        "pointer" | "any-pointer" => true,
        "prefers-reduced-motion" => env.prefers_reduced_motion,
        "prefers-color-scheme" => true,
        _ => false,
    }
}

fn plain(name: &str, value: &str, env: &MediaEnvironment) -> bool {
    let w = env.viewport_width;
    let h = env.viewport_height;
    let dpr = env.device_pixel_ratio;
    match name {
        "prefers-color-scheme" => value == if env.color_scheme == ColorScheme::Dark { "dark" } else { "light" },
        "min-width" | "min-device-width" => length(value, env).map(|v| w >= v).unwrap_or(false),
        "max-width" | "max-device-width" => length(value, env).map(|v| w <= v).unwrap_or(false),
        "width" | "device-width" => length(value, env).map(|v| (w - v).abs() < 0.01).unwrap_or(false),
        "min-height" | "min-device-height" => length(value, env).map(|v| h >= v).unwrap_or(false),
        "max-height" | "max-device-height" => length(value, env).map(|v| h <= v).unwrap_or(false),
        "height" | "device-height" => length(value, env).map(|v| (h - v).abs() < 0.01).unwrap_or(false),
        "orientation" => value == if h >= w { "portrait" } else { "landscape" },
        "min-aspect-ratio" => ratio(value).map(|v| w / smax(1.0, h) >= v).unwrap_or(false),
        "max-aspect-ratio" => ratio(value).map(|v| w / smax(1.0, h) <= v).unwrap_or(false),
        "prefers-reduced-motion" => value == if env.prefers_reduced_motion { "reduce" } else { "no-preference" },
        "prefers-contrast" | "prefers-reduced-transparency" | "prefers-reduced-data" => value == "no-preference",
        "forced-colors" | "inverted-colors" => value == "none",
        "hover" | "any-hover" => value == if env.has_fine_pointer { "hover" } else { "none" },
        "pointer" | "any-pointer" => value == if env.has_fine_pointer { "fine" } else { "coarse" },
        "display-mode" => value == "browser",
        "scripting" => value == "enabled",
        "update" => value == "fast",
        "color-gamut" => value == "srgb" || value == "p3",
        "dynamic-range" | "video-dynamic-range" => value == "standard",
        "color" => parse_int(value).unwrap_or(0) <= 8,
        "min-color" => parse_int(value).unwrap_or(99) <= 8,
        "-webkit-min-device-pixel-ratio" | "min--moz-device-pixel-ratio" => {
            parse_double(value).map(|v| dpr >= v).unwrap_or(false)
        }
        "-webkit-max-device-pixel-ratio" => parse_double(value).map(|v| dpr <= v).unwrap_or(false),
        "-webkit-device-pixel-ratio" => parse_double(value).map(|v| dpr == v).unwrap_or(false),
        "min-resolution" => resolution(value).map(|v| dpr >= v).unwrap_or(false),
        "max-resolution" => resolution(value).map(|v| dpr <= v).unwrap_or(false),
        "resolution" => resolution(value).map(|v| dpr == v).unwrap_or(false),
        _ => false,
    }
}

/// A parsed `@container` prelude: optional container name and size condition string.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct ContainerQuery {
    pub name: Option<String>,
    pub condition: String,
}

const CONTAINER_FEATURES: &[&str] = &[
    "width", "min-width", "max-width",
    "inline-size", "min-inline-size", "max-inline-size",
    "height", "min-height", "max-height",
    "block-size", "min-block-size", "max-block-size",
    "aspect-ratio", "min-aspect-ratio", "max-aspect-ratio",
    "orientation",
];

/// Splits `@container [name] <condition>` into its optional name and condition.
pub(crate) fn parse_container_prelude(prelude: &str) -> Option<ContainerQuery> {
    let s = text::trim(prelude);
    if s.is_empty() {
        return None;
    }
    let lower_s = text::lower(s);
    if s.starts_with('(') || lower_s.starts_with("not ") || lower_s.starts_with("not(") {
        return Some(ContainerQuery { name: None, condition: s.to_owned() });
    }
    // Optional `<container-name>` ident followed by whitespace or `(`.
    let split_at = s.find(|c: char| c.is_whitespace() || c == '(')?;
    let raw_name = &s[..split_at];
    let rest = text::trim(&s[split_at..]);
    if rest.is_empty() {
        return None;
    }
    let ln = text::lower(raw_name);
    if matches!(ln.as_str(), "none" | "and" | "or" | "not" | "style" | "scroll-state") {
        return None;
    }
    Some(ContainerQuery { name: Some(raw_name.to_owned()), condition: rest.to_owned() })
}

/// First unsupported feature or construct in a `@container` prelude (for fail-closed linting).
pub(crate) fn unknown_container_feature(prelude: &str) -> Option<String> {
    let Some(cq) = parse_container_prelude(prelude) else {
        return Some(text::trim(prelude).to_owned());
    };
    let t = text::lower(&cq.condition);
    if t.contains("style(") {
        return Some("style()".to_owned());
    }
    if t.contains("scroll-state(") {
        return Some("scroll-state()".to_owned());
    }
    let b = t.as_bytes();
    let mut i = 0;
    let mut saw_paren = false;
    while i < b.len() {
        if b[i] != b'(' {
            i += 1;
            continue;
        }
        saw_paren = true;
        let Some(close) = text::matching_paren(b, i) else { return Some(t[i..].to_owned()) };
        let inner = text::trim(&t[i + 1..close]);
        if inner.starts_with('(') || inner.starts_with("not ") || inner.starts_with("not(") {
            i += 1;
            continue;
        }
        let names: Vec<&str> = if let Some(colon) = inner.find(':') {
            vec![text::trim(&inner[..colon])]
        } else {
            inner
                .split(['<', '>', '=', ' '])
                .map(text::trim)
                .filter(|w| w.starts_with(|c: char| c.is_ascii_alphabetic() || c == '-') && !w.starts_with("-0") && text::dimension(w).is_none())
                .collect()
        };
        if names.is_empty() {
            return Some(inner.to_owned());
        }
        for n in names {
            if !CONTAINER_FEATURES.contains(&n) {
                return Some(n.to_owned());
            }
        }
        i = close + 1;
    }
    if !saw_paren {
        return Some(cq.condition);
    }
    None
}

/// Evaluates a `@container` condition against a container's content-box `(w, h)` and whether
/// block-axis queries are enabled (`is_both_axes`: true for `container-type: size`, false for `inline-size`).
pub(crate) fn matches_container(cond: &str, w: f64, h: f64, is_both_axes: bool, env: &MediaEnvironment) -> bool {
    let t = text::lower(text::trim(cond));
    if t.is_empty() {
        return false;
    }
    container_condition(&t, w, h, is_both_axes, env).unwrap_or(false)
}

fn container_condition(s: &str, w: f64, h: f64, both: bool, env: &MediaEnvironment) -> Option<bool> {
    let mut p = ContainerCondParser { b: s.as_bytes(), i: 0 };
    let v = p.parse(w, h, both, env)?;
    p.ws();
    if p.i != p.b.len() {
        return None;
    }
    Some(v)
}

struct ContainerCondParser<'a> {
    b: &'a [u8],
    i: usize,
}

impl<'a> ContainerCondParser<'a> {
    fn ws(&mut self) {
        while self.i < self.b.len() && text::is_ws(self.b[self.i]) {
            self.i += 1;
        }
    }
    fn keyword(&mut self, kw: &str) -> bool {
        self.ws();
        let kb = kw.as_bytes();
        if self.i + kb.len() <= self.b.len() && &self.b[self.i..self.i + kb.len()] == kb {
            let after = self.i + kb.len();
            if after == self.b.len() || text::is_ws(self.b[after]) || self.b[after] == b'(' {
                self.i = after;
                return true;
            }
        }
        false
    }
    fn parse(&mut self, w: f64, h: f64, both: bool, env: &MediaEnvironment) -> Option<bool> {
        self.ws();
        if self.keyword("not") {
            return Some(!self.in_parens(w, h, both, env)?);
        }
        let mut v = self.in_parens(w, h, both, env)?;
        loop {
            self.ws();
            if self.keyword("and") {
                let r = self.in_parens(w, h, both, env)?;
                v = v && r;
                continue;
            }
            if self.keyword("or") {
                let r = self.in_parens(w, h, both, env)?;
                v = v || r;
                continue;
            }
            return Some(v);
        }
    }
    fn in_parens(&mut self, w: f64, h: f64, both: bool, env: &MediaEnvironment) -> Option<bool> {
        self.ws();
        if !(self.i < self.b.len() && self.b[self.i] == b'(') {
            return None;
        }
        let close = text::matching_paren(self.b, self.i)?;
        let inner_s = text::decode(&self.b[self.i + 1..close]);
        let inner = text::trim(&inner_s);
        self.i = close + 1;
        if inner.starts_with('(') || inner.starts_with("not ") || inner.starts_with("not(") {
            return container_condition(inner, w, h, both, env);
        }
        container_feature(inner, w, h, both, env)
    }
}

fn container_feature(s: &str, w: f64, h: f64, both: bool, env: &MediaEnvironment) -> Option<bool> {
    if let Some(colon) = s.find(':') {
        let name = text::trim(&s[..colon]);
        let val = text::trim(&s[colon + 1..]);
        return match name {
            "min-width" | "min-inline-size" => Some(length(val, env).is_some_and(|v| w >= v)),
            "max-width" | "max-inline-size" => Some(length(val, env).is_some_and(|v| w <= v)),
            "width" | "inline-size" => Some(length(val, env).is_some_and(|v| (w - v).abs() < 0.01)),
            "min-height" | "min-block-size" => both.then(|| length(val, env).is_some_and(|v| h >= v)),
            "max-height" | "max-block-size" => both.then(|| length(val, env).is_some_and(|v| h <= v)),
            "height" | "block-size" => both.then(|| length(val, env).is_some_and(|v| (h - v).abs() < 0.01)),
            "orientation" => both.then(|| val == if h >= w { "portrait" } else { "landscape" }),
            "min-aspect-ratio" => both.then(|| ratio(val).is_some_and(|v| w / smax(1.0, h) >= v)),
            "max-aspect-ratio" => both.then(|| ratio(val).is_some_and(|v| w / smax(1.0, h) <= v)),
            "aspect-ratio" => both.then(|| ratio(val).is_some_and(|v| (w / smax(1.0, h) - v).abs() < 0.0001)),
            _ => None,
        };
    }
    const OPS: [&str; 5] = ["<=", ">=", "<", ">", "="];
    let mut tokens: Vec<String> = Vec::new();
    let mut cur = String::new();
    let mut idx = 0usize;
    while idx < s.len() {
        let rest = &s[idx..];
        if let Some(op) = OPS.iter().find(|op| rest.starts_with(**op)) {
            tokens.push(text::trim(&cur).to_owned());
            cur.clear();
            tokens.push((*op).to_owned());
            idx += op.len();
        } else {
            let ch = rest.chars().next().unwrap();
            cur.push(ch);
            idx += ch.len_utf8();
        }
    }
    tokens.push(text::trim(&cur).to_owned());
    if tokens.len() == 1 {
        return match tokens[0].as_str() {
            "width" | "inline-size" => Some(w > 0.0),
            "height" | "block-size" => both.then_some(h > 0.0),
            "aspect-ratio" | "orientation" => both.then_some(w > 0.0 && h > 0.0),
            _ => None,
        };
    }
    fn cmp(a: f64, op: &str, b: f64) -> bool {
        match op {
            "<" => a < b,
            "<=" => a <= b,
            ">" => a > b,
            ">=" => a >= b,
            _ => (a - b).abs() < 0.0001,
        }
    }
    let fval = |name: &str| -> Option<f64> {
        match name {
            "width" | "inline-size" => Some(w),
            "height" | "block-size" => both.then_some(h),
            "aspect-ratio" => both.then(|| w / smax(1.0, h)),
            _ => None,
        }
    };
    let opval = |s: &str, feat: &str| -> Option<f64> {
        if feat == "aspect-ratio" {
            ratio(s)
        } else {
            length(s, env)
        }
    };
    if tokens.len() == 3 {
        if let Some(f) = fval(&tokens[0]) && let Some(v) = opval(&tokens[2], &tokens[0]) {
            return Some(cmp(f, &tokens[1], v));
        }
        if let Some(f) = fval(&tokens[2]) && let Some(v) = opval(&tokens[0], &tokens[2]) {
            return Some(cmp(v, &tokens[1], f));
        }
        return None;
    }
    if tokens.len() == 5
        && let Some(f) = fval(&tokens[2])
        && let Some(a) = opval(&tokens[0], &tokens[2])
        && let Some(c) = opval(&tokens[4], &tokens[2])
    {
        return Some(cmp(a, &tokens[1], f) && cmp(f, &tokens[3], c));
    }
    None
}

/// `css` with every `@media` block at the top level (and inside a kept one) replaced by its rules
/// when its query list matches `env` and dropped when it does not; the rest of the text is kept as
/// is. For readers of plain rules only, such as the app CSS an SVG subtree is drawn with
/// (`bake_svg::SvgCss`, which skips at-rules).
pub fn flatten_media(css: &str, env: &MediaEnvironment) -> String {
    let b = css.as_bytes();
    let mut out = String::with_capacity(css.len());
    let mut i = 0;
    let mut copied = 0;
    let mut depth = 0usize;
    while i < b.len() {
        match b[i] {
            b'/' if b.get(i + 1) == Some(&b'*') => {
                i = css[i + 2..].find("*/").map_or(b.len(), |e| i + 2 + e + 2);
                continue;
            }
            q @ (b'"' | b'\'') => {
                i += 1;
                while i < b.len() && b[i] != q {
                    i += if b[i] == b'\\' { 2 } else { 1 };
                }
                i += 1;
                continue;
            }
            b'{' => depth += 1,
            b'}' => depth = depth.saturating_sub(1),
            b'@' if depth == 0 && css[i + 1..].len() >= 5 && css[i + 1..i + 6].eq_ignore_ascii_case("media") => {
                let Some(open) = css[i..].find('{').map(|o| i + o) else { break };
                let prelude = &css[i + 6..open];
                // The block's end: braces balanced (nested rules and at-rules).
                let mut d = 0usize;
                let mut close = b.len();
                for (k, &c) in b.iter().enumerate().skip(open) {
                    match c {
                        b'{' => d += 1,
                        b'}' => {
                            d -= 1;
                            if d == 0 {
                                close = k;
                                break;
                            }
                        }
                        _ => {}
                    }
                }
                out.push_str(&css[copied..i]);
                if matches(prelude, env) {
                    out.push_str(&flatten_media(&css[(open + 1).min(close)..close], env));
                    out.push('\n');
                }
                i = (close + 1).min(b.len());
                copied = i;
                continue;
            }
            _ => {}
        }
        i += 1;
    }
    out.push_str(&css[copied.min(css.len())..]);
    out
}

#[cfg(test)]
mod chromium_tests;

#[cfg(test)]
mod flatten_tests {
    use super::flatten_media;
    use crate::types::{ColorScheme, MediaEnvironment};

    #[test]
    fn kept_and_dropped_media_blocks() {
        let css = ".a { color: red } @media (prefers-color-scheme: dark) { .a { color: pink } } \
                   @media (min-width: 600px) { .b { fill: blue } @media (prefers-color-scheme: light) { .c { fill: x } } } .d { content: \"@media {\" }";
        let dark = flatten_media(css, &MediaEnvironment::new(ColorScheme::Dark, 400.0, 800.0));
        assert!(dark.contains(".a { color: pink }") && !dark.contains(".b") && !dark.contains("@media (") && dark.contains(".d { content: \"@media {\" }"), "{dark}");
        let wide = flatten_media(css, &MediaEnvironment::new(ColorScheme::Light, 800.0, 800.0));
        assert!(!wide.contains("pink") && wide.contains(".b { fill: blue }") && wide.contains(".c { fill: x }"), "{wide}");
    }
}
