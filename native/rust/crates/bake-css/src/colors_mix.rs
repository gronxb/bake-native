//! CSS Color 5 `color-mix()` subset that resolves dynamically against `currentcolor`.
//!
//! Specifically supports `color-mix(in <color-space>, currentcolor [<p>%], transparent [<p>%])`
//! (and operands in reversed order). Because `transparent` has zero alpha and powerless components,
//! mixing any color with `transparent` in any CSS Color 5 color space preserves the RGB channels
//! identically and multiplies only the alpha channel by the normalized `currentcolor` weight.

use crate::text;

const RECT_SPACES: &[&str] = &[
    "srgb",
    "srgb-linear",
    "display-p3",
    "a98-rgb",
    "prophoto-rgb",
    "rec2020",
    "lab",
    "oklab",
    "xyz",
    "xyz-d50",
    "xyz-d65",
];

const POLAR_SPACES: &[&str] = &["hsl", "hwb", "lch", "oklch"];

fn is_valid_interpolation_method(raw: &str) -> bool {
    let words = text::split_spaces(raw);
    if words.len() < 2 || words[0] != "in" {
        return false;
    }
    let space = words[1];
    if RECT_SPACES.contains(&space) {
        return words.len() == 2;
    }
    if POLAR_SPACES.contains(&space) {
        return words.len() == 2
            || (words.len() == 4
                && matches!(words[2], "shorter" | "longer" | "increasing" | "decreasing")
                && words[3] == "hue");
    }
    false
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum MixToken {
    CurrentColor,
    Transparent,
}

fn parse_operand(raw: &str) -> Option<(MixToken, Option<f64>)> {
    let words = text::split_spaces(raw);
    if words.is_empty() || words.len() > 2 {
        return None;
    }
    let parse_pct = |s: &str| -> Option<f64> {
        let num = s.strip_suffix('%')?;
        let v = text::number(num)?;
        if (0.0..=100.0).contains(&v) { Some(v) } else { None }
    };
    let parse_kw = |s: &str| -> Option<MixToken> {
        match s {
            "currentcolor" => Some(MixToken::CurrentColor),
            "transparent" => Some(MixToken::Transparent),
            _ => None,
        }
    };
    if words.len() == 1 {
        return Some((parse_kw(words[0])?, None));
    }
    if let Some(kw) = parse_kw(words[0]) {
        return Some((kw, Some(parse_pct(words[1])?)));
    }
    if let Some(kw) = parse_kw(words[1]) {
        return Some((kw, Some(parse_pct(words[0])?)));
    }
    None
}

/// Parses `color-mix(in <space>, currentcolor [<p1>%], transparent [<p2>%])` (in either order)
/// and returns the resulting alpha multiplier for `currentcolor` in `[0.0, 1.0]`.
/// Returns `None` for any other `color-mix()` expression so it remains fail-closed unless lowered.
pub(crate) fn parse_currentcolor_transparent_mix(args: &str) -> Option<f64> {
    let parts = text::split_top_level(args, b',');
    if parts.len() != 3 {
        return None;
    }
    if !is_valid_interpolation_method(text::trim(&parts[0])) {
        return None;
    }
    let (tok1, p1_opt) = parse_operand(text::trim(&parts[1]))?;
    let (tok2, p2_opt) = parse_operand(text::trim(&parts[2]))?;
    if tok1 == tok2 {
        return None;
    }
    // CSS Color 5 §2.2 percentage normalization.
    let (p1, p2) = match (p1_opt, p2_opt) {
        (None, None) => (50.0, 50.0),
        (Some(a), None) => (a, 100.0 - a),
        (None, Some(b)) => (100.0 - b, b),
        (Some(a), Some(b)) => (a, b),
    };
    let sum = p1 + p2;
    if sum <= 0.0 {
        return None;
    }
    let p_current = if tok1 == MixToken::CurrentColor { p1 } else { p2 };
    let factor = if sum > 100.0 { p_current / sum } else { p_current / 100.0 };
    Some(factor.clamp(0.0, 1.0))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_tailwind_preflight_placeholder_mix() {
        let f = parse_currentcolor_transparent_mix("in oklab, currentcolor 50%, transparent").unwrap();
        assert!((f - 0.5).abs() < 1e-9);
    }

    #[test]
    fn normalizes_percentages_per_css_color_5() {
        // Default 50/50.
        assert!((parse_currentcolor_transparent_mix("in srgb, currentcolor, transparent").unwrap() - 0.5).abs() < 1e-9);
        // Reversed operand order and leading percentage.
        assert!((parse_currentcolor_transparent_mix("in oklch shorter hue, transparent 20%, currentcolor").unwrap() - 0.8).abs() < 1e-9);
        assert!((parse_currentcolor_transparent_mix("in lab, 30% currentcolor, transparent").unwrap() - 0.3).abs() < 1e-9);
        // Sum < 100%: alpha multiplier scales p1' = p1 / sum by sum / 100 -> p1 / 100.
        assert!((parse_currentcolor_transparent_mix("in srgb, currentcolor 20%, transparent 20%").unwrap() - 0.2).abs() < 1e-9);
        // Sum > 100%: normalized p1 / (p1 + p2), alpha multiplier = 1.
        assert!((parse_currentcolor_transparent_mix("in oklab, currentcolor 60%, transparent 60%").unwrap() - 0.5).abs() < 1e-9);
        // Zero currentcolor weight with non-zero transparent weight.
        assert!((parse_currentcolor_transparent_mix("in srgb, currentcolor 0%, transparent 100%").unwrap() - 0.0).abs() < 1e-9);
    }

    #[test]
    fn rejects_invalid_or_non_transparent_mixes() {
        for bad in [
            "in oklab, currentcolor 50%, red",
            "in oklab, currentcolor 50%, currentcolor 50%",
            "in oklab, transparent 50%, transparent 50%",
            "in oklab, currentcolor 0%, transparent 0%",
            "in oklab, currentcolor -10%, transparent",
            "in oklab, currentcolor 110%, transparent",
            "in bogus, currentcolor 50%, transparent",
            "in srgb shorter hue, currentcolor 50%, transparent",
            "in oklab, currentcolor 50%",
        ] {
            assert_eq!(parse_currentcolor_transparent_mix(bad), None, "{bad}");
        }
    }
}
