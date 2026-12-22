//! Build-time validation of CSS custom property (`--*`) declarations.
//!
//! Custom properties can hold arbitrary token lists (channel triples, font stacks, shadows,
//! lengths, `var()`, `calc()`, etc.) so they are not validated against a single property grammar.
//! Instead, this module rejects values the native engine cannot tokenize or parse regardless of
//! which property consumes them:
//! - Malformed inline JS custom property values encoded by the compiler (`__bake_invalid_var__`)
//! - Unbalanced parentheses/brackets, stray braces `{`/`}`, unterminated strings, or stray `;`
//! - Unsupported `env(...)` variables (anything outside `safe-area-inset-*`)
//! - Invalid `var(...)` syntax (`var()`, `var(not-custom)`)
//! - Invalid CSS Color 4/5 functions (`oklch()`, `oklab()`, `lab()`, `lch()`, `color-mix()`,
//!   unsupported `color(<space> ...)`) and unknown CSS functions
//! - When the custom property is not statically referenced by any `var(--name)` in the linted
//!   sources: `color(display-p3 ...)`, unsupported length units (`ch`, `lh`, `cqw`, ...), and
//!   unsupported filter functions (`sepia()`, `invert()`, `hue-rotate()`).

use std::collections::{BTreeMap, BTreeSet};

use crate::resolver;
use crate::support;
use crate::text;
use crate::types::SafeAreaInsets;

/// Custom property values declared anywhere in the linted sources: `var()` uses are checked with
/// every value their property is declared with.
pub type Vars = BTreeMap<String, Vec<String>>;

/// Comments become spaces; newlines stay so line numbers survive.
pub(crate) fn blank_comments(b: &[u8]) -> Vec<u8> {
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

/// Adds the `--name: value` declarations (and `@property --name { initial-value: ... }`) of `css` to `vars`.
pub fn collect_vars(css: &str, vars: &mut Vars) {
    let b = blank_comments(css.as_bytes());
    let s = text::decode(&b);
    let bytes = s.as_bytes();
    let mut i = 0;
    while i + 2 < bytes.len() {
        let boundary = i == 0 || matches!(bytes[i - 1], b'{' | b';' | b' ' | b'\n' | b'\t' | b'\r' | b'}');
        if boundary && bytes[i] == b'@' && s[i..].len() >= 9 && s[i..i + 9].eq_ignore_ascii_case("@property") {
            let after = i + 9;
            if after < bytes.len() && text::is_ws(bytes[after]) {
                if let Some(open) = s[after..].find('{').map(|o| after + o) {
                    let close = crate::syntax::matching_brace(bytes, open, bytes.len());
                    if close < bytes.len() {
                        let prelude = &s[after..open];
                        let body = &s[open + 1..close];
                        if let Some(reg) = crate::registered_props::parse_property_rule(prelude, body)
                            && let Some(init) = reg.initial_value
                        {
                            let list = vars.entry(reg.name).or_default();
                            if !list.contains(&init) {
                                list.push(init);
                            }
                        }
                        i = close + 1;
                        continue;
                    }
                }
            }
        }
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
                let mut quote: u8 = 0;
                let mut e = start;
                while e < bytes.len() {
                    let c = bytes[e];
                    if quote != 0 {
                        if c == b'\\' {
                            e += 2;
                            continue;
                        }
                        if c == quote {
                            quote = 0;
                        }
                        e += 1;
                        continue;
                    }
                    if c == b'\\' {
                        e += 2;
                        continue;
                    }
                    match c {
                        b'"' | b'\'' => quote = c,
                        b'(' | b'[' => depth += 1,
                        b')' | b']' => depth -= 1,
                        b';' | b'}' if depth <= 0 => break,
                        _ => {}
                    }
                    e += 1;
                }
                let end = e.min(bytes.len());
                let mut value = text::trim(&s[start..end]).to_owned();
                if let Some(bang) = value.rfind('!')
                    && text::lower(text::trim(&value[bang + 1..])) == "important"
                {
                    value = text::trim(&value[..bang]).to_owned();
                }
                let lower_val = text::lower(&value);
                if !is_invalid_marker(&value)
                    && !matches!(lower_val.as_str(), "initial" | "inherit" | "unset" | "revert" | "revert-layer")
                {
                    let list = vars.entry(name).or_default();
                    if !list.contains(&value) {
                        list.push(value);
                    }
                }
                i = end;
                continue;
            }
            i = j;
            continue;
        }
        i += 1;
    }
}

