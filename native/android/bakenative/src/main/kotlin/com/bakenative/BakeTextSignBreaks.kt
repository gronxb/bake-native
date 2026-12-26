package com.bakenative

import android.text.SpannableString
import android.text.Spanned
import android.text.TextPaint
import android.text.style.MetricAffectingSpan

internal const val ZERO_WIDTH_SPACE = '\u200B'
private const val ZERO_WIDTH_NON_JOINER = '\u200C'

/**
 * [text] with a break allowed at each space before a sign, as in Chromium: "and the / .tsrx". Android follows
 * UAX #14, which keeps closing signs, stops and slashes with the word before the space (LB13).
 *
 * A zero-width space goes before the space, not after it: a line may end after `ZW SP*` whatever follows (LB8),
 * and the space is still the last character of its line, so its width does not count. A text without such a
 * place is returned as it is.
 *
 * Android 9 has LB8 for `ZW` alone, so no line ends after the space there. Below [sdk] 29 a zero-width non-joiner
 * goes behind the spaces instead: a line may end between the two, and the non-joiner stays with the sign (LB10,
 * LB13). One side effect: Android 9 does not see a URL that stands directly behind such a sign, as in `,https://`,
 * and ends its lines by the general rules, not before each dot. A quote before a URL is no such sign.
 */
internal fun withSignBreaks(text: String, sdk: Int): String {
    val afterSpaces = sdk < 29
    var out: StringBuilder? = null
    var copied = 0
    var space = text.indexOf(' ')
    while (space >= 0) {
        var next = space + 1
        while (next < text.length && text[next] == ' ') next++
        if (next < text.length && isKeptWithWordBefore(text[next]) && endsWord(text, space, afterSpaces)) {
            val sb = out ?: StringBuilder(text.length + 8).also { out = it }
            val at = if (afterSpaces) next else space
            sb.append(text, copied, at).append(if (afterSpaces) ZERO_WIDTH_NON_JOINER else ZERO_WIDTH_SPACE)
            copied = at
        }
        space = text.indexOf(' ', next)
    }
    return out?.append(text, copied, text.length)?.toString() ?: text
}

/** The ASCII signs of LB13. Before the others, as `"`, `#` or `@`, Android ends a line at the space too. */
private const val KEPT_ASCII_SIGNS = "!),./:;?]}"

/** Behind ASCII: the general categories that hold every sign of LB13, and the closing quotes of LB15b in newer Android. */
private fun isKeptWithWordBefore(c: Char): Boolean = if (c < '\u0080') c in KEPT_ASCII_SIGNS else when (c.category) {
    CharCategory.OTHER_PUNCTUATION, CharCategory.END_PUNCTUATION, CharCategory.FINAL_QUOTE_PUNCTUATION -> true
    else -> false
}

/** False at the start of a paragraph, where a break would make an empty line, and where a break is already allowed. */
private fun endsWord(text: String, end: Int, afterSpaces: Boolean): Boolean {
    if (end == 0) return false
    val before = text[end - 1]
    return before != '\n' && before != '\r' && (afterSpaces || before != ZERO_WIDTH_SPACE)
}

/**
 * True for a character that only lets a line end. A non-joiner of the app stands behind a letter, where it changes
 * the form of the letters. Behind a space it changes nothing.
 */
internal fun isLineBreakMark(text: CharSequence, at: Int): Boolean =
    text[at] == ZERO_WIDTH_SPACE || (text[at] == ZERO_WIDTH_NON_JOINER && at > 0 && text[at - 1] == ' ')

/** The first [isLineBreakMark] of [text] in [from] until [end], or [end]. */
internal fun nextLineBreakMark(text: CharSequence, from: Int, end: Int): Int {
    var at = from
    while (at < end && !isLineBreakMark(text, at)) at++
    return at
}

/** [text] from [start] until [end], without the characters that only let a line end. */
internal fun withoutLineBreakMarks(text: CharSequence, start: Int, end: Int): String {
    val out = StringBuilder(end - start)
    for (at in start until end) if (!isLineBreakMark(text, at)) out.append(text[at])
    return out.toString()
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

/** [text] whose characters that only let a line end take no `letter-spacing`, for a layout that measures or draws them itself. */
internal fun withoutSpacingAtBreaks(text: CharSequence): CharSequence {
    var at = nextLineBreakMark(text, 0, text.length)
    if (at == text.length) return text
    val out = SpannableString(text)
    while (at < text.length) {
        out.setSpan(NoLetterSpacing(), at, at + 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        at = nextLineBreakMark(text, at + 1, text.length)
    }
    return out
}

internal class NoLetterSpacing : MetricAffectingSpan() {
    override fun updateMeasureState(paint: TextPaint) {
        paint.letterSpacing = 0f
    }

    override fun updateDrawState(paint: TextPaint) = updateMeasureState(paint)
}
