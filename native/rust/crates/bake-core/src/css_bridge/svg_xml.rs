//! Pure XML and inline-CSS rewriting helpers for inline `<svg>` payloads.
//!
//! Zero dependency on `Node`, `Doc`, or `CssEngine`: every function operates on
//! plain strings, `roxmltree`, and `bake_css` value types so it can be unit-tested
//! directly in isolation.
use super::rgba_to_argb;
use bake_css::{ColorScheme, Rgba, parse_color_with_current, substitute_vars};
use roxmltree::Document;
use std::borrow::Cow;
use std::collections::HashMap;
use std::ops::Range;

pub(crate) fn split_css_decls(input: &str) -> Vec<&str> {
    let mut parts = Vec::new();
    let mut start = 0;
    let mut quote: Option<u8> = None;
    let mut in_comment = false;
    let mut paren_depth: usize = 0;
    let bytes = input.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        let b = bytes[i];
        if in_comment {
            if b == b'*' && bytes.get(i + 1) == Some(&b'/') {
                in_comment = false;
                i += 2;
                continue;
            }
            i += 1;
            continue;
        }
        if let Some(q) = quote {
            if b == b'\\' {
                i += 2;
                continue;
            }
            if b == q {
                quote = None;
            }
            i += 1;
            continue;
        }
        if b == b'/' && bytes.get(i + 1) == Some(&b'*') {
            in_comment = true;
            i += 2;
            continue;
        }
        if b == b'"' || b == b'\'' {
            quote = Some(b);
        } else if b == b'(' {
            paren_depth += 1;
        } else if b == b')' {
            paren_depth = paren_depth.saturating_sub(1);
        } else if b == b';' && paren_depth == 0 {
            parts.push(&input[start..i]);
            start = i + 1;
        }
        i += 1;
    }
    if start < input.len() {
        parts.push(&input[start..]);
    }
    parts
}

pub(crate) fn find_decl_colon(input: &str) -> Option<usize> {
    let bytes = input.as_bytes();
    let mut quote: Option<u8> = None;
    let mut in_comment = false;
    let mut i = 0;
    while i < bytes.len() {
        let b = bytes[i];
        if in_comment {
            if b == b'*' && bytes.get(i + 1) == Some(&b'/') {
                in_comment = false;
                i += 2;
                continue;
            }
            i += 1;
            continue;
        }
        if let Some(q) = quote {
            if b == b'\\' {
                i += 2;
                continue;
            }
            if b == q {
                quote = None;
            }
            i += 1;
            continue;
        }
        if b == b'/' && bytes.get(i + 1) == Some(&b'*') {
            in_comment = true;
            i += 2;
            continue;
        }
        if b == b'"' || b == b'\'' {
            quote = Some(b);
        } else if b == b':' {
            return Some(i);
        }
        i += 1;
    }
    None
}

pub(crate) fn strip_css_comments(input: &str) -> Cow<'_, str> {
    let Some(first) = input.find("/*") else {
        return Cow::Borrowed(input);
    };
    let mut out = String::with_capacity(input.len());
    out.push_str(&input[..first]);
    let mut rest = &input[first + 2..];
    while let Some(end) = rest.find("*/") {
        rest = &rest[end + 2..];
        if let Some(next) = rest.find("/*") {
            out.push_str(&rest[..next]);
            rest = &rest[next + 2..];
        } else {
            out.push_str(rest);
            break;
        }
    }
    Cow::Owned(out)
}

pub(crate) fn escape_xml_attr(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for ch in value.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            _ => out.push(ch),
        }
    }
    out
}

pub(crate) fn contains_ascii_ci(haystack: &str, needle: &[u8]) -> bool {
    if needle.is_empty() {
        return true;
    }
    haystack.as_bytes().windows(needle.len()).any(|w| w.eq_ignore_ascii_case(needle))
}

pub(crate) fn has_var_fn(value: &str) -> bool {
    contains_ascii_ci(value, b"var(")
}