/// Internal prefix emitted by the JS compiler's `styleCss` when an inline JS style object assigns
/// a custom property value that cannot be placed safely into a CSS declaration block (e.g. a
/// string containing `;`, `{`, `}`, or newlines, or a non-primitive JS value like `true`/`NaN`/`{}`).
const INVALID_INLINE_PREFIX: &str = "__bake_invalid_var__(";

/// CSS functions that `bake-css` parses across its property grammars (lowercased).
const SUPPORTED_FUNCTIONS: &[&str] = &[
    // Substitution / attribute
    "var", "env", "attr",
    // Math
    "calc", "-webkit-calc", "min", "max", "clamp",
    // Colors (oklch/oklab/lab/lch/color-mix/color are validated further below)
    "rgb", "rgba", "hsl", "hsla", "hwb", "oklch", "oklab", "lab", "lch", "light-dark", "color", "color-mix",
    // Images & gradients
    "url", "linear-gradient", "radial-gradient", "conic-gradient",
    // Transforms
    "translate", "translatex", "translatey", "translatez", "translate3d",
    "scale", "scalex", "scaley", "scalez", "scale3d",
    "rotate", "rotatez",
    // Filters (sepia/invert/hue-rotate handled separately)
    "blur", "brightness", "contrast", "grayscale", "opacity", "saturate", "drop-shadow",
    // Timing
    "cubic-bezier", "steps",
    // Grid
    "minmax", "repeat", "fit-content",
    // Clip-path
    "inset",
    // Anchor positioning
    "anchor", "anchor-size",
];

/// Returns true if `value` is a compiler-encoded invalid inline custom property marker.
pub(crate) fn is_invalid_marker(value: &str) -> bool {
    value.starts_with(INVALID_INLINE_PREFIX)
}

/// The first `env()` in `value` the engine does not provide: a name other than
/// `safe-area-inset-top | right | bottom | left` or an unclosed call. Fallbacks are checked too.
pub(crate) fn bad_env(value: &str) -> Option<String> {
    let b = value.as_bytes();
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
        if c == b'\\' {
            i += 2;
            continue;
        }
        if c == b'"' || c == b'\'' {
            quote = c;
            i += 1;
            continue;
        }
        if resolver::is_env_at(b, i) {
            let Some(close) = find_matching_paren(b, i + 3) else {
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

/// Collects every custom property name (`--foo`) referenced via `var(--foo...)` in `css`.
pub(crate) fn collect_var_refs(css: &str, refs: &mut BTreeSet<String>) {
    let b = css.as_bytes();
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
            i += 2;
            while i + 1 < b.len() && !(b[i] == b'*' && b[i + 1] == b'/') {
                i += 1;
            }
            i = b.len().min(i + 2);
            continue;
        }
        if i + 4 <= b.len()
            && (b[i] | 0x20) == b'v'
            && (b[i + 1] | 0x20) == b'a'
            && (b[i + 2] | 0x20) == b'r'
            && b[i + 3] == b'('
            && (i == 0 || !is_ident_byte(b[i - 1]))
        {
            if let Some(close) = find_matching_paren(b, i + 3) {
                let inner = &css[i + 4..close];
                let first = text::split_top_level(inner, b',').into_iter().next().unwrap_or_default();
                let name = text::trim(&first);
                if name.starts_with("--") && name.len() > 2 {
                    refs.insert(name.to_owned());
                }
            }
            i += 4;
            continue;
        }
        i += 1;
    }
}

/// Validates a custom property declaration (`--name: value`).
/// `is_referenced`: true when at least one `var(--name)` appears in the linted CSS sources.
pub(crate) fn check(name: &str, value: &str, is_referenced: bool) -> Option<(&'static str, String)> {
    let trimmed = text::trim(value);
    if trimmed.is_empty() {
        return None;
    }
    let lower = text::lower(trimmed);
    if matches!(lower.as_str(), "initial" | "inherit" | "unset" | "revert" | "revert-layer") {
        return None;
    }
    if let Some(decoded) = decode_invalid_marker(trimmed) {
        return Some(("css-value", format!("`{name}: {decoded}`")));
    }
    if !has_balanced_delimiters(trimmed) || invalid_custom_tokens(&mut cssparser::Parser::new(trimmed), true) {
        return Some(("css-value", format!("`{name}: {trimmed}`")));
    }
    if let Some(diag) = check_functions(name, trimmed, trimmed, is_referenced) {
        return Some(diag);
    }
    if !is_referenced
        && let Some(unit) = support::bad_unit(&lower)
    {
        return Some(("css-unit", format!("the unit `{unit}` (in `{name}: {trimmed}`)")));
    }
    None
}

fn decode_invalid_marker(value: &str) -> Option<String> {
    let inner = value.strip_prefix("__bake_invalid_var__(")?.strip_suffix(')')?;
    let s = text::trim(inner);
    if !(s.len() >= 2 && s.starts_with('"') && s.ends_with('"')) {
        return Some(s.to_owned());
    }
    let mut out = String::with_capacity(s.len() - 2);
    let bytes = s[1..s.len() - 1].as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'\\' && i + 1 < bytes.len() {
            match bytes[i + 1] {
                b'"' => {
                    out.push('"');
                    i += 2;
                    continue;
                }
                b'\\' => {
                    out.push('\\');
                    i += 2;
                    continue;
                }
                b'n' => {
                    out.push('\n');
                    i += 2;
                    continue;
                }
                b'r' => {
                    out.push('\r');
                    i += 2;
                    continue;
                }
                b't' => {
                    out.push('\t');
                    i += 2;
                    continue;
                }
                b'u' if i + 6 <= bytes.len() => {
                    if let Ok(hex_str) = std::str::from_utf8(&bytes[i + 2..i + 6])
                        && let Ok(code) = u32::from_str_radix(hex_str, 16)
                        && let Some(ch) = char::from_u32(code)
                    {
                        out.push(ch);
                        i += 6;
                        continue;
                    }
                }
                _ => {}
            }
        }
        let rest = std::str::from_utf8(&bytes[i..]).ok()?;
        let ch = rest.chars().next()?;
        out.push(ch);
        i += ch.len_utf8();
    }
    Some(out)
}

