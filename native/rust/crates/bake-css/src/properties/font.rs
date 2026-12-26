//! Font property parsers (`font-family`, `font-size`, `font-weight`) and keyword scaling.

use cssparser::{Parser, Token};

use crate::lengths::{self, LenSpec, Lin, NON_NEG, parse_number};
use crate::text;

use super::spec::{FontSizeSpec, Spec, WeightSpec};

/// The keyword factors of [`font_size_keyword`] (sizes at a 16px default), xx-small to
/// xxx-large.
const KEYWORD_FACTORS: [f64; 8] = [9.0 / 16.0, 10.0 / 16.0, 13.0 / 16.0, 1.0, 18.0 / 16.0, 24.0 / 16.0, 2.0, 3.0];

/// Chromium's keyword factors for a default font size outside its 9 to 16px table, xx-small to
/// xxx-large (`FontSizeFunctions::FontSizeForKeyword`).
const KEYWORD_SCALE: [f64; 8] = [0.60, 0.75, 0.89, 1.0, 1.2, 1.5, 2.0, 3.0];

/// The used size of a font-size keyword (`factor` from [`font_size_keyword`]) when `medium` is
/// the default font size (16px, or 13px for monospace, times the system text size). At 9 to 16px
/// the keyword's factor at 16px (Chromium's table row for 16px; the table's other rows are not
/// modeled). Above or below it, as Chromium: the keyword's scale factor of the default size, at
/// least 6px (its minimum logical font size). A factor derived from a keyword (`larger`, `em` of
/// a keyword size) is not a keyword: `factor * medium`.
pub(crate) fn keyword_font_size(factor: f64, medium: f64) -> f64 {
    match KEYWORD_FACTORS.iter().position(|&f| f == factor) {
        Some(k) if !(9.0..=16.0).contains(&medium) => (KEYWORD_SCALE[k] * medium).max(6.0),
        _ => factor * medium,
    }
}

/// The factor of `medium` that a size keeps when it is `relative` times its parent's size (`1.2em`,
/// `120%`). None when the size is absolute (`relative` is None) or the parent's size is.
pub fn inherited_keyword_factor(parent: Option<f64>, relative: Option<f64>) -> Option<f64> {
    Some(parent? * relative?)
}

/// An inline `font-size` that the host keeps as a number and a unit, not as text.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum InlineFontSize {
    Px(f64),
    /// Times the parent's size; a percentage is a hundredth of it.
    Em(f64),
    Rem(f64),
    Vw(f64),
    Vh(f64),
}

impl InlineFontSize {
    pub(crate) fn spec(self) -> Spec {
        let lin = match self {
            InlineFontSize::Px(px) => Lin { px, ..Lin::default() },
            InlineFontSize::Em(em) => Lin { em, ..Lin::default() },
            InlineFontSize::Rem(rem) => Lin { rem, ..Lin::default() },
            InlineFontSize::Vw(vw) => Lin { vw, ..Lin::default() },
            InlineFontSize::Vh(vh) => Lin { vh, ..Lin::default() },
        };
        Spec::FontSize(FontSizeSpec::Len(LenSpec::Lin(lin)))
    }

    /// Equal for equal sizes, for the key of the shared styles.
    pub(crate) fn key(self) -> (u8, u64) {
        match self {
            InlineFontSize::Px(v) => (0, v.to_bits()),
            InlineFontSize::Em(v) => (1, v.to_bits()),
            InlineFontSize::Rem(v) => (2, v.to_bits()),
            InlineFontSize::Vw(v) => (3, v.to_bits()),
            InlineFontSize::Vh(v) => (4, v.to_bits()),
        }
    }
}

fn font_size_keyword(t: &str) -> Option<f64> {
    Some(match t {
        "xx-small" => 9.0 / 16.0,
        "x-small" => 10.0 / 16.0,
        "small" => 13.0 / 16.0,
        "medium" => 1.0,
        "large" => 18.0 / 16.0,
        "x-large" => 24.0 / 16.0,
        "xx-large" => 2.0,
        "xxx-large" => 3.0,
        "-webkit-xxx-large" => 3.0,
        _ => return None,
    })
}

/// Whether `lower` is the name of a generic family (CSS Fonts 4 §2.1.3), in lower case.
pub fn is_generic_family(lower: &str) -> bool {
    matches!(
        lower,
        "serif"
            | "sans-serif"
            | "cursive"
            | "fantasy"
            | "monospace"
            | "system-ui"
            | "ui-serif"
            | "ui-sans-serif"
            | "ui-monospace"
            | "ui-rounded"
            | "math"
            | "emoji"
            | "fangsong"
    )
}