pub(crate) fn has_modern_color_fn(value: &str) -> bool {
    const FNS: &[&[u8]] = &[
        b"oklch(",
        b"oklab(",
        b"lab(",
        b"lch(",
        b"hwb(",
        b"color-mix(",
        b"light-dark(",
        b"color(",
    ];
    FNS.iter().any(|needle| contains_ascii_ci(value, needle))
}

pub(crate) fn kebab_attr_name(name: &str) -> Cow<'_, str> {
    if name.starts_with("--") || !name.bytes().any(|b| b.is_ascii_uppercase()) {
        return Cow::Borrowed(name);
    }
    let mut out = String::with_capacity(name.len() + 2);
    for ch in name.chars() {
        if ch.is_ascii_uppercase() {
            out.push('-');
            out.push(ch.to_ascii_lowercase());
        } else {
            out.push(ch);
        }
    }
    Cow::Owned(out)
}

pub(crate) fn format_hex_rgba(color: Rgba) -> String {
    let rgba = rgba_to_argb(color).rotate_left(8);
    format!("#{rgba:08x}")
}

pub(crate) fn format_css_number(v: f64) -> String {
    if !v.is_finite() {
        return "0".to_owned();
    }
    let normalized = if v == 0.0 { 0.0 } else { v };
    let s = format!("{normalized:.6}");
    let trimmed = s.trim_end_matches('0').trim_end_matches('.');
    if trimmed.is_empty() || trimmed == "-0" {
        "0".to_owned()
    } else {
        trimmed.to_owned()
    }
}

fn is_paint_url(raw: &str) -> bool {
    raw.trim()
        .as_bytes()
        .get(..4)
        .is_some_and(|b| b.eq_ignore_ascii_case(b"url("))
}

fn format_paint_url(raw: &str, fallback_computed: Option<Rgba>, current: Rgba, scheme: ColorScheme) -> String {
    let t = raw.trim();
    let Some(close) = t.find(')') else {
        return t.to_owned();
    };
    let url_part = &t[..=close];
    let rest = t[close + 1..].trim();
    if rest.is_empty() {
        return url_part.to_owned();
    }
    if rest.eq_ignore_ascii_case("none")
        || rest.eq_ignore_ascii_case("currentcolor")
        || rest.eq_ignore_ascii_case("context-fill")
        || rest.eq_ignore_ascii_case("context-stroke")
    {
        return format!("{url_part} {rest}");
    }
    if let Some(c) = fallback_computed.or_else(|| parse_color_with_current(rest, current, scheme)) {
        return format!("{url_part} {}", format_hex_rgba(c));
    }
    t.to_owned()
}

pub(crate) fn resolve_declared_paint(
    raw: &str,
    computed: Option<Rgba>,
    is_fill: bool,
    current: Rgba,
    scheme: ColorScheme,
) -> Option<String> {
    let t = raw.trim();
    if t.is_empty() {
        return None;
    }
    if t.eq_ignore_ascii_case("none") {
        return Some("none".to_owned());
    }
    if t.eq_ignore_ascii_case("currentcolor") {
        return Some("currentColor".to_owned());
    }
    if t.eq_ignore_ascii_case("inherit")
        || t.eq_ignore_ascii_case("unset")
        || t.eq_ignore_ascii_case("revert")
        || t.eq_ignore_ascii_case("revert-layer")
    {
        return Some("inherit".to_owned());
    }
    if t.eq_ignore_ascii_case("initial") {
        return Some(if is_fill { "#000000ff".to_owned() } else { "none".to_owned() });
    }
    if t.eq_ignore_ascii_case("context-fill") || t.eq_ignore_ascii_case("context-stroke") {
        return Some(t.to_ascii_lowercase());
    }
    if is_paint_url(t) {
        return Some(format_paint_url(t, computed, current, scheme));
    }
    if let Some(c) = computed.filter(|_| parse_color_with_current(t, current, scheme).is_some()) {
        return Some(format_hex_rgba(c));
    }
    if let Some(c) = parse_color_with_current(t, current, scheme) {
        return Some(format_hex_rgba(c));
    }
    // Invalid at computed-value time (e.g. var() expanded to an invalid paint token) -> unset/inherit.
    Some("inherit".to_owned())
}