fn find_matching_paren(b: &[u8], open: usize) -> Option<usize> {
    let mut depth = 0i32;
    let mut quote: u8 = 0;
    let mut i = open;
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
        if c == b'\\' {
            i += 2;
            continue;
        }
        if c == b'"' || c == b'\'' {
            quote = c;
        } else if c == b'(' {
            depth += 1;
        } else if c == b')' {
            depth -= 1;
            if depth == 0 {
                return Some(i);
            }
        }
        i += 1;
    }
    None
}

// Declaration priority has already been removed by the caller. A remaining
// top-level bang is invalid, as is a bad URL token at any nesting depth.
fn invalid_custom_tokens(parser: &mut cssparser::Parser<'_>, top: bool) -> bool {
    use cssparser::Token;
    while let Ok(token) = parser.next_including_whitespace_and_comments() {
        match token {
            Token::Delim('!') if top => return true,
            Token::BadUrl(_) => return true,
            Token::ParenthesisBlock | Token::SquareBracketBlock | Token::Function(_) => {
                let mut bad = false;
                let _ = parser.parse_nested_block::<_, (), ()>(|nested| {
                    bad = invalid_custom_tokens(nested, false);
                    Ok(())
                });
                if bad {
                    return true;
                }
            }
            _ => {}
        }
    }
    false
}

fn has_balanced_delimiters(value: &str) -> bool {
    let b = value.as_bytes();
    let mut quote: u8 = 0;
    let mut stack: Vec<u8> = Vec::new();
    let mut i = 0;
    while i < b.len() {
        let c = b[i];
        if quote != 0 {
            if c == b'\\' {
                if i + 1 >= b.len() {
                    return false;
                }
                i += 2;
                continue;
            }
            if c == quote {
                quote = 0;
            }
            i += 1;
            continue;
        }
        if c == b'\\' {
            if i + 1 >= b.len() || matches!(b[i + 1], b'\n' | b'\r' | 0x0c) {
                return false;
            }
            i += 2;
            continue;
        }
        match c {
            b'"' | b'\'' => quote = c,
            b'{' | b'}' => return false,
            b'(' => stack.push(b')'),
            b'[' => stack.push(b']'),
            b')' | b']' => {
                if stack.pop() != Some(c) {
                    return false;
                }
            }
            b';' if stack.is_empty() => return false,
            _ => {}
        }
        i += 1;
    }
    quote == 0 && stack.is_empty()
}

