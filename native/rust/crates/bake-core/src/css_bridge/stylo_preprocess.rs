//! Pure CSS text preprocessing for Stylo Servo mode:
//! - Substitutes `env(safe-area-inset-*, fallback?)` with concrete `px` values.
//! - Expands `container: <name> / <type>` shorthand into `container-name` + `container-type`.
//! - Rewrites Gecko-only `scroll-padding-*` / `scroll-margin-*` into internal custom properties
//!   so Stylo cascades them cleanly.

use bake_css::SafeAreaInsets;

pub(crate) fn preprocess_css(css: &str, safe: SafeAreaInsets) -> (String, bool) {
    let (mut out, matched_safe) = substitute_safe_area_env(css, safe);
    if out.contains("container:") || out.contains("container ") {
        out = expand_container_shorthand(&out);
    }
    if out.contains("scroll-padding") || out.contains("scroll-margin") {
        out = rewrite_scroll_props(&out);
    }
    (out, matched_safe)
}

fn substitute_safe_area_env(css: &str, safe: SafeAreaInsets) -> (String, bool) {
    if !css.contains("safe-area-inset-") {
        return (css.to_owned(), false);
    }
    let mut out = String::with_capacity(css.len());
    let mut rest = css;
    let mut matched = false;
    while let Some(idx) = rest.find("env(") {
        out.push_str(&rest[..idx]);
        let after = &rest[idx + 4..];
        let Some(close) = find_matching_paren(after) else {
            out.push_str("env(");
            rest = after;
            continue;
        };
        let inner = after[..close].trim();
        let var_name = inner.split(',').next().unwrap_or("").trim();
        if let Some(px) = safe.get(var_name) {
            matched = true;
            use std::fmt::Write;
            let _ = write!(out, "{px}px");
            rest = &after[close + 1..];
        } else {
            out.push_str("env(");
            out.push_str(&after[..=close]);
            rest = &after[close + 1..];
        }
    }
    out.push_str(rest);
    (out, matched)
}

fn find_matching_paren(s: &str) -> Option<usize> {
    let mut depth = 1i32;
    for (i, b) in s.bytes().enumerate() {
        match b {
            b'(' => depth += 1,
            b')' => {
                depth -= 1;
                if depth == 0 {
                    return Some(i);
                }
            }
            _ => {}
        }
    }
    None
}

fn expand_container_shorthand(css: &str) -> String {
    let mut out = String::with_capacity(css.len() + 32);
    let bytes = css.as_bytes();
    let mut i = 0usize;
    while i < bytes.len() {
        if css[i..].starts_with("container")
            && (i == 0 || matches!(bytes[i - 1], b'{' | b';' | b' ' | b'\t' | b'\n' | b'\r'))
        {
            let after_kw = &css[i + 9..];
            let trimmed_ws = after_kw.trim_start();
            if let Some(after_colon) = trimmed_ws.strip_prefix(':') {
                let end = after_colon.find([';', '}']).unwrap_or(after_colon.len());
                let val = after_colon[..end].trim();
                let consumed = (after_colon.as_ptr() as usize - css.as_ptr() as usize) - i + end;
                if let Some((name, ctype)) = val.split_once('/') {
                    out.push_str("container-name:");
                    out.push_str(name.trim());
                    out.push_str(";container-type:");
                    out.push_str(ctype.trim());
                } else {
                    out.push_str("container-name:");
                    out.push_str(val);
                }
                i += consumed;
                continue;
            }
        }
        let ch = css[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn rewrite_scroll_props(css: &str) -> String {
    let mut out = String::with_capacity(css.len() + 64);
    let bytes = css.as_bytes();
    let mut i = 0usize;
    while i < bytes.len() {
        if (css[i..].starts_with("scroll-padding") || css[i..].starts_with("scroll-margin"))
            && (i == 0 || matches!(bytes[i - 1], b'{' | b';' | b' ' | b'\t' | b'\n' | b'\r'))
            && let Some(colon_rel) = css[i..].find(':')
        {
            let prop = css[i..i + colon_rel].trim();
            let after_colon = &css[i + colon_rel + 1..];
            let end = after_colon.find([';', '}']).unwrap_or(after_colon.len());
            let val = after_colon[..end].trim();
            let parts: Vec<&str> = val.split_whitespace().collect();
            let prefix = if prop.starts_with("scroll-padding") {
                "--__bake-sp"
            } else {
                "--__bake-sm"
            };
            let suffix = prop
                .strip_prefix("scroll-padding")
                .or_else(|| prop.strip_prefix("scroll-margin"))
                .unwrap_or("");
            let expanded = match suffix {
                "-top" => Some(format!("{prefix}-top:{val}")),
                "-right" => Some(format!("{prefix}-right:{val}")),
                "-bottom" => Some(format!("{prefix}-bottom:{val}")),
                "-left" => Some(format!("{prefix}-left:{val}")),
                "-block" => {
                    let a = parts.first().copied().unwrap_or(val);
                    let b = parts.get(1).copied().unwrap_or(a);
                    Some(format!("{prefix}-top:{a};{prefix}-bottom:{b}"))
                }
                "-inline" => {
                    let a = parts.first().copied().unwrap_or(val);
                    let b = parts.get(1).copied().unwrap_or(a);
                    Some(format!("{prefix}-left:{a};{prefix}-right:{b}"))
                }
                "" => {
                    let a = parts.first().copied().unwrap_or(val);
                    let b = parts.get(1).copied().unwrap_or(a);
                    let c = parts.get(2).copied().unwrap_or(a);
                    let d = parts.get(3).copied().unwrap_or(b);
                    Some(format!(
                        "{prefix}-top:{a};{prefix}-right:{b};{prefix}-bottom:{c};{prefix}-left:{d}"
                    ))
                }
                _ => None,
            };
            if let Some(exp) = expanded {
                out.push_str(&exp);
                i += colon_rel + 1 + end;
                continue;
            }
        }
        let ch = css[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn substitutes_safe_area_and_expands_container_and_scroll_shorthands() {
        let safe = SafeAreaInsets { top: 44.0, right: 0.0, bottom: 34.0, left: 0.0 };
        let (out, used) = preprocess_css(
            ".a { padding-top: env(safe-area-inset-top, 0px); container: card / inline-size; scroll-padding-block: 12px 10%; }",
            safe,
        );
        assert!(used);
        assert!(out.contains("padding-top: 44px;"));
        assert!(out.contains("container-name:card;container-type:inline-size"));
        assert!(out.contains("--__bake-sp-top:12px;--__bake-sp-bottom:10%"));
    }
}