pub(crate) fn resolve_paint_value(
    raw: &str,
    custom: &HashMap<String, String>,
    current: Rgba,
    scheme: ColorScheme,
) -> Option<String> {
    let substituted = if has_var_fn(raw) {
        substitute_vars(raw, custom)?
    } else {
        raw.trim().to_owned()
    };
    let t = substituted.trim();
    if t.is_empty() {
        return None;
    }
    if t.eq_ignore_ascii_case("none") {
        return Some("none".to_owned());
    }
    if t.eq_ignore_ascii_case("currentcolor") {
        return Some("currentColor".to_owned());
    }
    if t.eq_ignore_ascii_case("inherit")
        || t.eq_ignore_ascii_case("context-fill")
        || t.eq_ignore_ascii_case("context-stroke")
    {
        return Some(t.to_ascii_lowercase());
    }
    if is_paint_url(t) {
        return Some(format_paint_url(t, None, current, scheme));
    }
    parse_color_with_current(t, current, scheme).map(format_hex_rgba)
}

pub(crate) fn resolve_color_value(
    raw: &str,
    custom: &HashMap<String, String>,
    current: Rgba,
    scheme: ColorScheme,
) -> Option<String> {
    let substituted = if has_var_fn(raw) {
        substitute_vars(raw, custom)?
    } else {
        raw.trim().to_owned()
    };
    let t = substituted.trim();
    if t.is_empty() {
        return None;
    }
    if t.eq_ignore_ascii_case("currentcolor") {
        return Some("currentColor".to_owned());
    }
    if t.eq_ignore_ascii_case("inherit") {
        return Some("inherit".to_owned());
    }
    parse_color_with_current(t, current, scheme).map(format_hex_rgba)
}

pub(crate) fn resolve_presentation_attr(
    kebab_name: &str,
    raw: &str,
    custom: &HashMap<String, String>,
    current: Rgba,
    scheme: ColorScheme,
) -> Option<String> {
    let has_var = has_var_fn(raw);
    let resolved = match kebab_name {
        "fill" | "stroke" => {
            if !has_var && !has_modern_color_fn(raw) {
                return None;
            }
            resolve_paint_value(raw, custom, current, scheme)?
        }
        "color" | "stop-color" => {
            if !has_var && !has_modern_color_fn(raw) {
                return None;
            }
            resolve_color_value(raw, custom, current, scheme)?
        }
        "fill-opacity"
        | "stroke-opacity"
        | "stop-opacity"
        | "stroke-width"
        | "opacity"
        | "stroke-dasharray"
        | "stroke-dashoffset"
        | "stroke-miterlimit" => {
            if !has_var {
                return None;
            }
            substitute_vars(raw, custom)?
        }
        _ => return None,
    };
    (resolved != raw).then_some(resolved)
}

pub(crate) fn inline_style_declares(raw_style: &str, prop_name: &str) -> bool {
    for decl in split_css_decls(raw_style) {
        let trimmed = decl.trim();
        if let Some(colon) = find_decl_colon(trimmed) {
            let prop = strip_css_comments(&trimmed[..colon]);
            if prop.trim().eq_ignore_ascii_case(prop_name) {
                return true;
            }
        }
    }
    false
}

fn split_important(raw: &str) -> (&str, bool) {
    let trimmed = raw.trim_end();
    let bytes = trimmed.as_bytes();
    if bytes.len() >= 10 && bytes[bytes.len() - 9..].eq_ignore_ascii_case(b"important") {
        let before = trimmed[..bytes.len() - 9].trim_end();
        if let Some(val) = before.strip_suffix('!') {
            return (val.trim_end(), true);
        }
    }
    (trimmed, false)
}

