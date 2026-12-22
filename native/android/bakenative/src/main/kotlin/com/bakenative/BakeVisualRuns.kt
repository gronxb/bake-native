package com.bakenative

import android.graphics.Typeface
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
    if (start >= end) return null
    val bidi = levelsOfText.line(start, end)
    if (bidi.isLeftToRight) return null
    val parts = ArrayList<BakeVisualRun>()
    val levels = ArrayList<Byte>()
    for (i in 0 until bidi.runCount) {
        val level = bidi.getRunLevel(i)
        for (run in runs) {
            val from = maxOf(start + bidi.getRunStart(i), run.start)
            val to = minOf(start + bidi.getRunLimit(i), run.end)
            if (from >= to) continue
            parts.add(BakeVisualRun(from, to, run.typeface, level and 1 != 0))
            levels.add(level.toByte())
        }
    }
    val ordered = parts.toTypedArray<Any>()
    Bidi.reorderVisually(levels.toByteArray(), 0, ordered, 0, ordered.size)
    return ordered.map { it as BakeVisualRun }
}

/** The direction levels of a text in left-to-right paragraphs. */
internal class BakeLevels(text: String) {
    private val starts = ArrayList<Int>()
    private val paragraphs = ArrayList<Bidi>()

    init {
        var start = 0
        while (start < text.length) {
            var end = start
            while (end < text.length && text[end] != '\n' && text[end] != '\r') end++
            if (end > start) {
                starts.add(start)
                paragraphs.add(Bidi(text.substring(start, end), Bidi.DIRECTION_LEFT_TO_RIGHT))
            }
            start = end + 1
        }
    }

    fun line(start: Int, end: Int): Bidi {
        val at = starts.binarySearch(start).let { if (it >= 0) it else -it - 2 }
        return paragraphs[at].createLineBidi(start - starts[at], end - starts[at])
    }
}

/** False for text that cannot need another order: no right-to-left letter and no direction control. */
internal fun mayNeedBidi(text: CharSequence): Boolean {
    for (i in 0 until text.length) {
        val c = text[i]
        if (c < '\u0590') continue
        if (c <= '\u08ff' || c == '\u200f' || c in '\u202a'..'\u202e' || c in '\u2066'..'\u2069' ||
            c in '\ufb1d'..'\ufdff' || c in '\ufe70'..'\ufeff' ||
            // The high surrogates of U+10800..10FFF and U+1E800..1EFFF. Emoji are not in these blocks.
            c in '\ud802'..'\ud803' || c in '\ud83a'..'\ud83b'
        ) return true
    }
    return false
}
