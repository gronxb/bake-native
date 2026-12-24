package com.bakenative

import android.text.SpannableString
import android.text.Spanned
import android.text.TextPaint
import android.text.style.MetricAffectingSpan

internal const val ZERO_WIDTH_SPACE = '\u200B'

/**
 * [text] with a break allowed at each space before a sign, as in Chromium: "and the / .tsrx". Android follows
 * UAX #14, which keeps closing signs, stops and slashes with the word before the space (LB13).
 *
 * A zero-width space goes before the space, not after it: a line may end after `ZW SP*` whatever follows (LB8),
 * and the space is still the last character of its line, so its width does not count. A text without such a
 * place is returned as it is.
 */
internal fun withSignBreaks(text: String): String {
    var out: StringBuilder? = null
    var copied = 0
    var space = text.indexOf(' ')
    while (space >= 0) {
        var next = space + 1
        while (next < text.length && text[next] == ' ') next++
        if (next < text.length && isKeptWithWordBefore(text[next]) && endsWord(text, space)) {
            val sb = out ?: StringBuilder(text.length + 8).also { out = it }
            sb.append(text, copied, space).append(ZERO_WIDTH_SPACE)
            copied = space
        }
        space = text.indexOf(' ', next)
    }
    return out?.append(text, copied, text.length)?.toString() ?: text
}

/** The general categories that hold every sign of LB13, and the closing quotes of LB15b in newer Android. */
private fun isKeptWithWordBefore(c: Char): Boolean = when (c.category) {
    CharCategory.OTHER_PUNCTUATION, CharCategory.END_PUNCTUATION, CharCategory.FINAL_QUOTE_PUNCTUATION -> true
    else -> false
}

/** False at the start of a paragraph, where a break would make an empty line, and where a break is already allowed. */
private fun endsWord(text: String, end: Int): Boolean {
    if (end == 0) return false
    val before = text[end - 1]
    return before != '\n' && before != '\r' && before != ZERO_WIDTH_SPACE
}

/**
 * The offset in [broken], made of [text] by [withSignBreaks], for each of [offsets], which ascend. An added
 * character belongs to the part that has the space after it.
 */
internal fun offsetsWithSignBreaks(text: String, broken: String, offsets: IntArray): IntArray {
    var from = 0
    var to = 0
    return IntArray(offsets.size) { i ->
        while (from < offsets[i]) {
            if (broken[to] != text[from]) to++
            from++
            to++
        }
        to
    }
}

/** [text] whose zero-width spaces take no `letter-spacing`, for a layout that measures or draws them itself. */
internal fun withoutSpacingAtBreaks(text: CharSequence): CharSequence {
    var at = text.indexOf(ZERO_WIDTH_SPACE)
    if (at < 0) return text
    val out = SpannableString(text)
    while (at >= 0) {
        out.setSpan(NoLetterSpacing(), at, at + 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        at = text.indexOf(ZERO_WIDTH_SPACE, at + 1)
    }
    return out
}

internal class NoLetterSpacing : MetricAffectingSpan() {
    override fun updateMeasureState(paint: TextPaint) {
        paint.letterSpacing = 0f
    }

    override fun updateDrawState(paint: TextPaint) = updateMeasureState(paint)
}