pub(crate) fn rewrite_inline_style(
    raw_style: &str,
    overrides: &[(&str, String)],
    custom: &HashMap<String, String>,
    current: Rgba,
    scheme: ColorScheme,
) -> Option<String> {
    if overrides.is_empty() && !has_var_fn(raw_style) && !has_modern_color_fn(raw_style) {
        return None;
    }
    let mut kept: Vec<String> = Vec::new();
    let mut override_important = vec![false; overrides.len()];
    let mut changed = !overrides.is_empty();
    for decl in split_css_decls(raw_style) {
        let trimmed = decl.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Some(colon) = find_decl_colon(trimmed) {
            let prop_clean = strip_css_comments(&trimmed[..colon]);
            let prop = prop_clean.trim();
            let val_clean = strip_css_comments(&trimmed[colon + 1..]);
            let (val_body, important) = split_important(val_clean.trim());
            if let Some(idx) = overrides.iter().position(|(name, _)| prop.eq_ignore_ascii_case(name)) {
                if important {
                    override_important[idx] = true;
                }
                changed = true;
                continue;
            }
            let lower = prop.to_ascii_lowercase();
            if let Some(resolved) = resolve_presentation_attr(&lower, val_body, custom, current, scheme) {
                changed = true;
                if important {
                    kept.push(format!("{prop}:{resolved} !important"));
                } else {
                    kept.push(format!("{prop}:{resolved}"));
                }
                continue;
            }
        }
        kept.push(trimmed.to_owned());
    }
    for (idx, (name, val)) in overrides.iter().enumerate() {
        if override_important[idx] {
            kept.push(format!("{name}:{val} !important"));
        } else {
            kept.push(format!("{name}:{val}"));
        }
    }
    if !changed {
        return None;
    }
    let joined = kept.join(";");
    (joined != raw_style).then(|| escape_xml_attr(&joined))
}

pub(crate) fn apply_xml_edits(xml: &str, edits: &mut [(Range<usize>, Option<String>)]) -> Option<String> {
    if edits.is_empty() {
        return None;
    }
    edits.sort_by_key(|(r, _)| (r.start, r.end));
    let mut out = String::with_capacity(xml.len() + 64);
    let mut cursor = 0;
    for (range, replacement) in edits.iter() {
        debug_assert!(range.start >= cursor, "overlapping XML edits at {cursor}..{}", range.start);
        out.push_str(&xml[cursor..range.start]);
        if let Some(rep) = replacement {
            out.push_str(rep);
        }
        cursor = range.end;
    }
    out.push_str(&xml[cursor..]);
    Some(out)
}