fn check_functions(name: &str, slice: &str, raw_value: &str, is_referenced: bool) -> Option<(&'static str, String)> {
    let b = slice.as_bytes();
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
        if c == b'\\' {
            i += 2;
            continue;
        }
        if c == b'"' || c == b'\'' {
            quote = c;
            i += 1;
            continue;
        }
        if c == b'(' {
            let mut j = i;
            while j > 0 && is_ident_byte(b[j - 1]) {
                j -= 1;
            }
            let Some(close) = find_matching_paren(b, i) else {
                return Some(("css-value", format!("`{name}: {raw_value}`")));
            };
            let args = &slice[i + 1..close];
            if j < i {
                let fn_name = text::lower(&slice[j..i]);
                if let Some(diag) = check_one_function(name, &fn_name, args, raw_value, is_referenced) {
                    return Some(diag);
                }
            } else if let Some(diag) = check_functions(name, args, raw_value, is_referenced) {
                return Some(diag);
            }
            i = close + 1;
            continue;
        }
        i += 1;
    }
    None
}

fn check_one_function(
    prop_name: &str,
    fn_name: &str,
    args: &str,
    raw_value: &str,
    is_referenced: bool,
) -> Option<(&'static str, String)> {
    let decl = || format!("`{prop_name}: {raw_value}`");
    match fn_name {
        "var" => {
            let mut parts = text::split_top_level(args, b',').into_iter();
            let first = parts.next().unwrap_or_default();
            let var_name = text::trim(&first);
            if !var_name.starts_with("--") || var_name.len() <= 2 || var_name.bytes().any(text::is_ws) {
                return Some(("css-value", decl()));
            }
            if let Some(comma) = first_top_level_comma(args) {
                return check_functions(prop_name, &args[comma + 1..], raw_value, is_referenced);
            }
            None
        }
        "env" => {
            if let Some(comma) = first_top_level_comma(args) {
                return check_functions(prop_name, &args[comma + 1..], raw_value, is_referenced);
            }
            None
        }
        "url" => None,
        "oklch" | "oklab" | "lab" | "lch" => {
            let lower_args = text::lower(args);
            if !lower_args.contains("var(") {
                let expr = format!("{fn_name}({args})");
                if crate::colors::parse_color(&expr, crate::types::ColorScheme::Light).is_none() {
                    return Some(("css-value", decl()));
                }
            }
            check_functions(prop_name, args, raw_value, is_referenced)
        }
        "color-mix" => {
            let lower_args = text::lower(args);
            if !lower_args.contains("var(") && crate::colors_modern::parse_color_mix(args).is_none() {
                return Some(("css-value", decl()));
            }
            check_functions(prop_name, args, raw_value, is_referenced)
        }
        "color" => {
            let lower_args = text::lower(text::trim(args));
            let space = text::split_spaces(&lower_args).first().copied().unwrap_or("");
            if space == "display-p3" {
                if !is_referenced {
                    return Some(("css-color-p3", decl()));
                }
                return None;
            }
            if !matches!(space, "srgb" | "srgb-linear") && !lower_args.contains("var(") {
                return Some(("css-value", decl()));
            }
            check_functions(prop_name, args, raw_value, is_referenced)
        }
        "sepia" | "invert" | "hue-rotate" => {
            if !is_referenced {
                return Some(("css-filter-function", decl()));
            }
            check_functions(prop_name, args, raw_value, is_referenced)
        }
        _ if SUPPORTED_FUNCTIONS.contains(&fn_name) => check_functions(prop_name, args, raw_value, is_referenced),
        _ => Some(("css-value", decl())),
    }
}

fn is_ident_byte(c: u8) -> bool {
    c.is_ascii_alphanumeric() || c == b'-' || c == b'_'
}

