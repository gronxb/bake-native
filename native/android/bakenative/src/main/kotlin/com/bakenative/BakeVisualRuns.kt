package com.bakenative

import android.graphics.Typeface
import android.text.TextPaint
import java.text.Bidi

/** A part of one line in one font and one direction. */
internal class BakeVisualRun(val start: Int, val end: Int, val typeface: Typeface, val rtl: Boolean)

/**
 * The font [runs] of the line from [start] to [end] from left to right on the screen, or null when the line
 * has only left-to-right text and the runs are in that order already. For a left-to-right paragraph:
 * StaticLayout draws right-to-left and justified ones. The whole text gives the levels, so an override
 * or an isolate that starts on an earlier line still counts.
 */
internal fun visualRuns(levelsOfText: BakeLevels, start: Int, end: Int, runs: List<BakeFontRun>): List<BakeVisualRun>? {
    val levels = levelsOfText.line(start, end) ?: return null
    val parts = ArrayList<BakeVisualRun>()
    val partLevels = ArrayList<Byte>()
    var from = 0
    while (from < levels.size) {
        var to = from + 1
        while (to < levels.size && levels[to] == levels[from]) to++
        for (run in runs) {
            val a = maxOf(start + from, run.start)
            val b = minOf(start + to, run.end)
            if (a >= b) continue
            parts.add(BakeVisualRun(a, b, run.typeface, levels[from].toInt() and 1 != 0))
            partLevels.add(levels[from])
        }
        from = to
    }
    val ordered = parts.toTypedArray<Any>()
    Bidi.reorderVisually(partLevels.toByteArray(), 0, ordered, 0, ordered.size)
    return ordered.map { it as BakeVisualRun }
}

/**
 * Where the paragraph that starts at [start] ends, without its line break. StaticLayout breaks lines at this
 * character only, so the order and the width of a line use the same rule.
 */
internal fun paragraphEnd(text: CharSequence, start: Int): Int {
    var end = start
    while (end < text.length && text[end] != '\n') end++
    return end
}

/**
 * The direction level of each character of a text in left-to-right paragraphs. The separators of Unicode, such as
 * U+2029, end a paragraph for Bidi, but the line goes on, as in Chromium: a level for each character has an answer
 * for every line, whatever paragraphs it covers.
 */
internal class BakeLevels(private val text: String) {
    private val levels = ByteArray(text.length)

    init {
        var start = 0
        while (start < text.length) {
            val end = paragraphEnd(text, start)
            if (end > start) {
                val bidi = bidiOf(text, start, end, rtl = false)
                for (i in start until end) levels[i] = bidi.getLevelAt(i - start).toByte()
            }
            start = end + 1
        }
    }

    /** The levels of the line from [start] to [end], or null when it has no right-to-left text. */
    fun line(start: Int, end: Int): ByteArray? {
        if (start >= end) return null
        val line = levels.copyOfRange(start, end)
        // Spaces at the end of a line take the direction of the paragraph (UAX #9, rule L1).
        var at = end
        while (at > start) {
            val code = Character.codePointBefore(text, at)
            if (!isSpaceForBidi(code)) break
            at = maxOf(start, at - Character.charCount(code))
            line.fill(0, at - start)
        }
        return line.takeIf { it.any { level -> level.toInt() and 1 != 0 } }
    }
}

/** A carriage return that does not break the line has no part in the order, as in Chromium: a space without width stands for it. */
private fun bidiOf(text: CharSequence, start: Int, end: Int, rtl: Boolean): Bidi = Bidi(
    text.substring(start, end).replace('\r', '\u200b'),
    if (rtl) Bidi.DIRECTION_RIGHT_TO_LEFT else Bidi.DIRECTION_LEFT_TO_RIGHT,
)

/** White space, separators and the controls of direction, which rule L1 treats alike. */
private fun isSpaceForBidi(code: Int): Boolean = when (Character.getDirectionality(code)) {
    Character.DIRECTIONALITY_WHITESPACE, Character.DIRECTIONALITY_SEGMENT_SEPARATOR,
    Character.DIRECTIONALITY_PARAGRAPH_SEPARATOR, Character.DIRECTIONALITY_BOUNDARY_NEUTRAL,
    Character.DIRECTIONALITY_LEFT_TO_RIGHT_EMBEDDING, Character.DIRECTIONALITY_LEFT_TO_RIGHT_OVERRIDE,
    Character.DIRECTIONALITY_RIGHT_TO_LEFT_EMBEDDING, Character.DIRECTIONALITY_RIGHT_TO_LEFT_OVERRIDE,
    Character.DIRECTIONALITY_POP_DIRECTIONAL_FORMAT,
    -> true
    // The isolates, U+2066 to U+2069: Character has names for their classes only since Java 9.
    else -> code in 0x2066..0x2069
}

/**
 * The width of `text[start, end)`, one line of a paragraph in the direction [rtl], with every part shaped in
 * its own direction. Kerning differs with the direction, so one direction for the whole line gives another width.
 */
internal fun bidiAdvance(
    paint: TextPaint, text: CharSequence, start: Int, end: Int, rtl: Boolean, runs: List<BakeFontRun>? = null,
): Float {
    val face = paint.typeface
    val bidi = bidiOf(text, start, end, rtl)
    var total = 0f
    for (i in 0 until bidi.runCount) {
        val from = start + bidi.getRunStart(i)
        val to = start + bidi.getRunLimit(i)
        val backwards = bidi.getRunLevel(i) and 1 != 0
        if (runs == null) {
            total += paint.getRunAdvance(text, from, to, from, to, backwards, to)
        } else for (run in runs) {
            val a = maxOf(from, run.start)
            val b = minOf(to, run.end)
            if (a >= b) continue
            paint.typeface = run.typeface
            total += paint.getRunAdvance(text, a, b, a, b, backwards, b)
        }
    }
    paint.typeface = face
    return total
}

/** The width of the widest line of [text] when only its own line breaks count. */
internal fun widestBidiLine(paint: TextPaint, text: CharSequence, rtl: Boolean, runs: List<BakeFontRun>?): Float {
    var widest = 0f
    var start = 0
    while (start < text.length) {
        val end = paragraphEnd(text, start)
        if (end > start) widest = maxOf(widest, bidiAdvance(paint, text, start, end, rtl, runs))
        start = end + 1
    }
    return widest
}

/** False for text that cannot need another order: no right-to-left letter and no direction control. */
internal fun mayNeedBidi(text: CharSequence, start: Int = 0, end: Int = text.length): Boolean {
    for (i in start until end) {
        val c = text[i]
        if (c < '\u0590') continue
        // Indic to Thai and most punctuation, then Chinese, Japanese and Korean: nothing here has a direction.
        if (c in '\u0900'..'\u200e' || c in '\u2070'..'\ud801') continue
        if (c <= '\u08ff' || c == '\u200f' || c in '\u202a'..'\u202e' || c in '\u2066'..'\u2069' ||
            c in '\ufb1d'..'\ufdff' || c in '\ufe70'..'\ufeff' ||
            // The high surrogates of U+10800..10FFF and U+1E800..1EFFF. Emoji are not in these blocks.
            c in '\ud802'..'\ud803' || c in '\ud83a'..'\ud83b'
        ) return true
    }
    return false
}
