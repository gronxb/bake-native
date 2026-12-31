//! Pure CSS `line-height` resolution and inheritance helpers shared by `bake-core`'s
//! inline style fast path (`StyleComputed::resolve`) and `bake-css` cascade merge.

use bake_css::CssLineHeight;
use bake_text::LineHeight;

use crate::style::StyleEntry;
use crate::style_keys::{
    UNIT_AUTO, UNIT_EM, UNIT_FR, UNIT_PERCENT, UNIT_POINT, UNIT_REM, UNIT_VH, UNIT_VW,
};

/// Sentinel `f32` bit pattern in [`crate::style::InheritedStyle::line_height_factor_bits`]
/// indicating `line-height` is `normal` or a resolved `<length>` rather than a unitless factor.
pub(crate) const NO_LINE_HEIGHT_FACTOR_BITS: u32 = f32::NAN.to_bits();

/// Encode a non-negative finite unitless `line-height` multiplier as canonical `f32` bits.
/// Normalizes `-0.0` to `+0.0` so `InheritedStyle: PartialEq` comparisons stay deterministic.
pub(crate) fn encode_factor_bits(factor: f64) -> u32 {
    if factor.is_finite() && factor >= 0.0 {
        let f = factor as f32;
        if f == 0.0 {
            0.0f32.to_bits()
        } else {
            f.to_bits()
        }
    } else {
        NO_LINE_HEIGHT_FACTOR_BITS
    }
}

/// Decode a unitless `line-height` factor if one is present.
pub(crate) fn decode_factor_bits(bits: u32) -> Option<f32> {
    let f = f32::from_bits(bits);
    (f.is_finite() && f >= 0.0).then_some(f)
}

/// The used line height in CSS px, 0 for `normal`. The rule is `bake_text::LineHeight::used_at`, which
/// paragraphs use too: a length is rounded to 1/64 device px, and a factor multiplies the font size after
/// that size is rounded to 1/64 device px, and the product is cut.
pub(crate) fn resolve_css_line_height(lh: CssLineHeight, font_size: f64, dpr: f32) -> f32 {
    let lh = match lh {
        CssLineHeight::Normal => return 0.0,
        CssLineHeight::Px(px) => LineHeight::Px(px),
        CssLineHeight::Factor(f) => LineHeight::Factor(f),
    };
    lh.used_at(font_size, dpr.into()).unwrap_or(0.0) as f32
}

/// Convert a specified inline `StyleKey::LineHeight` entry into its computed [`CssLineHeight`].
///
/// Per W3C CSS Inline Layout 3:
/// - `normal` (`UNIT_AUTO`) computes to `Normal` and inherits as `Normal`.
/// - Unitless `<number>` (`UNIT_FR`) computes to `Factor(n)` and inherits as a multiplier.
/// - `<length>` (`px`, `em`, `rem`, `vw`, `vh`) and `<percentage>` (`%`) compute to an absolute
///   `Px` value on this element (with `em` and `%` relative to the element's own `font_size`)
///   and inherit as that computed `Px` length.
/// - Negative, non-finite, or unrecognized entries are invalid and return `None`.
pub(crate) fn inline_entry_to_css_line_height(
    entry: StyleEntry,
    font_size: f64,
    root_font_size: f64,
    viewport_w: f64,
    viewport_h: f64,
) -> Option<CssLineHeight> {
    match entry.unit {
        UNIT_AUTO => Some(CssLineHeight::Normal),
        UNIT_FR => (entry.value.is_finite() && entry.value >= 0.0)
            .then_some(CssLineHeight::Factor(entry.value)),
        UNIT_POINT => (entry.value.is_finite() && entry.value >= 0.0)
            .then_some(CssLineHeight::Px(entry.value)),
        UNIT_PERCENT => (entry.value.is_finite() && entry.value >= 0.0)
            .then_some(CssLineHeight::Px(font_size * entry.value * 0.01)),
        UNIT_EM => (entry.value.is_finite() && entry.value >= 0.0)
            .then_some(CssLineHeight::Px(font_size * entry.value)),
        UNIT_REM => (entry.value.is_finite() && entry.value >= 0.0)
            .then_some(CssLineHeight::Px(root_font_size * entry.value)),
        UNIT_VW => (entry.value.is_finite() && entry.value >= 0.0)
            .then_some(CssLineHeight::Px(viewport_w * entry.value * 0.01)),
        UNIT_VH => (entry.value.is_finite() && entry.value >= 0.0)
            .then_some(CssLineHeight::Px(viewport_h * entry.value * 0.01)),
        _ => None,
    }
}

