package com.bakenative

internal const val FONT_VARIANT_NUMERIC_LINING = 1 shl 0
internal const val FONT_VARIANT_NUMERIC_OLDSTYLE = 1 shl 1
internal const val FONT_VARIANT_NUMERIC_PROPORTIONAL = 1 shl 2
internal const val FONT_VARIANT_NUMERIC_TABULAR = 1 shl 3
internal const val FONT_VARIANT_NUMERIC_SLASHED_ZERO = 1 shl 4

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
