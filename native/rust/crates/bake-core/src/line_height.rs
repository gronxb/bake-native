//! Pure CSS `line-height` resolution and inheritance helpers shared by `bake-core`'s
//! inline style fast path (`StyleComputed::resolve`) and `bake-css` cascade merge.

use bake_css::CssLineHeight;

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

/// Blink resolves each line to 1/64 zoomed device px (`LayoutUnit` at effective zoom = `dpr`)
/// before stacking lines:
/// - Fixed `<length>` values round to the nearest `LayoutUnit`.
/// - Unitless `<number>` factors first round the zoomed `font-size` to a `LayoutUnit`
///   (`ComputedFontSizeAsFixed()` -> `LayoutUnit::FromFloatRound`), store the factor as
///   `Length::Percent(factor * 100.0f)`, and truncate `MinimumValueForLength` toward zero.
pub(crate) fn resolve_css_line_height(lh: CssLineHeight, font_size: f64, dpr: f32) -> f32 {
    let scale = if dpr.is_finite() { dpr.max(1.0) } else { 1.0 };
    let scale_unit = f64::from(scale) * 64.0;
    match lh {
        CssLineHeight::Normal => 0.0,
        CssLineHeight::Px(px) => ((px * scale_unit).round() / scale_unit) as f32,
        CssLineHeight::Factor(f) => {
            let zoomed_font = (font_size as f32) * scale;
            let font_fixed = (zoomed_font * 64.0).round() / 64.0;
            let pct = (f as f32) * 100.0;
            let lh_device = (font_fixed * pct) / 100.0;
            let lh_units = (lh_device * 64.0).trunc();
            (f64::from(lh_units) / scale_unit) as f32
        }
    }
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

    #[test]
    fn chromium_probed_factor_line_heights_across_all_scales() {
        // Measured in Playwright Chromium (`--force-device-scale-factor={1,1.25,1.5,2,2.625,3}`):
        // (font_size_px, factor, [u_1, u_1.25, u_1.5, u_2, u_2.625, u_3])
        // where actual height = units / (64 * dpr).
        const SCALES: [f32; 6] = [1.0, 1.25, 1.5, 2.0, 2.625, 3.0];
        const CASES: &[(f64, f64, [i32; 6])] = &[
            (13.12, 1.4, [1176, 1470, 1764, 2350, 3085, 3526]),
            (12.0, 1.4, [1075, 1344, 1612, 2150, 2822, 3225]),
            (11.3, 1.1, [795, 994, 1193, 1590, 2087, 2387]),
            (11.3, 1.2, [867, 1084, 1302, 1735, 2277, 2604]),
            (11.3, 1.35, [976, 1220, 1464, 1952, 2562, 2929]),
            (11.3, 1.4, [1012, 1265, 1519, 2024, 2657, 3038]),
            (13.12, 1.1, [924, 1155, 1386, 1846, 2424, 2770]),
            (13.12, 1.2, [1008, 1260, 1512, 2014, 2644, 3022]),
            (13.12, 1.35, [1134, 1417, 1701, 2266, 2975, 3400]),
            (13.12, 1.5, [1260, 1575, 1890, 2518, 3306, 3778]),
            (13.12, 1.6, [1344, 1680, 2016, 2686, 3526, 4030]),
            (14.4, 1.2, [1106, 1382, 1658, 2211, 2902, 3318]),
            (14.4, 1.35, [1244, 1555, 1865, 2488, 3265, 3732]),
            (14.4, 1.4, [1290, 1612, 1934, 2580, 3386, 3871]),
            (14.4, 1.6, [1475, 1843, 2211, 2948, 3870, 4424]),
            (15.2, 1.1, [1070, 1337, 1604, 2140, 2809, 3209]),
            (15.2, 1.35, [1313, 1641, 1969, 2627, 3447, 3939]),
            (15.2, 1.4, [1362, 1702, 2042, 2724, 3575, 4085]),
            (15.2, 1.5, [1459, 1824, 2188, 2919, 3831, 4377]),
            (17.6, 1.2, [1351, 1689, 2028, 2703, 3548, 4054]),
            (17.6, 1.4, [1576, 1971, 2366, 3154, 4139, 4730]),
            (17.6, 1.6, [1801, 2252, 2704, 3604, 4731, 5406]),
            (19.2, 1.1, [1351, 1689, 2027, 2703, 3548, 4054]),
            (19.2, 1.35, [1659, 2073, 2488, 3318, 4355, 4976]),
            (19.2, 1.4, [1720, 2150, 2580, 3441, 4516, 5160]),
            (21.7, 1.2, [1666, 2083, 2499, 3333, 4375, 4999]),
            (21.7, 1.35, [1875, 2343, 2812, 3750, 4922, 5624]),
            (21.7, 1.4, [1944, 2430, 2916, 3889, 5104, 5832]),
            (21.7, 1.5, [2083, 2604, 3124, 4167, 5469, 6249]),
            (21.7, 1.6, [2222, 2777, 3332, 4444, 5833, 6665]),
            (13.333, 1.333, [1137, 1422, 1706, 2275, 2985, 3412]),
            (14.7, 1.25, [1176, 1470, 1763, 2352, 3087, 3527]),
            // 1-ULP f32 percent & halfway LayoutUnit discriminators probed in Chromium:
            (12.5, 1.15, [920, 1150, 1380, 1840, 2415, 2760]),
            (13.12, 1.15, [966, 1207, 1449, 1930, 2534, 2896]),
            (25.0, 1.15, [1840, 2300, 2760, 3680, 4830, 5520]),
            (15.0, 1.3, [1248, 1560, 1872, 2496, 3276, 3744]),
            (15.0, 1.4, [1344, 1680, 2016, 2688, 3528, 4032]),
            (30.0, 1.3, [2496, 3120, 3744, 4992, 6552, 7488]),
            (30.0, 1.4, [2688, 3360, 4032, 5376, 7056, 8064]),
            (12.0078125, 1.0, [769, 961, 1153, 1537, 2017, 2306]),
            (12.0234375, 1.0, [770, 962, 1154, 1539, 2020, 2309]),
            (12.0234375, 1.3, [1001, 1250, 1500, 2000, 2626, 3001]),
            (12.0390625, 1.375, [1060, 1324, 1589, 2118, 2781, 3179]),
            (13.6, 1.4, [1218, 1523, 1828, 2437, 3199, 3655]),
            (16.4, 1.35, [1417, 1771, 2124, 2833, 3719, 4251]),
            (18.8, 1.2, [1443, 1804, 2166, 2887, 3789, 4332]),
        ];

        for &(font_size, factor, units_by_scale) in CASES {
            for (dpr, expected_units) in SCALES.into_iter().zip(units_by_scale) {
                let got = resolve_css_line_height(CssLineHeight::Factor(factor), font_size, dpr);
                let scale_unit = f64::from(dpr) * 64.0;
                let expected = (f64::from(expected_units) / scale_unit) as f32;
                assert_eq!(
                    got, expected,
                    "font_size={font_size} factor={factor} dpr={dpr}: got {got} ({} units), expected {expected} ({expected_units} units)",
                    (f64::from(got) * scale_unit).round() as i32
                );
            }
        }
    }

    #[test]
    fn chromium_probed_fixed_px_line_heights_across_dpr_1_2_3() {
        const FIXED: &[(f64, i32, i32, i32)] = &[
            (16.8, 1075, 2150, 3226),
            (18.368, 1176, 2351, 3527),
            (19.1, 1222, 2445, 3667),
            (20.0078125, 1281, 2561, 3842),
            (20.0234375, 1282, 2563, 3845),
            (13.12, 840, 1679, 2519),
            (15.255, 976, 1953, 2929),
        ];
        for &(px, u1, u2, u3) in FIXED {
            for (dpr, expected_units) in [(1.0f32, u1), (2.0f32, u2), (3.0f32, u3)] {
                let got = resolve_css_line_height(CssLineHeight::Px(px), 16.0, dpr);
                let scale_unit = f64::from(dpr) * 64.0;
                let expected = (f64::from(expected_units) / scale_unit) as f32;
                assert_eq!(got, expected, "fixed line-height={px}px dpr={dpr}");
            }
        }
    }
}
