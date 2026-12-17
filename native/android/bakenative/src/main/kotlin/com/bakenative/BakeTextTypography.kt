package com.bakenative

import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max

/**
 * Pure CSS text typography helpers for Android (`text-underline-offset` geometry and
 * `font-variant-numeric` OpenType feature strings), matching `bake_core::text_extras`.
 */
internal data class BakeUnderlineRect(
    val topPx: Float,
    val heightPx: Float,
)

internal const val FONT_VARIANT_NUMERIC_LINING = 1 shl 0
internal const val FONT_VARIANT_NUMERIC_OLDSTYLE = 1 shl 1
internal const val FONT_VARIANT_NUMERIC_PROPORTIONAL = 1 shl 2
internal const val FONT_VARIANT_NUMERIC_TABULAR = 1 shl 3
internal const val FONT_VARIANT_NUMERIC_SLASHED_ZERO = 1 shl 4

/**
 * Computes Chromium's exact underline `(topCss, heightCss)` in CSS px for an alphabetic
 * [baselineCssPx], [fontSizeCssPx], and optional explicit [explicitOffsetCssPx]
 * (`null` or non-finite == `auto`).
 *
 * Matches `bake_core::text_extras::compute_underline_rect`:
 * - `T = max(1, fontSizeCssPx / 10)`
 * - `heightCss = max(1, floor(T))`
 * - `gapCss = explicitOffsetCssPx ?: max(1, ceil(T / 2))`
 * - `topCss = floor(baselineCssPx + gapCss + 0.5)`
 */
internal fun computeUnderlineRectCss(
    baselineCssPx: Float,
    fontSizeCssPx: Float,
    explicitOffsetCssPx: Float?,
): BakeUnderlineRect {
    val t = max(1f, fontSizeCssPx / 10f)
    val heightCss = max(1f, floor(t))
    val explicit = explicitOffsetCssPx?.takeIf { it.isFinite() }
    val gapCss = explicit ?: max(1f, ceil(t / 2f))
    val topCss = floor(baselineCssPx + gapCss + 0.5f)
    return BakeUnderlineRect(topPx = topCss, heightPx = heightCss)
}

/**
 * Converts physical pixel [baselinePx] and [fontSizePx] to CSS px via [density], computes
 * Chromium's underline rect, and converts `(top, height)` back to Android physical pixels.
 */
internal fun computeUnderlineRectPx(
    baselinePx: Float,
    fontSizePx: Float,
    explicitOffsetCssPx: Float?,
    density: Float,
): BakeUnderlineRect {
    val d = if (density.isFinite() && density > 0f) density else 1f
    val css = computeUnderlineRectCss(
        baselineCssPx = baselinePx / d,
        fontSizeCssPx = fontSizePx / d,
        explicitOffsetCssPx = explicitOffsetCssPx,
    )
    return BakeUnderlineRect(
        topPx = css.topPx * d,
        heightPx = css.heightPx * d,
    )
}

/**
 * Maps a `bake_core::text_extras::inherited_font_variant_numeric` bitmask into an Android
 * `Paint.fontFeatureSettings` / `TextView.fontFeatureSettings` string (or `null` when `0`).
 *
 * Bit layout (matches `bake_css::FontVariantNumeric`):
 * - bit 0: `lining-nums` (`"lnum" 1`)
 * - bit 1: `oldstyle-nums` (`"onum" 1`)
 * - bit 2: `proportional-nums` (`"pnum" 1`)
 * - bit 3: `tabular-nums` (`"tnum" 1`)
 * - bit 4: `slashed-zero` (`"zero" 1`)
 */
internal fun fontFeatureSettingsForNumeric(bits: Int): String? {
    val masked = bits and 0x1F
    if (masked == 0) return null
    val features = ArrayList<String>(5)
    if ((masked and FONT_VARIANT_NUMERIC_LINING) != 0) features.add("\"lnum\" 1")
    if ((masked and FONT_VARIANT_NUMERIC_OLDSTYLE) != 0) features.add("\"onum\" 1")
    if ((masked and FONT_VARIANT_NUMERIC_PROPORTIONAL) != 0) features.add("\"pnum\" 1")
    if ((masked and FONT_VARIANT_NUMERIC_TABULAR) != 0) features.add("\"tnum\" 1")
    if ((masked and FONT_VARIANT_NUMERIC_SLASHED_ZERO) != 0) features.add("\"zero\" 1")
    return features.joinToString(", ")
}
