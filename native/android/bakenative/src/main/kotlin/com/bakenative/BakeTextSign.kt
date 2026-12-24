package com.bakenative

import android.graphics.Typeface
import android.text.TextPaint

/** What the core sends as `text_overflow` for a text that ends in three full stops when it is cut. */
private const val FULL_STOPS = 2

internal const val ELLIPSIS = "\u2026"

/** The sign that a cut text ends in. Null when the core sends that it has none. */
internal fun signOf(textOverflow: Int): String? = when (textOverflow) {
    0 -> null
    FULL_STOPS -> "..."
    else -> ELLIPSIS
}

/** The font of the [sign] of this text. It does not depend on the letters that the sign replaces. */
internal fun BakeText.signTypeface(sign: String, families: List<String>, weight: Int, italic: Boolean): Typeface =
    BakeFontRegistry.signTypeface(families, weight, italic, fontSynthesis, sign)
        ?: BakeTypefaceCache.get(weight, italic, fontSynthesis)

/** The width of [sign] in [typeface], without the text's letter spacing. */
internal fun BakeText.signAdvance(sign: String, typeface: Typeface): Float {
    val own = runPaint ?: TextPaint(paint).also { runPaint = it }
    own.set(paint)
    own.typeface = typeface
    own.letterSpacing = 0f
    return own.drawnAdvance(sign, 0, sign.length)
}

/**
 * The fonts of a text of [cut] characters and the [sign] behind them, for the text's own [runs], or null when all of
 * it is in one font without letter spacing.
 */
internal fun BakeText.runsWithSign(runs: List<BakeFontRun>?, cut: Int, sign: String, typeface: Typeface): List<BakeFontRun>? {
    if (runs == null && typeface === paint.typeface && lastLetterSpacingPx == 0f) return null
    val all = ArrayList<BakeFontRun>()
    if (runs == null) {
        if (cut > 0) all.add(BakeFontRun(0, cut, paint.typeface))
    } else for (run in runs) {
        if (run.start < cut) all.add(run.copy(end = minOf(run.end, cut)))
    }
    all.add(BakeFontRun(cut, cut + sign.length, typeface, spaced = false))
    return all
}
