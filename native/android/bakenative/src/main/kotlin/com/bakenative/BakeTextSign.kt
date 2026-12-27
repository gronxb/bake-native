package com.bakenative

import android.graphics.Typeface
import android.text.TextPaint

/** What the core sends as `text_overflow` for a text that ends in three full stops when it is cut. */
private const val FULL_STOPS = 2

/** Added to `text_overflow` for a text that is one line and is cut at a letter: `CUT_AT_LETTER` in `bake-host`. */
private const val CUT_AT_LETTER = 4

internal const val ELLIPSIS = "\u2026"

/** The sign that a cut text ends in. Null when the core sends that it has none. */
internal fun signOf(textOverflow: Int): String? = when (textOverflow and CUT_AT_LETTER.inv()) {
    0 -> null
    FULL_STOPS -> "..."
    else -> ELLIPSIS
}

/**
 * True when the core sends that a text that does not fit is cut behind its last letter that has room, as
 * `white-space: nowrap` cuts it. Otherwise it is cut where its last line ends.
 */
internal fun cutsAtLetter(textOverflow: Int): Boolean = (textOverflow and CUT_AT_LETTER) != 0

/** The font of the [sign] of a text. It does not depend on the letters that the sign replaces. */
internal fun signTypeface(sign: String, families: List<String>, weight: Int, italic: Boolean, synthesis: Int): Typeface =
    BakeFontRegistry.signTypeface(families, weight, italic, synthesis, sign)
        ?: BakeTypefaceCache.get(weight, italic, synthesis)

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
