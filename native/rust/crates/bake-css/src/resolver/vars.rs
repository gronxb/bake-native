//! Custom property resolution, `var()` substitution, and `env()` substitution.

use std::cell::RefCell;
use std::collections::HashMap;

use crate::text;
use crate::types::SafeAreaInsets;

pub(super) fn resolve_custom_properties(customs: &[(String, String)], custom: &mut HashMap<String, String>) {
    let mut own: Vec<(&str, &str)> = Vec::new();
    for (k, v) in customs {
        match text::lower(text::trim(v)).as_str() {
            "inherit" | "unset" | "revert" | "revert-layer" => continue,
            "initial" => {
                custom.remove(k);
            }
            _ => own.push((k, v)),
        }
    }
    for (k, v) in &own {
        custom.insert((*k).to_owned(), (*v).to_owned());
    }
    let snapshot = custom.clone();
    let is_own = |n: &str| own.iter().any(|(k, _)| *k == n);
    struct St<'a> {
        cache: HashMap<String, Option<String>>,
        visiting: Vec<String>,
        snapshot: &'a HashMap<String, String>,
    }
    fn res(st: &RefCell<St<'_>>, is_own: &dyn Fn(&str) -> bool, name: &str) -> Option<String> {
        if let Some(r) = st.borrow().cache.get(name) {
            return r.clone();
        }
        let raw = st.borrow().snapshot.get(name).cloned()?;
        if !is_own(name) || !raw.contains("var(") {
            return Some(raw);
        }
        if st.borrow().visiting.iter().any(|v| v == name) {
            return None;
        }
        st.borrow_mut().visiting.push(name.to_owned());
        let out = substitute(&raw, &|n| res(st, is_own, n));
        st.borrow_mut().visiting.retain(|v| v != name);
        st.borrow_mut().cache.insert(name.to_owned(), out.clone());
        out
    }
    let st = RefCell::new(St { cache: HashMap::new(), visiting: Vec::new(), snapshot: &snapshot });
    for (k, _) in &own {
        match res(&st, &is_own, k) {
            Some(v) => {
                custom.insert((*k).to_owned(), v);
            }
            None => {
                custom.remove(*k);
            }
        }
    }
}

/// Substitutes every `var(--name[, fallback])` in `value` using `custom`.
/// Returns `None` when a referenced variable is missing with no fallback.
pub fn substitute_vars(value: &str, custom: &HashMap<String, String>) -> Option<String> {
    substitute(value, &|name| custom.get(name).cloned())
}

/// Replaces every `var(--name[, fallback])`. Returns None when a reference is invalid
/// (missing without fallback) -> "invalid at computed-value time".
pub(crate) fn substitute(value: &str, lookup: &dyn Fn(&str) -> Option<String>) -> Option<String> {
    let b = value.as_bytes();
    if !b.windows(4).any(|w| (w[0] | 0x20) == b'v' && (w[1] | 0x20) == b'a' && (w[2] | 0x20) == b'r' && w[3] == b'(') {
        return Some(text::trim(value).to_owned());
    }
    let mut out: Vec<u8> = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if i + 4 <= b.len()
            && (b[i] | 0x20) == b'v'
            && (b[i + 1] | 0x20) == b'a'
            && (b[i + 2] | 0x20) == b'r'
            && b[i + 3] == b'('
            && (i == 0 || !is_ident(b[i - 1]))
        {
            let close = text::matching_paren(b, i + 3)?;
            let inner = text::decode(&b[i + 4..close]);
            let (name, fallback) = match first_top_level_comma(&inner) {
                Some(comma) => (text::trim(&inner[..comma]).to_owned(), Some(inner[comma + 1..].to_owned())),
                None => (text::trim(&inner).to_owned(), None),
            };
            let mut replacement = if let Some(v) = lookup(&name) {
                v
            } else if let Some(fb) = fallback {
                substitute(text::trim(&fb), lookup)?
            } else {
                return None;
            };
            if replacement.contains("var(") {
                replacement = substitute(&replacement, lookup)?;
            }
            out.extend_from_slice(replacement.as_bytes());
            // CSS Variables Level 1: adjacent `var()` calls (e.g. minified `var(--a)var(--b)`)
            // remain separate tokens and must not glue into a single identifier/dimension.
            if close + 1 < b.len()
                && matches!(
                    b[close + 1],
                    b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'_' | b'-' | b'.'
                )
                && replacement.as_bytes().last().is_some_and(|&l| {
                    !l.is_ascii_whitespace() && !matches!(l, b'(' | b',' | b'/' | b':' | b';')
                })
            {
                out.push(b' ');
            }
            i = close + 1;
            continue;
        }
        out.push(b[i]);
        i += 1;
    }
    Some(text::trim(&text::decode(&out)).to_owned())
}

