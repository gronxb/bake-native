//! Low-level text helpers shared by the parser and value code (port of `CSSText`). They work on
//! UTF-8 bytes and treat strings/parentheses/brackets as opaque. Also hosts the Swift-compatible
//! number formatting/parsing and `min`/`max` semantics the port relies on for exact results.

#[inline(always)]
pub(crate) fn is_ws(c: u8) -> bool {
    c == 0x20 || c == 0x09 || c == 0x0A || c == 0x0D || c == 0x0C
}

/// `String(decoding:as: UTF8.self)`: invalid sequences become U+FFFD.
#[inline]
pub(crate) fn decode(b: &[u8]) -> String {
    match std::str::from_utf8(b) {
        Ok(s) => s.to_owned(),
        Err(_) => String::from_utf8_lossy(b).into_owned(),
    }
}

/// Removes `/* ... */` comments (outside strings): one space stands for each.
pub(crate) fn strip_comments(s: &str) -> String {
    without_comments(s, |_| 1)
}

/// `s` with spaces over its comments. Every other byte keeps its place.
pub(crate) fn blank_comments(s: &str) -> String {
    without_comments(s, |len| len)
}

fn without_comments(s: &str, spaces: impl Fn(usize) -> usize) -> String {
    if !s.as_bytes().contains(&b'/') {
        return s.to_owned();
    }
    let b = s.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(b.len());
    let mut i = 0;
    let mut quote: u8 = 0;
    while i < b.len() {
        let c = b[i];
        if quote != 0 {
            out.push(c);
            if c == b'\\' && i + 1 < b.len() {
                out.push(b[i + 1]);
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
            out.push(c);
            i += 1;
            continue;
        }
        if c == b'/' && i + 1 < b.len() && b[i + 1] == b'*' {
            let start = i;
            i += 2;
            while i + 1 < b.len() && !(b[i] == b'*' && b[i + 1] == b'/') {
                i += 1;
            }
            i += 2;
            out.resize(out.len() + spaces(i.min(b.len()) - start), b' ');
            continue;
        }
        out.push(c);
        i += 1;
    }
    match String::from_utf8(out) {
        Ok(s) => s,
        Err(e) => String::from_utf8_lossy(e.as_bytes()).into_owned(),
    }
}

/// Splits on `sep` at nesting depth 0 (outside (), [], {} and strings). Pieces are trimmed.
pub(crate) fn split_top_level(s: &str, sep: u8) -> Vec<String> {
    if sep == b';' || sep == b',' {
        return crate::syntax::split_top_level(s, sep);
    }
    let mut parts: Vec<String> = Vec::new();
    let mut depth: i32 = 0;
    let mut quote: u8 = 0;
    let b = s.as_bytes();
    let mut start = 0usize;
    let mut escape = false;
    let mut i = 0usize;
    while i < b.len() {
        let c = b[i];
        i += 1;
        if escape {
            escape = false;
            continue;
        }
        if c == b'\\' {
            escape = true;
            continue;
        }
        if quote != 0 {
            if c == quote {
                quote = 0;
            }
            continue;
        }
        match c {
            b'"' | b'\'' => quote = c,
            b'(' | b'[' | b'{' => depth += 1,
            b')' | b']' | b'}' => depth = (depth - 1).max(0),
            _ => {
                if c == sep && depth == 0 {
                    parts.push(trim(&s[start..i - 1]).to_owned());
                    start = i;
                }
            }
        }
    }
    parts.push(trim(&s[start..]).to_owned());
    parts
}

/// Splits a value into whitespace-separated components at depth 0. A top-level `/` becomes its
/// own component (so `16px/1.5` -> ["16px", "/", "1.5"]); so does a top-level `,`.
pub(crate) fn components(s: &str) -> Vec<String> {
    components_ex(s, true)
}

pub(crate) fn components_ex(s: &str, slash_is_token: bool) -> Vec<String> {
    let mut parts: Vec<String> = Vec::new();
    let mut depth: i32 = 0;
    let mut quote: u8 = 0;
    let mut cur: Vec<u8> = Vec::new();
    let mut escape = false;
    fn flush(cur: &mut Vec<u8>, parts: &mut Vec<String>) {
        if !cur.is_empty() {
            parts.push(decode(cur));
            cur.clear();
        }
    }
    for &c in s.as_bytes() {
        if escape {
            cur.push(c);
            escape = false;
            continue;
        }
        if c == b'\\' {
            cur.push(c);
            escape = true;
            continue;
        }
        if quote != 0 {
            cur.push(c);
            if c == quote {
                quote = 0;
            }
            continue;
        }
        match c {
            b'"' | b'\'' => {
                quote = c;
                cur.push(c);
            }
            b'(' | b'[' => {
                depth += 1;
                cur.push(c);
            }
            b')' | b']' => {
                depth = (depth - 1).max(0);
                cur.push(c);
            }
            0x20 | 0x09 | 0x0A | 0x0D | 0x0C => {
                if depth == 0 {
                    flush(&mut cur, &mut parts);
                } else {
                    cur.push(c);
                }
            }
            b'/' if depth == 0 && slash_is_token => {
                flush(&mut cur, &mut parts);
                parts.push("/".to_owned());
            }
            b',' => {
                if depth == 0 {
                    flush(&mut cur, &mut parts);
                    parts.push(",".to_owned());
                } else {
                    cur.push(c);
                }
            }
            _ => cur.push(c),
        }
    }
    flush(&mut cur, &mut parts);
    parts
}

pub(crate) fn trim(s: &str) -> &str {
    let b = s.as_bytes();
    let Some(f) = b.iter().position(|&c| !is_ws(c)) else { return "" };
    let l = b.iter().rposition(|&c| !is_ws(c)).unwrap();
    &s[f..=l]
}

/// Lowercases (CSS keywords are ASCII case-insensitive; non-ASCII follows Swift `lowercased()`).
pub(crate) fn lower(s: &str) -> String {
    if !s.bytes().any(|c| c.is_ascii_uppercase()) {
        return s.to_owned();
    }
    s.to_lowercase()
}

/// `lower(s).contains(needle)` for a `needle` of lowercase ASCII letters among `aenrtv` and
/// other ASCII, without the copy. No character outside ASCII lowercases to one of those letters
/// (only U+212A to `k` and U+0130 to `i` leave ASCII letters behind), so comparing bytes without
/// their ASCII case finds the same matches.
pub(crate) fn contains_lower(s: &str, needle: &str) -> bool {
    let n = needle.as_bytes();
    s.as_bytes().windows(n.len()).any(|w| w.eq_ignore_ascii_case(n))
}

/// Swift `String.lowercased()` (always applies full Unicode lowercasing).
pub(crate) fn lowercased(s: &str) -> String {
    if s.is_ascii() {
        s.to_ascii_lowercase()
    } else {
        s.to_lowercase()
    }
}

/// Removes surrounding quotes and resolves simple escapes.
pub(crate) fn unquote(s: &str) -> String {
    let mut chars = s.chars();
    let (Some(f), Some(l)) = (chars.next(), s.chars().next_back()) else { return s.to_owned() };
    if !((f == '"' || f == '\'') && s.chars().count() >= 2 && l == f) {
        return s.to_owned();
    }
    unescape(&s[1..s.len() - 1])
}

/// Resolves CSS escapes (`\31 ` hex or `\:` literal).
pub(crate) fn unescape(s: &str) -> String {
    if !s.contains('\\') {
        return s.to_owned();
    }
    let chars: Vec<char> = s.chars().collect();
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if c == '\\' && i + 1 < chars.len() {
            let mut hex = String::new();
            let mut j = i + 1;
            while j < chars.len() && hex.len() < 6 && chars[j].is_ascii_hexdigit() {
                hex.push(chars[j]);
                j += 1;
            }
            if !hex.is_empty() {
                if let Some(sc) = u32::from_str_radix(&hex, 16).ok().and_then(char::from_u32) {
                    out.push(sc);
                }
                if j < chars.len() && (chars[j] == ' ' || chars[j] == '\t' || chars[j] == '\n') {
                    j += 1;
                }
                i = j;
            } else {
                out.push(chars[i + 1]);
                i += 2;
            }
            continue;
        }
        out.push(c);
        i += 1;
    }
    out
}