/// Resolve `(line_height_px, line_height_factor_bits)` for an element given an optional inline
/// `StyleKey::LineHeight` entry and its parent's inherited line-height state.
#[allow(clippy::too_many_arguments)]
pub(crate) fn resolve_inline_or_inherited_line_height(
    entry: Option<StyleEntry>,
    parent_line_height: f32,
    parent_factor_bits: u32,
    font_size: f32,
    root_font_size: f32,
    viewport_w: f32,
    viewport_h: f32,
    dpr: f32,
) -> (f32, u32) {
    if let Some(css_lh) = entry.and_then(|e| {
        inline_entry_to_css_line_height(
            e,
            f64::from(font_size),
            f64::from(root_font_size),
            f64::from(viewport_w),
            f64::from(viewport_h),
        )
    }) {
        let px = resolve_css_line_height(css_lh, f64::from(font_size), dpr);
        let factor_bits = match css_lh {
            CssLineHeight::Factor(f) => encode_factor_bits(f),
            CssLineHeight::Normal | CssLineHeight::Px(_) => NO_LINE_HEIGHT_FACTOR_BITS,
        };
        return (px, factor_bits);
    }
    if let Some(factor) = decode_factor_bits(parent_factor_bits) {
        let px = resolve_css_line_height(
            CssLineHeight::Factor(f64::from(factor)),
            f64::from(font_size),
            dpr,
        );
        return (px, parent_factor_bits);
    }
    (parent_line_height, NO_LINE_HEIGHT_FACTOR_BITS)
}