fn first_top_level_comma(s: &str) -> Option<usize> {
    let b = s.as_bytes();
    let mut depth = 0i32;
    let mut quote: u8 = 0;
    let mut i = 0;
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
        } else if c == b'\\' {
            i += 2;
            continue;
        } else if c == b'"' || c == b'\'' {
            quote = c;
        } else if c == b'(' || c == b'[' {
            depth += 1;
        } else if c == b')' || c == b']' {
            depth -= 1;
        } else if c == b',' && depth == 0 {
            return Some(i);
        }
        i += 1;
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inline_custom_property_tokens_match_js() {
        let cases: Vec<(String, Option<String>, bool)> = serde_json::from_str(include_str!(
            "../../../../../packages/core/test/custom-property-values.json"
        ))
        .unwrap();
        for (value, _, accepted) in cases {
            assert_eq!(check("--x", &value, false).is_none(), accepted, "{value}");
        }
    }

    #[test]
    fn important_is_declaration_priority_not_part_of_the_value() {
        assert!(crate::lint(".a { --x: red !important; }").is_empty());
        assert!(crate::lint_inline_declarations("--x: red !important;", None, &Vars::new()).is_none());
    }

    #[test]
    fn decodes_compiler_invalid_marker() {
        let raw = r#"__bake_invalid_var__("12px\u003b color: red")"#;
        assert_eq!(check("--x", raw, false), Some(("css-value", "`--x: 12px; color: red`".into())));
        let braces = r#"__bake_invalid_var__("\u007bbad\u007d")"#;
        assert_eq!(check("--x", braces, false), Some(("css-value", "`--x: {bad}`".into())));
    }

    #[test]
    fn collects_var_refs_skipping_strings_and_comments() {
        let mut refs = BTreeSet::new();
        collect_var_refs(
            r#"/* var(--ignored) */ .a { content: "var(--in-str)"; color: var(--fg, var(--fallback)); }"#,
            &mut refs,
        );
        assert!(refs.contains("--fg"));
        assert!(refs.contains("--fallback"));
        assert!(!refs.contains("--ignored"));
        assert!(!refs.contains("--in-str"));
    }

    #[test]
    fn accepts_valid_custom_props_and_rejects_unreadable_ones() {
        for ok in [
            "8px",
            "222.2 84% 4.9%",
            "'Geist', sans-serif",
            "맑은고딕, sans-serif",
            "—",
            "var(--2ch)",
            "var(--10lh)",
            "var(--1ex)",
            "var(--_2ch)",
            "url(data:image/svg+xml;base64,PHN2Zz4=)",
            "calc(var(--radius) * 0.6)",
            "oklch(0.6 0.2 250)",
            "oklab(0.6 0.1 -0.1)",
            "color-mix(in oklab, currentcolor 50%, transparent)",
            "color-mix(in srgb, red, blue)",
            "color(srgb 1 0 0 / 50%)",
            "color(srgb-linear 0.5 0.5 0.5)",
            r#""a; b { c } (unbalanced""#,
            "",
            "initial",
        ] {
            assert_eq!(check("--ok", ok, false), None, "{ok}");
        }
        for bad in [
            "oklch(bogus)",
            "color-mix(in bogus, red, blue)",
            "color(rec2020 1 0 0)",
            "unknown-fn(1)",
            r#"(\") unknown-fn(1)"#,
            r#"var(--a\", unknown-fn(1))"#,
            "rgb(1, 2",
            "[1fr",
            "{bad}",
            "12px; color: red",
            r#""unclosed"#,
            r"10px \",
            "var()",
            "var(not-custom)",
        ] {
            assert_eq!(check("--bad", bad, false).map(|(id, _)| id), Some("css-value"), "{bad}");
        }
        // Quoted strings do not trigger bad_env or truncate collect_vars on `;`, and trailing `\` never panics.
        assert_eq!(bad_env(r#""env(keyboard-inset-height)""#), None);
        let mut vars = Vars::new();
        collect_vars(r#"x { --quoted: "a; b"; }"#, &mut vars);
        assert_eq!(vars.get("--quoted").map(Vec::as_slice), Some(&[r#""a; b""#.to_owned()][..]));
        collect_vars(r#"--a: "\"#, &mut vars);
        collect_vars(r"x { --b: 10px \", &mut vars);
        assert_eq!(check("--c", "color(display-p3 1 0 0)", false).map(|(id, _)| id), Some("css-color-p3"));
        assert_eq!(check("--c", "color(display-p3 1 0 0)", true), None);
        assert_eq!(check("--w", "10ch", false).map(|(id, _)| id), Some("css-unit"));
        assert_eq!(check("--w", "10ch", true), None);
    }
}