pub(crate) fn is_env_at(b: &[u8], i: usize) -> bool {
    i + 4 <= b.len()
        && (b[i] | 0x20) == b'e'
        && (b[i + 1] | 0x20) == b'n'
        && (b[i + 2] | 0x20) == b'v'
        && b[i + 3] == b'('
        && (i == 0 || !is_ident(b[i - 1]))
}

pub(crate) fn has_env(b: &[u8]) -> bool {
    (0..b.len()).any(|i| is_env_at(b, i))
}

/// Replaces every `env(name[, fallback])` (css-env-1) with the environment's value in px: the
/// four `safe-area-inset-*` names (case-sensitive, as in Chromium). An unknown name takes its
/// fallback; with none the value is invalid at computed-value time (None). The build-time lint
/// rejects every other name.
pub fn substitute_env(value: &str, safe: &SafeAreaInsets) -> Option<String> {
    let b = value.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if is_env_at(b, i) {
            let close = text::matching_paren(b, i + 3)?;
            let inner = text::decode(&b[i + 4..close]);
            let (name, fallback) = match first_top_level_comma(&inner) {
                Some(comma) => (text::trim(&inner[..comma]).to_owned(), Some(inner[comma + 1..].to_owned())),
                None => (text::trim(&inner).to_owned(), None),
            };
            let replacement = if let Some(px) = safe.get(&name) {
                format!("{}px", px)
            } else if let Some(fb) = fallback {
                substitute_env(text::trim(&fb), safe)?
            } else {
                return None;
            };
            out.extend_from_slice(replacement.as_bytes());
            i = close + 1;
            continue;
        }
        out.push(b[i]);
        i += 1;
    }
    Some(text::trim(&text::decode(&out)).to_owned())
}

#[inline(always)]
fn is_ident(c: u8) -> bool {
    c.is_ascii_digit() || ((c | 0x20) >= 97 && (c | 0x20) <= 122) || c == b'-' || c == b'_'
}

fn first_top_level_comma(s: &str) -> Option<usize> {
    let mut depth = 0i32;
    let mut quote: Option<char> = None;
    for (idx, c) in s.char_indices() {
        if let Some(q) = quote {
            if c == q {
                quote = None;
            }
        } else if c == '"' || c == '\'' {
            quote = Some(c);
        } else if c == '(' {
            depth += 1;
        } else if c == ')' {
            depth -= 1;
        } else if c == ',' && depth == 0 {
            return Some(idx);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn first_top_level_comma_ignores_parens_and_quotes() {
        assert_eq!(first_top_level_comma("--a, rgb(1, 2, 3)"), Some(3));
        assert_eq!(first_top_level_comma(r#""a,b", rest"#), Some(5));
        assert_eq!(first_top_level_comma("fn(1, 2)"), None);
    }

    #[test]
    fn var_substitution_handles_adjacent_tokens_fallbacks_and_missing() {
        let lookup = |k: &str| match k {
            "--a" => Some("10px".into()),
            "--b" => Some("20px".into()),
            "--nested" => Some("var(--a)".into()),
            _ => None,
        };
        assert_eq!(substitute("var(--a)var(--b)", &lookup), Some("10px 20px".into()));
        assert_eq!(substitute("VAR(--missing, var(--nested))", &lookup), Some("10px".into()));
        assert_eq!(substitute("var(--missing)", &lookup), None);
        // Does not substitute when preceded by an identifier character.
        assert_eq!(substitute("myvar(--a)", &lookup), Some("myvar(--a)".into()));
    }

    #[test]
    fn env_detection_and_substitution() {
        assert!(has_env(b"calc(10px + env(safe-area-inset-top))"));
        assert!(!has_env(b"myenv(safe-area-inset-top)"));

        let safe = SafeAreaInsets { top: 47.0, right: 0.0, bottom: 34.0, left: 0.0 };
        assert_eq!(
            substitute_env("calc(8px + env(safe-area-inset-top))", &safe),
            Some("calc(8px + 47px)".into())
        );
        assert_eq!(
            substitute_env("env(unknown-var, env(safe-area-inset-bottom))", &safe),
            Some("34px".into())
        );
        assert_eq!(substitute_env("env(unknown-var)", &safe), None);
    }

    #[test]
    fn resolve_custom_properties_breaks_cycles_and_handles_wide_keywords() {
        let mut map = HashMap::new();
        map.insert("--inherited".into(), "blue".into());
        map.insert("--reset".into(), "red".into());

        let customs = vec![
            ("--inherited".into(), "inherit".into()),
            ("--reset".into(), "initial".into()),
            ("--a".into(), "var(--b)".into()),
            ("--b".into(), "var(--a)".into()),
            ("--c".into(), "var(--inherited)".into()),
        ];
        resolve_custom_properties(&customs, &mut map);
        assert_eq!(map.get("--inherited").map(String::as_str), Some("blue"));
        assert!(!map.contains_key("--reset"));
        assert!(!map.contains_key("--a"));
        assert!(!map.contains_key("--b"));
        assert_eq!(map.get("--c").map(String::as_str), Some("blue"));
    }
}