/// Map an inline `StyleKey::LineHeight` entry plus its already-resolved `line_height_px` into the
/// [`CssLineHeight`] inherited by CSS descendants. Returns `None` when the inline entry is invalid.
pub(crate) fn inherited_css_line_height_from_inline(
    entry: StyleEntry,
    resolved_line_height_px: f32,
) -> Option<CssLineHeight> {
    match entry.unit {
        UNIT_AUTO => Some(CssLineHeight::Normal),
        UNIT_FR => (entry.value.is_finite() && entry.value >= 0.0)
            .then_some(CssLineHeight::Factor(entry.value)),
        UNIT_POINT | UNIT_PERCENT | UNIT_EM | UNIT_REM | UNIT_VW | UNIT_VH => {
            (entry.value.is_finite() && entry.value >= 0.0)
                .then_some(CssLineHeight::Px(f64::from(resolved_line_height_px)))
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::style_keys::{StyleKey, UNIT_DEG};

    fn entry(unit: u8, value: f64) -> StyleEntry {
        StyleEntry {
            key: StyleKey::LineHeight as u16,
            unit,
            value,
        }
    }

    #[test]
    fn resolves_unitless_factor_lengths_percent_and_normal() {
        assert_eq!(
            inline_entry_to_css_line_height(entry(UNIT_FR, 1.5), 16.0, 16.0, 390.0, 844.0),
            Some(CssLineHeight::Factor(1.5))
        );
        assert_eq!(
            inline_entry_to_css_line_height(entry(UNIT_AUTO, 0.0), 16.0, 16.0, 390.0, 844.0),
            Some(CssLineHeight::Normal)
        );
        assert_eq!(
            inline_entry_to_css_line_height(entry(UNIT_POINT, 24.0), 16.0, 16.0, 390.0, 844.0),
            Some(CssLineHeight::Px(24.0))
        );
        assert_eq!(
            inline_entry_to_css_line_height(entry(UNIT_PERCENT, 150.0), 20.0, 16.0, 390.0, 844.0),
            Some(CssLineHeight::Px(30.0))
        );
        assert_eq!(
            inline_entry_to_css_line_height(entry(UNIT_EM, 1.5), 20.0, 16.0, 390.0, 844.0),
            Some(CssLineHeight::Px(30.0))
        );
        assert_eq!(
            inline_entry_to_css_line_height(entry(UNIT_REM, 1.5), 20.0, 24.0, 390.0, 844.0),
            Some(CssLineHeight::Px(36.0))
        );
        assert_eq!(
            inline_entry_to_css_line_height(entry(UNIT_VW, 10.0), 16.0, 16.0, 400.0, 800.0),
            Some(CssLineHeight::Px(40.0))
        );
        assert_eq!(
            inline_entry_to_css_line_height(entry(UNIT_VH, 5.0), 16.0, 16.0, 400.0, 800.0),
            Some(CssLineHeight::Px(40.0))
        );
    }

    #[test]
    fn rejects_negative_non_finite_and_unsupported_units() {
        for bad in [
            entry(UNIT_FR, -1.5),
            entry(UNIT_FR, f64::NAN),
            entry(UNIT_FR, f64::INFINITY),
            entry(UNIT_POINT, -10.0),
            entry(UNIT_PERCENT, -50.0),
            entry(UNIT_EM, -1.0),
            entry(UNIT_REM, -1.0),
            entry(UNIT_DEG, 45.0),
        ] {
            assert_eq!(
                inline_entry_to_css_line_height(bad, 16.0, 16.0, 390.0, 844.0),
                None,
                "expected invalid entry {bad:?} to be rejected"
            );
        }
    }

    #[test]
    fn factor_inherits_as_multiplier_while_px_and_percent_inherit_as_fixed() {
        let (parent_lh, parent_fb) = resolve_inline_or_inherited_line_height(
            Some(entry(UNIT_FR, 1.5)),
            0.0,
            NO_LINE_HEIGHT_FACTOR_BITS,
            16.0,
            16.0,
            390.0,
            844.0,
            1.0,
        );
        assert_eq!(parent_lh, 24.0);
        assert_eq!(decode_factor_bits(parent_fb), Some(1.5));

        // Child with font_size=28 inherits the 1.5 factor -> 42px.
        let (child_lh, child_fb) = resolve_inline_or_inherited_line_height(
            None, parent_lh, parent_fb, 28.0, 16.0, 390.0, 844.0, 1.0,
        );
        assert_eq!(child_lh, 42.0);
        assert_eq!(decode_factor_bits(child_fb), Some(1.5));

        // Percentage 150% on 16px resolves to 24px and inherits as fixed 24px (no factor).
        let (pct_lh, pct_fb) = resolve_inline_or_inherited_line_height(
            Some(entry(UNIT_PERCENT, 150.0)),
            0.0,
            NO_LINE_HEIGHT_FACTOR_BITS,
            16.0,
            16.0,
            390.0,
            844.0,
            1.0,
        );
        assert_eq!(pct_lh, 24.0);
        assert_eq!(decode_factor_bits(pct_fb), None);
        let (pct_child_lh, _) = resolve_inline_or_inherited_line_height(
            None, pct_lh, pct_fb, 28.0, 16.0, 390.0, 844.0, 1.0,
        );
        assert_eq!(pct_child_lh, 24.0);

        // `normal` (UNIT_AUTO) resets inherited factor to 0.0 / no factor.
        let (reset_lh, reset_fb) = resolve_inline_or_inherited_line_height(
            Some(entry(UNIT_AUTO, 0.0)),
            parent_lh,
            parent_fb,
            28.0,
            16.0,
            390.0,
            844.0,
            1.0,
        );
        assert_eq!(reset_lh, 0.0);
        assert_eq!(decode_factor_bits(reset_fb), None);
    }

    #[test]
    fn matches_blink_layout_unit_rounding_and_truncation() {
        assert_eq!(resolve_css_line_height(CssLineHeight::Normal, 16.0, 1.0), 0.0);
        assert_eq!(resolve_css_line_height(CssLineHeight::Px(20.0), 16.0, 1.0), 20.0);
        let fac_1x = resolve_css_line_height(CssLineHeight::Factor(1.4), 12.0, 1.0);
        assert!((fac_1x - 16.796875).abs() < 1e-5);
        // Chromium 159.0.8154.6, height of one line in 1/64 device px, each scale started with
        // `--force-device-scale-factor=<scale>`.
        for (size, factor, expected) in [
            (15.2, 1.6, [1556, 2334, 3113, 4086, 4668, 5448]),
            (13.12, 1.4, [1176, 1764, 2350, 3085, 3526, 4114]),
        ] {
            for (scale, expected) in [1.0_f32, 1.5, 2.0, 2.625, 3.0, 3.5].into_iter().zip(expected) {
                let line = resolve_css_line_height(CssLineHeight::Factor(factor), size, scale);
                let units = f64::from(line) * f64::from(scale) * 64.0;
                assert!((units - f64::from(expected)).abs() < 0.01, "{size}px x {factor} at {scale}: {units}");
            }
        }
        // Zero factor resolves cleanly to 0.0 without NaN or negative zero.
        let (zero_lh, zero_fb) = resolve_inline_or_inherited_line_height(
            Some(entry(UNIT_FR, 0.0)),
            24.0,
            NO_LINE_HEIGHT_FACTOR_BITS,
            16.0,
            16.0,
            390.0,
            844.0,
            2.0,
        );
        assert_eq!(zero_lh, 0.0);
        assert_eq!(zero_fb, 0.0f32.to_bits());
    }
}
