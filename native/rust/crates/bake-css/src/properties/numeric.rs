//! CSS `font-variant-numeric` bitflags, strict CSS Fonts 4 parser, and OpenType tag helpers.

use crate::text;

/// Computed `font-variant-numeric` flags (`0` == `normal`).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub struct FontVariantNumeric(u8);

impl FontVariantNumeric {
    pub const NORMAL: Self = Self(0);
    pub const LINING_NUMS: Self = Self(1 << 0);
    pub const OLDSTYLE_NUMS: Self = Self(1 << 1);
    pub const PROPORTIONAL_NUMS: Self = Self(1 << 2);
    pub const TABULAR_NUMS: Self = Self(1 << 3);
    pub const SLASHED_ZERO: Self = Self(1 << 4);
    pub const ORDINAL: Self = Self(1 << 5);
    pub const DIAGONAL_FRACTIONS: Self = Self(1 << 6);
    pub const STACKED_FRACTIONS: Self = Self(1 << 7);

    /// Bitmask of values implemented across all native hosts (UIKit, Android, macOS/Windows GPUI).
    pub const NATIVE_SUPPORTED_MASK: u8 =
        Self::LINING_NUMS.0 | Self::OLDSTYLE_NUMS.0 | Self::PROPORTIONAL_NUMS.0 | Self::TABULAR_NUMS.0 | Self::SLASHED_ZERO.0;

    #[inline]
    pub const fn from_bits(bits: u8) -> Self {
        Self(bits)
    }

    #[inline]
    pub const fn bits(self) -> u8 {
        self.0
    }

    #[inline]
    pub const fn is_normal(self) -> bool {
        self.0 == 0
    }

    #[inline]
    pub const fn contains(self, other: Self) -> bool {
        (self.0 & other.0) == other.0
    }

    #[inline]
    pub const fn has_unsupported_native(self) -> bool {
        (self.0 & !Self::NATIVE_SUPPORTED_MASK) != 0
    }

    /// OpenType 4-character feature tags enabled by this value (in deterministic order).
    /// Only emits tags supported across all native hosts.
    pub fn open_type_tags(self) -> Vec<(&'static str, u32)> {
        let mut out = Vec::new();
        if self.contains(Self::LINING_NUMS) {
            out.push(("lnum", 1));
        } else if self.contains(Self::OLDSTYLE_NUMS) {
            out.push(("onum", 1));
        }
        if self.contains(Self::PROPORTIONAL_NUMS) {
            out.push(("pnum", 1));
        } else if self.contains(Self::TABULAR_NUMS) {
            out.push(("tnum", 1));
        }
        if self.contains(Self::SLASHED_ZERO) {
            out.push(("zero", 1));
        }
        out
    }

    /// CSS `font-feature-settings` string (e.g. `"tnum" 1, "zero" 1`), or empty for `normal`.
    pub fn css_feature_settings(self) -> String {
        let tags = self.open_type_tags();
        if tags.is_empty() {
            return String::new();
        }
        let mut out = String::new();
        for (idx, (tag, val)) in tags.iter().enumerate() {
            if idx > 0 {
                out.push_str(", ");
            }
            use std::fmt::Write;
            let _ = write!(out, "\"{tag}\" {val}");
        }
        out
    }
}

/// Strict CSS Fonts 4 grammar for `font-variant-numeric`:
/// `normal | [ <numeric-figure-values> || <numeric-spacing-values> || <numeric-fraction-values> || ordinal || slashed-zero ]`
pub(crate) fn parse_font_variant_numeric(raw: &str) -> Option<FontVariantNumeric> {
    let t = text::lower(raw);
    let words = text::split_spaces(&t);
    if words.is_empty() {
        return None;
    }
    if words.len() == 1 && words[0] == "normal" {
        return Some(FontVariantNumeric::NORMAL);
    }

    let mut bits: u8 = 0;
    let mut has_figure = false;
    let mut has_spacing = false;
    let mut has_fraction = false;
    let mut has_ordinal = false;
    let mut has_slashed_zero = false;

    for w in words {
        match w {
            "lining-nums" => {
                if has_figure {
                    return None;
                }
                has_figure = true;
                bits |= FontVariantNumeric::LINING_NUMS.0;
            }
            "oldstyle-nums" => {
                if has_figure {
                    return None;
                }
                has_figure = true;
                bits |= FontVariantNumeric::OLDSTYLE_NUMS.0;
            }
            "proportional-nums" => {
                if has_spacing {
                    return None;
                }
                has_spacing = true;
                bits |= FontVariantNumeric::PROPORTIONAL_NUMS.0;
            }
            "tabular-nums" => {
                if has_spacing {
                    return None;
                }
                has_spacing = true;
                bits |= FontVariantNumeric::TABULAR_NUMS.0;
            }
            "diagonal-fractions" => {
                if has_fraction {
                    return None;
                }
                has_fraction = true;
                bits |= FontVariantNumeric::DIAGONAL_FRACTIONS.0;
            }
            "stacked-fractions" => {
                if has_fraction {
                    return None;
                }
                has_fraction = true;
                bits |= FontVariantNumeric::STACKED_FRACTIONS.0;
            }
            "ordinal" => {
                if has_ordinal {
                    return None;
                }
                has_ordinal = true;
                bits |= FontVariantNumeric::ORDINAL.0;
            }
            "slashed-zero" => {
                if has_slashed_zero {
                    return None;
                }
                has_slashed_zero = true;
                bits |= FontVariantNumeric::SLASHED_ZERO.0;
            }
            _ => return None,
        }
    }
    Some(FontVariantNumeric(bits))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_valid_combinations() {
        assert_eq!(parse_font_variant_numeric("normal"), Some(FontVariantNumeric::NORMAL));
        assert_eq!(
            parse_font_variant_numeric("tabular-nums"),
            Some(FontVariantNumeric::TABULAR_NUMS)
        );
        let combo = parse_font_variant_numeric("  oldstyle-nums   tabular-nums  slashed-zero ").unwrap();
        assert!(combo.contains(FontVariantNumeric::OLDSTYLE_NUMS));
        assert!(combo.contains(FontVariantNumeric::TABULAR_NUMS));
        assert!(combo.contains(FontVariantNumeric::SLASHED_ZERO));
        assert!(!combo.has_unsupported_native());
        assert_eq!(combo.open_type_tags(), vec![("onum", 1), ("tnum", 1), ("zero", 1)]);
        assert_eq!(combo.css_feature_settings(), "\"onum\" 1, \"tnum\" 1, \"zero\" 1");
    }

    #[test]
    fn marks_unsupported_native_flags() {
        for raw in ["ordinal", "diagonal-fractions", "stacked-fractions", "tabular-nums ordinal"] {
            let parsed = parse_font_variant_numeric(raw).unwrap();
            assert!(parsed.has_unsupported_native(), "{raw}");
        }
    }

    #[test]
    fn rejects_invalid_or_conflicting_tokens() {
        for bad in [
            "",
            "   ",
            "normal tabular-nums",
            "tabular-nums proportional-nums",
            "lining-nums oldstyle-nums",
            "diagonal-fractions stacked-fractions",
            "tabular-nums tabular-nums",
            "slashed-zero slashed-zero",
            "ordinal ordinal",
            "bogus",
        ] {
            assert_eq!(parse_font_variant_numeric(bad), None, "{bad}");
        }
    }
}