fn is_forbidden_family_ident(lower: &str) -> bool {
    matches!(lower, "initial" | "inherit" | "unset" | "revert" | "revert-layer" | "revert-rule" | "default")
}

pub(crate) fn font_family(value: &str) -> Option<Vec<String>> {
    let mut out: Vec<String> = Vec::new();
    for part in text::split_top_level(value, b',') {
        if part.is_empty() {
            return None;
        }
        let mut parser = Parser::new(&part);
        let first = parser.next().ok()?;
        match first {
            Token::QuotedString(s) => {
                let s = s.as_ref().to_owned();
                if !parser.is_exhausted() {
                    return None;
                }
                out.push(s);
            }
            Token::Ident(first_id) => {
                let first_str = first_id.as_ref().to_owned();
                let first_lower = first_str.to_ascii_lowercase();
                if is_generic_family(&first_lower) {
                    if !parser.is_exhausted() {
                        return None;
                    }
                    out.push(first_str);
                    continue;
                }
                let mut words = vec![first_str];
                while !parser.is_exhausted() {
                    match parser.next().ok()? {
                        Token::Ident(id) => words.push(id.as_ref().to_owned()),
                        _ => return None,
                    }
                }
                if words.len() == 1 && is_forbidden_family_ident(&first_lower) {
                    return None;
                }
                out.push(words.join(" "));
            }
            _ => return None,
        }
    }
    if out.is_empty() { None } else { Some(out) }
}

pub(crate) fn font_size(value: &str) -> Option<FontSizeSpec> {
    let t = text::lower(value);
    if let Some(k) = font_size_keyword(&t) {
        return Some(FontSizeSpec::Keyword(k));
    }
    if t == "larger" {
        return Some(FontSizeSpec::Larger);
    }
    if t == "smaller" {
        return Some(FontSizeSpec::Smaller);
    }
    lengths::spec(value, NON_NEG).map(FontSizeSpec::Len)
}

pub(super) fn font_weight(t: &str) -> Option<WeightSpec> {
    match t {
        "normal" => Some(WeightSpec::Value(400)),
        "bold" => Some(WeightSpec::Value(700)),
        "bolder" => Some(WeightSpec::Bolder),
        "lighter" => Some(WeightSpec::Lighter),
        _ => {
            let n = parse_number(t)?;
            if !(1.0..=1000.0).contains(&n) {
                return None;
            }
            Some(WeightSpec::Value(n.round() as i64))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_size_keeps_the_keyword_factor_only_when_it_and_its_parent_are_relative() {
        assert_eq!(inherited_keyword_factor(Some(1.25), Some(1.2)), Some(1.5));
        assert_eq!(inherited_keyword_factor(Some(1.25), None), None);
        assert_eq!(inherited_keyword_factor(None, Some(1.2)), None);
    }

    #[test]
    fn keyword_font_size_switches_table_outside_9_to_16() {
        assert_eq!(keyword_font_size(9.0 / 16.0, 16.0), 9.0);
        // Outside 9..=16 uses Chromium scale factors with 6px floor.
        assert!((keyword_font_size(9.0 / 16.0, 20.0) - 12.0).abs() < 1e-9);
        assert_eq!(keyword_font_size(9.0 / 16.0, 8.0), 6.0);
        // Derived non-keyword factor multiplies directly.
        assert!((keyword_font_size(1.35, 20.0) - 27.0).abs() < 1e-9);
    }

    #[test]
    fn font_family_and_weight_parsing_edges() {
        assert_eq!(
            font_family(r#""Helvetica Neue", Times New Roman, sans-serif"#),
            Some(vec!["Helvetica Neue".into(), "Times New Roman".into(), "sans-serif".into()])
        );
        assert_eq!(font_family("123font"), None);
        assert_eq!(font_family("Arial, "), None);

        assert_eq!(font_weight("normal"), Some(WeightSpec::Value(400)));
        assert_eq!(font_weight("bold"), Some(WeightSpec::Value(700)));
        assert_eq!(font_weight("bolder"), Some(WeightSpec::Bolder));
        assert_eq!(font_weight("lighter"), Some(WeightSpec::Lighter));
        assert_eq!(font_weight("550.6"), Some(WeightSpec::Value(551)));
        assert_eq!(font_weight("0.5"), None);
        assert_eq!(font_weight("1001"), None);
    }
}
