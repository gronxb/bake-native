//! Value validation for SVG presentation properties (`SVG_PROPERTIES`) matching `bake-svg`.

use crate::colors::{self, ColorSpec};
use crate::properties;
use crate::support;
use crate::text;

/// Length units `bake-svg::renderer::style::length_em` resolves without approximation.
/// (`ex` is approximated as `0.5em` and rejected with `css-unit` via [`support::is_bad_unit`].)
const SVG_LENGTH_UNITS: [&str; 11] = ["", "px", "%", "pt", "pc", "em", "rem", "in", "cm", "mm", "q"];

enum LengthCheck {
    Ok,
    BadUnit(String),
    Invalid,
}

fn check_svg_length(tok: &str, non_negative: bool) -> LengthCheck {
    let Some((v, unit)) = text::dimension(tok) else {
        return LengthCheck::Invalid;
    };
    if !v.is_finite() || (non_negative && v < 0.0) {
        return LengthCheck::Invalid;
    }
    if SVG_LENGTH_UNITS.contains(&unit.as_str()) {
        LengthCheck::Ok
    } else if support::is_bad_unit(&unit) {
        LengthCheck::BadUnit(unit)
    } else {
        LengthCheck::Invalid
    }
}

fn parse_svg_opacity(t: &str) -> bool {
    if let Some(p) = t.strip_suffix('%') {
        return text::number(p).is_some_and(f64::is_finite);
    }
    text::number(t).is_some_and(f64::is_finite)
}

/// Parses a local SVG paint server `url(#id)` with optional `none`, `context-*`, or color
/// fallback, matching `bake-svg::renderer::style::parse_paint_spec`.
///
/// Returns `None` when the URL is malformed, empty, references an external resource (not `#id`),
/// or has an invalid fallback.
pub(crate) fn parse_paint_url(value: &str) -> Option<Option<ColorSpec>> {
    let trimmed = text::trim(value);
    if trimmed.len() < 5 || !trimmed[..4].eq_ignore_ascii_case("url(") {
        return None;
    }
    let close = text::matching_paren(trimmed.as_bytes(), 3)?;
    let inner = text::trim(&trimmed[4..close]);
    let target = if (inner.starts_with('"') && inner.ends_with('"') && inner.len() >= 2)
        || (inner.starts_with('\'') && inner.ends_with('\'') && inner.len() >= 2)
    {
        let unquoted = &inner[1..inner.len() - 1];
        if unquoted.bytes().any(|b| b == inner.as_bytes()[0]) {
            return None;
        }
        unquoted
    } else if inner.bytes().any(|b| text::is_ws(b) || matches!(b, b'"' | b'\'' | b'(' | b')')) {
        return None;
    } else {
        inner
    };
    let id = target.strip_prefix('#')?;
    if id.is_empty() || id.bytes().any(text::is_ws) {
        return None;
    }
    let rest = text::trim(&trimmed[close + 1..]);
    if rest.is_empty() {
        return Some(None);
    }
    let rest_lower = text::lower(rest);
    if rest_lower == "none" || rest_lower == "context-fill" || rest_lower == "context-stroke" {
        return Some(None);
    }
    colors::parse(rest).map(Some)
}

/// Validates a declaration of one of the SVG-only presentation properties (those not in [`crate::properties::Prop`]).
pub(crate) fn check_property(name: &str, value: &str) -> Option<(&'static str, String)> {
    let trimmed = text::trim(value);
    let t = text::lower(trimmed);
    if properties::wide(&t).is_some() {
        return None;
    }
    let decl = || format!("`{name}: {trimmed}`");
    if trimmed.is_empty() {
        return Some(("css-value", decl()));
    }
    match name {
        "clip-rule" | "fill-rule" => {
            if matches!(t.as_str(), "nonzero" | "evenodd") { None } else { Some(("css-value", decl())) }
        }
        "dominant-baseline" => {
            if matches!(
                t.as_str(),
                "auto"
                    | "alphabetic"
                    | "middle"
                    | "central"
                    | "hanging"
                    | "text-before-edge"
                    | "text-top"
                    | "text-after-edge"
                    | "text-bottom"
                    | "ideographic"
                    | "mathematical"
            ) {
                None
            } else {
                Some(("css-value", decl()))
            }
        }
        "mask-type" => {
            if matches!(t.as_str(), "luminance" | "alpha") { None } else { Some(("css-value", decl())) }
        }
        "stroke-linecap" => {
            if matches!(t.as_str(), "butt" | "round" | "square") { None } else { Some(("css-value", decl())) }
        }
        "stroke-linejoin" => {
            if matches!(t.as_str(), "miter" | "miter-clip" | "round" | "bevel") { None } else { Some(("css-value", decl())) }
        }
        "text-anchor" => {
            if matches!(t.as_str(), "start" | "middle" | "end") { None } else { Some(("css-value", decl())) }
        }
        "stroke-miterlimit" => {
            if text::number(&t).is_some_and(|n| n.is_finite() && n >= 1.0) { None } else { Some(("css-value", decl())) }
        }
        "stop-opacity" => {
            if parse_svg_opacity(&t) { None } else { Some(("css-value", decl())) }
        }
        "stop-color" => check_stop_color(trimmed, &t, &decl),
        "stroke-dasharray" => check_dasharray(trimmed, &t, &decl),
        "stroke-dashoffset" => check_dashoffset(trimmed, &decl),
        _ => None,
    }
}

