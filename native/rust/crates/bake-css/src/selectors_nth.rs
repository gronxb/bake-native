//! Pure `An+B [of S]` parsing and index matching for Selectors Level 4 `:nth-*` pseudo-classes.

use crate::text;

/// Splits an `:nth-child()` / `:nth-last-child()` argument into `(an_plus_b, Option<of_selector>)`.
/// Recognizes ASCII case-insensitive `of` separated by whitespace (e.g. `2n+1 of .hi`).
pub(crate) fn split_nth_of(raw: &str) -> (&str, Option<&str>) {
    let bytes = raw.as_bytes();
    let mut depth = 0i32;
    let mut quote: u8 = 0;
    let mut i = 0usize;
    while i < bytes.len() {
        let c = bytes[i];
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
        match c {
            b'"' | b'\'' => quote = c,
            b'(' | b'[' => depth += 1,
            b')' | b']' => depth = (depth - 1).max(0),
            _ if depth == 0
                && i > 0
                && i + 3 <= bytes.len()
                && text::is_ws(bytes[i - 1])
                && (bytes[i] | 0x20) == b'o'
                && (bytes[i + 1] | 0x20) == b'f'
                && (i + 2 == bytes.len() || text::is_ws(bytes[i + 2])) =>
            {
                return (text::trim(&raw[..i]), Some(text::trim(&raw[i + 2..])));
            }
            _ => {}
        }
        i += 1;
    }
    (text::trim(raw), None)
}

fn strip_plus(s: &str) -> &str {
    s.strip_prefix('+').unwrap_or(s)
}

/// Parses an `An+B` microsyntax expression (`odd`, `even`, `3`, `2n+1`, `-n+3`, etc.).
pub(crate) fn parse_nth(raw: &str) -> Option<(i64, i64)> {
    let s = text::lowercased(raw).replace([' ', '\t', '\n', '\r'], "");
    if s == "odd" {
        return Some((2, 1));
    }
    if s == "even" {
        return Some((2, 0));
    }
    if let Some(n) = text::parse_int(strip_plus(&s)) {
        return Some((0, n));
    }
    let n_idx = s.find('n')?;
    let a_part = &s[..n_idx];
    let b_part = &s[n_idx + 1..];
    let a = match a_part {
        "" | "+" => 1,
        "-" => -1,
        _ => text::parse_int(strip_plus(a_part))?,
    };
    let mut b = 0;
    if !b_part.is_empty() {
        b = text::parse_int(strip_plus(b_part))?;
    }
    Some((a, b))
}

/// Returns true when 1-based sibling index `index` matches `a * k + b` for some integer `k >= 0`.
#[inline]
pub(crate) fn matches_nth_index(a: i64, b: i64, index: i64) -> bool {
    if a == 0 {
        return index == b;
    }
    let diff = index - b;
    diff % a == 0 && diff / a >= 0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_an_plus_b_and_of_selector_list() {
        assert_eq!(split_nth_of("2 of .hi"), ("2", Some(".hi")));
        assert_eq!(split_nth_of("2n + 1 OF .a, .b"), ("2n + 1", Some(".a, .b")));
        assert_eq!(split_nth_of("odd"), ("odd", None));
    }

    #[test]
    fn parses_and_matches_an_plus_b() {
        assert_eq!(parse_nth("odd"), Some((2, 1)));
        assert_eq!(parse_nth("even"), Some((2, 0)));
        assert_eq!(parse_nth("-n+3"), Some((-1, 3)));
        assert!(matches_nth_index(2, 1, 3));
        assert!(!matches_nth_index(2, 1, 4));
        assert!(matches_nth_index(-1, 3, 2));
        assert!(!matches_nth_index(-1, 3, 4));
    }
}