/// Finds the index of the `)` matching the `(` at `open` (bytes), honoring strings.
pub(crate) fn matching_paren(b: &[u8], open: usize) -> Option<usize> {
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
        } else if c == b'"' || c == b'\'' {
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

/// If `s` is `name(args)` returns (lowercased name, args). Otherwise None.
pub(crate) fn function(s: &str) -> Option<(String, &str)> {
    if !s.ends_with(')') {
        return None;
    }
    let p = s.find('(')?;
    let name = &s[..p];
    if name.is_empty() || !name.chars().all(|c| c.is_alphabetic() || c == '-' || c.is_numeric() || c == '_') {
        return None;
    }
    let b = s.as_bytes();
    let close = matching_paren(b, p)?;
    if close != b.len() - 1 {
        return None;
    }
    Some((lower(name), &s[p + 1..s.len() - 1]))
}

/// Scans a CSS number at `i` (optional sign, digits, fraction, exponent). Advances `i`.
pub(crate) fn scan_number(b: &[u8], i: &mut usize) -> Option<f64> {
    let start = *i;
    let mut j = *i;
    if j < b.len() && (b[j] == b'+' || b[j] == b'-') {
        j += 1;
    }
    let mut digits = 0;
    while j < b.len() && b[j].is_ascii_digit() {
        j += 1;
        digits += 1;
    }
    if j < b.len() && b[j] == b'.' && j + 1 < b.len() && b[j + 1].is_ascii_digit() {
        j += 1;
        while j < b.len() && b[j].is_ascii_digit() {
            j += 1;
            digits += 1;
        }
    }
    if digits == 0 {
        return None;
    }
    if j < b.len() && (b[j] == b'e' || b[j] == b'E') {
        let mut k = j + 1;
        if k < b.len() && (b[k] == b'+' || b[k] == b'-') {
            k += 1;
        }
        if k < b.len() && b[k].is_ascii_digit() {
            while k < b.len() && b[k].is_ascii_digit() {
                k += 1;
            }
            j = k;
        }
    }
    // The scanned text is ASCII.
    let v = parse_double(std::str::from_utf8(&b[start..j]).ok()?)?;
    *i = j;
    Some(v)
}

/// Parses a whole token as a plain number.
pub(crate) fn number(s: &str) -> Option<f64> {
    let b = s.as_bytes();
    let mut i = 0;
    let v = scan_number(b, &mut i)?;
    if i == b.len() { Some(v) } else { None }
}

/// Splits a token like `12.5px` into (12.5, "px"). Unit is lowercased; "" for plain numbers.
pub(crate) fn dimension(s: &str) -> Option<(f64, String)> {
    let b = s.as_bytes();
    let mut i = 0;
    let v = scan_number(b, &mut i)?;
    let unit = &s[i..];
    if unit.is_empty() || unit == "%" {
        return Some((v, unit.to_owned()));
    }
    if !unit.bytes().all(|c| c.is_ascii_alphabetic()) {
        return None;
    }
    Some((v, lower(unit)))
}

pub(crate) fn format_number(d: f64) -> String {
    if d.is_finite() && d == d.round() && d.abs() < 1e15 {
        return (d as i64).to_string();
    }
    swift_double_description(d)
}

// MARK: - Swift numeric semantics

/// `Double.description` as Swift prints it (shortest round-trip digits; exponent form below
/// 1e-4 and from 1e16 up, e.g. `1e-05`, `1e+16`; always a fraction otherwise, e.g. `1.0`).
pub fn swift_double_description(d: f64) -> String {
    if d.is_nan() {
        return "nan".to_owned();
    }
    if d.is_infinite() {
        return if d < 0.0 { "-inf".to_owned() } else { "inf".to_owned() };
    }
    if d == 0.0 {
        return if d.is_sign_negative() { "-0.0".to_owned() } else { "0.0".to_owned() };
    }
    let e = format!("{:e}", d); // shortest round-trip digits, e.g. "-1.5e-5"
    let (neg, rest) = if let Some(r) = e.strip_prefix('-') { (true, r) } else { (false, e.as_str()) };
    let (mant, exp) = rest.split_once('e').unwrap();
    let exp: i32 = exp.parse().unwrap();
    let digits: String = mant.chars().filter(|c| *c != '.').collect();
    let mut out = String::new();
    if neg {
        out.push('-');
    }
    if !(-4..16).contains(&exp) {
        out.push_str(&digits[..1]);
        if digits.len() > 1 {
            out.push('.');
            out.push_str(&digits[1..]);
        }
        out.push('e');
        out.push(if exp < 0 { '-' } else { '+' });
        let a = exp.unsigned_abs();
        if a < 10 {
            out.push('0');
        }
        out.push_str(&a.to_string());
    } else if exp >= 0 {
        let int_len = exp as usize + 1;
        if digits.len() <= int_len {
            out.push_str(&digits);
            for _ in digits.len()..int_len {
                out.push('0');
            }
            out.push_str(".0");
        } else {
            out.push_str(&digits[..int_len]);
            out.push('.');
            out.push_str(&digits[int_len..]);
        }
    } else {
        out.push_str("0.");
        for _ in 0..(-exp - 1) {
            out.push('0');
        }
        out.push_str(&digits);
    }
    out
}

/// Swift `Double(String)` (strtod over the whole string): decimal, `inf`/`infinity`/`nan`
/// (any case) and hexadecimal (`0x1.8p3`) forms, optional sign, no surrounding whitespace.
pub(crate) fn parse_double(s: &str) -> Option<f64> {
    let b = s.as_bytes();
    if b.is_empty() {
        return None;
    }
    let (neg, body) = match b[0] {
        b'-' => (true, &s[1..]),
        b'+' => (false, &s[1..]),
        _ => (false, s),
    };
    let bb = body.as_bytes();
    if bb.len() >= 2 && bb[0] == b'0' && (bb[1] == b'x' || bb[1] == b'X') {
        return parse_hex_double(&body[2..]).map(|v| if neg { -v } else { v });
    }
    // Rust's grammar matches strtod's decimal/inf/nan forms except for these.
    if body.is_empty() || body.starts_with(['+', '-']) || body.contains('_') {
        return None;
    }
    let v: f64 = body.parse().ok()?;
    Some(if neg { -v } else { v })
}

fn parse_hex_double(s: &str) -> Option<f64> {
    let b = s.as_bytes();
    let mut i = 0;
    let mut mant = 0f64;
    let mut exp: i32 = 0;
    let mut digits = 0;
    while i < b.len() && b[i].is_ascii_hexdigit() {
        mant = mant * 16.0 + (b[i] as char).to_digit(16).unwrap() as f64;
        i += 1;
        digits += 1;
    }
    if i < b.len() && b[i] == b'.' {
        i += 1;
        while i < b.len() && b[i].is_ascii_hexdigit() {
            mant = mant * 16.0 + (b[i] as char).to_digit(16).unwrap() as f64;
            exp -= 4;
            i += 1;
            digits += 1;
        }
    }
    if digits == 0 {
        return None;
    }
    if i < b.len() && (b[i] == b'p' || b[i] == b'P') {
        i += 1;
        let mut sign = 1;
        if i < b.len() && (b[i] == b'+' || b[i] == b'-') {
            if b[i] == b'-' {
                sign = -1;
            }
            i += 1;
        }
        let st = i;
        let mut e: i32 = 0;
        while i < b.len() && b[i].is_ascii_digit() {
            e = e.saturating_mul(10).saturating_add((b[i] - b'0') as i32);
            i += 1;
        }
        if st == i {
            return None;
        }
        exp = exp.saturating_add(sign * e);
    }
    if i != b.len() {
        return None;
    }
    Some(mant * 2f64.powi(exp))
}

/// Swift `Int(String)`: optional sign, decimal digits, 64-bit range.
#[inline]
pub(crate) fn parse_int(s: &str) -> Option<i64> {
    s.parse::<i64>().ok()
}

/// Swift `min(x, y)`: `y < x ? y : x`.
#[inline(always)]
pub(crate) fn smin(x: f64, y: f64) -> f64 {
    if y < x { y } else { x }
}

/// Swift `max(x, y)`: `y >= x ? y : x`.
#[inline(always)]
pub(crate) fn smax(x: f64, y: f64) -> f64 {
    if y >= x { y } else { x }
}

/// Swift `Array<Double>.min()`.
pub(crate) fn array_min(xs: &[f64]) -> Option<f64> {
    let mut it = xs.iter();
    let mut r = *it.next()?;
    for &e in it {
        if e < r {
            r = e;
        }
    }
    Some(r)
}

/// Swift `Array<Double>.max()`.
pub(crate) fn array_max(xs: &[f64]) -> Option<f64> {
    let mut it = xs.iter();
    let mut r = *it.next()?;
    for &e in it {
        if e > r {
            r = e;
        }
    }
    Some(r)
}

/// Swift `split(separator: " ")` (omits empty pieces).
pub(crate) fn split_spaces(s: &str) -> Vec<&str> {
    s.split(' ').filter(|w| !w.is_empty()).collect()
}