fn check_stop_color(trimmed: &str, t: &str, decl: &dyn Fn() -> String) -> Option<(&'static str, String)> {
    if t.contains("display-p3") {
        return Some(("css-color-p3", decl()));
    }
    // `bake-svg` parses `transparent`, `currentColor`, `#hex`, the 148 CSS named colors, and `rgb`/`rgba`/`hsl`/`hsla`.
    if let Some((fn_name, _)) = text::function(t)
        && !matches!(fn_name.as_str(), "rgb" | "rgba" | "hsl" | "hsla")
    {
        return Some(("css-value", decl()));
    }
    match colors::parse(trimmed) {
        Some(ColorSpec::Rgba(_) | ColorSpec::CurrentColor) => None,
        _ => Some(("css-value", decl())),
    }
}

fn check_dasharray(trimmed: &str, t: &str, decl: &dyn Fn() -> String) -> Option<(&'static str, String)> {
    if t == "none" {
        return None;
    }
    let b = trimmed.as_bytes();
    let mut i = 0;
    let mut count = 0usize;
    let mut need_item = false;
    let mut first_bad_unit: Option<String> = None;
    while i < b.len() {
        while i < b.len() && text::is_ws(b[i]) {
            i += 1;
        }
        if i >= b.len() {
            break;
        }
        if b[i] == b',' {
            if count == 0 || need_item {
                return Some(("css-value", decl()));
            }
            need_item = true;
            i += 1;
            continue;
        }
        let start = i;
        while i < b.len() && !text::is_ws(b[i]) && b[i] != b',' {
            i += 1;
        }
        let tok = &trimmed[start..i];
        match check_svg_length(tok, true) {
            LengthCheck::Ok => {}
            LengthCheck::BadUnit(unit) => {
                if first_bad_unit.is_none() {
                    first_bad_unit = Some(unit);
                }
            }
            LengthCheck::Invalid => return Some(("css-value", decl())),
        }
        count += 1;
        need_item = false;
    }
    if count == 0 || need_item {
        return Some(("css-value", decl()));
    }
    if let Some(unit) = first_bad_unit {
        return Some(("css-unit", format!("the unit `{unit}` (in {})", decl())));
    }
    None
}

fn check_dashoffset(trimmed: &str, decl: &dyn Fn() -> String) -> Option<(&'static str, String)> {
    match check_svg_length(trimmed, false) {
        LengthCheck::Ok => None,
        LengthCheck::BadUnit(unit) => Some(("css-unit", format!("the unit `{unit}` (in {})", decl()))),
        LengthCheck::Invalid => Some(("css-value", decl())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paint_url_accepts_local_fragments_and_rejects_external_or_malformed() {
        assert_eq!(parse_paint_url("url(#grad)"), Some(None));
        assert_eq!(parse_paint_url("URL('#grad-1')"), Some(None));
        assert_eq!(parse_paint_url(r##"url("#grad_2") none"##), Some(None));
        assert!(matches!(parse_paint_url("url(#grad) red"), Some(Some(ColorSpec::Rgba(_)))));
        assert!(matches!(parse_paint_url("url(#grad) currentColor"), Some(Some(ColorSpec::CurrentColor))));
        assert_eq!(parse_paint_url("url(#grad) context-fill"), Some(None));

        for bad in [
            "url(https://example.com/defs.svg#grad)",
            r#"url("https://example.com/defs.svg#grad")"#,
            "url(other.svg#grad)",
            "url(data:image/svg+xml;base64,AA==)",
            "url(#)",
            "url('')",
            "url()",
            "url(#grad",
            r#"url('#grad")"#,
            "url(#a b)",
            "url(#grad) bogus",
            "url(#grad) red blue",
            "url(#grad) url(#other)",
            "url(#grad) inherit",
        ] {
            assert_eq!(parse_paint_url(bad), None, "expected {bad:?} to be rejected");
        }
    }

    #[test]
    fn check_property_validates_svg_only_properties() {
        assert_eq!(check_property("clip-rule", "evenodd"), None);
        assert_eq!(check_property("clip-rule", "bogus").map(|(id, _)| id), Some("css-value"));
        assert_eq!(check_property("stroke-dasharray", "4, 2, 1"), None);
        assert_eq!(check_property("stroke-dasharray", "4,,2").map(|(id, _)| id), Some("css-value"));
        assert_eq!(check_property("stroke-dasharray", "2ex 2px").map(|(id, _)| id), Some("css-unit"));
        assert_eq!(check_property("stroke-dashoffset", "-4.5px"), None);
        assert_eq!(check_property("stroke-dashoffset", "2ch").map(|(id, _)| id), Some("css-unit"));
        assert_eq!(check_property("stroke-miterlimit", "1"), None);
        assert_eq!(check_property("stroke-miterlimit", "0.5").map(|(id, _)| id), Some("css-value"));
        assert_eq!(check_property("stop-color", "color(display-p3 1 0 0)").map(|(id, _)| id), Some("css-color-p3"));
    }
}