/// Removes `opacity` from the root `<svg>` start tag (presentation `opacity` attribute and any
/// `opacity` declaration in its inline `style` attribute), leaving descendants and nested `<svg>`
/// elements untouched. Prevents double opacity multiplication when the native `<svg>` host view
/// already composites the SVG at the node's CSS/inline opacity.
pub(crate) fn strip_root_svg_opacity(xml: &str) -> Option<String> {
    if !contains_ascii_ci(xml, b"opacity") {
        return None;
    }
    let doc = Document::parse(xml).ok()?;
    let svg = doc.root_element();
    if !svg.tag_name().name().eq_ignore_ascii_case("svg") {
        return None;
    }

    let remove_range = |range: Range<usize>| {
        let start = if range.start > 0 && xml.as_bytes()[range.start - 1].is_ascii_whitespace() {
            range.start - 1
        } else {
            range.start
        };
        start..range.end
    };

    let mut edits: Vec<(Range<usize>, Option<String>)> = Vec::new();
    if let Some(attr) = svg.attribute_node("opacity") {
        edits.push((remove_range(attr.range()), None));
    }
    if let Some(style_attr) = svg.attribute_node("style") {
        let decoded = style_attr.value();
        let mut kept: Vec<&str> = Vec::new();
        let mut removed_any = false;
        for decl in split_css_decls(decoded) {
            let trimmed = decl.trim();
            if trimmed.is_empty() {
                continue;
            }
            if let Some(colon) = find_decl_colon(trimmed) {
                let prop = strip_css_comments(&trimmed[..colon]);
                if prop.trim().eq_ignore_ascii_case("opacity") {
                    removed_any = true;
                    continue;
                }
            }
            kept.push(trimmed);
        }
        if removed_any {
            if kept.is_empty() {
                edits.push((remove_range(style_attr.range()), None));
            } else {
                edits.push((style_attr.range_value(), Some(escape_xml_attr(&kept.join(";")))));
            }
        }
    }

    apply_xml_edits(xml, &mut edits)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strip_root_svg_opacity_handles_root_only_and_preserves_descendants() {
        assert_eq!(
            strip_root_svg_opacity(r#"<svg style="opacity:0.5"><rect width="10" height="10" fill="red"/></svg>"#),
            Some(r#"<svg><rect width="10" height="10" fill="red"/></svg>"#.to_owned())
        );
        assert_eq!(
            strip_root_svg_opacity(
                r#"<svg opacity="0.2" style="color:red; OPACITY: 0.5; fill-opacity:0.8"><rect style="opacity:0.5"/><svg style="opacity:0.4"/></svg>"#
            ),
            Some(r#"<svg style="color:red;fill-opacity:0.8"><rect style="opacity:0.5"/><svg style="opacity:0.4"/></svg>"#.to_owned())
        );
        assert_eq!(
            strip_root_svg_opacity(r#"<svg style="font-family:&quot;Inter&quot;;opacity:0.5"/>"#),
            Some(r#"<svg style="font-family:&quot;Inter&quot;"/>"#.to_owned())
        );
        assert_eq!(
            strip_root_svg_opacity(r#"<svg fill-opacity="0.5" style="--opacity:0.5;stroke-opacity:0.5"><rect opacity="0.5"/></svg>"#),
            None
        );
        assert_eq!(
            strip_root_svg_opacity(r#"<svg style="/* don't */ opacity: 0.5; color: red"/>"#),
            Some(r#"<svg style="color: red"/>"#.to_owned())
        );
        assert_eq!(
            strip_root_svg_opacity(r#"<svg style="/* a:b */ opacity: 0.5"/>"#),
            Some(r#"<svg/>"#.to_owned())
        );
        assert_eq!(
            strip_root_svg_opacity(r#"<svg style="background: url(data:text/plain;opacity:1)"/>"#),
            None
        );
        assert_eq!(
            strip_root_svg_opacity(r#"<svg style="background: url(data:text/plain;opacity:1); opacity: 0.5"/>"#),
            Some(r#"<svg style="background: url(data:text/plain;opacity:1)"/>"#.to_owned())
        );
        assert_eq!(
            strip_root_svg_opacity(r#"<svg style="content: 'it\'s; opacity: 0.5'; opacity: 0.5"/>"#),
            Some(r#"<svg style="content: &apos;it\&apos;s; opacity: 0.5&apos;"/>"#.to_owned())
        );
    }

    #[test]
    fn resolves_paint_vars_urls_modern_colors_and_inline_style_overrides() {
        let mut vars = HashMap::new();
        vars.insert("--brand".to_owned(), "#2563eb".to_owned());
        vars.insert("--grad".to_owned(), "url(#g)".to_owned());
        vars.insert("--adaptive".to_owned(), "light-dark(#2563eb, #60a5fa)".to_owned());
        vars.insert("--mixed".to_owned(), "color-mix(in oklab, currentColor 50%, transparent)".to_owned());

        assert_eq!(
            resolve_presentation_attr("fill", "var(--brand)", &vars, Rgba::BLACK, ColorScheme::Light),
            Some("#2563ebff".to_owned())
        );
        assert_eq!(
            resolve_presentation_attr("fill", "var(--grad)", &vars, Rgba::BLACK, ColorScheme::Light),
            Some("url(#g)".to_owned())
        );
        assert_eq!(
            resolve_presentation_attr("fill", "var(--adaptive)", &vars, Rgba::BLACK, ColorScheme::Dark),
            Some("#60a5faff".to_owned())
        );
        assert_eq!(
            resolve_presentation_attr("fill", "var(--mixed)", &vars, Rgba::from_u8(255.0, 0.0, 0.0, 1.0), ColorScheme::Light),
            Some("#ff000080".to_owned())
        );
        assert_eq!(
            resolve_presentation_attr("fill", "var(--missing)", &vars, Rgba::BLACK, ColorScheme::Light),
            None
        );
        assert_eq!(
            resolve_presentation_attr("fill", "var(--missing, #10b981)", &vars, Rgba::BLACK, ColorScheme::Light),
            Some("#10b981ff".to_owned())
        );
        assert_eq!(
            resolve_declared_paint("url(#g)", None, true, Rgba::BLACK, ColorScheme::Light),
            Some("url(#g)".to_owned())
        );
        assert_eq!(
            resolve_declared_paint("none", None, true, Rgba::BLACK, ColorScheme::Light),
            Some("none".to_owned())
        );
        assert_eq!(
            resolve_declared_paint("currentColor", Some(Rgba::BLACK), true, Rgba::BLACK, ColorScheme::Light),
            Some("currentColor".to_owned())
        );
        assert_eq!(
            rewrite_inline_style(
                "fill: var(--brand); stop-color: var(--brand); fill-rule: evenodd",
                &[("fill", "#10b981ff".to_owned())],
                &vars,
                Rgba::BLACK,
                ColorScheme::Light,
            ),
            Some("stop-color:#2563ebff;fill-rule: evenodd;fill:#10b981ff".to_owned())
        );
        assert_eq!(
            rewrite_inline_style(
                "fill: var(--brand) !important; fill-rule: evenodd",
                &[("fill", "#2563ebff".to_owned())],
                &vars,
                Rgba::BLACK,
                ColorScheme::Light,
            ),
            Some("fill-rule: evenodd;fill:#2563ebff !important".to_owned())
        );
        assert_eq!(format_css_number(2.0), "2");
        assert_eq!(format_css_number(0.5), "0.5");
        assert_eq!(format_css_number(-0.0), "0");
    }

    #[test]
    fn handles_non_ascii_utf8_values_without_char_boundary_panics() {
        let mut vars = HashMap::new();
        vars.insert("--brand".to_owned(), "#2563eb".to_owned());
        vars.insert("--bad-ko".to_owned(), "가나".to_owned());
        vars.insert("--url-ko".to_owned(), "url(#아이콘)".to_owned());

        // `is_paint_url` on 6-byte Korean string where byte offset 4 is mid-character
        assert_eq!(
            resolve_declared_paint("가나", None, true, Rgba::BLACK, ColorScheme::Light),
            Some("inherit".to_owned())
        );
        assert_eq!(
            resolve_declared_paint("url(#아이콘)", None, true, Rgba::BLACK, ColorScheme::Light),
            Some("url(#아이콘)".to_owned())
        );
        assert_eq!(
            resolve_presentation_attr("fill", "var(--bad-ko)", &vars, Rgba::BLACK, ColorScheme::Light),
            None
        );
        assert_eq!(
            resolve_presentation_attr("fill", "var(--url-ko)", &vars, Rgba::BLACK, ColorScheme::Light),
            Some("url(#아이콘)".to_owned())
        );

        // `split_important` on Korean font-family / url values where len - 9 lands mid-character
        assert_eq!(
            rewrite_inline_style(
                "font-family:'노토산스';fill:var(--brand)",
                &[("fill", "#2563ebff".to_owned())],
                &vars,
                Rgba::BLACK,
                ColorScheme::Light,
            ),
            Some("font-family:&apos;노토산스&apos;;fill:#2563ebff".to_owned())
        );
        assert_eq!(
            rewrite_inline_style(
                "fill: url(#아이콘)",
                &[("fill", "url(#아이콘)".to_owned())],
                &vars,
                Rgba::BLACK,
                ColorScheme::Light,
            ),
            Some("fill:url(#아이콘)".to_owned())
        );
    }
}
